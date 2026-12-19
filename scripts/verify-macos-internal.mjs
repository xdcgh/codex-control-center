// An INTERNAL audit, never a replacement for the public release gate.
// Compare the re-signed Node binary against the exact vendor executable. Its
// upstream build paths are still findings under the general publication rules.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { scanPublication, scanPublicationFile } from './check-publication-paths.mjs';

const output = process.argv[2];
if (process.platform !== 'darwin' || !path.isAbsolute(output ?? '') || process.argv.length !== 3) {
  throw Error('usage: node scripts/verify-macos-internal.mjs /absolute/candidate-directory');
}
const app = path.join(output, 'Codex Control Center.app');
const runtime = path.join(app, 'Contents', 'Resources', 'node');
const manifestPath = path.join(output, 'manifest-INTERNAL.json');
const checksums = path.join(output, 'SHASUMS256.txt');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const reference = path.resolve(import.meta.dirname, '../.packaged/node');
const digest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const officialSha = 'e4b5a3af0e05c75de2eae013904145f40fe7fc2a6e6f17510128bf45cca4e79b';
const run = (cmd, args) => execFileSync(cmd, args, { stdio: 'pipe' });
if (!manifest.internal || manifest.published !== false || manifest.signature !== 'ad-hoc'
    || digest(reference) !== officialSha || digest(runtime) !== manifest.signedNodeSha256) {
  throw Error('internal-runtime-identity-mismatch');
}
run('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ccc-compare-'));
try {
  // Reproduce the ad-hoc signature from the pinned vendor binary. Removing
  // two different signatures is not a canonical Mach-O comparison.
  const copy = path.join(temp, 'node');
  fs.copyFileSync(reference, copy);
  run('/usr/bin/codesign', ['--force', '--sign', '-', copy]);
  if (digest(copy) !== digest(runtime)) throw Error('signed-runtime-payload-changed');
} finally { fs.rmSync(temp, { recursive: true, force: true }); }

const reports = scanPublication([app, manifestPath, checksums]);
const findings = reports.filter(r => !r.passed);
const received = scanPublicationFile(runtime);
const upstream = scanPublicationFile(reference);
const onlyVendor = findings.length === 1 && findings[0].file === 'node' &&
  !received.passed && received.hits.length === 1 && received.hits[0].rule === 'unix-profile' &&
  received.hits[0].encoding === 'ASCII' && JSON.stringify(received.hits) === JSON.stringify(upstream.hits);
if (findings.length && !onlyVendor) throw Error('unexpected-private-path-in-internal-candidate');
console.log(JSON.stringify({
  internal: true, files: reports.length, officialNodePayloadMatches: true,
  strictPathScan: findings.length ? 'blocked-by-upstream-node-path' : 'passed',
  readyForPublicRelease: false,
}));

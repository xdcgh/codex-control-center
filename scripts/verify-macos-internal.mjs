// An INTERNAL audit, never a replacement for the public release gate.
// Compare the re-signed Node binary against the exact vendor executable. Its
// upstream build paths are still findings under the general publication rules.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {assertNoLinks} from './macos-vendor-audit.mjs';
import { scanPublication } from './check-publication-paths.mjs';

try {
const output = process.argv[2];
if (process.platform !== 'darwin' || !path.isAbsolute(output ?? '') || process.argv.length !== 3) {
  throw Error('usage: node scripts/verify-macos-internal.mjs /absolute/candidate-directory');
}
const app = path.join(output, 'Codex Control Center.app');
const runtime = path.join(app, 'Contents', 'Resources', 'node');
const manifestPath = path.join(output, 'manifest-INTERNAL.json');
const checksums = path.join(output, 'SHASUMS256.txt');
assertNoLinks(manifestPath);assertNoLinks(checksums);assertNoLinks(runtime);
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const digest=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const officialSha='e4b5a3af0e05c75de2eae013904145f40fe7fc2a6e6f17510128bf45cca4e79b';
if(manifest.internal!==true||manifest.published!==false||manifest.signature!=='ad-hoc'||manifest.notarized!==false||manifest.referenceNodeSha256!==officialSha||manifest.nodeVersion!=='v24.21.0')throw Error('invalid-internal-manifest');
const executable=execFileSync('/usr/libexec/PlistBuddy',['-c','Print :CFBundleExecutable',path.join(app,'Contents','Info.plist')],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
if(!executable||path.basename(executable)!==executable)throw Error('invalid-executable');
if(digest(runtime)!==manifest.signedNodeSha256||digest(path.join(app,'Contents','MacOS',executable))!==manifest.mainSha256)throw Error('manifest-binary-mismatch');
const names=['Codex-Control-Center-INTERNAL.app.zip','Codex-Control-Center-INTERNAL.dmg'];
if(!Array.isArray(manifest.artifacts)||manifest.artifacts.length!==2)throw Error('invalid-artifacts');
for(const [index,name] of names.entries()){
 const artifact=manifest.artifacts[index];
 if(artifact.name!==name)throw Error('invalid-artifact-name');
 const file=path.join(output,name);assertNoLinks(file);
 if(fs.statSync(file).size!==artifact.bytes||digest(file)!==artifact.sha256)throw Error('artifact-mismatch');
}
const expected=[...manifest.artifacts.map(item=>`${item.sha256}  ${item.name}`),`${digest(manifestPath)}  manifest-INTERNAL.json`].join('\n')+'\n';
if(fs.readFileSync(checksums,'utf8')!==expected)throw Error('checksum-manifest-mismatch');
const {auditMacVendor}=await import('./macos-vendor-audit.mjs');
let review;
try{review=auditMacVendor(app);}catch{console.error('mac-internal-audit-failed');process.exit(1);}
const extra=scanPublication([manifestPath,checksums]);
review.finalPathReview.passed &&= extra.every(report=>report.passed);
console.log(JSON.stringify({...review,internal:true,additionalRawScan:extra,readyForPublicRelease:false}));
if(!review.finalPathReview.passed)process.exitCode=1;

}catch{console.error('mac-internal-audit-failed');process.exitCode=1;}

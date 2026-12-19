// Read-only diagnostics. No Thread IDs, account data or user paths in reports.
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { discoverMacDesktop } from '../src/macos-host.mjs';
import { verifyQueueVersion } from '../src/adapters/mac-owner.mjs';
import { CodexAdapter } from '../src/adapters/codex.mjs';

const allowedIssues = new Set([
  'desktop-version-or-hash-unverified', 'desktop-bundle-unavailable',
  'cli-version-unverified', 'cli-version-unavailable',
]);
const version = value => typeof value === 'string' && /^\d+(?:\.\d+){1,3}(?:[-+][a-zA-Z0-9.]+)?$/.test(value) ? value : null;

// A stale socket file is not a running server. Never send a frame, create
// a listener, unlink an endpoint or use connectivity as permission to write.
export async function socketStatus(file) {
  try {
    const dir = fs.lstatSync(path.dirname(file));
    const socket = fs.lstatSync(file);
    if (!dir.isDirectory() || !socket.isSocket() ||
        [dir, socket].some(s => s.uid !== process.getuid() || (s.mode & 0o077) !== 0)) return 'untrusted';
    if (Buffer.byteLength(file) > 103) return 'path-too-long';
    return await new Promise(resolve => {
      const client = net.createConnection(file);
      const done = status => { client.destroy(); resolve(status); };
      client.setTimeout(1000, () => done('timeout'));
      client.once('error', error => done(error.code === 'ECONNREFUSED' ? 'refused' : 'unavailable'));
      client.once('connect', () => done('listening-unverified'));
    });
  } catch (error) { return error.code === 'ENOENT' ? 'missing' : 'unavailable'; }
}

export async function diagnoseMac({
  platform = process.platform, args = [], discover = discoverMacDesktop,
  createAdapter = config => new CodexAdapter(config),
  home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex'),
  probe = socketStatus,
} = {}) {
  const output = {
    platform: platform === 'darwin' ? 'darwin' : 'unsupported',
    status: 'blocked', desktopVersion: null, cliVersion: null,
    signedProcessVerified: false, backendTransport: 'unknown',
    queueVersion: 'not-verified', mainBackendVerified: false, desktopIpc: 'not-run', appServerControl: 'not-run',
    protocol: 'not-run', quotaKnown: false, modelCount: null,
    compatibility: 'not-verified', issues: [],
    readOnly: true, originalThreadVerification: 'not-run', continuation: 'blocked',
  };
  if (args.length) { output.issues = ['arguments-not-accepted']; return output; }
  if (platform !== 'darwin') { output.issues = ['mac-only']; return output; }
  let adapter;
  try {
    const owner = discover();
    output.signedProcessVerified = true;
    output.mainBackendVerified=owner.mainBackendVerified===true;
    if(output.mainBackendVerified){
      try { verifyQueueVersion(owner); output.queueVersion='matched'; }
      catch { /* A version mismatch must not break quota diagnostics. */ }
    }
    if (owner.backendTransport === 'stdio') output.backendTransport = 'stdio';
    output.desktopIpc = await probe(path.join(home, 'ipc', 'ipc.sock'));
    output.appServerControl = await probe(path.join(home, 'app-server-control', 'app-server-control.sock'));
    adapter = createAdapter({ asarPath: owner.asarPath, codexBin: owner.codexBin, codexHome: home });
    const report = await adapter.doctor();
    output.desktopVersion = version(report.compatibility?.desktopVersion);
    output.cliVersion = version(report.compatibility?.cliVersion);
    output.compatibility = report.compatibility?.verified === true ? 'verified' : 'not-verified';
    output.issues = [...new Set((report.compatibility?.issues ?? []).map(issue =>
      allowedIssues.has(issue) ? issue : 'compatibility-unverified'))];
    output.protocol = report.checks?.protocol?.status === 'passed' ? 'passed' : 'failed';
    output.quotaKnown = report.checks?.quota?.status === 'passed' && report.checks.quota.result?.known === true;
    const count = report.checks?.modelCatalog?.result?.count;
    output.modelCount = report.checks?.modelCatalog?.status === 'passed' && Number.isSafeInteger(count) && count >= 0 ? count : null;
    const readable = output.protocol === 'passed' && output.quotaKnown && output.modelCount !== null;
    if(readable&&output.queueVersion==='matched')output.continuation='requires-opt-in-and-thread-writer-proof';
    output.status = readable ? 'read-only-connected' : 'read-only-incomplete';
  } catch {
    output.issues.push(output.signedProcessVerified ? 'read-only-diagnostic-failed' : 'signed-desktop-unavailable');
  } finally {
    if (adapter) {
      try { await adapter.close(); }
      catch { output.status = 'read-only-incomplete'; output.issues.push('client-close-failed'); }
    }
  }
  return output;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await diagnoseMac({ args: process.argv.slice(2) });
  console.log(JSON.stringify(result));
  if (result.status !== 'read-only-connected') process.exitCode = 1;
}

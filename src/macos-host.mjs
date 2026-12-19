import fs from 'node:fs';
import { posix as path } from 'node:path';
import { execFileSync } from 'node:child_process';

const CLI_SUFFIX = '/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex';
const REQUIREMENT = '=anchor apple generic and identifier "com.openai.codex" and certificate leaf[subject.OU] = "2DC432GLL2"';
const run = (file, args) => execFileSync(file, args, {
  encoding: 'utf8', timeout: 8000, stdio: ['ignore', 'pipe', 'pipe'],
}).trim();

export function inspectMacBundle(appPath, execute = run, realpath = fs.realpathSync) {
  const app = realpath(appPath);
  const plist = path.join(app, 'Contents/Info.plist');
  const read = key => execute('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, plist]);
  if (read('CFBundleIdentifier') !== 'com.openai.codex') throw new Error('desktop-owner-not-supported');
  const executable = read('CFBundleExecutable');
  if (!executable || ['.', '..'].includes(executable) || path.basename(executable) !== executable) {
    throw new Error('desktop-owner-not-supported');
  }
  execute('/usr/bin/codesign', ['--verify', '--deep', '--strict', '-R', REQUIREMENT, app]);
  const resource = relative => {
    const file = realpath(path.join(app, relative));
    if (!file.startsWith(app + path.sep)) throw new Error('desktop-resource-outside-bundle');
    return file;
  };
  return {
    appPath: app,
    image: resource(path.join('Contents/MacOS', executable)),
    asarPath: resource('Contents/Resources/app.asar'),
    codexBin: resource(CLI_SUFFIX),
  };
}

export function matchMacOwner(bundle, processes, uid) {
  const desktops = processes.filter(p => p.uid === uid && p.image === bundle.image);
  if (desktops.length !== 1) throw new Error('desktop-owner-unavailable');
  const desktop = desktops[0];
  const byPid = new Map(processes.map(p => [p.pid, p]));
  const backends = processes.filter(p => {
    if (p.uid !== uid || p.image !== bundle.codexBin || p.args[0] !== 'app-server') return false;
    // A shell command run by an agent must never become the Desktop server.
    const seen = new Set();
    let parent = byPid.get(p.ppid);
    while (parent && parent.uid === uid && !seen.has(parent.pid)) {
      if (parent.pid === desktop.pid) return true;
      if (parent.image === bundle.codexBin || !parent.image.startsWith(bundle.appPath + '/Contents/')) return false;
      seen.add(parent.pid);
      parent = byPid.get(parent.ppid);
    }
    return false;
  });
  if (backends.length !== 1) throw new Error('desktop-backend-not-ready');
  const { pid: backendPid, args } = backends[0];
  const index = args.indexOf('--listen');
  const stdio = args.includes('--stdio') || args.includes('--listen=stdio://') ||
    (index >= 0 && args[index + 1] === 'stdio://');
  return { ...bundle, peerPid: desktop.pid, backendPid, backendTransport: stdio ? 'stdio' : 'unknown' };
}

export function discoverMacDesktop() {
  // The running binary, not PATH, Spotlight order, or the localized app name,
  // selects the candidate. Keep comm last so paths containing spaces survive.
  const uid = process.getuid();
  const processes = [];
  const candidates = new Set();
  for (const row of run('/bin/ps', ['-ww', '-axo', 'pid=,ppid=,uid=,comm=']).split('\n')) {
    const match = row.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+)$/);
    if (!match || Number(match[3]) !== uid) continue;
    const image = match[4], pid = Number(match[1]);
    const entry = { pid, ppid: Number(match[2]), uid, image, args: [] };
    processes.push(entry);
    if (!image.endsWith(CLI_SUFFIX)) continue;
    const app = image.slice(0, -CLI_SUFFIX.length);
    if (!app.endsWith('.app') || !path.isAbsolute(app)) continue;
    let line;
    try { line = run('/bin/ps', ['-ww', '-p', String(pid), '-o', 'args=']); }
    catch { continue; } // Process exited between snapshots.
    if (line !== image + ' app-server' && !line.startsWith(image + ' app-server ')) continue;
    entry.args = line.slice(image.length + 1).split(/\s+/);
    candidates.add(app);
  }
  if (candidates.size !== 1) throw new Error('desktop-owner-unavailable');
  return matchMacOwner(inspectMacBundle([...candidates][0]), processes, uid);
}

export function verifyMacDesktop(config) {
  const owner = discoverMacDesktop();
  if (fs.realpathSync(config.asarPath) !== owner.asarPath) throw new Error('desktop-version-needs-adaptation');
  if (fs.realpathSync(config.codexBin) !== owner.codexBin) throw new Error('cli-version-needs-adaptation');
  return { peerPid: owner.peerPid, backendPid: owner.backendPid };
}

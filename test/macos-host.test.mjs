import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { matchMacOwner, inspectMacBundle } from '../src/macos-host.mjs';
import { openExistingThread } from '../src/desktop-host.mjs';

const appPath = '/Applications/Verified App.app';
const bundle = {
  appPath,
  image: appPath + '/Contents/MacOS/Desktop',
  codexBin: appPath + '/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex',
};
const desktop = { pid: 10, ppid: 1, uid: 501, image: bundle.image, args: [] };
const backend = { pid: 11, ppid: 10, uid: 501, image: bundle.codexBin, args: ['app-server', '--listen', 'stdio://'] };
const helper = { pid: 12, ppid: 10, uid: 501, image: appPath + '/Contents/Resources/Spot.app/Contents/MacOS/Spot' };

test('accept a single same-user desktop with its own server, directly or via a bundled helper', () => {
  assert.equal(matchMacOwner(bundle, [desktop, backend], 501).peerPid, 10);
  const owner = matchMacOwner(bundle, [desktop, helper, { ...backend, ppid: 12 }], 501);
  assert.equal(owner.backendPid, 11);
  assert.equal(owner.backendTransport, 'stdio');
});

test('reject other users, unrelated processes, duplicate owners and cyclic parents', () => {
  for (const patch of [{ uid: 502 }, { ppid: 1 }, { image: '/tmp/codex-cli' }, { args: ['exec', 'app-server'] }]) {
    assert.throws(() => matchMacOwner(bundle, [desktop, { ...backend, ...patch }], 501), /backend-not-ready/);
  }
  for (const patch of [{ uid: 502 }, { ppid: 12 }, { image: '/bin/sh' }, { image: bundle.codexBin }]) {
    assert.throws(() => matchMacOwner(bundle, [desktop, { ...helper, ...patch }, { ...backend, ppid: 12 }], 501));
  }
  assert.throws(() => matchMacOwner(bundle, [desktop, { ...desktop, pid: 12 }, backend], 501));
  assert.throws(() => matchMacOwner(bundle, [desktop, backend, { ...backend, pid: 13 }], 501));
});

test('require the official signing identity and keep all resources inside the verified application', () => {
  const calls = [];
  const execute = (file, args) => {
    calls.push([file, args]);
    if (args.includes('Print :CFBundleIdentifier')) return 'com.openai.codex';
    if (args.includes('Print :CFBundleExecutable')) return 'Desktop';
    return '';
  };
  assert.equal(inspectMacBundle(appPath, execute, value => value).codexBin, bundle.codexBin);
  assert.ok(calls.some(([file, args]) => file === '/usr/bin/codesign' &&
    args.includes('--strict') && args.some(v => v.includes('2DC432GLL2'))));
  assert.throws(() => inspectMacBundle('/tmp/Fake.app', () => 'com.example.fake', value => value));
  assert.throws(() => inspectMacBundle('/tmp/Fake.app', (file, args) => {
    if (file.includes('codesign')) throw Error('signature');
    return execute(file, args);
  }, value => value), /signature/);
  assert.throws(() => inspectMacBundle(appPath, execute,
    value => value === bundle.codexBin ? '/tmp/other' : value), /outside-bundle/);
});

test('invalid links fail before discovery; unverified platforms do not navigate', () => {
  assert.throws(() => openExistingThread('invalid'), /invalid-thread-link/);
  if (process.platform !== 'win32') {
    assert.throws(() => openExistingThread(randomUUID()), /desktop-transport-unverified/);
  }
});

const aperitif = { ...helper, pid: 20, image: appPath + '/Contents/Frameworks/Codex Framework.framework/Versions/A/Helpers/Codex (Aperitif).app/Contents/MacOS/Codex (Aperitif)' };
const mainBackend = { ...backend, pid: 21, ppid: 20, args: ['-c', 'features.code_mode_host=true', 'app-server', '--analytics-default-enabled'] };
test('prefer unique Aperitif main service over Spot auxiliary', () => {
  const result = matchMacOwner(bundle, [desktop, helper, { ...backend, ppid: 12 }, aperitif, mainBackend], 501);
  assert.equal(result.backendPid, 21);
  assert.equal(result.mainBackendVerified, true);
  assert.equal(matchMacOwner(bundle, [desktop, helper, { ...backend, ppid: 12 }], 501).mainBackendVerified, false);
  assert.throws(() => matchMacOwner(bundle, [desktop, aperitif, mainBackend, { ...mainBackend, pid: 22 }], 501));
});
test('controlled overrides reject missing values, other commands and shell descendants', () => {
  for (const args of [['-c', 'broken', 'app-server'], ['-c', 'x=y', 'exec', 'app-server'], ['--unknown', 'app-server']]) {
    assert.throws(() => matchMacOwner(bundle, [desktop, aperitif, { ...mainBackend, args }], 501));
  }
  assert.throws(() => matchMacOwner(bundle, [desktop, aperitif, { ...helper, pid: 30, ppid: 20, image: '/bin/zsh' }, { ...mainBackend, ppid: 30 }], 501));
});

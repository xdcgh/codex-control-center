import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { diagnoseMac, socketStatus } from '../scripts/doctor-macos.mjs';
import { DesktopClient } from '../src/ipc.mjs';

const privateValue = '/private/person Thread-ID username model-secret';
const report = {
  compatibility: {
    verified: false, desktopVersion: '26.1.0', cliVersion: '1.2.3',
    issues: ['desktop-version-or-hash-unverified', privateValue],
  },
  checks: {
    protocol: { status: 'passed' },
    quota: { status: 'passed', result: { known: true, remaining: 456 } },
    modelCatalog: { status: 'passed', result: { count: 2, models: [privateValue] } },
  },
};
const fixture = {
  platform: 'darwin', home: privateValue,
  discover: () => ({ asarPath: privateValue, codexBin: privateValue, backendTransport: 'stdio' }),
  probe: async () => 'missing',
};

test('read-only connectivity remains separate from compatibility and always closes', async () => {
  let closed = 0;
  const result = await diagnoseMac({
    ...fixture,
    probe: async file => file.endsWith('ipc.sock') ? 'refused' : 'missing',
    createAdapter: config => ({
      doctor: async (...args) => {
        assert.equal(args.length, 0);
        assert.equal(config.codexHome, privateValue);
        return report;
      },
      close: async () => { closed++; },
    }),
  });
  assert.equal(closed, 1);
  assert.equal(result.status, 'read-only-connected');
  assert.equal(result.compatibility, 'not-verified');
  assert.equal(result.continuation, 'blocked');
  assert.equal(result.desktopIpc, 'refused');
  assert.equal(result.appServerControl, 'missing');
  assert.equal(result.backendTransport, 'stdio');
  assert.equal(result.modelCount, 2);
  assert.ok(!JSON.stringify(result).includes(privateValue));
  assert.ok(!JSON.stringify(result).includes('456'));
});

test('diagnostic and close failures are sanitized', async () => {
  let closed = false;
  const result = await diagnoseMac({
    ...fixture,
    createAdapter: () => ({
      doctor: async () => { throw Error(privateValue); },
      close: async () => { closed = true; throw Error(privateValue); },
    }),
  });
  assert.equal(closed, true);
  assert.ok(!JSON.stringify(result).includes(privateValue));
  assert.equal(result.status, 'read-only-incomplete');
});

test('arguments and unsupported platforms cannot discover or instantiate clients', async () => {
  const discover = () => { throw Error('must not discover'); };
  assert.deepEqual((await diagnoseMac({ ...fixture, args: ['anything'], discover })).issues, ['arguments-not-accepted']);
  assert.deepEqual((await diagnoseMac({ platform: 'win32', discover })).issues, ['mac-only']);
});

test('discovery failure and malicious version strings are sanitized', async () => {
  const failed = await diagnoseMac({ ...fixture, discover: () => { throw Error(privateValue); } });
  assert.equal(failed.signedProcessVerified, false);
  assert.ok(!JSON.stringify(failed).includes(privateValue));
  const result = await diagnoseMac({
    ...fixture,
    createAdapter: () => ({
      doctor: async () => ({ ...report, compatibility: { desktopVersion: privateValue } }),
      close: async () => {},
    }),
  });
  assert.equal(result.desktopVersion, null);
});

test('Unix diagnostics send no data, never remove endpoints, and reject symlinks', { skip: process.platform === 'win32' }, async t => {
  const directory = fs.mkdtempSync('/tmp/ccc-mac-');
  const file = path.join(directory, 'test.sock');
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  assert.equal(await socketStatus(file), 'missing');
  let bytes = 0;
  const server = net.createServer(socket => socket.on('data', data => { bytes += data.length; }));
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(file, resolve); });
  try {
    fs.chmodSync(file, 0o600);
    assert.equal(await socketStatus(file), 'listening-unverified');
    assert.ok(fs.lstatSync(file).isSocket());
    fs.symlinkSync(file, file + '.alias');
    assert.equal(await socketStatus(file + '.alias'), 'untrusted');
    fs.chmodSync(directory, 0o755);
    assert.equal(await socketStatus(file), 'untrusted');
  } finally { await new Promise(resolve => server.close(resolve)); }
  assert.equal(bytes, 0);
});

test('no implicit Windows pipe or unverified Unix endpoint on other platforms', { skip: process.platform === 'win32' }, async () => {
  await assert.rejects(new DesktopClient().connect(), /desktop-transport-unverified/);
});

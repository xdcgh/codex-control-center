import test from 'node:test';
import assert from 'node:assert/strict';
import { createMacOwner } from '../src/adapters/mac-owner.mjs';
const config = { asarPath: '/fixture/app.asar', codexBin: '/fixture/codex', codexHome: '/fixture/home' };
const id = '11111111-1111-4111-8111-111111111111';
const deps = { verify: () => ({ mainBackendVerified: true, peerPid: 1, backendPid: 2 }), bundle: () => ({ appVersion: '26.1215.41732' }), hash: file => file.endsWith('asar') ? '4bf37fe5e77b7f148b5a85407899218d0243aa1be5eee77275bd40dce2df836f' : '226621cc5defa64283db7e38f9dca4ce3a83fc0502101b30a6f17a95eef19991', execute: () => ({ status: 0, stdout: 'codex-cli 0.179.0-alpha.5.1' }) };
test('authority binds exact version hashes and unique main owner', () => {
  assert.equal(createMacOwner(deps).getMacAuthority(config, '/fixture/helper').backendPid, 2);
  for (const patch of [{ hash: () => 'wrong' }, { verify: () => ({ mainBackendVerified: false }) }, { bundle: () => ({ appVersion: 'unknown' }) }, { execute: () => ({ status: 0, stdout: 'unknown' }) }]) assert.throws(() => createMacOwner({ ...deps, ...patch }).getMacAuthority(config, '/fixture/helper'));
});
test('writer validates bounded helper proof and emits stable opaque identity', () => {
  const authority = { identity: 'authority', backendPid: 2, peerPid: 1 };
  const api = createMacOwner({ ...deps, execute: (file, args, options) => {
    assert.equal(options.timeout, 5000); assert.deepEqual(args, ['--mac-owner-proof']);
    assert.deepEqual(JSON.parse(options.input), { codexHome: config.codexHome, threadId: id, backendPid: 2 });
    return { status: 0, stdout: JSON.stringify({ verified: true, identity: 'darwin-flock-v1:501:1:10:2' }) };
  } });
  assert.equal(api.getMacWriter(config, '/fixture/helper', id, authority), '["authority","darwin-flock-v1:501:1:10:2"]');
  assert.throws(() => api.getMacWriter(config, '/fixture/helper', 'invalid', authority));
  for (const reply of [{ status: 1 }, { status: 0, stdout: '{}' }, { status: 0, stdout: 'invalid' }, { status: 0, stdout: '{}', signal: 'SIGTERM' }]) assert.throws(() => createMacOwner({ ...deps, execute: () => reply }).getMacWriter(config, '/fixture/helper', id, authority));
});

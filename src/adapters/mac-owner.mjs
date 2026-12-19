import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { verifyMacDesktop } from '../macos-host.mjs';
import { inspectBundle } from '../bundle.mjs';
import { isUuid } from '../policy.mjs';

const ASAR = '4bf37fe5e77b7f148b5a85407899218d0243aa1be5eee77275bd40dce2df836f';
const CLI = '226621cc5defa64283db7e38f9dca4ce3a83fc0502101b30a6f17a95eef19991';
const digest = value => createHash('sha256').update(value).digest('hex');
const positive = value => Number.isSafeInteger(value) && value > 0;
const nonempty = value => typeof value === 'string' && value.trim().length > 0;

// Dependencies are injectable only for isolated tests; production uses fixed checks.
export function createMacOwner(deps = {}) {
  const verify = deps.verify ?? verifyMacDesktop;
  const bundle = deps.bundle ?? inspectBundle;
  const hashes = new Map();
  const hash = deps.hash ?? (file => {
    const statKey = () => {
      const s = fs.statSync(file, { bigint: true });
      return [s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs].join(':');
    };
    const key=statKey();
    if(hashes.get(file)?.key===key)return hashes.get(file).value;
    const h=createHash('sha256'), fd=fs.openSync(file,'r'), buffer=Buffer.alloc(1024*1024);
    try{let n;while((n=fs.readSync(fd,buffer,0,buffer.length,null)))h.update(buffer.subarray(0,n));}
    finally{fs.closeSync(fd);}
    if(statKey()!==key)throw Error('mac-owner-changed-during-check');
    const value=h.digest('hex');
    hashes.set(file,{key,value});return value;
  });
  const execute = deps.execute ?? spawnSync;
  function invoke(helper, args, input) {
    if (!nonempty(helper) || !path.isAbsolute(helper)) throw new Error('mac-owner-helper-invalid');
    const result = execute(helper, args, { encoding: 'utf8', timeout: 5000, maxBuffer: 65536,
      stdio: ['pipe', 'pipe', 'pipe'], input });
    if (result.error || result.signal || result.status !== 0 || !nonempty(result.stdout)) throw new Error('mac-owner-helper-failed');
    return result.stdout.trim();
  }
  function verifyQueueVersion(config) {
    if (!config || !nonempty(config.asarPath) || !nonempty(config.codexBin)) throw new Error('mac-owner-config-invalid');
    const owner = verify(config);
    if (owner.mainBackendVerified !== true || !positive(owner.backendPid) || !positive(owner.peerPid)) throw new Error('mac-main-owner-unverified');
    if (hash(config.asarPath) !== ASAR || hash(config.codexBin) !== CLI || bundle(config.asarPath).appVersion !== '26.1215.41732') throw new Error('mac-owner-version-unverified');
    if (invoke(config.codexBin, ['--version']) !== 'codex-cli 0.179.0-alpha.5.1') throw new Error('mac-owner-version-unverified');
    return { identity: digest(JSON.stringify([ASAR, CLI, owner.peerPid, owner.backendPid, owner.started])), backendPid: owner.backendPid, peerPid: owner.peerPid };
  }
  function getMacAuthority(config,helper) {
    if(!nonempty(helper)||!path.isAbsolute(helper))throw Error('mac-owner-helper-invalid');
    return verifyQueueVersion(config);
  }
  function getMacWriter(config, helper, threadId, authority) {
    if (!isUuid(threadId) || !config || !nonempty(config.codexHome) || !path.isAbsolute(config.codexHome) || !nonempty(authority?.identity) || !positive(authority.backendPid) || !positive(authority.peerPid)) throw new Error('mac-owner-proof-input-invalid');
    let proof;
    try { proof = JSON.parse(invoke(helper, ['--mac-owner-proof'], JSON.stringify({ codexHome: config.codexHome, threadId, backendPid: authority.backendPid }) + '\n')); }
    catch { throw new Error('mac-owner-proof-invalid'); }
    if (!proof || proof.verified !== true || !/^darwin-flock-v1:[0-9]+:[0-9]+:[0-9]+:[0-9]+$/.test(proof.identity ?? '') || Number(proof.identity.split(':').at(-1)) !== authority.backendPid) throw new Error('mac-owner-proof-invalid');
    return JSON.stringify([authority.identity, proof.identity]);
  }
  return { getMacAuthority, getMacWriter, verifyQueueVersion };
}
export const { getMacAuthority, getMacWriter, verifyQueueVersion } = createMacOwner();

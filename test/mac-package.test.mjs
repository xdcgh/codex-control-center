import test from 'node:test';
import assert from 'node:assert/strict';
import {archiveDigest,prepareMacos} from '../scripts/prepare-macos-sidecar.mjs';
test('official checksum selects exact Darwin archive',()=>{const hash='a'.repeat(64);assert.equal(archiveDigest(`${'b'.repeat(64)}  win-x64/node.exe\n${hash}  node-v24.21.0-darwin-arm64.tar.gz\n`,'node-v24.21.0-darwin-arm64.tar.gz'),hash);assert.throws(()=>archiveDigest(`${hash}  other`,'node-v24.21.0-darwin-arm64.tar.gz'));});
test('offline runtime requires both archive and checksum without network',async()=>{await assert.rejects(prepareMacos({env:{CCC_NODE_ARCHIVE:'/nonexistent'}}),/offline-node-requires/);});

test('unverified development runtime is forbidden',async()=>{await assert.rejects(prepareMacos({env:{CCC_MACOS_DEV_NODE:'/nonexistent'}}),/unverified-development-runtime-forbidden/);});

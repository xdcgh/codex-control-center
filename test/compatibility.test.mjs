import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {inspectBundle,SUPPORTED,SUPPORTED_RELEASES} from '../src/bundle.mjs';import {OfficialAppServerAdapter} from '../src/adapters/codex.mjs';
function fakeBundle(version,files){const tree={files:{'package.json':{size:Buffer.byteLength(JSON.stringify({version})),offset:'0'},'.vite':{files:{build:{files:{}}}}}};let offset=tree.files['package.json'].size;const payload=[Buffer.from(JSON.stringify({version}))];for(const[name,content]of Object.entries(files)){const b=Buffer.from(content);tree.files['.vite'].files.build.files[name]={size:b.length,offset:String(offset)};payload.push(b);offset+=b.length;}const json=Buffer.from(JSON.stringify(tree));const headerSize=json.length+8;const prefix=Buffer.alloc(16);prefix.writeUInt32LE(headerSize,4);prefix.writeUInt32LE(json.length,12);return Buffer.concat([prefix,json,...payload]);}
test('compatibility uses release-specific bundle names and rejects unknown or changed bytes',()=>{const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bundle-'));try{const file=path.join(dir,'app.asar');for(const release of SUPPORTED_RELEASES){fs.writeFileSync(file,fakeBundle(release.appVersion,{[release.protocolName]:'changed','bootstrap-fixture.js':'changed'}));const info=inspectBundle(file);assert.equal(info.compatible,false);assert.equal(info.supportedCliVersion,release.cliVersion);assert.equal(typeof info.protocolHash,'string');}fs.writeFileSync(file,fakeBundle('unknown',{[SUPPORTED.protocolName]:'changed','bootstrap-fixture.js':'changed'}));assert.equal(inspectBundle(file).compatible,false);assert.equal(inspectBundle(file).supportedCliVersion,null);}finally{fs.rmSync(dir,{recursive:true,force:true})}});
test('doctor thread reads omit unbounded history unless explicitly requested',async()=>{const adapter=new OfficialAppServerAdapter({});const calls=[];adapter.request=async(...args)=>{calls.push(args);return{thread:{}}};await adapter.readThread('fixture');await adapter.readThread('fixture',{includeTurns:true});assert.deepEqual(calls.map(c=>c[1].includeTurns),[false,true]);});

test('a rejected bundle must not report a verified Desktop protocol', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'unverified-'));
  try {
    const file = path.join(dir, 'app.asar');
    fs.writeFileSync(file, fakeBundle('unknown-mac-release', { 'early-bootstrap-fixture.js': 'new shell' }));
    const result = inspectBundle(file);
    assert.equal(result.compatible, false);
    assert.equal(result.protocolVersion, null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {classifyVendorReports,assertNoLinks} from '../scripts/macos-vendor-audit.mjs';
const upstream={hits:[{encoding:'ASCII',rule:'unix-profile'}]};
const vendor={passed:false,...upstream};
test('only exact verified vendor position may be classified',()=>{
 assert.equal(classifyVendorReports([vendor],0,upstream),true);
 assert.equal(classifyVendorReports([vendor],-1,upstream),false);
 assert.equal(classifyVendorReports([vendor,vendor],0,upstream),false);
 assert.equal(classifyVendorReports([{passed:false,hits:[...upstream.hits,{encoding:'ASCII',rule:'build-root:project'}]}],0,upstream),false);
 assert.equal(classifyVendorReports([{passed:false,hits:[{encoding:'UTF16',rule:'unix-profile'}]}],0,upstream),false);
});
test('symlink including ancestor rejected',()=>{const temp=fs.mkdtempSync(path.join(os.tmpdir(),'vendor-test-'));try{fs.mkdirSync(path.join(temp,'real'));fs.writeFileSync(path.join(temp,'real','node'),'x');fs.symlinkSync(path.join(temp,'real'),path.join(temp,'link'),process.platform==='win32'?'junction':'dir');assert.throws(()=>assertNoLinks(path.join(temp,'link','node')),/symlink/);}finally{fs.rmSync(temp,{recursive:true,force:true});}});
test('vendor exception requires exactly ASCII unix-profile',()=>{
 for(const hits of [[],[{encoding:'UTF16',rule:'unix-profile'}],[{encoding:'ASCII',rule:'windows-profile'}],[...upstream.hits,...upstream.hits]]){
  assert.equal(classifyVendorReports([{passed:false,hits}],0,{hits}),false);
 }
});

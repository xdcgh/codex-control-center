import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {readMacCatalog} from '../src/core/mac-catalog.mjs';
test('Mac catalog reads only explicit metadata, caps roots and preserves database',()=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'ccc-catalog-'));
 try{
 const file=path.join(home,'state_5.sqlite'),db=new DatabaseSync(file);
 db.exec("CREATE TABLE threads(id TEXT,updated_at INTEGER,source TEXT,thread_source TEXT,archived INTEGER,title TEXT,model TEXT,first_user_message TEXT)");
 const insert=db.prepare('INSERT INTO threads VALUES(?,?,?,?,?,?,?,?)');
 for(let i=0;i<60;i++)insert.run('00000000-0000-4000-8000-'+String(i).padStart(12,'0'),100+i,'cli','main',0,'title','model','DO NOT READ');
 insert.run('00000000-0000-4000-8000-999999999999',999,'cli','agent',0,'agent','model','secret');
 insert.run('00000000-0000-4000-8000-999999999998',160,'cli',null,0,'a'.repeat(300),'b'.repeat(120),'secret');
 db.close();const before=fs.readFileSync(file);
 const result=readMacCatalog(home,123456);
 assert.equal(result.status,'available');assert.equal(result.items.length,50);assert.equal(result.observedAt,123456);
 assert.equal(result.items[0].updatedAt,160000);assert.equal(result.items[0].title.length,240);assert.equal(result.items[0].modelId.length,96);assert.equal(result.realtime,false);
 assert.deepEqual(Object.keys(result.items[0]),['threadId','title','modelId','updatedAt']);
 assert.doesNotMatch(JSON.stringify(result),/DO NOT READ|secret|first_user_message/);
 assert.deepEqual(fs.readFileSync(file),before);
 }finally{fs.rmSync(home,{recursive:true,force:true});}
});
test('missing and unknown schema catalogs degrade without creating files',()=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'ccc-catalog-'));
 try{assert.equal(readMacCatalog(home,1).status,'unavailable');assert.equal(fs.existsSync(path.join(home,'state_5.sqlite')),false);
 const db=new DatabaseSync(path.join(home,'state_5.sqlite'));db.close();assert.equal(readMacCatalog(home,2).status,'unavailable');
 }finally{fs.rmSync(home,{recursive:true,force:true});}
});

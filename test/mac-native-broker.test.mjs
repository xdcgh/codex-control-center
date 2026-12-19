import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {startBroker} from '../src/core/broker.mjs';
import {brokerRequest} from '../src/core/broker-client.mjs';

const helper=process.env.CODEX_CONTROL_CENTER_NATIVE_TEST_HELPER;
test('Darwin native broker isolated transport lifecycle', {skip:process.platform!=='darwin'||!helper},async()=>{
 const socketPath=`/tmp/codex-control-center-${process.getuid()}/global-owner-v1/owner.sock`;
 // Never remove or contact an existing endpoint, even one believed stale.
 assert.equal(fs.existsSync(socketPath),false,'global broker endpoint already exists; refusing native fixture');
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'ccc-native-test-'));
 fs.chmodSync(directory,0o700);
 let broker;const connections=[];
 try {
   broker=await startBroker({stateDirectory:directory,nativeBin:helper,production:true,route:async request=>({method:request.method})});
   const descriptor=JSON.parse(fs.readFileSync(broker.descriptorPath,'utf8'));
   assert.equal(descriptor.transport,'local-unix-socket');assert.equal(descriptor.pipe,socketPath);
   assert.equal(fs.statSync(socketPath).mode&0o777,0o600);
   assert.equal(fs.statSync(broker.descriptorPath).mode&0o777,0o600);
   assert.equal(fs.statSync(path.dirname(socketPath)).mode&0o777,0o700);
   assert.deepEqual(await brokerRequest(directory,'fixture.read'),{method:'fixture.read'});
   const invalid=net.createConnection(socketPath);connections.push(invalid);
   await new Promise((resolve,reject)=>{invalid.on('error',reject);invalid.on('close',resolve);invalid.on('connect',()=>invalid.write(JSON.stringify({id:1,method:'authenticate',params:{token:'0'.repeat(64)}})+'\n'));});
   // Eight idle peers occupy all slots; a ninth must be disconnected.
   const peers=[];
   for(let i=0;i<8;i++) {
     const peer=net.createConnection(socketPath);peers.push(peer);connections.push(peer);
     await new Promise((resolve,reject)=>{peer.once('connect',resolve);peer.once('error',reject);});
   }
   await new Promise(resolve=>setTimeout(resolve,100));
   const excess=net.createConnection(socketPath);connections.push(excess);
   await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('client limit not enforced')),2000);excess.on('error',()=>{});excess.once('close',()=>{clearTimeout(timer);resolve();});});
   for(const peer of peers)peer.destroy();
   await new Promise(resolve=>setTimeout(resolve,100));
   const other=fs.mkdtempSync(path.join(os.tmpdir(),'ccc-native-other-'));
   try {await assert.rejects(startBroker({stateDirectory:other,nativeBin:helper,production:true,route:async()=>null}),/native-broker-(helper|endpoint)/);}finally{fs.rmSync(other,{recursive:true,force:true});}
   assert.deepEqual(await brokerRequest(directory,'fixture.still-owned'),{method:'fixture.still-owned'});
   await broker.close();broker=null;
   assert.equal(fs.existsSync(socketPath),false);assert.equal(fs.existsSync(path.join(directory,'broker','owner.json')),false);
   broker=await startBroker({stateDirectory:directory,nativeBin:helper,production:true,route:async()=>({restarted:true})});
   assert.deepEqual(await brokerRequest(directory,'fixture.restart'),{restarted:true});
 } finally {for(const connection of connections)connection.destroy();if(broker)await broker.close();fs.rmSync(directory,{recursive:true,force:true});}
});

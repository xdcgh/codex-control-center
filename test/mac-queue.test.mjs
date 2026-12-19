import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {MacQueueTransport,macProfile} from '../src/adapters/mac-queue.mjs';
import {THREAD,NEXT} from './fixtures.mjs';

test('the user-root selector never enrolls automation, test chats, subagents or archived sessions',()=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'ccc-selector-'));
 const db=new DatabaseSync(path.join(home,'state_5.sqlite'));
 const profile=()=>macProfile({codexHome:home},THREAD);
 try{
   db.exec(`CREATE TABLE threads(id, source,thread_source,model,model_provider,reasoning_effort,
     sandbox_policy, approval_mode,cwd,creator_account_id,creator_user_id,archived,
     attached_thread_parent_id,agent_role,agent_path)`);
   db.prepare("INSERT INTO threads VALUES(?,'vscode','user','test','test','high','sandbox','ask','private-cwd','a','u',0,NULL,NULL,NULL)").run(THREAD);
   const original=profile();assert.match(original,/^[a-f0-9]{64}$/);
   db.exec("UPDATE threads SET approval_mode='other'");
   assert.notEqual(profile(),original);
   for(const change of ["thread_source='automation'","thread_source='agent_created_thread'","thread_source='agent'","thread_source='voice_chat'","attached_thread_parent_id='other'","archived=1","source='exec'","agent_role='child'"]){
     db.exec("UPDATE threads SET thread_source='user',attached_thread_parent_id=NULL,agent_role=NULL,archived=0,source='vscode'");
     db.exec("UPDATE threads SET "+change);assert.throws(profile,/not-user-root/);
   }
 }finally{db.close();fs.rmSync(home,{recursive:true,force:true});}
});

test('official queue matches persisted userMessage.clientId, not clientTurnId or add ACK',async()=>{
 const adapter=new MacQueueTransport({},'unused'),methods=[];
 let type='notLoaded',flag=[],next=false;
 adapter.client={request:async()=>({goal:null}),raw:async(method,params)=>{
   methods.push(method);
   if(method==='thread/read')return {thread:{id:THREAD,ephemeral:false,source:'vscode',model:'test',status:{type,activeFlags:flag}}};
   if(method==='thread/queue/list')return {data:[]};
   if(method==='thread/turns/list'){
     if(params.cursor==='older'){next=true;return {data:[{id:NEXT,status:'completed',items:[{type:'userMessage',clientId:'fixture'}]}]};}
     return {data:[{id:THREAD,clientTurnId:'fixture',items:[],status:'interrupted'}],nextCursor:'older'};
   }
   if(method==='thread/queue/add')return {queuedSubmission:{clientUserMessageId:'mismatch',id:'ack'}};
   throw Error('unexpected-method');
 }};
 const state=await adapter.inspect(THREAD,true,'fixture');
 assert.equal(next,true);assert.deepEqual(state.turns[0].clientIds,[]);assert.deepEqual(state.turns[1].clientIds,['fixture']);
 type='unrecognized';await assert.rejects(adapter.inspect(THREAD),/mac-thread-changed/);
 type='active';assert.equal((await adapter.inspect(THREAD)).busy,true);
 type='idle';flag=['waitingOnApproval'];assert.equal((await adapter.inspect(THREAD)).busy,true);
 await assert.rejects(adapter.enqueue(THREAD,'fixture','test'),/mac-enqueue-uncertain/);
 assert.equal(methods.some(m=>['thread/resume','thread/queue/start','turn/start'].includes(m)),false);
});

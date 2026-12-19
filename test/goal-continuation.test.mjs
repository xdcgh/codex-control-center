import test from 'node:test';
import assert from 'node:assert/strict';
import {WatchdogEngine} from '../src/engine.mjs';
import {quotaStatus} from '../src/policy.mjs';
import {task,limits,NOW,THREAD,NEXT} from './fixtures.mjs';
function rig({between=true,ownerStarts=false,lost=false,restoreStatus='active',budgetChanged=false}={}){
 let current=task({status:'inProgress',goalStatus:'active'}),saved,writes=0,sets=[];
 const quota=limits({used:0});
 const store={load:()=>saved?structuredClone(saved):{records:{},ledger:{}},save:s=>saved=structuredClone(s)};
 const desktop={snapshot:async()=>({state:structuredClone(current),owner:'original'}),request:async()=>{writes++;if(lost)throw Error('delivery-uncertain');return{handledByClientId:'original',result:{result:{turn:{id:NEXT}}}};}};
 const account={request:async(method,params)=>{
 if(method==='account/rateLimits/read')return quota;
 if(method==='thread/goal/get')return{goal:structuredClone(current.threadGoal)};
 if(method==='thread/goal/set'){sets.push(params);current.threadGoal.status=restoreStatus;if(budgetChanged)current.threadGoal.tokenBudget++;
 if(ownerStarts){current=task({status:'inProgress',goalStatus:'active'});current.turnHistory.history.entitiesByKey.tail.turnId=NEXT;}
 return{goal:structuredClone(current.threadGoal)};}throw Error(method);
 }};
 const build=()=>new WatchdogEngine({store,desktop,account,now:()=>NOW,enabled:()=>true,execute:true,quotaProbeMode:'live'});
 let engine=build();engine.observe(THREAD,current,quotaStatus(quota,NOW));
 current=task({status:between?'completed':'failed',goalStatus:'usageLimited'});engine.observe(THREAD,current,quotaStatus(quota,NOW));engine.save();
 return{get engine(){return engine;},get writes(){return writes;},sets,restart(){engine=build();}};
}
test('between-turn Goal restoration leaves native owner launch to review without extra turn',async()=>{
 const r=rig();assert.equal(await r.engine.recover(THREAD),false);assert.equal(r.writes,0);
 assert.equal(r.engine.state.records[THREAD].reason,'goal-restored-awaiting-owner-review');
 assert.deepEqual(r.sets,[{threadId:THREAD,status:'active'}]);
 r.restart();assert.equal(await r.engine.recover(THREAD),false);assert.equal(r.writes,0);assert.equal(r.sets.length,1);
});
test('native owner automatically starting next Goal turn confirms recovery with zero sends',async()=>{
 const r=rig({ownerStarts:true});assert.equal(await r.engine.recover(THREAD),true);assert.equal(r.writes,0);
 assert.equal(Object.values(r.engine.state.ledger)[0].confirmedTurnId,NEXT);
});
test('failed Goal sends once, uncertain acknowledgement is never replayed after restart',async()=>{
 const r=rig({between:false,lost:true});assert.equal(await r.engine.recover(THREAD),false);assert.equal(r.writes,1);
 r.restart();assert.equal(await r.engine.recover(THREAD),false);assert.equal(r.writes,1);assert.equal(r.sets.length,1);
});

test('uncertain Goal restore status or changed budget blocks continuation and retries',async()=>{
 for(const options of [{restoreStatus:'unknown'},{budgetChanged:true}]){
 const r=rig({between:false,...options});assert.equal(await r.engine.recover(THREAD),false);
 assert.equal(r.writes,0);assert.equal(r.engine.state.records[THREAD].reason,'goal-restore-verification-failed');
 r.restart();assert.equal(await r.engine.recover(THREAD),false);assert.equal(r.sets.length,1);
 }
});
test('failed Goal with verified minimal restore still sends exactly one continuation',async()=>{
 const r=rig({between:false});assert.equal(await r.engine.recover(THREAD),true);
 assert.equal(r.writes,1);assert.deepEqual(r.sets,[{threadId:THREAD,status:'active'}]);
 assert.equal(await r.engine.recover(THREAD),false);assert.equal(r.writes,1);
});

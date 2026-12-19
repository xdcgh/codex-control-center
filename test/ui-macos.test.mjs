import test from 'node:test';
import assert from 'node:assert/strict';
import {platformState} from '../ui/src/platform-state.mjs';
const snapshot = {mode:'execute',compatibility:{verified:true}};
test('macOS observation-only snapshot cannot advertise live tasks or recover',()=>{
 assert.deepEqual(platformState({...snapshot, observationOnly:true},'MacIntel'),{mac:true,unavailable:true,recoveryAllowed:false,schedulingDisabled:true});
});
test('missing macOS snapshot is unavailable, not an empty session',()=>{
 assert.equal(platformState(null,'MacIntel').unavailable,true);
});
test('Windows local scheduling remains editable during compatibility monitoring',()=>{
 const result=platformState({mode:'observe',compatibility:{verified:false}},'Win32');
 assert.equal(result.schedulingDisabled,false);
 assert.equal(result.recoveryAllowed,false);
 assert.equal(result.unavailable,false);
});
test('verified execution requires no observation-only override',()=>{
 assert.equal(platformState(snapshot,'MacIntel').recoveryAllowed,true);
 assert.equal(platformState({...snapshot,compatibility:{verified:false}},'MacIntel').recoveryAllowed,false);
 assert.equal(platformState(null).mac,false);
});

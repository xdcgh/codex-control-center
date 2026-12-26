import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {readMacActivity} from '../src/core/mac-activity.mjs';

const now=1_800_000_000_000;
function fixture(t) {
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'mac-activity-')));
  const locks=path.join(root,'thread-writer-locks'),sessions=path.join(root,'sessions');
  fs.mkdirSync(locks);fs.mkdirSync(sessions);
  const db=new DatabaseSync(path.join(root,'state_5.sqlite'));
  db.exec(`CREATE TABLE threads (id TEXT PRIMARY KEY,rollout_path,cwd,title,model,updated_at,archived,source,
      attached_thread_parent_id,agent_role,agent_path,thread_source)`);
  t.after(()=>{db.close();fs.rmSync(root,{recursive:true,force:true});});
  function add(kind='user',archived=0){
    const id=randomUUID(),turn=randomUUID(),file=path.join(sessions,'rollout-'+id+'.jsonl');
    const lock=path.join(locks,id+'.lock');
    fs.writeFileSync(lock,'');fs.writeFileSync(file,'');
    db.prepare(`INSERT INTO threads VALUES(?,?,?,?,?,?,?,'vscode',NULL,NULL,NULL,?)`)
      .run(id,file,path.join(root,'中文 project'),'Example','model',Math.trunc(now/1000),archived,kind);
    function event(type,offset=0,more={}) {
      fs.appendFileSync(file,JSON.stringify({timestamp:new Date(now+offset).toISOString(),type:'event_msg',
        payload:{type,turn_id:turn,...more}})+'\n');
    }
    return {id,file,event,lock};
  }
  return {root,add,scan:(verifyWriter=()=>true)=>readMacActivity({codexHome:root,now,verifyWriter})};
}

test('a long open main turn uses start plus recent evidence and signed owner, not the catalog timestamp',t=>{
  const f=fixture(t),a=f.add(),sub=f.add('agent'),archived=f.add('user',1);
  a.event('task_started',-2400000);
  a.event('item_completed',-500,{result:'x'.repeat(512*1024),sensitive:'PRIVATE_SAMPLE'});
  sub.event('task_started');archived.event('task_started');
  const report=f.scan(id=>id===a.id);
  assert.equal(report.status,'available');assert.equal(report.items.length,1);
  assert.equal(report.items[0].status,'running');assert.equal(report.items[0].startedAt,now-2400000);
  assert.equal(report.items[0].project,'中文 project');
  assert.ok(!JSON.stringify(report).includes(f.root)&&!JSON.stringify(report).includes('PRIVATE_SAMPLE'));
  const unowned=f.scan(()=>false);assert.equal(unowned.status,'partial');assert.equal(unowned.items.length,0);
  fs.unlinkSync(a.lock);assert.equal(f.scan().items.length,0);
});
test('a loaded but idle, failed or aborted thread is not reported running',t=>{
  const f=fixture(t);
  for(const terminal of ['task_complete','turn_aborted','turn_failed','task_cancelled','task_aborted']){
    const a=f.add();a.event('task_started',-10000);a.event(terminal,-500);a.event('token_count',-100);
  }
  const r=f.scan();assert.equal(r.status,'available');assert.equal(r.items.length,0);
});
test('stale, incomplete and unknown events are never projected as active',t=>{
  const f=fixture(t);f.add().event('task_started',-300001);
  const b=f.add();b.event('task_started',-300);fs.appendFileSync(b.file,'{"broken":');
  const c=f.add();c.event('token_count');
  const d=f.add();d.event('task_started',-500);d.event('error');
  const e=f.add();e.event('task_started',10000);
  const r=f.scan();assert.equal(r.status,'partial');assert.ok(r.items.every(i=>i.status==='unknown'));
});
test('no database is created during discovery and an unknown schema is unavailable', t=>{
  const f=fixture(t);const absent=path.join(f.root,'absent');
  assert.equal(readMacActivity({codexHome:absent,now}).status,'unavailable');
  assert.equal(fs.existsSync(absent),false);
});

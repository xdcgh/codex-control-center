// Presentation only. Never import this projection into a scheduler or use it
// as a substitute for a verified, writable version of the Desktop protocol.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isUuid } from '../policy.mjs';

const MAX_AGE = 180_000;
const MAX_TAIL = 16 * 1024 * 1024;
const PAGE = 256 * 1024;
const ends = new Set(['task_complete','task_completed','turn_complete','turn_completed',
  'task_cancelled','turn_cancelled','turn_aborted','task_aborted','turn_failed','task_failed']);
const starts = new Set(['task_started','turn_started']);
const lifecycle = /"(?:task|turn)_(?:started|complete|completed|cancelled|aborted|failed)"|"error"/;
const timeOf = line => {
  const match = /^\s*\{\s*"timestamp"\s*:\s*"([^"]{1,48})"/.exec(line);
  return match ? Date.parse(match[1]) : NaN;
};

// Read backwards from a fixed-size snapshot. A busy log can be hundreds of
// megabytes long; never parse the whole session, retain text or copy tool data.
export function inspectTail(file, now) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | fs.constants.O_NONBLOCK);
  try {
    const meta = fs.fstatSync(fd);
    if (!meta.isFile() || !meta.size || (process.getuid && meta.uid !== process.getuid())) return null;
    let end = meta.size, remainder = Buffer.alloc(0), lastAt = null;
    const floor = Math.max(0, end - MAX_TAIL);
    while (end > floor) {
      const start = Math.max(floor, end - PAGE);
      const block = Buffer.allocUnsafe(end - start);
      if (fs.readSync(fd, block, 0, block.length, start) !== block.length) return null;
      const data = Buffer.concat([block, remainder]);
      if(end===meta.size && data.at(-1)!==10)return null; // incomplete final record
      let right = data.length;
      while (right > 0) {
        const left = data.lastIndexOf(10, right-1);
        if(left<0 && start>0)break;
        const line = data.toString('utf8',left+1,right);
        right=left<0?0:left;
        if(!line.trim())continue;
        const ts=timeOf(line);
        if(!Number.isFinite(ts) || ts>now+5000)return null;
        lastAt??=ts;
        if(!lifecycle.test(line) || !/^\s*\{[^{}]{0,240}"type"\s*:\s*"event_msg"/.test(line))continue;
        const event=JSON.parse(line);
        if(event.type!=='event_msg')continue;
        const p=event.payload, type=p?.type;
        if (ends.has(type)) return {status:'finished'};
        if(type==='error')return {status:'unknown',startedAt:null,updatedAt:lastAt};
        if(!starts.has(type))continue;
        if(!isUuid(p.turn_id)||lastAt<ts)return null;
        const after=fs.fstatSync(fd);
        if(after.size!==meta.size||after.mtimeMs!==meta.mtimeMs)return null;
        return {status:now-lastAt<=MAX_AGE?'running':'unknown',startedAt:ts,updatedAt:lastAt};
      }
      remainder=data.subarray(0,right);
      end=start;
    }
    return null;
  } finally { fs.closeSync(fd); }
}

export function readMacActivity({codexHome, verifyWriter, now=Date.now()}) {
  const base={source:'desktop-writer-and-session-events',observedAt:now,items:[]};
  let db;
  try {
    const home=fs.realpathSync(codexHome);
    const sessions=path.join(home,'sessions')+path.sep;
    const locks=path.join(home,'thread-writer-locks');
    if(fs.realpathSync(locks)!==locks||fs.realpathSync(path.join(home,'sessions'))!==path.join(home,'sessions'))throw Error();
    const ids=fs.readdirSync(locks).filter(n=>n.endsWith('.lock')&&isUuid(n.slice(0,-5))).map(n=>n.slice(0,-5));
    db=new DatabaseSync(path.join(home,'state_5.sqlite'),{readOnly:true});
    db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=500;');
    const select=db.prepare(`SELECT id, rollout_path, cwd, updated_at, substr(title,1,180) AS title,
      substr(model,1,96) AS model FROM threads WHERE id=? AND archived=0
      AND source IN ('vscode','appServer','cli','exec') AND attached_thread_parent_id IS NULL
      AND agent_role IS NULL AND agent_path IS NULL AND COALESCE(thread_source,'user')='user'`);
    const roots=ids.slice(0,512).map(id=>select.get(id)).filter(Boolean).sort((a,b)=>b.updated_at-a.updated_at);
    db.close(); db=null;
    let partial=ids.length>512 || roots.length>24;
    for(const row of roots.slice(0,24)){
      try {
        const file=row.rollout_path;
        if(typeof file!=='string'||!file.startsWith(sessions)||fs.realpathSync(file)!==file||
           !path.basename(file).endsWith(row.id+'.jsonl')){partial=true;continue;}
        const info=inspectTail(file,now);
        if(!info){partial=true;continue;}
        if(info.status==='finished')continue;
        if(!verifyWriter(row.id)){partial=true;continue;}
        if(info.status==='unknown')partial=true;
        const cwd=typeof row.cwd==='string'?row.cwd:'';
        const project=cwd && !cwd.includes('/Documents/Codex/') ? path.basename(cwd).slice(0,96) : null;
        base.items.push({threadId:row.id,project:project||null,title:row.title||null,modelId:row.model||null,...info});
      } catch { partial=true; }
    }
    return {...base,status:partial?'partial':'available'};
  } catch { return {...base,status:'unavailable'}; }
  finally { db?.close(); }
}

import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { isUuid } from '../policy.mjs';

// Explicit column allowlist: never select message, prompt or transcript columns.
export function readMacCatalog(codexHome, observedAt = Date.now()) {
  const base={observedAt,source:'local-state-sqlite',realtime:false,items:[]};
  let db;
  try {
    if(typeof codexHome!=='string')throw Error('catalog-path-unavailable');
    db=new DatabaseSync(path.join(codexHome,'state_5.sqlite'),{readOnly:true});
    db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=1000;');
    const columns=new Set(db.prepare('PRAGMA table_info(threads)').all().map(row=>row.name));
    if(!['id','updated_at','source','thread_source','archived'].every(key=>columns.has(key)))throw Error('catalog-schema-unavailable');
    const selected=['id','updated_at',...(columns.has('title')?['substr(title,1,240) AS title']:[]),...(columns.has('model')?['substr(model,1,96) AS model']:columns.has('model_id')?['substr(model_id,1,96) AS model_id']:[])];
    const rows=db.prepare(`SELECT ${selected.join(',')} FROM threads WHERE archived=0 AND COALESCE(thread_source,'')!='agent' AND source IN ('cli','vscode','appServer','exec') ORDER BY updated_at DESC LIMIT 50`).all();
    const items=rows.filter(row=>isUuid(row.id)&&Number.isFinite(row.updated_at)).map(row=>({
      threadId:row.id,title:typeof row.title==='string'?row.title:null,
      modelId:typeof (row.model??row.model_id)==='string'?(row.model??row.model_id):null,
      updatedAt:row.updated_at*1000,
    }));
    return {...base,status:'available',items};
  } catch { return {...base,status:'unavailable',reason:'local-catalog-unavailable'}; }
  finally {db?.close();}
}

// A second stdio client reads persisted state. It never resumes, owns or
// starts a turn. Only the original Desktop writer can drain its durable queue.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { AccountClient } from '../rpc.mjs';
import { digest, isUuid, quotaStatus } from '../policy.mjs';
import { getMacAuthority, getMacWriter } from './mac-owner.mjs';
import { resolveOwnerAnchor } from '../core/ownership.mjs';

const requireState = (ok, reason) => { if (!ok) throw new Error(reason); };

export function macProfile(config, id) {
  requireState(isUuid(id), 'invalid-thread-id');
  const db = new DatabaseSync(path.join(config.codexHome, 'state_5.sqlite'), { readOnly: true });
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=500;');
    const row = db.prepare(`SELECT id, source, thread_source, model, model_provider, reasoning_effort,
        sandbox_policy, approval_mode, cwd, creator_account_id, creator_user_id
      FROM threads WHERE id=? AND archived=0 AND source IN ('vscode','appServer')
        AND (thread_source IS NULL OR thread_source='user')
        AND attached_thread_parent_id IS NULL AND agent_role IS NULL AND agent_path IS NULL`).get(id);
    requireState(row?.id === id && row.model && row.cwd && row.sandbox_policy && row.approval_mode, 'not-user-root');
    // Store only a fingerprint, not workspace paths, settings or account IDs.
    return digest(row);
  } finally { db.close(); }
}

export function assertMacOwnerLocks(config) {
  const paths = [path.join(resolveOwnerAnchor(), 'daemon.lock'),
    path.join(config.stateDirectory,'daemon.lock'), path.join(config.stateDirectory,'broker','owner.json')];
  for (const file of paths) {
    const stat=fs.lstatSync(file);
    requireState(stat.isFile() && stat.uid===process.getuid() && !(stat.mode & 0o077)
      && JSON.parse(fs.readFileSync(file,'utf8')).pid===process.pid, 'mac-single-writer-unverified');
  }
}

export class MacQueueTransport {
  constructor(config, helper) {
    this.config = config;
    this.helper = helper;
  }
  authority() {
    assertMacOwnerLocks(this.config);
    return getMacAuthority(this.config,this.helper);
  }
  writer(id, authority) {
    assertMacOwnerLocks(this.config);
    return getMacWriter(this.config,this.helper,id,authority);
  }
  profile(id) { return macProfile(this.config,id); }
  async connect() {
    if (this.client?.child) return;
    this.client = new AccountClient({...this.config, experimentalApi:true,timeoutMs:12000});
    await this.client.start();
  }
  async close() {
    const client=this.client; this.client=null;
    if (client) await client.close();
  }
  async inspect(threadId, confirm=false, expectedClientId=null) {
    requireState(isUuid(threadId),'invalid-thread-id');
    const {thread}=await this.client.raw('thread/read',{threadId,includeTurns:false});
    requireState(thread?.id===threadId && thread.ephemeral===false && !thread.parentThreadId &&
      !thread.forkedFromId && !thread.attachedToThreadId && ['vscode','appServer'].includes(thread.source) &&
      thread.model && ['notLoaded','idle','systemError','active'].includes(thread.status?.type), 'mac-thread-changed');
    // notLoaded refers to this independent reader, never to the owner.
    // A terminal structured turn AND a real OS writer proof are required.
    const flags=thread.status.activeFlags;
    const active=thread.status.type==='active' || (flags!=null && (!Array.isArray(flags)||flags.length>0));
    const {goal}=await this.client.request('thread/goal/get',{threadId});
    requireState(goal===null || goal?.threadId===threadId,'mac-goal-identity-missing');
    const queue=await this.client.raw('thread/queue/list',{threadId,limit:4});
    requireState(Array.isArray(queue?.data),'mac-queue-unavailable');
    let cursor;
    const data=[];
    for (let page=0;page<(confirm?3:1);page++) {
      const result=await this.client.raw('thread/turns/list',{
        threadId,limit:confirm?4:1,sortDirection:'desc',itemsView:confirm?'summary':'notLoaded',deferImages:true,
        ...(cursor?{cursor}:{}),
      });
      requireState(Array.isArray(result?.data),'mac-turn-unavailable');
      data.push(...result.data);
      if (!expectedClientId || !result.nextCursor || result.nextCursor===cursor ||
          data.some(t=>t.items?.some(i=>i.type==='userMessage'&&i.clientId===expectedClientId)))break;
      cursor=result.nextCursor;
    }
    requireState(Array.isArray(data)&&isUuid(data[0]?.id),'mac-turn-unavailable');
    return {turn:data[0], goal, busy:active||!!queue.nextCursor||queue.data.length>0,
      queued:queue.data.map(item=>({id:item.id,clientId:item.clientUserMessageId})),
      turns:data.map(t=>({id:t.id,status:t.status,completedAt:t.completedAt,clientIds:(t.items??[]).filter(i=>i.type==='userMessage').map(i=>i.clientId)})),
      settings:digest([thread.model,thread.modelProvider,thread.reasoningEffort,thread.cwd,thread.threadSource,thread.source])};
  }
  async quota() {
    return quotaStatus(await this.client.request('account/rateLimits/read'),Date.now());
  }
  async activate(threadId) {
    return (await this.client.raw('thread/goal/set',{threadId,status:'active',origin:'automatic'})).goal;
  }
  async enqueue(threadId,clientUserMessageId,text) {
    const result=await this.client.raw('thread/queue/add',{threadId,clientUserMessageId,
      input:[{type:'text',text,text_elements:[]}]});
    const item=result?.queuedSubmission;
    requireState(item?.clientUserMessageId===clientUserMessageId && typeof item.id==='string' && item.id.length>0,'mac-enqueue-uncertain');
    return item.id;
  }
}

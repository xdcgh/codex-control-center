import { randomUUID } from 'node:crypto';
import { digest, goalIdentity, isUuid } from '../policy.mjs';

// This is separate from the Windows IPC engine. Unknown/incomplete data never
// becomes a synthetic "idle" snapshot. No turn/start or thread/resume fallback.
const KEY = 'mac-queue-ledger-v1';
const committed = new Set(['activating','activated','sending','queued','running','uncertain']);
const completed = new Set(['completed','failed','interrupted']);
const timestamp = value => Number.isSafeInteger(value) && value>0 ? value*1000 : 0;
const requireSafe = condition => { if (!condition) throw Error('mac-recovery-state-changed'); };

export function classifyMacStop(state, since, now) {
  const {turn,goal,busy}=state;
  if (busy || !isUuid(turn?.id) || !state.settings || !Number.isSafeInteger(since) || since<=0) return null;
  const failed = turn.status==='failed' && ['usageLimitExceeded','UsageLimitExceeded'].includes(turn.error?.codexErrorInfo);
  const between = turn.status==='completed' && goal?.status==='usageLimited';
  if (!failed && !between) return null;
  if (goal!==null && (!['active','usageLimited'].includes(goal?.status) || typeof goal.objective!=='string'
    || !goal.objective.trim() || !timestamp(goal.createdAt) || !Number.isSafeInteger(goal.tokensUsed) || goal.tokensUsed<0
    || (goal.tokenBudget!==null && (!Number.isSafeInteger(goal.tokenBudget)||goal.tokenBudget<=goal.tokensUsed)))) return null;
  // A pre-existing stopped task is never enrolled just because the switch changed.
  const eventAt = timestamp(between ? goal.updatedAt : turn.startedAt);
  if (eventAt<=since || eventAt>now+5000) return null;
  return {turnId:turn.id,between,goalId:goalIdentity(goal),goalState:goal?.status??null,
    usage:goal?.tokensUsed??null,settings:state.settings,eventAt};
}

function quotaAllows(quota,policy,settings) {
  return quota?.known === true && quota.ready === true &&
    (policy.priority<2 || (quota.fiveHourRemainingPercent??quota.remainingPercent)>settings.reservePercent);
}
function enabledPolicy(policy) {
  return policy?.autoResume===true && policy.allowAutomaticStart===true && !policy.neverAutoResume && !policy.manualPaused;
}

export class MacRecovery {
  constructor({store, transport, now=Date.now, text, policy, settings, permitted}) {
    Object.assign(this,{store,transport,now,text,policy,settings,permitted});
    this.entries=store.getSetting(KEY,{});
    this.enabled=false;
    this.authority=null;
    this.reason='mac-queue-not-checked';
    this.nextProbe=0;
    this.generation=0;
    this.tracked=0;
    // Never reissue after a crash, even if the app died just before the RPC.
    for (const entry of Object.values(this.entries)) {
      if (['activating','activated','sending'].includes(entry.phase)) entry.phase='uncertain';
      if (entry.phase==='waiting') entry.phase='cancelled';
    }
    this.save();
  }
  save() { this.store.setSetting(KEY,this.entries); }
  status() {
    const entries=Object.values(this.entries);
    const count=(...phases)=>entries.filter(e=>phases.includes(e.phase)).length;
    return {available:!!this.authority&&this.permitted(),enabled:this.enabled,reason:this.reason,
      tracked:this.tracked,waiting:count('waiting','activated'),pending:count('sending','queued','activating'),
      confirmed:count('confirmed','running'),attention:count('uncertain','review')};
  }
  probe() {
    this.nextProbe=this.now()+60000;
    try {
      const next=this.transport.authority();
      if (this.enabled && next.identity!==this.authority?.identity) this.setEnabled(false);
      this.authority=next;
      this.reason='mac-queue-available';
    } catch {
      this.authority=null;
      if (this.enabled) this.setEnabled(false);
      this.reason='mac-queue-unverified';
    }
  }
  setEnabled(enabled) {
    if (enabled && (!this.authority || !this.permitted())) throw Error('macos-observation-only');
    if (this.enabled===enabled) return;
    this.generation++;
    this.enabled=enabled; this.since=this.now();this.tracked=0;
    if (!enabled) {
      for (const entry of Object.values(this.entries)) {
        if (entry.phase==='waiting') entry.phase='cancelled';
        if (entry.phase==='activated') entry.phase='review';
      }
      this.save();
    }
  }
  guard(entry,generation) {
    requireSafe(this.enabled&&this.permitted()&&generation===this.generation&&enabledPolicy(this.policy(entry.id)));
    requireSafe(this.authority && this.authority.identity===entry.authority);
  }
  checkOwner(entry) {
    const authority=this.transport.authority();
    requireSafe(authority.identity===entry.authority && this.transport.profile(entry.id)===entry.profile);
    requireSafe(this.transport.writer(entry.id,authority)===entry.writer);
  }
  canRetry(entry) {
    const p=this.policy(entry.id);
    if ((p.nextAttemptAt??0)>this.now())return false;
    const previous=Object.values(this.entries).find(e=>e.id===entry.id&&e.newTurn===entry.turnId);
    const retries=Math.max(p.retryCount??0,previous?.attempt??0);
    if(retries>=(p.maxRetries??this.settings().maxRetries??3))return false;
    if(previous&&previous.at+(p.cooldownSeconds??this.settings().cooldownSeconds??30)*1000>this.now())return false;
    entry.attempt=retries+1;
    return true;
  }
  async beforeWrite(entry,generation) {
    this.guard(entry,generation);
    this.checkOwner(entry);
    const checkedAt=this.now();
    const quota=await this.transport.quota();
    const state=await this.transport.inspect(entry.id);
    this.guard(entry,generation);
    if(!quotaAllows(quota,this.policy(entry.id),this.settings()))return null;
    requireSafe(!state.busy && state.settings===entry.settings && state.turn?.id===entry.turnId);
    requireSafe(goalIdentity(state.goal)===entry.goalId && (state.goal?.tokensUsed??null)===entry.usage);
    if(entry.phase==='activated'){
      requireSafe(state.goal?.status==='active' && state.goal.updatedAt===entry.activatedAt && (entry.between?state.turn.status==='completed':
        state.turn.status==='failed'&&['usageLimitExceeded','UsageLimitExceeded'].includes(state.turn.error?.codexErrorInfo)));
    }else{
      const stop=classifyMacStop(state,this.since,this.now());
      requireSafe(stop && stop.goalState===entry.goalState && stop.eventAt===entry.eventAt);
    }
    if (state.goal?.tokenBudget!=null) requireSafe(state.goal.tokensUsed<state.goal.tokenBudget);
    requireSafe(this.transport.profile(entry.id)===entry.profile);
    requireSafe(this.transport.writer(entry.id,this.authority)===entry.writer);
    requireSafe(this.now()>=checkedAt && this.now()-checkedAt<10000);
    if(!this.canRetry(entry))return null;
    this.guard(entry,generation);
    return state;
  }
  async dispatch(entry,generation) {
    const state=await this.beforeWrite(entry,generation);
    if (!state) return;
    if(entry.phase==='waiting' && state.goal?.status==='usageLimited'){
      entry.phase='activating';this.save();
      const restored=await this.transport.activate(entry.id);
      requireSafe(restored?.threadId===entry.id && restored.status==='active' &&
        goalIdentity(restored)===entry.goalId && restored.tokensUsed===entry.usage &&
        restored.tokenBudget===state.goal.tokenBudget);
      entry.phase='activated';entry.at=this.now();entry.activatedAt=restored.updatedAt;this.save();
      // Let the actual owner begin a native Goal turn first. Re-read all
      // prerequisites on the next independent scan; never dispatch twice.
      if(!this.enabled||generation!==this.generation) {entry.phase='review';this.save();}
      return;
    }
    entry.messageId=randomUUID();entry.phase='sending';entry.at=this.now();this.save();
    entry.queueId=await this.transport.enqueue(entry.id,entry.messageId,this.text);
    entry.phase='queued';this.save();
  }
  async reconcile(entry) {
    if (!['queued','running','uncertain','activated'].includes(entry.phase)) return;
    const state=await this.transport.inspect(entry.id,true,entry.messageId);
    if(entry.phase==='activated'){
      if(state.turn.id!==entry.turnId || state.busy || state.goal?.status!=='active'){
        // Another actor or native Goal progressed. Never count this as our send.
        entry.phase='review';this.save();
      }
      return;
    }
    if(!entry.messageId) return;
    const actual=state.turns.find(t=>t.clientIds.includes(entry.messageId));
    if(actual && isUuid(actual.id) && actual.id!==entry.turnId) {
      this.checkOwner(entry);
      entry.newTurn=actual.id;
      // An independent reader can label an open rollout 'interrupted'
      // before the original owner commits the end of the turn.
      const terminal=completed.has(actual.status) && timestamp(actual.completedAt)>0;
      entry.phase=terminal?'confirmed':'running';
      entry.outcome=terminal?actual.status:'awaiting-terminal';this.save();
    }else if(this.now()-entry.at>60000 && entry.phase!=='uncertain'){
      entry.phase='uncertain';this.save();
    }
  }
  async tick(items,quota) {
    if(this.busy)return;
    this.busy=true;
    const generation=this.generation;
    try {
      if(this.now()>=this.nextProbe)this.probe();
      if(!this.authority||!this.permitted()) {
        if (this.enabled)this.setEnabled(false);
        return;
      }
      const unresolved=Object.values(this.entries).filter(e=>committed.has(e.phase));
      if(!this.enabled&&!unresolved.length)return;
      await this.transport.connect();
      for (const e of unresolved) {
        try { await this.reconcile(e); }
        catch { e.phase='uncertain';this.save(); }
      }
      if(!this.enabled||generation!==this.generation)return;
      const recent=items.filter(i=>isUuid(i.threadId)&&i.updatedAt>=this.since-1000);
      this.tracked=0;
      for (const {threadId:id} of recent) {
        if(generation!==this.generation||!this.enabled)return;
        if(!enabledPolicy(this.policy(id)))continue;
        try {
          const profile=this.transport.profile(id);
          const state=await this.transport.inspect(id);
          if(generation!==this.generation||!this.enabled)return;
          this.tracked++;
          const stop=classifyMacStop(state,this.since,this.now());
          if(!stop)continue;
          const key=digest([id,stop.turnId]);
          if(this.entries[key])continue;
          const writer=this.transport.writer(id,this.authority);
          this.entries[key]={...stop,id,profile,writer,authority:this.authority.identity,phase:'waiting',at:this.now()};
          this.save();
        }catch { /* No proof of an eligible loaded root: no enrollment. */ }
      }
      let occupied=Object.values(this.entries).filter(e=>committed.has(e.phase)).length;
      const pending=Object.values(this.entries).filter(e=>e.phase==='waiting'||e.phase==='activated')
        .sort((a,b)=>Number(b.phase==='activated')-Number(a.phase==='activated')||
          this.policy(a.id).priority-this.policy(b.id).priority||a.eventAt-b.eventAt||this.policy(a.id).order-this.policy(b.id).order);
      for(const entry of pending){
        const activated=entry.phase==='activated';
        if(!activated&&occupied>=this.settings().maxConcurrentResumes)break;
        if (!this.canRetry(entry)) {
          const p=this.policy(entry.id);
          const previous=Object.values(this.entries).find(e=>e.id===entry.id&&e.newTurn===entry.turnId);
          if(Math.max(p.retryCount??0,previous?.attempt??0)>=(p.maxRetries??this.settings().maxRetries??3)){
            entry.phase='review';this.save();
          }
          continue;
        }
        if(!quotaAllows(quota,this.policy(entry.id),this.settings()))continue;
        if(entry.phase==='activated'&&this.now()-entry.at<10000)continue;
        try {
          await this.dispatch(entry,generation);
          if(!activated&&committed.has(entry.phase))occupied++;
        } catch {
          entry.phase=committed.has(entry.phase)?'uncertain':'review';this.save();break;
        }
      }
    } catch {
      this.reason='mac-queue-check-failed';
      await this.transport.close().catch(()=>{});
    } finally {this.busy=false;}
  }
  async close() {
    this.enabled=false;this.generation++;
    await this.transport.close();
  }
}

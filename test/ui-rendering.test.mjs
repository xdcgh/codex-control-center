import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { transformWithOxc } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

function withExplicitExtension(source, moduleName) {
  return source.replaceAll(`'./${moduleName}'`, `'./${moduleName}.mjs'`)
    .replaceAll(`"./${moduleName}"`, `"./${moduleName}.mjs"`);
}

async function loadComponent() {
  fs.mkdirSync(path.resolve('node_modules/.cache'), { recursive: true });
  const dir = fs.mkdtempSync(path.resolve('node_modules/.cache/render-regression-'));
  const compile = async (sourcePath, outputName) => {
    const source = fs.readFileSync(sourcePath, 'utf8');
    const result = await transformWithOxc(source, outputName, { jsx: { runtime: 'automatic' } });
    return result.code;
  };
  const core = await compile('ui/src/i18n-core.ts', 'i18n-core.ts');
  const i18n = withExplicitExtension(await compile('ui/src/i18n.ts', 'i18n.ts'), 'i18n-core');
  const component = withExplicitExtension(withExplicitExtension(await compile('ui/src/StatisticsComparison.tsx', 'StatisticsComparison.tsx'), 'i18n'), 'i18n-core');
  const thread = withExplicitExtension(withExplicitExtension(await compile('ui/src/ThreadDetails.tsx', 'ThreadDetails.tsx'), 'i18n'), 'i18n-core');
  fs.writeFileSync(path.join(dir, 'i18n-core.mjs'), core);
  fs.writeFileSync(path.join(dir, 'i18n.mjs'), i18n);
  fs.writeFileSync(path.join(dir, 'comparison.mjs'), component);
  fs.writeFileSync(path.join(dir, 'thread.mjs'), thread);
  const runtime = withExplicitExtension(await compile('ui/src/RuntimeDiagnostics.tsx', 'RuntimeDiagnostics.tsx'), 'i18n');
  fs.writeFileSync(path.join(dir, 'runtime.mjs'), runtime);
  const account = withExplicitExtension(await compile('ui/src/AccountActivity.tsx', 'AccountActivity.tsx'), 'i18n');
  fs.writeFileSync(path.join(dir, 'account.mjs'), account);
  fs.writeFileSync(path.join(dir, 'mac-catalog.mjs'), withExplicitExtension(await compile('ui/src/MacSessionCatalog.tsx', 'MacSessionCatalog.tsx'), 'i18n'));
  fs.writeFileSync(path.join(dir, 'mac-recovery.mjs'), withExplicitExtension(await compile('ui/src/MacRecovery.tsx', 'MacRecovery.tsx'), 'i18n'));
  fs.writeFileSync(path.join(dir, 'mac-activity.mjs'), withExplicitExtension(await compile('ui/src/MacActivity.tsx', 'MacActivity.tsx'), 'i18n'));
  return {
    macActivity: await import(pathToFileURL(path.join(dir, 'mac-activity.mjs'))),
    macRecovery: await import(pathToFileURL(path.join(dir, 'mac-recovery.mjs'))),
    macCatalog: await import(pathToFileURL(path.join(dir, 'mac-catalog.mjs'))),
    module: await import(pathToFileURL(path.join(dir, 'comparison.mjs'))),
    thread: await import(pathToFileURL(path.join(dir, 'thread.mjs'))),
    runtime: await import(pathToFileURL(path.join(dir, 'runtime.mjs'))),
    account: await import(pathToFileURL(path.join(dir, 'account.mjs'))),
    i18n: await import(pathToFileURL(path.join(dir, 'i18n.mjs'))),
    close: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

const fixtureData = {
  groups: [
    {
      provider: 'provider-one', model: 'test-model', serviceTier: 'Unknown', rawServiceTiers: { Unknown: 10 },
      metrics: { wall: { label: 'Observed turn wall time', mean: null, p50: null, p95: null, min: null, max: null, samples: 0, missing: 10 } },
    },
    { model: 'test-model', provider: 'provider-two', rawServiceTiers: [], metrics: {} },
    { model: 'missing-metrics', rawServiceTiers: [] },
  ],
};

test('performance renderer preserves production tier maps and unavailable values in English and Chinese', async () => {
  const fixture = await loadComponent();
  try {
    fixture.i18n.setLocalePreferences({ language: 'en' });
    const english = renderToStaticMarkup(React.createElement(fixture.module.PerformanceComparison, { data: fixtureData }));
    assert.match(english, /Unknown: 10/);
    assert.match(english, /provider-one \/ test-model/);
    assert.match(english, /provider-two \/ test-model/);
    assert.match(english, /Unknown provider/);
    assert.match(english, /Unavailable: no metric observations/);
    assert.match(english, /Observed turn wall time/);

    fixture.i18n.setLocalePreferences({ language: 'zh-CN' });
    const chinese = renderToStaticMarkup(React.createElement(fixture.module.PerformanceComparison, { data: fixtureData }));
    assert.match(chinese, /按模型与档位统计的观测轮次性能/);
    assert.match(chinese, /不可用：暂无指标观测/);
    assert.match(chinese, /观测轮次总耗时/);
    assert.match(chinese, /未知提供方/);
    assert.match(chinese, /provider-one \/ test-model/);
    assert.match(chinese, /provider-two \/ test-model/);
    assert.match(chinese, /未知: 10/);

    assert.doesNotThrow(() => renderToStaticMarkup(React.createElement(fixture.module.PerformanceComparison, { data: { groups: [] } })));
    assert.doesNotThrow(() => renderToStaticMarkup(React.createElement(fixture.module.PerformanceComparison, { data: null })));
  } finally {
    fixture.close();
  }
});

test('statistics renderer localizes quality labels but leaves dynamic model IDs and ledger data intact', async () => {
  const fixture = await loadComponent();
  const props = {
    privacy: false,
    groupBy: 'model',
    groups: [{ key: 'test-model', ledger: 'response', requestCount: null, requestCountQuality: 'Unavailable', averageRequestInput: 125, inputP50: 100, inputP95: 250, cacheHitRatio: 0.25, tokens: {}, tierRequestCounts: { unknown: 3 } }],
  };
  try {
    fixture.i18n.setLocalePreferences({ language: 'en' });
    const english = renderToStaticMarkup(React.createElement(fixture.module.StatisticsComparison, props));
    assert.match(english, /test-model/);
    assert.doesNotMatch(english, /&quot;test-model&quot;/);
    assert.match(english, /Unavailable/);
    assert.match(english, /Unknown: 3/);
    assert.match(english, /125 \/ 100 \/ 250/);
    assert.match(english, /25%/);

    fixture.i18n.setLocalePreferences({ language: 'zh-CN' });
    const chinese = renderToStaticMarkup(React.createElement(fixture.module.StatisticsComparison, props));
    assert.match(chinese, /模型、档位与上下文对比/);
    assert.match(chinese, /不可用/);
    assert.match(chinese, /test-model/);
    assert.match(chinese, /未知: 3/);
  } finally {
    fixture.close();
  }
});

test('ThreadDetails renders known metadata in both languages while unknown values and flags stay exact', async () => {
  const fixture = await loadComponent();
  const task = {threadId:'fixture-thread',phase:'watching',currentTurnStatus:'inProgress',collaborationMode:'default',runtimeType:'active',runtimeFlags:['default','vendor/new-runtime-flag'],metadataSource:'verified-desktop-snapshot',goalAttribution:{status:'Observed',reason:'explicit-no-current-goal'},policy:{}};
  try {
    fixture.i18n.setLocalePreferences({language:'en'});
    const english=renderToStaticMarkup(React.createElement(fixture.thread.default,{task,privacy:false}));
    assert.ok(english.includes('<small>CollaborationMode</small><strong>Default mode</strong>'));
    assert.ok(english.includes('<small>Runtime</small><strong>Active</strong>'));
    assert.match(english,/No current Goal reported/);
    fixture.i18n.setLocalePreferences({language:'zh-CN'});
    const chinese=renderToStaticMarkup(React.createElement(fixture.thread.default,{task,privacy:false}));
    assert.ok(chinese.includes('<small>协作模式</small><strong>默认模式</strong>'));
    assert.ok(chinese.includes('<small>运行环境</small><strong>活跃</strong>'));
    assert.match(chinese,/已报告当前无 Goal/);
    assert.match(chinese,/default, vendor\/new-runtime-flag/);
    assert.match(chinese,/verified-desktop-snapshot/);
    const unknown=renderToStaticMarkup(React.createElement(fixture.thread.default,{task:{...task,collaborationMode:'vendor/new-mode',runtimeType:'new-runtime',goalAttribution:{status:'Unavailable',reason:'unrecognized-goal-relation'}},privacy:false}));
    assert.match(unknown,/vendor\/new-mode/);
    assert.match(unknown,/new-runtime/);
    assert.match(unknown,/unrecognized-goal-relation/);
  } finally {fixture.close();}
});

test('inventory and count placeholders localize by field without translating real model or tier identifiers', async () => {
 const fixture=await loadComponent();
 try {
  const props={privacy:false,groupBy:'model',groups:[{key:'Counter inventory (unknown attribution)',ledger:'baseline-counter-inventory'},{key:'default',ledger:'response',tierRequestCounts:{default:9,Unknown:246},collaborationModeCounts:{default:2}},{key:'Counter inventory (unknown attribution)',ledger:'response'}]};
  fixture.i18n.setLocalePreferences({language:'en'});
  const english=renderToStaticMarkup(React.createElement(fixture.module.StatisticsComparison,props));
  assert.ok(english.includes('Counter inventory (unknown attribution)'));
  assert.match(english,/Unknown: 246/);
  fixture.i18n.setLocalePreferences({language:'zh-CN'});
  const chinese=renderToStaticMarkup(React.createElement(fixture.module.StatisticsComparison,props));
  assert.match(chinese,/计数存量（归因未知）/);
  assert.match(chinese,/未知: 246/);
  assert.match(chinese,/default: 9/);
  assert.match(chinese,/默认模式: 2/);
  assert.ok(chinese.includes('<td>default<small>response'));
  assert.ok(chinese.includes('<td>Counter inventory (unknown attribution)<small>response'));
 }finally{fixture.close();}
});

test('diagnostic inventory and Goal counters render distinct evidence in both languages; repository privacy hides keys',async()=>{
 const f=await loadComponent();try{const diagnostic={rows:[{label:'Model catalog',source:'Official model/list',observedAt:null,ageMs:null,freshness:'Unavailable',coverage:'Unavailable',reason:'Catalog listing does not establish model entitlement'},{label:'Last quota poll',source:'Official account/rateLimits/read',observedAt:1800000000000,ageMs:60000,freshness:'Stale',coverage:'Observed',reason:'Reported windows only; missing windows remain unavailable'}],coverage:[{ledger:'baseline-counter-inventory',records:1,missingTotalTokens:1,missingModel:1}],limits:['Global and fork consumption are unverified']};for(const language of ['en','zh-CN']){f.i18n.setLocalePreferences({language});const html=renderToStaticMarkup(React.createElement(f.runtime.DiagnosticsInventory,{data:diagnostic}));assert.match(html,language==='en'?/No recorded observation time/:/没有已记录的观测时间/);assert.match(html,language==='en'?/Stale/:/观测已过期/);assert.match(html,language==='en'?/Baseline counter inventory/:/基线计数器清单/);const goalProps={presence:'present',status:'budgetLimited',tokenBudget:null,tokenBudgetState:'not-provided',tokensUsed:321,timeUsedSeconds:42,observedAt:1800000000000,source:'verified-desktop-ipc'};const budget=renderToStaticMarkup(React.createElement(f.thread.GoalDetails,{goal:goalProps}));const quota=renderToStaticMarkup(React.createElement(f.thread.GoalDetails,{goal:{...goalProps,status:'usageLimited'}}));assert.match(budget,language==='en'?/Goal budget limited/:/Goal 预算已用尽/);assert.match(quota,language==='en'?/Goal usage limited/:/Goal 受额度限制/);assert.match(budget,/321/);assert.match(budget,language==='en'?/Token budget not provided/:/未提供 Token 预算/);const privateRepo=renderToStaticMarkup(React.createElement(f.module.StatisticsComparison,{privacy:true,groupBy:'repository',groups:[{key:'PRIVATE_REPO_PATH',ledger:'response'}]}));assert.doesNotMatch(privateRepo,/PRIVATE_REPO_PATH/);const shownRepo=renderToStaticMarkup(React.createElement(f.module.StatisticsComparison,{privacy:false,groupBy:'repository',groups:[{key:'PRIVATE_REPO_PATH',ledger:'response'}]}));assert.match(shownRepo,/PRIVATE_REPO_PATH/);}}finally{f.close();}
});

test('diagnostics retry clears a transient error and preserves last evidence on a later failure',async()=>{const f=await loadComponent();try{let state={data:null,error:''},fail=true;const evidence={rows:[],coverage:null,limits:[]};const request=async()=>{if(fail)throw Error('temporary unavailable');return evidence};const commit=update=>state={...state,...update};await f.runtime.loadDiagnosticsInventory(request,commit);assert.match(state.error,/temporary unavailable/);assert.equal(state.data,null);fail=false;await f.runtime.loadDiagnosticsInventory(request,commit);assert.equal(state.error,'');assert.deepEqual(state.data,evidence);fail=true;await f.runtime.loadDiagnosticsInventory(request,commit);assert.deepEqual(state.data,evidence);assert.notEqual(state.error,'');}finally{f.close()}});
test('official account activity renders an independent scope and nullable thread usage in both languages',async()=>{const f=await loadComponent();try{const data={source:'official-app-server:account/usage/read',status:'Partial',fetchedAt:1800000000000,summary:{lifetimeTokens:1234,peakDailyTokens:null,longestRunningTurnSec:42,currentStreakDays:2,longestStreakDays:3},dailyBuckets:[{startDate:'2027-01-15',tokens:123}],threadUsage:{status:'Unavailable'}};for(const language of ['en','zh-CN']){f.i18n.setLocalePreferences({language});const html=renderToStaticMarkup(React.createElement(f.account.AccountActivityDetails,{data}));assert.match(html,/1,234/);assert.match(html,language==='en'?/Peak daily activity tokens/:/单日活动 Token 峰值/);assert.match(html,language==='en'?/Missing thread usage is unavailable, not zero/:/线程用量缺失表示不可用，不代表零/);assert.match(html,language==='en'?/Unavailable/:/不可用/);assert.match(html,/2027-01-15/);assert.doesNotMatch(html,/cumulative-delta: 1234/);}}finally{f.close()}});

test('tool activity UI separates pending requests, observed execution and non-actionable inactivity in both languages',async()=>{
 const fixture=await loadComponent();try{
  const activity={source:'local-session-log',status:'ObservedPendingRequest',lastEventAt:1790000001000,pendingRequests:2,executingTools:0,indexedAt:1790000002000,heuristic:{status:'HeuristicSuspectedInactivity',automaticAction:false}};
  fixture.i18n.setLocalePreferences({language:'en'});
  const english=renderToStaticMarkup(React.createElement(fixture.thread.ActivityDetails,{activity}));
  assert.match(english,/Observed pending tool request/);assert.match(english,/Last event activity/);assert.match(english,/Authoritative current tool state/);assert.match(english,/Suspected inactivity \(heuristic\)/);assert.match(english,/never triggers recovery/);
  fixture.i18n.setLocalePreferences({language:'zh-CN'});
  const chinese=renderToStaticMarkup(React.createElement(fixture.thread.ActivityDetails,{activity}));
  assert.match(chinese,/观测到待返回的工具请求/);assert.match(chinese,/最近事件活动/);assert.match(chinese,/疑似无活动（启发式）/);assert.match(chinese,/此提示不会触发恢复/);assert.match(chinese,/local-session-log/);
  const execution=renderToStaticMarkup(React.createElement(fixture.thread.ActivityStatus,{activity:{...activity,status:'ObservedExecuting'}}));assert.match(execution,/观测到工具执行/);
  const missing=renderToStaticMarkup(React.createElement(fixture.thread.ActivityDetails,{}));assert.match(missing,/不可用/);assert.doesNotMatch(missing,/疑似无活动（启发式）/);assert.doesNotMatch(missing,/<strong>0<\/strong>/);
 }finally{fixture.close();}
});

test('known activity missing-source reasons localize without translating unknown diagnostic identifiers',async()=>{
 const fixture=await loadComponent();try{
 fixture.i18n.setLocalePreferences({language:'zh-CN'});
 const known=renderToStaticMarkup(React.createElement(fixture.thread.ActivityDetails,{activity:{status:'Unavailable',reason:'event-source-stale-or-detached'}}));assert.match(known,/事件来源已过期或已脱离观测/);assert.doesNotMatch(known,/疑似无活动（启发式）/);
 const unknown=renderToStaticMarkup(React.createElement(fixture.thread.ActivityDetails,{activity:{status:'Unavailable',reason:'vendor-new-diagnostic-code'}}));assert.match(unknown,/vendor-new-diagnostic-code/);
 }finally{fixture.close();}
});


test('macOS metadata catalog renders bilingual read-only records without exposing private titles or identifiers', async () => {
 const loaded=await loadComponent();
 try {
  const Component=loaded.macCatalog.default;
  const catalog={status:'available',observedAt:1700000000000,items:[{threadId:'private-thread-id',title:'Sensitive title',modelId:'fixture-model',updatedAt:1700000000000}]};
  for(const language of ['en','zh-CN']) {
   loaded.i18n.setLocalePreferences({language});
   const html=renderToStaticMarkup(React.createElement(Component,{catalog,privacy:true}));
   assert.doesNotMatch(html,/Sensitive title|private-thread-id|<button|<input|<select/);
   assert.match(html,/fixture-model/);
   assert.match(html,language==='en'?/not live session status/:/不代表实时会话状态/);
   const visible=renderToStaticMarkup(React.createElement(Component,{catalog,privacy:false}));
   assert.match(visible,/Sensitive title/);
  }
  loaded.i18n.setLocalePreferences({language:'en'});
  assert.match(renderToStaticMarkup(React.createElement(Component,{privacy:true})),/Session catalog unavailable/);
  assert.match(renderToStaticMarkup(React.createElement(Component,{privacy:true,catalog:{...catalog,items:[]}})),/No recent session records/);
 } finally {loaded.close();}
});


test('macOS recovery separates queue confirmation from continuation with truthful metrics and gated toggle', async()=>{
 const loaded=await loadComponent();
 try{
  const state={available:true,enabled:true,reason:'available',tracked:7,waiting:3,pending:2,confirmed:1,attention:1};
  for(const language of ['en','zh-CN']){
   loaded.i18n.setLocalePreferences({language});
   const html=renderToStaticMarkup(React.createElement(loaded.macRecovery.MacRecovery,{state,onEnabled:()=>{}}));
   assert.match(html,/<b>7<\/b>/);assert.match(html,/<b>3<\/b>/);
   assert.match(html,/type="checkbox"/);assert.doesNotMatch(html,/<button/);
   assert.match(html,language==='en'?/Enqueue acknowledgement is not confirmation/:/队列接收确认不代表/);
  }
  loaded.i18n.setLocalePreferences({language:'en'});
  const unavailable=renderToStaticMarkup(React.createElement(loaded.macRecovery.MacRecovery,{state:{...state,available:false,tracked:undefined},onEnabled:()=>{}}));
  assert.match(unavailable,/disabled=""/);assert.match(unavailable,/Tracked tasks <b>Unavailable/);
 }finally{loaded.close();}
});

test('Mac activity remains private, partial and expiry-aware without session controls',async()=>{
 const loaded=await loadComponent();try{
  loaded.i18n.setLocalePreferences({language:'en'});
  const now=1700000000000;
  const activity={status:'partial',observedAt:now,items:[{threadId:'secret-id',project:'private-project',title:'secret-title',modelId:null,startedAt:now-60000,updatedAt:now,status:'running'}]};
  const render=(privacy,time=now)=>renderToStaticMarkup(React.createElement(loaded.macActivity.default,{activity,privacy,now:time}));
  const html=render(true);assert.match(html,/Project 1/);assert.match(html,/Partial activity coverage/);assert.match(html,/Observed running/);assert.doesNotMatch(html,/secret-id|private-project|secret-title|<button|<input/);
  assert.match(render(false),/private-project/);
  const mini=renderToStaticMarkup(React.createElement(loaded.macActivity.default,{activity,privacy:true,now,mini:true}));
  assert.doesNotMatch(mini,/<section|<article|<h2|secret-title/);assert.match(mini,/Observed running/);
  assert.deepEqual(loaded.macActivity.observedCounts(activity,now),{running:1});
  assert.deepEqual(loaded.macActivity.observedCounts(activity,now+46000),{running:undefined});
  const expired=render(true,now+46000);assert.match(expired,/Observation expired/);assert.doesNotMatch(expired,/Observed running/);
  loaded.i18n.setLocalePreferences({language:'zh-CN'});assert.match(render(true),/项目名已隐藏/);
 }finally{loaded.close();}
});

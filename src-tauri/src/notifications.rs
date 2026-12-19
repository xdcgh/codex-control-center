use serde_json::Value;
use std::collections::HashSet;
pub const TYPES:[&str;8]=["quotaExhausted","taskWaiting","quotaRecovered","threadResumed","resumeFailed","unknownVersion","weeklyLow","naturalCycle"];
pub struct Notice{pub kind:&'static str,pub title:&'static str,pub body:&'static str}
/// Explicit user-triggered test; never enters the recovery planner or its event ledger.
pub fn test_notice(prefs:&Value)->Option<Notice>{if prefs["notifications"].as_bool().unwrap_or(true){Some(Notice{kind:"test",title:"Notification test (TEST)",body:"This is a notification test only. No task or quota state changed."})}else{None}}
#[derive(Default)]
pub struct Planner{seen:HashSet<String>,last_event:Option<u64>}
impl Planner{
 pub fn enabled(prefs:&Value,kind:&str)->bool{prefs["notifications"].as_bool().unwrap_or(true)&&prefs["notificationTypes"][kind].as_bool().unwrap_or(true)}
 fn add(&mut self,output:&mut Vec<Notice>,kind:&'static str,key:String,title:&'static str,body:&'static str){if self.seen.insert(format!("{kind}:{key}")){output.push(Notice{kind,title,body});}}
 pub fn plan(&mut self,previous:Option<&Value>,current:&Value,events:&[Value],natural:Option<&Value>)->Vec<Notice>{
  let mut out=Vec::new();
  if let Some(old)=previous{
   if old["quota"]["known"]==true&&current["quota"]["known"]==true&&old["quota"]["ready"]==false&&current["quota"]["ready"]==true{self.add(&mut out,"quotaRecovered",current["lastQuotaPollAt"].to_string(),"Codex quota recovered","All blocking windows are available.");}
   if old["quota"]["ready"]==true&&current["quota"]["ready"]==false&&current["quota"]["known"]==true{self.add(&mut out,"quotaExhausted",current["lastQuotaPollAt"].to_string(),"Codex quota exhausted","Eligible work is waiting for real quota recovery.");}
  }
  if current["macRecovery"]["available"]!=true&&current["compatibility"]["verified"]==false&&current["compatibility"]["status"]!="not-probed"{self.add(&mut out,"unknownVersion",format!("{}:{}:{}",current["compatibility"]["cliVersion"],current["compatibility"]["desktopVersion"],current["compatibility"]["status"]),"Codex compatibility not verified","Automatic recovery is in safe mode. Run Doctor.");}
  if let Some(window)=current["quota"]["windows"].as_array().and_then(|windows|windows.iter().find(|w|w["durationMinutes"]==10080)){
   if window["remainingPercent"].as_f64().map(|p|p<=10.0).unwrap_or(false){self.add(&mut out,"weeklyLow",window["resetsAt"].to_string(),"Weekly Codex quota is low","The 7-day window has 10% or less remaining.");}
  }
  let maximum=events.iter().filter_map(|e|e["id"].as_u64()).max();
  if let Some(last)=self.last_event{
   for event in events.iter().filter(|e|e["id"].as_u64().map(|id|id>last).unwrap_or(false)){
    let key=event["id"].to_string();match event["event"].as_str().unwrap_or(""){
     "task-state" if event["details"]["phase"]=="waitingQuota"=>self.add(&mut out,"taskWaiting",key,"Codex task waiting","A quota-stopped task is safely queued."),
     "auto-resumed" if event["details"]["manual"]!=true=>self.add(&mut out,"threadResumed",key,"Codex thread resumed automatically","The original task was resumed after fresh safety checks."),
     "resume-needs-attention"=>self.add(&mut out,"resumeFailed",key,"Codex recovery needs attention","Automatic retries stopped. Review the task in Dashboard."),
     "task-state" if event["details"]["phase"]=="needsAttention"=>self.add(&mut out,"resumeFailed",key,"Codex recovery needs attention","Automatic retries stopped. Review the task in Dashboard."),_=>{}
    }
   }
  }
  if maximum.is_some(){self.last_event=maximum;}
  if let Some(report)=natural{if report["json"]["schemaVersion"]==1{if let Some(cycles)=report["json"]["cycles"].as_array(){for cycle in cycles{
   // Only full recorder PASS means real provenance and final task/Goal outcome;
   // an episode PASS while the Goal is pending is deliberately insufficient.
   if cycle["status"]=="PASS"{if let Some(fingerprint)=cycle["cycleFingerprint"].as_str().filter(|id|!id.is_empty()){
    self.add(&mut out,"naturalCycle",fingerprint.to_string(),"Natural Codex quota cycle completed","Real exhaustion, recovery, resumption and task completion were observed.");
   }}
  }}}}
  out
 }
}
#[cfg(test)]mod tests{
 use super::*;use serde_json::json;
 #[test]fn explicit_test_respects_master_and_is_not_a_recovery_event(){let prefs=json!({"notifications":false});assert!(test_notice(&prefs).is_none());let enabled=json!({"notifications":true,"notificationTypes":{"quotaRecovered":false}});let before=enabled.clone();let notice=test_notice(&enabled).unwrap();assert_eq!(notice.kind,"test");assert!(notice.title.contains("TEST"));assert!(!TYPES.contains(&notice.kind));assert_eq!(enabled,before);}

 #[test]fn toggles_are_independent_and_master_disables_all(){let prefs=json!({"notifications":true,"notificationTypes":{"quotaExhausted":false}});assert!(!Planner::enabled(&prefs,"quotaExhausted"));assert!(Planner::enabled(&prefs,"threadResumed"));assert!(!Planner::enabled(&json!({"notifications":false}),"threadResumed"));}
 #[test]fn actual_transitions_and_events_are_not_repeated(){let mut planner=Planner::default();let ready=json!({"quota":{"ready":true,"known":true},"compatibility":{"verified":true},"lastQuotaPollAt":1});assert!(planner.plan(None,&ready,&[json!({"id":1,"event":"auto-resumed"})],None).is_empty());let limited=json!({"quota":{"ready":false,"known":true},"compatibility":{"verified":true},"lastQuotaPollAt":2});let events=vec![json!({"id":2,"event":"auto-resumed","details":{"manual":false}})];let notices=planner.plan(Some(&ready),&limited,&events,None);assert_eq!(notices.len(),2);assert!(planner.plan(Some(&limited),&limited,&events,None).is_empty());}
 #[test]fn pending_or_simulated_natural_reports_never_notify_completion(){let mut planner=Planner::default();let current=json!({"compatibility":{"verified":true}});for status in ["INCOMPLETE","SIMULATED","UNKNOWN"]{let report=json!({"json":{"schemaVersion":1,"status":status,"cycles":[{"cycleFingerprint":"unit-pending","status":status,"episode":{"status":"PASS"},"goalOutcome":"PENDING"}]}});assert!(planner.plan(None,&current,&[],Some(&report)).is_empty());}let pass=json!({"json":{"schemaVersion":1,"status":"PASS","cycles":[{"cycleFingerprint":"unit-completed","status":"PASS","goalOutcome":"COMPLETED"}]}});assert_eq!(planner.plan(None,&current,&[],Some(&pass)).len(),1);assert!(planner.plan(None,&current,&[],Some(&pass)).is_empty());}
 #[test]fn a_completed_cycle_notifies_once_even_when_historical_cycles_failed(){let mut planner=Planner::default();let current=json!({"compatibility":{"verified":true}});let mixed=json!({"json":{"schemaVersion":1,"status":"FAIL","cycles":[{"cycleFingerprint":"old-failed","status":"FAIL"},{"cycleFingerprint":"new-completed","status":"PASS","goalOutcome":"COMPLETED"},{"cycleFingerprint":"still-pending","status":"INCOMPLETE","episode":{"status":"PASS"},"goalOutcome":"PENDING"},{"cycleFingerprint":"simulated","status":"SIMULATED"}]}});let notices=planner.plan(None,&current,&[],Some(&mixed));assert_eq!(notices.len(),1);assert_eq!(notices[0].kind,"naturalCycle");assert!(planner.plan(None,&current,&[],Some(&mixed)).is_empty());let later=json!({"json":{"schemaVersion":1,"status":"INCOMPLETE","cycles":[{"cycleFingerprint":"new-completed","status":"PASS"},{"cycleFingerprint":"second-completed","status":"PASS"}]}});assert_eq!(planner.plan(None,&current,&[],Some(&later)).len(),1);}
}

#[cfg(test)]mod connectivity_tests {
 use super::*;use serde_json::json;
 #[test]fn reconnecting_from_unknown_quota_is_not_recovery(){
  let mut planner=Planner::default();
  let offline=json!({"quota":{"known":false,"ready":false},"compatibility":{"verified":true}});
  let ready=json!({"quota":{"known":true,"ready":true},"compatibility":{"verified":true},"lastQuotaPollAt":3});
  assert!(planner.plan(Some(&offline),&ready,&[],None).is_empty());
  let exhausted=json!({"quota":{"known":true,"ready":false},"compatibility":{"verified":true}});
  let notices=planner.plan(Some(&exhausted),&ready,&[],None);
  assert_eq!(notices.len(),1);assert_eq!(notices[0].kind,"quotaRecovered");
 }
}

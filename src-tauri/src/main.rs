#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde_json::{json, Value};
use std::{fs, path::PathBuf, sync::Mutex, time::Duration};
use tauri::{Emitter, Manager, menu::{Menu, MenuItem}, tray::{TrayIconBuilder, TrayIconEvent, MouseButton, MouseButtonState}};
use tauri_plugin_autostart::ManagerExt as AutostartExt;
use tauri_plugin_notification::NotificationExt;
#[cfg(windows)]
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
mod pipe_helper;
#[cfg(target_os="macos")] mod mac_client;
#[cfg(target_os="macos")] mod mac_owner_proof;
#[cfg(target_os="macos")] mod mac_lifecycle;
mod config_binding;
mod notifications;
mod locale;
struct TrayLabels {#[cfg(target_os="macos")] compact:MenuItem<tauri::Wry>,items:Vec<MenuItem<tauri::Wry>>,snapshot:Mutex<Option<Value>>}
fn refresh_tray(app:&tauri::AppHandle,prefs:&Value){
 let language=locale::preference_locale(prefs);
 for window in app.webview_windows().values(){let _=window.set_title(&locale::text(language,"Codex Control Center"));}
 let Some(labels)=app.try_state::<TrayLabels>()else{return;};
 #[cfg(target_os="macos")] let _=labels.compact.set_text(&locale::text(language,"Quick Overview"));
 for (item,text) in labels.items.iter().skip(3).zip(["Open Dashboard","Open Threads","Show Widget","Refresh","Pause Auto Resume","Resume Eligible Tasks",if cfg!(target_os="macos"){"Start at Login"}else{"Start with Windows"},"Diagnostics","Exit UI (keep background service)","Exit UI and background service"]){let _=item.set_text(locale::text(language,text));}
 let snapshot=labels.snapshot.lock().ok().and_then(|value|value.clone());let mut quota_labels=Vec::new();
 for(index,duration,label)in [(0,300,"5h"),(1,10080,"7d")]{let window=snapshot.as_ref().and_then(|s|s["quota"]["windows"].as_array()).and_then(|windows|windows.iter().find(|w|w["durationMinutes"]==duration));let reset=locale::reset_time(language,window.and_then(|w|w["resetsAt"].as_i64()),duration==10080);let text=locale::quota_label(language,label,window.and_then(|w|w["remainingPercent"].as_f64()),&reset);let _=labels.items[index].set_text(&text);quota_labels.push(text);}
 let tasks=snapshot.as_ref().and_then(|s|s["tasks"].as_array());let working=tasks.map(|t|t.iter().filter(|t|t["phase"]=="watching"&&t["reason"]=="running").count()).unwrap_or(0);let waiting=tasks.map(|t|t.iter().filter(|t|t["phase"]=="waitingQuota").count()).unwrap_or(0);let summary=if cfg!(target_os="macos"){locale::text(language,"Read-only monitoring")}else if tasks.is_some(){locale::running_label(language,working,waiting)}else{format!("{}: {} · {}: {}",locale::text(language,"Running"),locale::text(language,"unavailable"),locale::text(language,"Waiting quota"),locale::text(language,"unavailable"))};let _=labels.items[2].set_text(summary);
 if let Some(icon)=app.tray_by_id("main-tray"){let _=icon.set_tooltip(Some(format!("{}\n{}",locale::text(language,"Codex Control Center"),quota_labels.join("\n"))));}
}

struct Service { config: PathBuf, preferences: Mutex<Value>, preferences_file: PathBuf,startup_error:Option<String> }

fn core_assets(app:&tauri::AppHandle)->Result<(PathBuf,PathBuf),String>{
 let resources=app.path().resource_dir().map_err(|_|"resources-unavailable")?;
 let executable=if cfg!(target_os="macos"){"node"}else{"node.exe"};
 let node=resources.join(executable);
 #[cfg(debug_assertions)]
 if !node.is_file(){
   let root=PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
   return Ok((root.join(".packaged").join(executable),root.join("src")));
 }
 Ok((node,resources.join("core/src")))
}
fn owner_anchor(app:&tauri::AppHandle)->Result<PathBuf,String>{
 let (node,source)=core_assets(app)?;let mut command=std::process::Command::new(node);command.arg("--disable-warning=ExperimentalWarning").arg(source.join("core/ownership.mjs")).arg("--print-anchor");
 #[cfg(windows)] {use std::os::windows::process::CommandExt;command.creation_flags(0x08000000);}
 let output=command.stderr(std::process::Stdio::null()).output().map_err(|_|"owner-anchor-unavailable")?;
 let value:Value=serde_json::from_slice(&output.stdout).map_err(|_|"owner-anchor-response-invalid")?;
 if !output.status.success(){return Err(value["error"].as_str().unwrap_or("owner-anchor-unavailable").to_string());}
 Ok(PathBuf::from(value["anchor"].as_str().ok_or("owner-anchor-invalid")?))
}

fn discover_config(app: &tauri::AppHandle) -> Result<PathBuf,String> {
    let anchor=owner_anchor(app)?;let profile=anchor.parent().ok_or("owner-profile-unavailable")?.to_path_buf();
    let explicit=std::env::var("CODEX_CONTROL_CENTER_CONFIG").ok().map(PathBuf::from);
    if let Some(config)=config_binding::choose_existing(&profile,explicit.as_deref())?{config_binding::establish(&profile,&config)?;return Ok(config);}
    let local=profile.join("config.json");
    if local.is_file(){return Ok(local);}
    #[cfg(debug_assertions)] { let dev=PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../runtime/config.json");if dev.is_file(){let dev=fs::canonicalize(dev).map_err(|_|"configuration-canonical-path-unavailable")?;config_binding::establish(&profile,&dev)?;return Ok(dev);} }
    let (node,source)=core_assets(app)?;
    let mut command=std::process::Command::new(node);
    command.arg(source.parent().ok_or("core-directory-unavailable")?.join("scripts/discover-config.mjs")).arg(&local);
    #[cfg(windows)] {use std::os::windows::process::CommandExt;command.creation_flags(0x08000000);}
    if command.stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).status().map_err(|_|"configuration-discovery-failed")?.success(){config_binding::establish(&profile,&local)?;Ok(local)}else{Err("Open Codex Desktop and sign in, then restart.".into())}
}

fn config_value(service:&Service)->Result<Value,String>{if let Some(reason)=&service.startup_error{return Err(reason.clone());}serde_json::from_slice(&fs::read(&service.config).map_err(|_|"configuration-unavailable")?).map_err(|_|"configuration-invalid".into())}

async fn request(service:&Service,method:&str,params:Value)->Result<Value,String>{
    #[cfg(target_os="macos")]
    if !mac_client::allowed(method, &params) { return Err("macos-observation-only".into()); }
    let config=config_value(service)?;
    let descriptor=PathBuf::from(config["stateDirectory"].as_str().ok_or("state-directory-missing")?).join("broker/owner.json");
    #[cfg(target_os="macos")]
    { mac_client::request(&descriptor,method,params).await }
    #[cfg(windows)] {
    let value:Value=serde_json::from_slice(&fs::read(&descriptor).map_err(|_|"Background service is not connected.")?).map_err(|_|"owner-descriptor-invalid")?;
    let pipe=value["pipe"].as_str().ok_or("owner-pipe-missing")?;
    if !pipe.starts_with("\\\\.\\pipe\\codex-control-center-"){return Err("non-local-pipe-rejected".into());}
    let token=value["token"].as_str().ok_or("owner-authentication-unavailable")?;
      let client=tokio::net::windows::named_pipe::ClientOptions::new().open(pipe).map_err(|_|"Background service is unavailable.")?;
      let (read,mut write)=tokio::io::split(client);let mut reader=BufReader::new(read);
      let authentication=json!({"id":0,"method":"authenticate","params":{"token":token}}).to_string()+"\n";
      write.write_all(authentication.as_bytes()).await.map_err(|_|"broker-authentication-write-failed")?;
      let mut line=String::new();tokio::time::timeout(Duration::from_secs(10),reader.read_line(&mut line)).await.map_err(|_|"broker-authentication-timeout")?.map_err(|_|"broker-authentication-read-failed")?;
      let auth:Value=serde_json::from_str(&line).map_err(|_|"broker-response-invalid")?;
      if auth["result"]["authenticated"]!=true{return Err("broker-authentication-rejected".into());}
      let message=json!({"id":1,"method":method,"params":params}).to_string()+"\n";
      if message.len()>65536{return Err("request-too-large".into());}
      write.write_all(message.as_bytes()).await.map_err(|_|"broker-write-failed")?;line.clear();
      tokio::time::timeout(Duration::from_secs(40),reader.read_line(&mut line)).await.map_err(|_|"broker-request-timeout")?.map_err(|_|"broker-read-failed")?;
      if line.len()>16*1024*1024{return Err("broker-response-too-large".into());}
      let response:Value=serde_json::from_str(&line).map_err(|_|"broker-response-invalid")?;
      if let Some(error)=response.get("error"){return Err(error["message"].as_str().unwrap_or("request-failed").to_string());}
      Ok(response["result"].clone())
    }
    #[cfg(not(any(windows, target_os="macos")))] {let _=(descriptor,method,params);Err("Unsupported desktop platform.".into())}
}

async fn ensure_owner(app:&tauri::AppHandle)->Result<(),String>{
    #[cfg(target_os="macos")] let _guard=mac_lifecycle::startup_guard().await?;
    let service=app.try_state::<Service>().ok_or("app-starting")?;
    if request(&service,"snapshot",json!({})).await.is_ok(){return Ok(());}
    let config=config_value(&service)?;
    if let Some(legacy)=config["legacyStateDirectory"].as_str(){
        let control:Value=serde_json::from_slice(&fs::read(PathBuf::from(legacy).join("control.json")).map_err(|_|"Legacy handover status is unavailable.")?).map_err(|_|"Legacy handover status is invalid.")?;
        if control["enabled"]!=false{return Err("The legacy watchdog is still enabled. Finish the safe owner handover before starting this service.".into());}
    }
    let owner=owner_anchor(app)?.join("daemon.lock");
    if owner.exists(){
      let (node,source)=core_assets(app)?;let mut probe=std::process::Command::new(node);probe.arg("--disable-warning=ExperimentalWarning").arg(source.join("core/ownership.mjs")).arg("--print-owner-state");
      #[cfg(windows)] {use std::os::windows::process::CommandExt;probe.creation_flags(0x08000000);}
      let output=probe.stderr(std::process::Stdio::null()).output().map_err(|_|"owner-liveness-proof-unavailable")?;let status:Value=serde_json::from_slice(&output.stdout).map_err(|_|"owner-liveness-proof-invalid")?;
      if !output.status.success()||status["alive"]!=false{return Err("The existing background owner is starting or unavailable. A second service was not started.".into());}
    }
    let (node,source)=core_assets(app)?;let source=source.join("core-cli.mjs");
    let mut command=std::process::Command::new(node);
    if std::env::var_os("NODE_USE_ENV_PROXY").is_none(){command.env("NODE_USE_ENV_PROXY","1");}
    command.env("CODEX_CONTROL_CENTER_BROKER_HELPER",std::env::current_exe().map_err(|_|"broker-helper-unavailable")?);
    command.arg("--disable-warning=ExperimentalWarning").arg(source).arg("run").arg("--config").arg(&service.config);
    #[cfg(windows)]
    if config["ownerHandoverAcknowledged"]==true || config["installationMode"]=="fresh" {command.arg("--execute");}
    command.stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
    #[cfg(windows)] {use std::os::windows::process::CommandExt;command.creation_flags(0x08000000);}
    #[cfg(target_os="macos")] {use std::os::unix::process::CommandExt;command.process_group(0);}
    let mut child=command.spawn().map_err(|_|"Background service could not be started.")?;
    std::thread::spawn(move || { let _=child.wait(); });
    for _ in 0..40{tokio::time::sleep(Duration::from_millis(250)).await;if request(&service,"snapshot",json!({})).await.is_ok(){return Ok(());}}
    Err("Background service has not become ready.".into())
}

#[tauri::command]
async fn core_request(app:tauri::AppHandle,method:String,params:Option<Value>)->Result<Value,String>{for _ in 0..200{if let Some(service)=app.try_state::<Service>(){return request(&service,&method,params.unwrap_or(json!({}))).await;}tokio::time::sleep(Duration::from_millis(50)).await;}Err("app-starting-timeout".into())}

#[tauri::command]
fn ui_preferences(app:tauri::AppHandle,update:Option<Value>)->Result<Value,String>{
 let service=app.try_state::<Service>().ok_or("app-starting")?;let mut prefs=service.preferences.lock().map_err(|_|"preferences-lock-failed")?;
 if let Some(value)=update {let object=value.as_object().ok_or("invalid-preferences")?;let mut next=prefs.clone();let current=next.as_object_mut().ok_or("invalid-preferences")?;for(key,value)in object{if !["theme","privacy","widgetExpanded","widgetLocked","widgetOpacity","widgetPinned","notifications","notificationTypes","widgetVisible","language"].contains(&key.as_str()){return Err("unknown-preference".into());}if key=="language"&&!matches!(value.as_str(),Some("auto"|"zh-CN"|"en")){return Err("invalid-language".into());}if key=="notificationTypes"{let types=value.as_object().ok_or("invalid-notification-types")?;if types.iter().any(|(name,value)|!notifications::TYPES.contains(&name.as_str())||!value.is_boolean()){return Err("invalid-notification-type".into());}}current.insert(key.clone(),value.clone());}
 if !service.preferences_file.as_os_str().is_empty(){fs::create_dir_all(service.preferences_file.parent().ok_or("preferences-parent-missing")?).map_err(|_|"preferences-save-failed")?;
 fs::write(&service.preferences_file,serde_json::to_vec_pretty(&next).map_err(|_|"preferences-invalid")?).map_err(|_|"preferences-save-failed")?;}
 *prefs=next;
 if let Some(window)=app.get_webview_window("widget"){let _=window.set_always_on_top(prefs["widgetPinned"].as_bool().unwrap_or(true));}
 refresh_tray(&app,&prefs);let _=app.emit("preferences/updated",locale::exposed_preferences(&prefs)); }
 Ok(locale::exposed_preferences(&prefs))
}

#[tauri::command]
fn send_test_notification(app:tauri::AppHandle)->Result<bool,String>{
 let service=app.try_state::<Service>().ok_or("app-starting")?;let prefs=service.preferences.lock().map_err(|_|"preferences-lock-failed")?;
 let Some(notice)=notifications::test_notice(&prefs)else{return Ok(false);};let language=locale::preference_locale(&prefs);
 app.notification().builder().title(locale::text(language,notice.title)).body(locale::text(language,notice.body)).show().map_err(|_|"test-notification-send-failed")?;Ok(true)
}

#[tauri::command]
fn show_window(app:tauri::AppHandle,label:String)->Result<(),String>{let window=app.get_webview_window(&label).ok_or("window-unavailable")?;window.show().map_err(|_|"window-show-failed")?;let _=window.set_focus();Ok(())}

#[tauri::command]
fn set_autostart(app:tauri::AppHandle,enabled:bool)->Result<bool,String>{
 let service=app.try_state::<Service>().ok_or("app-starting")?;if service.startup_error.is_some(){return Err("Reconnect the original configuration before changing startup.".into());}
 // Move the known development core task to GUI-managed login startup. Disabling never stops its current run.
 #[cfg(windows)] owned_autostart_task(&app,"Disable")?;
 if enabled{app.autolaunch().enable().map_err(|_|"autostart-update-failed")?;}else if app.autolaunch().is_enabled().map_err(|_|"autostart-status-failed")?{app.autolaunch().disable().map_err(|_|"autostart-update-failed")?;}app.autolaunch().is_enabled().map_err(|_|"autostart-status-failed".into())
}

#[cfg(windows)]
fn owned_autostart_task(app:&tauri::AppHandle,mode:&str)->Result<Value,String>{
 let (_,source)=core_assets(app)?;let powershell=PathBuf::from(std::env::var("SystemRoot").map_err(|_|"windows-directory-unavailable")?).join("System32/WindowsPowerShell/v1.0/powershell.exe");
 let mut command=std::process::Command::new(powershell);command.args(["-NoProfile","-NonInteractive","-ExecutionPolicy","Bypass","-File"]);command.arg(source.parent().ok_or("core-directory-unavailable")?.join("scripts/Control-Autostart.ps1")).arg("-Mode").arg(mode);
 if mode=="Disable"{let anchor=owner_anchor(app)?;command.arg("-BackupDirectory").arg(anchor.parent().ok_or("owner-profile-unavailable")?.join("autostart-backups"));}
 #[cfg(windows)] {use std::os::windows::process::CommandExt;command.creation_flags(0x08000000);}
 let output=command.stderr(std::process::Stdio::null()).output().map_err(|_|"autostart-task-probe-unavailable")?;if !output.status.success(){return Err("Autostart task could not be verified as owned; no unrelated task was changed.".into());}
 serde_json::from_slice(&output.stdout).map_err(|_|"autostart-task-response-invalid".into())
}

#[tauri::command]
fn get_autostart(app:tauri::AppHandle)->Result<bool,String>{#[cfg(windows)] {let task=owned_autostart_task(&app,"Status")?;return Ok(task["enabled"]==true||app.autolaunch().is_enabled().map_err(|_|"autostart-status-failed")?);}
 #[cfg(not(windows))] {app.autolaunch().is_enabled().map_err(|_|"autostart-status-failed".into())}}

#[tauri::command]
fn save_diagnostics(app:tauri::AppHandle,value:Value)->Result<String,String>{
 let service=app.try_state::<Service>().ok_or("app-starting")?;let destination=service.preferences_file.parent().ok_or("diagnostics-directory-missing")?.join("diagnostics-redacted.json");
 fs::write(&destination,serde_json::to_vec_pretty(&value).map_err(|_|"diagnostics-invalid")?).map_err(|_|"diagnostics-save-failed")?;
 Ok(destination.to_string_lossy().into_owned())
}
#[tauri::command]
async fn restart_background(app:tauri::AppHandle)->Result<(),String>{ensure_owner(&app).await}
#[tauri::command]
async fn recover_database(app:tauri::AppHandle,backup_file:String,confirmed:bool)->Result<Value,String>{
 if !confirmed{return Err("database-recovery-confirmation-required".into());}
 let service=app.try_state::<Service>().ok_or("app-starting")?;
 let config_path=service.config.clone();let(node,source)=core_assets(&app)?;
 tauri::async_runtime::spawn_blocking(move||{
   let mut command=std::process::Command::new(node);command.arg("--disable-warning=ExperimentalWarning").arg(source.join("core-cli.mjs")).arg("database-recover").arg("--config").arg(config_path).arg("--backup").arg(backup_file).arg("--confirm");
   #[cfg(windows)]{use std::os::windows::process::CommandExt;command.creation_flags(0x08000000);}
   let output=command.stderr(std::process::Stdio::null()).output().map_err(|_|"database-recovery-command-failed")?;
   let value:Value=serde_json::from_slice(&output.stdout).map_err(|_|"database-recovery-response-invalid")?;
   if !output.status.success(){return Err(value["error"].as_str().unwrap_or("database-recovery-failed").to_string());}Ok(value)
 }).await.map_err(|_|"database-recovery-worker-failed".to_string())?
}

fn show(app:&tauri::AppHandle,label:&str,page:Option<&str>){if let Some(window)=app.get_webview_window(label){let _=window.show();let _=window.set_focus();if let Some(page)=page{let _=window.emit("navigate",page);}}}

fn restore_visible_windows(app:&tauri::AppHandle){
 for label in ["main","widget","compact"]{
  if let Some(window)=app.get_webview_window(label){
   if let (Ok(position),Ok(monitors))=(window.outer_position(),window.available_monitors()){
     let on_screen=monitors.iter().any(|m|{let p=m.position();let size=m.size();position.x+48>p.x&&position.y+24>p.y&&position.x<p.x+size.width as i32-24&&position.y<p.y+size.height as i32-24});
     if !on_screen{let _=window.center();}
   }
   if let (Ok(size),Ok(Some(monitor)))=(window.outer_size(),window.current_monitor()){
     let display=monitor.size();if size.width>display.width.saturating_sub(48)||size.height>display.height.saturating_sub(80){let _=window.set_size(tauri::PhysicalSize::new(size.width.min(display.width.saturating_sub(64)),size.height.min(display.height.saturating_sub(96))));}
   }
  }
 }
 let Some(state)=app.try_state::<Service>()else{return;};if let Ok(prefs)=state.preferences.lock(){
  if prefs["widgetVisible"]==true{if let Some(window)=app.get_webview_window("widget"){let _=window.show();}}
  for window in app.webview_windows().values(){let _=window.set_theme(Some(if prefs["theme"]=="light"{tauri::Theme::Light}else{tauri::Theme::Dark}));}
 };
}

fn tray(app:&tauri::AppHandle)->Result<(),Box<dyn std::error::Error>>{
 let quota5=MenuItem::with_id(app,"quota5","5h: unavailable",false,None::<&str>)?;
 let quota7=MenuItem::with_id(app,"quota7","7d: unavailable",false,None::<&str>)?;
 let running=MenuItem::with_id(app,"running","Running: unavailable",false,None::<&str>)?;
 let items:Vec<MenuItem<tauri::Wry>>=vec![quota5.clone(),quota7.clone(),running.clone(),
   MenuItem::with_id(app,"dashboard","Open Dashboard",true,None::<&str>)?,MenuItem::with_id(app,"threads","Open Threads",true,None::<&str>)?,MenuItem::with_id(app,"widget","Show Widget",true,None::<&str>)?,MenuItem::with_id(app,"refresh","Refresh",true,None::<&str>)?,MenuItem::with_id(app,"pause","Pause Auto Resume",!cfg!(target_os="macos"),None::<&str>)?,MenuItem::with_id(app,"resume","Resume Eligible Tasks",!cfg!(target_os="macos"),None::<&str>)?,MenuItem::with_id(app,"autostart",if cfg!(target_os="macos"){"Start at Login"}else{"Start with Windows"},true,None::<&str>)?,MenuItem::with_id(app,"doctor","Diagnostics",true,None::<&str>)?,MenuItem::with_id(app,"exit-ui","Exit UI (keep background service)",true,None::<&str>)?,MenuItem::with_id(app,"exit-all","Exit UI and background service",true,None::<&str>)?];
 let references:Vec<&dyn tauri::menu::IsMenuItem<tauri::Wry>>=items.iter().map(|i|i as &dyn tauri::menu::IsMenuItem<tauri::Wry>).collect();
 #[cfg(target_os="macos")]
 let compact=MenuItem::with_id(app,"compact","Quick Overview",true,None::<&str>)?;
 #[cfg(target_os="macos")]
 let references={
    let mut mac_items=references;
    // Neither automatic recovery action is available in the Mac build.
    mac_items.drain(7..9);
    mac_items.insert(4,&compact);
    mac_items
 };
 let menu=Menu::with_items(app,&references)?;
 TrayIconBuilder::with_id("main-tray").tooltip("Codex Control Center · Connecting to background owner").icon(app.default_window_icon().ok_or("default-icon-missing")?.clone()).menu(&menu).show_menu_on_left_click(cfg!(target_os="macos"))
 .on_tray_icon_event(|tray,event|{if !cfg!(target_os="macos") && matches!(event,TrayIconEvent::Click{button:MouseButton::Left,button_state:MouseButtonState::Up,..}){show(tray.app_handle(),"compact",None);}})
 .on_menu_event(|app,event|{let id=event.id.as_ref();match id{
  "compact"=>show(app,"compact",None),
  "dashboard"=>show(app,"main",Some("Dashboard")),"threads"=>show(app,"main",Some("Threads")),"widget"=>show(app,"widget",None),"doctor"=>show(app,"main",Some("Diagnostics")),
  "autostart"=>{if let Ok(enabled)=get_autostart(app.clone()){let _=set_autostart(app.clone(),!enabled);}},"exit-ui"=>app.exit(0),
  "exit-all"=>{
    #[cfg(target_os="macos")] mac_lifecycle::quit(app);
    #[cfg(not(target_os="macos"))] {
      let handle=app.clone();
      tauri::async_runtime::spawn(async move{
        if let Some(service)=handle.try_state::<Service>() {
          let _=request(&service,"shutdown",json!({})).await;
          handle.exit(0);
        }
      });
    }
  },
  "refresh"|"pause"|"resume"=>{
    let handle=app.clone();let id=id.to_string();
    tauri::async_runtime::spawn(async move{
      let Some(service)=handle.try_state::<Service>()else{return;};
      if id=="refresh" {let _=request(&service,"refresh",json!({})).await;}
      else if !cfg!(target_os="macos") {
        let _=request(&service,"settings/update",json!({"autoResume":id=="resume"})).await;
        if id=="resume" { let _=request(&service,"refresh",json!({})).await; }
      }
    });
  },_=>{}
 }}).build(app)?;
 app.manage(TrayLabels{#[cfg(target_os="macos")] compact,items,snapshot:Mutex::new(None)});if let Some(service)=app.try_state::<Service>(){if let Ok(prefs)=service.preferences.lock(){refresh_tray(app,&prefs);}}
 let handle=app.clone();tauri::async_runtime::spawn(async move{
  let mut previous:Option<Value>=None;
  let mut planner=notifications::Planner::default();let mut notification_tick=0;
  loop{
   let Some(service)=handle.try_state::<Service>()else{tokio::time::sleep(Duration::from_millis(50)).await;continue;};let result=request(&service,"snapshot",json!({})).await;
   match result{
    Ok(value)=>{
     let prefs=service.preferences.lock().map(|p|p.clone()).unwrap_or(json!({"notifications":false}));
     if let Some(labels)=handle.try_state::<TrayLabels>(){if let Ok(mut snapshot)=labels.snapshot.lock(){*snapshot=Some(value.clone());}}refresh_tray(&handle,&prefs);
     let _=handle.emit("core/snapshot",&value);
     let events=request(&service,"events/list",json!({})).await.unwrap_or(json!([]));notification_tick+=1;
     let natural=if notification_tick%30==0&&notifications::Planner::enabled(&prefs,"naturalCycle"){request(&service,"natural/report",json!({})).await.ok()}else{None};
     for notice in planner.plan(previous.as_ref(),&value,events.as_array().map(Vec::as_slice).unwrap_or(&[]),natural.as_ref()){let notice_prefs=service.preferences.lock().map(|p|p.clone()).unwrap_or(json!({"notifications":false}));if notifications::Planner::enabled(&notice_prefs,notice.kind){let language=locale::preference_locale(&notice_prefs);let _=handle.notification().builder().title(locale::text(language,notice.title)).body(locale::text(language,notice.body)).show();}}
     previous=Some(value);
    },Err(reason)=>{let _=handle.emit("core/disconnected",json!({"reason":reason}));}
   }
   tokio::time::sleep(Duration::from_secs(2)).await;
  }
 });Ok(())
}

fn main(){
 #[cfg(target_os="macos")] if std::env::args().nth(1).as_deref()==Some("--mac-owner-proof"){mac_owner_proof::run();return;}
 if std::env::args().any(|arg|arg=="--pipe-broker-helper"){pipe_helper::run();return;}
 #[cfg(debug_assertions)] {let args:Vec<String>=std::env::args().collect();if let Some(index)=args.iter().position(|arg|arg=="--probe-config-binding"){let profile=PathBuf::from(args.get(index+1).expect("test-profile-required"));match config_binding::choose_existing(&profile,None){Ok(selected)=>println!("{}",json!({"selected":selected})),Err(error)=>{println!("{}",json!({"error":error}));std::process::exit(1);}}return;}}
 let builder=tauri::Builder::default();
 #[cfg(target_os="macos")]
 let builder=builder.menu(mac_lifecycle::menu).on_menu_event(|app,event|match event.id.as_ref(){
    "mac-quit"=>mac_lifecycle::quit(app),
    "mac-exit-ui"=>app.exit(0),
    _=>{}
 });
 let state_plugin=tauri_plugin_window_state::Builder::default();
 #[cfg(target_os="macos")]
 let state_plugin=state_plugin.with_state_flags(tauri_plugin_window_state::StateFlags::all() & !tauri_plugin_window_state::StateFlags::VISIBLE);
 let builder=builder
 .plugin(tauri_plugin_single_instance::init(|app,args,_|{if args.iter().any(|arg|arg=="--exit-ui"){app.exit(0);}else if args.iter().any(|arg|arg=="--enable-autostart"){let _=set_autostart(app.clone(),true);}else{show(app,"main",None);}}))
 .plugin(tauri_plugin_autostart::Builder::new().args(["--background"]).build())
 .plugin(tauri_plugin_notification::init())
 .plugin(state_plugin.build())
 .invoke_handler(tauri::generate_handler![core_request,ui_preferences,send_test_notification,show_window,set_autostart,get_autostart,save_diagnostics,restart_background,recover_database])
 .on_window_event(|window,event|{if let tauri::WindowEvent::CloseRequested{api,..}=event{api.prevent_close();let _=window.hide();}})
 .setup(|app|{
    let handle=app.handle().clone();let discovery=discover_config(&handle);let startup_error=discovery.as_ref().err().cloned();let config=discovery.unwrap_or_default();
    let preferences_file=owner_anchor(&handle).ok().and_then(|anchor|anchor.parent().map(|p|p.join("ui-settings.json"))).unwrap_or_default();
    let preferences=fs::read(&preferences_file).ok().and_then(|b|serde_json::from_slice(&b).ok()).unwrap_or(json!({"language":"auto","theme":"dark","privacy":cfg!(target_os="macos"),"widgetExpanded":false,"widgetLocked":false,"widgetOpacity":0.95,"widgetPinned":true,"notifications":!cfg!(target_os="macos"),"widgetVisible":false}));
    app.manage(Service{config,preferences:Mutex::new(preferences),preferences_file,startup_error});
    restore_visible_windows(&handle);
    if std::env::args().any(|arg|arg=="--enable-autostart"){let _=set_autostart(handle.clone(),true);}
    if std::env::args().any(|arg|arg=="--exit-ui"){app.handle().exit(0);}
    if std::env::args().any(|arg|arg=="--background"){if let Some(window)=app.get_webview_window("main"){let _=window.hide();}}
    tray(&handle)?;
    tauri::async_runtime::spawn(async move{if let Err(reason)=ensure_owner(&handle).await{let _=handle.emit("core/disconnected",json!({"reason":reason}));}});
    Ok(())
 });
 #[cfg(target_os="macos")]
 builder.build(tauri::generate_context!()).expect("Codex Control Center could not start").run(mac_lifecycle::on_event);
 #[cfg(not(target_os="macos"))]
 builder.run(tauri::generate_context!()).expect("Codex Control Center could not start");
}

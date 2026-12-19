// User-initiated Quit stops our own Core. The explicit UI-only action calls
// AppHandle::exit directly, so it never takes this path.
use super::{config_value, owner_anchor, request, show, Service};
use serde_json::json;
use std::{
    path::PathBuf,
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager};

static QUITTING: AtomicBool = AtomicBool::new(false);
static LIFECYCLE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

pub async fn startup_guard() -> Result<tokio::sync::MutexGuard<'static, ()>, String> {
    let guard = LIFECYCLE.lock().await;
    if QUITTING.load(Ordering::Acquire) {
        return Err("app-is-quitting".into());
    }
    Ok(guard)
}

async fn stop_owner(app: &AppHandle) -> Result<(), String> {
    let _guard = LIFECYCLE.lock().await;
    let service = app.try_state::<Service>().ok_or("app-starting")?;
    // A failed first discovery cannot have started a service from this UI.
    // Never shut down an unrelated profile.
    if service.startup_error.is_some() {
        return Ok(());
    }
    let config = config_value(&service)?;
    let state = PathBuf::from(
        config["stateDirectory"]
            .as_str()
            .ok_or("state-directory-missing")?,
    );
    let resources = [
        state.join("broker/owner.json"),
        state.join("daemon.lock"),
        owner_anchor(app)?.join("daemon.lock"),
    ];
    let gone = || {
        resources
            .iter()
            .all(|file| matches!(file.try_exists(), Ok(false)))
    };
    if gone() {
        return Ok(());
    }
    let reply = request(&service, "shutdown", json!({})).await;
    // The last response can race the close of the broker. Confirm release of
    // both owner locks and descriptor, not just a successful RPC.
    for _ in 0..100 {
        if gone() {
            return Ok(());
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    Err(reply
        .err()
        .unwrap_or_else(|| "background-stop-not-confirmed".into()))
}

pub fn quit(app: &AppHandle) {
    if QUITTING.swap(true, Ordering::AcqRel) {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        match stop_owner(&app).await {
            Ok(()) => app.exit(0),
            Err(reason) => {
                QUITTING.store(false, Ordering::Release);
                show(&app, "main", None);
                let _ = app.emit("core/disconnected", json!({"reason":reason}));
            }
        }
    });
}

pub fn on_event(app: &AppHandle, event: tauri::RunEvent) {
    match event {
        tauri::RunEvent::ExitRequested {
            code: None, api, ..
        } => {
            api.prevent_exit();
            quit(app);
        }
        tauri::RunEvent::Reopen { .. } if !QUITTING.load(Ordering::Acquire) => {
            show(app, "main", None)
        }
        _ => {}
    }
}

// The standard AppKit Quit menu sends terminate: directly. Bind Cmd+Q to
// our own event so the broker can drain and release its locks beforehand.
pub fn menu(app: &AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
    let menu = Menu::default(app)?;
    let language = super::locale::resolve(None, super::locale::system_locale().as_deref());
    let leave_ui = MenuItem::with_id(
        app,
        "mac-exit-ui",
        super::locale::text(language, "Exit UI (keep background service)"),
        true,
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(
        app,
        "mac-quit",
        super::locale::text(language, "Quit Codex Control Center"),
        true,
        Some("CmdOrCtrl+Q"),
    )?;
    let app_menu = Submenu::with_items(
        app,
        "Codex Control Center",
        true,
        &[
            &PredefinedMenuItem::about(app, None, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::services(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &leave_ui,
            &quit,
        ],
    )?;
    menu.remove_at(0)?;
    menu.prepend(&app_menu)?;
    Ok(menu)
}

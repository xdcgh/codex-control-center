use serde_json::{json, Value};
use std::{
    fs,
    os::unix::fs::{FileTypeExt, MetadataExt},
    path::Path,
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::UnixStream,
};
fn check(path: &Path, mode: u32, socket: bool) -> Result<(), String> {
    let m = fs::symlink_metadata(path).map_err(|_| "broker-security-metadata-unavailable")?;
    if m.uid() != unsafe { libc::geteuid() }
        || m.mode() & 0o777 != mode
        || m.file_type().is_symlink()
        || (socket && !m.file_type().is_socket())
        || (!socket && mode == 0o700 && !m.is_dir())
        || (!socket && mode == 0o600 && !m.is_file())
    {
        return Err("broker-security-metadata-rejected".into());
    }
    Ok(())
}
async fn line<R: tokio::io::AsyncBufRead + Unpin>(reader: &mut R) -> Result<Value, String> {
    let mut bytes = Vec::new();
    tokio::time::timeout(
        Duration::from_secs(40),
        reader
            .take(16 * 1024 * 1024 + 1)
            .read_until(b'\n', &mut bytes),
    )
    .await
    .map_err(|_| "broker-timeout")?
    .map_err(|_| "broker-read-failed")?;
    if bytes.len() > 16 * 1024 * 1024 || bytes.last() != Some(&b'\n') {
        return Err("broker-response-too-large-or-incomplete".into());
    }
    serde_json::from_slice(&bytes).map_err(|_| "broker-response-invalid".into())
}
pub async fn request(descriptor: &Path, method: &str, params: Value) -> Result<Value, String> {
    check(
        descriptor.parent().ok_or("broker-directory-missing")?,
        0o700,
        false,
    )?;
    check(descriptor, 0o600, false)?;
    let bytes = fs::read(descriptor).map_err(|_| "owner-descriptor-unavailable")?;
    if bytes.len() > 65536 {
        return Err("owner-descriptor-too-large".into());
    }
    let value: Value = serde_json::from_slice(&bytes).map_err(|_| "owner-descriptor-invalid")?;
    let expected = format!(
        "/tmp/codex-control-center-{}/global-owner-v1/owner.sock",
        unsafe { libc::geteuid() }
    );
    let path = Path::new(&expected);
    if value["transport"] != "local-unix-socket"
        || value["pipe"].as_str() != Some(expected.as_str())
    {
        return Err("non-local-socket-rejected".into());
    }
    check(path.parent().unwrap().parent().unwrap(), 0o700, false)?;
    check(path.parent().unwrap(), 0o700, false)?;
    check(path, 0o600, true)?;
    let stream = UnixStream::connect(path)
        .await
        .map_err(|_| "broker-connect-failed")?;
    if stream
        .peer_cred()
        .map_err(|_| "broker-peer-unavailable")?
        .uid()
        != unsafe { libc::geteuid() }
    {
        return Err("broker-peer-rejected".into());
    }
    let (read, mut write) = stream.into_split();
    let mut reader = BufReader::new(read);
    let token = value["token"]
        .as_str()
        .ok_or("owner-authentication-unavailable")?;
    let auth = json!({"id":0,"method":"authenticate","params":{"token":token}}).to_string() + "\n";
    write
        .write_all(auth.as_bytes())
        .await
        .map_err(|_| "broker-write-failed")?;
    if line(&mut reader).await?["result"]["authenticated"] != true {
        return Err("broker-authentication-rejected".into());
    }
    let message = json!({"id":1,"method":method,"params":params}).to_string() + "\n";
    if message.len() > 65536 {
        return Err("request-too-large".into());
    }
    write
        .write_all(message.as_bytes())
        .await
        .map_err(|_| "broker-write-failed")?;
    let response = line(&mut reader).await?;
    if let Some(error) = response.get("error") {
        return Err(error["message"].as_str().unwrap_or("request-failed").into());
    }
    Ok(response["result"].clone())
}

// The webview can query account/usage data and maintain the control center's
// own local state. Never forward any request that controls Desktop threads.
pub fn allowed(method: &str, params: &Value) -> bool {
    match method {
        "snapshot"
        | "refresh"
        | "events/list"
        | "natural/report"
        | "shutdown"
        | "diagnostics/overview"
        | "diagnostics/export"
        | "quota/history"
        | "quota/chart"
        | "models/list"
        | "analytics/summary"
        | "analytics/performance"
        | "analytics/quota-correlation"
        | "analytics/diagnostics"
        | "pricing/snapshots"
        | "pricing/check"
        | "pricing/override"
        | "database/backup"
        | "database/acknowledge"
        | "account/activity/read" => true,
        "doctor" => params.get("threadId").is_none(),
        "settings/update" => params
            .get("autoResume")
            .is_none_or(|v| v.is_boolean() && params.as_object().is_some_and(|o| o.len() == 1)),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn allow_local_data_and_block_thread_writes() {
        for method in [
            "quota/chart",
            "analytics/summary",
            "analytics/performance",
            "diagnostics/export",
            "database/backup",
            "account/activity/read",
        ] {
            assert!(allowed(method, &json!({})));
        }
        for method in [
            "thread/resume",
            "thread/policy",
            "thread/goal/set",
            "turn/start",
            "unknown",
        ] {
            assert!(!allowed(method, &json!({})));
        }
        assert!(allowed("settings/update", &json!({"autoResume":true})));
        assert!(!allowed(
            "settings/update",
            &json!({"autoResume":true,"other":true})
        ));
        assert!(allowed("settings/update", &json!({"autoResume":false})));
    }
}

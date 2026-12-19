//! Read-only, fail-closed Darwin writer ownership evidence.
use serde_json::{json, Value};
use std::{
    fs::{self, OpenOptions},
    io::{self, BufRead, Read},
    os::unix::{
        fs::{MetadataExt, OpenOptionsExt},
        io::AsRawFd,
    },
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::{Duration, Instant},
};
fn uuid(s: &str) -> bool {
    s.len() == 36
        && s.bytes().enumerate().all(|(i, b)| {
            if [8, 13, 18, 23].contains(&i) {
                b == b'-'
            } else {
                b.is_ascii_hexdigit()
            }
        })
}
fn private_directory(path: &Path, uid: u32) -> Result<(), ()> {
    let m = fs::symlink_metadata(path).map_err(|_| ())?;
    if !m.is_dir() || m.file_type().is_symlink() || m.uid() != uid || m.mode() & 0o022 != 0 {
        return Err(());
    }
    Ok(())
}
fn locked(fd: i32) -> Result<(), ()> {
    let mut lock: libc::flock = unsafe { std::mem::zeroed() };
    lock.l_type = libc::F_WRLCK as libc::c_short;
    lock.l_whence = libc::SEEK_SET as libc::c_short;
    lock.l_start = 0;
    lock.l_len = 0;
    if unsafe { libc::fcntl(fd, libc::F_GETLK, &mut lock) } < 0
        || lock.l_type != libc::F_WRLCK as libc::c_short
        || lock.l_whence != libc::SEEK_SET as libc::c_short
        || lock.l_start != 0
        || lock.l_len != 0
        || lock.l_pid != -1
    {
        return Err(());
    }
    Ok(())
}
fn holders(output: &str, device: u64, inode: u64, backend: u32, own: u32) -> Result<(), ()> {
    let (mut pid, mut access, mut dev, mut ino, mut lock) = (None, None, None, None, None);
    let mut owners = Vec::new();
    fn finish(
        pid: Option<u32>,
        access: Option<char>,
        dev: Option<u64>,
        ino: Option<u64>,
        lock: Option<bool>,
        device: u64,
        inode: u64,
        own: u32,
        owners: &mut Vec<u32>,
    ) -> Result<(), ()> {
        if let Some(p) = pid {
            if dev == Some(device) && ino == Some(inode) {
                if p == own && access == Some('r') {
                    return Ok(());
                }
                if access != Some('u') || lock != Some(false) {
                    return Err(());
                }
                owners.push(p);
            }
        }
        Ok(())
    }
    for line in output.lines() {
        let Some(tag) = line.as_bytes().first() else {
            continue;
        };
        let v = &line[1..];
        match tag {
            b'p' => {
                finish(pid, access, dev, ino, lock, device, inode, own, &mut owners)?;
                pid = Some(v.parse().map_err(|_| ())?);
                access = None;
                dev = None;
                ino = None;
                lock = None;
            }
            b'f' => {
                finish(pid, access, dev, ino, lock, device, inode, own, &mut owners)?;
                access = None;
                dev = None;
                ino = None;
                lock = None;
            }
            b'a' => access = v.chars().next(),
            b'D' => {
                dev = Some(u64::from_str_radix(v.trim_start_matches("0x"), 16).map_err(|_| ())?)
            }
            b'i' => ino = Some(v.parse().map_err(|_| ())?),
            // lsof uses a single space for 'no fcntl lock'; the separate
            // F_GETLK checks above/below prove the BSD flock.
            b'l' => lock = Some(v != " "),
            _ => {}
        }
    }
    finish(pid, access, dev, ino, lock, device, inode, own, &mut owners)?;
    if owners == [backend] {
        Ok(())
    } else {
        Err(())
    }
}
fn verify(value: Value) -> Result<Value, ()> {
    let uid = unsafe { libc::geteuid() };
    let thread = value["threadId"].as_str().ok_or(())?;
    if !uuid(thread) {
        return Err(());
    }
    let pid = u32::try_from(value["backendPid"].as_u64().ok_or(())?).map_err(|_| ())?;
    if pid == 0 || pid == std::process::id() {
        return Err(());
    }
    let home = PathBuf::from(value["codexHome"].as_str().ok_or(())?);
    if !home.is_absolute() || fs::canonicalize(&home).map_err(|_| ())? != home {
        return Err(());
    }
    private_directory(&home, uid)?;
    let parent = home.join("thread-writer-locks");
    private_directory(&parent, uid)?;
    let path = parent.join(format!("{thread}.lock"));
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(&path)
        .map_err(|_| ())?;
    let m = file.metadata().map_err(|_| ())?;
    if !m.is_file() || m.uid() != uid || m.nlink() != 1 || m.mode() & 0o022 != 0 {
        return Err(());
    }
    locked(file.as_raw_fd())?;
    // lsof is restricted to this exact file and current UID; no process enumeration.
    let mut child = Command::new("/usr/sbin/lsof")
        .args(["-nP", "-a", "-u", &uid.to_string(), "-FpflaDi", "--"])
        .arg(&path)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| ())?;
    let stdout = child.stdout.take().ok_or(())?;
    let reader = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        stdout.take(65537).read_to_end(&mut bytes).map(|_| bytes)
    });
    let deadline = Instant::now() + Duration::from_secs(3);
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(10)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(());
            }
        }
    };
    if !status.success() {
        return Err(());
    }
    let bytes = reader.join().map_err(|_| ())?.map_err(|_| ())?;
    if bytes.len() > 65536 {
        return Err(());
    }
    holders(
        std::str::from_utf8(&bytes).map_err(|_| ())?,
        m.dev(),
        m.ino(),
        pid,
        std::process::id(),
    )?;
    locked(file.as_raw_fd())?;
    let after = fs::symlink_metadata(&path).map_err(|_| ())?;
    if after.dev() != m.dev() || after.ino() != m.ino() || after.uid() != uid || !after.is_file() {
        return Err(());
    }
    Ok(
        json!({"verified":true,"identity":format!("darwin-flock-v1:{uid}:{}:{}:{pid}",m.dev(),m.ino())}),
    )
}
pub fn run() {
    let mut bytes = Vec::new();
    let result = io::stdin()
        .lock()
        .take(8193)
        .read_until(b'\n', &mut bytes)
        .map_err(|_| ())
        .and_then(|_| {
            if bytes.len() > 8192 || bytes.last() != Some(&b'\n') {
                return Err(());
            }
            serde_json::from_slice(&bytes).map_err(|_| ())
        })
        .and_then(verify);
    match result {
        Ok(value) => println!("{value}"),
        Err(()) => {
            println!("{{\"verified\":false,\"error\":\"owner-proof-unavailable\"}}");
            std::process::exit(1);
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validates_uuid() {
        assert!(uuid("01234567-89ab-cdef-0123-456789abcdef"));
        assert!(!uuid("../../private"));
        assert!(!uuid("01234567-89ab-cdef-0123-456789abcdeg"));
    }
    #[test]
    fn strict_holder() {
        let sample = "p42\nf105\nau\nl \nD0x12\ni9\n";
        assert!(holders(sample, 0x12, 9, 42, 100).is_ok());
        assert!(holders(sample, 0x12, 9, 43, 100).is_err());
        assert!(holders(
            &format!("{sample}p43\nf1\nau\nl \nD0x12\ni9\n"),
            0x12,
            9,
            42,
            100
        )
        .is_err());
        assert!(holders("p42\nf105\nau\nlW\nD0x12\ni9\n", 0x12, 9, 42, 100).is_err());
    }
}

use serde_json::{json,Value};
use std::{collections::HashMap,sync::{Arc,atomic::{AtomicU64,Ordering}},time::Duration};
use tokio::{io::{AsyncBufReadExt,AsyncReadExt,AsyncWriteExt,BufReader},sync::{Mutex,Semaphore,oneshot}};

pub fn run(){
 let runtime=tokio::runtime::Builder::new_multi_thread().enable_all().build().expect("helper-runtime-unavailable");
 if runtime.block_on(server()).is_err(){std::process::exit(2);}
}
async fn frame<R:tokio::io::AsyncRead+Unpin>(reader:&mut R,limit:usize)->Result<String,()> {
 let mut bytes=Vec::new();loop{let byte=reader.read_u8().await.map_err(|_|())?;if byte==b'\n'{return String::from_utf8(bytes).map_err(|_|());}bytes.push(byte);if bytes.len()>limit{return Err(());}}
}
async fn output(writer:&Arc<Mutex<tokio::io::Stdout>>,value:Value)->Result<(),()>{let line=value.to_string()+"\n";writer.lock().await.write_all(line.as_bytes()).await.map_err(|_|())}
#[cfg(windows)]
async fn server()->Result<(),()> {
 use tokio::net::windows::named_pipe::ServerOptions;
 let mut stdin=BufReader::new(tokio::io::stdin());let mut configure=String::new();stdin.read_line(&mut configure).await.map_err(|_|())?;
 if configure.len()>65536{return Err(());}let config:Value=serde_json::from_str(&configure).map_err(|_|())?;
 let pipe=config["pipe"].as_str().ok_or(())?.to_string();let token=config["token"].as_str().ok_or(())?.as_bytes().to_vec();
 if !pipe.starts_with("\\\\.\\pipe\\codex-control-center-")||token.len()!=64{return Err(());}
 let mut listener=ServerOptions::new().first_pipe_instance(true).reject_remote_clients(true).max_instances(9).create(&pipe).map_err(|_|())?;
 let writer=Arc::new(Mutex::new(tokio::io::stdout()));output(&writer,json!({"event":"ready","rejectRemoteClients":true})).await?;
 let pending:Arc<Mutex<HashMap<u64,oneshot::Sender<Value>>>>=Arc::new(Mutex::new(HashMap::new()));
 let incoming=pending.clone();
 tokio::spawn(async move{loop{let mut line=String::new();let read=stdin.read_line(&mut line).await;if read.is_err()||read.ok()==Some(0){std::process::exit(0);}if line.len()>16*1024*1024{std::process::exit(2);}if let Ok(value)=serde_json::from_str::<Value>(&line){if let Some(id)=value["brokerId"].as_u64(){if let Some(waiter)=incoming.lock().await.remove(&id){let _=waiter.send(value["response"].clone());}}}}});
 let slots=Arc::new(Semaphore::new(8));let sequence=Arc::new(AtomicU64::new(0));
 loop{
   listener.connect().await.map_err(|_|())?;let connection=listener;
   let permit=match slots.clone().try_acquire_owned(){Ok(p)=>p,Err(_)=>{drop(connection);listener=ServerOptions::new().reject_remote_clients(true).max_instances(9).create(&pipe).map_err(|_|())?;continue;}};
   listener=ServerOptions::new().reject_remote_clients(true).max_instances(9).create(&pipe).map_err(|_|())?;
   let token=token.clone();let writer=writer.clone();let pending=pending.clone();let sequence=sequence.clone();
   tokio::spawn(async move{
     let _permit=permit;let mut authenticated=false;let mut connection=BufReader::new(connection);
     loop{
       let line=match tokio::time::timeout(Duration::from_secs(if authenticated{30}else{10}),frame(&mut connection,65535)).await{Ok(Ok(line))=>line,_=>return};
       let request:Value=match serde_json::from_str(&line){Ok(v)=>v,Err(_)=>return};
       if !authenticated{
         let supplied=request["params"]["token"].as_str().unwrap_or("").as_bytes();let mut diff=(supplied.len()!=token.len()) as u8;
         for(index,expected)in token.iter().enumerate(){diff|=*expected^supplied.get(index).copied().unwrap_or(0);}
         if request["method"]!="authenticate"||diff!=0{return;}
         authenticated=true;let response=json!({"id":request["id"],"result":{"authenticated":true}}).to_string()+"\n";if connection.get_mut().write_all(response.as_bytes()).await.is_err(){return;}continue;
       }
       let id=sequence.fetch_add(1,Ordering::Relaxed)+1;let (send,receive)=oneshot::channel();pending.lock().await.insert(id,send);
       if output(&writer,json!({"brokerId":id,"request":request})).await.is_err(){pending.lock().await.remove(&id);return;}
       let response=match tokio::time::timeout(Duration::from_secs(35),receive).await{Ok(Ok(value))=>value,_=>{pending.lock().await.remove(&id);return;}};
       let line=response.to_string()+"\n";if connection.get_mut().write_all(line.as_bytes()).await.is_err(){return;}
     }
   });
 }
}
#[cfg(target_os="macos")]
async fn server()->Result<(),()> {
 use tokio::net::UnixListener;
 use std::os::{fd::AsRawFd,unix::fs::{MetadataExt,PermissionsExt,OpenOptionsExt,DirBuilderExt}};
 let mut stdin=BufReader::new(tokio::io::stdin());let mut configure=String::new();stdin.read_line(&mut configure).await.map_err(|_|())?;
 if configure.len()>65536{return Err(());}let config:Value=serde_json::from_str(&configure).map_err(|_|())?;
 let pipe=config["pipe"].as_str().ok_or(())?.to_string();let token=config["token"].as_str().ok_or(())?.as_bytes().to_vec();
 if token.len()!=64{return Err(());}
 let uid=unsafe{libc::geteuid()};
 let directory=format!("/tmp/codex-control-center-{}/global-owner-v1",uid);
 if pipe!=format!("{}/owner.sock",directory){return Err(());}
 let parent=std::path::Path::new(&directory).parent().ok_or(())?;
 for dir in [parent,std::path::Path::new(&directory)] {
   match std::fs::DirBuilder::new().mode(0o700).create(dir){Ok(())=>(),Err(e) if e.kind()==std::io::ErrorKind::AlreadyExists=>(),Err(_)=>return Err(())}
   let m=std::fs::symlink_metadata(dir).map_err(|_|())?;
   if !m.is_dir()||m.uid()!=uid||m.mode()&0o777!=0o700{return Err(());}
 }
 let lockpath=format!("{}/owner.lock",directory);
 let lock=std::fs::OpenOptions::new().read(true).write(true).create(true).mode(0o600).custom_flags(libc::O_NOFOLLOW).open(lockpath).map_err(|_|())?;
 let m=lock.metadata().map_err(|_|())?;
 if !m.is_file()||m.uid()!=uid||m.mode()&0o777!=0o600{return Err(());}
 if unsafe{libc::flock(lock.as_raw_fd(),libc::LOCK_EX|libc::LOCK_NB)}!=0{return Err(());}
 prepare_mac_socket(std::path::Path::new(&pipe),&lock,uid).map_err(|_|())?;
 struct SocketGuard(String,u64);
 impl Drop for SocketGuard {fn drop(&mut self){if let Ok(m)=std::fs::symlink_metadata(&self.0){if m.ino()==self.1{let _=std::fs::remove_file(&self.0);}}}}
 let listener=UnixListener::bind(&pipe).map_err(|_|())?;
 let _socket_guard=SocketGuard(pipe.clone(),std::fs::symlink_metadata(&pipe).map_err(|_|())?.ino());
 std::fs::set_permissions(&pipe,std::fs::Permissions::from_mode(0o600)).map_err(|_|())?;
 let writer=Arc::new(Mutex::new(tokio::io::stdout()));output(&writer,json!({"event":"ready","rejectRemoteClients":true})).await?;
 let pending:Arc<Mutex<HashMap<u64,oneshot::Sender<Value>>>>=Arc::new(Mutex::new(HashMap::new()));
 let incoming=pending.clone();
 let shutdown=Arc::new(std::sync::atomic::AtomicBool::new(false));let shutdown_input=shutdown.clone();
 tokio::spawn(async move{loop{let mut line=String::new();let read=stdin.read_line(&mut line).await;if read.is_err()||read.ok()==Some(0){shutdown_input.store(true,Ordering::Release);return;}if line.len()>16*1024*1024{shutdown_input.store(true,Ordering::Release);return;}if let Ok(value)=serde_json::from_str::<Value>(&line){if let Some(id)=value["brokerId"].as_u64(){if let Some(waiter)=incoming.lock().await.remove(&id){let _=waiter.send(value["response"].clone());}}}}});
 let slots=Arc::new(Semaphore::new(8));let sequence=Arc::new(AtomicU64::new(0));
 loop{
   if shutdown.load(Ordering::Acquire){return Ok(());}
   let (connection,_)=match tokio::time::timeout(Duration::from_millis(100),listener.accept()).await {Ok(result)=>result.map_err(|_|())?,Err(_)=>continue};
   let mut peer_uid:libc::uid_t=0;let mut peer_gid:libc::gid_t=0;
   if unsafe{libc::getpeereid(connection.as_raw_fd(),&mut peer_uid,&mut peer_gid)}!=0||peer_uid!=uid{continue;}
   let permit=match slots.clone().try_acquire_owned(){Ok(p)=>p,Err(_)=>continue};
   let token=token.clone();let writer=writer.clone();let pending=pending.clone();let sequence=sequence.clone();
   tokio::spawn(async move{
     let _permit=permit;let mut authenticated=false;let mut connection=BufReader::new(connection);
     loop{
       let line=match tokio::time::timeout(Duration::from_secs(if authenticated{30}else{10}),frame(&mut connection,65535)).await{Ok(Ok(line))=>line,_=>return};
       let request:Value=match serde_json::from_str(&line){Ok(v)=>v,Err(_)=>return};
       if !authenticated{
         let supplied=request["params"]["token"].as_str().unwrap_or("").as_bytes();let mut diff=(supplied.len()!=token.len()) as u8;
         for(index,expected)in token.iter().enumerate(){diff|=*expected^supplied.get(index).copied().unwrap_or(0);}
         if request["method"]!="authenticate"||diff!=0{return;}
         authenticated=true;let response=json!({"id":request["id"],"result":{"authenticated":true}}).to_string()+"\n";if connection.get_mut().write_all(response.as_bytes()).await.is_err(){return;}continue;
       }
       let id=sequence.fetch_add(1,Ordering::Relaxed)+1;let (send,receive)=oneshot::channel();pending.lock().await.insert(id,send);
       if output(&writer,json!({"brokerId":id,"request":request})).await.is_err(){pending.lock().await.remove(&id);return;}
       let response=match tokio::time::timeout(Duration::from_secs(35),receive).await{Ok(Ok(value))=>value,_=>{pending.lock().await.remove(&id);return;}};
       let line=response.to_string()+"\n";if connection.get_mut().write_all(line.as_bytes()).await.is_err(){return;}
     }
   });
 }
}

#[cfg(not(any(windows,target_os="macos")))]
async fn server()->Result<(),()>{Err(())}

// Caller holds the global owner flock for the complete listener lifetime.
#[cfg(target_os="macos")]
fn prepare_mac_socket(path:&std::path::Path,lock:&std::fs::File,uid:u32)->std::io::Result<()> {
 use std::os::{fd::AsRawFd,unix::fs::{MetadataExt,FileTypeExt}};
 use std::io::{Error,ErrorKind};
 let denied=||Error::new(ErrorKind::PermissionDenied,"broker-endpoint-untrusted-or-active");
 // Reassert ownership rather than accepting a caller's claim of exclusivity.
 if unsafe{libc::flock(lock.as_raw_fd(),libc::LOCK_EX|libc::LOCK_NB)}!=0{return Err(denied());}
 let before=match std::fs::symlink_metadata(path){Ok(m)=>m,Err(e) if e.kind()==ErrorKind::NotFound=>return Ok(()),Err(e)=>return Err(e)};
 let trusted=|m:&std::fs::Metadata|m.file_type().is_socket()&&m.uid()==uid&&m.mode()&0o777==0o600;
 if !trusted(&before){return Err(denied());}
 match std::os::unix::net::UnixStream::connect(path){
   Err(e) if e.kind()==ErrorKind::ConnectionRefused=>(),
   _=>return Err(denied()),
 }
 let after=std::fs::symlink_metadata(path)?;
 if !trusted(&after)||before.dev()!=after.dev()||before.ino()!=after.ino(){return Err(denied());}
 std::fs::remove_file(path)
}

#[cfg(all(test,target_os="macos"))]
mod mac_socket_tests {
 use super::prepare_mac_socket;
 use std::os::unix::fs::{PermissionsExt,OpenOptionsExt};
 #[test]
 fn stale_active_and_untrusted_endpoints(){
  let dir=std::path::Path::new("/tmp").join(format!("ccc-stale-fixture-{}-{}",std::process::id(),std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
  std::fs::create_dir(&dir).unwrap();std::fs::set_permissions(&dir,std::fs::Permissions::from_mode(0o700)).unwrap();
  let socket=dir.join("owner.sock");let lock=std::fs::OpenOptions::new().read(true).write(true).create_new(true).mode(0o600).open(dir.join("owner.lock")).unwrap();
  let uid=unsafe{libc::geteuid()};
  let listener=std::os::unix::net::UnixListener::bind(&socket).unwrap();
  std::fs::set_permissions(&socket,std::fs::Permissions::from_mode(0o600)).unwrap();
  assert!(prepare_mac_socket(&socket,&lock,uid).is_err());assert!(socket.exists());
  drop(listener);prepare_mac_socket(&socket,&lock,uid).unwrap();assert!(!socket.exists());
  std::fs::write(&socket,b"not a socket").unwrap();assert!(prepare_mac_socket(&socket,&lock,uid).is_err());std::fs::remove_file(&socket).unwrap();
  std::os::unix::fs::symlink(dir.join("absent"),&socket).unwrap();assert!(prepare_mac_socket(&socket,&lock,uid).is_err());std::fs::remove_file(&socket).unwrap();
  let listener=std::os::unix::net::UnixListener::bind(&socket).unwrap();drop(listener);
  std::fs::set_permissions(&socket,std::fs::Permissions::from_mode(0o666)).unwrap();assert!(prepare_mac_socket(&socket,&lock,uid).is_err());
  std::fs::remove_dir_all(dir).unwrap();
 }
}

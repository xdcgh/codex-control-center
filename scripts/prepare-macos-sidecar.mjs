import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
export function archiveDigest(text,name){const entry=text.split(/\r?\n/).find(line=>line.trim().split(/\s+/)[1]===name);
 const digest=entry?.trim().split(/\s+/)[0];
 if(!/^[a-f0-9]{64}$/.test(digest??''))throw Error('official-node-archive-digest-missing');
 return digest;}
export async function prepareMacos({root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),env=process.env}={}){
 const version='v24.21.0',name=`node-${version}-darwin-arm64.tar.gz`,base=`https://nodejs.org/dist/${version}/`,output=path.join(root,'.packaged');
 const expectedArchiveSha256='bed7eea5325e1108f32ce5228ddd6a5f0f08a499ee42aa7442aea583702f6057';
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'ccc-node-'));
 try{
 let binary,license,archiveSha256;
 if(env.CCC_MACOS_DEV_NODE||env.CCC_MACOS_DEV_NODE_LICENSE)throw Error('unverified-development-runtime-forbidden');
 {
 const offline=Boolean(env.CCC_NODE_ARCHIVE||env.CCC_NODE_SHASUMS);
 if(offline&&!(env.CCC_NODE_ARCHIVE&&env.CCC_NODE_SHASUMS))throw Error('offline-node-requires-archive-and-shasums');
 const read=async(url)=>{const r=await fetch(url);
 if(!r.ok)throw Error('official-node-download-failed');
 return Buffer.from(await r.arrayBuffer());};
 const archive=offline?fs.readFileSync(env.CCC_NODE_ARCHIVE):await read(base+name);
 const sums=offline?fs.readFileSync(env.CCC_NODE_SHASUMS,'utf8'):(await read(base+'SHASUMS256.txt')).toString();
 archiveSha256=createHash('sha256').update(archive).digest('hex');
 if(archiveSha256!==expectedArchiveSha256||archiveDigest(sums,name)!==expectedArchiveSha256)throw Error('official-node-archive-sha256-mismatch');
 const file=path.join(temp,name);
 fs.writeFileSync(file,archive);
 const prefix=`node-${version}-darwin-arm64`;
 // Extract only these two reviewed files, never arbitrary archive paths.
 execFileSync('tar',['-xzf',file,'-C',temp,`${prefix}/bin/node`,`${prefix}/LICENSE`]);
 binary=path.join(temp,prefix,'bin/node');
 license=path.join(temp,prefix,'LICENSE');
 fs.mkdirSync(output,{recursive:true});
 fs.writeFileSync(path.join(output,'node-SHASUMS256.txt'),sums);
 fs.copyFileSync(file,path.join(output,name));
 }
 const info=JSON.parse(execFileSync(binary,['-p','JSON.stringify({platform:process.platform,arch:process.arch,version:process.version})'],{encoding:'utf8'}));
 if(info.platform!=='darwin'||info.arch!=='arm64'||info.version!==version)throw Error('macos-node-runtime-incompatible');
 if(!fs.statSync(license).isFile())throw Error('node-license-unavailable');
 fs.mkdirSync(output,{recursive:true});
 fs.copyFileSync(binary,path.join(output,'node'));
 fs.chmodSync(path.join(output,'node'),0o755);
 fs.copyFileSync(license,path.join(output,'node-LICENSE'));
 fs.rmSync(path.join(output,'core'),{recursive:true,force:true});
 fs.cpSync(path.join(root,'src'),path.join(output,'core','src'),{
   recursive:true,
   filter(file){
     if(path.basename(file).startsWith('.'))return false;
     const entry=fs.lstatSync(file);
     if(entry.isSymbolicLink())throw Error('unexpected-core-symlink');
     return entry.isDirectory()||(entry.isFile()&&file.endsWith('.mjs'));
   },
 });
 fs.copyFileSync(path.join(root,'pricing.json'),path.join(output,'core','pricing.json'));
 fs.mkdirSync(path.join(output,'core','scripts'),{recursive:true});
 fs.copyFileSync(path.join(root,'scripts','discover-config.mjs'),path.join(output,'core','scripts','discover-config.mjs'));
 fs.writeFileSync(path.join(output,'core','package.json'),JSON.stringify({type:'module',name:'codex-control-center-sidecar',version:'0.1.0'}));
 const manifest={nodeVersion:info.version,nodeSha256:createHash('sha256').update(fs.readFileSync(binary)).digest('hex'),archiveSha256,platform:'darwin-arm64',developmentOnly:false,nonPublishable:false,source:base};
 fs.writeFileSync(path.join(output,'manifest.json'),JSON.stringify(manifest));
 return manifest;
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))console.log(JSON.stringify(await prepareMacos()));

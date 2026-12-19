import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {scanPublicationFile} from './check-publication-paths.mjs';
const ARCHIVE_SHA='bed7eea5325e1108f32ce5228ddd6a5f0f08a499ee42aa7442aea583702f6057';
const NODE_SHA='e4b5a3af0e05c75de2eae013904145f40fe7fc2a6e6f17510128bf45cca4e79b';
const digest=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const run=(cmd,args)=>execFileSync(cmd,args,{stdio:'pipe'});
export function assertNoLinks(target){
 const absolute=path.resolve(target);let current=path.parse(absolute).root;
 for(const part of absolute.slice(current.length).split(path.sep)){current=path.join(current,part);if(fs.lstatSync(current).isSymbolicLink())throw Error('vendor-symlink-forbidden');}
}
export function classifyVendorReports(reports,nodeIndex,upstream){
 const exact=hits=>hits.length===1&&hits[0].encoding==='ASCII'&&hits[0].rule==='unix-profile';
 return reports.every((report,index)=>report.passed||(index===nodeIndex&&exact(report.hits)&&exact(upstream.hits)));
}
export function vendorArchivePath(root,env=process.env){
 const archive=env.CCC_NODE_ARCHIVE??path.join(root,'.packaged','node-v24.21.0-darwin-arm64.tar.gz');
 if(!path.isAbsolute(archive))throw Error('vendor-archive-must-be-absolute');
 return archive;
}
export function auditMacVendor(app){
 try{return auditMacVendorChecked(app);}catch{throw Error('mac-vendor-audit-failed');}
}
function auditMacVendorChecked(app){
 const root=path.resolve(import.meta.dirname,'..');
 if(process.platform!=='darwin'||!path.isAbsolute(app)||!app.endsWith('.app'))throw Error('vendor-audit-requires-absolute-macos-app');
 assertNoLinks(app);
 const node=path.join(app,'Contents','Resources','node');assertNoLinks(node);
 const reference=path.join(root,'.packaged','node');assertNoLinks(reference);
 const archive=vendorArchivePath(root);assertNoLinks(archive);
 if(digest(archive)!==ARCHIVE_SHA||digest(reference)!==NODE_SHA)throw Error('vendor-official-hash-mismatch');
 const files=[];const walk=dir=>{for(const entry of fs.readdirSync(dir,{withFileTypes:true})){const file=path.join(dir,entry.name);if(entry.isSymbolicLink())throw Error('vendor-symlink-forbidden');if(entry.isDirectory())walk(file);else files.push(file);}};walk(app);
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'ccc-vendor-'));
 try{
 run('/usr/bin/tar',['-xzf',archive,'-C',temp,'node-v24.21.0-darwin-arm64/bin/node']);
 if(digest(path.join(temp,'node-v24.21.0-darwin-arm64/bin/node'))!==NODE_SHA)throw Error('vendor-archive-node-mismatch');
 run('/usr/bin/codesign',['--verify','--deep','--strict',app]);run('/usr/bin/codesign',['--verify','--strict',node]);
 const copy=path.join(temp,'node');fs.copyFileSync(reference,copy);run('/usr/bin/codesign',['--force','--sign','-',copy]);
 if(!fs.readFileSync(copy).equals(fs.readFileSync(node)))throw Error('vendor-signed-bytes-mismatch');
 const reports=files.map(file=>scanPublicationFile(file));const upstream=scanPublicationFile(reference);
 const nodeIndex=files.indexOf(node);
 if(nodeIndex<0||reports[nodeIndex].file!=='node')throw Error('vendor-node-inventory-mismatch');
 const passed=classifyVendorReports(reports,nodeIndex,upstream);
 return {rawScan:{passed:reports.every(r=>r.passed),files:reports.length,failures:reports.filter(r=>!r.passed)},vendorAudit:{passed:true,exactOfficialSignedBytes:true,upstreamHits:upstream.hits},finalPathReview:{passed},readyForPublicRelease:false};
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
}

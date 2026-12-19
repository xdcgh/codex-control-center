// INTERNAL local acceptance artifacts only. No publishing or signature overrides.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
const run=(command,args)=>execFileSync(command,args,{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
const sha=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function requireArm64(file){
 fs.accessSync(file,fs.constants.X_OK);
 if(run('/usr/bin/lipo',['-archs',file])!=='arm64')throw Error('requires-exclusive-arm64');
}
function audit(directory){
 for(const entry of fs.readdirSync(directory,{withFileTypes:true})){
  const file=path.join(directory,entry.name);
  if(entry.isSymbolicLink())throw Error('unexpected-app-symlink');
  if(entry.name.startsWith('.'))throw Error('unexpected-hidden-file-in-app');
  if(/^(?:node\.exe|\.git|\.codex|runtime|sessions|logs|diagnostics|auth\.json|credentials|node_modules)$/i.test(entry.name)||/\.(?:ps1|bat|cmd|sqlite|sqlite3|db|jsonl)$/i.test(entry.name))throw Error('forbidden-package-entry');
  if(entry.isDirectory())audit(file);
 }
}
const [app,output,...extra]=process.argv.slice(2);
if(extra.length||!app||!output||!path.isAbsolute(app)||!path.isAbsolute(output)||!app.endsWith('.app'))throw Error('usage: node scripts/package-macos-local.mjs /absolute/input.app /absolute/new-output');
if(process.platform!=='darwin'||process.arch!=='arm64')throw Error('requires-darwin-arm64');
if(!fs.statSync(app).isDirectory()||fs.existsSync(output))throw Error('input-app-required-and-output-must-not-exist');
if(path.resolve(output).startsWith(path.resolve(app)+path.sep))throw Error('output-inside-input-forbidden');
const root=path.resolve(import.meta.dirname,'..');
const reference=path.join(root,'.packaged','node');
const sourceManifest=JSON.parse(fs.readFileSync(path.join(root,'.packaged','manifest.json'),'utf8'));
if(sourceManifest.nonPublishable||sourceManifest.developmentOnly||sourceManifest.platform!=='darwin-arm64'||sourceManifest.nodeVersion!=='v24.21.0'||sourceManifest.archiveSha256!=='bed7eea5325e1108f32ce5228ddd6a5f0f08a499ee42aa7442aea583702f6057'||sha(reference)!==sourceManifest.nodeSha256)throw Error('verified-official-reference-required');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'ccc-internal-package-'));
try{
 audit(app);
 const executable=run('/usr/libexec/PlistBuddy',['-c','Print :CFBundleExecutable',path.join(app,'Contents','Info.plist')]);
 if(!executable||path.basename(executable)!==executable)throw Error('invalid-bundle-executable');
 const originalNode=path.join(app,'Contents','Resources','node');
 requireArm64(originalNode);requireArm64(path.join(app,'Contents','MacOS',executable));requireArm64(reference);
 // Tauri may have signed Node. Compare only temporary, unsigned copies.
 const normalized=[];
 for(const [index,file] of [reference,originalNode].entries()){
  const copy=path.join(temp,`node-${index}`);fs.copyFileSync(file,copy);
  try{run('/usr/bin/codesign',['--remove-signature',copy]);}catch(error){
   // A failed removal is acceptable only if codesign explicitly reports unsigned.
   let unsigned=false;try{run('/usr/bin/codesign',['-d',copy]);}catch(check){unsigned=String(check.stderr).includes('code object is not signed at all');}
   if(!unsigned)throw error;
  }
  normalized.push(sha(copy));
 }
 if(normalized[0]!==normalized[1])throw Error('bundled-node-reference-mismatch');
 if(run(originalNode,['--version'])!==sourceManifest.nodeVersion)throw Error('bundled-node-version-mismatch');
 fs.mkdirSync(output); // Exclusive output creation; no replacement of existing artifacts.
 // Stage outside synced Documents folders: File Provider can add FinderInfo
 // while the signing operation is in progress. Never modify the source app.
 const imageRoot=path.join(temp,'image');fs.mkdirSync(imageRoot);
 const copied=path.join(imageRoot,path.basename(app));
 run('/usr/bin/ditto',['--norsrc','--noextattr',app,copied]);
 const node=path.join(copied,'Contents','Resources','node');
 run('/usr/bin/codesign',['--force','--sign','-',node]);
 run('/usr/bin/codesign',['--force','--sign','-',copied]);
 run('/usr/bin/codesign',['--verify','--strict',node]);
 run('/usr/bin/codesign',['--verify','--deep','--strict',copied]);
 audit(copied);
 const zip=path.join(output,'Codex-Control-Center-INTERNAL.app.zip');
 run('/usr/bin/ditto',['-c','-k','--norsrc','--noextattr','--keepParent',copied,zip]);
 const appCopy=path.join(output,path.basename(copied));
 run('/usr/bin/ditto',['--norsrc','--noextattr',copied,appCopy]);
 run('/usr/bin/codesign',['--verify','--deep','--strict',appCopy]);
 fs.symlinkSync('/Applications',path.join(imageRoot,'Applications'));
 const dmg=path.join(output,'Codex-Control-Center-INTERNAL.dmg');
 run('/usr/bin/hdiutil',['create','-volname','Codex Control Center INTERNAL','-srcfolder',imageRoot,'-format','UDZO',dmg]);
 run('/usr/bin/hdiutil',['verify',dmg]);
 const artifacts=[zip,dmg].map(file=>({name:path.basename(file),sha256:sha(file),bytes:fs.statSync(file).size}));
 fs.writeFileSync(path.join(output,'manifest-INTERNAL.json'),JSON.stringify({internal:true,published:false,signature:'ad-hoc',notarized:false,nodeVersion:sourceManifest.nodeVersion,referenceNodeSha256:sourceManifest.nodeSha256,normalizedNodeSha256:normalized[0],signedNodeSha256:sha(node),mainSha256:sha(path.join(copied,'Contents','MacOS',executable)),artifacts},null,2)+'\n');
 fs.writeFileSync(path.join(output,'SHASUMS256.txt'),[...artifacts.map(item=>`${item.sha256}  ${item.name}`),`${sha(path.join(output,'manifest-INTERNAL.json'))}  manifest-INTERNAL.json`].join('\n')+'\n');
 console.log(JSON.stringify({internal:true,artifacts:artifacts.map(item=>item.name)}));
}finally{fs.rmSync(temp,{recursive:true,force:true});}

'use strict';
const bundledFs=require('node:fs'),fs=require('./physical-fs.cjs'),fsp=fs.promises,path=require('node:path'),crypto=require('node:crypto'),{Readable,Transform}=require('node:stream'),{pipeline}=require('node:stream/promises'),{spawn}=require('node:child_process');
const {openZip,safeName}=require('./client-archive.cjs');
const {validVersion,manifest,downloadURL,DOWNLOAD_PATH,NEXT_DOWNLOAD_PATH}=require('./update-policy.cjs');
const {normalizeServer}=require('./window-policy.cjs');
const health=require('./update-health.cjs');
const MAX=512*1024*1024,WAIT=ms=>new Promise(r=>setTimeout(r,ms));
function compare(a,b){if(!validVersion(a)||!validVersion(b))return null;const A=a.split('.').map(Number),B=b.split('.').map(Number);for(let i=0;i<3;i++)if(A[i]!==B[i])return A[i]>B[i]?1:-1;return 0}
function release(info,current){
 const next=compare(current,'0.12.6')>=0;const m=info?.client;if(info?.clientState!=='available'||!m||compare(m.version,current)!==1||m.platform!=='win32'||m.arch!=='x64'||m.url!==(next?NEXT_DOWNLOAD_PATH:DOWNLOAD_PATH)||!Number.isSafeInteger(m.size)||m.size<1||m.size>MAX||!(/^[a-f0-9]{64}$/.test(m.sha256||'')))throw Error('利用可能な新しいWindows版がありません');
 return {version:m.version,size:m.size,sha256:m.sha256,...(next?{channel:'next'}:{})}
}
async function getRelease(server,current,fetcher=fetch){
 const url=new URL(compare(current,'0.12.6')>=0?'/api/v1/version?channel=next':'/api/v1/version',normalizeServer(server)).href;
 const res=await fetcher(url,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(20000)});
 if(!res.ok){try{await res.body?.cancel()}catch{}throw Error('バージョン情報を取得できません')}
 const len=Number(res.headers.get('content-length')||0);if(len>65536){try{await res.body?.cancel()}catch{}throw Error('バージョン情報が不正です')}
 let text='',bytes=0;for await(const chunk of res.body){bytes+=chunk.length;if(bytes>65536)throw Error('バージョン情報が不正です');text+=Buffer.from(chunk).toString('utf8')}
 return release(JSON.parse(text),current)
}
async function download(server,m,file,{fetcher=fetch,progress=()=>{}}={}){
 const res=await fetcher(downloadURL(normalizeServer(server),m.channel==='next'),{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15*60*1000)});
 if(!res.ok||!res.body||Number(res.headers.get('content-length'))!==m.size||!['application/zip','application/octet-stream','application/x-zip-compressed'].includes((res.headers.get('content-type')||'').split(';')[0])){try{await res.body?.cancel()}catch{}throw Error('配布ZIPのサイズ、または応答が不正です')}
 let n=0;const h=crypto.createHash('sha256');
 const check=new Transform({transform(chunk,_,cb){n+=chunk.length;if(n>m.size)return cb(Error('配布ZIPのサイズが一致しません'));h.update(chunk);progress(n/m.size);cb(null,chunk)}});
 await pipeline(Readable.fromWeb(res.body),check,fs.createWriteStream(file,{flags:'wx'}));
 if(n!==m.size||h.digest('hex')!==m.sha256)throw Error('配布ZIPのSHA-256が一致しません')
}
function regularDir(root){const s=fs.lstatSync(root);if(!s.isDirectory()||s.isSymbolicLink()||fs.realpathSync(root).toLowerCase()!==path.resolve(root).toLowerCase())throw Error('リンクや特殊なフォルダは更新できません')}
function inspectInstall(root,current){
 regularDir(root);const parent=path.dirname(root);if(parent===root)throw Error('NERO専用フォルダに配置してください');regularDir(parent);
 const walk=(dir,rel='')=>{for(const e of fs.readdirSync(dir,{withFileTypes:true})){const name=rel?rel+'/'+e.name:e.name;const p=path.join(dir,e.name);if(e.isSymbolicLink()||fs.realpathSync(p).toLowerCase()!==p.toLowerCase())throw Error('リンクや特殊なファイルは更新できません');safeName('NERO-Windows/'+name+(e.isDirectory()?'/':''),e.isDirectory());if(e.isDirectory())walk(p,name);else if(!e.isFile())throw Error('特殊ファイルは更新できません')}};
 walk(root);
 const marker=JSON.parse(fs.readFileSync(path.join(root,'client-manifest.json'),'utf8'));
 if(JSON.stringify(marker)!==JSON.stringify(manifest(current))&&!(marker.format===manifest(current).format&&marker.version===current&&marker.platform==='win32'&&marker.arch==='x64'))throw Error('インストール情報が一致しません');
 for(const n of ['NERO.exe','resources/app.asar'])if(!fs.statSync(path.join(root,n)).isFile())throw Error('NERO専用フォルダではありません');return parent
}
async function stageZip(zipPath,stage,m){
 const z=openZip(zipPath);try{
  const prefix='NERO-Windows/',required=['NERO.exe','NERO.cmd','client-manifest.json','desktop-settings.json','resources/app.asar','resources.pak','icudtl.dat'];
  if(required.some(n=>!z.files.has(prefix+n)))throw Error('Windows配布ZIPが不完全です');
  if(z.files.get(prefix+'client-manifest.json').length>4096)throw Error('クライアント情報が不正です');
  const marker=JSON.parse(z.read(prefix+'client-manifest.json').toString('utf8'));const expected=manifest(m.version);
  if(marker.format!==expected.format||marker.version!==expected.version||marker.platform!==expected.platform||marker.arch!==expected.arch)throw Error('ZIPの内部バージョンが一致しません');
  for(const n of z.files.keys()){const rel=n.slice(prefix.length),target=path.join(stage,...rel.split('/'));await fsp.mkdir(path.dirname(target),{recursive:true});await z.extract(n,target)}
 }finally{z.close()}
}
async function prepare({root,current,server,m,fetcher=fetch,progress=()=>{}}){
 const parent=inspectInstall(root,current);const work=await fsp.mkdtemp(path.join(parent,'.nero-client-update-'));const stage=path.join(work,'new');
 try{
  const free=fs.statfsSync(parent);if(free.bavail*free.bsize<m.size+768*1024*1024)throw Error('更新先ドライブの空き容量が不足しています（約1GB必要）');
  await fsp.mkdir(stage);const zip=path.join(work,'package.zip');await download(server,m,zip,{fetcher,progress});progress(-1);
  await stageZip(zip,stage,m);
  const oldMarker=JSON.parse(fs.readFileSync(path.join(root,'client-manifest.json'),'utf8')),nextMarker=JSON.parse(fs.readFileSync(path.join(stage,'client-manifest.json'),'utf8'));
  const healthProtocol=nextMarker.updateReadyProtocol===1?1:0;
  if(oldMarker.updateReadyProtocol===1&&!healthProtocol)throw Error('Update startup verification is unavailable in this release');
  // The server URL and other per-install settings are local, not overwritten by the release.
  const config=path.join(root,'desktop-settings.json');if(fs.existsSync(config))await fsp.copyFile(config,path.join(stage,'desktop-settings.json'));
  await fsp.unlink(zip);return {root,work,stage,current,version:m.version,healthProtocol}
 }catch(e){await fsp.rm(work,{recursive:true,force:true});throw e}
}
// Started using the system PowerShell, without changing execution policy. The updater has
// no renderer-provided paths, command line or executable. It operates on an isolated sibling.
function helperCommand(){const script=bundledFs.readFileSync(path.join(__dirname,'apply-client-update.ps1'),'utf8');return Buffer.from(script,'utf16le').toString('base64')}
function bootstrapCommand(){
 // A normal hidden PowerShell child hands off to a separately launched helper.
 // The GUI's child process may be terminated with Electron on some Windows hosts.
 // All paths and the bundled helper content are fixed by the main process.
 const script=[
  "$ErrorActionPreference = 'Stop'",
  "$exe = Join-Path $env:SystemRoot 'System32\\WindowsPowerShell\\v1.0\\powershell.exe'",
  "$argv = @('-NoProfile','-NonInteractive','-EncodedCommand',$env:NERO_UPDATE_HELPER_COMMAND)",
  "$helper = Start-Process -FilePath $exe -ArgumentList $argv -WindowStyle Hidden -PassThru",
  "[IO.File]::WriteAllText((Join-Path $env:NERO_UPDATE_WORK 'spawned'),[string]$helper.Id)"
 ].join('\r\n');
 return Buffer.from(script,'utf16le').toString('base64');
}
async function launch({root,work,stage,serverArgument='',pid=process.pid,current,version,healthProtocol=0}){
 if(process.platform!=='win32')throw Error('Windowsでのみ自動更新できます');
 const token=healthProtocol===1?crypto.randomBytes(32).toString('hex'):'';
 const manifestHash=healthProtocol===1?await health.capturePrevious(root,work,current):'';
 if(healthProtocol===1&&(!validVersion(version)||compare(version,current)!==1))throw Error('Invalid update startup version');
 const exe=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
 const child=spawn(exe,['-NoProfile','-NonInteractive','-EncodedCommand',bootstrapCommand()],{cwd:work,detached:false,stdio:'ignore',windowsHide:true,env:{...process.env,NERO_UPDATE_ROOT:root,NERO_UPDATE_WORK:work,NERO_UPDATE_STAGE:stage,NERO_UPDATE_PID:String(pid),NERO_UPDATE_SERVER_ARG:serverArgument,NERO_UPDATE_HELPER_COMMAND:helperCommand(),NERO_UPDATE_HEALTH_PROTOCOL:String(healthProtocol),NERO_UPDATE_HEALTH_VERSION:version||'',NERO_UPDATE_HEALTH_TOKEN:token,NERO_UPDATE_PREVIOUS_SHA256:manifestHash}});
 let error=null,exited=false,exitCode=null;child.once('error',e=>{error=e});child.once('exit',code=>{exited=true;exitCode=code});
 const ready=path.join(work,'ready'),spawned=path.join(work,'spawned'),commit=path.join(work,'commit');
 try{
  for(let i=0;i<100;i++){
   if(error)throw Error('更新用プロセスを起動できません');
   if(fs.existsSync(ready)){
    // A late helper cannot overwrite the install after a failed handoff:
    // it waits for this explicit commit, then the current app's actual exit.
    fs.writeFileSync(commit,'ok',{flag:'wx'});
    child.unref();return;
   }
   if(exited&&(exitCode!==0||!fs.existsSync(spawned)))throw Error('更新用プロセスを起動できません');
   await WAIT(100);
  }
  throw Error('更新用プロセスの起動がタイムアウトしました');
 }catch(e){
  try{fs.writeFileSync(path.join(work,'cancel'),'cancel',{flag:'wx'})}catch{}
  if(!exited)child.kill();
  throw e;
 }
}

module.exports={compare,release,getRelease,download,inspectInstall,stageZip,prepare,launch,helperCommand};

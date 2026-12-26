'use strict';
// Actual packaged Electron regression. This never loads the production UI or
// user profile, and replaces the downloaded future release with a mock PE
// that records a launch in the isolated working folder (no network).
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),{spawnSync,spawn}=require('node:child_process');
const {openZip}=require('../client-archive.cjs'),{stageZip}=require('../self-update.cjs'),{manifest}=require('../update-policy.cjs');
const WAIT=ms=>new Promise(r=>setTimeout(r,ms));
function fail(m){throw Error(m)}
function args(a){
 const map={};
 for(let i=0;i<a.length;i+=2){if(!['--zip','--python','--csc'].includes(a[i])||!a[i+1])fail('Invalid option');map[a[i]]=a[i+1]}
 if(!map['--zip'])fail('Usage: node desktop/installer/test-electron-updater.cjs --zip <packaged client ZIP> [--python python.exe] [--csc csc.exe]');
 return map;
}
function run(tool,argv){const r=spawnSync(tool,argv,{windowsHide:true,encoding:'utf8'});if(r.error)throw r.error;if(r.status!==0)fail(tool+' failed: '+r.stderr)}
function physicalAsarVersion(zip){const z=openZip(zip);try{return JSON.parse(z.read('NERO-Windows/client-manifest.json')).version}finally{z.close()}}
async function test(options){
 if(process.platform!=='win32')fail('Run on Windows');
 const zip=path.resolve(options['--zip']),current=physicalAsarVersion(zip),next=current.split('.').map(Number);next[2]++;const nextVersion=next.join('.');
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'nero-electron-handoff-test-')),root=path.join(tmp,'app'),harnessDir=path.join(tmp,'harness'),resultPath=path.join(tmp,'result.json');
 console.log('Isolated test root: '+tmp);
 try{
  fs.mkdirSync(root);fs.mkdirSync(harnessDir);fs.mkdirSync(path.join(tmp,'profile'));
  await stageZip(zip,root,{version:current});
  const asarPath=path.join(root,'resources','app.asar'),original=path.join(tmp,'original-app.asar');
  fs.renameSync(asarPath,original);
  const asar=await import('@electron/asar');
  for(const name of ['self-update.cjs','physical-fs.cjs','client-archive.cjs','apply-client-update.ps1','window-policy.cjs','update-policy.cjs'])fs.writeFileSync(path.join(harnessDir,name),asar.extractFile(original,name));
  fs.writeFileSync(path.join(harnessDir,'package.json'),JSON.stringify({name:'nero-updater-test-only',version:current,main:'probe.cjs'}));
  fs.writeFileSync(path.join(harnessDir,'probe.cjs'),String.raw`
const path=require('node:path'),virtual=require('node:fs'),physical=require('original-fs'),fs=physical,crypto=require('node:crypto'),{Readable}=require('node:stream'),{app}=require('electron'),updater=require('./self-update.cjs');
const root=path.dirname(process.execPath),tmp=path.dirname(root),resultPath=path.join(tmp,'result.json');
app.setPath('userData',path.join(tmp,'profile'));app.disableHardwareAcceleration();
app.whenReady().then(async()=>{
 const zip=path.join(tmp,'mock-next.zip'),current=app.getVersion(),next=JSON.parse(fs.readFileSync(path.join(tmp,'next.json'),'utf8')).version,archive=path.join(root,'resources','app.asar');
 const r={electron:process.versions.electron,current,next,virtualIsFile:virtual.statSync(archive).isFile(),physicalIsFile:physical.statSync(archive).isFile(),ownerParent:updater.inspectInstall(root,current)};
 if(r.virtualIsFile||!r.physicalIsFile)throw Error('ASAR distinction not reproduced');
 const h=crypto.createHash('sha256');for await(const chunk of fs.createReadStream(zip))h.update(chunk);
 const size=fs.statSync(zip).size,m={version:next,size,sha256:h.digest('hex')};
 const fetcher=async()=>new Response(Readable.toWeb(fs.createReadStream(zip)),{headers:{'content-length':String(size),'content-type':'application/zip'}});
 const prepared=await updater.prepare({root,current,server:'https://nero.nessdrop.com/',m,fetcher});
 r.stageAsar=fs.statSync(path.join(prepared.stage,'resources','app.asar')).isFile();
 r.kept=JSON.parse(fs.readFileSync(path.join(prepared.stage,'desktop-settings.json'),'utf8')).installerTest;
 r.helperEmbedded=updater.helperCommand().length>0;
 r.work=prepared.work;
 if(!r.stageAsar||r.kept!=='retain'||!r.helperEmbedded)throw Error('Invalid staged update');
 await updater.launch(prepared);r.handoff=true;fs.writeFileSync(resultPath,JSON.stringify(r));
 app.exit(0);
}).catch(e=>{fs.writeFileSync(resultPath,JSON.stringify({error:e.stack}));app.exit(1)});
`);
  await asar.createPackage(harnessDir,asarPath);
  const state=JSON.stringify({serverUrl:'https://nero.nessdrop.com/',installerTest:'retain'});
  fs.writeFileSync(path.join(root,'desktop-settings.json'),state);
  const source=path.join(tmp,'MockLaunch.cs'),exe=path.join(tmp,'MockLaunch.exe');
  fs.writeFileSync(source,'using System;using System.IO;using System.Reflection;[assembly:AssemblyVersion("'+nextVersion+'.0")][assembly:AssemblyFileVersion("'+nextVersion+'.0")]public class Probe{public static void Main(){File.WriteAllText(Path.Combine(Environment.CurrentDirectory,"launch-marker.txt"),"mock launched");}}');
  run(options['--csc']||path.join(process.env.SystemRoot||'C:\\Windows','Microsoft.NET','Framework64','v4.0.30319','csc.exe'),['/nologo','/target:winexe','/out:'+exe,source]);
  fs.writeFileSync(path.join(tmp,'next.json'),JSON.stringify({version:nextVersion}));
  const mock=path.join(tmp,'mock-next.zip');
  run(options['--python']||'python.exe',['-c','import pathlib,sys,zipfile,json\nexe=pathlib.Path(sys.argv[1]);asar=pathlib.Path(sys.argv[2]);out=pathlib.Path(sys.argv[3]);version=sys.argv[4]\nwith zipfile.ZipFile(out,"w",zipfile.ZIP_DEFLATED) as z:\n files={"NERO.exe":exe.read_bytes(),"NERO.cmd":b"fixture","resources/app.asar":asar.read_bytes(),"resources.pak":b"fixture","icudtl.dat":b"fixture","client-manifest.json":json.dumps({"format":"nero-client-release-v1","version":version,"platform":"win32","arch":"x64"}),"desktop-settings.json":json.dumps({"serverUrl":"https://nero.nessdrop.com/"})}\n for k,v in files.items():z.writestr("NERO-Windows/"+k,v)',exe,original,mock,nextVersion]);
  const child=spawn(path.join(root,'NERO.exe'),['--disable-gpu','--disable-extensions','--no-first-run'],{cwd:root,windowsHide:true,stdio:'ignore'});
  const status=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>{child.kill();reject(Error('Embedded Electron probe timed out'))},90000);child.once('error',e=>{clearTimeout(timer);reject(e)});child.once('exit',code=>{clearTimeout(timer);resolve(code)})});
  if(!fs.existsSync(resultPath))fail('Embedded Electron probe did not produce a result');
  const r=JSON.parse(fs.readFileSync(resultPath,'utf8'));console.log(JSON.stringify(r));
  if(status!==0||r.error||!r.handoff)fail('Embedded Electron updater handoff failed');
  const done=path.join(root,'launch-marker.txt'),log=path.join(r.work,'update.log');
  for(let i=0;i<160;i++){if(fs.existsSync(done)&&fs.existsSync(log)&&fs.readFileSync(log,'utf8').includes('New application launched.'))break;await WAIT(250)}
  if(!fs.existsSync(done)||fs.readFileSync(done,'utf8')!=='mock launched')fail('Updater did not launch isolated new executable');
  if(!fs.existsSync(log)||!fs.readFileSync(log,'utf8').includes('New application launched.'))fail('Updater journal missing success');
  const marker=JSON.parse(fs.readFileSync(path.join(root,'client-manifest.json'),'utf8')),previous=path.join(r.work,'previous');
  if(marker.version!==nextVersion||fs.readFileSync(path.join(root,'desktop-settings.json'),'utf8')!==state)fail('Updated installation version/config mismatch');
  if(JSON.parse(fs.readFileSync(path.join(previous,'client-manifest.json'),'utf8')).version!==current||fs.readFileSync(path.join(previous,'desktop-settings.json'),'utf8')!==state)fail('Rollback installation mismatch');
  console.log('PACKAGED_ELECTRON_UPDATE_PASS '+current+' -> '+nextVersion+'; ASAR physical check, SHA-256 staging, settings preserved, external helper and new process, previous retained.');
  const real=fs.realpathSync(tmp);
  if(path.dirname(real).toLowerCase()!==fs.realpathSync(os.tmpdir()).toLowerCase()||!path.basename(real).startsWith('nero-electron-handoff-test-'))fail('Unsafe scratch root retained');
  fs.rmSync(real,{recursive:true,force:true,maxRetries:20,retryDelay:250});
 }catch(e){console.error('Isolation retained for diagnosis: '+tmp);throw e}
}
if(require.main===module)test(args(process.argv.slice(2))).catch(e=>{console.error(e);process.exitCode=1});

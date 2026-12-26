'use strict';
// Package the exact same validated NERO-Client.zip as a one-click NSIS installer.
// The existing ZIP remains the update payload. No downloads or app installation
// happen at build time other than reading the explicitly supplied client archive.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawnSync}=require('node:child_process');
const {openZip}=require('../client-archive.cjs');
const {stageZip}=require('../self-update.cjs');
const {manifest,validVersion}=require('../update-policy.cjs');
const {normalizeServer}=require('../window-policy.cjs');

function fail(s){throw Error(s)}
function parse(args){
 const o={};
 for(let i=0;i<args.length;i+=2){
   const k=args[i],v=args[i+1];
   if(!['--zip','--out','--makensis','--version','--server-url','--test-root'].includes(k)||!v||Object.hasOwn(o,k))fail('Unknown or missing build option: '+k);
   o[k]=v;
 }
 if(!o['--zip']||!o['--out'])fail('Usage: node build-installer.cjs --zip <NERO-Client.zip> --out <NERO-Setup.exe> [--makensis <makensis.exe>] [--version <x.y.z>] [--server-url <https://host/>]');
 return o;
}
function defineString(s){
 if(typeof s!=='string'||/["\r\n$\x00]/.test(s))fail('Unsafe NSIS compiler definition');
 return s;
}
function readRelease(zip,expectedVersion,expectedServer){
 const z=openZip(zip);
 try{
   const base='NERO-Windows/';
   if(!z.files.has(base+'client-manifest.json')||z.files.get(base+'client-manifest.json').length>4096||!z.files.has(base+'desktop-settings.json')||z.files.get(base+'desktop-settings.json').length>4096)fail('Missing or invalid client manifest/settings');
   const m=JSON.parse(z.read(base+'client-manifest.json').toString('utf8'));
   if(!validVersion(m.version)||JSON.stringify(m)!==JSON.stringify(manifest(m.version,{readyProtocol:m.updateReadyProtocol===1})))fail('Invalid client release marker');
   if(expectedVersion&&m.version!==expectedVersion)fail('Client version does not match build option');
   if(m.version.split('.').some(n=>Number(n)>65535))fail('Client version component exceeds Windows resource limit');
   const s=JSON.parse(z.read(base+'desktop-settings.json').toString('utf8'));
   const url=normalizeServer(s.serverUrl);
   if(expectedServer&&url!==normalizeServer(expectedServer))fail('Packaged server URL does not match build option');
   if(!url.startsWith('https://'))fail('Production installer must target HTTPS');
   return {...m,serverUrl:url};
 }finally{z.close()}
}
function assertNewOutput(out,test){
 if(fs.existsSync(out))fail('Installer output already exists; choose a new path');
 const name=path.basename(out);
 if(test?!/^[A-Za-z0-9_.-]+\.test\.exe$/i.test(name):name!=='NERO-Setup.exe')fail('Use NERO-Setup.exe for release, or a distinct *.test.exe for isolated tests');
 if(!fs.existsSync(path.dirname(out))||!fs.statSync(path.dirname(out)).isDirectory())fail('Output directory must exist');
}
function assertTestRoot(p){
 const abs=path.resolve(p);
 if(path.dirname(abs).toLowerCase()!==path.resolve(os.tmpdir()).toLowerCase()||!/^nero-installer-test-[a-f0-9]{16,64}$/i.test(path.basename(abs)))fail('Test root must be a unique direct child of the OS temporary directory');
 if(fs.existsSync(abs))fail('Test install path must not exist');
 return abs;
}
function removeBuildWork(work){
 const real=fs.realpathSync(work),tmp=fs.realpathSync(os.tmpdir());
 if(path.dirname(real).toLowerCase()!==tmp.toLowerCase()||!path.basename(real).startsWith('nero-installer-build-'))fail('Unsafe build scratch path; retained');
 fs.rmSync(real,{recursive:true,force:true});
}
async function build(o){
 const zip=path.resolve(o['--zip']),out=path.resolve(o['--out']),test=o['--test-root']?assertTestRoot(o['--test-root']):null;
 assertNewOutput(out,!!test);
 const release=readRelease(zip,o['--version'],o['--server-url']);
 const tool=o['--makensis']||process.env.MAKENSIS||'makensis.exe';
 const work=fs.mkdtempSync(path.join(os.tmpdir(),'nero-installer-build-'));
 try{
   const stage=path.join(work,'payload');
   fs.mkdirSync(stage);
   await stageZip(zip,stage,{version:release.version});
   const opt=process.platform==='win32'?'/':'-';
   const args=[opt+'V3',opt+'D'+'NERO_PAYLOAD='+defineString(stage),opt+'D'+'NERO_SETUP_OUTPUT='+defineString(out),opt+'D'+'NERO_SETUP_VERSION='+release.version];
   if(test)args.push(opt+'D'+'NERO_TEST_ROOT='+defineString(test));
   args.push(path.join(__dirname,'NERO-Setup.nsi'));
   const run=spawnSync(tool,args,{cwd:__dirname,stdio:'inherit',windowsHide:true});
   if(run.error)throw run.error;if(run.status!==0)fail('NSIS compiler failed');
   const f=fs.openSync(out,'r');try{const b=Buffer.alloc(2);fs.readSync(f,b,0,2,0);if(b.toString()!=='MZ')fail('Compiler did not produce a Windows executable')}finally{fs.closeSync(f)}
   console.log(JSON.stringify({output:out,version:release.version,server:release.serverUrl,size:fs.statSync(out).size,test:!!test}));
 }finally{removeBuildWork(work)}
}
if(require.main===module)build(parse(process.argv.slice(2))).catch(e=>{console.error('Installer build failed:',e.message||e);process.exitCode=1});
module.exports={parse,readRelease,assertTestRoot,assertNewOutput,build};

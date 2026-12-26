'use strict';
// Local-only update health protocol. No network requirement and no renderer path/command input.
const fs=require('./physical-fs.cjs'),fsp=fs.promises,path=require('node:path'),crypto=require('node:crypto');
const {safeName}=require('./client-archive.cjs'),{validVersion}=require('./update-policy.cjs');
const FORMAT='nero-update-ready-v1',ROLLBACK='nero-rollback-manifest-v1',HEALTHY='nero-healthy-rollback-v1',TOKEN=/^[a-f0-9]{64}$/,WORK=/^\.nero-client-update-[A-Za-z0-9]{6,32}$/;
const norm=p=>path.resolve(p).toLowerCase(),plain=(p,dir=false)=>{const s=fs.lstatSync(p);if(s.isSymbolicLink()||!(dir?s.isDirectory():s.isFile())||norm(fs.realpathSync(p))!==norm(p))throw Error('unsafe update path');return s};
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&norm(a)===norm(b);
function checkWork(root,work){
 if(!path.isAbsolute(root)||!path.isAbsolute(work)||!same(path.dirname(root),path.dirname(work))||!WORK.test(path.basename(work)))throw Error('invalid update work');
 plain(path.dirname(root),true);plain(work,true);return work
}
function json(file,max=512*1024){const s=plain(file);if(s.size>max)throw Error('metadata too large');return JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''))}
const hash=async f=>{const h=crypto.createHash('sha256');for await(const b of fs.createReadStream(f))h.update(b);return h.digest('hex')};
const hashBytes=b=>crypto.createHash('sha256').update(b).digest('hex');
function writeJson(file,v){const bytes=Buffer.from(JSON.stringify(v)+'\n'),temp=file+'.tmp-'+crypto.randomBytes(12).toString('hex');try{fs.writeFileSync(temp,bytes,{flag:'wx'});fs.linkSync(temp,file);return hashBytes(bytes)}finally{try{fs.unlinkSync(temp)}catch{}}}
function compare(a,b){if(!validVersion(a)||!validVersion(b))return NaN;const aa=a.split('.').map(Number),bb=b.split('.').map(Number);for(let i=0;i<3;i++)if(aa[i]!==bb[i])return aa[i]>bb[i]?1:-1;return 0}
function enumerate(root){
 plain(root,true);const files=[],dirs=[];
 const walk=(d,rel='')=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const n=rel?rel+'/'+e.name:e.name,p=path.join(d,e.name);if(e.isSymbolicLink())throw Error('link');
  if(e.isDirectory()){safeName('NERO-Windows/'+n+'/',true);plain(p,true);dirs.push(n);walk(p,n)}
  else if(e.isFile()){safeName('NERO-Windows/'+n);const s=plain(p);files.push({path:n,size:s.size})}
  else throw Error('unknown file')
  if(files.length+dirs.length>5000)throw Error('too many paths')
 }};
 walk(root);return {files:files.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0),dirs:dirs.sort()}
}
async function capturePrevious(root,work,current){
 checkWork(root,work);if(!validVersion(current))throw Error('invalid version');
 const m=json(path.join(root,'client-manifest.json'),4096);if(m.version!==current||m.format!=='nero-client-release-v1')throw Error('old version mismatch');
 const x=enumerate(root);for(const f of x.files)f.sha256=await hash(path.join(root,...f.path.split('/')));
 return writeJson(path.join(work,'previous-manifest.json'),{format:ROLLBACK,root,version:current,files:x.files,dirs:x.dirs})
}
function readStartRequest({root,version,env=process.env,packaged=true}){
 const work=env.NERO_UPDATE_HEALTH_WORK,token=env.NERO_UPDATE_HEALTH_TOKEN;
 if(!work&&!token)return null;
 // Clear inherited credentials before any renderer or child is created.
 delete env.NERO_UPDATE_HEALTH_WORK;delete env.NERO_UPDATE_HEALTH_TOKEN;
 if(!packaged||!TOKEN.test(token||'')||!validVersion(version))throw Error('invalid update health request');
 checkWork(root,work);plain(root,true);plain(path.join(work,'previous'),true);
 const marker=json(path.join(root,'client-manifest.json'),4096);if(marker.format!=='nero-client-release-v1'||marker.platform!=='win32'||marker.arch!=='x64'||marker.version!==version||marker.updateReadyProtocol!==1)throw Error('health release marker mismatch');
 const q=json(path.join(work,'health-request.json'),4096);
 if(q.format!==FORMAT||q.token!==token||q.version!==version||!same(q.root,root))throw Error('health request mismatch');
 for(const f of ['ready','commit','previous-manifest.json'])plain(path.join(work,f));
 return {root,work,version,token}
}
async function signalReady(req,{pid=process.pid,wait=ms=>new Promise(r=>setTimeout(r,ms)),clock=Date.now}={}){
 if(!req)return;
 checkWork(req.root,req.work);
 writeJson(path.join(req.work,'health-ready.json'),{format:FORMAT,token:req.token,version:req.version,pid});
 // Wait for helper's durable acknowledgement before attempting network navigation.
 // A failed server connection is not a local startup failure.
 const until=clock()+15000;while(clock()<until){
  const p=path.join(req.work,'health-ok.json');
  if(fs.existsSync(p)){let a;try{a=json(p,4096)}catch(e){if(!['EBUSY','EACCES','EPERM','ENOENT'].includes(e.code))throw e;await wait(100);continue}if(a.format!==FORMAT||a.token!==req.token||a.version!==req.version||a.pid!==pid)throw Error('invalid health acknowledgement');return}
  await wait(100)
 }
 throw Error('update startup acknowledgement timed out')
}
function installerOwned(root,localAppData=process.env.LOCALAPPDATA){
 try{if(!localAppData||!same(root,path.join(localAppData,'Programs','NERO','app')))return false;
  plain(root,true);const f=path.join(path.dirname(root),'nero-install.ini');if(plain(f).size>4096)return false;const s=fs.readFileSync(f,'utf8').replace(/\r/g,'');
  return /^\[NERO\]$/m.test(s)&&/^format=nero-windows-installer-v1$/m.test(s)&&/^state=ready$/m.test(s)
 }catch{return false}
}
const EXACT=['previous','previous-manifest.json','health-request.json','health-ready.json','health-ok.json','healthy.json','ready','commit','spawned','update.log'].sort();
function candidate(root,work,current){
 checkWork(root,work);const names=fs.readdirSync(work).sort();
 if(JSON.stringify(names)!==JSON.stringify(EXACT))throw Error('unrecognized rollback contents');
 for(const n of EXACT)plain(path.join(work,n),n==='previous');
 const h=json(path.join(work,'healthy.json'),4096),mfile=path.join(work,'previous-manifest.json'),m=json(mfile),rq=json(path.join(work,'health-request.json'),4096),rr=json(path.join(work,'health-ready.json'),4096),ok=json(path.join(work,'health-ok.json'),4096);
 if(h.format!==HEALTHY||m.format!==ROLLBACK||rq.format!==FORMAT||rr.format!==FORMAT||ok.format!==FORMAT||
 !same(h.root,root)||!same(m.root,root)||!same(rq.root,root)||!validVersion(m.version)||!validVersion(h.version)||compare(h.version,current)>0||compare(h.version,m.version)<=0||
 !TOKEN.test(rq.token||'')||rr.token!==rq.token||ok.token!==rq.token||rq.version!==h.version||rr.version!==h.version||ok.version!==h.version||
 !Number.isSafeInteger(rr.pid)||rr.pid<1||ok.pid!==rr.pid||h.pid!==rr.pid||
 h.manifestSha256!==hashBytes(fs.readFileSync(mfile))||!Number.isFinite(Date.parse(h.completedAt))||
 !Array.isArray(m.files)||!Array.isArray(m.dirs)||m.files.length>5000||m.dirs.length>5000)throw Error('invalid rollback receipt');
 return {root,work,previous:path.join(work,'previous'),m,time:Date.parse(h.completedAt)}
}
async function verifyPrevious(c){
 const x=enumerate(c.previous);if(x.files.length!==c.m.files.length||JSON.stringify(x.dirs)!==JSON.stringify(c.m.dirs))throw Error('rollback tree changed');
 for(let i=0;i<x.files.length;i++){const a=x.files[i],b=c.m.files[i];if(!b||a.path!==b.path||a.size!==b.size||!TOKEN.test(b.sha256||'')||await hash(path.join(c.previous,...a.path.split('/')))!==b.sha256)throw Error('rollback file changed')}
}
async function removeVerified(c,current){
 // Revalidate all metadata and every exact path. Never recursive-delete a work folder.
 const fresh=candidate(c.root,c.work,current);await verifyPrevious(fresh);
 for(const f of fresh.m.files){const p=path.join(fresh.previous,...f.path.split('/'));plain(p);await fsp.unlink(p)}
 for(const d of [...fresh.m.dirs].sort((a,b)=>b.split('/').length-a.split('/').length)){const p=path.join(fresh.previous,...d.split('/'));plain(p,true);await fsp.rmdir(p)}
 plain(fresh.previous,true);await fsp.rmdir(fresh.previous);
 for(const n of EXACT.filter(n=>n!=='previous')){const p=path.join(fresh.work,n);plain(p);await fsp.unlink(p)}
 plain(fresh.work,true);await fsp.rmdir(fresh.work)
}
async function pruneHealthyRollbacks(root,current,{localAppData=process.env.LOCALAPPDATA,keep=2}={}){
 const result={kept:0,removed:0,unknown:0};
 if(!installerOwned(root,localAppData)||!validVersion(current)||![1,2].includes(keep))return result;
 const list=[];for(const e of fs.readdirSync(path.dirname(root),{withFileTypes:true})){if(!WORK.test(e.name))continue;
  try{if(!e.isDirectory()||e.isSymbolicLink())throw Error('not directory');list.push(candidate(root,path.join(path.dirname(root),e.name),current))}catch{result.unknown++}
 }
 if(list.length<=keep)return {...result,kept:list.length};
 list.sort((a,b)=>b.time-a.time||a.work.localeCompare(b.work));
 for(const c of list){try{await verifyPrevious(c);if(result.kept<keep){result.kept++;continue}await removeVerified(c,current);result.removed++}catch{result.unknown++}}
 return result
}
module.exports={FORMAT,ROLLBACK,HEALTHY,checkWork,capturePrevious,readStartRequest,signalReady,pruneHealthyRollbacks,installerOwned};

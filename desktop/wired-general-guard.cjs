'use strict';
// General edition is not the wired device enforcement authority. Prevent
// accidentally using it while protected edition or recovery directories exist.
const fs=require('./physical-fs.cjs'),path=require('node:path');
function generalEditionMayConnect({programFiles=process.env.ProgramW6432||process.env.ProgramFiles,stat=fs.lstatSync}={}){
 if(typeof programFiles!=='string'||!path.isAbsolute(programFiles))return false;
 try{const base=stat(programFiles);if(!base.isDirectory()||base.isSymbolicLink())return false}catch{return false}
 const root=path.join(programFiles,'NERO Wired');
 for(const p of [root,root+'.stage-v1',root+'.previous-v1',root+'.failed-v1']){
   try{stat(p);return false}catch(e){if(e?.code!=='ENOENT')return false}
 }
 return true;
}
// A previous machine-protection marker is not an app-transport preference.
// Its absence is required; stale app-only user-wired-policy.json is ignored.
function legacyProfileMayConnect(profile,{stat=fs.lstatSync}={}){
 if(typeof profile!=='string'||!path.isAbsolute(profile))return false;
 try{stat(path.join(profile,'wired-policy.json'));return false}catch(e){return e?.code==='ENOENT'}
}
module.exports={generalEditionMayConnect,legacyProfileMayConnect};

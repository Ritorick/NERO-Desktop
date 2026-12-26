'use strict';
const path=require('node:path'),{execFile}=require('node:child_process');
function runningFromTasklist(raw){
 if(typeof raw!=='string'||raw.length>65536)return false;
 // Only match known image names; no process ID/session/other names ever leave native code.
 return raw.split(/\r?\n/).some(line=>/^"(?:FiveM\.exe|FiveM_b\d+_(?:GTAProcess|GameProcess)\.exe|FiveM_GTAProcess\.exe)"/i.test(line));
}
function detectFiveM({platform=process.platform,root=process.env.SystemRoot,execute=execFile}={}){
 if(platform!=='win32'||typeof root!=='string'||!path.win32.isAbsolute(root))return Promise.resolve(false);
 const file=path.win32.join(root,'System32','tasklist.exe');
 return new Promise(resolve=>execute(file,['/FI','IMAGENAME eq FiveM*','/FO','CSV','/NH'],{windowsHide:true,timeout:4000,maxBuffer:65536,encoding:'utf8'},(e,out)=>resolve(!e&&runningFromTasklist(out))));
}
module.exports={runningFromTasklist,detectFiveM};

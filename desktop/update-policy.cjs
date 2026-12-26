'use strict';
const fs=require('node:fs'),path=require('node:path');
const FORMAT='nero-client-release-v1',DOWNLOAD_PATH='/downloads/NERO-Client.zip',NEXT_DOWNLOAD_PATH='/downloads/NERO-Client-Next.zip';
const validVersion=v=>typeof v==='string'&&/^(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})$/.test(v);
function manifest(version,{readyProtocol=false}={}){if(!validVersion(version))throw Error('クライアントのバージョンが不正です');return {format:FORMAT,version,platform:'win32',arch:'x64',...(readyProtocol?{updateReadyProtocol:1}:{})}}

function installerRepairNeeded(installDirectory,localAppData=process.env.LOCALAPPDATA){
 if(!installDirectory||!localAppData||path.resolve(installDirectory).toLowerCase()!==path.resolve(localAppData,'Programs','NERO','app').toLowerCase())return false;
 try{
   const p=path.join(path.dirname(installDirectory),'nero-install.ini'),s=fs.readFileSync(p,'utf8').replace(/\r/g,'');
   if(!/^\[NERO\]$/m.test(s)||!/^format=nero-windows-installer-v1$/m.test(s)||!/^state=ready$/m.test(s))return true;
   const version=s.match(/^uninstallerVersion=([^\r\n]+)$/m)?.[1];if(!validVersion(version))return true;
   const [major,minor,patch]=version.split('.').map(Number);return major===0&&(minor<12||minor===12&&patch<4);
 }catch{return true}
}
function readVersion(appVersion,directory,{installDirectory=null,localAppData=process.env.LOCALAPPDATA}={}){
 let raw=null;try{raw=JSON.parse(fs.readFileSync(path.join(directory,'client-manifest.json'),'utf8'))}catch{}
 const version=validVersion(appVersion)?appVersion:null;
 const manifestValid=!!(version&&raw?.format===FORMAT&&raw.version===version&&raw.platform==='win32'&&raw.arch==='x64');
 return {format:FORMAT,version,platform:'win32',arch:'x64',manifestValid,...(installerRepairNeeded(installDirectory,localAppData)?{installerRepairRequired:true}:{})};
}
const downloadURL=(server,next=false)=>new URL(next?NEXT_DOWNLOAD_PATH:DOWNLOAD_PATH,server).href;
function downloadKind(chain,server,mime){
 if(!Array.isArray(chain)||chain.length!==1||typeof chain[0]!=='string')return null;
 const u=chain[0];
 if((u===downloadURL(server)||u===downloadURL(server,true))&&['application/zip','application/octet-stream','application/x-zip-compressed'].includes(mime))return 'update';
 // Existing report exports use same-origin Blob URLs (not the update mechanism).
 try{const b=new URL(u);if(b.protocol==='blob:'&&b.origin===new URL(server).origin&&['text/csv','application/json','text/plain','application/pdf'].includes(String(mime).split(';')[0]))return 'report'}catch{}
 return null;
}
module.exports={FORMAT,DOWNLOAD_PATH,NEXT_DOWNLOAD_PATH,validVersion,manifest,readVersion,downloadURL,downloadKind,installerRepairNeeded};

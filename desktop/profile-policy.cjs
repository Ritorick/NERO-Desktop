'use strict';
// New installer-owned installs get a unique profile. Older installs and portable
// copies stay on Electron's existing default (no silent migration/relogin).
const fs=require('node:fs'),path=require('node:path');
const PROFILE_NAME='NERO.StoreOperations',MARKER='nero-profile.ini',FORMAT='nero-managed-profile-v1';
const norm=p=>path.resolve(p).toLowerCase();
function realPlain(p,type){
 const s=fs.lstatSync(p);if(s.isSymbolicLink()||!(type==='directory'?s.isDirectory():s.isFile())||norm(fs.realpathSync(p))!==norm(p))throw Error('NERO profile path is not an ordinary '+type);return s;
}
function markerMatches(p){
 realPlain(p,'file');if(fs.statSync(p).size>256)throw Error('NERO profile marker invalid');
 return fs.readFileSync(p,'utf8').replace(/\r/g,'')==='[NERO]\nformat='+FORMAT+'\n';
}
function managedInstall(root,localAppData){
 if(!localAppData||norm(root)!==norm(path.join(localAppData,'Programs','NERO','app')))return false;
 const meta=path.join(path.dirname(root),'nero-install.ini');
 if(!fs.existsSync(meta))return false;
 realPlain(meta,'file');if(fs.statSync(meta).size>4096)throw Error('NERO install marker invalid');
 const data=fs.readFileSync(meta,'utf8').replace(/\r/g,'');
 return /^\[NERO\]$/m.test(data)&&/^format=nero-windows-installer-v1$/m.test(data)&&/^state=ready$/m.test(data)&&/^profile=managed-v1$/m.test(data);
}
function prepareOwnedProfile(appData){
 realPlain(appData,'directory');
 const dir=path.join(appData,PROFILE_NAME),mark=path.join(dir,MARKER);
 try{fs.mkdirSync(dir);fs.writeFileSync(mark,'[NERO]\r\nformat='+FORMAT+'\r\n',{encoding:'utf8',flag:'wx'})}
 catch(e){if(e.code!=='EEXIST')throw e}
 realPlain(dir,'directory');
 if(!markerMatches(mark))throw Error('NERO profile ownership marker missing or invalid');
 return dir;
}
function configureManagedProfile(app,{root=path.dirname(process.execPath),localAppData=process.env.LOCALAPPDATA,argv=process.argv}={}){
 if(!app.isPackaged||argv.some(a=>a==='--user-data-dir'||a.startsWith('--user-data-dir='))||!managedInstall(root,localAppData))return null;
 const dir=prepareOwnedProfile(app.getPath('appData'));
 app.setPath('userData',dir);app.setPath('sessionData',dir);return dir;
}
module.exports={PROFILE_NAME,MARKER,FORMAT,managedInstall,prepareOwnedProfile,configureManagedProfile};

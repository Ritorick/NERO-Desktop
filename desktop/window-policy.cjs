'use strict';
const THEMES=Object.freeze({
 light:Object.freeze({color:'#ffffff',symbolColor:'#262332',height:36}),
 dark:Object.freeze({color:'#25232c',symbolColor:'#eeecf5',height:36})
});
function normalizeServer(raw){
 const u=new URL(raw||'http://127.0.0.1:3001/');
 if(u.username||u.password||u.search||u.hash||u.pathname!=='/')throw Error('サーバーURLはルートURLを指定してください');
 if(u.protocol!=='https:'&&!(u.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname)))throw Error('サーバーはHTTPS、またはローカル試用URLを指定してください');
 return u.origin+'/';
}
function trusted(raw,server){try{return new URL(raw).origin===new URL(server).origin}catch{return false}}
function themeOptions(theme){return Object.hasOwn(THEMES,theme)?{...THEMES[theme]}:null}
function permissions(permission,origin,server){return permission==='notifications'&&trusted(origin,server)}
module.exports={normalizeServer,trusted,themeOptions,permissions};

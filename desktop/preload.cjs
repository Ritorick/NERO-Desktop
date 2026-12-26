'use strict';
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('neroDesktop',Object.freeze({
 fivemRunning(){return ipcRenderer.invoke('nero:fivem-running')},
 getVersion(){return ipcRenderer.invoke('nero:get-version')},
 downloadUpdate(){ipcRenderer.send('nero:download-update')},
 applyUpdate(){return ipcRenderer.invoke('nero:apply-update')},
 openGoogleBrowser(ticket){return typeof ticket==='string'&&/^[A-Za-z0-9_-]{43}$/.test(ticket)?ipcRenderer.invoke('nero:google-browser',ticket):Promise.resolve(false)},
 setTheme(theme){if(theme==='light'||theme==='dark')ipcRenderer.send('nero:theme',theme)},
 beginSession(){ipcRenderer.send('nero:session-begin')},
 clearSession(){ipcRenderer.send('nero:session-clear')},
 notify(payload){if(payload&&typeof payload.title==='string'&&typeof payload.body==='string')ipcRenderer.send('nero:notify',{title:payload.title.slice(0,100),body:payload.body.slice(0,250)})},
 setOverlayInteractionMode(mode){if(['interactive','through','auto'].includes(mode))ipcRenderer.send('nero:overlay-interaction-mode',mode)},
 onOverlayInteractionStatus(callback){if(typeof callback!=='function')return ()=>{};const listener=(_event,status)=>{if(typeof status?.unavailable==='boolean')callback({unavailable:status.unavailable})};ipcRenderer.on('nero:overlay-interaction-status',listener);return ()=>ipcRenderer.removeListener('nero:overlay-interaction-status',listener)},
 setOverlayInteraction(through){if(typeof through==='boolean')ipcRenderer.send('nero:overlay-interaction',through)},
 setOverlay(payload){
  if(!payload||typeof payload.enabled!=='boolean')return;
  if(!payload.enabled)return ipcRenderer.send('nero:overlay-set',{enabled:false});
  if(!Array.isArray(payload.sections))return;
  const sections=payload.sections.slice(0,4).flatMap(s=>s&&typeof s.key==='string'&&Array.isArray(s.rows)?[{key:s.key.slice(0,24),rows:s.rows.slice(0,12).flatMap(r=>r&&typeof r.label==='string'&&typeof r.value==='string'?[{label:r.label.slice(0,224),value:r.value.slice(0,100)}]:[])}]:[]);
  ipcRenderer.send('nero:overlay-set',{enabled:true,position:payload.position,opacity:payload.opacity,compact:payload.compact===true,mouseThrough:payload.mouseThrough===true,interactionMode:['interactive','through','auto'].includes(payload.interactionMode)?payload.interactionMode:undefined,bounds:payload.bounds&&Object.fromEntries(['x','y','width','height'].map(k=>[k,payload.bounds[k]])),sections})
 },
 onOverlayBounds(callback){
  if(typeof callback!=='function')return ()=>{};
  const listener=(_event,bounds)=>callback(bounds);
  ipcRenderer.on('nero:overlay-bounds',listener);
  return ()=>ipcRenderer.removeListener('nero:overlay-bounds',listener)
 },
 onOverlayStatus(callback){
  if(typeof callback!=='function')return ()=>{};
  const listener=(_event,status)=>{if(typeof status?.suspended==='boolean')callback({suspended:status.suspended})};
  ipcRenderer.on('nero:overlay-status',listener);
  return ()=>ipcRenderer.removeListener('nero:overlay-status',listener)
 },
 onOverlayClosed(callback){
  if(typeof callback!=='function')return ()=>{};
  const listener=()=>callback();
  ipcRenderer.on('nero:overlay-closed',listener);
  return ()=>ipcRenderer.removeListener('nero:overlay-closed',listener)
 }
}));

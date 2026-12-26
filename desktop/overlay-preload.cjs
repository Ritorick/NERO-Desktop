'use strict';
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('neroOverlay',Object.freeze({
 close(){ipcRenderer.send('nero:overlay-close')},
 reportSize(width,height){if([width,height].every(x=>Number.isFinite(x)&&x>=1&&x<=100000))ipcRenderer.send('nero:overlay-size',{width:Math.ceil(width),height:Math.ceil(height)})},
 onData(callback){if(typeof callback!=='function')return;ipcRenderer.on('nero:overlay-data',(_event,payload)=>callback(payload))}
}));

'use strict';
const {trusted}=require('./window-policy.cjs');
const {mode:mouseMode,createCursorAuto}=require('./overlay-cursor-auto.cjs');
const KEYS=Object.freeze({stock:'在庫',attendance:'出勤状況',notifications:'直近の通知',sales:'売上'});
const POSITIONS=new Set(['top-left','top-right','bottom-left','bottom-right']);
const clean=(v,max)=>typeof v==='string'?v.replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,max):'';
const allowedMain=(event,win,url)=>{
 try{return !!(win&&!win.isDestroyed()&&event.sender===win.webContents&&event.senderFrame===win.webContents.mainFrame&&trusted(event.senderFrame.url,url))}
 catch{return false}
};
const allowedOverlay=(event,overlay,url)=>{
 try{return !!(overlay&&!overlay.isDestroyed()&&event.sender===overlay.webContents&&event.senderFrame===overlay.webContents.mainFrame&&event.senderFrame.url===url)}
 catch{return false}
};
function normalizeNotice(input){
 if(!input||typeof input!=='object'||Array.isArray(input))return null;
 const title=clean(input.title,100).trim(),body=clean(input.body,250).trim();
 if(!title)return null;
 return {title:'NERO · '+title,body}
}
function geometry(v){
 if(!v||!['x','y','width','height'].every(k=>Number.isSafeInteger(v[k])&&Math.abs(v[k])<=100000)||v.width<1||v.height<1)return null;
 return Object.fromEntries(['x','y','width','height'].map(k=>[k,v[k]]))
}
function clampGeometry(area,b,minWidth=140,minHeight=80){
 const w=Math.min(area.width,Math.max(minWidth,b.width)),h=Math.min(area.height,Math.max(minHeight,b.height));
 return {width:w,height:h,x:Math.max(area.x,Math.min(area.x+area.width-w,b.x)),y:Math.max(area.y,Math.min(area.y+area.height-h,b.y))}
}
const minWidth=p=>p?.compact?128:172;
function normalizeOverlay(input){
 if(!input||typeof input!=='object'||typeof input.enabled!=='boolean')return null;
 if(!input.enabled)return {enabled:false};
 if(!Array.isArray(input.sections)||!POSITIONS.has(input.position)||typeof input.opacity!=='number'||!Number.isFinite(input.opacity))return null;
 const sections=[],seen=new Set();
 for(const section of input.sections.slice(0,4)){
  if(!section||!Object.hasOwn(KEYS,section.key)||seen.has(section.key)||!Array.isArray(section.rows))continue;
  seen.add(section.key);
  sections.push({key:section.key,title:KEYS[section.key],rows:section.rows.slice(0,12).flatMap(row=>{
   if(!row||typeof row.label!=='string'||typeof row.value!=='string')return [];
   const label=clean(row.label,224).trim(),value=clean(row.value,100);
   return label?[{label,value}]:[];
  })})
 }
 return {enabled:true,position:input.position,opacity:Math.max(.55,Math.min(1,input.opacity)),compact:input.compact===true,mouseThrough:input.mouseThrough===true,interactionMode:mouseMode(input.interactionMode,input.mouseThrough),bounds:geometry(input.bounds),sections}
}
function overlayBounds(area,position,width=330,height=460){
 const w=Math.min(width,Math.max(1,area.width-16)),h=Math.min(height,Math.max(1,area.height-16)),margin=8;
 return {width:w,height:h,x:position.endsWith('left')?area.x+margin:area.x+area.width-w-margin,y:position.startsWith('top')?area.y+margin:area.y+area.height-h-margin}
}
const overlayWidth=prefs=>prefs?.compact===true?280:330;
// Maintain the selected corner if still anchored there; otherwise preserve the user's
// dragged position as far as the current monitor work area permits.
function resizeOverlayBounds(area,position,old,width,height){
 const prior=overlayBounds(area,position,old.width,old.height),next=overlayBounds(area,position,width,height);
 const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
 if(Math.abs(old.x-prior.x)>2)next.x=clamp(old.x,area.x+8,area.x+area.width-next.width-8);
 if(Math.abs(old.y-prior.y)>2)next.y=clamp(old.y,area.y+8,area.y+area.height-next.height-8);
 return next
}
function createNativeController({BrowserWindow,Notification,screen,app,pathToFileURL,overlayDir,getMain,getServer,getTheme,cursorMonitor}){
 const url=pathToFileURL(require('node:path').join(overlayDir,'overlay.html')).href;
 let overlay=null,current=null,ready=false,manual=false,desired=null,measured=null;const notices=new Set(),sessionState={lastNoticeAt:0};
 let notifyAllowed=true,repairUsed=false,recoverySuspended=false,cursorAuto=null;
 // Electron's floating level anchors to the taskbar; a non-topmost taskbar can
 // demote the overlay. pop-up-menu avoids that anchor; geometry remains in workArea.
 const TOP_LEVEL='pop-up-menu';
 function overlayStatus(suspended){const main=getMain();if(main&&!main.isDestroyed()&&trusted(main.webContents.getURL(),getServer()))main.webContents.send('nero:overlay-status',{suspended})}
 function reassertOverlay(win=overlay){
  if(overlay!==win||!win||win.isDestroyed()||!notifyAllowed||!current?.enabled||!ready||!win.isVisible?.()||recoverySuspended)return;
  try{
   if(win.isAlwaysOnTop?.()!==false)return; // Actual WS_EX_TOPMOST on Windows; no zero-order fight.
   if(repairUsed){recoverySuspended=true;overlayStatus(true);return}
   repairUsed=true;win.setAlwaysOnTop(true,TOP_LEVEL);
   if(win.isAlwaysOnTop?.()===false){recoverySuspended=true;overlayStatus(true)}
  }catch{recoverySuspended=true;overlayStatus(true)}
 }
 function applyMouseMode(win,through){if(through){win.setFocusable(false);win.setIgnoreMouseEvents(true)}else{win.setIgnoreMouseEvents(false);win.setFocusable(true)}}
 function setOverlayInteractionMode(next){
  if(!['interactive','through','auto'].includes(next)||!notifyAllowed||!current?.enabled)return false;
  current.interactionMode=next;current.mouseThrough=next==='through';
  if(overlay&&!overlay.isDestroyed()){if(ready&&overlay.isVisible?.())cursorAuto?.set(next);else applyMouseMode(overlay,next!=='interactive')}
  return true;
 }
 function setOverlayInteraction(through){return typeof through==='boolean'&&setOverlayInteractionMode(through?'through':'interactive')}
 function sendOverlay(){
  if(!overlay||overlay.isDestroyed()||!ready||!current)return;
  // Only bounded values and theme palette reach the local, non-networked renderer.
  overlay.webContents.send('nero:overlay-data',{sections:current.sections,theme:getTheme(),compact:current.compact});reassertOverlay();
 }
 function clearOverlay(notifyClose=false){
  cursorAuto?.stop();cursorAuto=null;const old=overlay;overlay=null;current=null;ready=false;manual=false;desired=null;measured=null;
  if(old&&!old.isDestroyed())old.destroy();
  const win=getMain();
  if(notifyClose&&win&&!win.isDestroyed()&&trusted(win.webContents.getURL(),getServer()))win.webContents.send('nero:overlay-closed');
 }
 function clearSession(){
  clearOverlay();
  for(const n of notices){try{n.close()}catch{}}
  notices.clear();sessionState.lastNoticeAt=0;notifyAllowed=false;
 }
 function beginSession(){notifyAllowed=true}
 function openOverlay(){
  const main=getMain();
  if(!main||main.isDestroyed()||!current?.enabled)return;
  desired=current.bounds;
  const display=screen.getDisplayMatching(desired||main.getBounds());
  const initial=desired?clampGeometry(display.workArea,desired,minWidth(current)):overlayBounds(display.workArea,current.position,overlayWidth(current),180);
  const win=new BrowserWindow({...initial,minWidth:Math.min(display.workArea.width,minWidth(current)),minHeight:80,maximizable:false,fullscreenable:false,title:'NERO オーバーレイ',show:false,frame:false,skipTaskbar:true,resizable:true,alwaysOnTop:true,autoHideMenuBar:true,backgroundColor:'#25232c',
   webPreferences:{preload:require('node:path').join(overlayDir,'overlay-preload.cjs'),partition:'nero-local-overlay',contextIsolation:true,sandbox:true,nodeIntegration:false,webSecurity:true,spellcheck:false}});
  overlay=win;ready=false;repairUsed=false;recoverySuspended=false;win.removeMenu();win.setAlwaysOnTop(true,TOP_LEVEL);win.setOpacity(current.opacity);if(current.interactionMode!=='interactive')applyMouseMode(win,true);overlayStatus(false);
  const auto=createCursorAuto({apply:through=>{if(overlay===win&&!win.isDestroyed()&&notifyAllowed&&current?.enabled)applyMouseMode(win,through)},monitor:cursorMonitor,onUnavailable:unavailable=>{const main=getMain();if(overlay===win&&main&&!main.isDestroyed()&&trusted(main.webContents.getURL(),getServer()))main.webContents.send('nero:overlay-interaction-status',{unavailable})}});
  cursorAuto=auto;
  const syncMouse=()=>{if(overlay===win&&!win.isDestroyed()&&ready&&win.isVisible?.())auto.set(current.interactionMode)};
  win.on('show',syncMouse);win.on('hide',()=>auto.stop());
  win.once('closed',()=>{auto.stop();if(cursorAuto===auto)cursorAuto=null});
  const contents=win.webContents;
  contents.setWindowOpenHandler(()=>({action:'deny'}));
  contents.on('will-navigate',e=>e.preventDefault());contents.on('will-redirect',e=>e.preventDefault());
  contents.session.setPermissionCheckHandler(()=>false);contents.session.setPermissionRequestHandler((_wc,_p,cb)=>cb(false));
  // This is an isolated in-memory session. Permit only the bundled local HTML/CSS/JS.
  const permitted=new Set(['overlay.html','overlay.css','overlay.js'].map(file=>pathToFileURL(require('node:path').join(overlayDir,file)).href));
  contents.session.webRequest.onBeforeRequest((details,callback)=>callback({cancel:!permitted.has(details.url)}));
  contents.on('did-finish-load',()=>{if(overlay!==win||win.isDestroyed())return;ready=true;sendOverlay();win.showInactive();syncMouse();reassertOverlay(win)});
  contents.on('render-process-gone',()=>{if(overlay===win)clearOverlay(false)});
  let raiseTimer=null;
  const scheduleCheck=()=>{if(recoverySuspended)return;clearTimeout(raiseTimer);raiseTimer=setTimeout(()=>{raiseTimer=null;reassertOverlay(win)},200)};
  const onTopChanged=(_event,value)=>{if(value===false)scheduleCheck()};
  // Read-only style observation catches external demotion without requiring a focus event.
  // Only one corrective write per overlay enable lifetime, then suspend; never reorder a topmost window.
  const styleCheck=setInterval(()=>reassertOverlay(win),2000);styleCheck.unref?.();
  main.on?.('blur',scheduleCheck);main.on?.('focus',scheduleCheck);win.on('always-on-top-changed',onTopChanged);
  win.once('closed',()=>{clearTimeout(raiseTimer);clearInterval(styleCheck);main.removeListener?.('blur',scheduleCheck);main.removeListener?.('focus',scheduleCheck);win.removeListener('always-on-top-changed',onTopChanged)});
  win.on('closed',()=>{if(overlay===win){overlay=null;current=null;ready=false;manual=false;desired=null;measured=null;const main=getMain();if(main&&!main.isDestroyed()&&trusted(main.webContents.getURL(),getServer()))main.webContents.send('nero:overlay-closed')}});
  function saveGeometry(){
   if(overlay!==win||win.isDestroyed()||!manual)return;
   manual=false;desired=clampGeometry(screen.getDisplayMatching(win.getBounds()).workArea,win.getBounds(),minWidth(current));
   win.setBounds(desired);
   const main=getMain();
   if(main&&!main.isDestroyed()&&trusted(main.webContents.getURL(),getServer()))main.webContents.send('nero:overlay-bounds',desired);
   // Ask the renderer to measure current width after the native drag completes.
   sendOverlay();
  }
  win.on('will-resize',(_event,next)=>{manual=true;
   const area=screen.getDisplayMatching(next).workArea,old=win.getBounds();
   win.setMinimumSize?.(Math.min(area.width,minWidth(current)),Math.min(area.height,next.width===old.width?Math.max(80,measured||80):80))
  });
  win.on('will-move',()=>{manual=true});
  win.on('resized',saveGeometry);win.on('moved',saveGeometry);
  const displayChanged=()=>{if(overlay===win&&!win.isDestroyed()){
   const old=win.getBounds(),area=screen.getDisplayMatching(old).workArea;
   win.setMinimumSize?.(Math.min(area.width,minWidth(current)),80);
   win.setBounds(clampGeometry(area,old,minWidth(current)));
   sendOverlay()
  }};
  screen.on?.('display-metrics-changed',displayChanged);screen.on?.('display-removed',displayChanged);
  win.on('closed',()=>{screen.removeListener?.('display-metrics-changed',displayChanged);screen.removeListener?.('display-removed',displayChanged)});
  win.loadURL(url).catch(()=>{if(overlay===win)clearOverlay(false)});
 }
 function setOverlay(input){
  const next=normalizeOverlay(input);if(!next||!notifyAllowed)return false;
  if(!next.enabled){clearOverlay();return true}
  const prev=current;current=next;
  if(!overlay||overlay.isDestroyed())openOverlay();
  else{
   const old=overlay.getBounds();
   if(prev?.position!==next.position){const display=screen.getDisplayMatching(getMain().getBounds());desired=null;overlay.setBounds(overlayBounds(display.workArea,next.position,old.width,old.height))}
   else if(prev?.compact!==next.compact){const display=screen.getDisplayMatching(old);overlay.setMinimumSize?.(Math.min(display.workArea.width,minWidth(next)),80);overlay.setBounds(clampGeometry(display.workArea,old,minWidth(next)))}
   if(prev?.opacity!==next.opacity)overlay.setOpacity(next.opacity);
   if(prev?.interactionMode!==next.interactionMode)setOverlayInteractionMode(next.interactionMode);
   sendOverlay();
  }
  return true;
 }
 function resizeOverlay(report){
  if(!current?.enabled||!overlay||overlay.isDestroyed()||!ready)return false;
  const old=overlay.getBounds(),area=screen.getDisplayMatching(old).workArea;
  const height=report?.height,width=report?.width;
  if(![height,width].every(v=>Number.isFinite(v)&&v>=1&&v<=100000))return false;
  if(Math.abs(width-old.width)>16)return false; // stale layout after width change
  measured=Math.ceil(height);
  if(manual)return true;
  const minH=Math.min(area.height,Math.max(80,measured));
  // Grow the automatic width only when the measured natural height cannot fit.
  // A deliberate saved/manual geometry is never widened automatically.
  const maxAutoWidth=Math.max(1,area.width-16);
  if(!desired&&measured>area.height&&old.width<maxAutoWidth){
   const w=Math.min(maxAutoWidth,Math.max(old.width+120,Math.ceil(old.width*1.35)));
   overlay.setMinimumSize?.(Math.min(area.width,minWidth(current)),80);
   const expanded=clampGeometry(area,resizeOverlayBounds(area,current.position,old,w,minH),minWidth(current),minH);
   if(expanded.width>old.width){overlay.setBounds(expanded);return true}
  }
  overlay.setMinimumSize?.(Math.min(area.width,minWidth(current)),minH);
  const targetHeight=Math.max(minH,desired?.height||0);
  // Preserve the user's saved corner/move even if a larger temporary height was clamped.
  const target=desired?{...old,x:desired.x,y:desired.y,height:targetHeight}:resizeOverlayBounds(area,current.position,old,old.width,targetHeight);
  const bounds=clampGeometry(area,target,minWidth(current),minH);
  if(['x','y','width','height'].some(k=>bounds[k]!==old[k]))overlay.setBounds(bounds);
  return true
 }
 function notify(input){
  if(!notifyAllowed||!Notification.isSupported())return false;
  const next=normalizeNotice(input);if(!next)return false;
  const now=Date.now();if(sessionState.lastNoticeAt&&now-sessionState.lastNoticeAt<500)return false;
  sessionState.lastNoticeAt=now;
  while(notices.size>=8){const oldest=notices.values().next().value;notices.delete(oldest);try{oldest.close()}catch{}}
  const notification=new Notification(next);notices.add(notification);
  const done=()=>notices.delete(notification);notification.on('close',done);notification.on('failed',done);
  notification.on('click',()=>{done();const main=getMain();if(main&&!main.isDestroyed()){if(main.isMinimized())main.restore();main.focus()}});
  notification.show();return true
 }
 return {setOverlay,setOverlayInteraction,setOverlayInteractionMode,resizeOverlay,notify,clearSession,beginSession,applyTheme:sendOverlay,closeByUser:()=>clearOverlay(true),isOverlaySender:event=>allowedOverlay(event,overlay,url),getOverlay:()=>overlay};
}
module.exports={geometry,clampGeometry,minWidth,normalizeNotice,normalizeOverlay,overlayBounds,resizeOverlayBounds,allowedMain,allowedOverlay,createNativeController};

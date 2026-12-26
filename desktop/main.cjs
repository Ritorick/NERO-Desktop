'use strict';
const {app,BrowserWindow,ipcMain,dialog,nativeTheme,Notification,screen,shell}=require('electron');
const path=require('node:path'),fs=require('./physical-fs.cjs');
const {normalizeServer,trusted,themeOptions,permissions}=require('./window-policy.cjs');
const {pathToFileURL}=require('node:url');
const {createNativeController}=require('./native-policy.cjs');
const {readVersion,downloadURL,downloadKind,installerRepairNeeded}=require('./update-policy.cjs');
const selfUpdate=require('./self-update.cjs');
const health=require('./update-health.cjs');
const {generalEditionMayConnect,legacyProfileMayConnect}=require('./wired-general-guard.cjs');
let win=null,serverUrl,nativeController,currentTheme='light';
let lastUpdateRequest=0,updateInProgress=false,updateHandedOff=false;
function configUrl(){
 // Portable app configuration belongs beside the executable, not in the data/server directory.
 const root=app.isPackaged?path.dirname(process.execPath):__dirname;
 const file=path.join(root,'desktop-settings.json');
 const arg=process.argv.find(a=>a.startsWith('--server='));
 if(arg)return normalizeServer(arg.slice(9));
 let raw;
 if(fs.existsSync(file))raw=JSON.parse(fs.readFileSync(file,'utf8')).serverUrl;
 return normalizeServer(raw);
}
function applyTheme(theme){
 const next=themeOptions(theme);if(!next||!win||win.isDestroyed())return;
 currentTheme=theme;
 win.setTitleBarOverlay(next);
 win.setBackgroundColor(next.color);
 nativeController?.applyTheme();
}
async function makeWindow(startHealth){
 currentTheme=nativeTheme.shouldUseDarkColors?'dark':'light';
 const initial=themeOptions(currentTheme);
 win=new BrowserWindow({
   title:'NERO | 店舗管理',width:1240,height:850,minWidth:520,minHeight:460,
   show:false,autoHideMenuBar:true,backgroundColor:initial.color,
   icon:path.join(__dirname,'icon.ico'),
   titleBarStyle:'hidden',titleBarOverlay:initial,
   webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true}
 });
 win.removeMenu();
 const contents=win.webContents;
 const blockExternal=(event,url)=>{if(!trusted(url,serverUrl))event.preventDefault()};
 contents.on('will-navigate',blockExternal);
 contents.on('will-redirect',blockExternal);
 contents.setWindowOpenHandler(()=>({action:'deny'}));
 contents.on('did-start-navigation',(details,_url,isSameDocument,isMainFrame)=>{if((details.isMainFrame??isMainFrame)&&!(details.isSameDocument??isSameDocument))nativeController?.clearSession()});
 contents.on('render-process-gone',()=>nativeController?.clearSession());
 contents.session.setPermissionCheckHandler((wc,permission,origin)=>wc===contents&&permissions(permission,origin,serverUrl));
 contents.session.setPermissionRequestHandler((wc,permission,callback,details)=>{
   const origin=details?.requestingUrl||wc?.getURL();callback(wc===contents&&permissions(permission,origin,serverUrl))
 });
 // Downloads are not navigations. Restrict the update to the configured server,
 // preserve existing report exports, and always leave the Save dialog to the user.
 const onDownload=(event,item,wc)=>{
   let kind=null;try{if(wc===contents&&trusted(contents.getURL(),serverUrl))kind=downloadKind(item.getURLChain(),serverUrl,item.getMimeType())}catch{}
   if(!kind){event.preventDefault();return}
   if(kind==='update')item.setSaveDialogOptions({title:'NERO クライアントを保存',defaultPath:path.join(app.getPath('downloads'),'NERO-Client.zip'),filters:[{name:'ZIP ファイル',extensions:['zip']}]});
 };
 const downloadSession=contents.session;
 downloadSession.on('will-download',onDownload);
 win.once('closed',()=>downloadSession.removeListener('will-download',onDownload));
 contents.on('did-fail-load',(_e,code,_desc,url,isMainFrame)=>{
   if(isMainFrame&&code!==-3){
     dialog.showErrorBox('NERO サーバーに接続できません','サーバーの起動と接続先設定を確認してください。\n'+serverUrl);
     if(win&&!win.isDestroyed())win.close();
   }
 });
 if(!startHealth)win.once('ready-to-show',()=>{if(win&&!win.isDestroyed())win.show()});
 win.on('close',event=>{if(updateInProgress&&!updateHandedOff){event.preventDefault();return}nativeController?.clearSession()});
 win.on('closed',()=>{win=null});
 if(startHealth){
   // Check the actual packaged sandboxed renderer and preload without contacting
   // the server; keep it hidden until the update helper acknowledges.
   await win.loadURL('about:blank');
   if(win.isDestroyed()||!(await contents.executeJavaScript("document.readyState!=='loading' && typeof window.neroDesktop?.getVersion==='function'")))throw Error('Local renderer startup verification failed');
   await health.signalReady(startHealth);
   if(win&&!win.isDestroyed())win.loadURL(serverUrl).then(()=>{if(win&&!win.isDestroyed())win.show()}).catch(()=>{});
 }else win.loadURL(serverUrl).catch(()=>{});
}
let profileReady=true;
// Only read legacy machine protection markers; never modify Windows networking.
if(app.isPackaged&&process.platform==='win32'&&!generalEditionMayConnect()){profileReady=false;dialog.showErrorBox('NERO','旧保護版が残っています。管理者に旧保護版の解除を依頼してください。');app.exit(1)}
if(profileReady)try{require('./profile-policy.cjs').configureManagedProfile(app);if(app.isPackaged&&process.platform==='win32'&&!legacyProfileMayConnect(app.getPath('userData')))throw Error('legacy protection marker')}catch{profileReady=false;dialog.showErrorBox('NERO','利用データまたは旧保護版の状態を確認できません。管理者に確認してください。');app.exit(1)}
// The retired app-local user-wired-policy.json is intentionally ignored.
if(!profileReady||!app.requestSingleInstanceLock()){app.quit()}else{
 app.on('second-instance',()=>{if(win){if(win.isMinimized())win.restore();win.focus()}});
 app.whenReady().then(async()=>{
   try{serverUrl=configUrl()}catch(e){dialog.showErrorBox('NERO 接続先の設定エラー',e.message);app.quit();return}
   // Stable native notification identity for unpackaged/portable Windows launch.
   if(process.platform==='win32')app.setAppUserModelId('NERO.StoreOperations');
   nativeController=createNativeController({BrowserWindow,Notification,screen,app,pathToFileURL,overlayDir:__dirname,getMain:()=>win,getServer:()=>serverUrl,getTheme:()=>currentTheme});
   nativeController.clearSession();
   const mainSender=event=>{try{return !!(win&&!win.isDestroyed()&&event.sender===win.webContents&&event.senderFrame===win.webContents.mainFrame&&trusted(event.senderFrame.url,serverUrl))}catch{return false}};
   // Renderer controls only named UI functions, never arbitrary commands or file paths.
   const safe=(channel,handler)=>ipcMain.on(channel,(event,payload)=>{if(!mainSender(event))return;try{handler(payload)}catch(e){console.error('NERO native UI error:',channel,e?.name||'Error')}});
   ipcMain.handle('nero:get-version',event=>mainSender(event)?readVersion(app.getVersion(),__dirname,{installDirectory:app.isPackaged?path.dirname(process.execPath):null}):null);
   safe('nero:download-update',()=>{const now=Date.now();if(now-lastUpdateRequest<2000)return;lastUpdateRequest=now;win.webContents.downloadURL(downloadURL(serverUrl,true))});
   ipcMain.handle('nero:apply-update',async event=>{
     if(!mainSender(event)||!app.isPackaged||process.platform!=='win32')return {ok:false,message:'この環境では自動更新できません'};
     if(updateInProgress)return {ok:false,message:'更新処理中です'};
     if(installerRepairNeeded(path.dirname(process.execPath)))return {ok:false,message:'最初にブラウザからWindows版セットアップを取得し、NEROを終了して修復してください。'};
     updateInProgress=true;let prepared=null;
     try{
       const root=path.dirname(process.execPath),current=app.getVersion(),m=await selfUpdate.getRelease(serverUrl,current);
       selfUpdate.inspectInstall(root,current);
       const prompt=await dialog.showMessageBox(win,{type:'question',title:'NERO クライアント更新',message:'v'+current+' → v'+m.version+' に更新しますか？',detail:'接続先: '+serverUrl+'\n新しいWindows版をダウンロードして再起動します。保存していない入力内容は失われます。接続先設定は維持します。\n配布元のサーバーを信頼できる場合のみ実行してください。',buttons:['更新して再起動','キャンセル'],defaultId:0,cancelId:1,noLink:true});
       if(prompt.response!==0)return {ok:false,cancelled:true};
       const setProgress=value=>{if(win&&!win.isDestroyed())win.setProgressBar(value<0?2:value)};
       prepared=await selfUpdate.prepare({root,current,server:serverUrl,m,progress:setProgress});
       const arg=process.argv.find(a=>a.startsWith('--server='))?'--server='+serverUrl:'';
       await selfUpdate.launch({...prepared,serverArgument:arg});
       updateHandedOff=true;nativeController.clearSession();app.quit();return {ok:true};
     }catch(e){
       if(prepared&&!updateHandedOff){try{fs.rmSync(prepared.work,{recursive:true,force:true})}catch{}}
       return {ok:false,message:'更新できませんでした。現在のアプリは変更していません。\n'+String(e.message||e)};
     }finally{updateInProgress=false;if(win&&!win.isDestroyed())win.setProgressBar(-1)}
   });
   ipcMain.handle('nero:google-browser',async(event,ticket)=>{
     if(!mainSender(event)||typeof ticket!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(ticket))return false;
     const url=new URL(serverUrl);url.searchParams.set('nativeGoogle',ticket);
     await shell.openExternal(url.href);return true
   });
   let presenceAuthUntil=0,presenceAuthOk=false;
   ipcMain.handle('nero:fivem-running',async event=>{
     if(!mainSender(event)||process.platform!=='win32'||!app.isPackaged)return false;
     if(Date.now()>=presenceAuthUntil){try{const r=await win.webContents.session.fetch(new URL('/api/v1/session',serverUrl).href,{credentials:'include',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(5000)});presenceAuthOk=r.ok&&!!(await r.json())?.user?.employeeId;presenceAuthUntil=Date.now()+120000}catch{return false}}
     if(!presenceAuthOk||!mainSender(event))return false;
     return require('./fivem-presence.cjs').detectFiveM()
   });
   safe('nero:theme',applyTheme);
   safe('nero:session-begin',()=>{presenceAuthUntil=0;presenceAuthOk=false;nativeController.beginSession()});
   safe('nero:session-clear',()=>{presenceAuthUntil=0;presenceAuthOk=false;nativeController.clearSession()});
   safe('nero:notify',payload=>nativeController.notify(payload));
   safe('nero:overlay-set',payload=>nativeController.setOverlay(payload));
   safe('nero:overlay-interaction',through=>nativeController.setOverlayInteraction(through));
   safe('nero:overlay-interaction-mode',mode=>nativeController.setOverlayInteractionMode(mode));
   ipcMain.on('nero:overlay-close',event=>{if(nativeController.isOverlaySender(event))nativeController.closeByUser()});
   ipcMain.on('nero:overlay-size',(event,height)=>{if(nativeController.isOverlaySender(event))nativeController.resizeOverlay(height)});
   const startHealth=health.readStartRequest({root:path.dirname(process.execPath),version:app.getVersion(),packaged:app.isPackaged&&process.platform==='win32'});
   await makeWindow(startHealth);
   // Cleanup is best-effort, restricted to the exact installer-owned standard app.
   // No unknown/history-only generations are touched, and no network is required.
   if(app.isPackaged&&process.platform==='win32'){const cleanup=setTimeout(()=>health.pruneHealthyRollbacks(path.dirname(process.execPath),app.getVersion()).catch(()=>{}),3000);cleanup.unref?.()}
 }).catch(e=>{dialog.showErrorBox('NERO 起動エラー',e.message);app.quit()})
}
app.on('window-all-closed',()=>app.quit());

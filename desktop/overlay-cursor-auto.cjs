'use strict';
const path=require('node:path'),{spawn}=require('node:child_process');
const MODE=new Set(['interactive','through','auto']),STATES=new Set(['outside','shown','hidden','unknown']);
function mode(v,fallback=false){return MODE.has(v)?v:(fallback===true?'through':'interactive')}
const SCRIPT=String.raw`
$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @"
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Threading;
public static class NeroCursorState {
 [StructLayout(LayoutKind.Sequential)] struct POINT { public int X,Y; }
 [StructLayout(LayoutKind.Sequential)] struct CURSORINFO { public int cbSize; public int flags; public IntPtr hCursor; public POINT ptScreenPos; }
 [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
 [DllImport("user32.dll",SetLastError=true)] [return:MarshalAs(UnmanagedType.Bool)] static extern bool GetCursorInfo(ref CURSORINFO pci);
 static readonly Regex Game = new Regex(@"^(?:FiveM|FiveM_b\d+_(?:GTAProcess|GameProcess)|FiveM_GTAProcess)$",RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);
 public static string Read() {
  try {
   IntPtr win=GetForegroundWindow();uint pid;
   if(win==IntPtr.Zero||GetWindowThreadProcessId(win,out pid)==0||pid==0)return "unknown";
   using(Process p=Process.GetProcessById((int)pid)){if(!Game.IsMatch(p.ProcessName))return GetForegroundWindow()==win?"outside":"unknown";}
   CURSORINFO info=new CURSORINFO();info.cbSize=Marshal.SizeOf(typeof(CURSORINFO));
   if(!GetCursorInfo(ref info)||GetForegroundWindow()!=win)return "unknown";
   return (info.flags&1)!=0&&(info.flags&2)==0?"shown":"hidden";
  }catch{return "unknown";}
 }
 public static void Run(int parentPid){using(Process parent=Process.GetProcessById(parentPid)){while(!parent.HasExited){Console.Out.WriteLine(Read());Console.Out.Flush();Thread.Sleep(180);}}}
}
"@
[NeroCursorState]::Run(PARENT_PID)
`;
// One child per visible auto-mode lifetime. Only four enumerated states cross IPC.
// No process name/ID, cursor coordinates, input events, game memory or network data.
function startCursorMonitor(onState,onFailure,{platform=process.platform,root=process.env.SystemRoot,launch=spawn,clock=Date.now,setTimer=setInterval,clearTimer=clearInterval}={}){
 let child=null,timer=null,stopped=false,buffer='',last=clock(),good=false;
 function stop(){if(stopped)return;stopped=true;if(timer!==null)clearTimer(timer);if(child&&!child.killed)try{child.kill()}catch{}}
 function fail(){if(stopped)return;stop();onFailure()}
 if(platform!=='win32'||typeof root!=='string'||!path.win32.isAbsolute(root)){queueMicrotask(fail);return stop}
 try{child=launch(path.win32.join(root,'System32','WindowsPowerShell','v1.0','powershell.exe'),['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(SCRIPT.replace('PARENT_PID',String(process.pid)),'utf16le').toString('base64')],{windowsHide:true,stdio:['ignore','pipe','ignore']});
  if(!child?.stdout)throw Error('missing pipe');
  child.on('error',fail);child.on('exit',fail);
  child.stdout.on('data',chunk=>{if(stopped)return;buffer+=String(chunk);if(buffer.length>2048)return fail();let i;while((i=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,i).replace(/\r$/,'');buffer=buffer.slice(i+1);if(!STATES.has(line))return fail();last=clock();good=true;onState(line)}});
  timer=setTimer(()=>{if(clock()-last>(good?1500:12000))fail()},400);timer.unref?.();
 }catch{queueMicrotask(fail)}
 return stop;
}
function createCursorAuto({apply,onUnavailable=()=>{},monitor=startCursorMonitor}){
 let active=false,stop=null,through=null,stable=0,unavailable=false,epoch=0,selected=null,reported=false,unknownCount=0;
 function report(v){if(reported===v)return;reported=v;onUnavailable(v)}
 function put(v){if(through===v)return;through=v;apply(v)}
 function end(){epoch++;active=false;const end=stop;stop=null;end?.();stable=0;unavailable=false;through=null;unknownCount=0}
 function begin(){if(active)return;active=true;const tag=++epoch;put(true);
  const failure=()=>{if(!active||tag!==epoch||unavailable)return;unavailable=true;stable=0;put(true);report(true)};
  stop=monitor(state=>{if(!active||tag!==epoch||unavailable)return;if(state==='shown'||state==='outside'){unknownCount=0;report(false);if(++stable>=2)put(false)}else{stable=0;put(true);if(state==='unknown'){if(++unknownCount>=7)report(true)}else{unknownCount=0;report(false)}}},failure);
 }
 return {set(next){if(next===selected)return;end();selected=next;report(false);if(next==='auto'){begin();return}put(next==='through')},stop(){end();selected=null;report(false)}};
}
module.exports={mode,SCRIPT,startCursorMonitor,createCursorAuto};

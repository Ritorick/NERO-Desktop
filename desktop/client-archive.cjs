'use strict';
const fs=require('./physical-fs.cjs'),zlib=require('node:zlib'),{Transform}=require('node:stream'),{pipeline}=require('node:stream/promises');
const LIMIT=768*1024*1024,MAX_FILES=5000;
const fail=m=>{throw Error(m)};
const rootFiles=new Set(['LICENSE','LICENSES.chromium.html','NERO.cmd','NERO.exe','chrome_100_percent.pak','chrome_200_percent.pak','client-manifest.json','desktop-settings.json','d3dcompiler_47.dll','dxcompiler.dll','dxil.dll','electron_wer.dll','ffmpeg.dll','icudtl.dat','resources.pak','snapshot_blob.bin','v8_context_snapshot.bin','version','vk_swiftshader.dll','vk_swiftshader_icd.json','vulkan-1.dll','libEGL.dll','libGLESv2.dll']);
function safeName(n,dir=false){
 if(typeof n!=='string'||n.length>220||!n||n.startsWith('/')||n.includes('\\')||!(/^[A-Za-z0-9_.\-/]+$/.test(n)))fail('Unsafe ZIP path: '+n);
 const p=n.split('/');if(dir&&p.at(-1)==='')p.pop();
 if(p[0]!=='NERO-Windows'||p.some(x=>!x||x==='.'||x==='..'||/[. ]$/.test(x)||/^(CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])(?:\.|$)/i.test(x)))fail('Unsafe ZIP path: '+n);
 if(p.length===1&&dir)return p.join('/');
 if(p.length===2&&dir&&['locales','resources'].includes(p[1]))return p.join('/');
 if(!dir&&((p.length===2&&rootFiles.has(p[1]))||(p.length===3&&p[1]==='locales'&&/^[A-Za-z0-9_-]+\.pak$/.test(p[2]))||(p.length===3&&p[1]==='resources'&&p[2]==='app.asar')))return p.join('/');
 fail('Unexpected client ZIP entry: '+n)
}
function assertRegular(f){const x=fs.lstatSync(f);if(x.isSymbolicLink()||!x.isFile())fail('Not a regular file: '+f);return x}
function readAt(fd,len,offset){const b=Buffer.alloc(len);if(fs.readSync(fd,b,0,len,offset)!==len)fail('Truncated ZIP');return b}
function openZip(file){
 const stat=assertRegular(file);if(stat.size<22||stat.size>LIMIT)fail('ZIP size limit exceeded');
 const fd=fs.openSync(file,'r');
 try{
  const tailSize=Math.min(stat.size,65557),tail=readAt(fd,tailSize,stat.size-tailSize);
  let end=-1;for(let i=tail.length-22;i>=0;i--)if(tail.readUInt32LE(i)===0x06054b50&&i+22+tail.readUInt16LE(i+20)===tail.length){end=i;break}
  if(end<0||tail.readUInt16LE(end+4)||tail.readUInt16LE(end+6))fail('Invalid/multipart ZIP');
  const entries=tail.readUInt16LE(end+10),size=tail.readUInt32LE(end+12),offset=tail.readUInt32LE(end+16);
  if(entries!==tail.readUInt16LE(end+8)||!entries||entries>MAX_FILES||size>16*1024*1024||offset+size!==stat.size-tailSize+end)fail('ZIP directory malformed or ZIP64 unsupported');
  const c=readAt(fd,size,offset),files=new Map(),names=new Map(),ranges=[];let pos=0,total=0;
  for(let i=0;i<entries;i++){
   if(pos+46>c.length||c.readUInt32LE(pos)!==0x02014b50)fail('Invalid ZIP central header');
   const flags=c.readUInt16LE(pos+8),method=c.readUInt16LE(pos+10),compressed=c.readUInt32LE(pos+20),length=c.readUInt32LE(pos+24),n=c.readUInt16LE(pos+28),extra=c.readUInt16LE(pos+30),comment=c.readUInt16LE(pos+32),disk=c.readUInt16LE(pos+34),attrs=c.readUInt32LE(pos+38),local=c.readUInt32LE(pos+42);
   if(pos+46+n+extra+comment>c.length||flags&~0x80e||disk||![0,8].includes(method))fail('Unsupported ZIP options');
   const raw=c.subarray(pos+46,pos+46+n),name=raw.toString('utf8'),dir=name.endsWith('/'),safe=safeName(name,dir),key=safe.toLowerCase(),mode=(attrs>>>16)&0xf000;
   if(!Buffer.from(name,'utf8').equals(raw)||names.has(key)||mode&&mode!==(dir?0x4000:0x8000)||attrs&0x400)fail('Duplicate or non-regular ZIP entry: '+name);
   names.set(key,dir);total+=length;if(total>LIMIT||length>LIMIT||local+30>offset||compressed>LIMIT||dir&&length!==0)fail('ZIP extraction limit exceeded');
   const lh=readAt(fd,30,local);if(lh.readUInt32LE(0)!==0x04034b50||lh.readUInt16LE(6)!==flags||lh.readUInt16LE(8)!==method||lh.readUInt16LE(26)!==n)fail('ZIP local header mismatch');
   if(!readAt(fd,n,local+30).equals(raw))fail('ZIP local path mismatch');
   const begin=local+30+n+lh.readUInt16LE(28),finish=begin+compressed;
   if(finish>offset||ranges.some(([a,b])=>local<b&&finish>a))fail('Overlapping ZIP entries');
   ranges.push([local,finish]);if(!dir)files.set(safe,{length,compressed,begin,method});
   pos+=46+n+extra+comment
  }
  if(pos!==c.length)fail('Unexpected ZIP directory data');
  for(const n of names.keys())for(let i=n.lastIndexOf('/');i>=0;i=n.lastIndexOf('/',i-1)){if(names.get(n.slice(0,i))===false)fail('ZIP file/folder conflict');if(i===0)break}
  return {files,read(name){const e=files.get(name);if(!e)fail('ZIP entry missing: '+name);const raw=readAt(fd,e.compressed,e.begin);const out=e.method===0?raw:zlib.inflateRawSync(raw,{maxOutputLength:Math.max(e.length,1)});if(out.length!==e.length)fail('ZIP length mismatch: '+name);return out},async extract(name,target){const e=files.get(name);if(!e)fail("ZIP entry missing");let count=0;const limiter=new Transform({transform(chunk,_,cb){count+=chunk.length;if(count>e.length)return cb(Error("ZIP length overflow"));cb(null,chunk)}});if(!e.compressed){if(e.length)fail("ZIP length mismatch");fs.writeFileSync(target,Buffer.alloc(0),{flag:"wx"});return}const source=fs.createReadStream(file,{start:e.begin,end:e.begin+e.compressed-1});const dest=fs.createWriteStream(target,{flags:"wx"});if(e.method===8)await pipeline(source,zlib.createInflateRaw(),limiter,dest);else await pipeline(source,limiter,dest);if(count!==e.length)fail("ZIP length mismatch: "+name)},close:()=>fs.closeSync(fd)}
 }catch(e){fs.closeSync(fd);throw e}
}
module.exports={openZip,safeName,rootFiles};

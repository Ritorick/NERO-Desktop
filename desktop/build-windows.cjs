'use strict';
const fs=require('node:fs'),path=require('node:path');
const {manifest}=require('./update-policy.cjs');
const root=__dirname;
(async()=>{
 const release=manifest(require('./package.json').version,{readyProtocol:true});
 const releaseText=JSON.stringify(release,null,2)+'\n';
 fs.writeFileSync(path.join(root,'client-manifest.json'),releaseText,'utf8');
 const {packager}=await import('@electron/packager');
 const paths=await packager({dir:root,name:'NERO',platform:'win32',arch:'x64',out:path.join(root,'dist'),overwrite:true,prune:true,asar:true,icon:path.join(root,'icon.ico'),ignore:[/^\/dist($|\/)/,/^\/installer($|\/)/]});
 for(const folder of paths){
   fs.copyFileSync(path.join(root,'desktop-settings.json'),path.join(folder,'desktop-settings.json'));
   fs.writeFileSync(path.join(folder,'client-manifest.json'),releaseText,'utf8');
   fs.writeFileSync(path.join(folder,'NERO.cmd'),'@echo off\r\nstart "" "%~dp0NERO.exe"\r\n');
   console.log('Windows client: '+folder);
 }
})().catch(e=>{console.error(e);process.exitCode=1});

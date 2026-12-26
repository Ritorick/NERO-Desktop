'use strict';
// Electron's patched fs treats a .asar as a virtual directory. The updater
// must inspect, stage, hash and remove physical files only. Keep the normal
// ASAR-aware fs for explicitly reading application resources bundled in ASAR.
module.exports=process.versions.electron?require('original-fs'):require('node:fs');
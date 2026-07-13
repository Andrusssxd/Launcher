// Patch electron-builder to work without admin rights on Windows.
// The winCodeSign 7z archive contains macOS symlinks that 7za can't
// extract without admin privileges. This script:
//   1. Wraps 7za.exe with a .cmd that suppresses symlink errors
//   2. Patches 7zip-bin to return the .cmd wrapper
//   3. Patches builder-util to handle .cmd files via shell mode
//
// Run once before `npm run dist`. Re-run after `npm install`.

const fs = require('fs')
const path = require('path')

const sevenZipDir = path.join(__dirname, '..', 'node_modules', '7zip-bin', 'win', 'x64')
const realExe = path.join(sevenZipDir, '7za-real.exe')
const origExe = path.join(sevenZipDir, '7za.exe')
const wrapperCmd = path.join(sevenZipDir, '7za.cmd')

// 1. Rename 7za.exe -> 7za-real.exe (once)
if (!fs.existsSync(realExe) && fs.existsSync(origExe)) {
  fs.renameSync(origExe, realExe)
  console.log('Renamed 7za.exe -> 7za-real.exe')
}

// 2. Create wrapper .cmd
const wrapperContent = `@echo off\r\n"%~dp0\\7za-real.exe" %* 2>nul\r\nexit /b 0\r\n`
if (!fs.existsSync(wrapperCmd) || fs.readFileSync(wrapperCmd, 'utf8') !== wrapperContent) {
  fs.writeFileSync(wrapperCmd, wrapperContent)
  console.log('Created 7za.cmd wrapper')
}

// 3. Patch 7zip-bin/index.js
const sevenZipIndex = path.join(__dirname, '..', 'node_modules', '7zip-bin', 'index.js')
const sevenZipPatched = `"use strict"

const path = require("path")

function getPath() {
  if (process.env.USE_SYSTEM_7ZA === "true") {
    return "7za"
  }
  if (process.platform === "darwin") {
    return path.join(__dirname, "mac", process.arch, "7za")
  }
  else if (process.platform === "win32") {
    return path.join(__dirname, "win", process.arch, "7za.cmd")
  }
  else {
    return path.join(__dirname, "linux", process.arch, "7za")
  }
}

exports.path7za = getPath()
exports.path7x = path.join(__dirname, "7x.sh")
`
if (fs.existsSync(sevenZipIndex)) {
  const current = fs.readFileSync(sevenZipIndex, 'utf8')
  if (!current.includes('7za.cmd')) {
    fs.writeFileSync(sevenZipIndex, sevenZipPatched)
    console.log('Patched 7zip-bin/index.js')
  }
}

// 4. Patch builder-util/out/util.js to support .cmd files via shell mode
const utilPath = path.join(__dirname, '..', 'node_modules', 'builder-util', 'out', 'util.js')
if (fs.existsSync(utilPath)) {
  let content = fs.readFileSync(utilPath, 'utf8')
  if (!content.includes("useShell") && content.includes("child_process_1.execFile)(file, args, {")) {
    content = content.replace(
      "child_process_1.execFile)(file, args, {\n            ...options,\n            maxBuffer: 1000 * 1024 * 1024,\n            env: getProcessEnv(options == null ? null : options.env),\n        }, (error, stdout, stderr) => {",
      "child_process_1.execFile)(file, args, {\n            ...options,\n            maxBuffer: 1000 * 1024 * 1024,\n            env: getProcessEnv(options == null ? null : options.env),\n            shell: file.endsWith('.cmd') || file.endsWith('.bat') || undefined,\n        }, (error, stdout, stderr) => {"
    )
    fs.writeFileSync(utilPath, content)
    console.log('Patched builder-util/out/util.js')
  }
}

console.log('Patch complete. Ready for npm run dist.')

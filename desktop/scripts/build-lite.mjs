// Build the lightweight Windows shell (WebView2 + .NET Framework 4.8).
//
// Output: release-lite/EasyChat2/EasyChat2.exe + dist + WebView2 DLLs (~9MB folder,
// ~5MB zip) instead of the ~283MB Electron unpacked app / ~82MB installer.
//
// Requires: Windows with .NET Framework 4.8 and a C# compiler (Roslyn from Visual
// Studio Build Tools or the built-in Framework csc). The WebView2 SDK assemblies are
// vendored under desktop/lite/lib so the build itself needs no NuGet restore.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP = path.resolve(HERE, '..');
const ROOT = path.resolve(DESKTOP, '..');
const LITE = path.join(DESKTOP, 'lite');
const OUT = path.join(DESKTOP, 'release-lite');
const APP = path.join(OUT, 'EasyChat2');

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: DESKTOP,
    stdio: 'inherit',
    ...options,
  });
  if (result.status !== 0) {
    throw new Error(`${command} failed with exit code ${result.status}`);
  }
}

function exists(p) {
  try { fs.accessSync(p); return true; } catch { return false; }
}

function findCsc() {
  const candidates = [];
  if (process.env.CSC_PATH) candidates.push(process.env.CSC_PATH);
  candidates.push(
    'C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\MSBuild\\Current\\Bin\\Roslyn\\csc.exe',
    'C:\\Program Files\\Microsoft Visual Studio\\2022\\BuildTools\\MSBuild\\Current\\Bin\\Roslyn\\csc.exe',
    'C:\\Program Files\\Microsoft Visual Studio\\2022\\Professional\\MSBuild\\Current\\Bin\\Roslyn\\csc.exe',
    'C:\\Program Files\\Microsoft Visual Studio\\2022\\Enterprise\\MSBuild\\Current\\Bin\\Roslyn\\csc.exe',
    'C:\\Program Files\\Microsoft Visual Studio\\2022\\Community\\MSBuild\\Current\\Bin\\Roslyn\\csc.exe',
    'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe',
  );
  for (const candidate of candidates) {
    if (exists(candidate)) return candidate;
  }
  throw new Error('No C# compiler found (set CSC_PATH to csc.exe)');
}

function copyDir(source, target, filter = null) {
  fs.mkdirSync(target, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name);
    const to = path.join(target, entry.name);
    if (filter && !filter(entry.name)) continue;
    if (entry.isDirectory()) copyDir(from, to, filter);
    else fs.copyFileSync(from, to);
  }
}

function dirSize(dir) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += dirSize(full);
    else total += fs.statSync(full).size;
  }
  return total;
}

// 1) Renderer build (no sourcemap in lite mode).
run(process.execPath, [path.join(DESKTOP, 'node_modules', 'vite', 'bin', 'vite.js'), 'build'], { env: { ...process.env, EASYCHAT2_LITE: '1' } });

// 2) Compile the C# shell.
fs.rmSync(APP, { recursive: true, force: true });
fs.mkdirSync(APP, { recursive: true });
const csc = findCsc();
const fw = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319';
const sources = fs.readdirSync(path.join(LITE, 'src'))
  .filter(name => name.endsWith('.cs'))
  .map(name => path.join(LITE, 'src', name));
const refs = [
  'mscorlib.dll', 'System.dll', 'System.Core.dll', 'System.Windows.Forms.dll', 'System.Drawing.dll',
  'System.Net.Http.dll', 'System.Web.Extensions.dll', 'System.Security.dll',
  'System.IO.Compression.dll', 'System.IO.Compression.FileSystem.dll',
].map(name => path.join(fw, name));
const webviewRefs = [
  path.join(LITE, 'lib', 'Microsoft.Web.WebView2.Core.dll'),
  path.join(LITE, 'lib', 'Microsoft.Web.WebView2.WinForms.dll'),
];
const exePath = path.join(APP, 'EasyChat2.exe');
run(csc, [
  '-nologo', '-target:winexe', '-optimize+', '-out:' + exePath,
  '-nostdlib+',
  ...refs.map(ref => '-r:' + ref),
  ...webviewRefs.map(ref => '-r:' + ref),
  ...sources,
]);

// 3) Assemble the portable folder.
copyDir(path.join(DESKTOP, 'dist'), path.join(APP, 'dist'));
fs.copyFileSync(path.join(LITE, 'bridge.js'), path.join(APP, 'bridge.js'));
for (const dll of ['Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll', 'WebView2Loader.dll']) {
  fs.copyFileSync(path.join(LITE, 'lib', dll), path.join(APP, dll));
}
fs.copyFileSync(path.join(LITE, 'lib', 'WebView2-LICENSE.txt'), path.join(APP, 'WebView2-LICENSE.txt'));
fs.mkdirSync(path.join(APP, 'assets'), { recursive: true });
for (const asset of ['easychat-assistant-avatar.jpg', 'easychat-assistant-bg.jpg']) {
  const source = path.join(ROOT, 'assets', asset);
  if (exists(source)) fs.copyFileSync(source, path.join(APP, 'assets', asset));
}
fs.mkdirSync(path.join(APP, 'probes'), { recursive: true });
for (const name of fs.readdirSync(path.join(DESKTOP, 'electron'))) {
  if (/^smoke-probe.*\.js$/.test(name)) {
    fs.copyFileSync(path.join(DESKTOP, 'electron', name), path.join(APP, 'probes', name));
  }
}
if (exists(path.join(DESKTOP, 'build', 'icon.ico'))) {
  fs.copyFileSync(path.join(DESKTOP, 'build', 'icon.ico'), path.join(APP, 'icon.ico'));
}
const pkg = JSON.parse(fs.readFileSync(path.join(DESKTOP, 'package.json'), 'utf8'));
fs.writeFileSync(path.join(APP, 'version.txt'), String(pkg.version || '0.1.0'), 'utf8');

// 4) Zip (PowerShell Compress-Archive is present on Windows).
const zipPath = path.join(OUT, `EasyChat2-${pkg.version || '0.1.0'}-x64-lite.zip`);
if (exists(zipPath)) fs.rmSync(zipPath, { force: true });
const ps = spawnSync('powershell.exe', [
  '-NoProfile', '-NonInteractive', '-Command',
  `Compress-Archive -Path '${APP}\\*' -DestinationPath '${zipPath}' -Force`,
], { stdio: 'inherit' });
if (ps.status !== 0) throw new Error('Compress-Archive failed');

const folderMb = (dirSize(APP) / 1024 / 1024).toFixed(2);
const zipMb = (fs.statSync(zipPath).size / 1024 / 1024).toFixed(2);
console.log(`[lite] ok: ${exePath}`);
console.log(`[lite] folder ${folderMb} MB, zip ${zipMb} MB -> ${zipPath}`);

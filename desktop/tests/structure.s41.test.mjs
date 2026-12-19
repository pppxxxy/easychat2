// 桌面外壳结构守卫（S41）：角色卡工具 + 轻量 WebView2 外壳。
//
// 1) 桌面 Agent 能直接改卡：list/read/create/edit 四个工具与手机端同一契约——
//    只增不减、改卡 = 复制后改副本、整库读改写带 revision 校验与丢卡闸门、写后通知界面刷新。
// 2) Windows 版轻 10 倍：新增 WebView2 + .NET Framework 4.8 外壳，与 Electron 共用
//    渲染层 dist 与 window.easychat2 桥契约；构建脚本/CI 默认产出轻量 zip。
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { mediaUrl } from '../src/platform/mediaUrl.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP = path.resolve(HERE, '..');
const ROOT = path.resolve(DESKTOP, '..');
const read = (...parts) => readFileSync(path.join(DESKTOP, ...parts), 'utf8');
const readRoot = (...parts) => readFileSync(path.join(ROOT, ...parts), 'utf8');

test('角色卡工具：与手机端同一安全契约，并接入桌面 Agent', () => {
  const tools = read('src', 'agent', 'tools', 'characterTools.js');
  for (const name of ['list_characters', 'read_character', 'create_character', 'edit_character']) {
    assert.ok(tools.includes(`name: '${name}'`), `缺工具：${name}`);
  }
  // 只增不减：没有删卡工具；改卡 = 复制后改副本；整库写回前禁止丢卡。
  assert.ok(!tools.includes("name: 'delete_character'"), '不应提供删卡工具');
  assert.ok(tools.includes('makeCharacterCopyId') && tools.includes('-copy-'), 'edit 应自动派生副本 id');
  assert.ok(tools.includes('expectedRevision') && tools.includes('would be dropped'), '整库写回应带 revision 与丢卡闸门');
  assert.ok(tools.includes('notifyCharacterLibraryChanged') || tools.includes('characterLibrarySync'), '写后应通知界面刷新');
  assert.ok(tools.includes('CHARACTER_WRITABLE_FIELDS') && tools.includes('builtin'), '应使用创作字段白名单');
  assert.ok(tools.includes('requiresApproval: true'), '写入类角色卡工具必须走审批');

  const index = read('src', 'agent', 'tools', 'index.js');
  assert.ok(index.includes('createCharacterTools'), 'buildAgentTools 应注册角色卡工具');
  const prompt = read('src', 'agent', 'systemPrompt.js');
  assert.ok(prompt.includes('list_characters') && prompt.includes('edit_character'), '系统提示应告知模型角色卡工具');
  const app = read('src', 'provider', 'DesktopApp.jsx');
  assert.ok(app.includes('useCharacterLibrarySync(refreshAppData)'), '宿主应订阅角色库变更并重读');
  // 冒烟里真实跑一遍：mock 模型调用 edit_character 并断言副本出现。
  const probe = read('electron', 'smoke-probe-agent.js');
  assert.ok(probe.includes('角色卡冒烟') && probe.includes('cardToolOk') && probe.includes('cardCopied'), 'Agent 冒烟应覆盖改卡工具');
  const model = read('electron', 'smoke-model.js');
  assert.ok(model.includes('角色卡冒烟') && model.includes('edit_character'), 'Electron mock 模型应返回 edit_character 工具调用');
  const main = read('electron', 'main.js');
  assert.ok(main.includes('startSmokeModelServer'), 'main 应使用外提的冒烟 mock 服务');
});

test('轻量外壳：WebView2 桥覆盖 preload 的全部顶层命名空间与关键方法', () => {
  const preload = read('electron', 'preload.cjs');
  const bridge = read('lite', 'bridge.js');
  for (const ns of ['app', 'kv', 'fs', 'secret', 'dialog', 'media', 'backup', 'clipboard', 'notify', 'books', 'overlay', 'capture', 'http', 'agent']) {
    assert.ok(preload.includes(`${ns}: {`), `preload 缺 ${ns}`);
    assert.ok(bridge.includes(`${ns}: {`), `lite bridge 缺 ${ns}`);
  }
  for (const method of [
    'shellExec', 'pythonExec', 'sessionWrite', 'mcpConnect', 'skillRead', 'pickWorkspace',
    'applyPatch', 'jobKill', 'defaultWorkspace', 'cancel',
  ]) {
    assert.ok(preload.includes(`${method}:`) && bridge.includes(`${method}:`), `lite bridge 缺方法：${method}`);
  }
  assert.ok(bridge.includes('easychat2Host') && bridge.includes('SyncCall'), '同步 fs 应走 WebView2 host object');
  assert.ok(bridge.includes('__EASYCHAT2_PATHS_JSON__'), '注入脚本应带路径占位符');
  const mainForm = read('lite', 'src', 'MainForm.cs');
  assert.ok(mainForm.includes('__EASYCHAT2_MEDIA_BASE__'), 'MainForm 注入脚本应带媒体基址');
});

test('轻量外壳：C# 服务齐备（kv/fs/secret/http/dialog/media/capture/overlay/agent）', () => {
  const srcDir = path.join(DESKTOP, 'lite', 'src');
  assert.ok(existsSync(srcDir), '缺 desktop/lite/src');
  const files = [
    'Program.cs', 'MainForm.cs', 'BridgeDispatcher.cs', 'Paths.cs', 'Json.cs',
    'KvService.cs', 'FsService.cs', 'SecretService.cs', 'HttpProxy.cs',
    'DialogService.cs', 'MediaService.cs', 'UtilityServices.cs', 'OverlayForm.cs',
    'AgentWorkspace.cs', 'AgentShell.cs', 'AgentMcp.cs', 'AgentMisc.cs', 'SmokeRunner.cs',
  ];
  let combined = '';
  for (const file of files) {
    const source = read('lite', 'src', file);
    assert.ok(source.length > 100, `${file} 内容异常`);
    combined += source;
  }
  for (const marker of [
    'powershell.exe', 'PYTHON_UNAVAILABLE', 'tools/list', 'tools/call',
    'PATH_OUTSIDE_WORKSPACE', 'ProtectedData', 'CapturePreviewAsync',
    'multipart/form-data', 'window-state.json', 'easychat2Host',
  ]) {
    assert.ok(combined.includes(marker), `lite C# 缺关键实现：${marker}`);
  }
  // 固定自带 WebView2 SDK，构建无需 NuGet 还原。
  for (const dll of ['Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll', 'WebView2Loader.dll']) {
    assert.ok(existsSync(path.join(DESKTOP, 'lite', 'lib', dll)), `缺随仓 DLL：${dll}`);
  }
  assert.ok(existsSync(path.join(DESKTOP, 'lite', 'lib', 'WebView2-LICENSE.txt')), '缺 WebView2 许可');
});

test('轻量外壳：构建脚本、npm 命令与 CI 默认产出 zip；文档与许可齐全', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.ok(pkg.scripts['dist:lite'] && pkg.scripts['smoke:lite'], 'package.json 缺 dist:lite / smoke:lite');
  const build = read('scripts', 'build-lite.mjs');
  for (const marker of ['EASYCHAT2_LITE', 'csc.exe', 'release-lite', 'Compress-Archive', 'smoke-probe']) {
    assert.ok(build.includes(marker), `build-lite 缺 ${marker}`);
  }
  const ci = readRoot('.github', 'workflows', 'build-desktop.yml');
  assert.ok(ci.includes('build-lite.mjs') && ci.includes('release-lite'), 'CI 应构建轻量外壳');
  assert.ok(!ci.includes('npx electron-builder'), 'CI 默认不再打 Electron 大包');
  const doc = read('docs', 'lite-shell.md');
  assert.ok(doc.includes('WebView2') && doc.includes('283 MB') && doc.includes('9.3 MB'), '应记录轻量外壳架构与体积');
  const notices = read('THIRD_PARTY_NOTICES.md');
  assert.ok(notices.includes('WebView2') && notices.includes('Microsoft Corporation'), '应保留 WebView2 许可声明');
  const readme = read('README.md');
  assert.ok(readme.includes('dist:lite') && readme.includes('lite-shell.md'), 'README 应给出轻量构建入口');
  // 渲染层媒体 URL 在 lite 下走虚拟主机，Electron 下保持 easychat2-media://。
  const previous = globalThis.__EASYCHAT2_MEDIA_BASE__;
  try {
    globalThis.__EASYCHAT2_MEDIA_BASE__ = 'https://media.easychat2.app/';
    assert.equal(mediaUrl('C:\\x\\documents\\chat-images\\a b.png'), 'https://media.easychat2.app/chat-images/a%20b.png');
  } finally {
    if (previous === undefined) delete globalThis.__EASYCHAT2_MEDIA_BASE__;
    else globalThis.__EASYCHAT2_MEDIA_BASE__ = previous;
  }
});

// 对话框与剪贴板 IPC（design.md「适配层契约 6」）。
//
// 剪贴板读通道是回归重点：preload 曾经只暴露 write，而 CardSharePanel 直接调
// getBridge().clipboard.read() —— 调用必抛 TypeError，被 catch 吞成空串，
// 「从剪贴板导入角色卡」100% 失效却没人发现（2026-12 修）。
import test from 'node:test';
import assert from 'node:assert/strict';

import { registerDialogIpc } from '../../electron/ipc/dialog.js';

function createHarness({ text = '', openPaths = [], savePath = '', canceled = false } = {}) {
  const handlers = new Map();
  const ipcMain = { handle: (channel, fn) => handlers.set(channel, fn) };
  const calls = { open: null, save: null, revealed: [], written: null, readCalls: 0 };
  const clipboard = {
    writeText: value => { calls.written = value; },
    readText: () => { calls.readCalls += 1; return text; },
  };
  const dialog = {
    showOpenDialog: async options => { calls.open = options; return { canceled, filePaths: openPaths }; },
    showSaveDialog: async options => { calls.save = options; return { canceled, filePath: savePath }; },
    showMessageBox: async () => ({ response: 0 }),
  };
  const shell = { showItemInFolder: target => calls.revealed.push(target) };
  registerDialogIpc(ipcMain, { dialog, shell, clipboard });
  return { invoke: (channel, ...args) => handlers.get(channel)(null, ...args), calls };
}

test('clipboard:read 走主进程读剪贴板（通道存在且返回字符串）', async () => {
  const { invoke, calls } = createHarness({ text: 'EC2CARD1:abc' });
  assert.equal(await invoke('clipboard:read'), 'EC2CARD1:abc');
  assert.equal(calls.readCalls, 1);
});

test('clipboard:read：主进程返回 null/undefined 时给空串，不把 null 漏给渲染层', async () => {
  const { invoke } = createHarness({ text: null });
  assert.equal(await invoke('clipboard:read'), '');
});

test('clipboard:write 写入主进程剪贴板，非字符串按 String 化', async () => {
  const { invoke, calls } = createHarness();
  await invoke('clipboard:write', 'hello');
  assert.equal(calls.written, 'hello');
  await invoke('clipboard:write', null);
  assert.equal(calls.written, '');
});

test('dialog:open：multi 走多选，返回 name/path/uri 三元组', async () => {
  const { invoke, calls } = createHarness({
    openPaths: ['C:/Users/test/a.png', 'C:/Users/test/b.png'],
  });
  const result = await invoke('dialog:open', [{ name: 'Images', extensions: ['png'] }], true);
  assert.deepEqual(calls.open.properties, ['openFile', 'multiSelections']);
  assert.equal(result.canceled, false);
  assert.equal(result.files.length, 2);
  assert.equal(result.files[0].name, 'a.png');
  assert.equal(result.files[0].path, 'C:/Users/test/a.png');
  assert.match(result.files[0].uri, /^file:\/\/\//);
});

test('dialog:open：不传 multi 时是单选', async () => {
  const { invoke, calls } = createHarness({ openPaths: [] });
  await invoke('dialog:open', undefined, false);
  assert.deepEqual(calls.open.properties, ['openFile']);
});

test('dialog:save：defaultPath 与 filters 透传，取消时 path 为空串', async () => {
  const { invoke, calls } = createHarness({ savePath: 'C:/Users/test/out.json' });
  const result = await invoke('dialog:save', 'out.json', [{ name: 'JSON', extensions: ['json'] }]);
  assert.equal(calls.save.defaultPath, 'out.json');
  assert.equal(result.path, 'C:/Users/test/out.json');

  const canceled = createHarness({ canceled: true });
  const empty = await canceled.invoke('dialog:save', '', undefined);
  assert.equal(empty.path, '');
  assert.equal(canceled.calls.save.defaultPath, undefined);
});

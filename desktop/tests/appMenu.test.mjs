// 应用菜单栏模板（纯函数）+ 文案注入契约。
//
// 主进程不写中文字面量（lint 规则 local-i18n/no-hardcoded-chinese-text 会拦，
// 且主进程确实拿不到 i18n）：文案由渲染层用 desktop.menu.* 词条算好后传入。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildEditableContextMenu,
  buildMenuTemplate,
  registerAppMenu,
  resolveLabels,
} from '../electron/appMenu.js';

const ZH = {
  file: '文件',
  edit: '编辑',
  view: '视图',
  help: '帮助',
  openDataDir: '打开数据目录',
  quit: '退出',
  undo: '撤销',
  redo: '重做',
  cut: '剪切',
  copy: '复制',
  paste: '粘贴',
  selectAll: '全选',
  reload: '重新载入',
  zoomIn: '放大',
  zoomOut: '缩小',
  zoomReset: '实际大小',
  devtools: '切换开发者工具',
  about: '关于 EasyChat2',
};

function findItem(template, label) {
  for (const menu of template) {
    for (const item of menu.submenu || []) {
      if (item.label === label) return item;
    }
  }
  return null;
}

test('四个顶级菜单：文件 / 编辑 / 视图 / 帮助（文案由调用方给）', () => {
  const template = buildMenuTemplate({ labels: ZH });
  assert.deepEqual(template.map(menu => menu.label), ['文件', '编辑', '视图', '帮助']);
});

test('没传文案时用英文占位，菜单不出现空白项', () => {
  const template = buildMenuTemplate();
  assert.deepEqual(template.map(menu => menu.label), ['File', 'Edit', 'View', 'Help']);
  // 缺项/空串回落占位。
  const merged = resolveLabels({ file: '文件', quit: '   ', bogus: 'x' });
  assert.equal(merged.file, '文件');
  assert.equal(merged.quit, 'Quit');
  assert.equal(merged.bogus, undefined);
});

test('编辑菜单用 Electron role（剪切/复制/粘贴/全选/撤销/重做都能真正生效）', () => {
  const template = buildMenuTemplate({ labels: ZH });
  for (const [label, role] of [
    ['撤销', 'undo'], ['重做', 'redo'], ['剪切', 'cut'],
    ['复制', 'copy'], ['粘贴', 'paste'], ['全选', 'selectAll'],
  ]) {
    const item = findItem(template, label);
    assert.ok(item, `编辑菜单缺少「${label}」`);
    assert.equal(item.role, role);
  }
});

test('视图菜单带缩放与开发者工具的加速器', () => {
  const template = buildMenuTemplate({ labels: ZH });
  assert.equal(findItem(template, '放大').accelerator, 'CmdOrCtrl+Plus');
  assert.equal(findItem(template, '缩小').accelerator, 'CmdOrCtrl+-');
  assert.equal(findItem(template, '实际大小').accelerator, 'CmdOrCtrl+0');
  assert.equal(findItem(template, '切换开发者工具').accelerator, 'CmdOrCtrl+Shift+I');
  assert.equal(findItem(template, '退出').accelerator, 'CmdOrCtrl+Q');
});

test('菜单项的 click 会调用对应 action（没传 action 时不崩）', () => {
  const calls = [];
  const template = buildMenuTemplate({
    labels: ZH,
    actions: {
      zoomIn: () => calls.push('zoomIn'),
      quit: () => calls.push('quit'),
    },
  });
  findItem(template, '放大').click();
  findItem(template, '退出').click();
  assert.deepEqual(calls, ['zoomIn', 'quit']);
  assert.doesNotThrow(() => findItem(template, '重新载入').click());
});

test('可编辑区域右键菜单：只有编辑类 role，没有破坏性项', () => {
  const menu = buildEditableContextMenu(ZH);
  const roles = menu.filter(item => item.role).map(item => item.role);
  assert.deepEqual(roles, ['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll']);
  assert.ok(menu.every(item => !item.click), '右键菜单不该带自定义 click');
});

test('registerAppMenu：把模板交给 Electron，并能按新文案重建', () => {
  const applied = [];
  const Menu = {
    buildFromTemplate: template => ({ template }),
    setApplicationMenu: menu => applied.push(menu),
  };
  const controller = registerAppMenu({ Menu, labels: ZH, actions: {} });
  assert.equal(applied.length, 1);
  assert.deepEqual(applied[0].template.map(menu => menu.label), ['文件', '编辑', '视图', '帮助']);

  controller.rebuild({ file: 'File', edit: 'Edit', view: 'View', help: 'Help' });
  assert.equal(applied.length, 2);
  assert.deepEqual(applied[1].template.map(menu => menu.label), ['File', 'Edit', 'View', 'Help']);

  // 没注入 Menu（Node 测试/无头环境）时重建不抛。
  assert.doesNotThrow(() => registerAppMenu({}).rebuild(ZH));
});

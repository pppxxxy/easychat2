// 模态面板的桌面行为（Esc / 焦点 / 对话框语义）——结构守卫。
//
// 背景：桌面上十几个「遮罩 + 居中卡片」的面板此前全部只能点遮罩或点 × 关闭，
// 键盘完全够不着（Esc 无效、Tab 会跑到背景、读屏不知道这是对话框）。手机是触摸，
// 没有这些概念，照抄过来在桌面上就是「假对话框」。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP = path.resolve(HERE, '..', '..');
const read = (...parts) => fs.readFileSync(path.join(DESKTOP, ...parts), 'utf8');

// 已接入 useDialog 的面板（面板外壳共用时只列外壳所在文件）。
const COVERED = [
  'src/chat/PanelShell.jsx',
  'src/chat/SwitcherPanel.jsx',
  'src/chat/SessionStatsPanel.jsx',
  'src/chat/MemorySummaryPanel.jsx',
  'src/chat/ConversationExportPanel.jsx',
  'src/chat/GreetingPicker.jsx',
  'src/chat/CompactFocusDialog.jsx',
  'src/chat/ModelThinkingPanels.jsx',
  'src/backup/BackupPanel.jsx',
  'src/memory/MemoryCheckupPanel.jsx',
  'src/group/GroupSettingsPanel.jsx',
  'src/character/CharacterShareDialog.jsx',
  'src/stickers/StickerNameDialog.jsx',
  'src/attachments/CameraDialog.jsx',
  'src/group/GroupCreatePanel.jsx',
];

test('useDialog：Esc 只关最上层、Alert 在最上面时不抢、焦点进出面板', () => {
  const hook = read('src', 'provider', 'useDialog.js');
  // 栈：面板叠面板时 Esc 只关最上面那层。
  assert.match(hook, /const openStack = \[\];/);
  assert.match(hook, /openStack\[openStack\.length - 1\] !== id/);
  // Alert 永远在最上面：它在时这里不处理 Esc，交给 AlertHost。
  assert.match(hook, /getCurrentAlert\(\)/);
  assert.match(hook, /window\.addEventListener\('keydown', onKeyDown, true\)/);
  // 打开时焦点进面板（优先第一个可聚焦控件），关闭后还原。
  assert.match(hook, /const focusable = node\.querySelector\(/);
  assert.match(hook, /const target = focusable \|\| node;/);
  assert.match(hook, /document\.contains\(previous\)/);
  // onClose 用 ref 转发：内联箭头函数不会让 effect 每次渲染都重跑（否则会反复抢焦点）。
  assert.match(hook, /onCloseRef\.current = onClose;/);
  assert.match(hook, /\}, \[open\]\);/);
  // 卡片属性：对话框语义 + 可聚焦。
  assert.match(hook, /cardProps: \{ ref, role: 'dialog', 'aria-modal': 'true', tabIndex: -1 \}/);
});

test('面板都接上了 useDialog（Esc/焦点/语义不会悄悄退回去）', () => {
  const missing = COVERED.filter(file => {
    const source = read(...file.split('/'));
    const wired = source.includes('{...dialog.cardProps}') || source.includes('dialog.dialogRef');
    return !source.includes('useDialog') || !wired;
  });
  assert.deepEqual(missing, [], `这些面板没接 useDialog 或没展开 cardProps：${missing.join(', ')}`);
});

test('hook 调用在组件顶层（hooks 必须无条件调用；顺序另由 eslint rules-of-hooks 保证）', () => {
  const offenders = COVERED.filter(file => {
    const source = read(...file.split('/'));
    // 顶层调用 = 恰好两个空格缩进（组件体第一层），不是嵌在 effect / 回调里。
    return !/^ {2}const dialog = useDialog\(/m.test(source);
  });
  assert.deepEqual(offenders, [], `这些面板的 useDialog 调用不在组件顶层：${offenders.join(', ')}`);
});

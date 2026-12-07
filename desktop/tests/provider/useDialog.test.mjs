// 模态面板的桌面行为（Esc / 焦点 / 对话框语义）——结构守卫。
//
// 背景：桌面上十几个「遮罩 + 居中卡片」的面板此前只能点遮罩或点 × 关闭，
// 键盘完全够不着（Esc 无效、Tab 会跑到背景、读屏不知道这是对话框）。手机是触摸，
// 没有这些概念，照抄过来在桌面上就是「假对话框」。
//
// 两类面板都算「接上了」：
//   · 直接接：自己调 useDialog（多数一次性面板）；
//   · 委托外壳：渲染 ModalShell / PanelShell（可内嵌到右栏的那批）。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP = path.resolve(HERE, '..', '..');
const read = (...parts) => fs.readFileSync(path.join(DESKTOP, ...parts), 'utf8');

// 自己调 useDialog 的面板。
const DIRECT = [
  'src/chat/SwitcherPanel.jsx',
  'src/chat/CompactFocusDialog.jsx',
  'src/chat/GreetingPicker.jsx',
  'src/backup/BackupPanel.jsx',
  'src/memory/MemoryCheckupPanel.jsx',
  'src/group/GroupSettingsPanel.jsx',
  'src/group/GroupCreatePanel.jsx',
  'src/character/CharacterShareDialog.jsx',
  'src/stickers/StickerNameDialog.jsx',
  'src/attachments/CameraDialog.jsx',
  'src/settings/AnnouncementDialog.jsx',
];

// 委托 ModalShell / PanelShell 的面板（同时支持内嵌到右栏）。
const SHELL = [
  'src/chat/PanelShell.jsx',
  'src/chat/SessionStatsPanel.jsx',
  'src/chat/ConversationExportPanel.jsx',
  'src/chat/MemorySummaryPanel.jsx',
  'src/chat/VoiceSettingsPanel.jsx',
  'src/chat/ModelThinkingPanels.jsx',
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

test('ModalShell：一处实现遮罩/卡片/Esc/焦点，并提供内嵌形态', () => {
  const shell = read('src', 'chat', 'ModalShell.jsx');
  assert.match(shell, /useDialog\(\{ open: open && !inline, onClose \}\)/, '内嵌时不该抢 Esc/焦点');
  assert.match(shell, /if \(inline\) return <div style=\{\{ minWidth: 0 \}\}>/, '内嵌形态不画遮罩');
  assert.match(shell, /\{\.\.\.dialog\.cardProps\}/);
  assert.match(shell, /aria-label=\{label \|\| undefined\}/, '无标题面板要能给读屏一个名字');
  assert.match(shell, /role="presentation"/);
  assert.match(shell, /onClick=\{event => event\.stopPropagation\(\)\}/);
});

test('直接接 useDialog 的面板：hook 在组件顶层，且返回值挂到了 DOM 上', () => {
  const offenders = DIRECT.filter(file => {
    const source = read(...file.split('/'));
    const topLevel = /^ {2}const dialog = useDialog\(/m.test(source);
    const wired = source.includes('{...dialog.cardProps}') || source.includes('dialog.dialogRef');
    return !topLevel || !wired;
  });
  assert.deepEqual(offenders, [], `这些面板没接上 useDialog：${offenders.join(', ')}`);
});

test('委托外壳的面板：渲染 ModalShell / PanelShell（Esc 与焦点由外壳给齐）', () => {
  const offenders = SHELL.filter(file => {
    const source = read(...file.split('/'));
    return !/<ModalShell|<PanelShell/.test(source);
  });
  assert.deepEqual(offenders, [], `这些面板既没接 useDialog 也没用外壳：${offenders.join(', ')}`);
});

test('可内嵌的面板都接受 inline（否则右栏停靠时会被画成遮罩）', () => {
  const offenders = SHELL.filter(file => {
    if (file.endsWith('PanelShell.jsx')) return false; // 外壳本身由 ModalShell 负责 inline
    const source = read(...file.split('/'));
    return !/inline = false/.test(source);
  });
  assert.deepEqual(offenders, [], `这些面板没有 inline 形态：${offenders.join(', ')}`);
});

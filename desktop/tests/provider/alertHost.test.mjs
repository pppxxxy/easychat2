// 应用内 Alert 宿主的键盘可达性（结构守卫：Node 里没有 DOM，这里锁实现契约）。
//
// 背景：共享层 80+ 处 Alert.alert 全落在这个宿主上，此前它是「假对话框」——
// 没有 role、焦点留在背景、Tab 会走到背景元素、Esc/Enter 都不响应。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP = path.resolve(HERE, '..', '..');
const read = (...parts) => fs.readFileSync(path.join(DESKTOP, ...parts), 'utf8');

test('AlertHost 是独立组件，DesktopApp 只引用不再自带实现', () => {
  const host = read('src', 'provider', 'AlertHost.jsx');
  assert.match(host, /export default function AlertHost/);
  const app = read('src', 'provider', 'DesktopApp.jsx');
  assert.match(app, /import AlertHost from '\.\/AlertHost\.jsx';/);
  assert.doesNotMatch(app, /function AlertHost\(/, 'DesktopApp 里不该再有一份 AlertHost 实现');
});

test('AlertHost：对话框语义（role/aria-modal/labelledby/describedby）', () => {
  const host = read('src', 'provider', 'AlertHost.jsx');
  assert.match(host, /role="dialog"/);
  assert.match(host, /aria-modal="true"/);
  assert.match(host, /aria-labelledby=\{alert\.title \? TITLE_ID : undefined\}/);
  assert.match(host, /aria-describedby=\{alert\.message \? MESSAGE_ID : undefined\}/);
  assert.match(host, /id=\{TITLE_ID\}/);
  assert.match(host, /id=\{MESSAGE_ID\}/);
});

test('AlertHost：打开时焦点进默认按钮，关闭后焦点还原', () => {
  const host = read('src', 'provider', 'AlertHost.jsx');
  // 默认按钮 = 第一个非 cancel；单按钮提示框就是那一个。
  assert.match(host, /buttons\.findIndex\(button => button\.style !== 'cancel'\)/);
  assert.match(host, /return buttons\.length === 1 \? 0 : -1;/);
  assert.match(host, /buttonRefs\.current\[defaultIndex\] \|\| dialogRef\.current/);
  assert.match(host, /target\.focus\(\)/);
  // 还原焦点前要确认元素还在文档里（弹窗期间它可能已被卸载）。
  assert.match(host, /document\.contains\(restore\)/);
  assert.match(host, /restore\.focus\(\)/);
});

test('AlertHost：Esc = 取消；多按钮且无取消项时不动作（不误触破坏性按钮）', () => {
  const host = read('src', 'provider', 'AlertHost.jsx');
  assert.match(host, /event\.key === 'Escape'/);
  assert.match(
    host,
    /const index = cancelIndex >= 0 \? cancelIndex : \(buttons\.length === 1 \? 0 : -1\);/,
  );
  assert.match(host, /if \(index < 0\) return;/);
  assert.match(host, /resolveAlert\(index\)/);
});

test('AlertHost：Tab / Shift+Tab 在按钮间循环（焦点陷阱）', () => {
  const host = read('src', 'provider', 'AlertHost.jsx');
  assert.match(host, /event\.key !== 'Tab'/);
  assert.match(host, /buttonRefs\.current\.filter\(Boolean\)/);
  assert.match(host, /event\.shiftKey/);
  assert.match(host, /focusables\[nextIndex\]\.focus\(\)/);
});

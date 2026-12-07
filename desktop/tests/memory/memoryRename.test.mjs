// 记忆页重命名：必须是内联输入，不能用 window.prompt。
//
// 事故背景（2026-12）：MemoryListScreen 用 window.prompt 拿新标题，而 Electron
// **不实现 window.prompt**（返回 null），下一行 `if (next === null) return;` 直接
// 静默返回——桌面用户点 ✎ 毫无反应，重命名功能等于不存在。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP = path.resolve(HERE, '..', '..');

function listSources(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) return listSources(target);
    return /\.(jsx?|mjs)$/.test(entry.name) ? [target] : [];
  });
}

/** 去掉注释再匹配，避免解释性注释里的 window.prompt 造成误判/漏判。 */
function stripComments(source) {
  const withoutBlocks = source.replace(/\/\*[\s\S]*?\*\//g, '');
  let out = '';
  let quote = null;
  for (let i = 0; i < withoutBlocks.length; i += 1) {
    const ch = withoutBlocks[i];
    const next = withoutBlocks[i + 1];
    if (quote) {
      out += ch;
      if (ch === '\\') { out += next ?? ''; i += 1; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '\'' || ch === '"' || ch === '`') { quote = ch; out += ch; continue; }
    if (ch === '/' && next === '/') {
      while (i < withoutBlocks.length && withoutBlocks[i] !== '\n') i += 1;
      out += '\n';
      continue;
    }
    out += ch;
  }
  return out;
}

test('桌面渲染层一律不许用 window.prompt（Electron 不实现，表现为静默无反应）', () => {
  const offenders = listSources(path.join(DESKTOP, 'src'))
    .concat(listSources(path.join(DESKTOP, 'electron')))
    .filter(file => /\bwindow\s*\.\s*prompt\s*\(/.test(stripComments(fs.readFileSync(file, 'utf8'))))
    .map(file => path.relative(DESKTOP, file).split(path.sep).join('/'));
  assert.deepEqual(
    offenders,
    [],
    `这些文件调用了 window.prompt：${offenders.join(', ')}。`
      + 'Electron 不实现它（返回 null），调用方通常写成 `if (next === null) return;` —— '
      + '功能会静默失效。请改用内联输入框或应用内对话框。',
  );
});

test('记忆页重命名：内联输入框，Enter 提交 / Esc 取消 / 失焦提交', () => {
  const source = stripComments(
    fs.readFileSync(path.join(DESKTOP, 'src', 'memory', 'MemoryListScreen.jsx'), 'utf8'),
  );
  for (const fn of ['startRename', 'commitRename', 'cancelRename']) {
    assert.match(source, new RegExp(`const\\s+${fn}\\s*=`), `缺少 ${fn}`);
  }
  assert.match(source, /autoFocus/, '重命名输入框应自动聚焦');
  assert.match(source, /event\.key === 'Enter'[\s\S]{0,120}commitRename/, 'Enter 应提交');
  assert.match(source, /event\.key === 'Escape'[\s\S]{0,120}cancelRename/, 'Esc 应取消');
  assert.match(source, /onBlur=\{\(\) => commitRename/, '失焦应提交');
  // 空标题与未改动不落盘。
  assert.match(source, /if \(!title \|\| title === String\(session\.title \|\| ''\)\) return;/);
});

test('记忆页行菜单与 ✎ 按钮都走 startRename（不再各自实现）', () => {
  const source = stripComments(
    fs.readFileSync(path.join(DESKTOP, 'src', 'memory', 'MemoryListScreen.jsx'), 'utf8'),
  );
  const uses = source.match(/startRename\(session\)/g) || [];
  assert.ok(uses.length >= 2, `startRename 只被调用了 ${uses.length} 次，行菜单与 ✎ 都要走它`);
});

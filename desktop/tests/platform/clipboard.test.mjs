// expo-clipboard 替身 + 剪贴板通道契约。
//
// 事故背景（2026-12）：preload 只暴露了 clipboard.write，渲染层的
// CardSharePanel 却直接调 getBridge().clipboard.read() —— 必抛 TypeError 并被
// catch 吞掉，「从剪贴板导入角色卡」在桌面上 100% 失效。这里守三件事：
//   1. 替身读写都走主进程（不依赖 Chromium 的 clipboard-read 权限）；
//   2. preload 确实暴露了 read；
//   3. 渲染层不许再绕过替身直接摸 bridge.clipboard。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createClipboard } from '../../src/platform/clipboard.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP = path.resolve(HERE, '..', '..');

function listSources(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) return listSources(target);
    return /\.(jsx?|mjs)$/.test(entry.name) ? [target] : [];
  });
}

test('替身：读写都走主进程剪贴板', async () => {
  const calls = { written: [], read: 0 };
  const bridge = {
    clipboard: {
      write: async text => { calls.written.push(text); },
      read: async () => { calls.read += 1; return 'EC2CARD1:payload'; },
    },
  };
  const clipboard = createClipboard(bridge);
  await clipboard.setStringAsync('hello');
  assert.deepEqual(calls.written, ['hello']);
  assert.equal(await clipboard.getStringAsync(), 'EC2CARD1:payload');
  assert.equal(calls.read, 1);
});

test('替身：写入非字符串按 String 化；主进程读回 null 时给空串', async () => {
  const calls = [];
  const clipboard = createClipboard({
    clipboard: { write: async text => calls.push(text), read: async () => null },
  });
  await clipboard.setStringAsync(undefined);
  assert.deepEqual(calls, ['']);
  assert.equal(await clipboard.getStringAsync(), '');
});

test('替身：老桥没有 read 时回落 navigator（兼容已安装的旧 preload）', async () => {
  const original = globalThis.navigator;
  try {
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { clipboard: { readText: async () => 'from-navigator' } },
    });
    const clipboard = createClipboard({ clipboard: { write: async () => {} } });
    assert.equal(await clipboard.getStringAsync(), 'from-navigator');
  } finally {
    if (original === undefined) delete globalThis.navigator;
    else Object.defineProperty(globalThis, 'navigator', { configurable: true, value: original });
  }
});

test('preload 必须同时暴露 clipboard.write 与 clipboard.read', () => {
  const preload = fs.readFileSync(path.join(DESKTOP, 'electron', 'preload.cjs'), 'utf8');
  const block = preload.match(/clipboard:\s*\{([\s\S]*?)\n  \},/);
  assert.ok(block, 'preload.cjs 里找不到 clipboard 通道');
  assert.match(block[1], /\bwrite:/, 'preload 缺少 clipboard.write');
  assert.match(block[1], /\bread:/, 'preload 缺少 clipboard.read（渲染层会直接 MODULE 缺失式失败）');
});

/** 去掉注释（尊重引号，避免把 'https://' 之类截断），只留代码再匹配。 */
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

test('渲染层不得绕过替身直接调 bridge.clipboard', () => {
  const offenders = listSources(path.join(DESKTOP, 'src'))
    .filter(file => /getBridge\(\)\s*\.\s*clipboard/.test(stripComments(fs.readFileSync(file, 'utf8'))))
    .map(file => path.relative(DESKTOP, file).split(path.sep).join('/'));
  assert.deepEqual(
    offenders,
    [],
    `这些文件直接调了 getBridge().clipboard：${offenders.join(', ')}。`
      + '请改用 platform/clipboard.js 的 setStringAsync / getStringAsync——'
      + '直接摸 bridge 会绕过替身与测试，通道缺失时表现为「静默失败」。',
  );
});

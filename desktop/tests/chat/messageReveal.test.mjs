// 消息定位（桌面）：窗口化之后，搜索 / 定位条 / 全库搜索 / 通知点击的跳转不能再
// 「直接 querySelector，找不到就静默 return」。
//
// 事故背景（2026-12）：桌面消息列表只渲染尾部 N 条，而四条跳转路径都假设
// 「所有消息都在 DOM 里」——目标不在窗口里就找不到，界面却毫无提示：
//   · 搜索栏显示「3/12」，按上/下一条没反应；
//   · 定位条拖到历史位置没反应；
//   · 通知点击只切会话、定位不到那条消息（手机能定位）；
//   · 全库搜索结果里的 messageId 被丢掉，点结果只停在会话末尾。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { neededWindowSize } from '../../src/chat/useDesktopMessageReveal.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP = path.resolve(HERE, '..', '..');
const read = (...parts) => fs.readFileSync(path.join(DESKTOP, ...parts), 'utf8');

test('neededWindowSize：窗口渲染尾部 N 条，目标可见需要 total - index 条', () => {
  // 1000 条里定位第 0 条：窗口至少 1000（余量被 total 夹住）。
  assert.equal(neededWindowSize(1000, 0), 1000);
  // 第 900 条：需要 100 条 + 余量 20 = 120。
  assert.equal(neededWindowSize(1000, 900), 120);
  // 最后一条：1 + 20。
  assert.equal(neededWindowSize(1000, 999), 21);
});

test('neededWindowSize：越界/空列表给 0（调用方据此不扩窗）', () => {
  assert.equal(neededWindowSize(0, 0), 0);
  assert.equal(neededWindowSize(1000, -1), 0);
  assert.equal(neededWindowSize(1000, 1000), 0);
  assert.equal(neededWindowSize(NaN, 0), 0);
  assert.equal(neededWindowSize(1000, NaN), 0);
});

test('neededWindowSize：窗口足够大时不会比 total 大（slice 语义不越界）', () => {
  for (const [total, index] of [[10, 0], [10, 5], [10, 9], [1, 0]]) {
    assert.ok(neededWindowSize(total, index) <= total);
  }
});

test('搜索与定位条都改走 reveal（先扩窗再滚），不再直接 querySelector 静默失败', () => {
  const search = read('src', 'chat', 'useDesktopChatSearch.js');
  assert.match(search, /reveal = null/, 'useDesktopChatSearch 应接受 reveal');
  assert.match(
    search,
    /typeof reveal === 'function' && reveal\(id\)\) return;/,
    '搜索跳转应优先走 reveal',
  );

  const scrubber = read('src', 'chat', 'useDesktopScrubber.js');
  assert.match(scrubber, /reveal = null/, 'useDesktopScrubber 应接受 reveal');
  assert.match(
    scrubber,
    /typeof reveal === 'function' && reveal\(target\.id\)\) return;/,
    '定位条跳转应优先走 reveal',
  );
});

test('ChatPane：把 reveal 同时接给搜索与定位条，并把 pendingTarget 交给定位 hook 消费', () => {
  const pane = read('src', 'provider', 'ChatPane.jsx');
  assert.match(pane, /useDesktopMessageReveal\(\{/);
  assert.match(pane, /setWindowSize: messageWindow\.setWindowSize/);
  assert.match(pane, /useDesktopChatSearch\(\{ messages, scrollRef, reveal: messageReveal\.reveal \}\)/);
  assert.match(pane, /reveal: messageReveal\.reveal,/);
  // 通知点击 / 全库搜索的定位目标必须被消费（此前桌面只 set 没人读）。
  assert.match(pane, /const \{[^}]*pendingTarget[^}]*consumePendingTarget[^}]*\} = useApp\(\);/);
  assert.match(pane, /pendingTarget,\s*consumePendingTarget,\s*activeSessionId,\s*ready,/);
});

test('定位 hook 消费 pendingTarget：会话对上了才消费一次，消息不在就只清目标', () => {
  const hook = read('src', 'chat', 'useDesktopMessageReveal.js');
  assert.match(hook, /if \(!ready \|\| !pendingTarget\) return;/);
  assert.match(hook, /if \(pendingTarget\.sessionId !== activeSessionId\) return;/);
  assert.match(hook, /if \(typeof consumePendingTarget === 'function'\) consumePendingTarget\(\);/);
  assert.match(hook, /if \(!exists\) return;/);
  assert.match(hook, /reveal\(pendingTarget\.messageId\);/);
});

test('窗口化 hook 暴露 setWindowSize（一次扩到目标可见，而不是一步步 expand）', () => {
  const hook = read('src', 'chat', 'useDesktopMessageWindow.js');
  assert.match(hook, /const ensureSize = useCallback/);
  assert.match(hook, /return \{ windowSize, expand, setWindowSize: ensureSize \};/);
});

test('全库搜索结果把 messageId 带给宿主，宿主转成 pendingTarget', () => {
  const panel = read('src', 'memory', 'GlobalSearchPanel.jsx');
  assert.match(panel, /messageId: result\.messageId/, '搜索结果必须带 messageId');
  const app = read('src', 'provider', 'DesktopApp.jsx');
  assert.match(
    app,
    /if \(session\.messageId\) \{\s*setPendingTarget\(\{ sessionId: session\.id, messageId: session\.messageId \}\);/,
    '宿主必须把 messageId 转成 pendingTarget',
  );
});

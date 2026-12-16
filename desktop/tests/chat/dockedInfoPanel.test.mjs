// 右栏可停靠信息面板（桌面）——结构守卫。
//
// 背景：桌面最宽的区域此前只放一列消息流，统计/总结/导出/语音/模型都要
// 「⋯ → 遮罩弹层 → 看完 → 关掉」，而且关掉就没了。手机屏幕小，Modal 是唯一容器；
// 桌面不是——所以宽窗口停靠成右栏，窄窗口回落到原来的模态弹层。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP = path.resolve(HERE, '..', '..');
const read = (...parts) => fs.readFileSync(path.join(DESKTOP, ...parts), 'utf8');

test('右栏：标签页齐全，且全部用 inline 形态渲染面板（不画遮罩）', () => {
  const dock = read('src', 'chat', 'DockedInfoPanel.jsx');
  for (const tab of ['stats', 'summary', 'export', 'voice', 'model', 'thinking']) {
    assert.match(dock, new RegExp(`tab === '${tab}'`), `右栏缺少 ${tab} 标签`);
  }
  // 六个面板都必须带 inline（否则右栏里会出现整屏遮罩）。
  const inlineCount = (dock.match(/\n\s+inline\n/g) || []).length;
  assert.equal(inlineCount, 6, `六个面板都要 inline，实际 ${inlineCount}`);
  // 标签页语义
  assert.match(dock, /role="tablist"/);
  assert.match(dock, /role="tab"/);
  assert.match(dock, /aria-selected=\{tab === key\}/);
  // Esc 关闭右栏（内嵌面板不接 Esc，由这里统一处理）
  assert.match(dock, /if \(event\.key !== 'Escape'\) return;/);
  assert.match(dock, /onClose\(\);/);
  // 固定宽度 + 不参与压缩
  assert.match(dock, /export const DOCK_WIDTH = 360;/);
  assert.match(dock, /flex: 'none'/);
});

test('右栏不持有业务状态：数据全部由宿主传入', () => {
  const dock = read('src', 'chat', 'DockedInfoPanel.jsx');
  for (const prop of ['chat', 'messages', 'summary', 'modelThinking', 'activeSessionId', 'isGroup']) {
    assert.match(dock, new RegExp(`\\n  ${prop},`), `右栏应接收 ${prop}`);
  }
  // 不 import 任何 hook（useState/useEffect 之外的业务 hook）
  assert.doesNotMatch(dock, /useDesktop|useApp\(/);
});

test('停靠判定：窄窗口不停靠（回落模态），变窄时自动收起', () => {
  const hook = read('src', 'chat', 'useChatDock.js');
  assert.match(hook, /export const DOCK_MIN_WIDTH = 1180;/);
  assert.match(hook, /window\.innerWidth >= DOCK_MIN_WIDTH/);
  assert.match(hook, /window\.addEventListener\('resize', onResize\)/);
  assert.match(hook, /if \(!canDock\) setTab\(''\);/, '窗口变窄要收起右栏，否则挤掉消息流');
});

test('ChatPane：宽窗口停靠、窄窗口回落，模态集合仍然挂载', () => {
  const pane = read('src', 'provider', 'ChatPane.jsx');
  // 菜单条目已外提到 buildChatMoreMenuProps（守住 800 行棘轮），六个入口的判定原样保留。
  const menuProps = read('src', 'chat', 'buildChatMoreMenuProps.js');
  assert.match(pane, /const dock = useChatDock\(\);/);
  assert.match(pane, /const openInfo = \(tab, fallback\) => \(dock\.canDock \? dock\.open\(tab\) : fallback\(\)\);/);
  assert.match(pane, /buildChatMoreMenuProps\(\{/);
  // 六个入口都走 openInfo，且回落仍是原来的打开方式。
  assert.match(menuProps, /onOpenStats: \(\) => openInfo\('stats', \(\) => openOverlay\('stats'\)\)/);
  assert.match(menuProps, /onOpenExport: \(\) => openInfo\('export', \(\) => openOverlay\('export'\)\)/);
  assert.match(menuProps, /onOpenModel: \(\) => openInfo\('model', modelThinking\.openModelPanel\)/);
  assert.match(menuProps, /onOpenThinking: \(\) => openInfo\('thinking', modelThinking\.openThinkingPanel\)/);
  // 窄窗口的模态集合必须还在（否则回落无处可去）。
  assert.match(pane, /<ChatInfoPanels/);
  // 右栏与消息列并排：外层一行 + 内层原列 + 条件右栏。
  assert.match(pane, /<div style=\{\{ flex: 1, display: 'flex', minHeight: 0, minWidth: 0 \}\}>/);
  assert.match(pane, /\{dock\.tab \? \(\s*<DockedInfoPanel/);
});

test('ChatPane 仍在 800 行棘轮内（外提了拖放提示/引用条/回退提示）', () => {
  const lines = read('src', 'provider', 'ChatPane.jsx').split('\n').length;
  assert.ok(lines <= 800, `ChatPane 已有 ${lines} 行`);
  assert.match(read('src', 'attachments', 'DropHint.jsx'), /export default function DropHint/);
  assert.match(read('src', 'chat', 'QuotePreview.jsx'), /export default function QuotePreview/);
  assert.match(read('src', 'chat', 'ModelFallbackNotice.jsx'), /export default function ModelFallbackNotice/);
});

test('右栏标题词条双端齐全', () => {
  const zh = fs.readFileSync(path.join(DESKTOP, '..', 'src', 'i18n', 'locales', 'zh-CN', 'desktop.js'), 'utf8');
  const en = fs.readFileSync(path.join(DESKTOP, '..', 'src', 'i18n', 'locales', 'en', 'desktop.js'), 'utf8');
  assert.match(zh, /'desktop\.dock\.title':/);
  assert.match(en, /'desktop\.dock\.title':/);
});

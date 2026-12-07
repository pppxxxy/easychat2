// 桌面交互形态（不是功能对齐，是「像桌面」）：结构守卫。
//
// 这一批的共同点：手机的交互形态在桌面不成立，桌面用桌面自己的做法，而不是照抄。
//   · 消息操作按钮：手机常驻（触摸没有悬停），桌面悬停显隐；
//   · 右键：手机没有右键，桌面有选区时要放行原生菜单；
//   · 消息列宽度：手机屏幕窄，桌面宽屏要封顶，否则一行 130 个汉字；
//   · 拖放文本：桌面对话框能选文本，拖放却只收图片/视频是自相矛盾；
//   · 「选择文本」是手机为触摸选不了文本做的，桌面文案要说人话。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP = path.resolve(HERE, '..');
const read = (...parts) => fs.readFileSync(path.join(DESKTOP, ...parts), 'utf8');

test('消息操作按钮悬停显隐：行容器与按钮都挂了 class，样式里有 hover/focus-within', () => {
  const list = read('src', 'provider', 'MessageList.jsx');
  assert.match(list, /className="ec-msg"/, '消息行容器要有 .ec-msg');

  const row = read('src', 'render', 'MessageRow.jsx');
  const count = (row.match(/className="ec-msg-actions"/g) || []).length;
  assert.equal(count, 3, `三个操作按钮（助手 ↻ / 助手 ⋯ / 用户 ⋯）都要挂 class，实际 ${count}`);

  const css = read('src', 'styles', 'render.css');
  assert.match(css, /\.ec-msg-actions\s*\{\s*opacity:\s*0;/);
  assert.match(css, /\.ec-msg:hover \.ec-msg-actions/);
  assert.match(css, /\.ec-msg:focus-within \.ec-msg-actions/, '键盘聚焦也要能看见按钮');
});

test('有文本选区时放行原生右键菜单（不再无条件劫持）', () => {
  const row = read('src', 'render', 'MessageRow.jsx');
  assert.match(row, /window\.getSelection/, '要读选区');
  assert.match(row, /if \(selection\.trim\(\)\) return;/, '有选区必须提前 return（不 preventDefault）');
  // 仍然保留无选区时的应用菜单。
  assert.match(row, /event\.preventDefault\(\);\s*onMenu\(message, \{ x: event\.clientX \+ 2/);
});

test('用户消息的 ⋯ 不再写死 -180 偏移（菜单自己按视口夹取）', () => {
  const row = read('src', 'render', 'MessageRow.jsx');
  assert.doesNotMatch(row, /rect\.left - 180/);
  const menu = read('src', 'render', 'MessageActionsMenu.jsx');
  assert.match(menu, /Math\.min\(Math\.max\(8, anchor\.x\), Math\.max\(8, window\.innerWidth - 220\)\)/);
});

test('消息列有宽度上限并居中（宽屏不拉成一行 130 个汉字）', () => {
  const pane = read('src', 'provider', 'ChatPane.jsx');
  assert.match(pane, /maxWidth: 1040, width: '100%', margin: '0 auto'/);
  // 滚动容器本身仍满宽（滚动条贴窗口右缘）。
  assert.match(pane, /ref=\{scrollRef\}[\s\S]{0,160}overflow: 'auto'/);
});

test('拖放支持文本文件（与「选文本文件」同一条链路）', () => {
  const hook = read('src', 'attachments', 'useDesktopAttachments.js');
  assert.match(hook, /isTextLike,/, '要引入共享层的文本判定');
  assert.match(hook, /const importDroppedText = useCallback/, '要有拖入文本的处理函数');
  assert.match(hook, /else if \(isTextLike\(file\.name, file\.type\)\) \{\s*await importDroppedText\(file, guard\);/);
  assert.match(hook, /MAX_TEXT_BYTES/, '拖入文本也要受文本大小上限约束');
  assert.match(hook, /decodeBytes\(new Uint8Array\(bytes\)\)/, '解码口径与选文件一致');
});

test('「选择文本」在桌面改成「复制原文（Markdown）」，词条双端齐全', () => {
  const menu = read('src', 'render', 'MessageActionsMenu.jsx');
  assert.match(menu, /label: t\('chat\.bubble\.copyRaw'\)/);
  assert.doesNotMatch(menu, /label: t\('chat\.bubble\.selectText'\)/);

  const zh = fs.readFileSync(path.join(DESKTOP, '..', 'src', 'i18n', 'locales', 'zh-CN', 'chat.js'), 'utf8');
  const en = fs.readFileSync(path.join(DESKTOP, '..', 'src', 'i18n', 'locales', 'en', 'chat.js'), 'utf8');
  assert.match(zh, /'chat\.bubble\.copyRaw':/);
  assert.match(en, /'chat\.bubble\.copyRaw':/);
});

test('对齐矩阵如实记录这两处（不写「已对齐」了事）', () => {
  const matrix = read('PARITY-MATRIX.md');
  assert.match(matrix, /选择文本[\s\S]{0,160}平台差异/, '选择文本应记为平台差异并说明原因');
  assert.match(matrix, /剪贴板导入[\s\S]{0,200}clipboard\.read/, '剪贴板导入要留下修正记录');
});

test('宽屏信息密度：扩展首页 / 书库 / 音乐用自适应网格，设置内容列封顶', () => {
  const grid = /gridTemplateColumns: 'repeat\(auto-fill, minmax\(\d+px, 1fr\)\)'/;
  assert.match(read('src', 'extension', 'ExtensionScreen.jsx'), grid, '扩展首页应是自适应网格');
  assert.match(read('src', 'extension', 'screens', 'BooksScreen.jsx'), grid, '书库应是自适应网格');
  assert.match(read('src', 'extension', 'screens', 'MusicScreen.jsx'), grid, '音乐应是自适应网格');
  // 设置页：内容列封顶并居中（滚动容器仍满宽）。
  const settings = read('src', 'settings', 'SettingsScreen.jsx');
  assert.match(settings, /maxWidth: 960, width: '100%', margin: '0 auto'/);
});

test('滚动条：全局细滚动条，颜色走主题变量', () => {
  const css = read('src', 'styles', 'render.css');
  assert.match(css, /scrollbar-width: thin;/);
  assert.match(css, /::-webkit-scrollbar-thumb/);
  assert.match(css, /var\(--ec-border/);
});

test('弹出菜单：menu/menuitem 语义 + 方向键导航，两个菜单都接上', () => {
  const helper = read('src', 'render', 'menuKeyboard.js');
  assert.match(helper, /role: 'menu'/, '容器要有 menu 语义');
  assert.match(helper, /role: 'menuitem'/, '条目要有 menuitem 语义');
  assert.match(helper, /autoFocus: index === 0/, '打开时焦点进第一项');
  for (const key of ['ArrowDown', 'ArrowUp', 'Home', 'End']) {
    assert.match(helper, new RegExp(`event\.key === '${key}'`), `缺少 ${key} 处理`);
  }
  // 循环：最后一项按 ↓ 回到第一项。
  assert.match(helper, /\(current \+ 1\) % items\.length/);

  for (const file of ['src/chat/ChatMoreMenu.jsx', 'src/render/MessageActionsMenu.jsx']) {
    const source = read(...file.split('/'));
    assert.match(source, /\{\.\.\.menuContainerProps\}/, `${file} 容器没接菜单属性`);
    assert.match(source, /\{\.\.\.menuItemProps\(index\)\}/, `${file} 条目没接菜单属性`);
  }
});

test('图片预览：滚轮缩放（非被动监听）、拖拽平移、双击复位、另存为按钮', () => {
  const media = read('src', 'render', 'MediaMessage.jsx');
  assert.match(media, /addEventListener\('wheel', onWheel, \{ passive: false \}\)/, '滚轮必须非被动才能 preventDefault');
  assert.match(media, /Math\.min\(4, Math\.max\(0\.5/, '缩放要有上下限');
  assert.match(media, /onMouseDown=\{onMouseDown\}/);
  assert.match(media, /onDoubleClick=\{event => \{ event\.stopPropagation\(\); reset\(\); \}\}/);
  assert.match(media, /onSave=\{onSaveImage \? \(\) => onSaveImage\(image\) : null\}/);
  assert.match(media, /t\('chat\.saveImage\.dialogTitle'\)/, '另存为按钮用既有词条');
});

test('另存为链路打通：ChatPane → MessageList → MessageRow → MediaMessage', () => {
  assert.match(read('src', 'provider', 'ChatPane.jsx'), /onSaveImage=\{saveImageAs\}/);
  assert.match(read('src', 'provider', 'MessageList.jsx'), /onSaveImage=\{onSaveImage\}/);
  assert.match(read('src', 'render', 'MessageRow.jsx'), /onSaveImage=\{onSaveImage\}/);
  assert.match(read('src', 'render', 'MediaMessage.jsx'), /onSaveImage = null/);
});

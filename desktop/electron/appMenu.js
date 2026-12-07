// 应用菜单栏（桌面原生预期）：文件 / 编辑 / 视图 / 帮助 + 快捷键。
//
// 现状问题：主进程根本没 import Menu —— Windows 上没有菜单栏，也没有 Ctrl +/- 缩放、
// Ctrl+Q 退出、编辑类加速器（剪切/复制/粘贴/全选）。桌面用户只能靠系统 DPI 缩放界面。
//
// 文案**不写在这里**：主进程没有 i18n provider（打包白名单不含 src/，不能引共享 i18n），
// 而界面文案必须走 i18n（lint 规则 local-i18n/no-hardcoded-chinese-text 也会拦）。
// 所以由渲染层用 desktop.menu.* 词条算好、经 app:setMenuLabels 传进来；
// 没传之前用英文占位（ASCII，不触发中文硬编码规则）。
//
// 模板构建是纯函数（零 Electron 依赖，可单测）；registerAppMenu 只负责把它交给 Electron。

const DEFAULT_LABELS = {
  file: 'File',
  edit: 'Edit',
  view: 'View',
  help: 'Help',
  openDataDir: 'Open data folder',
  quit: 'Quit',
  undo: 'Undo',
  redo: 'Redo',
  cut: 'Cut',
  copy: 'Copy',
  paste: 'Paste',
  selectAll: 'Select all',
  reload: 'Reload',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  zoomReset: 'Actual size',
  devtools: 'Toggle developer tools',
  about: 'About EasyChat2',
};

/** 渲染层传来的 labels 盖在英文占位上；缺项/空串回落占位，菜单不会出现空白项。 */
export function resolveLabels(labels) {
  const merged = { ...DEFAULT_LABELS };
  if (labels && typeof labels === 'object') {
    for (const [key, value] of Object.entries(labels)) {
      if (key in merged && typeof value === 'string' && value.trim()) merged[key] = value;
    }
  }
  return merged;
}

/**
 * 构建菜单模板。
 * @param {object} options
 * @param {object} [options.labels] 渲染层算好的文案（见 resolveLabels）
 * @param {object} options.actions { quit, openDataDir, reload, zoomIn, zoomOut, zoomReset, toggleDevTools, about }
 */
export function buildMenuTemplate({ labels = null, actions = {} } = {}) {
  const t = resolveLabels(labels);
  const call = (name) => () => {
    const fn = actions[name];
    if (typeof fn === 'function') fn();
  };
  return [
    {
      label: t.file,
      submenu: [
        { label: t.openDataDir, click: call('openDataDir') },
        { type: 'separator' },
        { label: t.quit, accelerator: 'CmdOrCtrl+Q', click: call('quit') },
      ],
    },
    {
      label: t.edit,
      submenu: [
        { label: t.undo, role: 'undo' },
        { label: t.redo, role: 'redo' },
        { type: 'separator' },
        { label: t.cut, role: 'cut' },
        { label: t.copy, role: 'copy' },
        { label: t.paste, role: 'paste' },
        { label: t.selectAll, role: 'selectAll' },
      ],
    },
    {
      label: t.view,
      submenu: [
        { label: t.reload, accelerator: 'CmdOrCtrl+R', click: call('reload') },
        { type: 'separator' },
        { label: t.zoomIn, accelerator: 'CmdOrCtrl+Plus', click: call('zoomIn') },
        { label: t.zoomOut, accelerator: 'CmdOrCtrl+-', click: call('zoomOut') },
        { label: t.zoomReset, accelerator: 'CmdOrCtrl+0', click: call('zoomReset') },
        { type: 'separator' },
        { label: t.devtools, accelerator: 'CmdOrCtrl+Shift+I', click: call('toggleDevTools') },
      ],
    },
    {
      label: t.help,
      submenu: [{ label: t.about, click: call('about') }],
    },
  ];
}

/** 可编辑区域（输入框/文本域）的右键菜单：桌面用户在输入框里右键就该能剪切粘贴。 */
export function buildEditableContextMenu(labels = null) {
  const t = resolveLabels(labels);
  return [
    { label: t.undo, role: 'undo' },
    { label: t.redo, role: 'redo' },
    { type: 'separator' },
    { label: t.cut, role: 'cut' },
    { label: t.copy, role: 'copy' },
    { label: t.paste, role: 'paste' },
    { label: t.selectAll, role: 'selectAll' },
  ];
}

/**
 * 装上菜单栏。Electron 的 Menu 由调用方注入（保持本模块零 Electron 依赖）。
 * @returns {{ rebuild: (labels?: object) => void, getLabels: () => object }}
 */
export function registerAppMenu({ Menu, actions = {}, labels = null } = {}) {
  let currentLabels = labels;
  const rebuild = (nextLabels) => {
    if (nextLabels && typeof nextLabels === 'object') currentLabels = nextLabels;
    if (!Menu || typeof Menu.setApplicationMenu !== 'function') return;
    Menu.setApplicationMenu(Menu.buildFromTemplate(buildMenuTemplate({
      labels: currentLabels,
      actions,
    })));
  };
  rebuild(currentLabels);
  return { rebuild, getLabels: () => currentLabels };
}

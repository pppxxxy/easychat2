// i18n 词条 · desktopMenu 域（zh-CN 基准）。聚合入口见 ../zh-CN.js。
//
// 桌面应用菜单栏（文件/编辑/视图/帮助）的文案。菜单由**主进程**构建，而主进程没有
// i18n provider（打包白名单不含 src/，不能引共享 i18n），所以由渲染层用这些词条
// 算好文案、经 app:setMenuLabels 传给主进程——主进程里不写任何中文字面量。
export const desktopMenu = {
  'desktop.menu.file': '文件',
  'desktop.menu.edit': '编辑',
  'desktop.menu.view': '视图',
  'desktop.menu.help': '帮助',
  'desktop.menu.openDataDir': '打开数据目录',
  'desktop.menu.quit': '退出',
  'desktop.menu.undo': '撤销',
  'desktop.menu.redo': '重做',
  'desktop.menu.cut': '剪切',
  'desktop.menu.copy': '复制',
  'desktop.menu.paste': '粘贴',
  'desktop.menu.selectAll': '全选',
  'desktop.menu.reload': '重新载入',
  'desktop.menu.zoomIn': '放大',
  'desktop.menu.zoomOut': '缩小',
  'desktop.menu.zoomReset': '实际大小',
  'desktop.menu.devtools': '切换开发者工具',
  'desktop.menu.about': '关于 EasyChat2',
};

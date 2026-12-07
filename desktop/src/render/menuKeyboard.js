// 弹出菜单的键盘导航（桌面）：上下方向键循环、Home/End 跳首尾。
//
// 为什么需要：ChatMoreMenu（十几项）与 MessageActionsMenu 此前都是普通 button 堆叠——
// 没有 role="menu"/menuitem、没有方向键、打开后焦点也不进菜单。桌面上用键盘的人
// 只能 Tab 一个个跳（而且焦点还可能跑到菜单外）。
//
// 做成纯函数而不是 hook：两个菜单都在早退之后才算出条目，hook 拿不到条目数；
// 这里直接从容器 DOM 里查 `[role="menuitem"]`，不依赖条目数量。
export function menuKeyDown(event) {
  const container = event.currentTarget;
  if (!container || typeof container.querySelectorAll !== 'function') return;
  const items = Array.from(container.querySelectorAll('[role="menuitem"]'))
    .filter(node => !node.disabled);
  if (items.length === 0) return;

  const current = items.indexOf(document.activeElement);
  let next = -1;
  if (event.key === 'ArrowDown') next = current < 0 ? 0 : (current + 1) % items.length;
  else if (event.key === 'ArrowUp') next = current <= 0 ? items.length - 1 : current - 1;
  else if (event.key === 'Home') next = 0;
  else if (event.key === 'End') next = items.length - 1;
  if (next < 0) return;

  event.preventDefault();
  event.stopPropagation();
  items[next].focus();
}

/** 容器属性：菜单语义 + 键盘导航。 */
export const menuContainerProps = {
  role: 'menu',
  onKeyDown: menuKeyDown,
};

/** 条目属性：menuitem 语义；第一项 autoFocus（菜单挂载时焦点就进菜单）。 */
export function menuItemProps(index) {
  return {
    role: 'menuitem',
    tabIndex: -1,
    autoFocus: index === 0,
  };
}

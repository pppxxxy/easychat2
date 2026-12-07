// 模态面板的桌面行为：Esc 关闭 + 打开时焦点进面板 + 关闭后焦点还原 + 对话框语义。
//
// 为什么单独抽一个 hook：桌面上有十几个「遮罩 + 居中卡片」的面板，此前全部只有
// 点遮罩/点 × 才能关，键盘完全够不着（Esc 无效、Tab 会跑到背景、读屏不知道这是对话框）。
// 手机是触摸，没有这些概念，所以照抄过来在桌面上就是「假对话框」。
//
// 用法：
//   const dialog = useDialog({ open, onClose });
//   if (!open) return null;              // hook 必须在早退之前调用
//   return (
//     <div role="presentation" onClick={onClose} style={{ /* 遮罩 */ }}>
//       <div {...dialog.cardProps} onClick={event => event.stopPropagation()} style={{ /* 卡片 */ }}>
//
// 栈与 Alert 的关系：
//   · 面板叠面板时，Esc 只关最上面那层（不会一次关两层）；
//   · 应用内 Alert（AlertHost）永远在最上面：它在时这里不抢 Esc，交给 AlertHost。
import { useEffect, useRef } from 'react';

import { getCurrentAlert } from '../platform/alert.js';

// 当前打开着的对话框栈（只存本模块发放的 id）。
const openStack = [];
let sequence = 0;

export default function useDialog({ open = true, onClose = null } = {}) {
  const ref = useRef(null);
  const idRef = useRef(0);
  if (!idRef.current) idRef.current = (sequence += 1);
  // onClose 往往是内联箭头函数，每次渲染都变；用 ref 转发，effect 只依赖 open。
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return undefined;
    const id = idRef.current;
    openStack.push(id);

    const previous = typeof document !== 'undefined' ? document.activeElement : null;
    const node = ref.current;
    if (node && typeof node.focus === 'function') {
      const focusable = node.querySelector(
        'input:not([disabled]), textarea:not([disabled]), select:not([disabled]),'
        + ' button:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      const target = focusable || node;
      if (typeof target.focus === 'function') target.focus();
    }

    const onKeyDown = event => {
      if (event.key !== 'Escape') return;
      if (openStack[openStack.length - 1] !== id) return; // 只关最上面那层
      if (getCurrentAlert()) return; // Alert 在最上面：让它自己处理
      event.preventDefault();
      event.stopPropagation();
      if (typeof onCloseRef.current === 'function') onCloseRef.current();
    };
    window.addEventListener('keydown', onKeyDown, true);

    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      const index = openStack.lastIndexOf(id);
      if (index >= 0) openStack.splice(index, 1);
      if (previous && typeof previous.focus === 'function' && document.contains(previous)) {
        previous.focus();
      }
    };
  }, [open]);

  return {
    dialogRef: ref,
    // 展开到卡片容器上：语义 + 可聚焦（面板里没有可聚焦控件时焦点落在容器上）。
    cardProps: { ref, role: 'dialog', 'aria-modal': 'true', tabIndex: -1 },
  };
}

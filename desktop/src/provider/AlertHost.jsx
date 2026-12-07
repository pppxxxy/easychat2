// 应用内 Alert 宿主（共享层 Alert.alert 的落点；桌面无原生弹窗）。
//
// 键盘可达是桌面的硬要求：共享层 80+ 处 Alert.alert 全部落在这里，而此前焦点留在
// 背景里、Tab 会走到背景元素、Esc/Enter 都不响应——在桌面上它就是个「假对话框」。
// 这里一次改好，调用点一行不用动：
//   · role="dialog" + aria-modal，标题/正文用 aria-labelledby / aria-describedby 关联；
//   · 打开时焦点移到默认按钮（第一个非 cancel），Enter 由浏览器原生触发它；
//   · Esc = 取消按钮；只有一个按钮时就是它；多按钮且没有取消项则**不动作**
//     （避免 Esc 误触「删除」这类破坏性按钮）；
//   · Tab / Shift+Tab 在按钮间循环（焦点陷阱），关闭后焦点还给打开前的元素。
import { useEffect, useMemo, useRef, useState } from 'react';

import { resolveAlert, subscribeAlert } from '../platform/alert.js';

const TITLE_ID = 'ec-alert-title';
const MESSAGE_ID = 'ec-alert-message';

export default function AlertHost({ palette, fonts }) {
  const [alert, setAlert] = useState(null);
  const dialogRef = useRef(null);
  const buttonRefs = useRef([]);
  const restoreRef = useRef(null);

  useEffect(() => subscribeAlert(setAlert), []);

  const buttons = alert?.buttons || [];
  // 默认按钮：第一个非 cancel；只有一个按钮时就是它（纯提示框，Enter/Esc 都关掉它）。
  const defaultIndex = useMemo(() => {
    const index = buttons.findIndex(button => button.style !== 'cancel');
    if (index >= 0) return index;
    return buttons.length === 1 ? 0 : -1;
  }, [buttons]);
  const cancelIndex = useMemo(
    () => buttons.findIndex(button => button.style === 'cancel'),
    [buttons],
  );

  useEffect(() => {
    if (!alert) return undefined;
    const previous = typeof document !== 'undefined' ? document.activeElement : null;
    restoreRef.current = previous;
    const target = buttonRefs.current[defaultIndex] || dialogRef.current;
    if (target && typeof target.focus === 'function') target.focus();
    return () => {
      const restore = restoreRef.current;
      if (restore && typeof restore.focus === 'function' && document.contains(restore)) restore.focus();
    };
  }, [alert, defaultIndex]);

  if (!alert) return null;

  const handleKeyDown = event => {
    if (event.key === 'Escape') {
      const index = cancelIndex >= 0 ? cancelIndex : (buttons.length === 1 ? 0 : -1);
      if (index < 0) return;
      event.preventDefault();
      event.stopPropagation();
      resolveAlert(index);
      return;
    }
    if (event.key !== 'Tab') return;
    const focusables = buttonRefs.current.filter(Boolean);
    if (focusables.length === 0) return;
    const current = focusables.indexOf(document.activeElement);
    const nextIndex = event.shiftKey
      ? (current <= 0 ? focusables.length - 1 : current - 1)
      : (current === focusables.length - 1 ? 0 : current + 1);
    event.preventDefault();
    focusables[nextIndex].focus();
  };

  return (
    <div
      onKeyDown={handleKeyDown}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0,0,0,0.55)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        // Alert 必须压在所有弹层之上（公告 60 / 导入遮罩 70 可能先打开）。
        zIndex: 100,
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={alert.title ? TITLE_ID : undefined}
        aria-describedby={alert.message ? MESSAGE_ID : undefined}
        tabIndex={-1}
        style={{
          width: 'min(440px, 90vw)',
          background: palette.surface,
          border: `1px solid ${palette.divider}`,
          borderRadius: 12,
          padding: 20,
          color: palette.text,
          outline: 'none',
        }}
      >
        {alert.title ? (
          <div id={TITLE_ID} style={{ fontWeight: 800, fontSize: fonts.scaled(15), marginBottom: 8 }}>
            {alert.title}
          </div>
        ) : null}
        {alert.message ? (
          <div
            id={MESSAGE_ID}
            style={{ color: palette.textMuted, fontSize: fonts.scaled(13), lineHeight: 1.6, whiteSpace: 'pre-wrap' }}
          >
            {alert.message}
          </div>
        ) : null}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
          {buttons.map((button, index) => (
            <button
              key={`${button.text}-${index}`}
              ref={node => { buttonRefs.current[index] = node; }}
              type="button"
              onClick={() => resolveAlert(index)}
              style={{
                background: button.style === 'cancel' ? 'transparent' : palette.primary,
                color: button.style === 'cancel' ? palette.textMuted : palette.primaryContrast,
                border: button.style === 'cancel' ? `1px solid ${palette.divider}` : 'none',
                borderRadius: 8,
                padding: '8px 14px',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              {button.text}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

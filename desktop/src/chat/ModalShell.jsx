// 模态外壳（桌面）：遮罩 + 居中卡片 + Esc/焦点/对话框语义；`inline` 时不画遮罩，
// 直接把内容交给宿主（用于右栏可停靠面板）。
//
// 为什么要共用一个：统计 / 总结 / 导出 / 语音 / 模型这几个面板此前各自写一遍
// 「fixed 遮罩 + 居中卡片」，既重复又没法内嵌——右栏要停靠它们时只能重写。
// 现在外壳只有一处：模态形态与内嵌形态共用同一份内容与同一套行为。
import useDialog from '../provider/useDialog.js';

export default function ModalShell({
  open,
  onClose,
  // 内嵌形态：不画遮罩、不抢焦点、不响应 Esc（Esc 由右栏自己处理），
  // 面板内容直接铺在宿主给的宽度里。
  inline = false,
  width = 560,
  maxHeight = '86vh',
  zIndex = 50,
  background = 'rgba(0,0,0,0.55)',
  padding = 24,
  // 无标题的面板用它给读屏一个名字（卡片上挂 aria-label）。
  label = '',
  children,
}) {
  const dialog = useDialog({ open: open && !inline, onClose });
  if (!open) return null;
  if (inline) return <div style={{ minWidth: 0 }}>{children}</div>;
  return (
    <div
      role="presentation"
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex,
        background,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding,
      }}
    >
      <div
        {...dialog.cardProps}
        aria-label={label || undefined}
        onClick={event => event.stopPropagation()}
        style={{ width: `min(${width}px, 94vw)`, maxHeight, overflow: 'auto' }}
      >
        {children}
      </div>
    </div>
  );
}

// 通用弹层外壳（桌面）：居中卡片 + 点击遮罩关闭。
//
// ChatPane 里多个面板只需「一个遮罩 + 一张卡片 + 关闭」，内联写会各占十几行；
// 抽出来后宿主只保留一行挂载。（设置页的 Card 是内容卡，不是弹层，故意不复用。）
//
// 实现委托给 ModalShell：遮罩 / 卡片 / Esc / 焦点只有一处实现，inline（内嵌到右栏）
// 形态也由它提供。
import ModalShell from './ModalShell.jsx';

export default function PanelShell({ open, onClose, width = 560, inline = false, children }) {
  return (
    <ModalShell open={open} onClose={onClose} width={width} inline={inline}>
      {children}
    </ModalShell>
  );
}

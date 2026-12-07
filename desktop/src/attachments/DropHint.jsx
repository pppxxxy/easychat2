// 拖放提示（桌面）：把文件拖进聊天区时的整屏虚线框。
//
// 从 ChatPane 外提：纯展示、无状态，而 ChatPane 贴着 800 行棘轮。
export default function DropHint({ palette, fonts, label }) {
  return (
    <div style={{
      position: 'absolute',
      inset: 10,
      zIndex: 5,
      border: `2px dashed ${palette.primary}`,
      borderRadius: 14,
      background: 'rgba(0,0,0,0.35)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      pointerEvents: 'none',
      color: palette.text,
      fontSize: fonts.scaled(15),
      fontWeight: 700,
    }}
    >
      {label}
    </div>
  );
}

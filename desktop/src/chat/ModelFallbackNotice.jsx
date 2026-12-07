// 模型回退提示条（桌面）：请求被换成备用模型时给一行说明，避免用户以为「模型变了」。
//
// 从 ChatPane 外提：纯展示。
export default function ModelFallbackNotice({ notice, palette, fonts }) {
  if (!notice) return null;
  return (
    <div style={{ padding: '4px 20px', color: palette.textMuted, fontSize: fonts.scaled(12) }}>
      {String(notice.text || notice.model || '')}
    </div>
  );
}

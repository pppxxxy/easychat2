// 引用预览条（桌面）：输入区上方显示「正在引用谁的那句话」，可一键取消。
//
// 从 ChatPane 外提：纯展示，状态（quoteTarget）在宿主。
export default function QuotePreview({ quoteTarget, onClear, palette, fonts, t }) {
  if (!quoteTarget) return null;
  return (
    <div style={{
      display: 'flex',
      alignItems: 'center',
      gap: 8,
      margin: '8px 12px 0',
      padding: '6px 10px',
      borderLeft: `3px solid ${palette.primaryMuted || palette.primary}`,
      borderRadius: '0 8px 8px 0',
      background: palette.surfaceAlt,
    }}
    >
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ fontSize: fonts.scaled(11), fontWeight: 700, color: palette.textMuted }}>
          {quoteTarget.name || t('chat.bubble.quoteOriginal')}
        </div>
        <div style={{
          fontSize: fonts.scaled(11),
          color: palette.textMuted,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
        >
          {String(quoteTarget.text || '')}
        </div>
      </div>
      <button
        type="button"
        onClick={onClear}
        title={t('chat.attach.close')}
        style={{
          background: 'transparent',
          border: 'none',
          color: palette.textMuted,
          cursor: 'pointer',
          fontSize: 14,
          padding: '0 4px',
        }}
      >
        ×
      </button>
    </div>
  );
}

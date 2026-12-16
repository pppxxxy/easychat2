// 聊天设置面板（桌面）：对应手机 chat/ChatSettingsModal.js。
//
// 手机这一层把四件事放一起：系统设置入口、编辑角色/群聊、「压缩当前会话」、
// 以及按本次真实请求分段的上下文占用明细（P2-7）。
// 桌面此前把这四项拆散或缺失：压缩只在占用条达到提示线时才出现、明细数据
// （useChatSend 的 contextBreakdown）算了却没有任何渲染处。
import { useTranslation } from '../../../src/i18n/I18nContext.js';
import { formatTokenCount } from './usageView.js';
import ModalShell from './ModalShell.jsx';

export default function ChatSettingsPanel({
  open,
  onClose,
  chat,
  compact,
  usage,
  isGroup = false,
  onOpenSystemSettings = null,
  onEditRole = null,
  palette,
  fonts,
  inline = false,
}) {
  const { t } = useTranslation();
  if (!open) return null;
  const breakdown = chat && chat.contextBreakdown;
  const segments = breakdown && Array.isArray(breakdown.segments) ? breakdown.segments : [];
  const total = breakdown && Number(breakdown.total) > 0 ? Number(breakdown.total) : 0;
  const sizeText = usage && usage.window > 0
    ? `${formatTokenCount(usage.tokens)} / ${formatTokenCount(usage.window)}`
    : '—';

  const row = (key, label, onClick, disabled = false) => (
    <button
      key={key}
      type="button"
      onClick={onClick}
      disabled={disabled}
      style={{
        textAlign: 'left',
        background: 'transparent',
        color: disabled ? palette.textFaint : palette.text,
        border: `1px solid ${palette.divider}`,
        borderRadius: 8,
        padding: '8px 10px',
        fontSize: fonts.scaled(12),
        cursor: disabled ? 'default' : 'pointer',
      }}
    >
      {label}
    </button>
  );

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      inline={inline}
      width={480}
      maxHeight="82vh"
      zIndex={55}
      background="rgba(0,0,0,0.5)"
      label={t('chat.settings.title')}
    >
      <div style={{
        background: palette.surface,
        color: palette.text,
        border: `1px solid ${palette.divider}`,
        borderRadius: 14,
        padding: 18,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      }}
      >
        <div style={{ fontSize: fonts.scaled(14), fontWeight: 700 }}>
          {t('chat.settings.title')}
        </div>
        {typeof onOpenSystemSettings === 'function'
          ? row('system', t('chat.settings.system'), () => { onClose(); onOpenSystemSettings(); })
          : null}
        {typeof onEditRole === 'function'
          ? row('edit', isGroup ? t('chat.editGroup') : t('chat.editCharacter'), () => { onClose(); onEditRole(); })
          : null}
        {row(
          'compact',
          compact && compact.compactBusy
            ? t('chat.settings.compactBusy')
            : t('chat.settings.compact', { size: sizeText }),
          () => { if (compact && !compact.compactBusy) compact.compact({}); },
          !compact || compact.compactBusy
        )}
        <div style={{
          border: `1px solid ${palette.divider}`,
          borderRadius: 8,
          padding: '8px 10px',
          display: 'flex',
          flexDirection: 'column',
          gap: 4,
        }}
        >
          <strong style={{ fontSize: fonts.scaled(12) }}>{t('chat.context.title')}</strong>
          {segments.length === 0 ? (
            <div style={{ fontSize: fonts.scaled(10), color: palette.textFaint }}>
              {t('chat.context.empty')}
            </div>
          ) : segments.map(item => (
            <div key={item.key} style={{ fontSize: fonts.scaled(11), color: palette.textMuted }}>
              {t('chat.context.line', {
                label: t(`chat.context.segment.${item.key}`),
                tokens: item.tokens,
                percent: Math.round((total > 0 ? item.tokens / total : 0) * 100),
              })}
            </div>
          ))}
          {segments.length > 0 ? (
            <div style={{ fontSize: fonts.scaled(10), color: palette.textFaint, lineHeight: 1.6 }}>
              {t('chat.context.note')}
            </div>
          ) : null}
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button
            type="button"
            onClick={onClose}
            style={{
              background: palette.primary,
              color: palette.primaryContrast,
              border: 'none',
              borderRadius: 8,
              padding: '6px 14px',
              fontSize: fonts.scaled(12),
              cursor: 'pointer',
            }}
          >
            {t('common.close')}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}

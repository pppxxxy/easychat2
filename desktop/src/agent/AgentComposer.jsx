// Agent composer: multiline input, Enter to send, Stop while running.
import { useTranslation } from '../../../src/i18n/I18nContext.js';

export default function AgentComposer({
  value,
  onChange,
  onSend,
  onStop,
  running,
  disabled,
  modelName,
  permissionLabel,
  palette,
  fonts,
}) {
  const { t } = useTranslation();
  const canSend = !disabled && !running && String(value || '').trim().length > 0;

  const handleKeyDown = event => {
    if (event.key !== 'Enter' || event.shiftKey) return;
    if (event.nativeEvent && event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (canSend) onSend();
  };

  return (
    <div style={{
      borderTop: `1px solid ${palette.divider}`,
      padding: '10px 20px 14px',
      background: palette.surface,
      flex: 'none',
    }}
    >
      <div style={{
        maxWidth: 1080,
        margin: '0 auto',
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
      }}
      >
        <div style={{
          display: 'flex',
          alignItems: 'flex-end',
          gap: 10,
          border: `1px solid ${palette.divider}`,
          borderRadius: 12,
          background: palette.surfaceAlt,
          padding: '8px 10px',
        }}
        >
          <textarea
            value={value}
            onChange={event => onChange(event.target.value)}
            onKeyDown={handleKeyDown}
            rows={2}
            placeholder={t('desktop.agent.composer.placeholder')}
            style={{
              flex: 1,
              minHeight: 44,
              maxHeight: 220,
              resize: 'vertical',
              background: 'transparent',
              border: 'none',
              outline: 'none',
              color: palette.text,
              fontSize: fonts.scaled(13),
              lineHeight: 1.55,
              fontFamily: 'inherit',
            }}
          />
          {running ? (
            <button
              type="button"
              onClick={onStop}
              title={t('desktop.agent.composer.stop')}
              style={{
                background: palette.danger || '#e5484d',
                color: '#fff',
                border: 'none',
                borderRadius: 8,
                padding: '7px 14px',
                cursor: 'pointer',
                fontSize: fonts.scaled(12),
                fontWeight: 700,
                flex: 'none',
              }}
            >
              ■ {t('desktop.agent.composer.stop')}
            </button>
          ) : (
            <button
              type="button"
              onClick={onSend}
              disabled={!canSend}
              title={t('desktop.agent.composer.send')}
              style={{
                background: canSend ? palette.primary : palette.divider,
                color: canSend ? palette.primaryContrast : palette.textFaint,
                border: 'none',
                borderRadius: 8,
                padding: '7px 14px',
                cursor: canSend ? 'pointer' : 'default',
                fontSize: fonts.scaled(12),
                fontWeight: 700,
                flex: 'none',
              }}
            >
              {t('desktop.agent.composer.send')}
            </button>
          )}
        </div>
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          gap: 8,
          fontSize: fonts.scaled(10.5),
          color: palette.textFaint,
        }}
        >
          <span>{t('desktop.agent.composer.hint')}</span>
          <span>{[permissionLabel, modelName].filter(Boolean).join(' · ')}</span>
        </div>
      </div>
    </div>
  );
}

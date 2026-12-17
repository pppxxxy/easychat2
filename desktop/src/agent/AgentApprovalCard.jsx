// Inline approval prompt shown above the agent composer while a tool waits for permission.
import { useTranslation } from '../../../src/i18n/I18nContext.js';

const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

export default function AgentApprovalCard({ request, palette, fonts, onRespond }) {
  const { t } = useTranslation();
  if (!request) return null;
  const preview = request.preview && typeof request.preview === 'object' ? request.preview : null;
  const args = request.args && typeof request.args === 'object' ? request.args : {};
  const command = preview && preview.command ? String(preview.command) : (args.command || args.code || '');
  const title = (preview && preview.title) || request.description || request.toolName;
  return (
    <div style={{
      border: `1px solid ${palette.primaryMuted || palette.primary}`,
      borderRadius: 12,
      background: palette.surface,
      padding: '12px 14px',
      display: 'flex',
      flexDirection: 'column',
      gap: 8,
      marginBottom: 8,
      flex: 'none',
    }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ fontSize: 15 }}>🛡</span>
        <strong style={{ fontSize: fonts.scaled(13) }}>
          {t('desktop.agent.approval.title', { tool: request.toolName })}
        </strong>
      </div>
      <div style={{ fontSize: fonts.scaled(12), color: palette.textMuted, lineHeight: 1.5 }}>
        {title}
      </div>
      {command ? (
        <pre style={{
          margin: 0,
          padding: '8px 10px',
          background: palette.surfaceAlt,
          borderRadius: 8,
          color: palette.text,
          fontSize: fonts.scaled(11),
          fontFamily: MONO,
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
          maxHeight: 140,
          overflow: 'auto',
        }}
        >
          {command}
        </pre>
      ) : (
        <pre style={{
          margin: 0,
          padding: '8px 10px',
          background: palette.surfaceAlt,
          borderRadius: 8,
          color: palette.textMuted,
          fontSize: fonts.scaled(11),
          fontFamily: MONO,
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
          maxHeight: 120,
          overflow: 'auto',
        }}
        >
          {JSON.stringify(args, null, 2)}
        </pre>
      )}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
        <button
          type="button"
          onClick={() => onRespond('deny')}
          style={{
            background: 'transparent',
            color: palette.textMuted,
            border: `1px solid ${palette.divider}`,
            borderRadius: 8,
            padding: '6px 12px',
            cursor: 'pointer',
            fontSize: fonts.scaled(12),
          }}
        >
          {t('desktop.agent.approval.deny')}
        </button>
        <button
          type="button"
          onClick={() => onRespond('allow-once')}
          style={{
            background: palette.primary,
            color: palette.primaryContrast,
            border: 'none',
            borderRadius: 8,
            padding: '6px 12px',
            cursor: 'pointer',
            fontSize: fonts.scaled(12),
            fontWeight: 700,
          }}
        >
          {t('desktop.agent.approval.once')}
        </button>
        <button
          type="button"
          onClick={() => onRespond('allow-session')}
          style={{
            background: 'transparent',
            color: palette.text,
            border: `1px solid ${palette.primaryMuted || palette.primary}`,
            borderRadius: 8,
            padding: '6px 12px',
            cursor: 'pointer',
            fontSize: fonts.scaled(12),
          }}
        >
          {t('desktop.agent.approval.session')}
        </button>
      </div>
    </div>
  );
}

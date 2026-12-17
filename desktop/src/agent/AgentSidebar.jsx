// Left sidebar of the agent workspace: workspace picker, permission controls and sessions.
import { useTranslation } from '../../../src/i18n/I18nContext.js';
import { Alert } from '../platform/alert.js';
import { Select } from '../settings/ui.jsx';
import { APPROVAL_POLICIES, PERMISSION_PRESETS } from './constants.js';
import { formatTimestamp } from './agentView.js';

function baseName(value) {
  const raw = String(value || '').replace(/[\\/]+$/, '');
  if (!raw) return '';
  const parts = raw.split(/[\\/]/);
  return parts[parts.length - 1] || raw;
}

export default function AgentSidebar({
  settings,
  sessions,
  session,
  running,
  modelName,
  palette,
  fonts,
  onNew,
  onSelect,
  onDelete,
  onPickWorkspace,
  onUpdateSettings,
}) {
  const { t } = useTranslation();
  const activeId = session ? session.id : '';
  const workspaceName = baseName(settings.workspaceRoot) || t('desktop.agent.workspace.none');

  const confirmDelete = entry => {
    Alert.alert(
      t('desktop.agent.session.deleteTitle'),
      t('desktop.agent.session.deleteBody', { title: entry.title || t('desktop.agent.untitled') }),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('common.delete'),
          style: 'destructive',
          onPress: () => onDelete(entry.id),
        },
      ]
    );
  };

  return (
    <aside style={{
      width: 248,
      flex: 'none',
      borderRight: `1px solid ${palette.divider}`,
      background: palette.surface,
      display: 'flex',
      flexDirection: 'column',
      minHeight: 0,
    }}
    >
      <div style={{ padding: '12px 12px 8px', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <strong style={{ fontSize: fonts.scaled(15) }}>{t('desktop.agent.title')}</strong>
          <button
            type="button"
            onClick={onNew}
            disabled={running}
            title={t('desktop.agent.session.new')}
            style={{
              background: palette.primary,
              color: palette.primaryContrast,
              border: 'none',
              borderRadius: 8,
              padding: '4px 10px',
              cursor: running ? 'default' : 'pointer',
              fontSize: fonts.scaled(12),
              fontWeight: 700,
              opacity: running ? 0.5 : 1,
            }}
          >
            + {t('desktop.agent.session.newShort')}
          </button>
        </div>
        <div style={{
          border: `1px solid ${palette.divider}`,
          borderRadius: 10,
          padding: '8px 10px',
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          background: palette.surfaceAlt,
        }}
        >
          <div style={{ fontSize: fonts.scaled(10.5), color: palette.textFaint, textTransform: 'uppercase', letterSpacing: 0.4 }}>
            {t('desktop.agent.workspace.label')}
          </div>
          <div
            title={settings.workspaceRoot}
            style={{
              fontSize: fonts.scaled(12),
              color: palette.text,
              fontWeight: 600,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            📁 {workspaceName}
          </div>
          <button
            type="button"
            onClick={onPickWorkspace}
            disabled={running}
            style={{
              background: 'transparent',
              color: palette.primaryMuted || palette.primary,
              border: `1px solid ${palette.divider}`,
              borderRadius: 8,
              padding: '4px 8px',
              cursor: running ? 'default' : 'pointer',
              fontSize: fonts.scaled(11),
              textAlign: 'center',
            }}
          >
            {t('desktop.agent.workspace.change')}
          </button>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div style={{ fontSize: fonts.scaled(10.5), color: palette.textFaint }}>{t('desktop.agent.permission.label')}</div>
          <Select
            value={settings.permission}
            onChange={value => onUpdateSettings({ permission: value })}
            palette={palette}
            fonts={fonts}
            disabled={running}
            options={PERMISSION_PRESETS.map(item => ({ value: item.id, label: t(item.labelKey) }))}
          />
          <div style={{ fontSize: fonts.scaled(10), color: palette.textFaint, lineHeight: 1.5 }}>
            {t((PERMISSION_PRESETS.find(item => item.id === settings.permission) || PERMISSION_PRESETS[1]).descKey)}
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div style={{ fontSize: fonts.scaled(10.5), color: palette.textFaint }}>{t('desktop.agent.approval.label')}</div>
          <Select
            value={settings.approval}
            onChange={value => onUpdateSettings({ approval: value })}
            palette={palette}
            fonts={fonts}
            disabled={running}
            options={APPROVAL_POLICIES.map(item => ({ value: item.id, label: t(item.labelKey) }))}
          />
        </div>
      </div>
      <div style={{
        padding: '6px 12px',
        fontSize: fonts.scaled(10.5),
        color: palette.textFaint,
        borderTop: `1px solid ${palette.divider}`,
      }}
      >
        {t('desktop.agent.session.list')}
      </div>
      <div style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: '0 8px 8px', display: 'flex', flexDirection: 'column', gap: 2 }}>
        {sessions.length === 0 ? (
          <div style={{ padding: '10px 6px', fontSize: fonts.scaled(11.5), color: palette.textFaint }}>
            {t('desktop.agent.session.empty')}
          </div>
        ) : sessions.map(entry => {
          const active = entry.id === activeId;
          return (
            <div
              key={entry.id}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 4,
                borderRadius: 8,
                background: active ? palette.surfaceAlt : 'transparent',
                border: `1px solid ${active ? palette.primaryMuted || palette.primary : 'transparent'}`,
              }}
            >
              <button
                type="button"
                onClick={() => onSelect(entry.id)}
                disabled={running}
                style={{
                  flex: 1,
                  minWidth: 0,
                  textAlign: 'left',
                  background: 'transparent',
                  border: 'none',
                  color: palette.text,
                  padding: '7px 8px',
                  cursor: running ? 'default' : 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 2,
                }}
              >
                <span style={{
                  fontSize: fonts.scaled(12),
                  fontWeight: active ? 700 : 500,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
                >
                  {entry.title || t('desktop.agent.untitled')}
                </span>
                <span style={{ fontSize: fonts.scaled(10), color: palette.textFaint }}>
                  {formatTimestamp(entry.updatedAt || entry.createdAt)} · {entry.eventCount || 0}
                </span>
              </button>
              <button
                type="button"
                onClick={() => confirmDelete(entry)}
                disabled={running}
                title={t('common.delete')}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: palette.textFaint,
                  cursor: running ? 'default' : 'pointer',
                  padding: '4px 6px',
                  fontSize: 13,
                  flex: 'none',
                }}
              >
                ×
              </button>
            </div>
          );
        })}
      </div>
      <div style={{
        padding: '8px 12px',
        borderTop: `1px solid ${palette.divider}`,
        fontSize: fonts.scaled(10.5),
        color: palette.textFaint,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      }}
      >
        {modelName ? `🧠 ${modelName}` : t('desktop.agent.model.none')}
      </div>
    </aside>
  );
}

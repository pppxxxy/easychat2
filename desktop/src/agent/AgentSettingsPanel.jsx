// Right-panel agent settings: workspace, rounds, MCP servers, skills, AGENTS.md preview.
import { useEffect, useState } from 'react';

import { useTranslation } from '../../../src/i18n/I18nContext.js';

export default function AgentSettingsPanel({
  settings,
  skills,
  instructions,
  mcpReport,
  palette,
  fonts,
  running,
  onUpdateSettings,
  onPickWorkspace,
  onRefreshWorkspace,
}) {
  const { t } = useTranslation();
  const [rounds, setRounds] = useState(String(settings.maxRounds || 24));
  const [mcpDraft, setMcpDraft] = useState(() => JSON.stringify(settings.mcpServers || [], null, 2));
  const [mcpError, setMcpError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    setRounds(String(settings.maxRounds || 24));
  }, [settings.maxRounds]);

  useEffect(() => {
    setMcpDraft(JSON.stringify(settings.mcpServers || [], null, 2));
  }, [settings.mcpServers]);

  const applyRounds = async () => {
    const value = Math.trunc(Number(rounds));
    if (!Number.isFinite(value) || value < 1) {
      setNotice(t('desktop.agent.settings.roundsInvalid'));
      return;
    }
    await onUpdateSettings({ maxRounds: value });
    setNotice(t('desktop.agent.settings.saved'));
  };

  const applyMcp = async () => {
    setMcpError('');
    let parsed;
    try {
      parsed = JSON.parse(mcpDraft || '[]');
    } catch (error) {
      setMcpError(t('desktop.agent.settings.mcpInvalid'));
      return;
    }
    if (!Array.isArray(parsed)) {
      setMcpError(t('desktop.agent.settings.mcpArray'));
      return;
    }
    await onUpdateSettings({ mcpServers: parsed });
    setNotice(t('desktop.agent.settings.saved'));
  };

  return (
    <div style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: 10, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
        <strong style={{ fontSize: fonts.scaled(12) }}>{t('desktop.agent.settings.workspace')}</strong>
        <div style={{ fontSize: fonts.scaled(11), color: palette.textMuted, wordBreak: 'break-all' }}>
          {settings.workspaceRoot || t('desktop.agent.workspace.none')}
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            type="button"
            onClick={onPickWorkspace}
            disabled={running}
            style={{
              background: 'transparent',
              color: palette.primaryMuted || palette.primary,
              border: `1px solid ${palette.divider}`,
              borderRadius: 8,
              padding: '4px 10px',
              cursor: running ? 'default' : 'pointer',
              fontSize: fonts.scaled(11),
            }}
          >
            {t('desktop.agent.workspace.change')}
          </button>
          <button
            type="button"
            onClick={onRefreshWorkspace}
            style={{
              background: 'transparent',
              color: palette.textMuted,
              border: `1px solid ${palette.divider}`,
              borderRadius: 8,
              padding: '4px 10px',
              cursor: 'pointer',
              fontSize: fonts.scaled(11),
            }}
          >
            {t('desktop.agent.settings.refresh')}
          </button>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
        <strong style={{ fontSize: fonts.scaled(12) }}>{t('desktop.agent.settings.maxRounds')}</strong>
        <div style={{ display: 'flex', gap: 6 }}>
          <input
            type="number"
            min={1}
            max={60}
            value={rounds}
            onChange={event => setRounds(event.target.value)}
            style={{
              width: 80,
              background: palette.surfaceAlt,
              color: palette.text,
              border: `1px solid ${palette.divider}`,
              borderRadius: 8,
              padding: '4px 8px',
              fontSize: fonts.scaled(11.5),
              outline: 'none',
            }}
          />
          <button
            type="button"
            onClick={applyRounds}
            style={{
              background: 'transparent',
              color: palette.text,
              border: `1px solid ${palette.divider}`,
              borderRadius: 8,
              padding: '4px 10px',
              cursor: 'pointer',
              fontSize: fonts.scaled(11),
            }}
          >
            {t('desktop.agent.settings.apply')}
          </button>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
        <strong style={{ fontSize: fonts.scaled(12) }}>{t('desktop.agent.settings.mcp')}</strong>
        <div style={{ fontSize: fonts.scaled(10.5), color: palette.textFaint, lineHeight: 1.5 }}>
          {t('desktop.agent.settings.mcpHint')}
        </div>
        <textarea
          value={mcpDraft}
          onChange={event => setMcpDraft(event.target.value)}
          rows={7}
          spellCheck={false}
          style={{
            width: '100%',
            boxSizing: 'border-box',
            resize: 'vertical',
            background: palette.surfaceAlt,
            color: palette.text,
            border: `1px solid ${palette.divider}`,
            borderRadius: 8,
            padding: '6px 8px',
            fontSize: fonts.scaled(10.5),
            fontFamily: 'ui-monospace, Menlo, Consolas, monospace',
            outline: 'none',
          }}
        />
        {mcpError ? <div style={{ fontSize: fonts.scaled(10.5), color: palette.danger || '#ff8787' }}>{mcpError}</div> : null}
        <button
          type="button"
          onClick={applyMcp}
          disabled={running}
          style={{
            alignSelf: 'flex-start',
            background: 'transparent',
            color: palette.text,
            border: `1px solid ${palette.divider}`,
            borderRadius: 8,
            padding: '4px 10px',
            cursor: running ? 'default' : 'pointer',
            fontSize: fonts.scaled(11),
            opacity: running ? 0.5 : 1,
          }}
        >
          {t('desktop.agent.settings.mcpApply')}
        </button>
        {mcpReport.length > 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            {mcpReport.map(item => (
              <div key={item.id} style={{ fontSize: fonts.scaled(10.5), color: item.ok ? '#3fb950' : (palette.danger || '#ff8787') }}>
                {item.name}: {item.ok ? t('desktop.agent.settings.mcpToolsCount', { count: item.tools }) : item.error}
              </div>
            ))}
          </div>
        ) : null}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
        <strong style={{ fontSize: fonts.scaled(12) }}>{t('desktop.agent.settings.skills', { count: skills.length })}</strong>
        {skills.length === 0 ? (
          <div style={{ fontSize: fonts.scaled(10.5), color: palette.textFaint }}>{t('desktop.agent.settings.skillsEmpty')}</div>
        ) : skills.map(skill => (
          <div key={skill.name} style={{ fontSize: fonts.scaled(11), color: palette.text }}>
            <span style={{ fontWeight: 600 }}>{skill.name}</span>
            {skill.description ? <span style={{ color: palette.textMuted }}> — {skill.description}</span> : null}
          </div>
        ))}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
        <strong style={{ fontSize: fonts.scaled(12) }}>{t('desktop.agent.settings.instructions')}</strong>
        {instructions ? (
          <pre style={{ margin: 0, padding: 8, background: palette.surfaceAlt, borderRadius: 8, fontSize: fonts.scaled(10.5), whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: 180, overflow: 'auto', color: palette.textMuted }}>
            {instructions}
          </pre>
        ) : (
          <div style={{ fontSize: fonts.scaled(10.5), color: palette.textFaint }}>{t('desktop.agent.settings.instructionsEmpty')}</div>
        )}
      </div>
      {notice ? <div style={{ fontSize: fonts.scaled(10.5), color: palette.primaryMuted || palette.primary }}>{notice}</div> : null}
    </div>
  );
}

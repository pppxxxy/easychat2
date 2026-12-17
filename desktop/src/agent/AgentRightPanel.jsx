// Right-hand info panel for the agent screen: files / plan / jobs / settings.
import { useState } from 'react';

import { useTranslation } from '../../../src/i18n/I18nContext.js';
import AgentFilesPanel from './AgentFilesPanel.jsx';
import AgentJobsPanel from './AgentJobsPanel.jsx';
import AgentPlanPanel from './AgentPlanPanel.jsx';
import AgentSettingsPanel from './AgentSettingsPanel.jsx';

const TABS = [
  { id: 'files', labelKey: 'desktop.agent.tab.files' },
  { id: 'plan', labelKey: 'desktop.agent.tab.plan' },
  { id: 'jobs', labelKey: 'desktop.agent.tab.jobs' },
  { id: 'settings', labelKey: 'desktop.agent.tab.settings' },
];

export default function AgentRightPanel({
  workspaceRoot,
  refreshTick,
  todos,
  goal,
  usage,
  charCount,
  jobs,
  settings,
  skills,
  instructions,
  mcpReport,
  running,
  compacting,
  palette,
  fonts,
  onCompact,
  onUpdateSettings,
  onPickWorkspace,
  onRefreshWorkspace,
  onRefreshJobs,
  onKillJob,
}) {
  const { t } = useTranslation();
  const [tab, setTab] = useState('files');
  return (
    <aside style={{
      width: 320,
      flex: 'none',
      borderLeft: `1px solid ${palette.divider}`,
      background: palette.surface,
      display: 'flex',
      flexDirection: 'column',
      minHeight: 0,
    }}
    >
      <div style={{ display: 'flex', borderBottom: `1px solid ${palette.divider}`, flex: 'none' }}>
        {TABS.map(item => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              style={{
                flex: 1,
                background: active ? palette.surfaceAlt : 'transparent',
                color: active ? palette.text : palette.textMuted,
                border: 'none',
                borderBottom: `2px solid ${active ? (palette.primaryMuted || palette.primary) : 'transparent'}`,
                padding: '8px 4px',
                cursor: 'pointer',
                fontSize: fonts.scaled(11),
                fontWeight: active ? 700 : 500,
              }}
            >
              {t(item.labelKey)}
              {item.id === 'jobs' && jobs.length > 0 ? ` (${jobs.length})` : ''}
            </button>
          );
        })}
      </div>
      {tab === 'files' ? (
        <AgentFilesPanel workspaceRoot={workspaceRoot} palette={palette} fonts={fonts} refreshTick={refreshTick} />
      ) : null}
      {tab === 'plan' ? (
        <AgentPlanPanel
          todos={todos}
          goal={goal}
          usage={usage}
          charCount={charCount}
          running={running}
          compacting={compacting}
          palette={palette}
          fonts={fonts}
          onCompact={onCompact}
        />
      ) : null}
      {tab === 'jobs' ? (
        <AgentJobsPanel
          jobs={jobs}
          palette={palette}
          fonts={fonts}
          onRefresh={onRefreshJobs}
          onKill={onKillJob}
        />
      ) : null}
      {tab === 'settings' ? (
        <AgentSettingsPanel
          settings={settings}
          skills={skills}
          instructions={instructions}
          mcpReport={mcpReport}
          palette={palette}
          fonts={fonts}
          running={running}
          onUpdateSettings={onUpdateSettings}
          onPickWorkspace={onPickWorkspace}
          onRefreshWorkspace={onRefreshWorkspace}
        />
      ) : null}
    </aside>
  );
}

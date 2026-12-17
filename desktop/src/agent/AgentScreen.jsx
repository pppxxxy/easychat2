// Desktop Agent workspace screen: sessions sidebar + timeline + composer + info panel.
import { useCallback, useMemo, useState } from 'react';

import { useTranslation } from '../../../src/i18n/I18nContext.js';
import { getBridge } from '../platform/bridge.js';
import { PERMISSION_PRESETS } from './constants.js';
import { estimateChars, extractGoal, extractTodos, extractUsage } from './sessionModel.js';
import AgentApprovalCard from './AgentApprovalCard.jsx';
import AgentComposer from './AgentComposer.jsx';
import AgentQuestionCard from './AgentQuestionCard.jsx';
import AgentRightPanel from './AgentRightPanel.jsx';
import AgentSidebar from './AgentSidebar.jsx';
import AgentTimeline from './AgentTimeline.jsx';
import useDesktopAgent from './useDesktopAgent.js';

export default function AgentScreen({ palette, fonts }) {
  const { t } = useTranslation();
  const agent = useDesktopAgent();
  const [draft, setDraft] = useState('');
  const [compacting, setCompacting] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const bridge = getBridge();

  const events = agent.session ? agent.session.events : [];
  const todos = useMemo(() => extractTodos(events), [events]);
  const goal = useMemo(() => extractGoal(events), [events]);
  const usage = useMemo(() => extractUsage(events), [events]);
  const charCount = useMemo(() => estimateChars(events), [events]);
  const permissionLabel = t((PERMISSION_PRESETS.find(item => item.id === agent.settings.permission) || PERMISSION_PRESETS[1]).labelKey);

  const send = useCallback(async () => {
    const text = String(draft || '').trim();
    if (!text || agent.running) return;
    setDraft('');
    await agent.sendMessage(text);
    setRefreshTick(value => value + 1);
  }, [agent, draft]);

  const pickWorkspace = useCallback(async () => {
    await agent.pickWorkspace();
    setRefreshTick(value => value + 1);
  }, [agent]);

  const updateSettings = useCallback(async patch => {
    await agent.updateSettings(patch);
    setRefreshTick(value => value + 1);
  }, [agent]);

  const compact = useCallback(async () => {
    if (compacting) return;
    setCompacting(true);
    try {
      await agent.compactNow();
    } finally {
      setCompacting(false);
    }
  }, [agent, compacting]);

  const killJob = useCallback(async jobId => {
    try {
      await bridge.agent.jobKill({ jobId });
    } catch (error) {}
    agent.refreshJobs();
  }, [agent, bridge]);

  return (
    <div style={{ flex: 1, display: 'flex', minHeight: 0, minWidth: 0, background: palette.background || palette.surfaceAlt }}>
      <AgentSidebar
        settings={agent.settings}
        sessions={agent.sessions}
        session={agent.session}
        running={agent.running}
        modelName={agent.modelName}
        palette={palette}
        fonts={fonts}
        onNew={agent.newSession}
        onSelect={agent.selectSession}
        onDelete={agent.deleteSession}
        onPickWorkspace={pickWorkspace}
        onUpdateSettings={updateSettings}
      />
      <main style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          padding: '8px 16px',
          borderBottom: `1px solid ${palette.divider}`,
          background: palette.surface,
          flex: 'none',
        }}
        >
          <strong style={{ fontSize: fonts.scaled(13), overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {agent.session && agent.session.title ? agent.session.title : t('desktop.agent.title')}
          </strong>
          <span style={{ flex: 1 }} />
          {agent.running ? (
            <span style={{ fontSize: fonts.scaled(11), color: palette.primaryMuted || palette.primary }}>
              {t('desktop.agent.running')}
            </span>
          ) : null}
        </div>
        <AgentTimeline
          session={agent.session}
          running={agent.running}
          liveText={agent.liveText}
          liveReasoning={agent.liveReasoning}
          liveOutputs={agent.liveOutputs}
          palette={palette}
          fonts={fonts}
          t={t}
          onSuggestion={text => setDraft(text)}
        />
        <div style={{ padding: '0 20px', flex: 'none' }}>
          {agent.pendingApproval ? (
            <AgentApprovalCard
              request={agent.pendingApproval}
              palette={palette}
              fonts={fonts}
              onRespond={agent.respondApproval}
            />
          ) : null}
          {agent.pendingQuestion ? (
            <AgentQuestionCard
              entry={agent.pendingQuestion}
              palette={palette}
              fonts={fonts}
              onRespond={agent.respondQuestion}
            />
          ) : null}
        </div>
        <AgentComposer
          value={draft}
          onChange={setDraft}
          onSend={send}
          onStop={agent.abort}
          running={agent.running}
          disabled={!agent.ready}
          modelName={agent.modelName}
          permissionLabel={permissionLabel}
          palette={palette}
          fonts={fonts}
        />
      </main>
      <AgentRightPanel
        workspaceRoot={agent.settings.workspaceRoot}
        refreshTick={refreshTick}
        todos={todos}
        goal={goal}
        usage={usage}
        charCount={charCount}
        jobs={agent.jobs}
        settings={agent.settings}
        skills={agent.skills}
        instructions={agent.instructions}
        mcpReport={agent.mcpReport}
        running={agent.running}
        compacting={compacting}
        palette={palette}
        fonts={fonts}
        onCompact={compact}
        onUpdateSettings={updateSettings}
        onPickWorkspace={pickWorkspace}
        onRefreshWorkspace={agent.refreshWorkspace}
        onRefreshJobs={agent.refreshJobs}
        onKillJob={killJob}
      />
    </div>
  );
}

// Right-panel background job list.
import { useState } from 'react';

import { useTranslation } from '../../../src/i18n/I18nContext.js';
import { getBridge } from '../platform/bridge.js';

export default function AgentJobsPanel({ jobs, palette, fonts, onRefresh, onKill }) {
  const { t } = useTranslation();
  const bridge = getBridge();
  const [outputs, setOutputs] = useState({});
  const [busyId, setBusyId] = useState('');

  const readOutput = async job => {
    setBusyId(job.id);
    try {
      const result = await bridge.agent.jobOutput({ jobId: job.id, wait: false });
      setOutputs(current => ({
        ...current,
        [job.id]: { status: result.status, output: result.output || '(no new output)', exitCode: result.exitCode },
      }));
      onRefresh();
    } catch (error) {
      setOutputs(current => ({
        ...current,
        [job.id]: { status: 'error', output: String((error && error.message) || error), exitCode: null },
      }));
    } finally {
      setBusyId('');
    }
  };

  return (
    <div style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <strong style={{ fontSize: fonts.scaled(12) }}>{t('desktop.agent.jobs.title')}</strong>
        <button
          type="button"
          onClick={onRefresh}
          style={{
            background: 'transparent',
            color: palette.textMuted,
            border: `1px solid ${palette.divider}`,
            borderRadius: 6,
            padding: '2px 8px',
            cursor: 'pointer',
            fontSize: fonts.scaled(11),
          }}
        >
          ↻
        </button>
      </div>
      {jobs.length === 0 ? (
        <div style={{ fontSize: fonts.scaled(11.5), color: palette.textFaint }}>{t('desktop.agent.jobs.empty')}</div>
      ) : jobs.map(job => {
        const output = outputs[job.id];
        return (
          <div key={job.id} style={{ border: `1px solid ${palette.divider}`, borderRadius: 10, padding: 8, display: 'flex', flexDirection: 'column', gap: 5 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ fontSize: fonts.scaled(11), color: job.status === 'running' ? palette.primary : (job.status === 'exited' ? '#3fb950' : palette.danger || '#ff8787'), fontWeight: 700 }}>
                {job.status}
              </span>
              <span style={{ flex: 1, minWidth: 0, fontSize: fonts.scaled(11.5), color: palette.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={job.command}>
                {job.description || job.command}
              </span>
            </div>
            <div style={{ fontSize: fonts.scaled(10), color: palette.textFaint, fontFamily: 'ui-monospace, Menlo, Consolas, monospace' }}>{job.id}</div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                onClick={() => readOutput(job)}
                disabled={busyId === job.id}
                style={{
                  background: 'transparent',
                  color: palette.textMuted,
                  border: `1px solid ${palette.divider}`,
                  borderRadius: 6,
                  padding: '2px 8px',
                  cursor: 'pointer',
                  fontSize: fonts.scaled(10.5),
                }}
              >
                {t('desktop.agent.jobs.output')}
              </button>
              {job.status === 'running' ? (
                <button
                  type="button"
                  onClick={() => onKill(job.id)}
                  style={{
                    background: 'transparent',
                    color: palette.danger || '#ff8787',
                    border: `1px solid ${palette.divider}`,
                    borderRadius: 6,
                    padding: '2px 8px',
                    cursor: 'pointer',
                    fontSize: fonts.scaled(10.5),
                  }}
                >
                  {t('desktop.agent.jobs.kill')}
                </button>
              ) : null}
            </div>
            {output ? (
              <pre style={{ margin: 0, padding: 6, background: palette.surfaceAlt, borderRadius: 6, fontSize: fonts.scaled(10.5), whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: 160, overflow: 'auto', color: palette.textMuted }}>
                {output.output}
              </pre>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

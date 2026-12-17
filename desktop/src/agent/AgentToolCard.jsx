// Rich tool-call card for the desktop agent timeline (DSH-style presentation cards).
import { useMemo, useState } from 'react';

import { buildLineDiff } from '../../../src/workspace/lineDiff.js';
import { getBridge } from '../platform/bridge.js';
import { summarizeToolCall } from './agentView.js';

const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

function statusGlyph(status) {
  if (status === 'done') return '✓';
  if (status === 'error') return '✕';
  return '…';
}

function statusColor(status, palette) {
  if (status === 'error') return palette.danger || '#ff6b6b';
  if (status === 'done') return palette.primaryMuted || palette.primary;
  return palette.textMuted;
}

function JsonBlock({ value, palette, fonts }) {
  const text = useMemo(() => {
    try {
      return JSON.stringify(value, null, 2);
    } catch (error) {
      return String(value);
    }
  }, [value]);
  return (
    <pre style={{
      margin: 0,
      padding: 10,
      maxHeight: 220,
      overflow: 'auto',
      background: palette.surfaceAlt,
      color: palette.textMuted,
      borderRadius: 8,
      fontSize: fonts.scaled(11),
      fontFamily: MONO,
      whiteSpace: 'pre-wrap',
      wordBreak: 'break-word',
    }}
    >
      {text}
    </pre>
  );
}

function TerminalBody({ item, liveOutput, palette, fonts, t }) {
  const meta = item.meta || {};
  const command = meta.command || item.args.command || item.args.code || '';
  const output = liveOutput || meta.output || item.content || '';
  const header = [];
  if (item.status === 'pending') header.push(t('desktop.agent.tool.running'));
  if (meta.exitCode !== undefined && meta.exitCode !== null) header.push(`exit ${meta.exitCode}`);
  if (meta.timedOut) header.push(t('desktop.agent.tool.timedOut'));
  if (meta.aborted) header.push(t('desktop.agent.tool.aborted'));
  if (meta.interpreter) header.push(meta.interpreter);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {command ? (
        <pre style={{
          margin: 0,
          padding: '8px 10px',
          background: palette.surfaceAlt,
          borderRadius: 8,
          color: palette.text,
          fontSize: fonts.scaled(11.5),
          fontFamily: MONO,
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
          maxHeight: 160,
          overflow: 'auto',
        }}
        >
          <span style={{ color: palette.primaryMuted || palette.primary }}>{item.name === 'run_python' ? 'py> ' : '$ '}</span>
          {command}
        </pre>
      ) : null}
      {output ? (
        <pre style={{
          margin: 0,
          padding: '8px 10px',
          background: palette.surface,
          border: `1px solid ${palette.divider}`,
          borderRadius: 8,
          color: item.status === 'error' ? (palette.danger || '#ff8787') : palette.text,
          fontSize: fonts.scaled(11),
          fontFamily: MONO,
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
          maxHeight: 280,
          overflow: 'auto',
        }}
        >
          {output}
        </pre>
      ) : null}
      {header.length > 0 ? (
        <div style={{ fontSize: fonts.scaled(10.5), color: palette.textFaint }}>{header.join(' · ')}</div>
      ) : null}
    </div>
  );
}

function DiffBody({ item, palette, fonts }) {
  const meta = item.meta || {};
  const diffs = Array.isArray(meta.diffs) ? meta.diffs : [];
  const fallback = [];
  if (diffs.length === 0 && item.args && typeof item.args === 'object') {
    if (item.name === 'edit' || item.name === 'write') {
      fallback.push({
        path: String(item.args.file_path || ''),
        oldText: item.name === 'edit' ? String(item.args.old_string || '') : null,
        newText: item.name === 'edit' ? String(item.args.new_string || '') : String(item.args.content || ''),
      });
    } else if (item.name === 'apply_patch') {
      fallback.push({ path: '', oldText: null, newText: String(item.args.input || '') });
    }
  }
  const list = diffs.length > 0 ? diffs : fallback;
  if (list.length === 0) {
    return item.content ? (
      <pre style={{ margin: 0, fontSize: fonts.scaled(11), fontFamily: MONO, whiteSpace: 'pre-wrap', color: palette.textMuted }}>
        {item.content}
      </pre>
    ) : null;
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {list.map((diff, index) => {
        const model = buildLineDiff(diff.oldText || '', diff.newText || '');
        const lines = model.lines.slice(0, 160);
        return (
          <div key={`${diff.path || 'diff'}-${index}`} style={{ border: `1px solid ${palette.divider}`, borderRadius: 8, overflow: 'hidden' }}>
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '6px 10px',
              background: palette.surfaceAlt,
              fontSize: fonts.scaled(11),
              color: palette.text,
              fontFamily: MONO,
            }}
            >
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {diff.path || '(patch)'}
              </span>
              <span style={{ color: '#3fb950' }}>+{model.stats.added}</span>
              <span style={{ color: '#f85149' }}>-{model.stats.removed}</span>
            </div>
            <div style={{ maxHeight: 260, overflow: 'auto', fontFamily: MONO, fontSize: fonts.scaled(11), lineHeight: 1.55 }}>
              {lines.map((line, lineIndex) => {
                const prefix = line.type === 'add' ? '+' : (line.type === 'del' ? '-' : ' ');
                const color = line.type === 'add' ? '#3fb950' : (line.type === 'del' ? '#f85149' : palette.textMuted);
                const background = line.type === 'add'
                  ? 'rgba(63,185,80,0.10)'
                  : (line.type === 'del' ? 'rgba(248,81,73,0.10)' : 'transparent');
                return (
                  <div key={`${lineIndex}-${prefix}`} style={{ display: 'flex', gap: 8, padding: '0 10px', background, color }}>
                    <span style={{ width: 36, flex: 'none', textAlign: 'right', color: palette.textFaint }}>
                      {line.oldNo || line.newNo || ''}
                    </span>
                    <span style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{prefix} {line.text}</span>
                  </div>
                );
              })}
              {model.lines.length > lines.length || model.truncated ? (
                <div style={{ padding: '4px 10px', color: palette.textFaint }}>…</div>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function ReadBody({ item, palette, fonts }) {
  const meta = item.meta || {};
  const lines = Array.isArray(meta.lines) ? meta.lines : [];
  if (lines.length === 0) {
    return (
      <pre style={{ margin: 0, fontSize: fonts.scaled(11), fontFamily: MONO, whiteSpace: 'pre-wrap', color: palette.textMuted, maxHeight: 240, overflow: 'auto' }}>
        {item.content}
      </pre>
    );
  }
  return (
    <div style={{ border: `1px solid ${palette.divider}`, borderRadius: 8, maxHeight: 280, overflow: 'auto', fontFamily: MONO, fontSize: fonts.scaled(11), lineHeight: 1.55 }}>
      {lines.map(line => (
        <div key={line.number} style={{ display: 'flex', gap: 10, padding: '0 10px' }}>
          <span style={{ width: 44, flex: 'none', textAlign: 'right', color: palette.textFaint }}>{line.number}</span>
          <span style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', color: palette.text }}>{line.text}</span>
        </div>
      ))}
    </div>
  );
}

function SearchBody({ item, palette, fonts }) {
  const meta = item.meta || {};
  const shape = meta.shape;
  if (shape === 'paths') {
    const paths = Array.isArray(meta.paths) ? meta.paths : [];
    return (
      <div style={{ fontFamily: MONO, fontSize: fonts.scaled(11), color: palette.text, maxHeight: 220, overflow: 'auto' }}>
        {paths.length === 0 ? <span style={{ color: palette.textMuted }}>{item.content}</span> : paths.map(path => (
          <div key={path} style={{ padding: '1px 0', whiteSpace: 'pre-wrap' }}>{path}</div>
        ))}
        {meta.truncated ? <div style={{ color: palette.textFaint }}>…</div> : null}
      </div>
    );
  }
  if (shape === 'matches') {
    const matches = Array.isArray(meta.matches) ? meta.matches : [];
    const grouped = [];
    for (const match of matches) {
      let group = grouped.find(entry => entry.path === match.path);
      if (!group) {
        group = { path: match.path, rows: [] };
        grouped.push(group);
      }
      group.rows.push(match);
    }
    return (
      <div style={{ maxHeight: 240, overflow: 'auto', fontFamily: MONO, fontSize: fonts.scaled(11), color: palette.text }}>
        {grouped.length === 0 ? <span style={{ color: palette.textMuted }}>{item.content}</span> : grouped.map(group => (
          <div key={group.path} style={{ marginBottom: 4 }}>
            <div style={{ color: palette.primaryMuted || palette.primary }}>{group.path}</div>
            {group.rows.map(row => (
              <div key={`${row.line}-${row.text}`} style={{ paddingLeft: 12, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                <span style={{ color: palette.textFaint }}>{row.line}: </span>{row.text}
              </div>
            ))}
          </div>
        ))}
        {meta.truncated ? <div style={{ color: palette.textFaint }}>…</div> : null}
      </div>
    );
  }
  return (
    <pre style={{ margin: 0, fontSize: fonts.scaled(11), fontFamily: MONO, whiteSpace: 'pre-wrap', color: palette.textMuted, maxHeight: 240, overflow: 'auto' }}>
      {item.content}
    </pre>
  );
}

function WebBody({ item, palette, fonts }) {
  const meta = item.meta || {};
  const openUrl = url => {
    if (!url) return;
    try {
      getBridge().app.openExternal(url).catch(() => {});
    } catch (error) {}
  };
  if (meta.kind === 'search') {
    const sources = Array.isArray(meta.sources) ? meta.sources : [];
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {sources.length === 0 ? (
          <pre style={{ margin: 0, fontSize: fonts.scaled(11), whiteSpace: 'pre-wrap', color: palette.textMuted }}>{item.content}</pre>
        ) : sources.map((source, index) => (
          <div key={`${source.url || index}`} style={{ fontSize: fonts.scaled(11.5), lineHeight: 1.5 }}>
            <div style={{ color: palette.text, fontWeight: 600 }}>{index + 1}. {source.title || source.url}</div>
            {source.url ? (
              <button
                type="button"
                onClick={() => openUrl(source.url)}
                style={{ background: 'transparent', border: 'none', padding: 0, color: palette.primaryMuted || palette.primary, cursor: 'pointer', fontSize: fonts.scaled(11), textAlign: 'left', wordBreak: 'break-all' }}
              >
                {source.url}
              </button>
            ) : null}
            {source.snippet ? <div style={{ color: palette.textMuted }}>{source.snippet}</div> : null}
          </div>
        ))}
      </div>
    );
  }
  const url = meta.url || item.args.url || '';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ fontSize: fonts.scaled(12), color: palette.text }}>
        {meta.title || url}
      </div>
      {url ? (
        <button
          type="button"
          onClick={() => openUrl(url)}
          style={{ background: 'transparent', border: 'none', padding: 0, color: palette.primaryMuted || palette.primary, cursor: 'pointer', fontSize: fonts.scaled(11), textAlign: 'left', wordBreak: 'break-all' }}
        >
          {url}
        </button>
      ) : null}
      <pre style={{ margin: 0, padding: 8, background: palette.surfaceAlt, borderRadius: 8, fontSize: fonts.scaled(11), whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: 220, overflow: 'auto', color: palette.textMuted }}>
        {item.content}
      </pre>
    </div>
  );
}

function TodoBody({ item, palette, fonts }) {
  const meta = item.meta || {};
  const todos = Array.isArray(meta.todos) ? meta.todos : (Array.isArray(item.args.todos) ? item.args.todos : []);
  if (todos.length === 0) return null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: fonts.scaled(12) }}>
      {todos.map((todo, index) => (
        <div key={`${todo.content}-${index}`} style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
          <span style={{ color: todo.status === 'completed' ? '#3fb950' : (todo.status === 'in_progress' ? palette.primary : palette.textFaint), flex: 'none' }}>
            {todo.status === 'completed' ? '✓' : (todo.status === 'in_progress' ? '◐' : '○')}
          </span>
          <span style={{ color: todo.status === 'completed' ? palette.textMuted : palette.text, textDecoration: todo.status === 'completed' ? 'line-through' : 'none' }}>
            {todo.content}
          </span>
        </div>
      ))}
    </div>
  );
}

function QuestionBody({ item, palette, fonts }) {
  const meta = item.meta || {};
  const questions = Array.isArray(meta.questions) ? meta.questions : (Array.isArray(item.args.questions) ? item.args.questions : []);
  const answers = Array.isArray(meta.answers) ? meta.answers : [];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: fonts.scaled(12) }}>
      {questions.map((question, index) => {
        const answer = answers[index] || {};
        const selected = Array.isArray(answer.selected) ? answer.selected : [];
        const value = selected.length > 0 ? selected.join(', ') : (answer.custom || '');
        return (
          <div key={question.id || index} style={{ borderLeft: `2px solid ${palette.divider}`, paddingLeft: 8 }}>
            <div style={{ color: palette.text }}>{question.question}</div>
            <div style={{ color: palette.textMuted, marginTop: 2 }}>
              {value || (item.status === 'pending' ? '…' : '—')}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function GenericBody({ item, palette, fonts }) {
  const meta = item.meta || {};
  const args = item.args && typeof item.args === 'object' && Object.keys(item.args).length > 0 ? item.args : null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {item.status === 'pending' && args ? <JsonBlock value={args} palette={palette} fonts={fonts} /> : null}
      {meta.description ? <div style={{ fontSize: fonts.scaled(11.5), color: palette.textMuted }}>{meta.description}</div> : null}
      {item.content ? (
        <pre style={{
          margin: 0,
          padding: 8,
          background: palette.surfaceAlt,
          borderRadius: 8,
          fontSize: fonts.scaled(11),
          fontFamily: MONO,
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
          maxHeight: 240,
          overflow: 'auto',
          color: item.status === 'error' ? (palette.danger || '#ff8787') : palette.textMuted,
        }}
        >
          {item.content}
        </pre>
      ) : null}
    </div>
  );
}

export default function AgentToolCard({ item, palette, fonts, t, liveOutput = '' }) {
  const [collapsed, setCollapsed] = useState(false);
  const meta = item.meta || {};
  const card = meta.card || 'generic';
  const title = summarizeToolCall(item);
  const status = item.status;
  const body = (() => {
    if (card === 'terminal') return <TerminalBody item={item} liveOutput={liveOutput} palette={palette} fonts={fonts} t={t} />;
    if (card === 'diff') return <DiffBody item={item} palette={palette} fonts={fonts} />;
    if (card === 'read') return <ReadBody item={item} palette={palette} fonts={fonts} />;
    if (card === 'search') return <SearchBody item={item} palette={palette} fonts={fonts} />;
    if (card === 'web') return <WebBody item={item} palette={palette} fonts={fonts} />;
    if (card === 'todo') return <TodoBody item={item} palette={palette} fonts={fonts} />;
    if (card === 'question') return <QuestionBody item={item} palette={palette} fonts={fonts} />;
    if (card === 'goal') {
      const goal = meta.goal;
      return goal ? (
        <div style={{ fontSize: fonts.scaled(12), color: palette.text }}>
          <div>{goal.objective}</div>
          <div style={{ color: palette.textMuted, marginTop: 2 }}>{goal.status}</div>
        </div>
      ) : <GenericBody item={item} palette={palette} fonts={fonts} />;
    }
    if (card === 'jobs') {
      const jobs = Array.isArray(meta.jobs) ? meta.jobs : null;
      if (jobs) {
        return (
          <div style={{ fontSize: fonts.scaled(11.5), fontFamily: MONO, color: palette.text }}>
            {jobs.length === 0 ? <span style={{ color: palette.textMuted }}>{item.content}</span> : jobs.map(job => (
              <div key={job.id}>{job.id} [{job.status}] {job.description || job.command}</div>
            ))}
          </div>
        );
      }
      return <TerminalBody item={item} liveOutput={liveOutput} palette={palette} fonts={fonts} t={t} />;
    }
    if (card === 'subagent') {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {meta.description ? <div style={{ fontSize: fonts.scaled(11.5), color: palette.textMuted }}>{meta.description}</div> : null}
          {item.content ? (
            <pre style={{ margin: 0, padding: 8, background: palette.surfaceAlt, borderRadius: 8, fontSize: fonts.scaled(11.5), whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: 240, overflow: 'auto', color: palette.text }}>
              {item.content}
            </pre>
          ) : null}
        </div>
      );
    }
    return <GenericBody item={item} palette={palette} fonts={fonts} />;
  })();

  return (
    <div style={{
      border: `1px solid ${item.status === 'error' ? (palette.danger || '#ff6b6b') : palette.divider}`,
      borderRadius: 10,
      background: palette.surface,
      overflow: 'hidden',
      marginBottom: 8,
    }}
    >
      <button
        type="button"
        onClick={() => setCollapsed(value => !value)}
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '8px 12px',
          background: palette.surfaceAlt,
          border: 'none',
          color: palette.text,
          cursor: 'pointer',
          textAlign: 'left',
        }}
      >
        <span style={{ color: statusColor(status, palette), fontWeight: 700, width: 14, flex: 'none' }}>
          {statusGlyph(status)}
        </span>
        <span style={{ flex: 1, minWidth: 0, fontSize: fonts.scaled(12), fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {title}
        </span>
        <span style={{
          fontSize: fonts.scaled(10),
          color: palette.textFaint,
          fontFamily: MONO,
          flex: 'none',
        }}
        >
          {item.name}
        </span>
        <span style={{ color: palette.textFaint, flex: 'none', fontSize: 11 }}>{collapsed ? '▸' : '▾'}</span>
      </button>
      {!collapsed ? (
        <div style={{ padding: '10px 12px' }}>
          {body}
        </div>
      ) : null}
    </div>
  );
}

// Agent conversation timeline: user/assistant messages, tool cards and notices.
import { useEffect, useMemo, useRef, useState } from 'react';

import { renderMarkdownHtml } from '../render/markdown.js';
import AgentToolCard from './AgentToolCard.jsx';
import { buildTimeline, formatTimestamp } from './agentView.js';

function Markdown({ text, palette, fonts }) {
  const html = useMemo(() => {
    try {
      const rendered = renderMarkdownHtml(String(text || ''));
      return rendered && typeof rendered === 'object' ? String(rendered.html || '') : String(rendered || '');
    } catch (error) {
      return '';
    }
  }, [text]);
  if (!html) {
    return <div style={{ whiteSpace: 'pre-wrap', fontSize: fonts.scaled(13), lineHeight: 1.65, color: palette.text }}>{text}</div>;
  }
  return (
    <div
      className="ec-md"
      style={{ fontSize: fonts.scaled(13), lineHeight: 1.65, color: palette.text, wordBreak: 'break-word' }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

function ReasoningBlock({ text, palette, fonts, t }) {
  const [open, setOpen] = useState(false);
  if (!String(text || '').trim()) return null;
  return (
    <div style={{ marginBottom: 6 }}>
      <button
        type="button"
        onClick={() => setOpen(value => !value)}
        style={{
          background: 'transparent',
          border: 'none',
          padding: 0,
          color: palette.textFaint,
          cursor: 'pointer',
          fontSize: fonts.scaled(11),
        }}
      >
        {open ? '▾' : '▸'} {t('desktop.agent.reasoning')}
      </button>
      {open ? (
        <div style={{
          marginTop: 4,
          padding: '8px 10px',
          borderLeft: `2px solid ${palette.divider}`,
          color: palette.textMuted,
          fontSize: fonts.scaled(11.5),
          lineHeight: 1.55,
          whiteSpace: 'pre-wrap',
          maxHeight: 220,
          overflow: 'auto',
        }}
        >
          {text}
        </div>
      ) : null}
    </div>
  );
}

export default function AgentTimeline({
  session,
  running,
  liveText,
  liveReasoning,
  liveOutputs,
  palette,
  fonts,
  t,
  onSuggestion,
}) {
  const scrollRef = useRef(null);
  const atBottomRef = useRef(true);
  const items = useMemo(
    () => buildTimeline(session ? session.events : [], { liveText, liveReasoning }),
    [session, liveText, liveReasoning]
  );

  useEffect(() => {
    const node = scrollRef.current;
    if (!node || !atBottomRef.current) return;
    node.scrollTop = node.scrollHeight;
  }, [items.length, liveText, liveReasoning]);

  const suggestions = [
    t('desktop.agent.suggestion.summarize'),
    t('desktop.agent.suggestion.test'),
    t('desktop.agent.suggestion.explain'),
  ];

  return (
    <div
      ref={scrollRef}
      onScroll={event => {
        const node = event.currentTarget;
        atBottomRef.current = node.scrollHeight - node.scrollTop - node.clientHeight <= 40;
      }}
      style={{
        flex: 1,
        minHeight: 0,
        overflow: 'auto',
        padding: '16px 20px',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {items.length === 0 ? (
        <div style={{
          margin: 'auto',
          maxWidth: 620,
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
          alignItems: 'center',
          textAlign: 'center',
          color: palette.textMuted,
        }}
        >
          <div style={{ fontSize: 34 }}>🤖</div>
          <div style={{ fontSize: fonts.scaled(17), fontWeight: 700, color: palette.text }}>
            {t('desktop.agent.emptyTitle')}
          </div>
          <div style={{ fontSize: fonts.scaled(12.5), lineHeight: 1.7 }}>
            {t('desktop.agent.emptyBody')}
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
            {suggestions.map(suggestion => (
              <button
                key={suggestion}
                type="button"
                onClick={() => onSuggestion && onSuggestion(suggestion)}
                style={{
                  background: palette.surface,
                  color: palette.text,
                  border: `1px solid ${palette.divider}`,
                  borderRadius: 999,
                  padding: '6px 12px',
                  cursor: 'pointer',
                  fontSize: fonts.scaled(11.5),
                }}
              >
                {suggestion}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div style={{ width: '100%', maxWidth: 1080, margin: '0 auto', display: 'flex', flexDirection: 'column' }}>
          {items.map(item => {
            if (item.kind === 'user') {
              return (
                <div key={item.id} style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 10 }}>
                  <div style={{
                    maxWidth: '82%',
                    background: palette.primary,
                    color: palette.primaryContrast,
                    borderRadius: 12,
                    padding: '9px 13px',
                    fontSize: fonts.scaled(13),
                    lineHeight: 1.6,
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                  }}
                  >
                    {item.text}
                  </div>
                </div>
              );
            }
            if (item.kind === 'assistant') {
              return (
                <div key={item.id} style={{ marginBottom: 12 }}>
                  <div style={{
                    background: palette.surface,
                    border: `1px solid ${palette.divider}`,
                    borderRadius: 12,
                    padding: '10px 14px',
                  }}
                  >
                    <ReasoningBlock text={item.reasoning} palette={palette} fonts={fonts} t={t} />
                    {item.text ? <Markdown text={item.text} palette={palette} fonts={fonts} /> : null}
                    {item.live && running ? (
                      <div style={{ fontSize: fonts.scaled(11), color: palette.textFaint, marginTop: 4 }}>
                        {t('desktop.agent.thinking')}…
                      </div>
                    ) : null}
                  </div>
                  {item.model || item.ts ? (
                    <div style={{ fontSize: fonts.scaled(10), color: palette.textFaint, marginTop: 3, paddingLeft: 4 }}>
                      {[item.model, item.ts ? formatTimestamp(item.ts) : ''].filter(Boolean).join(' · ')}
                    </div>
                  ) : null}
                </div>
              );
            }
            if (item.kind === 'tool') {
              return (
                <AgentToolCard
                  key={item.id}
                  item={item}
                  palette={palette}
                  fonts={fonts}
                  t={t}
                  liveOutput={liveOutputs[item.callId] || ''}
                />
              );
            }
            if (item.kind === 'compaction') {
              return (
                <details key={item.id} style={{
                  marginBottom: 10,
                  border: `1px dashed ${palette.divider}`,
                  borderRadius: 10,
                  padding: '6px 10px',
                  color: palette.textMuted,
                  fontSize: fonts.scaled(11.5),
                }}
                >
                  <summary style={{ cursor: 'pointer' }}>{t('desktop.agent.compacted')}</summary>
                  <div style={{ marginTop: 6, whiteSpace: 'pre-wrap', lineHeight: 1.6 }}>{item.summary}</div>
                </details>
              );
            }
            if (item.kind === 'notice') {
              return (
                <div key={item.id} style={{
                  marginBottom: 10,
                  borderRadius: 10,
                  padding: '8px 12px',
                  border: `1px solid ${palette.danger || '#ff6b6b'}`,
                  color: palette.danger || '#ff8787',
                  fontSize: fonts.scaled(12),
                  whiteSpace: 'pre-wrap',
                }}
                >
                  {item.status === 'aborted' ? t('desktop.agent.turn.aborted') : (item.error || t('desktop.agent.turn.failed'))}
                </div>
              );
            }
            return null;
          })}
        </div>
      )}
    </div>
  );
}

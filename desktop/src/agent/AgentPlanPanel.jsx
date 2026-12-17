// Right-panel plan / todo / goal / usage summary.
import { useTranslation } from '../../../src/i18n/I18nContext.js';
import { countCompletedTodos } from './agentView.js';

export default function AgentPlanPanel({
  todos,
  goal,
  usage,
  charCount,
  running,
  compacting,
  palette,
  fonts,
  onCompact,
}) {
  const { t } = useTranslation();
  const counts = countCompletedTodos(todos);
  return (
    <div style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: 10, display: 'flex', flexDirection: 'column', gap: 12 }}>
      {goal && goal.objective ? (
        <div style={{ border: `1px solid ${palette.divider}`, borderRadius: 10, padding: 10, background: palette.surfaceAlt }}>
          <div style={{ fontSize: fonts.scaled(10.5), color: palette.textFaint, textTransform: 'uppercase', letterSpacing: 0.4 }}>
            {t('desktop.agent.goal.title')}
          </div>
          <div style={{ fontSize: fonts.scaled(12), color: palette.text, marginTop: 4, lineHeight: 1.5 }}>
            {goal.objective}
          </div>
          <div style={{ fontSize: fonts.scaled(10.5), color: palette.textMuted, marginTop: 4 }}>
            {goal.status} · r{goal.revision}
          </div>
        </div>
      ) : null}

      <div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
          <strong style={{ fontSize: fonts.scaled(12) }}>{t('desktop.agent.todo.title')}</strong>
          <span style={{ fontSize: fonts.scaled(10.5), color: palette.textFaint }}>
            {counts.done}/{counts.total}
          </span>
        </div>
        {todos.length === 0 ? (
          <div style={{ fontSize: fonts.scaled(11.5), color: palette.textFaint }}>
            {t('desktop.agent.todo.empty')}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {todos.map((todo, index) => (
              <div key={`${todo.content}-${index}`} style={{ display: 'flex', gap: 7, alignItems: 'flex-start', fontSize: fonts.scaled(11.5), lineHeight: 1.45 }}>
                <span style={{ flex: 'none', color: todo.status === 'completed' ? '#3fb950' : (todo.status === 'in_progress' ? palette.primary : palette.textFaint) }}>
                  {todo.status === 'completed' ? '✓' : (todo.status === 'in_progress' ? '◐' : '○')}
                </span>
                <span style={{ color: todo.status === 'completed' ? palette.textMuted : palette.text, textDecoration: todo.status === 'completed' ? 'line-through' : 'none' }}>
                  {todo.content}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div style={{ borderTop: `1px solid ${palette.divider}`, paddingTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
        <strong style={{ fontSize: fonts.scaled(12) }}>{t('desktop.agent.usage.title')}</strong>
        <div style={{ fontSize: fonts.scaled(11), color: palette.textMuted, lineHeight: 1.6 }}>
          <div>{t('desktop.agent.usage.tokens', { prompt: usage.promptTokens || 0, completion: usage.completionTokens || 0 })}</div>
          {usage.cachedTokens ? <div>{t('desktop.agent.usage.cached', { cached: usage.cachedTokens })}</div> : null}
          <div>{t('desktop.agent.usage.chars', { chars: charCount || 0 })}</div>
        </div>
        <button
          type="button"
          onClick={onCompact}
          disabled={running || compacting}
          style={{
            alignSelf: 'flex-start',
            background: 'transparent',
            color: palette.text,
            border: `1px solid ${palette.divider}`,
            borderRadius: 8,
            padding: '5px 10px',
            cursor: running || compacting ? 'default' : 'pointer',
            fontSize: fonts.scaled(11.5),
            opacity: running || compacting ? 0.5 : 1,
          }}
        >
          {compacting ? t('desktop.agent.compact.busy') : t('desktop.agent.compact.button')}
        </button>
      </div>
    </div>
  );
}

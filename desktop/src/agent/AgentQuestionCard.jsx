// Question card for the ask_user_question tool.
import { useEffect, useState } from 'react';

import { useTranslation } from '../../../src/i18n/I18nContext.js';

function initialAnswers(questions) {
  return (Array.isArray(questions) ? questions : []).map(() => ({ selected: [], custom: '' }));
}

export default function AgentQuestionCard({ entry, palette, fonts, onRespond }) {
  const { t } = useTranslation();
  const questions = Array.isArray(entry && entry.questions) ? entry.questions : [];
  const [answers, setAnswers] = useState(() => initialAnswers(questions));

  useEffect(() => {
    setAnswers(initialAnswers(questions));
  }, [entry && entry.callId]);

  if (!entry || questions.length === 0) return null;

  const update = (index, patch) => {
    setAnswers(current => current.map((item, position) => (position === index ? { ...item, ...patch } : item)));
  };

  const toggleOption = (questionIndex, label) => {
    const question = questions[questionIndex] || {};
    const current = answers[questionIndex] || { selected: [], custom: '' };
    const selected = Array.isArray(current.selected) ? current.selected : [];
    if (question.multi_select === true) {
      const next = selected.includes(label) ? selected.filter(item => item !== label) : [...selected, label];
      update(questionIndex, { selected: next });
    } else {
      update(questionIndex, { selected: selected.includes(label) ? [] : [label] });
    }
  };

  const submit = () => onRespond(answers.map(item => ({
    selected: Array.isArray(item.selected) ? item.selected : [],
    custom: String(item.custom || '').trim(),
  })));

  const skip = () => onRespond(answers.map(() => ({ selected: [], custom: '' })));

  return (
    <div style={{
      border: `1px solid ${palette.primaryMuted || palette.primary}`,
      borderRadius: 12,
      background: palette.surface,
      padding: '12px 14px',
      display: 'flex',
      flexDirection: 'column',
      gap: 12,
      marginBottom: 8,
      flex: 'none',
    }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ fontSize: 15 }}>❓</span>
        <strong style={{ fontSize: fonts.scaled(13) }}>{t('desktop.agent.question.title')}</strong>
      </div>
      {questions.map((question, index) => {
        const answer = answers[index] || { selected: [], custom: '' };
        const options = Array.isArray(question.options) ? question.options : [];
        return (
          <div key={question.id || index} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {question.header ? (
              <div style={{ fontSize: fonts.scaled(10.5), color: palette.primaryMuted || palette.primary, fontWeight: 700, textTransform: 'uppercase' }}>
                {question.header}
              </div>
            ) : null}
            <div style={{ fontSize: fonts.scaled(12.5), color: palette.text, lineHeight: 1.5 }}>{question.question}</div>
            {options.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {options.map(option => {
                  const label = String(option.label || '');
                  const active = (answer.selected || []).includes(label);
                  return (
                    <button
                      key={label}
                      type="button"
                      onClick={() => toggleOption(index, label)}
                      style={{
                        textAlign: 'left',
                        background: active ? palette.surfaceAlt : 'transparent',
                        color: palette.text,
                        border: `1px solid ${active ? (palette.primaryMuted || palette.primary) : palette.divider}`,
                        borderRadius: 8,
                        padding: '6px 10px',
                        cursor: 'pointer',
                        fontSize: fonts.scaled(12),
                        display: 'flex',
                        gap: 8,
                        alignItems: 'flex-start',
                      }}
                    >
                      <span style={{ color: active ? palette.primary : palette.textFaint, flex: 'none' }}>
                        {question.multi_select === true ? (active ? '☑' : '☐') : (active ? '◉' : '○')}
                      </span>
                      <span style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                        <span>{label}</span>
                        {option.description ? (
                          <span style={{ fontSize: fonts.scaled(10.5), color: palette.textMuted }}>{option.description}</span>
                        ) : null}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : null}
            <input
              type="text"
              value={answer.custom || ''}
              onChange={event => update(index, { custom: event.target.value })}
              placeholder={t('desktop.agent.question.customPlaceholder')}
              style={{
                background: palette.surfaceAlt,
                color: palette.text,
                border: `1px solid ${palette.divider}`,
                borderRadius: 8,
                padding: '6px 10px',
                fontSize: fonts.scaled(12),
                outline: 'none',
              }}
            />
          </div>
        );
      })}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <button
          type="button"
          onClick={skip}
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
          {t('desktop.agent.question.skip')}
        </button>
        <button
          type="button"
          onClick={submit}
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
          {t('desktop.agent.question.submit')}
        </button>
      </div>
    </div>
  );
}

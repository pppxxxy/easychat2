// 角色卡「原始卡资料」只读区块（从 CharacterEditScreen 外提，守住 800 行棘轮）。
// 内容与手机 CharacterDetailScreen 的原始卡资料区一致。
import { useTranslation } from '../../../src/i18n/I18nContext.js';

export default function CharacterRawCard({ character, palette, fonts }) {
  const { t } = useTranslation();
  if (!character) return null;
  const hasContent = character.creatorNotes
    || character.postHistoryInstructions
    || (Array.isArray(character.tags) && character.tags.length > 0);
  if (!hasContent) return null;
  return (
    <div style={{
      border: `1px solid ${palette.divider}`,
      borderRadius: 8,
      padding: '8px 10px',
      display: 'flex',
      flexDirection: 'column',
      gap: 4,
    }}
    >
      <strong style={{ fontSize: fonts.scaled(12) }}>{t('character.detail.rawCard.title')}</strong>
      {character.creatorNotes || character.postHistoryInstructions ? (
        <>
          <span style={{ fontSize: fonts.scaled(10), color: palette.textFaint }}>{t('character.detail.rawCard.other')}</span>
          {character.creatorNotes ? (
            <div style={{ fontSize: fonts.scaled(11), color: palette.textMuted, whiteSpace: 'pre-wrap' }}>
              <strong>{t('character.detail.rawCard.creatorNotes')}: </strong>{String(character.creatorNotes)}
            </div>
          ) : null}
          {character.postHistoryInstructions ? (
            <div style={{ fontSize: fonts.scaled(11), color: palette.textMuted, whiteSpace: 'pre-wrap' }}>
              <strong>{t('character.detail.rawCard.postHistory')}: </strong>{String(character.postHistoryInstructions)}
            </div>
          ) : null}
        </>
      ) : null}
      {Array.isArray(character.tags) && character.tags.length > 0 ? (
        <div style={{ fontSize: fonts.scaled(11), color: palette.textMuted }}>
          <strong>{t('character.detail.rawCard.tags')}: </strong>{character.tags.join(t('character.library.group.nameJoin'))}
        </div>
      ) : null}
    </div>
  );
}

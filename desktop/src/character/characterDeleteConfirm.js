// 角色删除确认（桌面**唯一**实现）：角色库页与侧栏共用。
//
// 为什么要抽出来：侧栏的 × 此前直接跑 runDelete —— 点一下角色就没了，连它名下的
// 会话一起消失，全程没有任何确认（角色库页同一动作却有两段确认）。两个入口对同一件
// 破坏性操作给出不同待遇，是移植时漏了确认编排，不是设计。
//
// 口径与手机 CharacterLibraryScreen.showDeleteChoice 一致：先统计关联数据（会话/动态），
// 有就给出「只删角色 / 连记忆一起删」两选，让用户看见会连带删掉什么。
import { Alert } from '../platform/alert.js';

/**
 * 弹出删除确认。**不执行删除**——删除由调用方在按钮回调里做（onDelete）。
 * @returns {Promise<boolean>} 是否弹出了确认（false = 被拦下/无需处理）
 */
export async function confirmCharacterDelete({ t, character, collectImpact, onDelete }) {
  if (!character || character.id === 'default') return false;

  let impact = null;
  try {
    impact = await collectImpact([character.id]);
  } catch (error) {
    // 关联数据读不出来就不删：不能在「不知道会连带删掉什么」时动手。
    Alert.alert(t('common.error.deleteFailed'), t('common.error.storageOrPermission'));
    return false;
  }

  const intro = t('character.library.delete.introSingle', { name: character.name || character.id });

  if (!impact || (impact.sessionIds.length === 0 && impact.linkedMoments === 0)) {
    Alert.alert(t('character.library.delete.title'), intro, [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.delete'),
        style: 'destructive',
        onPress: () => onDelete(character.id, { deleteMemories: false }),
      },
    ]);
    return true;
  }

  const details = [];
  if (impact.sessionIds.length > 0) {
    details.push(t('character.library.delete.detail.memories', { count: impact.sessionIds.length }));
  }
  if (impact.linkedMoments > 0) {
    details.push(t('character.library.delete.detail.moments', { count: impact.linkedMoments }));
  }
  Alert.alert(
    t('character.library.delete.title'),
    t('character.library.delete.withLinked', {
      intro,
      details: details.join(t('character.library.delete.detail.join')),
    }),
    [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('character.library.delete.onlyCharacter'),
        onPress: () => onDelete(character.id, { deleteMemories: false }),
      },
      {
        text: t('common.delete'),
        style: 'destructive',
        onPress: () => onDelete(character.id, { deleteMemories: true }),
      },
    ]
  );
  return true;
}

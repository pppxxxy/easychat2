// 「后台生成」提示条（从 ChatPane 外提）：列出**非当前会话**正在跑的运行。
//
// 数据源是应用级登记表 sessionRuns——切走会话不会中止运行，回复会写回它自己的会话。
// 从 ChatPane 外提是为了守住 800 行棘轮；展示与跳转逻辑逐字未变。
import RunningNoticeBar from './RunningNoticeBar.jsx';
import { groupDisplayName } from '../group/groupModel.js';

export default function DesktopRunningNotice({ chat, activeSessionId, characterId, palette, fonts, t }) {
  return (
    <RunningNoticeBar
      activeSessionId={activeSessionId}
      sessionLabelOf={run => {
        const session = (chat.sessionsRef.current || []).find(item => item.id === run.sessionId);
        if (session && session.type === 'group') {
          return groupDisplayName(
            session,
            (session.members || [])
              .map(id => (chat.characters || []).find(item => item.id === id))
              .filter(Boolean)
              .map(item => String(item.name || '').trim())
              .filter(Boolean),
            t('common.groupChat'),
            t('character.library.group.nameJoin')
          );
        }
        const owner = (chat.characters || []).find(item => item.id === String((session && session.characterId) || run.characterId || ''));
        return String((owner && owner.name) || (session && session.name) || '');
      }}
      onOpen={sessionId => {
        // 切到正在跑的那段会话：先切角色再切会话（与会话列表的打开逻辑同一顺序）。
        const session = (chat.sessionsRef.current || []).find(item => item.id === sessionId);
        if (session && session.type !== 'group' && session.characterId && session.characterId !== characterId) {
          chat.switchCharacter(session.characterId).catch(() => {});
        }
        chat.switchSession(sessionId);
      }}
      palette={palette}
      fonts={fonts}
    />
  );
}

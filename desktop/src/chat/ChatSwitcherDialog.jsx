// 角色/群聊切换面板（从 ChatPane 外提，守住 800 行棘轮）。
import SwitcherPanel from './SwitcherPanel.jsx';
import { groupDisplayName } from '../group/groupModel.js';

export default function ChatSwitcherDialog({
  open,
  onClose,
  chat,
  characterId,
  activeSessionId,
  palette,
  fonts,
  t,
}) {
  return (
    <SwitcherPanel
      open={open}
      onClose={onClose}
      characters={chat.characters}
      activeId={characterId}
      onSwitchCharacter={id => chat.switchCharacter(id)}
      groupSessions={chat.groupSessions}
      activeSessionId={activeSessionId}
      onSwitchGroup={id => { chat.switchSession(id); }}
      groupNameOf={session => groupDisplayName(
        session,
        (session.members || [])
          .map(id => (chat.characters || []).find(item => item.id === id))
          .filter(Boolean)
          .map(item => String(item.name || '').trim())
          .filter(Boolean),
        t('common.groupChat'),
        t('character.library.group.nameJoin')
      )}
      palette={palette}
      fonts={fonts}
    />
  );
}

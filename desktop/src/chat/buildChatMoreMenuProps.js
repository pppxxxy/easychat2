// 「更多」菜单的 props 构造（从 ChatPane 外提）。
//
// 条目与可用态集中在这里，ChatPane 只传依赖并挂载 —— 这样 ChatPane 能守住
// 800 行棘轮，同时「菜单里到底有哪些动作」仍是一处可读清单。
import { Alert } from '../platform/alert.js';

export function buildChatMoreMenuProps({
  moreAnchor,
  setMoreAnchor,
  t,
  search,
  summary,
  ready,
  isSending,
  openInfo,
  openOverlay,
  onOpenNotice,
  messages,
  greeting,
  activeSessionId,
  isGroup,
  chat,
  scrubber,
  selection,
  onEditCharacter,
  setGroupSettingsOpen,
  modelThinking,
  palette,
  fonts,
  onOpenSettings,
}) {
  return {
    open: !!moreAnchor,
    anchor: moreAnchor,
    onClose: () => setMoreAnchor(null),
    onToggleSearch: () => (search.open ? search.closeSearch() : search.openSearch()),
    searchOpen: search.open,
    // 「总结」先打开面板：既能就地改设置，也能在这直接开始一次总结。
    onSummarize: () => openInfo('summary', () => openOverlay('summary')),
    summarizing: summary.summarizing,
    canSummarize: !!ready && !isSending,
    onOpenStats: () => openInfo('stats', () => openOverlay('stats')),
    onOpenVoiceSettings: () => openInfo('voice', () => openOverlay('voiceSettings')),
    onOpenSettings: typeof onOpenSettings === 'function' ? onOpenSettings : () => openOverlay('chatSettings'),
    // 公告：与设置→关于→免责条款是同一份内容（宿主传 onOpenNotice 进来）。
    onOpenNotice: typeof onOpenNotice === 'function' ? onOpenNotice : null,
    onOpenExport: () => openInfo('export', () => openOverlay('export')),
    canExport: messages.length > 0,
    onReselectGreeting: () => greeting.open('reselect'),
    canReselectGreeting: !!activeSessionId && !isSending,
    onOpenFullScreen: () => openOverlay('fullScreen'),
    canFullScreen: !!ready && !isGroup && !!chat.greetingReady,
    onOpenScrubber: () => openOverlay('scrubber'),
    canScrubber: scrubber.scrubberMessages.length > 0,
    onOpenSelection: selection.start,
    canSelect: !!ready && messages.length > 0,
    onOpenSwitcher: () => openOverlay('switcher'),
    onOpenConversationCard: () => openOverlay('conversationCard'),
    canConversationCard: !!ready && messages.length > 0,
    onEditRole: isGroup
      ? () => setGroupSettingsOpen(true)
      : (typeof onEditCharacter === 'function' ? onEditCharacter : null),
    onOpenModel: () => openInfo('model', modelThinking.openModelPanel),
    onOpenThinking: () => openInfo('thinking', modelThinking.openThinkingPanel),
    canSwitchModel: !!ready && !isSending,
    autoBroadcast: chat.ttsSettings && chat.ttsSettings.autoBroadcast === true,
    onToggleAutoBroadcast: value => {
      const current = chat.ttsSettings && chat.ttsSettings.autoBroadcast === true;
      if (!!value === current) return;
      chat.toggleBroadcast().catch(() => {
        Alert.alert(t('chat.tts.saveFailed.title'), t('chat.tts.saveFailed.body'));
      });
    },
    isGroup,
    palette,
    fonts,
  };
}

export default buildChatMoreMenuProps;

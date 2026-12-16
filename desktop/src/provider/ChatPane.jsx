// 聊天面板（桌面）：消息流 + 附件/表情包 + 输入区 + 消息操作菜单。
//
// 从 provider/DesktopApp.jsx 外提（那里已超 800 行棘轮）：本文件只负责「聊天页」这一屏，
// 编排数据来自 useDesktopChat（复用共享层 useChatSend/useSessionMessages）。
import { useEffect, useRef, useState } from 'react';

import { buildQuotePayload } from '../../../src/chat/chatHelpers.js';
import { Alert } from '../platform/alert.js';
import { resolveSteeringSend } from '../../../src/chat/steeringSend.js';
import { groupDisplayName, speakerNameOf } from '../group/groupModel.js';
import GroupSettingsPanel from '../group/GroupSettingsPanel.jsx';
import MentionPicker from '../group/MentionPicker.jsx';
import GroupHeaderBar from '../chat/GroupHeaderBar.jsx';
import ConversationCardPanel from '../chat/ConversationCardPanel.jsx';
import PanelShell from '../chat/PanelShell.jsx';
import ChatComposer from './ChatComposer.jsx';
import MemorySummaryPanel from '../chat/MemorySummaryPanel.jsx';
import { countCompactionMessages } from '../../../src/chat/sessionCompaction.js';
import { useTranslation } from '../../../src/i18n/I18nContext.js';
import { useApp } from '../../../src/context/AppContext.js';
import AttachmentChips from '../attachments/AttachmentChips.jsx';
import useDesktopAttachments from '../attachments/useDesktopAttachments.js';
import { buildBranchNav } from '../chat/branchNav.js';
import useDesktopMessageWindow from '../chat/useDesktopMessageWindow.js';
import useDesktopMessageReveal from '../chat/useDesktopMessageReveal.js';
import useChatOverlays from '../chat/useChatOverlays.js';
import useChatSearchShortcut from '../chat/useChatSearchShortcut.js';
import ChatMoreMenu from '../chat/ChatMoreMenu.jsx';
import DockedInfoPanel from '../chat/DockedInfoPanel.jsx';
import useChatDock from '../chat/useChatDock.js';
import QuotePreview from '../chat/QuotePreview.jsx';
import ModelFallbackNotice from '../chat/ModelFallbackNotice.jsx';
import DropHint from '../attachments/DropHint.jsx';
import ChatSearchBar from '../chat/ChatSearchBar.jsx';
import FullScreenInput from '../chat/FullScreenInput.jsx';
import MessageSelectionBar from '../chat/MessageSelectionBar.jsx';
import MessageList from './MessageList.jsx';
import ScrollScrubber from '../chat/ScrollScrubber.jsx';
import useDesktopScrubber from '../chat/useDesktopScrubber.js';
import useMessageSelection from '../chat/useMessageSelection.js';
import useDesktopModelThinking from '../chat/useDesktopModelThinking.js';
import ContextUsageBar from '../chat/ContextUsageBar.jsx';
import GreetingPicker from '../chat/GreetingPicker.jsx';
import ChatInfoPanels from '../chat/ChatInfoPanels.jsx';
import { saveImageAs } from '../chat/saveImageAs.js';
import { consumeGreetingPicker, subscribe as subscribeGreetingRequest } from '../chat/greetingRequest.js';
import useDesktopBranches from '../chat/useDesktopBranches.js';
import useDesktopCompaction from '../chat/useDesktopCompaction.js';
import useDesktopContextUsage from '../chat/useDesktopContextUsage.js';
import useDesktopGreeting from '../chat/useDesktopGreeting.js';
import MessageActionsMenu from '../render/MessageActionsMenu.jsx';
import StickerNameDialog from '../stickers/StickerNameDialog.jsx';
import StickerPanel from '../stickers/StickerPanel.jsx';
import useDesktopStickers from '../stickers/useDesktopStickers.js';
import useDesktopChat from './useDesktopChat.js';
import useDesktopVoiceSend from '../chat/useDesktopVoiceSend.js';
import useDesktopChatSearch from '../chat/useDesktopChatSearch.js';
import useDesktopMemorySummary from '../chat/useDesktopMemorySummary.js';
import useAutoCompact from '../../../src/chat/useAutoCompact.js';
import { buildChatMoreMenuProps } from '../chat/buildChatMoreMenuProps.js';
import ChatSettingsPanel from '../chat/ChatSettingsPanel.jsx';
import DesktopRunningNotice from '../chat/DesktopRunningNotice.jsx';
import ChatModelDialogs from '../chat/ChatModelDialogs.jsx';
import ChatSwitcherDialog from '../chat/ChatSwitcherDialog.jsx';
import { runCardCommand } from '../chat/cardCommand.js';
import useDesktopPendingQuote from '../chat/useDesktopPendingQuote.js';
import { handleQuoteClick } from '../chat/quoteClick.js';

// `/compact` 或 `compact`（可带关注点）：把当前会话总结入记忆（与手机同一条指令）。
const COMPACT_COMMAND_PATTERN = /^\/?compact(?:\s+([\s\S]+))?$/i;

export default function ChatPane({ palette, fonts, tokens, onEditCharacter = null, onOpenTranscription = null, onOpenNotice = null, onOpenSystemSettings = null }) {
  const { t } = useTranslation();
  const chat = useDesktopChat();
  const {
    messages,
    isSending,
    input,
    onInputChange,
    sendText,
    regenerateMessage,
    modelFallbackNotice,
    scrollRef,
    onMessagesScroll,
    autoScrollToBottom,
    ready,
    attachments,
    characterId,
    activeSessionId,
    setMessages,
    isGroup,
    groupCharacters,
    groupMissingIds,
    activeSession,
  } = chat;
  const lastCountRef = useRef(0);
  const [dragOver, setDragOver] = useState(false);
  const [menu, setMenu] = useState(null);
  // 「生成角色卡」的来源消息：null = 整段会话；选中若干条时只把选中消息交给面板。
  const [cardMessages, setCardMessages] = useState(null);
  // 上下文占用：窗口取当前模型声明值（桌面无本地模型），只在消息条数变化时重算。
  const usage = useDesktopContextUsage({ messages, characterId });
  const [usageDismissed, setUsageDismissed] = useState(false);
  const [groupSettingsOpen, setGroupSettingsOpen] = useState(false);
  const messageWindow = useDesktopMessageWindow(activeSessionId); // 长会话窗口化，见 hook 注释
  // 右栏可停靠信息面板：宽窗口停靠，窄窗口回落到原来的模态弹层（见 useChatDock）。
  const dock = useChatDock();
  const openInfo = (tab, fallback) => (dock.canDock ? dock.open(tab) : fallback());
  const [mentionOpen, setMentionOpen] = useState(false);
  const memberNames = groupCharacters.map(c => String(c.name || '').trim()).filter(Boolean);
  const groupName = isGroup
    ? groupDisplayName(activeSession, memberNames, t('common.groupChat'), t('character.library.group.nameJoin'))
    : '';
  const compact = useDesktopCompaction({ setMessages, messagesRef: chat.messagesRef, characterId, usage });
  // 自动压缩（与手机 useAutoCompact 同一判定）：此前设置开关在桌面是死的，
  // 上下文涨到阈值也不会压缩，直到请求超限报错。静默触发（不弹成功/失败框）。
  const compactBusyRef = useRef(false);
  useEffect(() => { compactBusyRef.current = compact.compactBusy; }, [compact.compactBusy]);
  useAutoCompact({
    enabled: chat.chatOptions ? chat.chatOptions.autoCompact !== false : true,
    contextUsage: usage,
    isSending,
    messages,
    compactBusyRef,
    onCompact: options => compact.compact({ ...(options || {}), silent: true }),
    modelOutputCap: usage.maxOutput,
  });
  // 定位到某条消息（先扩窗再滚）：搜索 / 定位条 / 通知点击 / 全库搜索共用同一套，
  // pendingTarget 的消费也在这个 hook 里（此前桌面只 set 没人读）。
  const { pendingTarget, consumePendingTarget, pendingQuote, consumePendingQuote } = useApp();
  useDesktopPendingQuote({
    ready,
    pendingQuote,
    consumePendingQuote,
    activeSessionId,
    setQuoteTarget: chat.setQuoteTarget,
  });
  const messageReveal = useDesktopMessageReveal({
    messages,
    scrollRef,
    windowSize: messageWindow.windowSize,
    setWindowSize: messageWindow.setWindowSize,
    pendingTarget,
    consumePendingTarget,
    activeSessionId,
    ready,
  });
  // 对话内搜索：命中与推进口径复用共享层 chatSearchMath，桌面只补滚动与高亮。
  const search = useDesktopChatSearch({ messages, scrollRef, reveal: messageReveal.reveal });
  // 记忆总结：共享层 maybeAutoSummarize 在桌面是 no-op，这里补显式入口与自动触发。
  // 模型与思考：只做在线部分（桌面无本地模型）。
  const modelThinking = useDesktopModelThinking({
    isSending,
    sendLockRef: chat.sendLockRef,
  });
  // 定位条：预览缓存复用共享层 buildScrubberPreview（流式期间只重算尾部一条）。
  const scrubber = useDesktopScrubber({
    messages,
    characterName: chat.characterName,
    scrollRef,
    searchFocusedId: search.focusedId,
    reveal: messageReveal.reveal,
  });
  // 多选与批量删除：计划由 messageDeletionPlan 算（删光 ≡ 清空、连续尾段归档）。
  const selection = useMessageSelection({
    messages,
    messagesRef: chat.messagesRef,
    setMessages,
    activeSession,
    activeSessionId,
    characterId,
    charactersRef: chat.charactersRef,
    sessionsRef: chat.sessionsRef,
    updateCharacter: chat.updateCharacter,
    setGreetingReady: chat.setGreetingReady,
    refreshSessions: chat.refreshSessions,
    isSending,
    ready,
    setQuoteTarget: chat.setQuoteTarget,
    errorRawRef: chat.errorRawRef,
  });
  // 引用：复用共享 buildQuotePayload 的字段口径（name 取角色名或「我」）。
  // 放在 JSX 外是为了让菜单 props 保持一行一项（ChatPane 已到 800 行上限）。
  const handleQuote = target => chat.setQuoteTarget(buildQuotePayload(
    target,
    target.role === 'user' ? t('chat.bubble.me') : (chat.characterName || '')
  ));
  const summary = useDesktopMemorySummary({
    charactersRef: chat.charactersRef,
    sessionsRef: chat.sessionsRef,
    character: chat.character,
    messagesRef: chat.messagesRef,
    activeSessionId,
    updateCharacter: chat.updateCharacter,
    refreshSessions: chat.refreshSessions,
  });
  // 把自动总结接到共享层的发送链路（useChatSend 回复落盘后调 maybeAutoSummarize）。
  // 用 ref 转发而不是改 hook 的参数：实例在面板里创建，hook 不能反向依赖它。
  useEffect(() => {
    if (!chat.autoSummarizeRef) return undefined;
    chat.autoSummarizeRef.current = summary.autoSummarize;
    return () => { chat.autoSummarizeRef.current = null; };
  }, [chat.autoSummarizeRef, summary.autoSummarize]);
  // 弹层开关集中成一个对象（外提到 useChatOverlays）：它们同属「这一屏的浮层」，
  // 十个独立 useState 只是把组件顶部拉长，没有一个是独立语义。
  const { overlays, openOverlay, closeOverlay } = useChatOverlays();
  const [moreAnchor, setMoreAnchor] = useState(null);
  // Ctrl/Cmd+F 打开对话内搜索（桌面用户的肌肉记忆；手机没有条件按组合键）。
  useChatSearchShortcut({
    open: search.open,
    openSearch: search.openSearch,
    closeSearch: search.closeSearch,
    enabled: messages.length > 0,
  });
  // 开场白：手机版新建对话前先选开场白（选完写回角色卡并作为首条消息）。
  // 桌面缺这一步时新会话 greetingSelected=false，共享发送链路会静默拒绝发送。
  const greeting = useDesktopGreeting({
    character: chat.character,
    messagesRef: chat.messagesRef,
    activeSessionId,
    updateCharacter: chat.updateCharacter,
    setMessages,
    setGreetingReady: chat.setGreetingReady,
    refreshSessions: chat.refreshSessions,
    onCreated: created => chat.switchSession(created.id),
  });
  const branchesApi = useDesktopBranches({
    activeSessionId,
    setMessages,
    messagesRef: chat.messagesRef,
    isSending,
    ready,
    refreshToken: chat.branchesRefreshToken || 0,
  });
  // 版本切换器挂在「分叉点之后的第一条助手消息」上（与 Android MessageList 同口径）。
  const branchNav = buildBranchNav(messages, branchesApi.branchesByFork);
  // 切会话后「已忽略提示」复位：提示条是「本次进入会话内不再出现」。
  useEffect(() => {
    setUsageDismissed(false);
  }, [activeSessionId]);
  const attach = useDesktopAttachments({
    attachments,
    attachmentsRef: chat.attachmentsRef,
    setAttachments: chat.setAttachments,
    isSending,
    ready,
    captureSessionGuard: chat.captureSessionGuard,
    isSessionGuardCurrent: chat.isSessionGuardCurrent,
  });
  const hasAttachments = attach.attachments.length > 0;
  const stickersApi = useDesktopStickers({
    ready,
    isSending,
    captureSessionGuard: chat.captureSessionGuard,
    isSessionGuardCurrent: chat.isSessionGuardCurrent,
    sendMessage: chat.sendMessage,
    getInput: chat.getInput,
  });
  // 表情包列表回填给聊天编排：助手回复的 [[表情包:名称]] 解析与提示词注入都要读它。
  useEffect(() => {
    chat.setStickers(stickersApi.stickers);
  }, [chat.setStickers, stickersApi.stickers]);
  // 语音消息：录音 → 转写（共享 transcribeAudio）→ 发送（共享 createVoiceMessage）。
  const voiceApi = useDesktopVoiceSend({
    ready,
    isSending,
    isGroup,
    sessionOwnerMissing: chat.sessionOwnerMissing,
    selectionOpen: selection.selecting,
    greetingReady: chat.greetingReady,
    activeSessionId,
    characterId,
    captureSessionGuard: chat.captureSessionGuard,
    isSessionGuardCurrent: chat.isSessionGuardCurrent,
    sendMessage: chat.sendMessage,
    requestGreeting: purpose => greeting.open(purpose),
  });

  useEffect(() => {
    globalThis.__easychat2Chat = {
      ready,
      greetingReady: chat.greetingReady,
      isSending,
      input: String(input || ''),
      messages: messages.length,
      attachments: attach.attachments.length,
    };
  }, [ready, chat.greetingReady, isSending, input, messages.length, attach.attachments.length]);

  // 顶栏「+」的请求：ChatPane 是唯一持有 messagesRef/setMessages 的地方，
  // 所以选择器在这里开。请求是一次性动作，读一次即清（见 greetingRequest.js）。
  // 两条路径都要接：① 已经在本页时直接收到通知；② 请求发生在 ChatPane 未挂载期间
  // （顶栏先 setView('chat') 再发请求，而本次渲染可能还没提交），挂载时再消费一次。
  useEffect(() => {
    const openPending = () => {
      const purpose = consumeGreetingPicker();
      if (purpose) greeting.open(purpose);
    };
    openPending();
    return subscribeGreetingRequest(openPending);
  }, [greeting.open]);

  useEffect(() => {
    if (messages.length !== lastCountRef.current) {
      lastCountRef.current = messages.length;
      autoScrollToBottom();
    }
  }, [messages, autoScrollToBottom]);

  const submit = () => {
    const text = String(input || '').trim();
    // I1：本轮还在跑（工具循环）时按下发送 = 把这句话注入下一轮，而不是排队等。
    // 判定与提示文案全部复用共享层 resolveSteeringSend。
    const steeringDecision = resolveSteeringSend({
      inFlight: isSending,
      text,
      hasAttachments,
      steeringAvailable: !!chat.steeringAvailable,
    });
    if (steeringDecision.action === 'queued') {
      if (chat.pushSteering(steeringDecision.text)) {
        onInputChange('');
        // 清掉落盘草稿：否则重启会把已注入的那句当成未发送的草稿恢复出来。
        Promise.resolve(chat.persistDraftNow(activeSessionId, '')).catch(() => {});
      }
      return;
    }
    if (steeringDecision.action === 'blocked') {
      if (steeringDecision.reason === 'attachments') {
        Alert.alert(t('chat.send.steering.title'), t('chat.send.steering.attachments'));
      } else if (steeringDecision.reason === 'noLoop') {
        // 本轮不是工具循环：没有「下一轮」可注入，文字留在输入框里等本轮结束再发。
        chat.setSteeringNote(t('chat.send.steering.noLoop'));
      }
      return;
    }
    // /compact 指令（手机 ChatScreen.onSend 同一分支）：显式输入即代表意图，
    // 不把命令字面量发给模型；支持 `/compact 关注点` 透传给记忆总结提示词。
    const compactMatch = COMPACT_COMMAND_PATTERN.exec(text);
    if (compactMatch && !hasAttachments) {
      onInputChange('');
      if (isGroup) {
        Alert.alert(t('chat.summary.groupUnsupported.title'), t('chat.compact.groupUnsupported.body'));
      } else {
        summary.summarize({ session: activeSession, list: messages, manual: true, focus: compactMatch[1] || '' }).catch(() => {});
      }
      return;
    }
    globalThis.__easychat2Submit = {
      calls: ((globalThis.__easychat2Submit && globalThis.__easychat2Submit.calls) || 0) + 1,
      text,
      attachments: attach.attachments.length,
      isSending,
      ready,
      timestamp: Date.now(),
    };
    if ((!text && !hasAttachments) || isSending || !ready) return;
    // 与手机 ChatScreen.onSend 同一条前置分支：单聊还没选过开场白时，发送不是静默失败，
    // 而是先让用户选开场白（共享层 useChatSend 此时会直接 return false，什么都不会发生）。
    if (!isGroup && !chat.greetingReady) {
      greeting.open(activeSessionId ? 'reselect' : 'new');
      return;
    }
    // 冒烟/排查用：记录 sendText 的返回值或异常（不改变正常流程）。
    const result = sendText(text);
    const snapshotErrors = () => {
      try {
        return JSON.parse(JSON.stringify(chat.errorRawRef.current || {}));
      } catch (error) {
        return null;
      }
    };
    if (result && typeof result.then === 'function') {
      result.then(value => {
        globalThis.__easychat2Send = { ok: value !== false, value: String(value), rawErrors: snapshotErrors() };
      }).catch(error => {
        globalThis.__easychat2Send = { ok: false, error: String((error && error.message) || error), rawErrors: snapshotErrors() };
      });
    }
  };

  const composerDisabled = isSending || !ready || attach.loading;
  const canSend = !isSending && ready && (!!String(input || '').trim() || hasAttachments);
  const iconButton = {
    width: 40,
    height: 40,
    flex: 'none',
    background: 'transparent',
    color: palette.text,
    border: `1px solid ${palette.divider}`,
    borderRadius: 10,
    cursor: composerDisabled ? 'default' : 'pointer',
    fontSize: 17,
    lineHeight: 1,
  };

  // 「更多」菜单的全部条目与可用态集中在这里：一处就能看清这一屏提供了什么。
  const moreMenuProps = {
    ...buildChatMoreMenuProps({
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
    }),
    // 从菜单打开「生成角色卡」时总是用整段会话（选中态入口才限定消息）。
    onOpenConversationCard: () => {
      setCardMessages(null);
      openOverlay('conversationCard');
    },
  };

  // 富 HTML 卡片里的命令按钮（手机 onSlashCommand 同口径）：先确认再直接发送。
  const handleCardCommand = command => runCardCommand({ command, chat, t });

  return (
    <div style={{ flex: 1, display: 'flex', minHeight: 0, minWidth: 0 }}>
    <div
      style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0, minWidth: 0, position: 'relative' }}
      onDragOver={event => {
        if (!event.dataTransfer) return;
        const types = Array.from(event.dataTransfer.types || []);
        if (!types.includes('Files')) return;
        event.preventDefault();
        if (!dragOver) setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={event => {
        event.preventDefault();
        setDragOver(false);
        const files = event.dataTransfer && event.dataTransfer.files;
        if (files && files.length > 0) attach.addFiles(files);
      }}
    >
      {isGroup ? (
        <GroupHeaderBar
          groupName={groupName}
          memberCount={groupCharacters.length}
          missingCount={groupMissingIds.length}
          mentionOpen={mentionOpen}
          onToggleMention={() => setMentionOpen(value => !value)}
          onOpenSettings={() => setGroupSettingsOpen(true)}
          palette={palette}
          fonts={fonts}
        />
      ) : null}
      {/* 后台生成提示：列出**非当前会话**正在跑的运行（当前会话由输入区的停止键体现）。
          数据源是应用级登记表 sessionRuns——切走会话不会中止运行，回复会写回它自己的会话。 */}
      <DesktopRunningNotice
        chat={chat}
        activeSessionId={activeSessionId}
        characterId={characterId}
        palette={palette}
        fonts={fonts}
        t={t}
      />
      <ChatSearchBar
        open={search.open}
        query={search.query}
        onChangeQuery={search.changeQuery}
        matchCount={search.matchCount}
        activeMatchIndex={search.activeMatchIndex}
        onPrev={search.prev}
        onNext={search.next}
        onClose={search.closeSearch}
        palette={palette}
        fonts={fonts}
      />
      <ContextUsageBar
        usage={usage}
        dismissed={usageDismissed}
        meaningfulMessages={countCompactionMessages(messages)}
        onDismiss={() => setUsageDismissed(true)}
        onCompact={() => openOverlay('compactFocus')}
        compactBusy={compact.compactBusy}
        palette={palette}
        fonts={fonts}
      />
      <div
        ref={scrollRef}
        onScroll={onMessagesScroll}
        style={{ flex: 1, overflow: 'auto', padding: '16px 20px' }}
      >
        {/* 消息列宽度上限：气泡宽度是容器百分比，2560px 宽屏下不加限制会一行 130+ 个汉字。
            滚动条仍贴窗口右缘（外层容器保持满宽），只有内容列居中收窄。 */}
        <div style={{ maxWidth: 1040, width: '100%', margin: '0 auto' }}>
        <MessageList
          messages={messages}
          windowSize={messageWindow.windowSize}
          onExpandWindow={messageWindow.expand}
          palette={palette}
          fonts={fonts}
          tokens={tokens}
          bubbleStyle={chat.chatOptions && chat.chatOptions.bubbleStyle}
          fullWidth={chat.chatOptions && chat.chatOptions.fullWidth === true}
          richHtml={!(chat.chatOptions && chat.chatOptions.richHtml === false)}
          thinkingDisplay={chat.thinkingDisplay || 'fold'}
          onQuoteClick={quoted => handleQuoteClick({ quoted, messagesRef: chat.messagesRef, reveal: messageReveal.reveal, t })}
          selecting={selection.selecting}
          selectedIds={selection.selectedIds}
          onToggleSelect={selection.toggle}
          focusedId={search.focusedId}
          speakerNameOf={speakerNameOf}
          isGroup={isGroup}
          memberNames={memberNames}
          groupName={groupName}
          onRegenerate={regenerateMessage}
          onCommand={handleCardCommand}
          onMenu={(target, anchor) => setMenu({ message: target, anchor })}
          // 图片预览里的「另存为」与消息菜单同一个动作。
          onSaveImage={saveImageAs}
          onGenerateImage={(messageId, replyText) => {
            // 手动生成/重试：与手机一致，不受「自动配图」开关限制。
            chat.generateInlineImage(messageId, replyText).catch(() => {});
          }}
          branchNav={branchNav}
          // 分叉点的全部分支（按 forkMessageId 分组，共享层 branchTree 的结果）。
          forkBranches={branchesApi.branchesByFork}
          onCheckoutBranch={target => branchesApi.checkout(target)}
          onDeleteBranch={target => branchesApi.remove(target)}
          branchDisabled={isSending || branchesApi.checkingOut}
        />
        </div>
      </div>
      {dragOver ? <DropHint palette={palette} fonts={fonts} label={t('chat.attach.dropHint')} /> : null}
      <ModelFallbackNotice notice={modelFallbackNotice} palette={palette} fonts={fonts} />
      {chat.steeringNote ? (
        <div style={{ padding: '4px 16px', fontSize: fonts.scaled(11), color: palette.textMuted }}>
          {chat.steeringNote}
        </div>
      ) : null}
      <AttachmentChips
        attachments={attach.attachments}
        palette={palette}
        fonts={fonts}
        disabled={isSending}
        onRemove={attach.removeAttachment}
      />
      <QuotePreview
        quoteTarget={chat.quoteTarget}
        onClear={() => chat.setQuoteTarget(null)}
        palette={palette}
        fonts={fonts}
        t={t}
      />
      {stickersApi.panelOpen ? (
        <StickerPanel
          stickers={stickersApi.stickers}
          palette={palette}
          fonts={fonts}
          busy={stickersApi.busy}
          disabled={isSending || !ready}
          onSend={stickersApi.sendSticker}
          onImport={stickersApi.importSticker}
          onRemove={stickersApi.removeSticker}
          onMove={stickersApi.moveSticker}
          onClose={() => stickersApi.setPanelOpen(false)}
        />
      ) : null}
      <ChatComposer
        input={input}
        onInputChange={onInputChange}
        submit={submit}
        chat={chat}
        attach={attach}
        stickersApi={stickersApi}
        voice={voiceApi}
        isSending={isSending}
        ready={ready}
        composerDisabled={composerDisabled}
        canSend={canSend}
        iconButton={iconButton}
        search={search}
        messages={messages}
        onOpenMore={rect => setMoreAnchor({ x: rect.left - 150, y: rect.bottom + 6 })}
        palette={palette}
        fonts={fonts}
      />
      {isGroup ? (
        <PanelShell open={mentionOpen} onClose={() => setMentionOpen(false)} width={420}>
          <MentionPicker
            open={mentionOpen}
            members={groupCharacters}
            palette={palette}
            fonts={fonts}
            onClose={() => setMentionOpen(false)}
            onPick={name => {
              // 插入到文本末尾并补一个空格：桌面没有可靠的光标位置来源
              //（受控 textarea 的 selectionStart 在输入法组合期间不可信）。
              const current = String(input || '');
              const prefix = current && !/\s$/.test(current) ? `${current} ` : current;
              onInputChange(`${prefix}@${name} `);
              setMentionOpen(false);
            }}
          />
        </PanelShell>
      ) : null}
      {isGroup && activeSession ? (
        <GroupSettingsPanel
          open={groupSettingsOpen}
          onClose={() => setGroupSettingsOpen(false)}
          session={activeSession}
          members={groupCharacters}
          // 全部角色：成员勾选要从这里增删（members 只是已选中的那些）。
          allCharacters={chat.characters}
          missingIds={groupMissingIds}
          palette={palette}
          fonts={fonts}
          onSaved={() => chat.refreshSessions().catch(() => {})}
        />
      ) : null}
      <MessageSelectionBar
        selection={selection}
        isSending={isSending}
        palette={palette}
        fonts={fonts}
        onForgeCard={() => {
          const selected = (Array.isArray(messages) ? messages : [])
            .filter(item => item && item.id && selection.selectedIds.includes(String(item.id)));
          if (selected.length === 0 || isSending) return;
          setCardMessages(selected);
          selection.cancel();
          openOverlay('conversationCard');
        }}
      />
      <ChatModelDialogs
        modelThinking={modelThinking}
        isSending={isSending}
        overlays={overlays}
        closeOverlay={closeOverlay}
        compact={compact}
        palette={palette}
        fonts={fonts}
      />
      <ChatSwitcherDialog
        open={overlays.switcher}
        onClose={() => closeOverlay('switcher')}
        chat={chat}
        characterId={characterId}
        activeSessionId={activeSessionId}
        palette={palette}
        fonts={fonts}
        t={t}
      />
      <MemorySummaryPanel
        open={overlays.summary}
        onClose={() => closeOverlay('summary')}
        onSummarize={() => summary.summarize({})}
        summarizing={summary.summarizing}
        canSummarize={!!ready && !isSending}
        palette={palette}
        fonts={fonts}
      />
      <PanelShell
        open={overlays.conversationCard}
        onClose={() => closeOverlay('conversationCard')}
      >
        <ConversationCardPanel
          messages={cardMessages || messages}
          characterName={chat.characterName}
          userName={String((chat.userNameRef && chat.userNameRef.current) || '')}
          palette={palette}
          fonts={fonts}
          onGenerated={() => closeOverlay('conversationCard')}
        />
      </PanelShell>
      <ScrollScrubber
        open={overlays.scrubber}
        onClose={() => closeOverlay('scrubber')}
        count={scrubber.scrubberMessages.length}
        previews={scrubber.previews}
        onSeek={index => { scrubber.seek(index); }}
        onToStart={scrubber.toStart}
        onToEnd={scrubber.toEnd}
        palette={palette}
        fonts={fonts}
      />
      <FullScreenInput
        open={overlays.fullScreen}
        value={input}
        onChange={onInputChange}
        onSend={() => { closeOverlay('fullScreen'); submit(); }}
        onClose={() => closeOverlay('fullScreen')}
        palette={palette}
        fonts={fonts}
        sendLabel={t('chat.fullscreen.send')}
      />
      <StickerNameDialog
        pending={stickersApi.pending}
        nameDraft={stickersApi.nameDraft}
        palette={palette}
        fonts={fonts}
        busy={stickersApi.busy}
        onChange={stickersApi.setNameDraft}
        onCancel={stickersApi.cancelPending}
        onSave={stickersApi.confirmSave}
      />
      <GreetingPicker
        {...greeting.pickerProps}
        palette={palette}
        fonts={fonts}
        busy={greeting.busy}
        onCancel={greeting.cancel}
        onConfirm={greeting.confirm}
      />
      <ChatSettingsPanel
        open={overlays.chatSettings}
        onClose={() => closeOverlay('chatSettings')}
        chat={chat}
        compact={compact}
        usage={usage}
        isGroup={isGroup}
        onOpenSystemSettings={onOpenSystemSettings}
        onEditRole={isGroup
          ? () => setGroupSettingsOpen(true)
          : (typeof onEditCharacter === 'function' ? onEditCharacter : null)}
        palette={palette}
        fonts={fonts}
      />
      <ChatMoreMenu {...moreMenuProps} />
      <ChatInfoPanels
        overlays={overlays} onCloseOverlay={closeOverlay}
        activeSessionId={activeSessionId}
        messageCount={messages.filter(item => item && !item.transient).length}
        messages={messages} isGroup={isGroup} chat={chat}
        title={isGroup ? groupName : String((chat.character && chat.character.name) || '')}
        characterName={String((chat.character && chat.character.name) || '')}
        userName={String((chat.userNameRef && chat.userNameRef.current) || '')}
        onOpenTranscription={onOpenTranscription}
        palette={palette} fonts={fonts}
      />
      {menu ? (
        <MessageActionsMenu
          message={menu.message}
          anchor={menu.anchor}
          palette={palette}
          fonts={fonts}
          onClose={() => setMenu(null)}
          onQuote={handleQuote}
          onRegenerate={regenerateMessage}
          onEditUserMessage={chat.editUserMessage}
          // 删除图片消息：走与批量删除同一条编排（此前没传 → 菜单项是死的）。
          onDeleteImageMessage={selection.removeOne}
          // 手动播报：走共享 useChatTts（会自己 resolve 角色/全局 TTS 配置）。
          onBroadcast={target => chat.broadcastMessage(String((target && target.text) || ''))}
          // 另存为：手机的「保存到相册」在桌面的等价物（逻辑见 chat/saveImageAs.js）。
          onSaveImage={saveImageAs}
          // 存为表情包：复用桌面图片链路（scale + JPEG，与手机同口径），处理完进命名对话框。
          onSaveAsSticker={image => {
            if (!image || !image.uri) return;
            stickersApi.prepareFromUri({ uri: image.uri, mime: image.mime, name: 'sticker' }).catch(() => {});
          }}
          // 手动生成配图：与手机一致，不受「自动配图」开关限制（助手消息菜单）。
          onGenerateImage={message => {
            chat.generateInlineImage(message.id, message.text).catch(() => {});
          }}
          canRegenerate={!isSending}
        />
      ) : null}
    </div>
      {dock.tab ? (
        <DockedInfoPanel
          tab={dock.tab}
          onSelectTab={dock.open}
          onClose={dock.close}
          chat={chat}
          messages={messages}
          summary={summary}
          modelThinking={modelThinking}
          activeSessionId={activeSessionId}
          isGroup={isGroup}
          groupName={groupName}
          ready={ready}
          isSending={isSending}
          onOpenTranscription={onOpenTranscription}
          palette={palette}
          fonts={fonts}
        />
      ) : null}
    </div>
  );
}
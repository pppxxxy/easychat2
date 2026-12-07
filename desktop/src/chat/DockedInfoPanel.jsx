// 右栏可停靠信息面板（桌面）：把「关于这段对话的信息」从遮罩弹层变成常驻右栏。
//
// 为什么：桌面最宽的可用区域（1280~2560px）此前只放了一列消息流，统计 / 总结 /
// 导出 / 语音 / 模型这些信息都要「⋯ → 遮罩弹层 → 看完 → 关掉」，而且关掉就没了，
// 不能边看边对照聊天内容。手机屏幕小，Modal 是唯一能放内容的容器；桌面不是。
//
// 形态：右栏 + 标签页。面板本体仍是原来的组件，只是以 inline 形态渲染（不画遮罩、
// 不抢焦点，Esc 由本组件统一处理）。窗口不够宽时宿主回落到原来的模态弹层，
// 所以功能入口一个都没少。
import { useEffect } from 'react';

import { useTranslation } from '../../../src/i18n/I18nContext.js';
import ConversationExportPanel from './ConversationExportPanel.jsx';
import MemorySummaryPanel from './MemorySummaryPanel.jsx';
import { ModelPanel, ThinkingPanel } from './ModelThinkingPanels.jsx';
import SessionStatsPanel from './SessionStatsPanel.jsx';
import VoiceSettingsPanel from './VoiceSettingsPanel.jsx';

export const DOCK_TABS = ['stats', 'summary', 'export', 'voice', 'model', 'thinking'];

const TAB_LABEL_KEYS = {
  stats: 'chat.menu.sessionStats',
  summary: 'chat.menu.summary',
  export: 'chat.menu.export',
  voice: 'chat.voiceSettings.title',
  model: 'chat.menu.model',
  thinking: 'chat.menu.thinking',
};

export const DOCK_WIDTH = 360;

export default function DockedInfoPanel({
  tab,
  onSelectTab,
  onClose,
  // 面板数据：全部由宿主（ChatPane）传入，本组件不持有业务状态。
  chat,
  messages,
  summary,
  modelThinking,
  activeSessionId,
  isGroup,
  groupName,
  ready,
  isSending,
  onOpenTranscription,
  palette,
  fonts,
}) {
  const { t } = useTranslation();

  // 内嵌形态的面板不接 Esc（ModalShell 在 inline 时把 useDialog 关掉了），这里统一处理。
  useEffect(() => {
    const onKeyDown = event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const characterName = String((chat.character && chat.character.name) || '');
  const title = isGroup ? groupName : characterName;
  const messageCount = (Array.isArray(messages) ? messages : []).filter(item => item && !item.transient).length;

  return (
    <aside
      aria-label={t('desktop.dock.title')}
      style={{
        width: DOCK_WIDTH,
        flex: 'none',
        minWidth: 0,
        borderLeft: `1px solid ${palette.divider}`,
        background: palette.surface,
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
      }}
    >
      <div
        role="tablist"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 4,
          flexWrap: 'wrap',
          padding: '8px 8px 6px',
          borderBottom: `1px solid ${palette.divider}`,
          flex: 'none',
        }}
      >
        {DOCK_TABS.map(key => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => onSelectTab(key)}
            style={{
              background: tab === key ? palette.surfaceAlt : 'transparent',
              color: tab === key ? palette.text : palette.textMuted,
              border: `1px solid ${tab === key ? palette.primaryMuted : 'transparent'}`,
              borderRadius: 8,
              padding: '4px 8px',
              fontSize: fonts.scaled(11),
              fontWeight: tab === key ? 700 : 400,
              cursor: 'pointer',
            }}
          >
            {t(TAB_LABEL_KEYS[key])}
          </button>
        ))}
        <span style={{ flex: 1 }} />
        <button
          type="button"
          onClick={onClose}
          title={t('common.close')}
          aria-label={t('common.close')}
          style={{
            background: 'transparent',
            border: 'none',
            color: palette.textMuted,
            cursor: 'pointer',
            fontSize: 15,
            padding: '2px 6px',
          }}
        >
          ×
        </button>
      </div>

      <div style={{ flex: 1, overflow: 'auto', padding: 12, minHeight: 0 }}>
        {tab === 'stats' ? (
          <SessionStatsPanel
            inline
            open
            onClose={onClose}
            sessionId={activeSessionId || ''}
            messageCount={messageCount}
            palette={palette}
            fonts={fonts}
          />
        ) : null}
        {tab === 'summary' ? (
          <MemorySummaryPanel
            inline
            open
            onClose={onClose}
            onSummarize={() => summary.summarize({})}
            summarizing={summary.summarizing}
            canSummarize={!!ready && !isSending}
            palette={palette}
            fonts={fonts}
          />
        ) : null}
        {tab === 'export' ? (
          <ConversationExportPanel
            inline
            open
            onClose={onClose}
            messages={messages}
            title={title}
            characterName={characterName}
            userName={String((chat.userNameRef && chat.userNameRef.current) || '')}
            isGroup={isGroup}
            palette={palette}
            fonts={fonts}
          />
        ) : null}
        {tab === 'voice' ? (
          <VoiceSettingsPanel
            inline
            open
            onClose={onClose}
            isGroup={isGroup}
            chat={chat}
            onOpenTranscription={onOpenTranscription}
            palette={palette}
            fonts={fonts}
          />
        ) : null}
        {tab === 'model' ? (
          <ModelPanel
            inline
            open
            onClose={onClose}
            apiConfigs={modelThinking.apiConfigs}
            modelSourceId={modelThinking.modelSourceId}
            setModelSourceId={modelThinking.setModelSourceId}
            onSelectModel={modelThinking.applyModelSelection}
            busy={modelThinking.busy || isSending}
            palette={palette}
            fonts={fonts}
          />
        ) : null}
        {tab === 'thinking' ? (
          <ThinkingPanel
            inline
            open
            onClose={onClose}
            supported={modelThinking.thinkingSupported}
            thinking={modelThinking.thinking}
            levels={modelThinking.thinkingLevels}
            displays={modelThinking.thinkingDisplays}
            onApply={modelThinking.applyThinking}
            palette={palette}
            fonts={fonts}
          />
        ) : null}
      </div>
    </aside>
  );
}

// 模型/思考/压缩焦点三个对话框（从 ChatPane 外提，守住 800 行棘轮）。
import CompactFocusDialog from './CompactFocusDialog.jsx';
import { ModelPanel, ThinkingPanel } from './ModelThinkingPanels.jsx';

export default function ChatModelDialogs({
  modelThinking,
  isSending,
  overlays,
  closeOverlay,
  compact,
  palette,
  fonts,
}) {
  return (
    <>
      <ModelPanel
        open={modelThinking.modelOpen}
        onClose={() => modelThinking.setModelOpen(false)}
        apiConfigs={modelThinking.apiConfigs}
        modelSourceId={modelThinking.modelSourceId}
        setModelSourceId={modelThinking.setModelSourceId}
        onSelectModel={modelThinking.applyModelSelection}
        busy={modelThinking.busy || isSending}
        palette={palette}
        fonts={fonts}
      />
      <ThinkingPanel
        open={modelThinking.thinkingOpen}
        onClose={() => modelThinking.setThinkingOpen(false)}
        supported={modelThinking.thinkingSupported}
        thinking={modelThinking.thinking}
        levels={modelThinking.thinkingLevels}
        displays={modelThinking.thinkingDisplays}
        onApply={modelThinking.applyThinking}
        palette={palette}
        fonts={fonts}
      />
      <CompactFocusDialog
        open={overlays.compactFocus}
        busy={compact.compactBusy}
        onCancel={() => closeOverlay('compactFocus')}
        onConfirm={focus => { closeOverlay('compactFocus'); compact.compact({ focus }); }}
        palette={palette}
        fonts={fonts}
      />
    </>
  );
}

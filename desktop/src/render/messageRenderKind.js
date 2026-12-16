// 消息 → 渲染分支的判定（纯函数，Node 可测）。
//
// 口径与 Android 端 MessageBubble 对齐：
//   · 用户消息纯文本（不跑 Markdown，保持换行原文）；
//   · 助手消息含 HTML 标签走 iframe，其余走 Markdown；
//   · 错误气泡走独立样式，媒体消息走媒体组件；
//   · 语音消息（用户语音气泡；助手全语音模式的语音回复）走语音气泡，不渲染正文。
import { containsHtml } from '../../../src/chat/plainText.js';

export const RENDER_KIND = Object.freeze({
  EMPTY: 'empty',
  PENDING: 'pending',
  PLAIN: 'plain',
  MARKDOWN: 'markdown',
  HTML: 'html',
  MEDIA: 'media',
  VOICE: 'voice',
  ERROR: 'error',
});

export function resolveMessageRenderKind(message) {
  if (!message || typeof message !== 'object') return RENDER_KIND.EMPTY;
  if (message.role === 'system-error') return RENDER_KIND.ERROR;
  if (message.image) return RENDER_KIND.MEDIA;
  // 语音消息：用户语音（kind='voice'，正文仅为转写文本，不显示）与
  // 助手全语音模式（voiceMode='voice'：只显示语音气泡，不显示正文）。
  if (message.audio && (message.kind === 'voice' || message.voiceMode === 'voice')) {
    return RENDER_KIND.VOICE;
  }
  const text = String(message.text || '');
  if (!text.trim()) {
    return message.pending ? RENDER_KIND.PENDING : RENDER_KIND.EMPTY;
  }
  if (message.role === 'user') return RENDER_KIND.PLAIN;
  if (containsHtml(text)) return RENDER_KIND.HTML;
  return RENDER_KIND.MARKDOWN;
}

export default resolveMessageRenderKind;

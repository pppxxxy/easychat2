// 定位到某条消息（桌面）：**先扩窗，等 DOM 出现后再滚动**。
//
// 为什么需要它：桌面消息列表做了窗口化（只渲染尾部 N 条，见 useDesktopMessageWindow），
// 而对话内搜索 / 定位条 / 全库搜索 / 通知点击这四条跳转路径都直接 querySelector
// 找 `[data-message-id]` —— 目标消息不在窗口里就找不到，旧实现**静默 return**：
//   · 搜索栏显示「3/12」但按上/下一条毫无反应（命中数是按全量算的）；
//   · 定位条拖到一半没反应；
//   · 通知点击只切会话、定位不到那条消息（手机能定位，桌面不能）。
//
// 手机侧是 FlatList 的 scrollToIndex：目标被窗口化切走时扩窗重试。这里是同一语义，
// 只是滚动原语换成 scrollIntoView。
import { useCallback, useEffect, useRef, useState } from 'react';

// 目标消息上下留一点余量，避免它正好贴在窗口边缘（滚动后被吸顶/吸底遮住）。
const REVEAL_MARGIN = 20;
// 扩窗后等 DOM 出现的最大帧数（约 0.5s @60Hz）；超过就放弃（消息可能已删/不在本会话）。
const MAX_TRIES = 30;

/**
 * 要让第 index 条消息进入「尾部 windowSize 条」的渲染窗口，窗口至少要多大。
 * 纯函数：渲染的是 messages.slice(total - windowSize)，所以 index 可见 ⇔ windowSize ≥ total - index。
 */
export function neededWindowSize(total, index, margin = REVEAL_MARGIN) {
  const size = Number(total);
  const at = Number(index);
  if (!Number.isFinite(size) || size <= 0) return 0;
  if (!Number.isFinite(at) || at < 0 || at >= size) return 0;
  return Math.min(size, size - at + Math.max(0, margin));
}

export default function useDesktopMessageReveal({
  messages,
  scrollRef,
  windowSize,
  setWindowSize,
  // 通知点击 / 全库搜索带来的定位目标（AppContext 的 pendingTarget，手机 ChatScreen 同款）。
  // 收在这里是因为「定位」只有这一处实现：四条入口（搜索、定位条、通知、全库搜索）
  // 最终都走 reveal。桌面此前只 setPendingTarget 却没人消费——通知点击只能切会话。
  pendingTarget = null,
  consumePendingTarget = null,
  activeSessionId = '',
  ready = true,
}) {
  // pending 只是一个「请求」标记：{ id, seq }。seq 让连续两次定位同一条消息也会重跑。
  const [pending, setPending] = useState(null);
  const triesRef = useRef(0);
  const windowSizeRef = useRef(windowSize);
  windowSizeRef.current = windowSize;

  const reveal = useCallback((id) => {
    const target = String(id || '');
    if (!target) return false;
    const list = Array.isArray(messages) ? messages : [];
    const index = list.findIndex(message => message && String(message.id) === target);
    if (index < 0) return false;
    // 窗口渲染的是尾部 windowSize 条：要让 index 可见，窗口至少要 total - index 条。
    const needed = neededWindowSize(list.length, index);
    if (typeof setWindowSize === 'function' && needed > windowSizeRef.current) {
      setWindowSize(needed);
    }
    triesRef.current = 0;
    setPending(current => ({ id: target, seq: (current ? current.seq : 0) + 1 }));
    return true;
  }, [messages, setWindowSize]);

  // pendingTarget 消费（与手机 ChatScreen 同口径）：会话对上了才消费一次，
  // 消息不在当前会话里就只清掉目标、不乱滚。
  useEffect(() => {
    if (!ready || !pendingTarget) return;
    if (pendingTarget.sessionId !== activeSessionId) return;
    const exists = (Array.isArray(messages) ? messages : [])
      .some(message => message && String(message.id) === String(pendingTarget.messageId));
    if (typeof consumePendingTarget === 'function') consumePendingTarget();
    if (!exists) return;
    reveal(pendingTarget.messageId);
  }, [ready, pendingTarget, activeSessionId, messages, consumePendingTarget, reveal]);

  useEffect(() => {
    if (!pending) return undefined;
    let raf = 0;
    const attempt = () => {
      const root = scrollRef && scrollRef.current;
      const node = root && typeof root.querySelector === 'function'
        ? root.querySelector(`[data-message-id="${pending.id.replace(/"/g, '\\"')}"]`)
        : null;
      if (node && typeof node.scrollIntoView === 'function') {
        node.scrollIntoView({ block: 'center', behavior: 'smooth' });
        setPending(null);
        return;
      }
      triesRef.current += 1;
      if (triesRef.current > MAX_TRIES) {
        setPending(null);
        return;
      }
      raf = requestAnimationFrame(attempt);
    };
    raf = requestAnimationFrame(attempt);
    return () => cancelAnimationFrame(raf);
  }, [pending, messages, windowSize, scrollRef]);

  return { reveal };
}

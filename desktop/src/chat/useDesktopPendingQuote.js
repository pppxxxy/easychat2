// 听歌/看书/看屏幕评论「接话」带入的引用（从 ChatPane 外提，守住 800 行棘轮）。
//
// 与手机 ChatScreen 同口径：只在目标会话真正激活时消费一次，避免用户接话后又手动
// 切走会话时引用串场。payload.id 为空（评论不是会话内消息），点引用块不定位。
import { useEffect } from 'react';

export default function useDesktopPendingQuote({
  ready,
  pendingQuote,
  consumePendingQuote,
  activeSessionId,
  setQuoteTarget,
}) {
  useEffect(() => {
    if (!ready || !pendingQuote) return;
    if (pendingQuote.sessionId !== activeSessionId) return;
    const value = consumePendingQuote();
    if (value && value.payload && value.payload.text) setQuoteTarget(value.payload);
  }, [ready, pendingQuote, activeSessionId, consumePendingQuote, setQuoteTarget]);
}

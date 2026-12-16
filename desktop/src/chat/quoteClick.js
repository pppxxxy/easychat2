// 引用块点击跳转（从 ChatPane 内联回调外提，守住 800 行棘轮）。
import { Alert } from '../platform/alert.js';

export function handleQuoteClick({ quoted, messagesRef, reveal, t }) {
  if (!quoted || !quoted.id) return;
  const exists = (messagesRef.current || []).some(item => item && item.id === quoted.id);
  if (!exists) {
    Alert.alert(t('chat.quote.deleted.title'), t('chat.quote.deleted.body'));
    return;
  }
  reveal(quoted.id);
}

export default handleQuoteClick;

// Ctrl/Cmd+F 打开对话内搜索（桌面用户的肌肉记忆；手机没有条件按组合键）。
//
// 只在聊天页挂载期间生效，且不抢占浏览器/系统的其它快捷键（要求 Ctrl/Cmd+F 且无 Alt）。
// enabled=false（会话里还没有消息）时完全不挂监听。
import { useEffect } from 'react';

export default function useChatSearchShortcut({ open, openSearch, closeSearch, enabled }) {
  useEffect(() => {
    if (!enabled) return undefined;
    const onKeyDown = event => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      if (String(event.key || '').toLowerCase() !== 'f') return;
      event.preventDefault();
      if (open) closeSearch();
      else openSearch();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, openSearch, closeSearch, enabled]);
}

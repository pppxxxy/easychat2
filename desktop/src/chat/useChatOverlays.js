// 聊天页浮层开关（桌面）：十个浮层同属「这一屏的浮层」，集中成一个对象而不是十个 useState。
//
// 外提原因：ChatPane 贴着 800 行棘轮（tests/structure.s12b 会校验余量），
// 这段纯状态管理不该占它的地方。语义不变：openOverlay/closeOverlay 的调用方一行不用改。
import { useCallback, useState } from 'react';

const INITIAL_OVERLAYS = {
  scrubber: false,
  compactFocus: false,
  conversationCard: false,
  switcher: false,
  stats: false,
  export: false,
  fullScreen: false,
  summary: false,
  voiceSettings: false,
  chatSettings: false,
};

export default function useChatOverlays() {
  const [overlays, setOverlays] = useState(() => ({ ...INITIAL_OVERLAYS }));

  const openOverlay = useCallback((key, value = true) => {
    setOverlays(current => ({ ...current, [key]: value }));
  }, []);

  const closeOverlay = useCallback(key => {
    setOverlays(current => ({ ...current, [key]: false }));
  }, []);

  return { overlays, openOverlay, closeOverlay };
}

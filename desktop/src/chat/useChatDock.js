// 右栏停靠状态（桌面）：当前标签页 + 「窗口够不够宽」的判定。
//
// 为什么要判宽度：右栏要占 360px，窗口窄于阈值时硬塞会把消息流挤成一条缝；
// 这时宿主回落到原来的模态弹层——同一个入口，两种形态，功能一个不少。
import { useCallback, useEffect, useState } from 'react';

// 低于这个宽度就不停靠（消息列至少还要 ~800px 才读得舒服）。
export const DOCK_MIN_WIDTH = 1180;

export default function useChatDock() {
  const [tab, setTab] = useState('');
  const [canDock, setCanDock] = useState(() => (
    typeof window !== 'undefined' && typeof window.innerWidth === 'number'
      ? window.innerWidth >= DOCK_MIN_WIDTH
      : false
  ));

  useEffect(() => {
    const onResize = () => setCanDock(window.innerWidth >= DOCK_MIN_WIDTH);
    window.addEventListener('resize', onResize);
    onResize();
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // 窗口变窄到不能停靠时，收起右栏（否则会挤掉消息流）。
  useEffect(() => {
    if (!canDock) setTab('');
  }, [canDock]);

  const open = useCallback(next => setTab(String(next || '')), []);
  const close = useCallback(() => setTab(''), []);

  return { tab, canDock, open, close };
}

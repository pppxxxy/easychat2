// expo-clipboard 适配：读写都走主进程（Electron clipboard）。
//
// 读为什么不用 navigator.clipboard.readText()：Chromium 要求 clipboard-read 权限
// （main.js 的白名单刻意没放），还会受焦点/用户手势限制——共享层在桌面读剪贴板会随机失败。
// 主进程 clipboard.readText() 没有这些门禁，语义与 expo 的 getStringAsync 一致。
export function createClipboard(bridge) {
  return {
    setStringAsync: async text => {
      await bridge.clipboard.write(String(text ?? ''));
    },
    getStringAsync: async () => {
      // 老桥（没有 read）才回落 navigator，兼容已安装的旧 preload。
      if (typeof bridge?.clipboard?.read === 'function') {
        return String(await bridge.clipboard.read() ?? '');
      }
      if (typeof navigator !== 'undefined' && navigator.clipboard) return navigator.clipboard.readText();
      return '';
    },
  };
}

const bridge = typeof globalThis !== 'undefined' ? globalThis.easychat2 : null;
const instance = bridge ? createClipboard(bridge) : null;
const ensure = () => {
  if (!instance) throw new Error('desktop bridge unavailable');
  return instance;
};

export const setStringAsync = (...args) => ensure().setStringAsync(...args);
export const getStringAsync = (...args) => ensure().getStringAsync(...args);

export default instance || { setStringAsync, getStringAsync };

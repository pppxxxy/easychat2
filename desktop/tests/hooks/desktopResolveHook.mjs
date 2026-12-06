// 桌面测试的裸包解析兜底（module.register 钩子，由 registerDesktopResolve.mjs 注册）。
//
// 为什么需要它：CI 的桌面 job 只在 desktop/ 里 `npm ci`，**仓库根没有 node_modules**。
// 而 Node 解析裸包名只看「导入方文件所在目录往上找 node_modules」：
//
//   desktop/tests/**            → desktop/node_modules            ✅ CI 装得到
//   ../src/character/cardParser/png.js → repo/node_modules        ❌ CI 不存在
//
// 共享层（repo/src/**）里的 `import { readJsonFromPNG } from 'parsecard'` 就是后者：
// 本机因为仓库根有手机端的 node_modules 而全绿，CI 直接 ERR_MODULE_NOT_FOUND。
// 注意：**往 desktop/package.json 里声明 parsecard 并不能修好它**——声明只决定
// 装不装，解析链根本走不到 desktop/node_modules（2026-12 第二次 CI 红的原因）。
//
// 做法：裸包名优先按「导入方在 desktop/ 里」解析（desktop 自己的副本优先，
// 避免与仓库根形成两份实例），失败再回落到默认解析。
// 相对路径、node: 内置、data:/file: 一律不碰。
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP = path.resolve(HERE, '..', '..');

// 拿 desktop 里一个真实文件当「假想导入方」，让 Node 从 desktop/node_modules 往上找。
const DESKTOP_PARENT = pathToFileURL(path.join(DESKTOP, 'package.json')).href;
const DESKTOP_PREFIX = pathToFileURL(DESKTOP + path.sep).href;

function isBare(specifier) {
  const value = String(specifier || '');
  if (!value) return false;
  if (value.startsWith('.') || value.startsWith('/') || value.startsWith('#')) return false;
  if (value.startsWith('node:')) return false;
  return !/^[a-z][a-z0-9+.-]*:/i.test(value); // data: / file: / http(s): 等
}

function importerIsOutsideDesktop(parentURL) {
  return Boolean(parentURL) && !String(parentURL).startsWith(DESKTOP_PREFIX);
}

export async function resolve(specifier, context, nextResolve) {
  if (!isBare(specifier) || !importerIsOutsideDesktop(context?.parentURL)) {
    return nextResolve(specifier, context);
  }
  try {
    // 先按 desktop 解析：与 CI 实际装到的副本一致，也避免仓库根/桌面两份实例。
    return await nextResolve(specifier, { ...context, parentURL: DESKTOP_PARENT });
  } catch (desktopError) {
    try {
      return await nextResolve(specifier, context);
    } catch {
      // 报桌面那条错误更贴近 CI 的真实失败原因（仓库根那份只是本机的巧合）。
      throw desktopError;
    }
  }
}

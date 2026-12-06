// 注册共享层裸包解析兜底。必须由 `node --import ./tests/hooks/registerDesktopResolve.mjs`
// 预加载（npm test / npm run test:coverage 已带），否则共享层（repo/src/**）里的
// 裸包 import 在 CI 独立安装下会 ERR_MODULE_NOT_FOUND。详见 desktopResolveHook.mjs。
import { register } from 'node:module';

register('./desktopResolveHook.mjs', import.meta.url);

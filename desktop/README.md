# EasyChat2 Desktop (S1 skeleton)

Windows 桌面版（Electron 外壳 + React DOM 界面）。需求与设计见
[`.monkeycode/specs/2026-11-11-windows-desktop/`](../.monkeycode/specs/2026-11-11-windows-desktop/)。

## 当前阶段：S3（聊天主流程：文本收发 + 流式 + 落盘）

- `electron/`：主进程（窗口、键值仓、文件、密钥、流式 HTTP、媒体协议、对话框、
  内置角色素材复制）。
- `src/platform/`：渲染层适配层，是共享层 `src/` 的 import 落点（别名表见 `vite.config.mjs`）。
- `src/provider/DesktopApp.jsx`：逐字复用 AppContext / I18nContext / ThemeContext 的
  桌面界面骨架——角色列表（头像经 `easychat2-media://`）、会话列表、聊天（文本收发/
  流式/重新生成）、语言与主题切换、应用内 Alert。
- `src/provider/useDesktopChat.js`：复用 useSessionMessages + useChatSend 的发送/落盘编排
  （配置指纹、迟到回复丢弃、串行落盘、草稿恢复），桌面不支持的能力收敛为 no-op。
- `tests/`：适配层行为测试（纯 Node）；`npm run smoke` 在真实 Electron 里做全链路
  探测并截图（S1+S2 验收物）。
- S4 接入 Markdown/富 HTML/附件/贴纸与媒体渲染；S5 做导入导出与跨端媒体路径重写
  （手机↔桌面双向）；S6 打包与 Windows CI。

## 命令

```bash
npm install                    # 首次；本仓库惯用 --ignore-scripts（跳过 electron 二进制下载）
npm run dev                    # Vite dev server（需在另一终端起 Electron 并设置 VITE_DEV_SERVER_URL）
npx vite build                 # 渲染层构建
node --test tests/             # 适配层行为测试
npm run smoke                  # 真实 Electron 全链路冒烟（截图写到 <userData>/smoke.png）
npm run dist:lite              # 轻量 Windows 外壳（WebView2 + .NET 4.8，约 9MB 目录 / 5MB zip）
npm run smoke:lite             # 对轻量外壳跑同一套全量冒烟
npm run dist                   # Electron NSIS + zip（对照/回退用，需在 Windows 上执行）
```

## 轻量 Windows 外壳（默认 Windows 产物）

Electron 运行时本身约 250MB，代码再精简也无法「轻 10 倍」。`desktop/lite/` 用
WebView2 + .NET Framework 4.8 重写了外壳，复用同一份渲染层 `dist` 与同一套
`window.easychat2` 桥契约、同一套 `%APPDATA%\EasyChat2` 数据：

- 解包体积 **283 MB → 9.3 MB**，压缩包 **82 MB → 4.9 MB**（约 16–30× 更轻）；
- 完整冒烟（聊天/渲染/附件/贴纸/备份/设置/角色/记忆/扩展/群聊/Agent + 改卡）通过；
- 构建只需 Windows 自带的 .NET Framework 4.8 + C# 编译器，WebView2 SDK 已随仓库携带；
- 细节、架构映射与差异见 [docs/lite-shell.md](docs/lite-shell.md)。

## Agent 工作区（S40）

顶栏新增「智能体」页：文件读写/搜索、PowerShell（或 bash）、Python、联网搜索/抓取、
技能（SKILL.md）、MCP、子代理、todo/goal、审批与权限模式，均通过主进程 agent host
执行。Agent 还能直接读写 App 角色卡：`list_characters` / `read_character` /
`create_character` / `edit_character`（只增不减，改卡 = 复制后改副本，源卡不动）。
设计取舍与 DSH（DeepSeek Harness）选择性移植清单见
[docs/agent-harness.md](docs/agent-harness.md)；第三方许可见
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 与 Android 的关系

- 根 `package.json` 的 `main` 仍指向 Expo 入口；`desktop/` 是独立 package，
  Android 构建链（`app.json`、`plugins/**`、`eas.json`）完全不受影响。
- 共享层 `src/` 源码零改动；平台差异只出现在 `desktop/src/platform/**` 与
  `desktop/electron/**`。
- 数据格式与 Android 完全一致（同一套存储键、`schemaVersion: 1` 备份包），
  手机备份可在桌面恢复；媒体路径在跨端恢复时按已知目录名重写。

## 已知边界（S1）

- 容器内无图形会话：只能验证 `vite build` 与 Node 测试；Electron 窗口与安装包
  需在 Windows 机器上验证。
- `electron` 依赖用 `npm install --ignore-scripts` 安装时不会下载二进制，
  `npm run dev`/`dist` 前需要在目标机器重新安装或手动补 `electron` 二进制。

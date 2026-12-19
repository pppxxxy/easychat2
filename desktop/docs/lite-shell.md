# 轻量 Windows 外壳（WebView2 + .NET Framework 4.8）

> 同一份渲染层 `dist`，换掉 Electron 运行时：解包体积 **283 MB → 9.3 MB**（约 30×），
> 压缩包 **82 MB 安装器 → 4.9 MB zip**（约 16×）。功能由同一套真实冒烟探针验证
> （`SMOKE_RESULT {"ok":true}`），数据目录仍是 `%APPDATA%\EasyChat2`，与 Electron 版互通。

## 为什么要有它

Electron 33 的 Windows 运行时本身约 180 MB exe + 70 MB 支持文件（locales/ICU/ANGLE 等），
渲染层产物只有几 MB——**重量几乎全部来自外壳**，靠裁剪代码不可能「轻 10 倍」。
Windows 10/11 自带 WebView2 Runtime 与 .NET Framework 4.8，于是把外壳换成：

- `desktop/lite/src/*.cs`：WinForms + WebView2 主窗口，约 2500 行 C#；
- `desktop/lite/bridge.js`：注入渲染层的 `window.easychat2`，与 `electron/preload.cjs`
  保持同一套方法签名；
- 渲染层仍由 `vite build` 生成，构建产物与 Electron 版共享（不复制业务代码）。

## 架构映射

| Electron 主进程 | Lite 外壳 | 说明 |
|---|---|---|
| `electron/ipc/kv.js` | `KvService.cs` | 同一磁盘布局：`<userData>/kv/<sha256(key)>.json`，原子 temp+rename |
| `electron/ipc/fs.js` | `FsService.cs` | 异步 + 同步 FileHandle 面；路径边界 `PathResolver` |
| `electron/ipc/secret.js` | `SecretService.cs` | Windows DPAPI（`ProtectedData`），等价 safeStorage |
| `electron/ipc/http.js` | `HttpProxy.cs` | 主进程流式代理：status/chunk/done/error/abort，multipart 上传 |
| `electron/ipc/dialog.js` / `mediaPick.js` / `backupFiles.js` | `DialogService.cs` / `MediaService.cs` | 原生文件对话框 + 上次目录记忆 |
| `electron/ipc/docx.js` | `DocxService.cs` | zip 本地头扫描 + `DeflateStream` 解 `word/document.xml` |
| `electron/ipc/capture.js` / `overlay.js` | `CaptureService` / `OverlayForm.cs` | `CapturePreviewAsync` 截本窗；`Graphics.CopyFromScreen` 截整屏；置顶小窗 |
| `electron/ipc/notify.js` | `NotifyService.cs` | `NotifyIcon` 气泡通知 + 点击回传 `notify:click` |
| `electron/agent/*` | `AgentWorkspace.cs` / `AgentShell.cs` / `AgentMcp.cs` / `AgentMisc.cs` | 工作区文件、PowerShell/Python、后台 job、SKILL.md、MCP stdio、会话存储 |
| `electron/preload.cjs` | `lite/bridge.js` | 注入 `window.easychat2`；同步 fs 走 WebView2 host object，其余走 postMessage |
| `easychat2-media://` | 虚拟主机 `media.easychat2.app` | 映射 `documents/`；`mediaUrl.js` 识别注入的 `__EASYCHAT2_MEDIA_BASE__` |
| 菜单栏 / 窗口状态 | `MainForm.cs` | WinForms MenuStrip + 同一份 `window-state.json` |

渲染层其余部分（`src/` 共享层 + `desktop/src/**`）零改动；`desktop/src/platform/mediaUrl.js`
只加了一个可选分支：存在 `__EASYCHAT2_MEDIA_BASE__` 时输出虚拟主机 URL，Electron 下行为不变。

## 构建与运行

```bash
npm --prefix desktop run dist:lite    # vite build + C# 编译 + 组装 + zip
npm --prefix desktop run smoke:lite   # 对 lite 外壳跑与 Electron 相同的全量冒烟
```

产物：`desktop/release-lite/EasyChat2/EasyChat2.exe`（可直接运行）与
`desktop/release-lite/EasyChat2-0.1.0-x64-lite.zip`。

构建依赖（均随 Windows/VS 自带，不下载 NuGet）：

- .NET Framework 4.8（Win10 1903+ / Win11 内置）；
- C# 编译器：优先用 Visual Studio Build Tools 的 Roslyn `csc.exe`，没有则回落
  `C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe`（代码保持 C# 5 兼容）；
- WebView2 SDK：`desktop/lite/lib/` 已随仓库携带 `Microsoft.Web.WebView2.Core.dll`、
  `Microsoft.Web.WebView2.WinForms.dll`、`WebView2Loader.dll`（许可见
  `WebView2-LICENSE.txt` 与 `THIRD_PARTY_NOTICES.md`）。

## 与 Electron 版的差异（诚实边界）

- **悬浮窗拖动**：WebView2 不支持 Electron 的 `-webkit-app-region: drag`；lite 外壳在
  `bridge.js` 里为 `#overlay` 页面模拟了鼠标拖动（按下非按钮区域拖动窗口），初始位置在主屏右上角。
- **通知形式**：Electron 用系统 toast；lite 用托盘气泡（`NotifyIcon`）。
- **菜单栏/右键菜单**：lite 用 WinForms MenuStrip 与 WebView2 默认右键菜单；
  输入框剪切/复制/粘贴可用。
- **安全边界**：两者都不是 OS 级沙箱；权限模式、审批、路径约束都在渲染层/服务层同一口径。
- Electron 外壳继续保留：`npm run dist` / `npm run smoke` 仍可构建/验证，用于对照排查；
  CI 的 Windows 构建默认产出轻量 zip。

## 验证

- `npm --prefix desktop run smoke:lite` → `[smoke:lite] ok=true`；
  同一套 `smoke-probe*.js` 覆盖聊天/渲染/附件/贴纸/备份/设置/角色/记忆/扩展/分支/群聊/
  Agent（含真实工具调用 `edit_character` 复制角色卡）。
- 体积实测（本机 2026-12-19）：目录 9.34 MB、zip 4.93 MB；Electron 旧包为解包 283 MB /
  安装器 82 MB。
- 冒烟截图：`%APPDATA%\EasyChat2\smoke-profile\smoke.png`。

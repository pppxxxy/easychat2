# Desktop Agent Harness（DSH 选择性移植）

> 目标：Windows 桌面版配一个**完整可用的通用 agent**，不再把「工作区 / 命令 / MCP / 子代理」
> 当成手机专属能力。手机端受原生环境限制，不随本次改动变化。
>
> 上游参照：[DeepSeek Harness（deepseek-ai/deepseek-harness）](https://github.com/deepseek-ai/deepseek-harness)，
> MIT License。我们没有把整个 DSH 运行时塞进 EasyChat2，而是按依赖/收益逐项挑选后重实现。

## 1. 为什么不是「把 DSH 整个装进来」

DSH 是 Cordis 插件树上的完整产品（profile/bundle/plugin、Web Host、Electron Desktop、
JSONL v4 Session、PTY、LSP、Office、PTC、CUA……），npm 安装后 `node_modules` 约 **739 MB**，
`@deepseek-ai/dsh` 自身要求 **Node ^24.22.3**，Electron 侧还需要同版本运行时、profile
初始化、pnpm 与签名资源。EasyChat2 Desktop 当前的 Electron 33（Node 20）与打包白名单
（dist/electron/package.json）都装不下它；直接嵌入会把安装包、启动链路和 CI 全部拖垮。

因此采用**选择性移植**：保留 DSH 里真正决定 agent 质量的「骨架」和「工具语义」，
运行时、存储、权限与 UI 按 EasyChat2 的 Electron 架构重写。

## 2. 从 DSH 选进来的内容

| DSH 概念 / 包 | 桌面实现 | 说明 |
|---|---|---|
| `core/session` 事件日志、`deriveMessages()` | `src/agent/sessionModel.js` | JSON 事件日志（user/assistant/tool/todo/goal/compaction），模型历史从日志投影，不另存一份 |
| `core/agent-loop` 的 turn/step 生命周期 | `src/agent/harness.js`（`runAgentTurn`） | 流式请求 → assistant(tool_calls) → 工具批次 → tool/result → 下一 step；轮次上限、取消、错误落盘 |
| `core/tools` 的 guarded pipeline | `src/agent/toolRegistry.js` | `defineTool` + schema 校验 + 权限 guard + 一次性审批 + 超时 + 结果截断 + post-processor |
| `core/system-prompt` 的分段组装 | `src/agent/systemPrompt.js` | 基础指令 / 环境 / 权限 / AGENTS.md / 技能清单 / todo / goal / MCP / 工作守则 |
| `tools/pre-execute → guards → execute → post-execute` | `createToolExecutor` | 权限判定是**单调**的（不能靠后置 listener 放行）；审批缺失即拒绝（fail-closed） |
| permission preset + approval policy | `src/agent/constants.js`、`AgentApprovalCard.jsx` | `read-only / workspace-write / full-access` × `ask / auto`；允许一次 / 本会话允许 / 拒绝 |
| `tool-fs`（read/write/edit/apply_patch/glob/grep） | `electron/agent/workspaceFs.js` + `tools/fsTools.js` | 路径先过 workspace 边界；read 带行号，edit 强制唯一匹配，patch 支持 add/update/move/delete |
| `tool-bash` / `tool-pwsh` | `electron/agent/shellHost.js` + `tools/execTools.js` | Windows 用 PowerShell、其他平台用 bash；流式输出、超时、取消、后台 job（job_list/job_output/job_kill） |
| `tool-python`（EasyChat2 侧扩展） | `shellHost.execPython` + `run_python` | Python 解释器探测（python/py -3/python3），真实 stdout/stderr |
| `tool-web` | `tools/webTools.js` | 复用共享 `runWebSearch` / `runWebFetch`；内网/回环拒绝、未知域名逐个批准、页面内容标为不可信 |
| `tool-skill` 渐进披露 | `electron/agent/skills.js` + `skill` 工具 | 扫描 `.agents/skills`、`.claude/skills`、`.dsh/skills`、`.easychat/skills`、`skills`；先目录、按需读全文 |
| `tool-todo` | `todo_write` + 右栏计划面板 | 整个任务清单替换式写入，事件落盘，时间线与右栏都能看到进度 |
| `tool-goal` | `create_goal / get_goal / update_goal` | 轻量同会话目标（revision 校验），暂未实现自动 continuation 驱动 |
| `tool-subagent` / `subagent_fork` | `metaTools` + `harness.runAgentTurn` 递归 | 子代理独立上下文；fork 继承当前对话；最多两层，子代理不能再开子代理 |
| `interaction/tool-ask-user` | `ask_user_question` + `AgentQuestionCard` | 选项 / 多选 / 自定义回答 / 跳过；答案落盘 |
| `mcp/mcp-client` | `electron/agent/mcpClient.js` + 设置面板 | stdio JSON-RPC：initialize → tools/list → tools/call；每个 server 独立失败；工具名 `mcp__server__tool` |
| `spill` / 结果裁剪与 compaction | `toolRegistry.truncateToolText` + `pruneOldToolResults` + `compactAgentSession` | 旧工具结果先截断、超阈值再模型摘要压缩；压缩事件带 `upToSeq`，投影自动跳过旧事件 |
| 工具展示 vocabulary（generic/terminal/diff/read/search/web） | `AgentToolCard.jsx` | 终端输出、行级 diff、带行号阅读、搜索分组、网页来源；统一卡片，不把原始 JSON 直接糊给用户 |
| 角色卡工具（与手机端同一契约） | `src/agent/tools/characterTools.js` | `list_characters / read_character / create_character / edit_character` 直接读写 App 角色库：**只增不减**（无删卡工具）、**改卡 = 复制后改副本**（源卡逐字节不动）、整库读改写带 revision 校验与「不得丢卡」最后闸门；写入成功后经 `characterLibrarySync` 通知界面重读角色库 |

## 3. 明确没有移植的部分

这些不是「遗漏」，而是当前桌面壳没有对应运行时或收益不足：

- Cordis 插件树 / profile / bundle / 热插拔：桌面用固定工具注册表；MCP 作为外部扩展面。
- PTY / LSP / Office / LibreOffice / PTC `run_code` / Agent Teams / 内置定时任务引擎。
- 浏览器自动化（Playwright/Stagehand）与系统级 computer-use（CUA）原生驱动。
- DSH 的 v4 JSONL Session 格式与 telemetry/account/update 体系。
- 本地模型推理（llama.cpp 原生绑定）。

如果以后要补，优先按「Seam」方式新增：工具定义 → 主进程 provider → UI 卡片，不重写 loop。

## 4. 运行位置与安全边界

- **主进程**（`electron/agent/*` + `electron/ipc/agent.js`）：文件、shell、Python、MCP、Session
  文件读写。渲染进程通过 preload 的 `window.easychat2.agent` 白名单调用，不碰 Node。
- **渲染层**（`src/agent/*`）：agent loop、模型请求（复用共享 `streamChatCompletion` 与当前
  API 配置）、工具管线、审批/提问/会话 UI。流式 shell 输出经 `agent:event` 回到卡片。
- **路径**：所有文件工具先 `resolve` 成绝对路径并校验位于 workspace 内；
  `full-access` 才允许越界。越界错误是 `PATH_OUTSIDE_WORKSPACE`，不会静默改写。
- **角色卡**：读写的是 App 角色库（AsyncStorage / kv），不是工作区文件。写操作同样走
  权限模式与审批（`read-only` 拒绝、`ask` 逐次确认），且永不提供删卡工具。
- **审批**：`workspace-write` 下写文件 / shell / Python / 非只读 MCP 默认要审批；
  `read-only` 直接拒绝这些工具；没有审批回调时按拒绝处理（fail-closed）。
- **网络**：`web_fetch` 拒绝 loopback/私网与重定向到私网；未知域名必须经用户批准一次；
  `web_search` 复用共享搜索插件配置（可在扩展 → 插件里关闭或换源）。
- **诚实说明**：当前 shell/Python 没有 OS 级沙箱，隔离来自「权限模式 + 逐次审批 + 工作区
  路径约束」；这是桌面本地 agent 的已知边界，不能当成容器沙箱。

## 5. 文件地图

```
desktop/electron/agent/       主进程能力（workspaceFs / shellHost / skills / mcpClient / sessionStore）
desktop/electron/ipc/agent.js agent IPC 注册与事件流
desktop/electron/preload.cjs  window.easychat2.agent
desktop/src/agent/            harness / 工具 / 会话模型 / 系统提示 / React 页面
desktop/src/agent/tools/      fs / character / exec / web / meta / mcp 工具定义
desktop/lite/src/             轻量 WebView2 外壳的同套主进程能力（C# 重写，见 docs/lite-shell.md）
desktop/tests/agent/          Node 测试（路径边界、patch、shell、MCP 命名、工具管线、loop、子代理、压缩、角色卡工具）
desktop/electron/smoke-probe-agent.js 真实冒烟：Agent 页 + IPC + 模型回合 + edit_character 复制角色卡
```

## 6. 与 EasyChat2 现有能力的关系

- 角色聊天仍走原来的 ChatPane/useChatSend；Agent 是独立顶栏页，不复用角色扮演提示词，
  也不动角色/会话数据格式。
- 模型请求复用当前激活的 API 配置（`getActiveApiConfig`），所以用户已有的 key/模型/协议
  不需要在 Agent 里再配一遍；Agent 只额外保存 workspace、权限、审批、MCP servers。
- Agent 会话独立保存在 `documents/agent/sessions/*.json`，与手机角色会话互不影响；
  备份/恢复暂不包含 Agent 会话（后续可加）。
- Mobile 的 `src/workspace` 保持原样；桌面不依赖 Expo 原生模块。

## 7. 验证

- `desktop/tests/agent`：全部通过（含 `characterTools.test.mjs` 4 个用例）。
- `npm run smoke`（真实 Electron）与 `npm run smoke:lite`（WebView2 轻量外壳）：
  `SMOKE_RESULT {"ok":true}`；`agent.cardToolOk` / `agent.cardCopied` 验证 mock 模型调用
  `edit_character` 后真的产出 `default-copy-1` 且源卡未改。
- `npm run lint` / `npx vite build` / `node scripts/guard-structure.mjs` 全部通过。

## 8. 后续可以继续加的（按收益排序）

1. Agent 会话的备份/恢复与跨设备导入（与角色备份同一套导出包，加一个 `agentSessions` 分区）。
2. GitHub 专用只读工具（PR/issue/文件），比让模型自己拼 `gh` 命令更稳。
3. 浏览器自动化 / computer-use（若桌面壳愿意引入 Playwright 或 CUA 原生模块）。
4. PTC `run_code`（把工具组合成一次程序调用，减少往返）。
5. Agent Teams / 定时任务引擎（需要 Host 常驻与更完整的 Session 调度）。
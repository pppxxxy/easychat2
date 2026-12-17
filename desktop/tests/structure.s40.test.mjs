// 桌面外壳结构守卫（S40）：DSH 风格桌面 Agent（选择性移植 DeepSeek Harness）。
//
// 不把 739MB / Node 24 的完整 DSH 运行时塞进 Electron 33；保留 DSH 里决定 agent 质量的
// 骨架与工具语义：事件日志、turn/step loop、带权限/审批/超时的工具管线、文件/搜索/
// shell/Python/web/技能/MCP/子代理/计划/压缩、卡片式展示，其余按桌面架构重写。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP = path.resolve(HERE, '..');
const ROOT = path.resolve(DESKTOP, '..');
const read = (...parts) => readFileSync(path.join(DESKTOP, ...parts), 'utf8');
const readRoot = (...parts) => readFileSync(path.join(ROOT, ...parts), 'utf8');

test('Agent 入口：顶栏独立页 + 能力位与不可用清单同步', () => {
  const tabs = read('src', 'provider', 'HeaderTabs.jsx');
  assert.ok(tabs.includes("id: 'agent'") && tabs.includes('desktop.agent.tab'), '顶栏应有 Agent 页');
  const app = read('src', 'provider', 'DesktopApp.jsx');
  assert.ok(app.includes("view === 'agent'") && app.includes('<AgentScreen'), '宿主应渲染 AgentScreen');
  assert.ok(app.includes('HeaderTabs'), '标签栏应抽到 HeaderTabs');

  const caps = read('src', 'platform', 'capabilities.js');
  for (const flag of ['workspaceTools: true', 'shellCommands: true', 'pythonExecution: true', 'mcp: true']) {
    assert.ok(caps.includes(flag), `能力位应为 true：${flag}`);
  }
  const reasons = read('src', 'extension', 'unsupportedReasons.js');
  assert.ok(!reasons.includes('workspaceTools:'), 'workspaceTools 不应再列为不可用');
});

test('主进程 agent host：IPC 通道与 preload 白名单齐全', () => {
  const ipc = read('electron', 'ipc', 'agent.js');
  for (const channel of [
    'agent:env', 'agent:pickWorkspace', 'agent:defaultWorkspace',
    'agent:read', 'agent:write', 'agent:edit', 'agent:applyPatch', 'agent:glob', 'agent:grep',
    'agent:listDir', 'agent:instructions', 'agent:skills', 'agent:skillRead',
    'agent:shellExec', 'agent:pythonExec', 'agent:cancel', 'agent:jobList', 'agent:jobOutput', 'agent:jobKill',
    'agent:sessionList', 'agent:sessionRead', 'agent:sessionWrite', 'agent:sessionDelete',
    'agent:mcpConnect', 'agent:mcpCall', 'agent:mcpDisconnect',
  ]) {
    assert.ok(ipc.includes(`'${channel}'`), `缺 IPC：${channel}`);
  }
  const preload = read('electron', 'preload.cjs');
  assert.ok(preload.includes('agentSubscribers') && preload.includes("ipcRenderer.on('agent:event'"), 'preload 应转发 agent 事件');
  for (const method of ['shellExec', 'sessionWrite', 'mcpConnect', 'pickWorkspace', 'skillRead']) {
    assert.ok(preload.includes(`${method}:`), `preload.agent 缺方法：${method}`);
  }
  const main = read('electron', 'main.js');
  assert.ok(main.includes('registerAgentIpc'), 'main 应注册 agent IPC');
  assert.ok(main.includes('agentHost.shellHost.dispose'), '退出应释放 agent 子进程');
  assert.ok(main.includes('SMOKE_PROBE_AGENT'), '冒烟应注入 Agent 探针');
});

test('工作区路径边界与 shell 执行（主进程）：越界拒绝，命令流式返回', () => {
  const fsHost = read('electron', 'agent', 'workspaceFs.js');
  assert.ok(fsHost.includes('isInside') && fsHost.includes('PATH_OUTSIDE_WORKSPACE'), '越界路径必须拒绝');
  assert.ok(fsHost.includes('applyPatch') && fsHost.includes('globFiles') && fsHost.includes('grepFiles'), '应有文件/搜索工具实现');
  const shell = read('electron', 'agent', 'shellHost.js');
  assert.ok(shell.includes('powershell.exe') && shell.includes('/bin/bash'), '应按平台选择 shell');
  assert.ok(shell.includes('execPython') && shell.includes('PYTHON_UNAVAILABLE'), '应支持 Python 并如实报不可用');
  assert.ok(shell.includes('jobKill') && shell.includes('killTree'), '应有后台任务停止');
  const mcp = read('electron', 'agent', 'mcpClient.js');
  assert.ok(mcp.includes('initialize') && mcp.includes('tools/list') && mcp.includes('tools/call'), '应实现 MCP stdio 握手与调用');
});

test('渲染层 harness：事件会话 + 工具管线 + 循环 + 保护', () => {
  const harness = read('src', 'agent', 'harness.js');
  assert.ok(harness.includes('runAgentTurn') && harness.includes('compactAgentSession'), '应有 turn loop 与压缩');
  assert.ok(harness.includes('createToolExecutor') && harness.includes('createToolRegistry'), '应走工具管线');
  assert.ok(harness.includes('subagent') && harness.includes('MAX_SUBAGENT_DEPTH'), '应有子代理与嵌套上限');
  assert.ok(harness.includes('pruneOldToolResults') && harness.includes('COMPACT_CHAR_THRESHOLD'), '应有结果裁剪与自动压缩');
  const registry = read('src', 'agent', 'toolRegistry.js');
  assert.ok(registry.includes('read-only') && registry.includes('no approval handler'), '无审批处理器必须拒绝');
  assert.ok(registry.includes('timed out after') && registry.includes('truncateToolText'), '应有超时与截断');
  const model = read('src', 'agent', 'sessionModel.js');
  assert.ok(model.includes('tool_calls') && model.includes('tool_call_id'), '日志应投影成 OpenAI tool_calls 消息');
  assert.ok(model.includes('compaction/summary'), '应有压缩事件');
  for (const file of ['fsTools', 'execTools', 'webTools', 'metaTools', 'mcpTools']) {
    const source = read('src', 'agent', 'tools', `${file}.js`);
    assert.ok(source.includes('defineTool'), `${file} 应使用统一工具定义`);
  }
  const meta = read('src', 'agent', 'tools', 'metaTools.js');
  for (const name of ['todo_write', 'ask_user_question', 'skill', 'subagent', 'subagent_fork', 'create_goal']) {
    assert.ok(meta.includes(`name: '${name}'`), `缺工具：${name}`);
  }
  const web = read('src', 'agent', 'tools', 'webTools.js');
  assert.ok(web.includes('runWebFetch') && web.includes('runWebSearch'), 'web 工具应复用共享插件实现');
  const systemPrompt = read('src', 'agent', 'systemPrompt.js');
  assert.ok(systemPrompt.includes('You are EasyChat2 Agent') && systemPrompt.includes('Workspace instructions'), '应有系统提示组装');
});

test('Agent UI：审批/提问/计划/文件/Diff 卡片与 i18n 齐全', () => {
  const screen = read('src', 'agent', 'AgentScreen.jsx');
  assert.ok(screen.includes('useDesktopAgent') && screen.includes('AgentTimeline') && screen.includes('AgentRightPanel'));
  assert.ok(screen.includes('AgentApprovalCard') && screen.includes('AgentQuestionCard'));
  const toolCard = read('src', 'agent', 'AgentToolCard.jsx');
  for (const card of ['terminal', 'diff', 'read', 'search', 'web', 'todo', 'question', 'subagent']) {
    assert.ok(toolCard.includes(`'${card}'`), `工具卡片缺 ${card} 渲染`);
  }
  const zh = readRoot('src', 'i18n', 'locales', 'zh-CN', 'desktop.js');
  const en = readRoot('src', 'i18n', 'locales', 'en', 'desktop.js');
  for (const key of ['desktop.agent.tab', 'desktop.agent.approval.title', 'desktop.agent.question.title', 'desktop.agent.composer.send']) {
    assert.ok(zh.includes(`'${key}'`) && en.includes(`'${key}'`), `缺 i18n 词条：${key}`);
  }
  const doc = read('docs', 'agent-harness.md');
  assert.ok(doc.includes('DeepSeek Harness') && doc.includes('选择性移植'), '应有 DSH 选择性移植设计说明');
  const notices = read('THIRD_PARTY_NOTICES.md');
  assert.ok(notices.includes('DeepSeek Harness') && notices.includes('MIT License'), '应保留 MIT 许可声明');
});

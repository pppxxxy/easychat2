import test from 'node:test';
import assert from 'node:assert/strict';

import { buildSystemPrompt } from '../../src/agent/systemPrompt.js';
import { buildTimeline, summarizeToolCall, diffLineStats, countCompletedTodos } from '../../src/agent/agentView.js';

test('systemPrompt: assembles environment, permission, instructions, skills, todos, goal and MCP sections', () => {
  const prompt = buildSystemPrompt({
    env: { platform: 'win32', arch: 'x64', shellLabel: 'PowerShell' },
    workspaceRoot: 'C:\\work',
    instructions: 'Always run tests.',
    skills: [{ name: 'review', description: 'Review code' }],
    todos: [{ content: 'read files', status: 'in_progress' }],
    goal: { objective: 'Ship feature', status: 'active' },
    permission: 'workspace-write',
    approval: 'ask',
    mcpTools: [{ name: 'mcp__gh__list' }],
    model: 'deepseek-chat',
  });
  assert.match(prompt, /EasyChat2 Agent/);
  assert.match(prompt, /win32/);
  assert.match(prompt, /C:\\work/);
  assert.match(prompt, /Always run tests\./);
  assert.match(prompt, /- review: Review code/);
  assert.match(prompt, /\[~\] read files/);
  assert.match(prompt, /Ship feature/);
  assert.match(prompt, /mcp__gh__list/);
  assert.match(prompt, /Workspace-write mode/);
});

test('agentView: timeline merges tool calls/results and keeps pending state', () => {
  const events = [
    { seq: 1, type: 'user/message', text: 'hi', ts: 1 },
    { seq: 2, type: 'assistant/message', text: '', reasoning: 'thinking', toolCalls: [{ id: 'c1', name: 'read' }], ts: 2 },
    { seq: 3, type: 'tool/call', callId: 'c1', name: 'read', arguments: { file_path: 'a.txt' }, ts: 3 },
    { seq: 4, type: 'tool/result', callId: 'c1', name: 'read', content: '1| hi', isError: false, meta: { card: 'read', path: 'a.txt' }, ts: 4 },
    { seq: 5, type: 'tool/call', callId: 'c2', name: 'write', arguments: { file_path: 'b.txt' }, ts: 5 },
    { seq: 6, type: 'compaction/summary', summary: 'earlier', ts: 6 },
    { seq: 7, type: 'turn/end', status: 'error', error: 'boom', ts: 7 },
  ];
  const items = buildTimeline(events, { liveText: 'streaming' });
  assert.equal(items[0].kind, 'user');
  assert.equal(items[1].kind, 'assistant');
  assert.equal(items[1].reasoning, 'thinking');
  const tool = items.find(item => item.kind === 'tool' && item.callId === 'c1');
  assert.equal(tool.status, 'done');
  assert.equal(tool.meta.card, 'read');
  const pending = items.find(item => item.kind === 'tool' && item.callId === 'c2');
  assert.equal(pending.status, 'pending');
  assert.equal(items.some(item => item.kind === 'compaction'), true);
  assert.equal(items.some(item => item.kind === 'notice' && item.error === 'boom'), true);
  assert.equal(items[items.length - 1].live, true);
});

test('agentView: summarizeToolCall, diffLineStats and todo counting', () => {
  assert.equal(summarizeToolCall({ name: 'read', args: { file_path: 'a.txt' }, meta: null }), 'Read a.txt');
  assert.equal(summarizeToolCall({ name: 'pwsh', args: { description: 'List files', command: 'ls' }, meta: null }), 'List files');
  assert.equal(summarizeToolCall({ name: 'glob', args: { pattern: '**/*.js' }, meta: null }), 'Find files: **/*.js');
  const stats = diffLineStats({ oldText: 'a\nb\nc', newText: 'a\nB\nc\nd' });
  assert.deepEqual(stats, { added: 2, removed: 1 });
  assert.deepEqual(countCompletedTodos([
    { status: 'completed' },
    { status: 'pending' },
    { status: 'in_progress' },
  ]), { done: 1, total: 3 });
});

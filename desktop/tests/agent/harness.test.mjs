import test from 'node:test';
import assert from 'node:assert/strict';

import { compactAgentSession, runAgentTurn } from '../../src/agent/harness.js';
import { createAgentSession, projectModelMessages } from '../../src/agent/sessionModel.js';

function makeBridge(overrides = {}) {
  const calls = [];
  const bridge = {
    calls,
    agent: {
      read: async payload => {
        calls.push(['read', payload]);
        return {
          path: payload.path,
          lines: [{ number: 1, text: 'hello from file' }],
          totalLines: 1,
          startLine: 1,
          endLine: 1,
          truncated: false,
        };
      },
      write: async payload => {
        calls.push(['write', payload]);
        return { path: payload.path, created: true, bytes: payload.content.length, before: null, after: payload.content };
      },
      edit: async payload => {
        calls.push(['edit', payload]);
        return { path: payload.path, replaced: 1, before: 'a', after: payload.new_string };
      },
      applyPatch: async payload => {
        calls.push(['applyPatch', payload]);
        return { changes: [], summary: '' };
      },
      glob: async payload => {
        calls.push(['glob', payload]);
        return { pattern: payload.pattern, paths: ['a.js'], total: 1, truncated: false };
      },
      grep: async payload => {
        calls.push(['grep', payload]);
        return { pattern: payload.pattern, matches: [], total: 0, truncated: false, text: '' };
      },
      shellExec: async payload => {
        calls.push(['shellExec', payload]);
        return { stdout: 'command output', stderr: '', exitCode: 0, signal: null, timedOut: false, aborted: false, truncated: false };
      },
      pythonExec: async payload => {
        calls.push(['pythonExec', payload]);
        return { stdout: 'py output', stderr: '', exitCode: 0, timedOut: false, truncated: false, interpreter: 'python' };
      },
      cancel: async () => ({ canceled: true }),
      jobList: async () => [],
      jobOutput: async () => ({ jobId: 'j1', status: 'exited', output: '', exitCode: 0, finished: true }),
      jobKill: async () => ({ ok: true, jobId: 'j1', status: 'killed' }),
      skillRead: async payload => ({ name: payload.name, path: 'skills/x/SKILL.md', content: '# Skill body' }),
      mcpCall: async payload => ({ text: `mcp ${payload.name}`, isError: false }),
    },
    ...overrides,
  };
  return bridge;
}

test('harness: runs a tool call round then completes with the final assistant answer', async () => {
  const bridge = makeBridge();
  const requests = [];
  const streamChat = async (messages, options) => {
    requests.push({ messages, options });
    if (requests.length === 1) {
      return {
        text: '',
        reasoning: 'need to read',
        toolCalls: [{ id: 'c1', name: 'read', arguments: JSON.stringify({ file_path: 'a.txt' }) }],
        model: 'mock-model',
        usage: { promptTokens: 12, completionTokens: 3 },
      };
    }
    return { text: 'Final answer', reasoning: '', toolCalls: [], model: 'mock-model' };
  };
  const session = createAgentSession({ id: 's1', workspaceRoot: '/ws' });
  const result = await runAgentTurn({
    session,
    userText: 'Read a.txt',
    runtime: {
      bridge,
      settings: { workspaceRoot: '/ws', permission: 'workspace-write', approval: 'auto', maxRounds: 4 },
      env: { platform: 'win32', shellLabel: 'PowerShell' },
      modelName: 'mock-model',
    },
    streamChat,
  });
  assert.equal(result.status, 'completed');
  assert.equal(result.session.title, 'Read a.txt');
  const types = result.session.events.map(event => event.type);
  assert.ok(types.includes('user/message'));
  assert.ok(types.includes('turn/start'));
  assert.ok(types.includes('step/start'));
  assert.ok(types.includes('assistant/message'));
  assert.ok(types.includes('tool/call'));
  assert.ok(types.includes('tool/result'));
  assert.ok(types.includes('turn/end'));
  const toolResult = result.session.events.find(event => event.type === 'tool/result');
  assert.equal(toolResult.isError, false);
  assert.match(toolResult.content, /1\| hello from file/);
  assert.equal(toolResult.meta.card, 'read');
  const lastAssistant = result.session.events.filter(event => event.type === 'assistant/message').pop();
  assert.equal(lastAssistant.text, 'Final answer');
  assert.equal(requests.length, 2);
  assert.ok(requests[0].options.tools.some(tool => tool.function.name === 'read'));
  const messages = requests[1].messages;
  assert.equal(messages[0].role, 'system');
  assert.ok(messages.some(message => message.role === 'tool' && message.tool_call_id === 'c1'));
  assert.equal(projectModelMessages(result.session.events).length, 4);
});

test('harness: read-only mode hides mutating tools and denies a direct write call', async () => {
  const bridge = makeBridge();
  let round = 0;
  const streamChat = async (messages, options) => {
    round += 1;
    if (round === 1) {
      assert.ok(!options.tools.some(tool => tool.function.name === 'write'));
      return { text: '', toolCalls: [{ id: 'w1', name: 'write', arguments: { file_path: 'x.txt', content: 'x' } }] };
    }
    return { text: 'Understood', toolCalls: [] };
  };
  const session = createAgentSession({ id: 's2', workspaceRoot: '/ws' });
  const result = await runAgentTurn({
    session,
    userText: 'write x',
    runtime: {
      bridge,
      settings: { workspaceRoot: '/ws', permission: 'read-only', approval: 'ask', maxRounds: 4 },
      env: { platform: 'win32' },
    },
    streamChat,
  });
  assert.equal(result.status, 'completed');
  const toolResult = result.session.events.find(event => event.type === 'tool/result');
  assert.equal(toolResult.isError, true);
  assert.match(toolResult.content, /read-only/);
  assert.equal(bridge.calls.filter(call => call[0] === 'write').length, 0);
});

test('harness: shell tool requires approval and shows a terminal preview', async () => {
  const bridge = makeBridge();
  const approvals = [];
  let round = 0;
  const streamChat = async () => {
    round += 1;
    if (round === 1) {
      return {
        text: '',
        toolCalls: [{ id: 'sh1', name: 'pwsh', arguments: { description: 'Print greeting', command: 'Write-Output hi' } }],
      };
    }
    return { text: 'Ran it', toolCalls: [] };
  };
  const session = createAgentSession({ id: 's3', workspaceRoot: '/ws' });
  const result = await runAgentTurn({
    session,
    userText: 'run command',
    runtime: {
      bridge,
      settings: { workspaceRoot: '/ws', permission: 'workspace-write', approval: 'ask', maxRounds: 4 },
      env: { platform: 'win32', shellLabel: 'PowerShell' },
      requestApproval: async request => {
        approvals.push(request);
        return 'allow-once';
      },
    },
    streamChat,
  });
  assert.equal(result.status, 'completed');
  assert.equal(approvals.length, 1);
  assert.equal(approvals[0].toolName, 'pwsh');
  assert.equal(approvals[0].preview.card, 'terminal');
  assert.equal(approvals[0].preview.command, 'Write-Output hi');
  const toolResult = result.session.events.find(event => event.type === 'tool/result');
  assert.equal(toolResult.isError, false);
  assert.match(toolResult.content, /command output/);
  assert.equal(toolResult.meta.card, 'terminal');
});

test('harness: denied approval skips execution and todo_write / ask_user_question work', async () => {
  const bridge = makeBridge();
  let round = 0;
  const asked = [];
  const streamChat = async () => {
    round += 1;
    if (round === 1) {
      return {
        text: '',
        toolCalls: [
          { id: 't1', name: 'todo_write', arguments: { todos: [{ content: 'step one', status: 'in_progress' }] } },
          { id: 'q1', name: 'ask_user_question', arguments: { questions: [{ id: 'color', question: 'Pick a color?', options: [{ label: 'Red' }] }] } },
          { id: 'w1', name: 'write', arguments: { file_path: 'x.txt', content: 'x' } },
        ],
      };
    }
    return { text: 'done', toolCalls: [] };
  };
  const session = createAgentSession({ id: 's4', workspaceRoot: '/ws' });
  const result = await runAgentTurn({
    session,
    userText: 'multi tool',
    runtime: {
      bridge,
      settings: { workspaceRoot: '/ws', permission: 'workspace-write', approval: 'ask', maxRounds: 4 },
      env: { platform: 'win32' },
      requestApproval: async () => 'deny',
      askUser: async questions => {
        asked.push(questions);
        return [{ selected: ['Red'], custom: '' }];
      },
    },
    streamChat,
  });
  assert.equal(result.status, 'completed');
  assert.equal(asked.length, 1);
  assert.ok(result.session.events.some(event => event.type === 'todo/write'));
  const results = result.session.events.filter(event => event.type === 'tool/result');
  const writeResult = results.find(event => event.name === 'write');
  assert.equal(writeResult.isError, true);
  assert.equal(bridge.calls.filter(call => call[0] === 'write').length, 0);
  const questionResult = results.find(event => event.name === 'ask_user_question');
  assert.equal(questionResult.isError, false);
  assert.match(questionResult.content, /Red/);
});

test('harness: subagent runs a child loop and returns its final answer', async () => {
  const bridge = makeBridge();
  let parentRounds = 0;
  const streamChat = async messages => {
    const lastUser = [...messages].reverse().find(message => message.role === 'user');
    if (lastUser && String(lastUser.content || '').includes('You are a subagent')) {
      return { text: 'child answer', toolCalls: [] };
    }
    parentRounds += 1;
    if (parentRounds === 1) {
      return {
        text: '',
        toolCalls: [{
          id: 'sa1',
          name: 'subagent',
          arguments: { description: 'Research thing', prompt: 'Find the thing' },
        }],
      };
    }
    return { text: 'parent done', toolCalls: [] };
  };
  const session = createAgentSession({ id: 's5', workspaceRoot: '/ws' });
  const result = await runAgentTurn({
    session,
    userText: 'delegate',
    runtime: {
      bridge,
      settings: { workspaceRoot: '/ws', permission: 'workspace-write', approval: 'auto', maxRounds: 4 },
      env: { platform: 'win32' },
    },
    streamChat,
  });
  assert.equal(result.status, 'completed');
  const toolResult = result.session.events.find(event => event.type === 'tool/result');
  assert.equal(toolResult.name, 'subagent');
  assert.equal(toolResult.isError, false);
  assert.match(toolResult.content, /child answer/);
  assert.equal(toolResult.meta.card, 'subagent');
  assert.equal(toolResult.meta.status, 'completed');
});

test('harness: manual compaction appends a summary and shrinks projected history', async () => {  const session = {
    ...createAgentSession({ id: 's6' }),
    events: [
      { seq: 1, type: 'user/message', text: 'first question', ts: 1 },
      { seq: 2, type: 'assistant/message', text: 'first answer', toolCalls: [], ts: 2 },
      { seq: 3, type: 'user/message', text: 'second question', ts: 3 },
    ],
  };
  const streamChat = async () => ({ text: 'short summary', toolCalls: [] });
  const result = await compactAgentSession({ session, streamChat });
  assert.equal(result.summary, 'short summary');
  const compaction = result.session.events.find(event => event.type === 'compaction/summary');
  assert.equal(compaction.upToSeq, 3);
  assert.deepEqual(projectModelMessages(result.session.events), []);
});

test('harness: aborted turn keeps tool_calls paired with synthetic error results', async () => {
  const bridge = makeBridge();
  const controller = new AbortController();
  let round = 0;
  const streamChat = async () => {
    round += 1;
    if (round === 1) {
      return {
        text: '',
        toolCalls: [
          { id: 'c-first', name: 'write', arguments: { file_path: 'a.txt', content: 'a' } },
          { id: 'c-second', name: 'write', arguments: { file_path: 'b.txt', content: 'b' } },
        ],
      };
    }
    return { text: 'unreachable', toolCalls: [] };
  };
  const session = createAgentSession({ id: 's7', workspaceRoot: '/ws' });
  const result = await runAgentTurn({
    session,
    userText: 'cancel this',
    runtime: {
      bridge,
      settings: { workspaceRoot: '/ws', permission: 'workspace-write', approval: 'ask', maxRounds: 4 },
      env: { platform: 'win32' },
      requestApproval: async () => {
        controller.abort();
        return 'allow-once';
      },
    },
    signal: controller.signal,
    streamChat,
  });
  assert.equal(result.status, 'aborted');
  const toolResults = result.session.events.filter(event => event.type === 'tool/result');
  assert.ok(toolResults.some(event => event.callId === 'c-first' && event.isError === true));
  assert.ok(toolResults.some(event => event.callId === 'c-second' && event.isError === true));
  const projected = projectModelMessages(result.session.events);
  const assistant = projected.find(message => message.role === 'assistant');
  assert.equal(assistant.tool_calls.length, 2);
  for (const id of ['c-first', 'c-second']) {
    assert.ok(projected.some(message => message.role === 'tool' && message.tool_call_id === id), `missing result for ${id}`);
  }
});

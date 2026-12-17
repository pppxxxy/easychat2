import test from 'node:test';
import assert from 'node:assert/strict';

import {
  appendEvent,
  buildRequestMessages,
  createAgentSession,
  estimateChars,
  extractGoal,
  extractTodos,
  extractUsage,
  latestCompaction,
  pruneOldToolResults,
  projectModelMessages,
} from '../../src/agent/sessionModel.js';

test('sessionModel: events build titles and project OpenAI-style tool messages', () => {
  let session = createAgentSession({ id: 's1', workspaceRoot: '/ws', now: 1000 });
  session = appendEvent(session, 'user/message', { text: 'Hello agent\nsecond line' }, 1001).session;
  assert.equal(session.title, 'Hello agent');
  session = appendEvent(session, 'assistant/message', {
    text: '',
    toolCalls: [{ id: 'c1', name: 'read', arguments: '{"file_path":"a.txt"}' }],
    model: 'mock',
    usage: { promptTokens: 10, completionTokens: 4 },
  }, 1002).session;
  session = appendEvent(session, 'tool/result', { callId: 'c1', name: 'read', content: '1| hi', isError: false }, 1003).session;
  session = appendEvent(session, 'assistant/message', { text: 'Done', toolCalls: [], model: 'mock' }, 1004).session;

  const messages = projectModelMessages(session.events);
  assert.equal(messages.length, 4);
  assert.equal(messages[0].role, 'user');
  assert.equal(messages[1].role, 'assistant');
  assert.equal(messages[1].content, null);
  assert.equal(messages[1].tool_calls[0].function.name, 'read');
  assert.equal(messages[2].role, 'tool');
  assert.equal(messages[2].tool_call_id, 'c1');
  assert.equal(messages[3].content, 'Done');

  const request = buildRequestMessages({ systemPrompt: 'SYS', events: session.events });
  assert.equal(request[0].role, 'system');
  assert.equal(request[0].content, 'SYS');
  assert.equal(request.length, 5);
  const usage = extractUsage(session.events);
  assert.deepEqual(usage, { promptTokens: 10, completionTokens: 4, cachedTokens: 0, lastModel: 'mock' });
});

test('sessionModel: compaction summary cuts off earlier events in projection', () => {
  let session = createAgentSession({ id: 's2' });
  session = appendEvent(session, 'user/message', { text: 'old request' }, 1).session;
  session = appendEvent(session, 'assistant/message', { text: 'old answer', toolCalls: [] }, 2).session;
  session = appendEvent(session, 'compaction/summary', { summary: 'summary text', upToSeq: 2 }, 3).session;
  session = appendEvent(session, 'user/message', { text: 'new request' }, 4).session;
  const compaction = latestCompaction(session.events);
  assert.equal(compaction.summary, 'summary text');
  const messages = buildRequestMessages({ systemPrompt: 'SYS', events: session.events });
  assert.equal(messages.length, 3);
  assert.match(messages[1].content, /summary text/);
  assert.equal(messages[2].content, 'new request');
  assert.deepEqual(projectModelMessages(session.events), [{ role: 'user', content: 'new request' }]);
});

test('sessionModel: todo / goal extraction and pruning old tool results', () => {
  let session = createAgentSession({ id: 's3' });
  session = appendEvent(session, 'todo/write', { todos: [{ content: 'a', status: 'pending' }] }, 1).session;
  session = appendEvent(session, 'todo/write', { todos: [{ content: 'b', status: 'completed' }] }, 2).session;
  assert.deepEqual(extractTodos(session.events), [{ content: 'b', status: 'completed' }]);
  session = appendEvent(session, 'goal/change', { goal: { id: 'g1', objective: 'ship', revision: 1 } }, 3).session;
  assert.equal(extractGoal(session.events).objective, 'ship');

  let events = [];
  for (let index = 0; index < 6; index += 1) {
    events.push({ seq: index * 2 + 1, type: 'tool/result', callId: `c${index}`, content: 'x'.repeat(5000) });
  }
  const pruned = pruneOldToolResults(events, { keepRecent: 2, limit: 100 });
  assert.equal(pruned.pruned, 4);
  assert.ok(pruned.events[0].content.length < 500);
  assert.equal(pruned.events[5].content.length, 5000);
  assert.ok(estimateChars(events) > 1000);
});

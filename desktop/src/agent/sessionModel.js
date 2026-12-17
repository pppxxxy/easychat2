// Agent session model: event log helpers and projection into model messages.
//
// Mirrors the DSH split between durable session events and derived model history.
// The renderer owns the log; the main process only persists it as JSON.

export function createSessionId(now = Date.now(), random = Math.random) {
  const suffix = Math.floor(random() * 1e9).toString(36);
  return `agent-${now.toString(36)}-${suffix}`;
}

export function createAgentSession({ id = '', workspaceRoot = '', title = '', now = Date.now() } = {}) {
  const timestamp = Number(now) || Date.now();
  return {
    id: id || createSessionId(timestamp),
    title: String(title || ''),
    createdAt: timestamp,
    updatedAt: timestamp,
    workspaceRoot: String(workspaceRoot || ''),
    events: [],
  };
}

export function nextSeq(session) {
  const events = Array.isArray(session && session.events) ? session.events : [];
  let max = 0;
  for (const event of events) {
    const seq = Number(event && event.seq) || 0;
    if (seq > max) max = seq;
  }
  return max + 1;
}

export function appendEvent(session, type, payload = {}, now = Date.now()) {
  const timestamp = Number(now) || Date.now();
  const event = {
    seq: nextSeq(session),
    type: String(type),
    ts: timestamp,
    ...payload,
  };
  const next = {
    ...session,
    updatedAt: timestamp,
    events: [...(Array.isArray(session.events) ? session.events : []), event],
  };
  if (!next.title && type === 'user/message') {
    next.title = titleFromText(payload.text);
  }
  return { session: next, event };
}

export function titleFromText(text, max = 48) {
  const firstLine = String(text || '').split(/\r?\n/).map(line => line.trim()).find(Boolean) || '';
  if (!firstLine) return '';
  return firstLine.length > max ? `${firstLine.slice(0, max - 1)}…` : firstLine;
}

export function latestCompaction(events) {
  const list = Array.isArray(events) ? events : [];
  for (let index = list.length - 1; index >= 0; index -= 1) {
    const event = list[index];
    if (event && event.type === 'compaction/summary') return event;
  }
  return null;
}

export function projectModelMessages(events) {
  const list = Array.isArray(events) ? events : [];
  const compaction = latestCompaction(list);
  const cutoff = compaction ? Number(compaction.upToSeq) || 0 : 0;
  const messages = [];
  for (const event of list) {
    if (!event || Number(event.seq) <= cutoff) continue;
    if (event.type === 'user/message') {
      messages.push({ role: 'user', content: String(event.text || '') });
    } else if (event.type === 'assistant/message') {
      const toolCalls = Array.isArray(event.toolCalls) ? event.toolCalls : [];
      const message = {
        role: 'assistant',
        content: toolCalls.length > 0 ? (event.text || null) : String(event.text || ''),
      };
      if (toolCalls.length > 0) {
        message.tool_calls = toolCalls.map(call => ({
          id: String(call.id || ''),
          type: 'function',
          function: {
            name: String(call.name || ''),
            arguments: typeof call.arguments === 'string'
              ? call.arguments
              : JSON.stringify(call.arguments || {}),
          },
        }));
      }
      messages.push(message);
    } else if (event.type === 'tool/result') {
      messages.push({
        role: 'tool',
        tool_call_id: String(event.callId || ''),
        content: String(event.content || ''),
      });
    }
  }
  return messages;
}

export function buildRequestMessages({ systemPrompt, events }) {
  const messages = [];
  if (systemPrompt) messages.push({ role: 'system', content: String(systemPrompt) });
  const compaction = latestCompaction(events);
  if (compaction && compaction.summary) {
    messages.push({
      role: 'system',
      content: `# Earlier conversation summary\n${String(compaction.summary)}`,
    });
  }
  messages.push(...projectModelMessages(events));
  return messages;
}

export function extractTodos(events) {
  const list = Array.isArray(events) ? events : [];
  for (let index = list.length - 1; index >= 0; index -= 1) {
    const event = list[index];
    if (event && event.type === 'todo/write' && Array.isArray(event.todos)) {
      return event.todos;
    }
  }
  return [];
}

export function extractGoal(events) {
  const list = Array.isArray(events) ? events : [];
  for (let index = list.length - 1; index >= 0; index -= 1) {
    const event = list[index];
    if (event && event.type === 'goal/change' && event.goal) return event.goal;
  }
  return null;
}

export function extractUsage(events) {
  const list = Array.isArray(events) ? events : [];
  let promptTokens = 0;
  let completionTokens = 0;
  let cachedTokens = 0;
  let lastModel = '';
  for (const event of list) {
    if (!event || event.type !== 'assistant/message') continue;
    if (event.model) lastModel = String(event.model);
    const usage = event.usage;
    if (usage && typeof usage === 'object') {
      promptTokens += Number(usage.promptTokens) || 0;
      completionTokens += Number(usage.completionTokens) || 0;
      cachedTokens += Number(usage.cachedTokens) || 0;
    }
  }
  return { promptTokens, completionTokens, cachedTokens, lastModel };
}

export function lastTurnStatus(events) {
  const list = Array.isArray(events) ? events : [];
  for (let index = list.length - 1; index >= 0; index -= 1) {
    const event = list[index];
    if (event && event.type === 'turn/end') return String(event.status || 'completed');
  }
  return '';
}

export function estimateChars(events) {
  const messages = projectModelMessages(events);
  let total = 0;
  for (const message of messages) {
    total += String(message.content || '').length;
    if (Array.isArray(message.tool_calls)) {
      total += JSON.stringify(message.tool_calls).length;
    }
  }
  return total;
}

export function pruneOldToolResults(events, { keepRecent = 4, limit = 2000 } = {}) {
  const list = Array.isArray(events) ? events : [];
  const toolResultIndexes = [];
  list.forEach((event, index) => {
    if (event && event.type === 'tool/result') toolResultIndexes.push(index);
  });
  const cutoff = toolResultIndexes.length - keepRecent;
  if (cutoff <= 0) return { events: list, pruned: 0 };
  let pruned = 0;
  const next = list.map((event, index) => {
    if (!toolResultIndexes.includes(index)) return event;
    const position = toolResultIndexes.indexOf(index);
    if (position >= cutoff) return event;
    const content = String(event.content || '');
    if (content.length <= limit) return event;
    pruned += 1;
    return {
      ...event,
      content: `${content.slice(0, Math.floor(limit * 0.75))}\n... (older tool output truncated; ${content.length - limit} chars omitted) ...\n${content.slice(content.length - Math.floor(limit * 0.25))}`,
      pruned: true,
    };
  });
  return { events: next, pruned };
}

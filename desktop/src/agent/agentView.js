// Pure view-model helpers for the agent timeline (testable without React).
export function buildTimeline(events, { liveText = '', liveReasoning = '' } = {}) {
  const list = Array.isArray(events) ? events : [];
  const items = [];
  const toolItems = new Map();
  for (const event of list) {
    if (!event || typeof event !== 'object') continue;
    if (event.type === 'user/message') {
      items.push({
        kind: 'user',
        id: `user-${event.seq}`,
        seq: event.seq,
        text: String(event.text || ''),
        ts: event.ts || 0,
      });
    } else if (event.type === 'assistant/message') {
      const hasText = String(event.text || '').trim().length > 0;
      const hasReasoning = String(event.reasoning || '').trim().length > 0;
      if (hasText || hasReasoning) {
        items.push({
          kind: 'assistant',
          id: `assistant-${event.seq}`,
          seq: event.seq,
          text: String(event.text || ''),
          reasoning: String(event.reasoning || ''),
          model: String(event.model || ''),
          ts: event.ts || 0,
        });
      }
    } else if (event.type === 'tool/call') {
      const item = {
        kind: 'tool',
        id: `tool-${event.callId || event.seq}`,
        seq: event.seq,
        callId: String(event.callId || ''),
        name: String(event.name || ''),
        args: event.arguments && typeof event.arguments === 'object' ? event.arguments : {},
        status: 'pending',
        content: '',
        meta: null,
        ts: event.ts || 0,
      };
      toolItems.set(item.callId, item);
      items.push(item);
    } else if (event.type === 'tool/result') {
      const callId = String(event.callId || '');
      let item = toolItems.get(callId);
      if (!item) {
        item = {
          kind: 'tool',
          id: `tool-${callId || event.seq}`,
          seq: event.seq,
          callId,
          name: String(event.name || ''),
          args: {},
          status: 'pending',
          content: '',
          meta: null,
          ts: event.ts || 0,
        };
        toolItems.set(callId, item);
        items.push(item);
      }
      item.status = event.isError === true ? 'error' : 'done';
      item.content = String(event.content || '');
      item.meta = event.meta || null;
      item.resultTs = event.ts || 0;
    } else if (event.type === 'compaction/summary') {
      items.push({
        kind: 'compaction',
        id: `compaction-${event.seq}`,
        seq: event.seq,
        summary: String(event.summary || ''),
        ts: event.ts || 0,
      });
    } else if (event.type === 'turn/end' && event.status && event.status !== 'completed') {
      items.push({
        kind: 'notice',
        id: `notice-${event.seq}`,
        seq: event.seq,
        status: String(event.status),
        error: String(event.error || ''),
        ts: event.ts || 0,
      });
    }
  }
  if (liveText || liveReasoning) {
    items.push({
      kind: 'assistant',
      id: 'assistant-live',
      seq: Number.MAX_SAFE_INTEGER,
      text: liveText,
      reasoning: liveReasoning,
      live: true,
      ts: 0,
    });
  }
  return items;
}

export function summarizeToolCall(item) {
  const meta = item && item.meta && typeof item.meta === 'object' ? item.meta : null;
  const args = item && item.args && typeof item.args === 'object' ? item.args : {};
  if (meta && meta.title) return String(meta.title);
  if (item && item.name === 'read') return `Read ${args.file_path || ''}`.trim();
  if (item && (item.name === 'write' || item.name === 'edit')) return `${item.name} ${args.file_path || ''}`.trim();
  if (item && item.name === 'glob') return `Find files: ${args.pattern || ''}`;
  if (item && item.name === 'grep') return `Search: ${args.pattern || ''}`;
  if (item && (item.name === 'bash' || item.name === 'pwsh')) return String(args.description || args.command || item.name);
  if (item && item.name === 'run_python') return 'Run Python';
  if (item && item.name === 'web_fetch') return `Fetch ${args.url || ''}`;
  if (item && item.name === 'web_search') return `Search: ${Array.isArray(args.queries) ? args.queries.join(' | ') : ''}`;
  if (item && item.name === 'todo_write') return 'Todo list';
  if (item && item.name === 'ask_user_question') return 'Question';
  if (item && item.name === 'subagent') return `Subagent: ${args.description || args.name || ''}`;
  return item ? String(item.name || 'tool') : 'tool';
}

export function formatBytes(value) {
  const num = Number(value) || 0;
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  return `${(num / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatTimestamp(ts) {
  const value = Number(ts) || 0;
  if (!value) return '';
  const date = new Date(value);
  const pad = number => String(number).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function countCompletedTodos(todos) {
  const list = Array.isArray(todos) ? todos : [];
  return {
    done: list.filter(item => item && item.status === 'completed').length,
    total: list.length,
  };
}

export function diffLineStats(diff) {
  if (!diff || typeof diff !== 'object') return { added: 0, removed: 0 };
  const before = String(diff.oldText || '').split(/\r?\n/);
  const after = String(diff.newText || '').split(/\r?\n/);
  const beforeSet = new Map();
  before.forEach(line => beforeSet.set(line, (beforeSet.get(line) || 0) + 1));
  let added = 0;
  after.forEach(line => {
    const count = beforeSet.get(line) || 0;
    if (count > 0) beforeSet.set(line, count - 1);
    else added += 1;
  });
  let removed = 0;
  before.forEach(line => {
    const count = beforeSet.get(line) || 0;
    if (count > 0) {
      removed += 1;
      beforeSet.set(line, count - 1);
    }
  });
  return { added, removed };
}

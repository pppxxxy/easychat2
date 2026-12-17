// Desktop agent harness loop (DSH-inspired turn/step lifecycle).
//
// The renderer owns the loop; model streaming reuses the shared chat completion stack
// (which already normalizes tool calls across the app's supported API protocols), and
// privileged tools execute through the main-process agent host via IPC.
import {
  COMPACT_CHAR_THRESHOLD,
  DEFAULT_MAX_ROUNDS,
  TOOL_RESULT_HISTORY_LIMIT,
} from './constants.js';
import {
  appendEvent,
  buildRequestMessages,
  createAgentSession,
  estimateChars,
  extractGoal,
  extractTodos,
  pruneOldToolResults,
} from './sessionModel.js';
import { buildSystemPrompt } from './systemPrompt.js';
import { buildAgentTools } from './tools/index.js';
import { createToolExecutor, createToolRegistry } from './toolRegistry.js';

const MAX_SUBAGENT_DEPTH = 2;

function createAbortError() {
  const error = new Error('Aborted');
  error.name = 'AbortError';
  error.canceled = true;
  return error;
}

function isCanceledError(error) {
  return !!(error && (error.canceled === true || error.name === 'AbortError' || error.code === 'ERR_CANCELED'));
}

async function resolveStreamChat(injected) {
  if (typeof injected === 'function') return injected;
  const module = await import('../../../src/network/api.js');
  return module.streamChatCompletion;
}

function safeJsonParse(value) {
  if (value && typeof value === 'object') return value;
  if (typeof value !== 'string' || !value.trim()) return {};
  try {
    return JSON.parse(value);
  } catch (error) {
    return {};
  }
}

function findLastAssistantText(events) {
  const list = Array.isArray(events) ? events : [];
  for (let index = list.length - 1; index >= 0; index -= 1) {
    const event = list[index];
    if (event && event.type === 'assistant/message' && String(event.text || '').trim()) {
      return String(event.text);
    }
  }
  return '';
}

function sanitizeSubagentName(raw, fallback) {
  const value = String(raw || '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!value || value === 'lead') return fallback;
  return value.slice(0, 32);
}

function normalizeToolCalls(toolCalls, round) {
  return (Array.isArray(toolCalls) ? toolCalls : []).map((call, index) => {
    const id = String((call && call.id) || `call-${round}-${index + 1}`);
    const rawArgs = call && call.arguments;
    return {
      id,
      name: String((call && call.name) || ''),
      arguments: typeof rawArgs === 'string' ? rawArgs : JSON.stringify(rawArgs || {}),
    };
  }).filter(call => call.name);
}

function selectVisibleSchemas(registry, permission) {
  const tools = registry.list();
  const visible = permission === 'read-only'
    ? tools.filter(tool => !tool.mutating && !tool.requiresApproval)
    : tools;
  return visible.map(tool => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }));
}

export async function compactAgentSession({
  session,
  signal = null,
  streamChat = null,
  now = Date.now,
} = {}) {
  const stream = await resolveStreamChat(streamChat);
  const events = Array.isArray(session && session.events) ? session.events : [];
  if (events.length === 0) return { session, summary: '' };
  const transcript = events
    .filter(event => event && ['user/message', 'assistant/message'].includes(event.type))
    .map(event => {
      const role = event.type === 'user/message' ? 'User' : 'Assistant';
      const tools = Array.isArray(event.toolCalls) && event.toolCalls.length > 0
        ? ` [tool calls: ${event.toolCalls.map(call => call.name).join(', ')}]`
        : '';
      return `${role}: ${String(event.text || '').trim()}${tools}`;
    })
    .filter(line => line.trim().length > 8)
    .join('\n\n')
    .slice(0, 60000);
  if (!transcript.trim()) return { session, summary: '' };
  const result = await stream([
    {
      role: 'system',
      content: 'You summarize an agent conversation for context compaction. Keep concrete facts, decisions, file paths, commands, errors and remaining work. Do not call tools.',
    },
    {
      role: 'user',
      content: `Summarize the following conversation so work can continue accurately with less context:\n\n${transcript}`,
    },
  ], { signal });
  const summary = String((result && result.text) || '').trim();
  if (!summary) return { session, summary: '' };
  const upToSeq = Math.max(...events.map(event => Number(event.seq) || 0));
  const appended = appendEvent(session, 'compaction/summary', { summary, upToSeq }, now);
  return { session: appended.session, summary };
}

export async function runAgentTurn({
  session,
  userText = '',
  runtime = {},
  signal = null,
  streamChat = null,
  maxRounds = 0,
  depth = 0,
  now = Date.now,
  onSessionUpdate = null,
} = {}) {
  if (!session) throw new Error('runAgentTurn requires a session');
  const bridge = runtime.bridge;
  if (!bridge || !bridge.agent) throw new Error('runAgentTurn requires the desktop agent bridge');
  const stream = await resolveStreamChat(streamChat);
  const settings = runtime.settings || {};
  const env = runtime.env || {};
  const roundBudget = Math.max(1, Math.trunc(Number(maxRounds) || Number(settings.maxRounds) || DEFAULT_MAX_ROUNDS));
  let current = session;
  const liveEvent = payload => {
    if (typeof runtime.onLiveEvent === 'function') {
      try { runtime.onLiveEvent(payload); } catch (error) {}
    }
  };
  const update = (next, event = null) => {
    current = next;
    if (typeof onSessionUpdate === 'function') {
      try { onSessionUpdate(current, event); } catch (error) {}
    }
  };
  const append = (type, payload = {}) => {
    const appended = appendEvent(current, type, payload, now());
    update(appended.session, appended.event);
    return appended.event;
  };

  if (userText && String(userText).trim()) {
    append('user/message', { text: String(userText) });
  }
  const turnId = `turn-${now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
  append('turn/start', { turnId, model: runtime.modelName || '' });
  liveEvent({ type: 'turn-start', turnId });

  let todos = extractTodos(current.events);
  let goal = extractGoal(current.events);
  const state = {
    workspaceRoot: String(settings.workspaceRoot || current.workspaceRoot || ''),
    permission: settings.permission || 'workspace-write',
    approval: settings.approval || 'ask',
    get todos() { return todos; },
    get goal() { return goal; },
  };
  const getState = () => ({
    workspaceRoot: state.workspaceRoot,
    permission: state.permission,
    approval: state.approval,
    todos,
    goal,
  });
  let subagentCounter = 0;

  const runtimeHelpers = {
    recordTodo: nextTodos => {
      todos = Array.isArray(nextTodos) ? nextTodos : [];
      append('todo/write', { todos });
    },
    recordGoal: nextGoal => {
      goal = nextGoal || null;
      append('goal/change', { goal });
    },
    askUser: async (questions, exec) => {
      if (typeof runtime.askUser !== 'function') throw new Error('ask_user_question is not available');
      append('question/ask', { callId: exec && exec.callId, questions });
      const answers = await runtime.askUser(questions, exec);
      append('question/answer', { callId: exec && exec.callId, answers });
      return answers;
    },
    loadSkill: async name => {
      if (typeof runtime.loadSkill === 'function') return runtime.loadSkill(name);
      return bridge.agent.skillRead({ root: getState().workspaceRoot, name });
    },
    spawnSubagent: async (args, exec) => {
      if (depth >= MAX_SUBAGENT_DEPTH) {
        throw new Error('Subagent nesting limit reached');
      }
      subagentCounter += 1;
      const name = sanitizeSubagentName(args.name, `agent-${subagentCounter}`);
      const child = createAgentSession({
        workspaceRoot: state.workspaceRoot,
        now: now(),
      });
      if (args.fork === true) {
        const parentEvents = Array.isArray(current.events) ? current.events : [];
        let lastUserIndex = -1;
        parentEvents.forEach((event, index) => {
          if (event && event.type === 'user/message') lastUserIndex = index;
        });
        child.events = lastUserIndex >= 0 ? parentEvents.slice(0, lastUserIndex + 1) : [];
        child.title = `Subagent ${name}`;
      }
      const childRuntime = {
        ...runtime,
        onLiveEvent: payload => liveEvent({
          ...payload,
          subagent: { callId: exec && exec.callId, name, description: args.description || '' },
        }),
      };
      const childPrompt = args.fork === true
        ? `You are a forked subagent "${name}". Continue the conversation context above and complete this delegated task:\n\n${args.prompt}`
        : `You are a subagent "${name}". Complete this delegated task and return a concise final answer:\n\n${args.prompt}`;
      const result = await runAgentTurn({
        session: child,
        userText: childPrompt,
        runtime: childRuntime,
        signal: exec && exec.signal ? exec.signal : signal,
        streamChat: stream,
        maxRounds: Math.min(roundBudget, 12),
        depth: depth + 1,
        now,
        onSessionUpdate: () => {},
      });
      const text = findLastAssistantText(result.session.events) || result.error || '(no answer)';
      return {
        name,
        text,
        isError: result.status !== 'completed',
        rounds: result.rounds || 0,
      };
    },
  };

  let registry = null;
  let executor = null;
  let compactedThisTurn = false;

  try {
    if (signal && signal.aborted) throw createAbortError();
    const allowSubagent = depth < MAX_SUBAGENT_DEPTH;
    const allTools = buildAgentTools({
      bridge,
      getState,
      runtime: runtimeHelpers,
      env,
      mcpTools: runtime.mcpTools || [],
      requestApproval: runtime.requestApproval || null,
    }).filter(tool => allowSubagent || !['subagent', 'subagent_fork'].includes(tool.name));
    registry = createToolRegistry(allTools);
    executor = createToolExecutor({
      registry,
      requestApproval: runtime.requestApproval || null,
      cancelCall: callId => bridge.agent.cancel(callId).catch(() => {}),
    });

    for (let round = 1; round <= roundBudget; round += 1) {
      if (signal && signal.aborted) throw createAbortError();

      // Tool result pruning (DSH tool-result-pruner concept) keeps older outputs compact.
      const pruned = pruneOldToolResults(current.events, { keepRecent: 4, limit: TOOL_RESULT_HISTORY_LIMIT });
      if (pruned.pruned > 0) {
        update({ ...current, events: pruned.events });
      }
      // Automatic compaction when the context estimate grows beyond the threshold.
      if (!compactedThisTurn && estimateChars(current.events) > COMPACT_CHAR_THRESHOLD) {
        compactedThisTurn = true;
        try {
          const compacted = await compactAgentSession({
            session: current,
            signal,
            streamChat: stream,
            now: now(),
          });
          if (compacted.summary) update(compacted.session, { type: 'compaction/summary' });
        } catch (error) {
          // Compaction is an optimization; continue with the full history if it fails.
        }
      }

      const systemPrompt = buildSystemPrompt({
        env,
        workspaceRoot: state.workspaceRoot,
        instructions: runtime.instructions || '',
        skills: runtime.skills || [],
        todos,
        goal,
        permission: state.permission,
        approval: state.approval,
        mcpTools: runtime.mcpTools || [],
        model: runtime.modelName || '',
      });
      const messages = buildRequestMessages({ systemPrompt, events: current.events });
      const schemas = round < roundBudget ? selectVisibleSchemas(registry, state.permission) : [];
      append('step/start', { round, model: runtime.modelName || '' });
      liveEvent({ type: 'step-start', round, turnId });

      let streamedText = '';
      let streamedReasoning = '';
      const result = await stream(messages, {
        signal,
        ...(schemas.length > 0 ? { tools: schemas, toolChoice: 'auto' } : {}),
        onChunk: text => {
          streamedText = String(text || '');
          liveEvent({ type: 'assistant-delta', round, text: streamedText });
        },
        onReasoning: text => {
          streamedReasoning = String(text || '');
          liveEvent({ type: 'reasoning-delta', round, text: streamedReasoning });
        },
      });
      if (signal && signal.aborted) throw createAbortError();

      const assistantText = typeof (result && result.text) === 'string' ? result.text : '';
      const reasoning = typeof (result && result.reasoning) === 'string'
        ? result.reasoning
        : streamedReasoning;
      const toolCalls = normalizeToolCalls(result && result.toolCalls, round);
      const assistantEvent = append('assistant/message', {
        round,
        text: assistantText,
        reasoning,
        toolCalls,
        model: String((result && result.model) || runtime.modelName || ''),
        usage: result && result.usage ? result.usage : null,
      });
      liveEvent({ type: 'assistant-message', round, event: assistantEvent });

      if (toolCalls.length === 0) {
        append('turn/end', { status: 'completed', round, turnId });
        liveEvent({ type: 'turn-end', status: 'completed', turnId });
        return { session: current, status: 'completed', rounds: round, error: '' };
      }

      const runCall = async call => {
        const parsedArgs = safeJsonParse(call.arguments);
        append('tool/call', {
          callId: call.id,
          name: call.name,
          arguments: parsedArgs,
          round,
        });
        liveEvent({ type: 'tool-call', callId: call.id, name: call.name, arguments: parsedArgs });
        const outcome = await executor.execute({
          callId: call.id,
          name: call.name,
          arguments: call.arguments,
          permission: state.permission,
          approval: state.approval,
          signal,
          context: { runtime: runtimeHelpers },
        });
        append('tool/result', {
          callId: call.id,
          name: call.name,
          content: outcome.content,
          isError: outcome.isError === true,
          meta: outcome.meta || null,
          round,
        });
        liveEvent({ type: 'tool-result', callId: call.id, name: call.name, isError: outcome.isError === true });
      };

      let index = 0;
      while (index < toolCalls.length) {
        if (signal && signal.aborted) throw createAbortError();
        const call = toolCalls[index];
        const definition = registry.get(call.name);
        if (definition && definition.concurrencySafe) {
          const batch = [];
          while (index < toolCalls.length) {
            const next = toolCalls[index];
            const nextDef = registry.get(next.name);
            if (!nextDef || !nextDef.concurrencySafe) break;
            batch.push(next);
            index += 1;
          }
          await Promise.all(batch.map(runCall));
        } else {
          await runCall(call);
          index += 1;
        }
      }
    }
    append('turn/end', { status: 'completed', round: roundBudget, turnId });
    liveEvent({ type: 'turn-end', status: 'completed', turnId });
    return { session: current, status: 'completed', rounds: roundBudget, error: '' };
  } catch (error) {
    const canceled = (signal && signal.aborted) || isCanceledError(error);
    const status = canceled ? 'aborted' : 'error';
    const message = canceled ? '' : String((error && error.message) || error || 'agent turn failed');
    // A cancelled/failed turn may leave an assistant tool_calls message without results.
    // Record synthetic failures so the durable history stays paired for the next turn.
    try {
      const events = Array.isArray(current.events) ? current.events : [];
      let lastAssistant = null;
      for (let index = events.length - 1; index >= 0; index -= 1) {
        if (events[index] && events[index].type === 'assistant/message') {
          lastAssistant = events[index];
          break;
        }
      }
      if (lastAssistant && Array.isArray(lastAssistant.toolCalls) && lastAssistant.toolCalls.length > 0) {
        const completed = new Set(events
          .filter(event => event && event.type === 'tool/result' && Number(event.seq) > Number(lastAssistant.seq || 0))
          .map(event => String(event.callId || '')));
        for (const call of lastAssistant.toolCalls) {
          if (completed.has(String(call.id || ''))) continue;
          append('tool/result', {
            callId: call.id,
            name: call.name,
            content: 'Error: tool call cancelled before completion.',
            isError: true,
            meta: { card: 'generic', title: `${call.name} cancelled`, error: true },
            round: lastAssistant.round || 0,
          });
        }
      }
    } catch (repairError) {}
    append('turn/end', { status, error: message, turnId });
    liveEvent({ type: 'turn-end', status, error: message, turnId });
    return { session: current, status, error: message, rounds: 0 };
  }
}

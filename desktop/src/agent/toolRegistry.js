// DSH-inspired tool registry and guarded execution pipeline.
//
// Tools declare a JSON schema, execution body and optional presentation projectors.
// The executor runs permission policy (monotonic), one-shot approval, timeout,
// result truncation and post-processors. Everything here is pure JS so Node tests can
// drive the same pipeline without Electron.
import { APPROVAL_AUTO, TOOL_RESULT_CHAR_LIMIT } from './constants.js';

const TOOL_NAME_PATTERN = /^[a-zA-Z0-9_-]{1,80}$/;
const DEFAULT_TIMEOUT_MS = 30000;

export function validateSchema(schema, value, path = '$') {
  if (!schema || typeof schema !== 'object') return '';
  if (Array.isArray(schema.oneOf) && schema.oneOf.length > 0) {
    let matches = 0;
    for (const branch of schema.oneOf) {
      if (!validateSchema(branch, value, path)) matches += 1;
    }
    if (matches !== 1) return `${path} must match exactly one schema branch`;
    return '';
  }
  if (schema.type) {
    const type = schema.type;
    if (type === 'object') {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return `${path} must be an object`;
    } else if (type === 'array') {
      if (!Array.isArray(value)) return `${path} must be an array`;
    } else if (type === 'string') {
      if (typeof value !== 'string') return `${path} must be a string`;
    } else if (type === 'number') {
      if (typeof value !== 'number' || !Number.isFinite(value)) return `${path} must be a number`;
    } else if (type === 'integer') {
      if (typeof value !== 'number' || !Number.isInteger(value)) return `${path} must be an integer`;
    } else if (type === 'boolean') {
      if (typeof value !== 'boolean') return `${path} must be a boolean`;
    } else if (type === 'null') {
      if (value !== null) return `${path} must be null`;
    }
  }
  if (Array.isArray(schema.enum) && !schema.enum.some(item => Object.is(item, value))) {
    return `${path} must be one of ${schema.enum.map(item => JSON.stringify(item)).join(', ')}`;
  }
  if (Object.prototype.hasOwnProperty.call(schema, 'const') && !Object.is(schema.const, value)) {
    return `${path} must equal ${JSON.stringify(schema.const)}`;
  }
  if (schema.type === 'object' && value && typeof value === 'object' && !Array.isArray(value)) {
    const properties = schema.properties && typeof schema.properties === 'object' ? schema.properties : {};
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) {
        if (!Object.prototype.hasOwnProperty.call(value, key) || value[key] === undefined) {
          return `${path}.${key} is required`;
        }
      }
    }
    for (const [key, child] of Object.entries(properties)) {
      if (Object.prototype.hasOwnProperty.call(value, key) && value[key] !== undefined) {
        const error = validateSchema(child, value[key], `${path}.${key}`);
        if (error) return error;
      }
    }
    if (schema.additionalProperties === false) {
      const unknown = Object.keys(value).filter(key => !Object.prototype.hasOwnProperty.call(properties, key));
      if (unknown.length > 0) return `${path} has unexpected properties: ${unknown.join(', ')}`;
    } else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
      for (const [key, child] of Object.entries(value)) {
        if (Object.prototype.hasOwnProperty.call(properties, key)) continue;
        const error = validateSchema(schema.additionalProperties, child, `${path}.${key}`);
        if (error) return error;
      }
    }
  }
  if (schema.type === 'array' && Array.isArray(value) && schema.items && typeof schema.items === 'object') {
    for (let index = 0; index < value.length; index += 1) {
      const error = validateSchema(schema.items, value[index], `${path}[${index}]`);
      if (error) return error;
    }
  }
  return '';
}

export function defineTool(spec) {
  const source = spec && typeof spec === 'object' ? spec : {};
  const name = String(source.name || '').trim();
  if (!TOOL_NAME_PATTERN.test(name)) {
    throw new Error(`Invalid tool name: ${name || '(empty)'}`);
  }
  if (typeof source.execute !== 'function') {
    throw new Error(`Tool ${name} is missing execute()`);
  }
  const readOnly = source.readOnly === true;
  return {
    name,
    description: String(source.description || ''),
    parameters: source.parameters && typeof source.parameters === 'object'
      ? source.parameters
      : { type: 'object', properties: {} },
    execute: source.execute,
    readOnly,
    mutating: source.mutating === undefined ? !readOnly : source.mutating === true,
    concurrencySafe: source.concurrencySafe === true,
    requiresApproval: source.requiresApproval === undefined ? !readOnly : source.requiresApproval === true,
    timeoutMs: Number.isFinite(source.timeoutMs) && source.timeoutMs > 0
      ? Math.trunc(source.timeoutMs)
      : DEFAULT_TIMEOUT_MS,
    maxResultChars: Number.isFinite(source.maxResultChars) && source.maxResultChars > 0
      ? Math.trunc(source.maxResultChars)
      : TOOL_RESULT_CHAR_LIMIT,
    presentCall: typeof source.presentCall === 'function' ? source.presentCall : null,
    presentResult: typeof source.presentResult === 'function' ? source.presentResult : null,
    guidance: String(source.guidance || ''),
  };
}

export function createToolRegistry(initialTools = []) {
  const tools = new Map();
  const register = tool => {
    const definition = tool && typeof tool.execute === 'function' && TOOL_NAME_PATTERN.test(String(tool.name || ''))
      ? tool
      : defineTool(tool);
    if (tools.has(definition.name)) {
      throw new Error(`Duplicate tool: ${definition.name}`);
    }
    tools.set(definition.name, definition);
    return () => tools.delete(definition.name);
  };
  for (const tool of Array.isArray(initialTools) ? initialTools : []) register(tool);
  return {
    register,
    unregister: name => tools.delete(String(name || '')),
    get: name => tools.get(String(name || '')) || null,
    has: name => tools.has(String(name || '')),
    list: () => Array.from(tools.values()),
    listSchemas: () => Array.from(tools.values()).map(tool => ({
      type: 'function',
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      },
    })),
  };
}

export function evaluatePermission({ tool, permission = 'workspace-write', approval = 'ask', sessionAllowed = null } = {}) {
  if (!tool) return { decision: 'deny', reason: 'Unknown tool' };
  if (permission === 'read-only' && (tool.mutating || tool.requiresApproval)) {
    return {
      decision: 'deny',
      reason: `Tool "${tool.name}" is disabled in read-only mode. Switch the permission preset to workspace-write or full-access to use it.`,
    };
  }
  if (tool.requiresApproval && approval !== APPROVAL_AUTO) {
    if (sessionAllowed && typeof sessionAllowed.has === 'function' && sessionAllowed.has(tool.name)) {
      return { decision: 'allow' };
    }
    return { decision: 'ask' };
  }
  return { decision: 'allow' };
}

export function truncateToolText(text, limit) {
  const value = String(text === undefined || text === null ? '' : text);
  if (!limit || value.length <= limit) return { text: value, truncated: false };
  const tail = Math.floor(limit * 0.25);
  const head = limit - tail;
  const omitted = value.length - limit;
  return {
    text: `${value.slice(0, head)}\n... (${omitted} chars omitted; output truncated) ...\n${value.slice(value.length - tail)}`,
    truncated: true,
  };
}

function parseArguments(raw) {
  if (raw === undefined || raw === null) return {};
  if (typeof raw === 'object') return raw;
  if (typeof raw === 'string') {
    if (!raw.trim()) return {};
    return JSON.parse(raw);
  }
  throw new Error('Tool arguments must be a JSON object');
}

export function createToolExecutor({
  registry,
  requestApproval = null,
  cancelCall = null,
  guards = [],
  postProcessors = [],
} = {}) {
  if (!registry) throw new Error('createToolExecutor requires a registry');
  const sessionAllowed = new Set();

  const executor = {
    sessionAllowed,
    async execute({ callId, name, arguments: rawArguments, permission, approval, signal, context = {} } = {}) {
      const tool = registry.get(name);
      if (!tool) {
        return {
          callId,
          name: String(name || ''),
          content: `Error: unknown tool "${name}".`,
          isError: true,
          meta: { card: 'generic', title: `Unknown tool: ${name}` },
        };
      }
      let args;
      try {
        args = parseArguments(rawArguments);
      } catch (error) {
        return {
          callId,
          name,
          content: `Error: invalid tool arguments (${error.message}).`,
          isError: true,
          meta: { card: 'generic', title: `${name} (invalid arguments)` },
        };
      }
      const schemaError = validateSchema(tool.parameters, args);
      if (schemaError) {
        return {
          callId,
          name,
          content: `Error: invalid arguments for ${name}: ${schemaError}`,
          isError: true,
          meta: { card: 'generic', title: `${name} (invalid arguments)`, args },
        };
      }
      const pendingCard = tool.presentCall ? tool.presentCall(args) : undefined;
      const permissionResult = evaluatePermission({
        tool,
        permission,
        approval,
        sessionAllowed,
      });
      if (permissionResult.decision === 'deny') {
        return {
          callId,
          name,
          content: `Error: ${permissionResult.reason}`,
          isError: true,
          meta: pendingCard || { card: 'generic', title: `${name} denied`, args },
        };
      }
      for (const guard of Array.isArray(guards) ? guards : []) {
        let denial = null;
        try {
          denial = guard({ callId, tool, args, permission, approval, context });
        } catch (error) {
          denial = error.message || 'denied by guard';
        }
        if (denial) {
          return {
            callId,
            name,
            content: `Error: ${String(denial)}`,
            isError: true,
            meta: pendingCard || { card: 'generic', title: `${name} denied`, args },
          };
        }
      }
      if (permissionResult.decision === 'ask') {
        if (typeof requestApproval !== 'function') {
          return {
            callId,
            name,
            content: `Error: approval required for ${name}, but no approval handler is available.`,
            isError: true,
            meta: pendingCard || { card: 'generic', title: `${name} requires approval`, args },
          };
        }
        let decision = 'deny';
        try {
          decision = await requestApproval({
            callId,
            toolName: tool.name,
            description: tool.description,
            args,
            permission,
            approval,
            preview: pendingCard || null,
          });
        } catch (error) {
          decision = 'deny';
        }
        if (decision === 'allow-session') {
          sessionAllowed.add(tool.name);
        } else if (decision !== 'allow-once' && decision !== 'allow') {
          return {
            callId,
            name,
            content: `Error: user denied permission to run ${name}.`,
            isError: true,
            meta: pendingCard || { card: 'generic', title: `${name} denied`, args },
          };
        }
      }
      if (signal && signal.aborted) {
        return {
          callId,
          name,
          content: 'Error: tool execution was cancelled.',
          isError: true,
          meta: pendingCard || { card: 'generic', title: `${name} cancelled`, args },
        };
      }

      let timer = null;
      let timedOut = false;
      const runPromise = Promise.resolve().then(() => tool.execute(args, {
        callId,
        toolName: tool.name,
        signal,
        context,
        permission,
        approval,
        sessionAllowed,
      }));
      const timeoutPromise = new Promise((resolve, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          if (typeof cancelCall === 'function') {
            try { cancelCall(callId); } catch (error) {}
          }
          reject(new Error(`Tool "${tool.name}" timed out after ${tool.timeoutMs}ms`));
        }, tool.timeoutMs);
      });
      let rawResult;
      try {
        rawResult = await Promise.race([runPromise, timeoutPromise]);
      } catch (error) {
        rawResult = {
          text: `Error: ${String((error && error.message) || error || 'tool execution failed')}`,
          isError: true,
          meta: { card: 'generic', title: `${name} failed`, args, error: true },
        };
      } finally {
        if (timer) clearTimeout(timer);
      }
      if (timedOut && rawResult && rawResult.isError !== true) {
        rawResult = { ...rawResult, isError: true };
      }
      const normalized = typeof rawResult === 'string'
        ? { text: rawResult, isError: false, meta: null, raw: null }
        : {
          text: String((rawResult && rawResult.text) ?? ''),
          isError: rawResult && rawResult.isError === true,
          meta: rawResult && rawResult.meta ? rawResult.meta : null,
          raw: rawResult && rawResult.raw !== undefined ? rawResult.raw : null,
        };
      if (normalized.isError && !/^Error:/i.test(normalized.text)) {
        normalized.text = `Error: ${normalized.text || 'tool execution failed'}`;
      }
      const truncated = truncateToolText(normalized.text, tool.maxResultChars);
      let result = {
        callId,
        name,
        content: truncated.text,
        isError: normalized.isError === true,
        meta: normalized.meta,
        raw: normalized.raw,
        truncated: truncated.truncated,
      };
      for (const processor of Array.isArray(postProcessors) ? postProcessors : []) {
        try {
          const patched = processor({ callId, tool, args, context }, result);
          if (patched && typeof patched === 'object') result = { ...result, ...patched };
        } catch (error) {}
      }
      if (tool.presentResult) {
        try {
          const view = tool.presentResult(args, {
            content: result.content,
            isError: result.isError,
            meta: result.meta,
            raw: result.raw,
          });
          if (view && typeof view === 'object') result.meta = view;
        } catch (error) {}
      }
      return result;
    },
  };
  return executor;
}

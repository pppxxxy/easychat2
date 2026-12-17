import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createToolExecutor,
  createToolRegistry,
  defineTool,
  evaluatePermission,
  truncateToolText,
  validateSchema,
} from '../../src/agent/toolRegistry.js';

test('validateSchema: types, required, enum, additionalProperties, oneOf', () => {
  const schema = {
    type: 'object',
    additionalProperties: false,
    properties: {
      path: { type: 'string' },
      count: { type: 'integer' },
      mode: { type: 'string', enum: ['a', 'b'] },
      items: { type: 'array', items: { type: 'string' } },
    },
    required: ['path'],
  };
  assert.equal(validateSchema(schema, { path: 'x', count: 2, mode: 'a', items: ['q'] }), '');
  assert.match(validateSchema(schema, {}), /path is required/);
  assert.match(validateSchema(schema, { path: 'x', count: 1.5 }), /must be an integer/);
  assert.match(validateSchema(schema, { path: 'x', mode: 'c' }), /must be one of/);
  assert.match(validateSchema(schema, { path: 'x', extra: 1 }), /unexpected properties/);
  assert.match(validateSchema({ oneOf: [{ type: 'string' }, { type: 'number' }] }, true), /exactly one/);
});

test('defineTool and registry: schema projection hides host fields', () => {
  const tool = defineTool({
    name: 'echo',
    description: 'Echo text',
    parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    readOnly: true,
    execute: async args => ({ text: args.text }),
  });
  const registry = createToolRegistry([tool]);
  assert.equal(registry.get('echo'), tool);
  const schemas = registry.listSchemas();
  assert.equal(schemas[0].type, 'function');
  assert.equal(schemas[0].function.name, 'echo');
  assert.equal(schemas[0].function.execute, undefined);
  assert.throws(() => createToolRegistry([tool, tool]), /Duplicate tool/);
  assert.throws(() => defineTool({ name: 'bad name', execute: () => '' }), /Invalid tool name/);
});

test('permission policy: read-only denies mutating tools, approval asks unless auto/session', () => {
  const write = { name: 'write', mutating: true, requiresApproval: true };
  const read = { name: 'read', mutating: false, requiresApproval: false };
  assert.equal(evaluatePermission({ tool: write, permission: 'read-only', approval: 'ask' }).decision, 'deny');
  assert.equal(evaluatePermission({ tool: read, permission: 'read-only', approval: 'ask' }).decision, 'allow');
  assert.equal(evaluatePermission({ tool: write, permission: 'workspace-write', approval: 'ask' }).decision, 'ask');
  assert.equal(evaluatePermission({ tool: write, permission: 'workspace-write', approval: 'auto' }).decision, 'allow');
  assert.equal(evaluatePermission({
    tool: write,
    permission: 'workspace-write',
    approval: 'ask',
    sessionAllowed: new Set(['write']),
  }).decision, 'allow');
});

test('executor: approval flow, session allow, deny, unknown tool and invalid arguments', async () => {
  let calls = 0;
  const tool = defineTool({
    name: 'mutate',
    description: 'Mutating test tool',
    parameters: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'] },
    mutating: true,
    requiresApproval: true,
    presentCall: args => ({ card: 'generic', title: `mutate ${args.value}` }),
    execute: async args => {
      calls += 1;
      return { text: `mutated ${args.value}`, meta: { card: 'generic', title: 'mutated' } };
    },
  });
  const registry = createToolRegistry([tool]);
  const approvals = [];
  const executor = createToolExecutor({
    registry,
    requestApproval: async request => {
      approvals.push(request);
      return request.args.value === 'session' ? 'allow-session' : (request.args.value === 'deny' ? 'deny' : 'allow-once');
    },
  });
  const ok = await executor.execute({
    callId: '1',
    name: 'mutate',
    arguments: JSON.stringify({ value: 'yes' }),
    permission: 'workspace-write',
    approval: 'ask',
  });
  assert.equal(ok.isError, false);
  assert.equal(ok.content, 'mutated yes');
  assert.equal(approvals.length, 1);
  assert.equal(approvals[0].preview.title, 'mutate yes');

  const denied = await executor.execute({
    callId: '4',
    name: 'mutate',
    arguments: { value: 'deny' },
    permission: 'workspace-write',
    approval: 'ask',
  });
  assert.equal(denied.isError, true);
  assert.match(denied.content, /denied permission/);
  assert.equal(approvals.length, 2);

  const sessionResult = await executor.execute({
    callId: '2',
    name: 'mutate',
    arguments: { value: 'session' },
    permission: 'workspace-write',
    approval: 'ask',
  });
  assert.equal(sessionResult.isError, false);
  assert.equal(approvals.length, 3);
  // Session allow remembers the tool name for the rest of the turn.
  const autoResult = await executor.execute({
    callId: '3',
    name: 'mutate',
    arguments: { value: 'again' },
    permission: 'workspace-write',
    approval: 'ask',
  });
  assert.equal(autoResult.isError, false);
  assert.equal(approvals.length, 3);
  assert.equal(calls, 3);

  const unknown = await executor.execute({
    callId: '5',
    name: 'nope',
    arguments: {},
    permission: 'workspace-write',
    approval: 'ask',
  });
  assert.equal(unknown.isError, true);
  assert.match(unknown.content, /unknown tool/);

  const invalid = await executor.execute({
    callId: '6',
    name: 'mutate',
    arguments: {},
    permission: 'workspace-write',
    approval: 'ask',
  });
  assert.equal(invalid.isError, true);
  assert.match(invalid.content, /invalid arguments/);

  const readOnly = await executor.execute({
    callId: '7',
    name: 'mutate',
    arguments: { value: 'x' },
    permission: 'read-only',
    approval: 'auto',
  });
  assert.equal(readOnly.isError, true);
  assert.match(readOnly.content, /read-only/);
});

test('executor: timeout, truncation and presentResult projection', async () => {
  const slow = defineTool({
    name: 'slow',
    description: 'Never finishes',
    timeoutMs: 40,
    readOnly: true,
    execute: () => new Promise(() => {}),
  });
  const long = defineTool({
    name: 'long',
    description: 'Long output',
    readOnly: true,
    maxResultChars: 40,
    presentResult: (args, result) => ({ card: 'generic', title: 'projected', length: result.content.length }),
    execute: async () => ({ text: 'x'.repeat(200) }),
  });
  const executor = createToolExecutor({ registry: createToolRegistry([slow, long]) });
  const timedOut = await executor.execute({
    callId: 't1',
    name: 'slow',
    arguments: {},
    permission: 'workspace-write',
    approval: 'auto',
  });
  assert.equal(timedOut.isError, true);
  assert.match(timedOut.content, /timed out/);

  const truncated = await executor.execute({
    callId: 't2',
    name: 'long',
    arguments: {},
    permission: 'workspace-write',
    approval: 'auto',
  });
  assert.equal(truncated.truncated, true);
  assert.ok(truncated.content.length < 120);
  assert.equal(truncated.meta.title, 'projected');
  assert.equal(truncateToolText('abcdef', 4).truncated, true);
});

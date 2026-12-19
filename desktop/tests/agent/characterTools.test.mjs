import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CHARACTER_WRITABLE_FIELDS,
  createCharacterCardService,
  createCharacterTools,
  makeCharacterCopyId,
  pickWritableFields,
} from '../../src/agent/tools/characterTools.js';
import { createToolExecutor, createToolRegistry } from '../../src/agent/toolRegistry.js';

function createFakeStorage(initial = []) {
  let list = initial.map(item => ({ ...item }));
  let revision = 1;
  const calls = [];
  return {
    calls,
    get list() { return list; },
    async getCharacterLibrary() { return list.map(item => ({ ...item })); },
    async getCharacterLibraryRevision() { return revision; },
    async saveCharacterLibrary(next, options) {
      calls.push({ next, options });
      list = next.map(item => ({ ...item }));
      revision += 1;
      return list.map(item => ({ ...item }));
    },
  };
}

// Minimal stand-in for normalizeCharacter: keep known fields, fill defaults, honour id.
function fakeNormalize(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  return {
    ...source,
    id: String(source.id || ''),
    name: String(source.name || ''),
    description: String(source.description || ''),
    tags: Array.isArray(source.tags) ? source.tags : [],
    worldInfo: Array.isArray(source.worldInfo) ? source.worldInfo : [],
    regexScripts: Array.isArray(source.regexScripts) ? source.regexScripts : [],
    builtin: source.builtin === true,
  };
}

test('character tools: writable fields whitelist and copy id derivation', () => {
  assert.ok(CHARACTER_WRITABLE_FIELDS.includes('name') && CHARACTER_WRITABLE_FIELDS.includes('worldInfo'));
  assert.ok(!CHARACTER_WRITABLE_FIELDS.includes('builtin') && !CHARACTER_WRITABLE_FIELDS.includes('avatarUri'));
  assert.deepEqual(pickWritableFields({ name: 'A', builtin: true, pinned: true }), { name: 'A' });
  assert.equal(makeCharacterCopyId('card-1', ['card-1', 'card-1-copy-1']), 'card-1-copy-2');
  assert.throws(() => makeCharacterCopyId('', []), /empty source id/);
});

test('character service: list/read/create/edit never mutate the source and notify after write', async () => {
  const storage = createFakeStorage([
    { id: 'card-1', name: 'Original', description: 'keep me', tags: ['a'] },
  ]);
  const notified = [];
  const service = createCharacterCardService({
    storage,
    normalize: fakeNormalize,
    notify: reason => notified.push(reason),
  });

  const list = await service.list();
  assert.equal(list.length, 1);
  assert.equal(list[0].id, 'card-1');
  assert.equal(list[0].descriptionChars, 7);
  assert.equal((await service.read('card-1')).name, 'Original');
  await assert.rejects(() => service.read('missing'), /not found/);

  const created = await service.create({
    id: 'card-2',
    character: { name: 'New Card', description: 'hello', builtin: true, avatarUri: 'x' },
  });
  assert.equal(created.id, 'card-2');
  assert.equal(created.name, 'New Card');
  assert.equal(storage.list.length, 2);
  assert.equal(storage.list.find(item => item.id === 'card-2').builtin, false);
  assert.equal(notified.length, 1);
  assert.equal(storage.calls[0].options.expectedRevision, 1);

  const edited = await service.edit({ sourceId: 'card-1', patch: { name: 'Renamed copy' } });
  assert.equal(edited.id, 'card-1-copy-1');
  assert.equal(edited.sourceId, 'card-1');
  const source = storage.list.find(item => item.id === 'card-1');
  assert.equal(source.name, 'Original');
  assert.equal(source.description, 'keep me');
  const copy = storage.list.find(item => item.id === 'card-1-copy-1');
  assert.equal(copy.name, 'Renamed copy');
  assert.equal(copy.description, 'keep me');
  assert.equal(notified.length, 2);

  await assert.rejects(() => service.create({ id: 'card-1', character: { name: 'dup' } }), /already exists/);
  await assert.rejects(() => service.create({ id: 'x', character: {} }), /name/);
  await assert.rejects(() => service.edit({ sourceId: 'card-1', newId: 'card-2', patch: { name: 'x' } }), /already exists/);
  await assert.rejects(() => service.edit({ sourceId: 'card-1', patch: { builtin: true } }), /patch field/);
  await assert.rejects(() => service.edit({ sourceId: 'missing', patch: { name: 'x' } }), /not found/);
});

test('character service: write guard rejects dropping an existing card and skips notification', async () => {
  const storage = createFakeStorage([
    { id: 'a', name: 'A' },
    { id: 'b', name: 'B' },
  ]);
  const notified = [];
  const service = createCharacterCardService({
    storage,
    normalize: fakeNormalize,
    notify: () => notified.push('x'),
  });
  await assert.rejects(
    () => service.mutateLibraryForTests(list => list.filter(item => item.id !== 'a')),
    /would be dropped/
  );
  assert.equal(storage.calls.length, 0);
  assert.equal(notified.length, 0);
});

test('character tools: mutating tools require approval and execute through the pipeline', async () => {
  const storage = createFakeStorage([{ id: 'src', name: 'Source' }]);
  const tools = createCharacterTools({
    service: createCharacterCardService({ storage, normalize: fakeNormalize, notify: () => {} }),
  });
  const names = tools.map(tool => tool.name);
  assert.deepEqual(names, ['list_characters', 'read_character', 'create_character', 'edit_character']);
  assert.equal(tools.find(tool => tool.name === 'create_character').requiresApproval, true);
  assert.equal(tools.find(tool => tool.name === 'edit_character').mutating, true);
  assert.equal(tools.find(tool => tool.name === 'list_characters').readOnly, true);

  const approvals = [];
  const executor = createToolExecutor({
    registry: createToolRegistry(tools),
    requestApproval: async request => {
      approvals.push(request);
      return 'allow-once';
    },
  });
  const listResult = await executor.execute({
    callId: 'c1',
    name: 'list_characters',
    arguments: {},
    permission: 'workspace-write',
    approval: 'ask',
  });
  assert.equal(listResult.isError, false);
  assert.match(listResult.content, /Source/);

  const editResult = await executor.execute({
    callId: 'c2',
    name: 'edit_character',
    arguments: JSON.stringify({ source_id: 'src', patch: { name: 'Edited copy' } }),
    permission: 'workspace-write',
    approval: 'ask',
  });
  assert.equal(editResult.isError, false);
  assert.match(editResult.content, /src-copy-1/);
  assert.equal(approvals.length, 1);
  assert.equal(approvals[0].preview.title, 'Copy and edit character src');

  // read-only mode denies mutating calls even if the model invokes them directly.
  const denied = await executor.execute({
    callId: 'c3',
    name: 'create_character',
    arguments: { id: 'new', character: { name: 'N' } },
    permission: 'read-only',
    approval: 'ask',
  });
  assert.equal(denied.isError, true);
  assert.match(denied.content, /read-only/);
  assert.equal(storage.list.length, 2);
});

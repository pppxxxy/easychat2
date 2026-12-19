// Built-in character-card tools for the desktop agent (same safety contract as mobile
// src/workspace/toolDefs/charactersTools.js):
//
//   1. Add-only: there is no delete-character tool. Deleting stays a manual action in
//      the character library UI, where the confirmation flow lives.
//   2. Editing never mutates the source card in place. edit_character always creates a
//      copy with a new id and applies the patch to that copy, so the original stays
//      byte-for-byte intact and can always be restored.
//   3. Writes are whole-library read-modify-write with a revision check, because
//      saveCharacterLibrary treats ids missing from the list as stale and deletes them.
//      Dropping an existing id before writing is rejected as a final guard.
//
// Character cards live in the app storage (AsyncStorage / desktop kv), not in the
// workspace filesystem. Shared storage modules are imported lazily so Node tests can
// import the tool table without pulling the renderer storage graph.
import { defineTool } from '../toolRegistry.js';

// Only user-authored creative fields are writable. System fields (id / builtin /
// pinned / lastUsedAt / avatarUri / bgUri) are managed by the app, not by tools.
export const CHARACTER_WRITABLE_FIELDS = Object.freeze([
  'name',
  'description',
  'personality',
  'scenario',
  'firstMes',
  'alternateGreetings',
  'mesExample',
  'creatorNotes',
  'postHistoryInstructions',
  'systemPromptComposed',
  'tags',
  'worldInfo',
  'regexScripts',
  'presets',
]);

export function pickWritableFields(source) {
  const raw = source && typeof source === 'object' && !Array.isArray(source) ? source : {};
  const picked = {};
  for (const field of CHARACTER_WRITABLE_FIELDS) {
    if (raw[field] !== undefined) picked[field] = raw[field];
  }
  return picked;
}

// Derive a readable, guaranteed-unique copy id: <sourceId>-copy-<n>.
export function makeCharacterCopyId(sourceId, existingIds) {
  const base = String(sourceId || '').trim();
  if (!base) throw new Error('Cannot create a copy id from an empty source id');
  const taken = new Set((Array.isArray(existingIds) ? existingIds : []).map(id => String(id)));
  for (let n = 1; n <= 9999; n += 1) {
    const candidate = `${base}-copy-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
  throw new Error(`Unable to allocate a copy id for ${base}`);
}

export function summarizeCharacter(character) {
  const item = character || {};
  return {
    id: String(item.id || ''),
    name: String(item.name || ''),
    pinned: item.pinned === true,
    tags: Array.isArray(item.tags) ? item.tags : [],
    worldInfoEntries: Array.isArray(item.worldInfo) ? item.worldInfo.length : 0,
    regexScripts: Array.isArray(item.regexScripts) ? item.regexScripts.length : 0,
    descriptionChars: String(item.description || '').length,
  };
}

async function loadDefaultStorage() {
  return import('../../../../src/storage/characters.js');
}

async function loadDefaultNormalize() {
  const shared = await import('../../../../src/storage/characters/shared.js');
  return shared.normalizeCharacter;
}

async function loadDefaultNotifier() {
  const sync = await import('../../../../src/context/characterLibrarySync.js');
  return sync.notifyCharacterLibraryChanged;
}

export function createCharacterCardService({ storage = null, normalize = null, notify = null } = {}) {
  const getStorage = async () => storage || loadDefaultStorage();
  const getNormalize = async () => normalize || loadDefaultNormalize();
  const getNotify = async () => notify || loadDefaultNotifier();

  async function mutateLibrary(mutate) {
    const api = await getStorage();
    const revision = typeof api.getCharacterLibraryRevision === 'function'
      ? await api.getCharacterLibraryRevision().catch(() => null)
      : null;
    const library = await api.getCharacterLibrary();
    const list = Array.isArray(library) ? library : [];
    const next = await mutate(list);
    if (!Array.isArray(next)) throw new Error('Character library write must produce an array');
    // Last guard: never let a bad mutation drop an existing card.
    const before = new Set(list.map(item => String(item && item.id)));
    for (const id of before) {
      if (!next.some(item => String(item && item.id) === id)) {
        throw new Error(`Refusing to write character library: existing card "${id}" would be dropped`);
      }
    }
    const saved = await api.saveCharacterLibrary(
      next,
      revision === null || revision === undefined ? undefined : { expectedRevision: revision }
    );
    // Notify only after the write succeeds; failures in UI refresh must not turn a
    // successful write into an error.
    try {
      const notifier = await getNotify();
      if (typeof notifier === 'function') notifier('character-write');
    } catch (error) {}
    return saved;
  }

  return {
    async list() {
      const api = await getStorage();
      const library = await api.getCharacterLibrary();
      return (Array.isArray(library) ? library : []).map(summarizeCharacter);
    },

    async read(id) {
      const target = String(id || '').trim();
      if (!target) throw new Error('read_character requires an id');
      const api = await getStorage();
      const library = await api.getCharacterLibrary();
      const found = (Array.isArray(library) ? library : []).find(item => String(item && item.id) === target);
      if (!found) throw new Error(`Character card not found: ${target}`);
      return found;
    },

    async create({ id, character } = {}) {
      const target = String(id || '').trim();
      if (!target) throw new Error('create_character requires a non-empty id');
      const fields = pickWritableFields(character);
      if (!String(fields.name || '').trim()) throw new Error('create_character requires a non-empty name');
      const normalizeFn = await getNormalize();
      const saved = await mutateLibrary(list => {
        if (list.some(item => String(item && item.id) === target)) {
          throw new Error(`A character with id "${target}" already exists`);
        }
        return [...list, normalizeFn({ ...fields, id: target })];
      });
      const created = saved.find(item => String(item && item.id) === target);
      return summarizeCharacter(created || { id: target, ...fields });
    },

    async edit({ sourceId, newId, patch } = {}) {
      const source = String(sourceId || '').trim();
      if (!source) throw new Error('edit_character requires source_id');
      const fields = pickWritableFields(patch);
      if (Object.keys(fields).length === 0) throw new Error('edit_character requires at least one writable patch field');
      const normalizeFn = await getNormalize();
      let resolvedId = '';
      const saved = await mutateLibrary(list => {
        const index = list.findIndex(item => String(item && item.id) === source);
        if (index < 0) throw new Error(`Character card not found: ${source}`);
        const existing = list.map(item => String(item && item.id));
        const targetId = newId ? String(newId).trim() : makeCharacterCopyId(source, existing);
        if (!targetId) throw new Error('edit_character new_id must not be empty');
        if (existing.includes(targetId)) {
          throw new Error(`A character with id "${targetId}" already exists`);
        }
        resolvedId = targetId;
        const copy = normalizeFn({ ...list[index], ...fields, id: targetId });
        return [...list, copy];
      });
      const created = saved.find(item => String(item && item.id) === resolvedId);
      return { ...summarizeCharacter(created || {}), sourceId: source };
    },

    // Exposed for tests to exercise the "must not drop an existing card" guard.
    mutateLibraryForTests: mutateLibrary,
  };
}

function formatCharacterList(list) {
  if (!Array.isArray(list) || list.length === 0) return '(character library is empty)';
  return list.map(item => [
    `- ${item.name || '(unnamed)'}  [id: ${item.id}]`,
    item.tags.length ? `  tags: ${item.tags.join(', ')}` : '',
    `  world info ${item.worldInfoEntries} · regex ${item.regexScripts} · description ${item.descriptionChars} chars`,
  ].filter(Boolean).join('\n')).join('\n');
}

export function createCharacterTools({ service = null } = {}) {
  const cards = service || createCharacterCardService();

  return [
    defineTool({
      name: 'list_characters',
      description: 'List all character cards in the EasyChat2 app library (read-only). Returns id, name, tags, world-info count, regex count and description length without card bodies. These are the app\'s character cards, not workspace files.',
      parameters: { type: 'object', properties: {} },
      readOnly: true,
      concurrencySafe: true,
      presentCall: () => ({ card: 'generic', title: 'List character cards' }),
      async execute() {
        const list = await cards.list();
        return {
          text: formatCharacterList(list),
          meta: { card: 'generic', title: `Character cards (${list.length})` },
          raw: list,
        };
      },
    }),

    defineTool({
      name: 'read_character',
      description: 'Read one character card\'s full content (read-only): name, description, personality, scenario, firstMes, alternateGreetings, mesExample, worldInfo, regexScripts, presets and other creative fields. Use list_characters first to get the id.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Character card id from list_characters.' },
        },
        required: ['id'],
      },
      readOnly: true,
      concurrencySafe: true,
      presentCall: args => ({ card: 'generic', title: `Read character ${args.id}` }),
      async execute(args) {
        const character = await cards.read(args.id);
        return {
          text: JSON.stringify(character, null, 2),
          meta: { card: 'generic', title: `Character: ${character.name || args.id}` },
          raw: character,
        };
      },
    }),

    defineTool({
      name: 'create_character',
      description: 'Create a new character card in the EasyChat2 app library. Add-only: it never modifies an existing card. id is required (needed by later edits) and must be unique; name is required. Writable fields: name, description, personality, scenario, firstMes, alternateGreetings, mesExample, creatorNotes, postHistoryInstructions, systemPromptComposed, tags, worldInfo, regexScripts, presets. System fields (id, builtin, pinned, avatar paths) are ignored.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'New unique character id.' },
          character: {
            type: 'object',
            description: 'Character fields; only the writable creative fields are used.',
          },
        },
        required: ['id', 'character'],
      },
      mutating: true,
      requiresApproval: true,
      presentCall: args => ({
        card: 'generic',
        title: `Create character: ${String((args.character && args.character.name) || args.id || '')}`,
      }),
      async execute(args) {
        const created = await cards.create({ id: args.id, character: args.character });
        return {
          text: `Created character card: ${created.name}  [id: ${created.id}]`,
          meta: { card: 'generic', title: `Created character: ${created.name}` },
          raw: created,
        };
      },
    }),

    defineTool({
      name: 'edit_character',
      description: 'Edit a character card safely: copies the source card into a new card and applies the patch to the copy. The source card is never modified or deleted, so a bad edit can always be rolled back by using the original. This is the only way to edit cards; there is no in-place edit and no delete tool. new_id is optional and auto-derived as <source_id>-copy-<n> when omitted; when given it must be unique. patch accepts the same writable fields as create_character.',
      parameters: {
        type: 'object',
        properties: {
          source_id: { type: 'string', description: 'Source character card id to copy.' },
          new_id: { type: 'string', description: 'Optional unique id for the copy; auto-generated when omitted.' },
          patch: { type: 'object', description: 'Writable fields to change on the copy.' },
        },
        required: ['source_id', 'patch'],
      },
      mutating: true,
      requiresApproval: true,
      presentCall: args => {
        const keys = args.patch && typeof args.patch === 'object' ? Object.keys(args.patch).join(', ') : '';
        return {
          card: 'generic',
          title: `Copy and edit character ${args.source_id}${args.new_id ? ` -> ${args.new_id}` : ''}`,
          fields: keys,
        };
      },
      async execute(args) {
        const created = await cards.edit({
          sourceId: args.source_id,
          newId: args.new_id,
          patch: args.patch,
        });
        return {
          text: `Copied ${created.sourceId} into a new card: ${created.name}  [id: ${created.id}]\nThe source card was not modified. Delete unneeded copies manually in the character library.`,
          meta: { card: 'generic', title: `Created copy: ${created.name}` },
          raw: created,
        };
      },
    }),
  ];
}

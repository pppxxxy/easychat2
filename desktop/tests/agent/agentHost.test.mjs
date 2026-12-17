import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createSessionStore } from '../../electron/agent/sessionStore.js';
import { mcpToolName, sanitizeMcpSegment } from '../../electron/agent/mcpClient.js';
import { registerAgentIpc } from '../../electron/ipc/agent.js';

test('sessionStore: write / read / list / delete and id validation', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'easychat-agent-sessions-'));
  try {
    const store = createSessionStore({ root });
    assert.deepEqual(await store.list(), []);
    await store.write('s1', { id: 's1', title: 'First', createdAt: 1, updatedAt: 2, events: [{ seq: 1 }] });
    await store.write('s2', { id: 's2', title: 'Second', createdAt: 3, updatedAt: 4, events: [] });
    const list = await store.list();
    assert.equal(list.length, 2);
    assert.equal(list[0].id, 's2');
    assert.equal(list[0].eventCount, 0);
    const read = await store.read('s1');
    assert.equal(read.title, 'First');
    assert.equal(await store.delete('s1'), true);
    assert.equal(await store.delete('s1'), false);
    await assert.rejects(() => store.read('../escape'), /INVALID_SESSION_ID/);
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test('mcp naming: server and tool segments are sanitized', () => {
  assert.equal(sanitizeMcpSegment('My Server!'), 'my_server');
  assert.equal(mcpToolName('GitHub', 'list issues'), 'mcp__github__list_issues');
});

test('registerAgentIpc: registers host handlers and executes filesystem/session/shell operations', async () => {
  const documentsRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'easychat-agent-ipc-'));
  const handlers = new Map();
  const ipcMain = { handle: (channel, handler) => handlers.set(channel, handler) };
  const dialog = {
    showOpenDialog: async () => ({ canceled: false, filePaths: [documentsRoot] }),
  };
  const host = registerAgentIpc(ipcMain, { dialog, documentsRoot, getWindow: () => null });
  try {
    for (const channel of [
      'agent:env', 'agent:pickWorkspace', 'agent:defaultWorkspace', 'agent:read', 'agent:write',
      'agent:edit', 'agent:applyPatch', 'agent:glob', 'agent:grep', 'agent:listDir', 'agent:resolvePath',
      'agent:instructions', 'agent:skills', 'agent:skillRead', 'agent:shellExec', 'agent:pythonExec',
      'agent:cancel', 'agent:jobList', 'agent:jobOutput', 'agent:jobKill', 'agent:sessionList',
      'agent:sessionRead', 'agent:sessionWrite', 'agent:sessionDelete', 'agent:mcpConnect',
      'agent:mcpCall', 'agent:mcpDisconnect',
    ]) {
      assert.ok(handlers.has(channel), `missing handler ${channel}`);
    }
    const env = await handlers.get('agent:env')();
    assert.equal(env.platform, process.platform);
    assert.equal(env.documentsRoot, documentsRoot);

    const defaultWorkspace = await handlers.get('agent:defaultWorkspace')();
    assert.ok(fs.existsSync(defaultWorkspace.path));

    const picked = await handlers.get('agent:pickWorkspace')(null, {});
    assert.equal(picked.canceled, false);
    assert.equal(picked.path, documentsRoot);

    const written = await handlers.get('agent:write')(null, {
      root: documentsRoot,
      path: 'demo.txt',
      content: 'hello\nworld\n',
    });
    assert.equal(written.path, 'demo.txt');
    const read = await handlers.get('agent:read')(null, { root: documentsRoot, path: 'demo.txt' });
    assert.equal(read.totalLines, 3);
    const edited = await handlers.get('agent:edit')(null, {
      root: documentsRoot,
      path: 'demo.txt',
      old_string: 'world',
      new_string: 'agent',
    });
    assert.equal(edited.replaced, 1);
    const glob = await handlers.get('agent:glob')(null, { root: documentsRoot, pattern: '*.txt' });
    assert.ok(glob.paths.includes('demo.txt'));
    const grep = await handlers.get('agent:grep')(null, { root: documentsRoot, pattern: 'agent' });
    assert.equal(grep.total, 1);
    const listing = await handlers.get('agent:listDir')(null, { root: documentsRoot, path: '.' });
    assert.ok(listing.entries.some(entry => entry.name === 'demo.txt'));

    const sessionSaved = await handlers.get('agent:sessionWrite')(null, {
      id: 'session-1',
      data: { id: 'session-1', title: 'Demo', events: [] },
    });
    assert.equal(sessionSaved.id, 'session-1');
    const sessionList = await handlers.get('agent:sessionList')();
    assert.equal(sessionList.length, 1);
    const sessionRead = await handlers.get('agent:sessionRead')(null, 'session-1');
    assert.equal(sessionRead.title, 'Demo');
    const deleted = await handlers.get('agent:sessionDelete')(null, 'session-1');
    assert.equal(deleted.deleted, true);

    const command = process.platform === 'win32' ? 'Write-Output ipc-ok' : 'printf ipc-ok';
    const shell = await handlers.get('agent:shellExec')(null, {
      callId: 'ipc-shell',
      root: documentsRoot,
      command,
      description: 'IPC shell test',
    });
    assert.equal(shell.exitCode, 0);
    assert.ok(shell.stdout.includes('ipc-ok'));
    const jobs = await handlers.get('agent:jobList')();
    assert.ok(Array.isArray(jobs));

    const mcp = await handlers.get('agent:mcpConnect')(null, { servers: [] });
    assert.deepEqual(mcp, { servers: [], tools: [] });
  } finally {
    host.shellHost.dispose();
    host.mcpManager.disconnect();
    await fsp.rm(documentsRoot, { recursive: true, force: true });
  }
});

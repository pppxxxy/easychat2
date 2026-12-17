// Desktop agent host IPC: workspace filesystem, shell/python, skills, sessions, MCP.
//
// The renderer agent harness is UI-side; privileged execution stays in the main process.
// This module is Electron-free apart from the injected `dialog` / `getWindow`, so tests can
// exercise the services directly.
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createMcpManager } from '../agent/mcpClient.js';
import { createSessionStore } from '../agent/sessionStore.js';
import { createShellHost } from '../agent/shellHost.js';
import { readSkill, scanSkills } from '../agent/skills.js';
import {
  applyPatch,
  editTextFile,
  globFiles,
  grepFiles,
  listDirectory,
  readTextFile,
  resolveWorkspacePath,
  workspaceInstructions,
  writeTextFile,
} from '../agent/workspaceFs.js';

export function registerAgentIpc(ipcMain, {
  dialog,
  documentsRoot,
  getWindow,
  sendEvent,
  shellHost = null,
  mcpManager = null,
  sessionStore = null,
} = {}) {
  if (!documentsRoot) throw new Error('registerAgentIpc: documentsRoot required');
  const emit = typeof sendEvent === 'function'
    ? sendEvent
    : payload => {
      const window = typeof getWindow === 'function' ? getWindow() : null;
      if (window && !window.isDestroyed()) window.webContents.send('agent:event', payload);
    };
  const host = shellHost || createShellHost({ sendEvent: emit });
  const mcp = mcpManager || createMcpManager();
  const sessions = sessionStore || createSessionStore({
    root: path.join(documentsRoot, 'agent', 'sessions'),
  });

  ipcMain.handle('agent:env', () => ({
    platform: process.platform,
    arch: process.arch,
    home: os.homedir(),
    cwd: process.cwd(),
    shell: process.platform === 'win32' ? 'powershell.exe' : '/bin/bash',
    shellLabel: process.platform === 'win32' ? 'PowerShell' : 'Bash',
    node: process.version,
    documentsRoot,
    sep: path.sep,
  }));

  ipcMain.handle('agent:pickWorkspace', async (event, options = {}) => {
    if (!dialog || typeof dialog.showOpenDialog !== 'function') {
      return { canceled: true, error: 'DIALOG_UNAVAILABLE' };
    }
    const window = typeof getWindow === 'function' ? getWindow() : null;
    const dialogOptions = {
      properties: ['openDirectory', 'createDirectory'],
      title: 'Choose agent workspace',
    };
    const defaultPath = String((options && options.defaultPath) || '').trim();
    if (defaultPath) dialogOptions.defaultPath = defaultPath;
    const result = window && !window.isDestroyed()
      ? await dialog.showOpenDialog(window, dialogOptions)
      : await dialog.showOpenDialog(dialogOptions);
    if (!result || result.canceled || !result.filePaths || !result.filePaths[0]) {
      return { canceled: true };
    }
    return { canceled: false, path: path.resolve(result.filePaths[0]) };
  });
  ipcMain.handle('agent:defaultWorkspace', async () => {
    const workspace = path.join(documentsRoot, 'agent', 'workspace');
    await fsp.mkdir(workspace, { recursive: true });
    return { path: workspace };
  });

  // ---- Filesystem ----
  ipcMain.handle('agent:read', (event, payload = {}) => readTextFile(payload.root, payload.path, {
    offset: payload.offset,
    limit: payload.limit,
    allowOutside: payload.allowOutside === true,
  }));
  ipcMain.handle('agent:write', (event, payload = {}) => writeTextFile(payload.root, payload.path, payload.content, {
    allowOutside: payload.allowOutside === true,
  }));
  ipcMain.handle('agent:edit', (event, payload = {}) => editTextFile(payload.root, payload.path, {
    oldString: payload.old_string,
    newString: payload.new_string,
    replaceAll: payload.replace_all === true,
    allowOutside: payload.allowOutside === true,
  }));
  ipcMain.handle('agent:applyPatch', (event, payload = {}) => applyPatch(payload.root, payload.input, {
    allowOutside: payload.allowOutside === true,
  }));
  ipcMain.handle('agent:glob', (event, payload = {}) => globFiles(payload.root, payload.pattern, {
    path: payload.path,
    allowOutside: payload.allowOutside === true,
  }));
  ipcMain.handle('agent:grep', (event, payload = {}) => grepFiles(payload.root, payload.pattern, {
    path: payload.path,
    include: payload.include,
    allowOutside: payload.allowOutside === true,
  }));
  ipcMain.handle('agent:listDir', (event, payload = {}) => listDirectory(payload.root, payload.path || '.', {
    allowOutside: payload.allowOutside === true,
  }));
  ipcMain.handle('agent:resolvePath', (event, payload = {}) => {
    const absolute = resolveWorkspacePath(payload.root, payload.path || '.', {
      allowOutside: payload.allowOutside === true,
    });
    return { path: absolute };
  });
  ipcMain.handle('agent:instructions', (event, payload = {}) => workspaceInstructions(payload.root));
  ipcMain.handle('agent:skills', (event, payload = {}) => scanSkills(payload.root));
  ipcMain.handle('agent:skillRead', (event, payload = {}) => readSkill(payload.root, payload.name));

  // ---- Shell / Python / Jobs ----
  ipcMain.handle('agent:shellExec', (event, payload = {}) => host.execShell(payload));
  ipcMain.handle('agent:pythonExec', (event, payload = {}) => host.execPython(payload));
  ipcMain.handle('agent:cancel', (event, callId) => ({ canceled: host.cancel(callId) }));
  ipcMain.handle('agent:jobList', () => host.jobList());
  ipcMain.handle('agent:jobOutput', (event, payload = {}) => host.jobOutput(payload.jobId, {
    wait: payload.wait === true,
    timeoutMs: payload.timeoutMs,
  }));
  ipcMain.handle('agent:jobKill', (event, payload = {}) => host.jobKill(payload.jobId, payload.reason));

  // ---- Sessions ----
  ipcMain.handle('agent:sessionList', () => sessions.list());
  ipcMain.handle('agent:sessionRead', (event, id) => sessions.read(id));
  ipcMain.handle('agent:sessionWrite', (event, payload = {}) => sessions.write(payload.id, payload.data));
  ipcMain.handle('agent:sessionDelete', async (event, id) => ({ deleted: await sessions.delete(id) }));

  // ---- MCP ----
  ipcMain.handle('agent:mcpConnect', (event, payload = {}) => mcp.connect(payload.servers));
  ipcMain.handle('agent:mcpCall', (event, payload = {}) => mcp.callTool(payload.name, payload.args));
  ipcMain.handle('agent:mcpDisconnect', () => {
    mcp.disconnect();
    return { ok: true };
  });

  return { shellHost: host, mcpManager: mcp, sessionStore: sessions };
}

// Minimal MCP (Model Context Protocol) stdio client for the desktop agent.
//
// Spawns configured servers in the main process (renderer has no child_process), performs
// the initialize handshake, lists tools and forwards tool calls. Each server is isolated:
// a failed server reports its own error and never prevents the remaining servers from
// starting.
import { spawn } from 'node:child_process';

const PROTOCOL_VERSION = '2024-11-05';
const REQUEST_TIMEOUT_MS = 30000;
const INIT_TIMEOUT_MS = 15000;

export function sanitizeMcpSegment(value) {
  const cleaned = String(value || '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
  return cleaned.slice(0, 32) || 'server';
}

export function mcpToolName(serverId, toolName) {
  return `mcp__${sanitizeMcpSegment(serverId)}__${String(toolName || '').replace(/[^A-Za-z0-9_-]/g, '_')}`;
}

class StdioMcpConnection {
  constructor({ id, name, command, args = [], env = {}, cwd = '' }) {
    this.id = id;
    this.name = name;
    this.command = command;
    this.args = Array.isArray(args) ? args.map(String) : [];
    this.env = env && typeof env === 'object' ? env : {};
    this.cwd = cwd;
    this.nextId = 1;
    this.pending = new Map();
    this.buffer = '';
    this.tools = [];
    this.child = null;
    this.exited = false;
    this.stderr = '';
  }

  async start() {
    this.child = spawn(this.command, this.args, {
      cwd: this.cwd || undefined,
      env: { ...process.env, ...this.env },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      shell: process.platform === 'win32' && /\.(cmd|bat)$/i.test(this.command),
    });
    this.child.on('error', error => this.failAll(error));
    this.child.on('exit', () => {
      this.exited = true;
      this.failAll(new Error('MCP server exited'));
    });
    this.child.stderr.on('data', chunk => {
      this.stderr = `${this.stderr}${chunk.toString('utf8')}`.slice(-4000);
    });
    this.child.stdout.on('data', chunk => this.onData(chunk.toString('utf8')));
    await this.request('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'easychat2-desktop-agent', version: '1.0.0' },
    }, INIT_TIMEOUT_MS);
    this.notify('notifications/initialized', {});
    const result = await this.request('tools/list', {}, REQUEST_TIMEOUT_MS);
    this.tools = Array.isArray(result && result.tools) ? result.tools : [];
    return this.tools;
  }

  onData(chunk) {
    this.buffer += chunk;
    let newline = this.buffer.indexOf('\n');
    while (newline >= 0) {
      const line = this.buffer.slice(0, newline).trim();
      this.buffer = this.buffer.slice(newline + 1);
      newline = this.buffer.indexOf('\n');
      if (!line) continue;
      let message;
      try {
        message = JSON.parse(line);
      } catch (error) {
        continue;
      }
      if (message && message.id !== undefined && this.pending.has(message.id)) {
        const entry = this.pending.get(message.id);
        this.pending.delete(message.id);
        clearTimeout(entry.timer);
        if (message.error) {
          entry.reject(new Error(String(message.error.message || 'MCP error')));
        } else {
          entry.resolve(message.result);
        }
      }
    }
  }

  write(message) {
    if (!this.child || this.exited) throw new Error('MCP server is not running');
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  request(method, params, timeoutMs = REQUEST_TIMEOUT_MS) {
    const id = this.nextId;
    this.nextId += 1;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP request timed out: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.write({ jsonrpc: '2.0', id, method, params });
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  notify(method, params) {
    try {
      this.write({ jsonrpc: '2.0', method, params });
    } catch (error) {}
  }

  failAll(error) {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    this.pending.clear();
  }

  async callTool(name, args) {
    return this.request('tools/call', { name, arguments: args || {} }, 120000);
  }

  close() {
    this.exited = true;
    try {
      this.child && this.child.kill();
    } catch (error) {}
  }
}

export function createMcpManager() {
  let connections = new Map();
  let toolIndex = new Map();

  const disconnect = () => {
    for (const connection of connections.values()) {
      try {
        connection.close();
      } catch (error) {}
    }
    connections = new Map();
    toolIndex = new Map();
  };

  return {
    async connect(servers) {
      disconnect();
      const list = Array.isArray(servers) ? servers : [];
      const report = [];
      const tools = [];
      for (let index = 0; index < list.length; index += 1) {
        const raw = list[index] && typeof list[index] === 'object' ? list[index] : {};
        if (raw.enabled === false) continue;
        const command = String(raw.command || '').trim();
        if (!command) continue;
        const id = String(raw.id || `server-${index + 1}`);
        const name = String(raw.name || id);
        const connection = new StdioMcpConnection({
          id,
          name,
          command,
          args: raw.args,
          env: raw.env,
          cwd: String(raw.cwd || ''),
        });
        try {
          await connection.start();
          connections.set(id, connection);
          const serverTools = connection.tools.map(tool => {
            const fullName = mcpToolName(id, tool.name);
            const schema = tool.inputSchema && typeof tool.inputSchema === 'object'
              ? tool.inputSchema
              : { type: 'object', properties: {} };
            toolIndex.set(fullName, { connection, serverId: id, serverName: name, toolName: String(tool.name) });
            return {
              name: fullName,
              serverId: id,
              serverName: name,
              toolName: String(tool.name),
              description: String(tool.description || `MCP tool ${tool.name} from ${name}`),
              parameters: schema,
              readOnlyHint: !!(tool.annotations && tool.annotations.readOnlyHint === true),
            };
          });
          tools.push(...serverTools);
          report.push({ id, name, ok: true, tools: serverTools.length });
        } catch (error) {
          try {
            connection.close();
          } catch (closeError) {}
          report.push({ id, name, ok: false, error: String((error && error.message) || error) });
        }
      }
      return { servers: report, tools };
    },
    async callTool(fullName, args) {
      const entry = toolIndex.get(String(fullName || ''));
      if (!entry) throw new Error(`Unknown MCP tool: ${fullName}`);
      const result = await entry.connection.callTool(entry.toolName, args);
      const content = Array.isArray(result && result.content) ? result.content : [];
      const text = content
        .map(part => {
          if (!part || typeof part !== 'object') return '';
          if (part.type === 'text') return String(part.text || '');
          if (part.type === 'image') return '[image]';
          if (part.type === 'resource') return String((part.resource && part.resource.text) || '[resource]');
          return `[${String(part.type || 'content')}]`;
        })
        .filter(Boolean)
        .join('\n');
      return {
        text: text || '(empty result)',
        isError: result && result.isError === true,
        raw: result,
      };
    },
    disconnect,
  };
}

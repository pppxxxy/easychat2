// Durable JSON session store for the desktop agent (documents/agent/sessions).
import fsp from 'node:fs/promises';
import path from 'node:path';

const ID_PATTERN = /^[A-Za-z0-9_-]{1,80}$/;

export function validateSessionId(id) {
  const value = String(id || '');
  if (!ID_PATTERN.test(value)) {
    throw new Error('INVALID_SESSION_ID');
  }
  return value;
}

export function createSessionStore({ root }) {
  const directory = path.resolve(String(root || ''));
  if (!root) throw new Error('session store root required');

  const fileFor = id => path.join(directory, `${validateSessionId(id)}.json`);

  return {
    directory,
    async list() {
      let names = [];
      try {
        names = await fsp.readdir(directory);
      } catch (error) {
        if (error && error.code === 'ENOENT') return [];
        throw error;
      }
      const sessions = [];
      for (const name of names) {
        if (!name.endsWith('.json')) continue;
        try {
          const raw = await fsp.readFile(path.join(directory, name), 'utf8');
          const data = JSON.parse(raw);
          if (!data || typeof data !== 'object' || !data.id) continue;
          sessions.push({
            id: String(data.id),
            title: String(data.title || ''),
            createdAt: Number(data.createdAt) || 0,
            updatedAt: Number(data.updatedAt) || 0,
            workspaceRoot: String(data.workspaceRoot || ''),
            eventCount: Array.isArray(data.events) ? data.events.length : 0,
            model: String(data.model || ''),
          });
        } catch (error) {
          // A single corrupt session file must not hide the rest.
        }
      }
      sessions.sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt);
      return sessions;
    },
    async read(id) {
      try {
        const raw = await fsp.readFile(fileFor(id), 'utf8');
        const data = JSON.parse(raw);
        return data && typeof data === 'object' ? data : null;
      } catch (error) {
        if (error && error.code === 'ENOENT') return null;
        throw error;
      }
    },
    async write(id, data) {
      const sessionId = validateSessionId(id);
      const payload = { ...(data || {}), id: sessionId };
      await fsp.mkdir(directory, { recursive: true });
      const target = fileFor(sessionId);
      const temp = `${target}.${process.pid}.${Date.now()}.tmp`;
      await fsp.writeFile(temp, JSON.stringify(payload), 'utf8');
      await fsp.rename(temp, target);
      return payload;
    },
    async delete(id) {
      try {
        await fsp.unlink(fileFor(id));
        return true;
      } catch (error) {
        if (error && error.code === 'ENOENT') return false;
        throw error;
      }
    },
  };
}

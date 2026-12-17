// Shell / Python execution host for the desktop agent (main process).
//
// Streams stdout/stderr to the renderer, supports cancellation, timeouts and background
// jobs (job_list / job_output / job_kill). Each command runs in a fresh process with the
// workspace directory as cwd; this is deliberately not a security sandbox, so the renderer
// asks for approval before executing commands.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { resolveWorkspacePath } from './workspaceFs.js';

export const SHELL_OUTPUT_LIMIT = 512 * 1024;
export const SHELL_DEFAULT_TIMEOUT_MS = 120000;
export const SHELL_MAX_TIMEOUT_MS = 600000;
export const PYTHON_DEFAULT_TIMEOUT_MS = 120000;

export function truncateTail(text, limit = SHELL_OUTPUT_LIMIT) {
  const value = String(text || '');
  if (value.length <= limit) return { text: value, truncated: false };
  return {
    text: `... (truncated ${value.length - limit} chars from head)\n${value.slice(value.length - limit)}`,
    truncated: true,
  };
}

export function shellCommandFor(platform, command) {
  if (platform === 'win32') {
    return {
      file: 'powershell.exe',
      args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command],
    };
  }
  return { file: '/bin/bash', args: ['-lc', command] };
}

export function pythonCandidates(platform) {
  if (platform === 'win32') {
    return [
      { file: 'python', prefix: [] },
      { file: 'py', prefix: ['-3'] },
      { file: 'python3', prefix: [] },
    ];
  }
  return [
    { file: 'python3', prefix: [] },
    { file: 'python', prefix: [] },
  ];
}

function killTree(child, platform) {
  if (!child || !child.pid) return;
  try {
    if (platform === 'win32') {
      const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      killer.on('error', () => {});
      return;
    }
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch (error) {
      child.kill('SIGTERM');
    }
  } catch (error) {
    try {
      child.kill();
    } catch (killError) {}
  }
}

function makeId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;
}

export function createShellHost({ sendEvent = () => {}, platform = process.platform } = {}) {
  const foreground = new Map();
  const jobs = new Map();

  const emit = payload => {
    try {
      sendEvent(payload);
    } catch (error) {}
  };

  const appendJobOutput = (job, stream, chunk) => {
    if (stream === 'stdout') {
      job.stdout += chunk;
      if (job.stdout.length > SHELL_OUTPUT_LIMIT) {
        job.stdout = job.stdout.slice(job.stdout.length - SHELL_OUTPUT_LIMIT);
        job.truncated = true;
      }
    } else {
      job.stderr += chunk;
      if (job.stderr.length > SHELL_OUTPUT_LIMIT) {
        job.stderr = job.stderr.slice(job.stderr.length - SHELL_OUTPUT_LIMIT);
        job.truncated = true;
      }
    }
    job.pending += chunk;
    if (job.pending.length > SHELL_OUTPUT_LIMIT) {
      job.pending = job.pending.slice(job.pending.length - SHELL_OUTPUT_LIMIT);
      job.truncated = true;
    }
  };

  const finishJob = (job, { exitCode = null, signal = null, error = null, aborted = false, timedOut = false } = {}) => {
    if (job.finished) return;
    job.finished = true;
    job.status = aborted ? 'killed' : (error ? 'error' : 'exited');
    job.exitCode = exitCode;
    job.signal = signal;
    job.error = error ? String((error && error.message) || error) : '';
    job.timedOut = timedOut === true;
    job.endedAt = Date.now();
    for (const waiter of job.waiters.splice(0)) {
      clearTimeout(waiter.timer);
      waiter.resolve();
    }
    emit({
      type: 'job-update',
      jobId: job.id,
      callId: job.callId,
      status: job.status,
      exitCode: job.exitCode,
      signal: job.signal,
    });
  };

  const runProcess = ({
    file,
    args,
    cwd,
    callId,
    job = null,
    timeoutMs = SHELL_DEFAULT_TIMEOUT_MS,
    env = {},
  }) => new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(file, args, {
        cwd,
        env: { ...process.env, ...env },
        windowsHide: true,
        detached: platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      reject(error);
      return;
    }
    const record = job || {
      id: callId,
      callId,
      status: 'running',
      stdout: '',
      stderr: '',
      pending: '',
      truncated: false,
      finished: false,
      waiters: [],
    };
    record.child = child;
    record.pid = child.pid;
    let stdout = record.stdout || '';
    let stderr = record.stderr || '';
    let truncated = false;
    let settled = false;
    let timedOut = false;
    let abortedFlag = false;
    let timer = null;

    record.abort = () => { abortedFlag = true; killTree(child, platform); };

    const append = (stream, chunk) => {
      const text = chunk.toString('utf8');
      if (job) {
        appendJobOutput(job, stream, text);
      } else if (stream === 'stdout') {
        stdout += text;
        if (stdout.length > SHELL_OUTPUT_LIMIT) {
          stdout = stdout.slice(stdout.length - SHELL_OUTPUT_LIMIT);
          truncated = true;
        }
      } else {
        stderr += text;
        if (stderr.length > SHELL_OUTPUT_LIMIT) {
          stderr = stderr.slice(stderr.length - SHELL_OUTPUT_LIMIT);
          truncated = true;
        }
      }
      emit({
        type: 'shell-output',
        callId,
        jobId: job ? job.id : '',
        stream,
        chunk: text,
      });
    };

    child.stdout.on('data', chunk => append('stdout', chunk));
    child.stderr.on('data', chunk => append('stderr', chunk));
    child.on('error', error => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (foreground.get(callId) === record) foreground.delete(callId);
      if (job) finishJob(job, { error });
      reject(error);
    });
    child.on('close', (code, signal) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (foreground.get(callId) === record) foreground.delete(callId);
      const result = {
        stdout: job ? job.stdout : stdout,
        stderr: job ? job.stderr : stderr,
        exitCode: typeof code === 'number' ? code : null,
        signal: signal || null,
        timedOut,
        aborted: abortedFlag,
        truncated: job ? job.truncated : truncated,
      };
      if (job) {
        finishJob(job, {
          exitCode: result.exitCode,
          signal: result.signal,
          aborted: abortedFlag,
          timedOut,
        });
        resolve({ ...result, jobId: job.id, status: job.status });
      } else {
        resolve(result);
      }
    });

    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        killTree(child, platform);
      }, timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();
    }
    if (job) jobs.set(job.id, job);
    else foreground.set(callId, record);
  });

  const resolveCwd = (root, workdir, allowOutside = false) => resolveWorkspacePath(root, workdir || '.', { allowOutside });

  return {
    async execShell({ callId, root, command, workdir = '.', timeoutMs, background = false, description = '', allowOutside = false } = {}) {
      const id = String(callId || makeId('call'));
      const text = String(command || '');
      if (!text.trim()) throw new Error('command must not be empty');
      const cwd = resolveCwd(root, workdir, allowOutside === true);
      const { file, args } = shellCommandFor(platform, text);
      const env = { EASYCHAT_AGENT: '1', EASYCHAT_WORKSPACE: String(root || '') };
      if (background === true) {
        const jobId = makeId('job');
        const job = {
          id: jobId,
          callId: id,
          kind: 'shell',
          description: String(description || text.slice(0, 80)),
          command: text,
          cwd,
          status: 'running',
          startedAt: Date.now(),
          endedAt: 0,
          exitCode: null,
          signal: null,
          stdout: '',
          stderr: '',
          pending: '',
          truncated: false,
          finished: false,
          waiters: [],
        };
        const promise = runProcess({ file, args, cwd, callId: id, job, timeoutMs: 0, env });
        promise.catch(() => {});
        return { jobId, status: 'running', description: job.description, command: text };
      }
      const limit = Math.min(
        SHELL_MAX_TIMEOUT_MS,
        Math.max(1000, Number(timeoutMs) > 0 ? Number(timeoutMs) : SHELL_DEFAULT_TIMEOUT_MS)
      );
      return runProcess({ file, args, cwd, callId: id, timeoutMs: limit, env });
    },

    async execPython({ callId, root, code, workdir = '.', timeoutMs, allowOutside = false } = {}) {
      const id = String(callId || makeId('py'));
      const cwd = resolveCwd(root, workdir, allowOutside === true);
      const scriptPath = path.join(os.tmpdir(), `easychat-agent-${id.replace(/[^A-Za-z0-9_-]/g, '_')}.py`);
      await fsp.writeFile(scriptPath, String(code || ''), 'utf8');
      const limit = Math.min(
        SHELL_MAX_TIMEOUT_MS,
        Math.max(1000, Number(timeoutMs) > 0 ? Number(timeoutMs) : PYTHON_DEFAULT_TIMEOUT_MS)
      );
      try {
        for (const candidate of pythonCandidates(platform)) {
          try {
            const result = await runProcess({
              file: candidate.file,
              args: [...candidate.prefix, '-u', scriptPath],
              cwd,
              callId: id,
              timeoutMs: limit,
              env: { PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1', EASYCHAT_AGENT: '1' },
            });
            return { ...result, interpreter: candidate.file };
          } catch (error) {
            if (error && error.code === 'ENOENT') continue;
            throw error;
          }
        }
        const error = new Error('PYTHON_UNAVAILABLE: no python interpreter found on PATH');
        error.code = 'PYTHON_UNAVAILABLE';
        throw error;
      } finally {
        fsp.unlink(scriptPath).catch(() => {});
      }
    },

    cancel(callId) {
      const id = String(callId || '');
      const record = foreground.get(id);
      if (record && typeof record.abort === 'function') {
        record.abort();
        return true;
      }
      if (jobs.has(id)) return this.jobKill(id, 'cancelled').ok;
      return false;
    },

    jobList() {
      return Array.from(jobs.values()).map(job => ({
        id: job.id,
        kind: job.kind,
        description: job.description,
        command: job.command,
        status: job.status,
        exitCode: job.exitCode,
        startedAt: job.startedAt,
        endedAt: job.endedAt,
        pid: job.pid || 0,
      }));
    },

    jobOutput(jobId, { wait = false, timeoutMs = 1000 } = {}) {
      const job = jobs.get(String(jobId || ''));
      if (!job) throw new Error(`Unknown job: ${jobId}`);
      const read = () => {
        const output = job.pending;
        job.pending = '';
        return {
          jobId: job.id,
          status: job.status,
          exitCode: job.exitCode,
          signal: job.signal,
          output,
          truncated: job.truncated,
          finished: job.finished,
        };
      };
      if (!wait || job.finished) return Promise.resolve(read());
      const limit = Math.min(30000, Math.max(100, Number(timeoutMs) || 1000));
      return new Promise(resolve => {
        const waiter = {
          resolve: () => resolve(read()),
          timer: setTimeout(() => {
            const index = job.waiters.indexOf(waiter);
            if (index >= 0) job.waiters.splice(index, 1);
            resolve(read());
          }, limit),
        };
        job.waiters.push(waiter);
      });
    },

    jobKill(jobId, reason = '') {
      const job = jobs.get(String(jobId || ''));
      if (!job) throw new Error(`Unknown job: ${jobId}`);
      if (job.finished) return { ok: false, jobId: job.id, status: job.status };
      job.killReason = String(reason || '');
      if (typeof job.abort === 'function') job.abort();
      else killTree(job.child, platform);
      const fallback = setTimeout(() => {
        if (job.finished) return;
        try {
          job.child && job.child.kill();
        } catch (error) {}
      }, 500);
      if (typeof fallback.unref === 'function') fallback.unref();
      return { ok: true, jobId: job.id, status: 'killing' };
    },

    dispose() {
      for (const record of foreground.values()) {
        try {
          killTree(record.child, platform);
        } catch (error) {}
      }
      for (const job of jobs.values()) {
        try {
          killTree(job.child, platform);
        } catch (error) {}
      }
      foreground.clear();
    },
  };
}

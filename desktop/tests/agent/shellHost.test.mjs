import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createShellHost, shellCommandFor } from '../../electron/agent/shellHost.js';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

test('shellHost: platform shell command mapping', () => {
  const win = shellCommandFor('win32', 'Get-Date');
  assert.equal(win.file, 'powershell.exe');
  assert.ok(win.args.includes('-Command'));
  const posix = shellCommandFor('linux', 'ls');
  assert.equal(posix.file, '/bin/bash');
  assert.ok(posix.args.includes('-lc'));
});

test('shellHost: foreground command streams output and returns exit code', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'easychat-agent-shell-'));
  const events = [];
  const host = createShellHost({ sendEvent: event => events.push(event) });
  try {
    const command = process.platform === 'win32' ? 'Write-Output shell-ok' : 'printf shell-ok';
    const result = await host.execShell({
      callId: 'call-1',
      root,
      command,
      description: 'Print test token',
    });
    assert.equal(result.exitCode, 0);
    assert.ok(result.stdout.includes('shell-ok'));
    assert.ok(events.some(event => event.type === 'shell-output' && event.chunk.includes('shell-ok')));
  } finally {
    host.dispose();
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test('shellHost: background jobs list / output / kill', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'easychat-agent-jobs-'));
  const host = createShellHost({});
  try {
    const command = process.platform === 'win32'
      ? 'Write-Output bg-ok; Start-Sleep -Milliseconds 80'
      : 'printf bg-ok; sleep 0.08';
    const started = await host.execShell({
      callId: 'call-bg',
      root,
      command,
      description: 'Background print',
      background: true,
    });
    assert.ok(started.jobId);
    const jobs = host.jobList();
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].status, 'running');
    const output = await host.jobOutput(started.jobId, { wait: true, timeoutMs: 5000 });
    assert.ok(output.output.includes('bg-ok'));
    assert.equal(output.status, 'exited');
    assert.equal(output.exitCode, 0);

    const longCommand = process.platform === 'win32' ? 'Start-Sleep -Seconds 5' : 'sleep 5';
    const longJob = await host.execShell({
      callId: 'call-bg-2',
      root,
      command: longCommand,
      description: 'Sleep',
      background: true,
    });
    const killed = host.jobKill(longJob.jobId, 'test');
    assert.equal(killed.ok, true);
    let after = null;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      await sleep(100);
      after = host.jobList().find(job => job.id === longJob.jobId);
      if (after && after.status !== 'running') break;
    }
    assert.notEqual(after.status, 'running');
  } finally {
    host.dispose();
    await fsp.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('shellHost: workdir outside the workspace is rejected unless allowOutside', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'easychat-agent-cwd-'));
  const host = createShellHost({});
  try {
    const command = process.platform === 'win32' ? 'Write-Output x' : 'printf x';
    await assert.rejects(
      () => host.execShell({ callId: 'c-bad-cwd', root, command, workdir: '..', description: 'bad cwd' }),
      error => error.code === 'PATH_OUTSIDE_WORKSPACE'
    );
  } finally {
    host.dispose();
    await fsp.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('shellHost: foreground timeout terminates the command', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'easychat-agent-timeout-'));
  const host = createShellHost({});
  try {
    const command = process.platform === 'win32' ? 'Start-Sleep -Seconds 5' : 'sleep 5';
    const result = await host.execShell({
      callId: 'call-timeout',
      root,
      command,
      description: 'Sleep too long',
      timeoutMs: 250,
    });
    assert.equal(result.timedOut, true);
  } finally {
    host.dispose();
    await fsp.rm(root, { recursive: true, force: true });
  }
});

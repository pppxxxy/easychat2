// Built-in execution tools: shell (pwsh on Windows / bash elsewhere), Python, background jobs.
import { defineTool } from '../toolRegistry.js';

function requireRoot(getState) {
  const root = String((getState() || {}).workspaceRoot || '');
  if (!root) throw new Error('No workspace selected. Choose a workspace folder before running commands.');
  return root;
}

function combineOutput(stdout, stderr) {
  const parts = [];
  if (stdout) parts.push(`stdout:\n${stdout}`);
  if (stderr) parts.push(`stderr:\n${stderr}`);
  return parts.join('\n');
}

function attachCancel(signal, callId, bridge) {
  if (!signal || typeof signal.addEventListener !== 'function') return () => {};
  const onAbort = () => {
    try {
      Promise.resolve(bridge.agent.cancel(callId)).catch(() => {});
    } catch (error) {}
  };
  if (signal.aborted) onAbort();
  signal.addEventListener('abort', onAbort);
  return () => signal.removeEventListener('abort', onAbort);
}

function formatExitHeader({ exitCode, timedOut, aborted, signal }) {
  const parts = [`[exit code: ${exitCode === null || exitCode === undefined ? 'unknown' : exitCode}]`];
  if (timedOut) parts.push('[timed out]');
  if (aborted) parts.push('[cancelled]');
  if (signal) parts.push(`[signal: ${signal}]`);
  return parts.join(' ');
}

export function createExecTools({ bridge, getState, env = {} }) {
  const windows = env.platform === 'win32';
  const shellName = windows ? 'pwsh' : 'bash';
  const shellDescription = windows
    ? 'Execute a PowerShell command and return its stdout/stderr. Each call runs in a fresh PowerShell process; pass workdir instead of using cd. Provide description before command in the arguments.'
    : 'Execute a bash command and return its stdout/stderr. Each call runs in a fresh bash shell; pass workdir instead of using cd. Provide description before command in the arguments.';

  return [
    defineTool({
      name: shellName,
      description: shellDescription,
      parameters: {
        type: 'object',
        properties: {
          description: {
            type: 'string',
            description: 'Clear, concise description of what this command does in active voice, 5-10 words (shown in the UI).',
          },
          command: { type: 'string', description: windows ? 'The PowerShell command to execute.' : 'The bash command to execute.' },
          timeoutMs: { type: 'number', description: 'Timeout in milliseconds. Defaults to 120000.' },
          workdir: { type: 'string', description: 'Working directory for this command. Defaults to the workspace root; relative paths resolve against it.' },
          run_in_background: { type: 'boolean', description: 'Run in the background and return a job id immediately (collect with job_output, stop with job_kill).' },
        },
        required: ['description', 'command'],
      },
      mutating: true,
      requiresApproval: true,
      timeoutMs: 130000,
      presentCall: args => ({
        card: 'terminal',
        title: String(args.description || args.command || shellName),
        command: String(args.command || ''),
        workdir: String(args.workdir || '.'),
      }),
      async execute(args, exec = {}) {
        const root = requireRoot(getState);
        const callId = String(exec.callId || `shell-${Date.now()}`);
        const detach = attachCancel(exec.signal, callId, bridge);
        try {
          const result = await bridge.agent.shellExec({
            callId,
            root,
            command: args.command,
            workdir: args.workdir || '.',
            timeoutMs: args.timeoutMs,
            background: args.run_in_background === true,
            description: args.description,
            allowOutside: getState().permission === 'full-access',
          });
          if (result && result.jobId) {
            return {
              text: `Started background job ${result.jobId}: ${args.description}`,
              meta: {
                card: 'terminal',
                title: String(args.description || 'Background command'),
                command: String(args.command || ''),
                workdir: String(args.workdir || '.'),
                jobId: result.jobId,
                background: true,
                running: true,
              },
              raw: result,
            };
          }
          const header = formatExitHeader(result);
          const output = combineOutput(result.stdout, result.stderr);
          const truncatedNote = result.truncated ? '\n[output truncated]' : '';
          return {
            text: `${header}\n${output || '(no output)'}${truncatedNote}`,
            isError: result.exitCode !== 0 || result.timedOut === true || result.aborted === true,
            meta: {
              card: 'terminal',
              title: String(args.description || shellName),
              command: String(args.command || ''),
              workdir: String(args.workdir || '.'),
              output,
              exitCode: result.exitCode,
              signal: result.signal || '',
              timedOut: result.timedOut === true,
              aborted: result.aborted === true,
              truncated: result.truncated === true,
            },
            raw: result,
          };
        } finally {
          detach();
        }
      },
    }),

    defineTool({
      name: 'run_python',
      description: 'Execute Python code in the workspace and return its real stdout/stderr. Use it for computation, data processing and verification; do not just print code without running it when the user asks for a result.',
      parameters: {
        type: 'object',
        properties: {
          code: { type: 'string', description: 'Python source code to execute.' },
          workdir: { type: 'string', description: 'Working directory. Defaults to the workspace root; relative paths resolve against it.' },
          timeoutMs: { type: 'number', description: 'Timeout in milliseconds. Defaults to 120000.' },
        },
        required: ['code'],
      },
      mutating: true,
      requiresApproval: true,
      timeoutMs: 130000,
      presentCall: args => ({
        card: 'terminal',
        title: 'Run Python',
        command: String(args.code || ''),
        workdir: String(args.workdir || '.'),
      }),
      async execute(args, exec = {}) {
        const root = requireRoot(getState);
        const callId = String(exec.callId || `py-${Date.now()}`);
        const detach = attachCancel(exec.signal, callId, bridge);
        try {
          const result = await bridge.agent.pythonExec({
            callId,
            root,
            code: args.code,
            workdir: args.workdir || '.',
            timeoutMs: args.timeoutMs,
            allowOutside: getState().permission === 'full-access',
          });
          const header = formatExitHeader(result);
          const output = combineOutput(result.stdout, result.stderr);
          return {
            text: `${header}\n${output || '(no output)'}${result.truncated ? '\n[output truncated]' : ''}`,
            isError: result.exitCode !== 0 || result.timedOut === true,
            meta: {
              card: 'terminal',
              title: 'Python',
              command: String(args.code || ''),
              workdir: String(args.workdir || '.'),
              output,
              exitCode: result.exitCode,
              timedOut: result.timedOut === true,
              interpreter: result.interpreter || '',
            },
            raw: result,
          };
        } finally {
          detach();
        }
      },
    }),

    defineTool({
      name: 'job_list',
      description: 'List background jobs (running and finished) with their ids, kinds and statuses.',
      parameters: { type: 'object', properties: {} },
      readOnly: true,
      concurrencySafe: true,
      async execute() {
        const jobs = await bridge.agent.jobList();
        const list = Array.isArray(jobs) ? jobs : [];
        const text = list.length === 0
          ? 'No background jobs.'
          : list.map(job => `${job.id} [${job.status}] ${job.description || job.command || job.kind}`).join('\n');
        return { text, meta: { card: 'jobs', jobs: list }, raw: jobs };
      },
    }),

    defineTool({
      name: 'job_output',
      description: 'Read a background job: output since the previous read, plus its status and exit code.',
      parameters: {
        type: 'object',
        properties: {
          job_id: { type: 'string', description: 'Job id returned by a tool that started background work.' },
          wait: { type: 'boolean', description: 'Block until the job finishes or the timeout expires. Defaults to false.' },
          timeout_ms: { type: 'number', description: 'Max wait in milliseconds with wait: true.' },
        },
        required: ['job_id'],
      },
      readOnly: true,
      presentCall: args => ({ card: 'jobs', title: `Job ${args.job_id}`, jobId: String(args.job_id || '') }),
      async execute(args) {
        const result = await bridge.agent.jobOutput({
          jobId: args.job_id,
          wait: args.wait === true,
          timeoutMs: args.timeout_ms,
        });
        const lines = [`status: ${result.status}`];
        if (result.exitCode !== null && result.exitCode !== undefined) lines.push(`exit code: ${result.exitCode}`);
        lines.push(result.output ? result.output : '(no new output)');
        if (result.truncated) lines.push('[output truncated]');
        return {
          text: lines.join('\n'),
          meta: {
            card: 'jobs',
            title: `Job ${result.jobId}`,
            jobId: result.jobId,
            status: result.status,
            exitCode: result.exitCode,
            output: result.output,
            truncated: result.truncated,
          },
          raw: result,
        };
      },
    }),

    defineTool({
      name: 'job_kill',
      description: 'Request cancellation of a running background job.',
      parameters: {
        type: 'object',
        properties: {
          job_id: { type: 'string', description: 'Job id returned by a tool that started background work.' },
          reason: { type: 'string', description: 'Optional short reason.' },
        },
        required: ['job_id'],
      },
      readOnly: true,
      async execute(args) {
        const result = await bridge.agent.jobKill({ jobId: args.job_id, reason: args.reason || '' });
        return {
          text: result.ok ? `Kill requested for job ${result.jobId}.` : `Job ${result.jobId} is already ${result.status}.`,
          meta: { card: 'jobs', title: `Kill job ${args.job_id}`, jobId: args.job_id, status: result.status },
          raw: result,
        };
      },
    }),
  ];
}

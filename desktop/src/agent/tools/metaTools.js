// Built-in meta tools: todo_write, ask_user_question, skill, goal tools, subagent.
import { defineTool } from '../toolRegistry.js';

const TODO_STATUSES = ['pending', 'in_progress', 'completed'];

export function createMetaTools({ getState, runtime = {} }) {
  const state = () => getState() || {};

  const recordGoal = async goal => {
    if (typeof runtime.recordGoal === 'function') await runtime.recordGoal(goal);
  };

  return [
    defineTool({
      name: 'todo_write',
      description: 'Record and update a task list to plan multi-step work and show progress; skip it for trivial single-step tasks. Add one todo per concrete step before you start. While work remains, keep the todos being worked on in_progress. Mark each todo completed as soon as it is done.',
      parameters: {
        type: 'object',
        properties: {
          todos: {
            type: 'array',
            description: 'The COMPLETE task list, replacing any previous list.',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                content: { type: 'string', description: 'What the task is — a short imperative line.' },
                status: { type: 'string', description: 'pending | in_progress | completed.', enum: TODO_STATUSES },
              },
              required: ['content', 'status'],
            },
          },
        },
        required: ['todos'],
      },
      readOnly: true,
      mutating: false,
      requiresApproval: false,
      concurrencySafe: false,
      presentCall: args => ({ card: 'todo', title: 'Update todo list', todos: Array.isArray(args.todos) ? args.todos : [] }),
      async execute(args) {
        const todos = (Array.isArray(args.todos) ? args.todos : []).map(item => ({
          content: String(item.content || '').trim(),
          status: TODO_STATUSES.includes(item.status) ? item.status : 'pending',
        })).filter(item => item.content);
        if (typeof runtime.recordTodo === 'function') await runtime.recordTodo(todos);
        const done = todos.filter(item => item.status === 'completed').length;
        return {
          text: `Updated todo list (${done}/${todos.length} completed).`,
          meta: { card: 'todo', title: 'Todo list', todos },
          raw: { todos },
        };
      },
    }),

    defineTool({
      name: 'ask_user_question',
      description: 'Ask the user a concise question when you need confirmation, a choice, or missing information before proceeding. An answer item with empty selected and no custom means the user skipped that question: continue without it, do not ask it again, and do not treat the skip as permission.',
      parameters: {
        type: 'object',
        properties: {
          questions: {
            type: 'array',
            description: 'Questions to ask the user before continuing.',
            items: {
              type: 'object',
              additionalProperties: true,
              properties: {
                id: { type: 'string', description: 'Stable id for this question; echoed in the answer.' },
                question: { type: 'string', description: 'The specific question to ask the user.' },
                header: { type: 'string', description: 'Optional short heading for the question.' },
                options: {
                  type: 'array',
                  description: 'Optional choices to show the user.',
                  items: {
                    type: 'object',
                    additionalProperties: true,
                    properties: {
                      label: { type: 'string', description: 'Short user-facing option label.' },
                      description: { type: 'string', description: 'One sentence explaining the tradeoff or impact.' },
                    },
                    required: ['label'],
                  },
                },
                multi_select: { type: 'boolean', description: 'Whether the user may select more than one option. Defaults to false.' },
              },
              required: ['id', 'question'],
            },
          },
        },
        required: ['questions'],
      },
      readOnly: true,
      mutating: false,
      requiresApproval: false,
      concurrencySafe: false,
      timeoutMs: 600000,
      presentCall: args => ({
        card: 'question',
        title: 'Waiting for the user',
        questions: Array.isArray(args.questions) ? args.questions : [],
      }),
      async execute(args, exec = {}) {
        const questions = Array.isArray(args.questions) ? args.questions : [];
        if (typeof runtime.askUser !== 'function') {
          throw new Error('ask_user_question is not available in this host');
        }
        const answers = await runtime.askUser(questions, exec);
        const text = [
          'User answers:',
          ...questions.map((question, index) => {
            const answer = Array.isArray(answers) ? answers[index] : null;
            const selected = answer && Array.isArray(answer.selected) ? answer.selected : [];
            const custom = answer && answer.custom ? String(answer.custom) : '';
            const value = selected.length > 0 ? selected.join(', ') : (custom || '(skipped)');
            return `- ${question.id}: ${value}`;
          }),
        ].join('\n');
        return {
          text,
          meta: { card: 'question', title: 'User answers', questions, answers: Array.isArray(answers) ? answers : [] },
          raw: { answers },
        };
      },
    }),

    defineTool({
      name: 'skill',
      description: 'Load the full instructions for a skill. Call it before acting on a task that names or clearly matches a skill in the session skill catalog.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'The exact skill name from the available skills list.' },
        },
        required: ['name'],
      },
      readOnly: true,
      concurrencySafe: true,
      presentCall: args => ({ card: 'generic', title: `Load skill: ${args.name}` }),
      async execute(args) {
        if (typeof runtime.loadSkill !== 'function') throw new Error('skill loading is not available');
        const skill = await runtime.loadSkill(args.name);
        const content = String((skill && skill.content) || '').trim();
        if (!content) throw new Error(`Skill "${args.name}" has no instructions`);
        return {
          text: `# Skill: ${skill.name}\nPath: ${skill.path || ''}\n\n${content}`,
          meta: { card: 'generic', title: `Skill: ${skill.name}`, path: skill.path || '' },
          raw: skill,
        };
      },
    }),

    defineTool({
      name: 'create_goal',
      description: 'Create a persisted goal that keeps this session working across automatic continuation rounds. Use it when the direct human request is a long-running objective, even if the user did not say "goal"; not for single-turn work.',
      parameters: {
        type: 'object',
        properties: {
          objective: { type: 'string', description: 'The concrete completion objective inferred from the direct human request.' },
          max_goal_rounds: { type: 'number', description: 'Optional positive integer limit on automatic continuation rounds.' },
        },
        required: ['objective'],
      },
      readOnly: true,
      mutating: false,
      requiresApproval: false,
      concurrencySafe: false,
      async execute(args) {
        const existing = state().goal;
        if (existing && existing.status === 'active') {
          throw new Error(`An active goal already exists (${existing.id}); complete or pause it before creating another.`);
        }
        const maxRounds = Math.trunc(Number(args.max_goal_rounds));
        const goal = {
          id: `goal-${Date.now().toString(36)}`,
          objective: String(args.objective || '').trim(),
          maxGoalRounds: Number.isFinite(maxRounds) && maxRounds > 0 ? Math.min(maxRounds, 50) : 0,
          revision: 1,
          status: 'active',
          createdAt: Date.now(),
        };
        await recordGoal(goal);
        return {
          text: `Created goal ${goal.id}: ${goal.objective}`,
          meta: { card: 'goal', title: 'Create goal', goal },
          raw: { goal },
        };
      },
    }),

    defineTool({
      name: 'get_goal',
      description: 'Read the current session goal, including the id and revision that update_goal requires.',
      parameters: { type: 'object', properties: {} },
      readOnly: true,
      concurrencySafe: true,
      async execute() {
        const goal = state().goal || null;
        return {
          text: goal
            ? `Goal ${goal.id} (revision ${goal.revision}, ${goal.status}): ${goal.objective}`
            : 'No goal is set for this session.',
          meta: { card: 'goal', title: 'Current goal', goal },
          raw: { goal },
        };
      },
    }),

    defineTool({
      name: 'update_goal',
      description: 'Update the current goal (edit, pause, resume, complete or blocked). Requires the exact goal_id and revision returned by get_goal.',
      parameters: {
        type: 'object',
        properties: {
          goal_id: { type: 'string', description: 'Exact id returned by get_goal.' },
          revision: { type: 'number', description: 'Exact positive revision returned by get_goal.' },
          action: { type: 'string', description: 'Goal action.', enum: ['edit', 'pause', 'resume', 'complete', 'blocked'] },
          objective: { type: 'string', description: 'Replacement objective; valid only with action edit.' },
          max_goal_rounds: { type: 'number', description: 'Replacement cap; valid only with action edit.' },
          blocked_reason: { type: 'string', description: 'Required with action blocked.' },
        },
        required: ['goal_id', 'revision', 'action'],
      },
      readOnly: true,
      mutating: false,
      requiresApproval: false,
      concurrencySafe: false,
      async execute(args) {
        const goal = state().goal;
        if (!goal) throw new Error('No goal is set for this session.');
        if (String(goal.id) !== String(args.goal_id)) throw new Error(`Unknown goal id: ${args.goal_id}`);
        if (Number(goal.revision) !== Number(args.revision)) {
          throw new Error(`Goal revision mismatch: expected ${goal.revision}, got ${args.revision}`);
        }
        const next = { ...goal, revision: Number(goal.revision) + 1, updatedAt: Date.now() };
        if (args.action === 'edit') {
          if (args.objective !== undefined) next.objective = String(args.objective || '').trim();
          if (args.max_goal_rounds !== undefined) {
            const rounds = Math.trunc(Number(args.max_goal_rounds));
            next.maxGoalRounds = Number.isFinite(rounds) && rounds > 0 ? Math.min(rounds, 50) : 0;
          }
        } else if (args.action === 'pause') {
          next.status = 'paused';
        } else if (args.action === 'resume') {
          next.status = 'active';
        } else if (args.action === 'complete') {
          next.status = 'completed';
        } else if (args.action === 'blocked') {
          next.status = 'blocked';
          next.blockedReason = String(args.blocked_reason || '').trim();
          if (!next.blockedReason) throw new Error('blocked_reason is required for action blocked');
        }
        await recordGoal(next);
        return {
          text: `Updated goal ${next.id} (${next.status}, revision ${next.revision}).`,
          meta: { card: 'goal', title: 'Update goal', goal: next },
          raw: { goal: next },
        };
      },
    }),

    defineTool({
      name: 'subagent',
      description: 'Delegate a self-contained task to a subagent (a separate agent that works in its own context) to offload focused, independent work. The subagent returns its final result, not its intermediate steps.',
      parameters: {
        type: 'object',
        properties: {
          description: { type: 'string', description: 'A short (3-5 word) description of the delegated task, for display.' },
          name: { type: 'string', description: 'Optional short name for the subagent.' },
          prompt: { type: 'string', description: 'The complete, self-contained task for the subagent. Include everything it needs.' },
        },
        required: ['description', 'prompt'],
      },
      readOnly: true,
      mutating: false,
      requiresApproval: false,
      concurrencySafe: false,
      timeoutMs: 600000,
      presentCall: args => ({
        card: 'subagent',
        title: `Subagent: ${args.description || args.name || 'delegated task'}`,
        name: String(args.name || ''),
        description: String(args.description || ''),
      }),
      async execute(args, exec = {}) {
        if (typeof runtime.spawnSubagent !== 'function') throw new Error('subagents are not available');
        const result = await runtime.spawnSubagent({
          description: String(args.description || ''),
          name: String(args.name || ''),
          prompt: String(args.prompt || ''),
          fork: false,
        }, exec);
        return {
          text: `Subagent "${result.name}" finished:\n${result.text || result.result || ''}`,
          isError: result.isError === true,
          meta: {
            card: 'subagent',
            title: `Subagent: ${args.description || result.name}`,
            name: result.name,
            description: String(args.description || ''),
            status: result.isError === true ? 'error' : 'completed',
            rounds: result.rounds || 0,
          },
          raw: result,
        };
      },
    }),

    defineTool({
      name: 'subagent_fork',
      description: 'Delegate work to a subagent that inherits the current conversation context. Use it when the delegated task depends on what has already been discussed.',
      parameters: {
        type: 'object',
        properties: {
          description: { type: 'string', description: 'A short (3-5 word) description of the delegated task, for display.' },
          name: { type: 'string', description: 'Optional short name for the subagent.' },
          prompt: { type: 'string', description: 'The task for the subagent, including what it should do with the inherited context.' },
        },
        required: ['description', 'prompt'],
      },
      readOnly: true,
      mutating: false,
      requiresApproval: false,
      concurrencySafe: false,
      timeoutMs: 600000,
      presentCall: args => ({
        card: 'subagent',
        title: `Forked subagent: ${args.description || args.name || 'delegated task'}`,
        name: String(args.name || ''),
        description: String(args.description || ''),
        fork: true,
      }),
      async execute(args, exec = {}) {
        if (typeof runtime.spawnSubagent !== 'function') throw new Error('subagents are not available');
        const result = await runtime.spawnSubagent({
          description: String(args.description || ''),
          name: String(args.name || ''),
          prompt: String(args.prompt || ''),
          fork: true,
        }, exec);
        return {
          text: `Forked subagent "${result.name}" finished:\n${result.text || result.result || ''}`,
          isError: result.isError === true,
          meta: {
            card: 'subagent',
            title: `Forked subagent: ${args.description || result.name}`,
            name: result.name,
            description: String(args.description || ''),
            status: result.isError === true ? 'error' : 'completed',
            fork: true,
            rounds: result.rounds || 0,
          },
          raw: result,
        };
      },
    }),
  ];
}

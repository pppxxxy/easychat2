// Built-in filesystem tools (read / write / edit / apply_patch / glob / grep).
import { defineTool } from '../toolRegistry.js';

function requireRoot(getState) {
  const root = String((getState() || {}).workspaceRoot || '');
  if (!root) throw new Error('No workspace selected. Choose a workspace folder before using file tools.');
  return root;
}

function allowOutside(getState) {
  return (getState() || {}).permission === 'full-access';
}

function formatNumberedLines(lines, totalLines, startLine, endLine, truncated) {
  const body = (Array.isArray(lines) ? lines : [])
    .map(line => `${String(line.number).padStart(5, ' ')}| ${line.text}`)
    .join('\n');
  const header = truncated
    ? `Showing lines ${startLine}-${endLine} of ${totalLines}`
    : `File has ${totalLines} line(s)`;
  return `${header}\n${body}`;
}

export function createFsTools({ bridge, getState }) {
  return [
    defineTool({
      name: 'read',
      description: 'Read a UTF-8 text file and return line-numbered content.',
      parameters: {
        type: 'object',
        properties: {
          file_path: { type: 'string', description: 'Path to read, relative to the workspace or absolute.' },
          offset: { type: 'number', description: '1-based first line to return. Defaults to 1.' },
          limit: { type: 'number', description: 'Maximum number of lines to return. Defaults to 2000.' },
        },
        required: ['file_path'],
      },
      readOnly: true,
      concurrencySafe: true,
      presentCall: args => ({
        card: 'read',
        title: `Read ${args.file_path}`,
        path: String(args.file_path || ''),
        offset: Number(args.offset) || 1,
      }),
      async execute(args) {
        const root = requireRoot(getState);
        const result = await bridge.agent.read({
          root,
          path: args.file_path,
          offset: args.offset,
          limit: args.limit,
          allowOutside: allowOutside(getState),
        });
        const meta = {
          card: 'read',
          title: `Read ${result.path}`,
          path: result.path,
          offset: result.startLine,
          lines: result.lines,
          totalLines: result.totalLines,
          truncated: result.truncated,
        };
        return {
          text: formatNumberedLines(result.lines, result.totalLines, result.startLine, result.endLine, result.truncated),
          meta,
          raw: result,
        };
      },
    }),

    defineTool({
      name: 'write',
      description: 'Create or fully replace a UTF-8 text file.',
      parameters: {
        type: 'object',
        properties: {
          file_path: { type: 'string', description: 'Path to write, relative to the workspace or absolute.' },
          content: { type: 'string', description: 'Full UTF-8 text content to write.' },
        },
        required: ['file_path', 'content'],
      },
      mutating: true,
      requiresApproval: true,
      presentCall: args => ({
        card: 'diff',
        title: `Write ${args.file_path}`,
        diffs: [{ path: String(args.file_path || ''), oldText: null, newText: String(args.content || '') }],
      }),
      async execute(args) {
        const root = requireRoot(getState);
        const result = await bridge.agent.write({
          root,
          path: args.file_path,
          content: args.content,
          allowOutside: allowOutside(getState),
        });
        const meta = {
          card: 'diff',
          title: `${result.created ? 'Create' : 'Write'} ${result.path}`,
          diffs: [{ path: result.path, oldText: result.before, newText: result.after }],
        };
        return {
          text: `${result.created ? 'Created' : 'Updated'} file ${result.path} (${result.bytes} bytes).`,
          meta,
          raw: result,
        };
      },
    }),

    defineTool({
      name: 'edit',
      description: 'Edit an existing UTF-8 text file by replacing literal text.',
      parameters: {
        type: 'object',
        properties: {
          file_path: { type: 'string', description: 'Path to edit, relative to the workspace or absolute.' },
          old_string: { type: 'string', description: 'Literal text to replace.' },
          new_string: { type: 'string', description: 'Literal replacement text. Use an empty string to delete the match.' },
          replace_all: { type: 'boolean', description: 'Replace all matches. Defaults to false; when false, old_string must appear exactly once.' },
        },
        required: ['file_path', 'old_string', 'new_string'],
      },
      mutating: true,
      requiresApproval: true,
      presentCall: args => ({
        card: 'diff',
        title: `Edit ${args.file_path}`,
        diffs: [{ path: String(args.file_path || ''), oldText: String(args.old_string || ''), newText: String(args.new_string || '') }],
      }),
      async execute(args) {
        const root = requireRoot(getState);
        const result = await bridge.agent.edit({
          root,
          path: args.file_path,
          old_string: args.old_string,
          new_string: args.new_string,
          replace_all: args.replace_all === true,
          allowOutside: allowOutside(getState),
        });
        const meta = {
          card: 'diff',
          title: `Edit ${result.path}`,
          diffs: [{ path: result.path, oldText: result.before, newText: result.after }],
        };
        return {
          text: `Replaced ${result.replaced} occurrence(s) in ${result.path}.`,
          meta,
          raw: result,
        };
      },
    }),

    defineTool({
      name: 'apply_patch',
      description: 'Create, update, delete, or move UTF-8 text files with one patch; prefer it over multiple edit calls when a change spans several files or separated regions.',
      parameters: {
        type: 'object',
        properties: {
          input: {
            type: 'string',
            description: 'Patch text: start with *** Begin Patch and end with *** End Patch. Use *** Add File: path with + lines; *** Update File: path, optionally followed by *** Move to: path, with @@ or @@ context and space-prefixed context, + added, or - removed lines; *** End of File anchors the last hunk to the file end. Use *** Delete File: path to delete. Paths are relative to the workspace root.',
          },
        },
        required: ['input'],
      },
      mutating: true,
      requiresApproval: true,
      presentCall: () => ({ card: 'diff', title: 'Apply patch', diffs: [] }),
      async execute(args) {
        const root = requireRoot(getState);
        const result = await bridge.agent.applyPatch({
          root,
          input: args.input,
          allowOutside: allowOutside(getState),
        });
        const diffs = result.changes.map(change => ({
          path: change.path,
          oldText: change.before,
          newText: change.after,
        }));
        return {
          text: `Applied patch:\n${result.summary}`,
          meta: { card: 'diff', title: 'Applied patch', diffs },
          raw: result,
        };
      },
    }),

    defineTool({
      name: 'glob',
      description: 'Find files whose paths match a glob pattern, including hidden files. Returns up to 100 paths in modification-time order.',
      parameters: {
        type: 'object',
        properties: {
          pattern: { type: 'string', description: 'Glob pattern to match file paths against (e.g. "**/*.ts", "src/**/*.test.js"). A pattern with no "/" matches the basename at any depth.' },
          path: { type: 'string', description: 'Directory to search in. Defaults to the workspace root; relative paths resolve against it.' },
        },
        required: ['pattern'],
      },
      readOnly: true,
      concurrencySafe: true,
      presentCall: args => ({
        card: 'search',
        title: `Find files: ${args.pattern}`,
        shape: 'paths',
        pending: true,
      }),
      async execute(args) {
        const root = requireRoot(getState);
        const result = await bridge.agent.glob({
          root,
          pattern: args.pattern,
          path: args.path || '.',
          allowOutside: allowOutside(getState),
        });
        const lines = result.paths.length > 0 ? result.paths.join('\n') : `No files matched "${result.pattern}".`;
        const footer = result.truncated
          ? `\n\n(${result.paths.length} of ${result.total} matches shown; narrow the pattern or path for more.)`
          : '';
        return {
          text: `${lines}${footer}`,
          meta: {
            card: 'search',
            shape: 'paths',
            title: `Find files: ${result.pattern}`,
            paths: result.paths,
            total: result.total,
            truncated: result.truncated,
          },
          raw: result,
        };
      },
    }),

    defineTool({
      name: 'grep',
      description: 'Search file contents with a regular expression. Returns matching lines with line numbers, grouped by file, up to 250 matches.',
      parameters: {
        type: 'object',
        properties: {
          pattern: { type: 'string', description: 'Regular expression to search for.' },
          path: { type: 'string', description: 'File or directory to search. Defaults to the workspace root; relative paths resolve against it.' },
          include: { type: 'string', description: 'One glob filter for which files to search (e.g. "*.ts", "*.{js,jsx}").' },
        },
        required: ['pattern'],
      },
      readOnly: true,
      concurrencySafe: true,
      presentCall: args => ({
        card: 'search',
        title: `Search: ${args.pattern}`,
        shape: 'matches',
        pending: true,
      }),
      async execute(args) {
        const root = requireRoot(getState);
        const result = await bridge.agent.grep({
          root,
          pattern: args.pattern,
          path: args.path || '.',
          include: args.include || '',
          allowOutside: allowOutside(getState),
        });
        const text = result.matches.length > 0
          ? result.text
          : `No matches found for "${result.pattern}".`;
        const footer = result.truncated
          ? `\n\n(${result.matches.length} of ${result.total} matches shown; refine the pattern or path.)`
          : '';
        return {
          text: `${text}${footer}`,
          meta: {
            card: 'search',
            shape: 'matches',
            title: `Search: ${result.pattern}`,
            matches: result.matches,
            total: result.total,
            truncated: result.truncated,
          },
          raw: result,
        };
      },
    }),
  ];
}

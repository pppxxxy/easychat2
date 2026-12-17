// Agent workspace filesystem primitives (main process).
//
// Pure Node (no Electron import) so desktop tests can exercise the exact same code.
// Every path is resolved against a session workspace root; escapes are rejected unless
// the caller explicitly runs in full-access mode. Model-facing results stay plain JSON
// so the renderer can project them into DSH-style read / diff / search cards.
import fsp from 'node:fs/promises';
import path from 'node:path';

import { isInside } from '../paths.js';

export const READ_DEFAULT_LIMIT = 2000;
export const READ_MAX_BYTES = 4 * 1024 * 1024;
export const GREP_MAX_MATCHES = 250;
export const GLOB_MAX_RESULTS = 100;
export const GLOB_MAX_VISITS = 40000;

export class AgentPathError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'AgentPathError';
    this.code = code || 'PATH_ERROR';
  }
}

export function normalizeRoot(root) {
  const value = String(root || '').trim();
  if (!value || !path.isAbsolute(value)) {
    throw new AgentPathError('Workspace root must be an absolute path', 'INVALID_WORKSPACE_ROOT');
  }
  return path.resolve(value);
}

export function resolveWorkspacePath(root, inputPath = '.', { allowOutside = false } = {}) {
  const base = normalizeRoot(root);
  const raw = String(inputPath === undefined || inputPath === null || inputPath === '' ? '.' : inputPath);
  const resolved = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(base, raw);
  if (!allowOutside && !isInside(base, resolved)) {
    throw new AgentPathError('PATH_OUTSIDE_WORKSPACE: path is outside the workspace', 'PATH_OUTSIDE_WORKSPACE');
  }
  return resolved;
}

export function relativeToRoot(root, absolutePath) {
  const base = normalizeRoot(root);
  const rel = path.relative(base, absolutePath);
  return (rel || '.').split(path.sep).join('/');
}

function isBinaryBuffer(buffer) {
  const sample = buffer.subarray(0, Math.min(buffer.length, 8192));
  return sample.includes(0);
}

async function readMaybeText(filePath, maxBytes = READ_MAX_BYTES) {
  const stat = await fsp.stat(filePath);
  if (!stat.isFile()) {
    throw new AgentPathError('Not a regular file', 'NOT_A_FILE');
  }
  if (stat.size > maxBytes) {
    throw new AgentPathError(`File is too large (${stat.size} bytes > ${maxBytes})`, 'FILE_TOO_LARGE');
  }
  const buffer = await fsp.readFile(filePath);
  if (isBinaryBuffer(buffer)) {
    throw new AgentPathError('Binary file cannot be read as text', 'BINARY_FILE');
  }
  return { stat, text: buffer.toString('utf8') };
}

export async function readTextFile(root, filePath, {
  offset = 1,
  limit = READ_DEFAULT_LIMIT,
  allowOutside = false,
} = {}) {
  const absolute = resolveWorkspacePath(root, filePath, { allowOutside });
  const { stat, text } = await readMaybeText(absolute);
  const allLines = text.split(/\r?\n/);
  // Trailing newline creates a synthetic empty last line; keep line count stable for editors.
  const totalLines = allLines.length;
  const startLine = Math.max(1, Math.floor(Number(offset) || 1));
  const maxLines = Math.max(1, Math.floor(Number(limit) || READ_DEFAULT_LIMIT));
  const endLine = Math.min(totalLines, startLine + maxLines - 1);
  const lines = [];
  for (let number = startLine; number <= endLine; number += 1) {
    lines.push({ number, text: allLines[number - 1] });
  }
  return {
    path: relativeToRoot(root, absolute),
    absolutePath: absolute,
    totalLines,
    startLine,
    endLine,
    lines,
    truncated: endLine < totalLines,
    size: stat.size,
    mtimeMs: stat.mtimeMs,
  };
}

export async function writeTextFile(root, filePath, content, { allowOutside = false } = {}) {
  const absolute = resolveWorkspacePath(root, filePath, { allowOutside });
  let before = null;
  try {
    const existing = await readMaybeText(absolute);
    before = existing.text;
  } catch (error) {
    if (!error || (error.code !== 'ENOENT' && error.code !== 'ENOTDIR')) {
      // Existing binary/large files are still overwritten; only record diff when text is readable.
      before = null;
    }
  }
  await fsp.mkdir(path.dirname(absolute), { recursive: true });
  const text = String(content === undefined || content === null ? '' : content);
  await fsp.writeFile(absolute, text, 'utf8');
  return {
    path: relativeToRoot(root, absolute),
    absolutePath: absolute,
    created: before === null,
    bytes: Buffer.byteLength(text, 'utf8'),
    before,
    after: text,
  };
}

export async function editTextFile(root, filePath, {
  oldString,
  newString,
  replaceAll = false,
  allowOutside = false,
} = {}) {
  const absolute = resolveWorkspacePath(root, filePath, { allowOutside });
  const oldValue = String(oldString === undefined || oldString === null ? '' : oldString);
  const newValue = String(newString === undefined || newString === null ? '' : newString);
  if (!oldValue) {
    throw new AgentPathError('old_string must not be empty', 'EMPTY_OLD_STRING');
  }
  const { text } = await readMaybeText(absolute);
  const occurrences = text.split(oldValue).length - 1;
  if (occurrences === 0) {
    throw new AgentPathError('old_string was not found in the file', 'OLD_STRING_NOT_FOUND');
  }
  if (occurrences > 1 && replaceAll !== true) {
    throw new AgentPathError(
      `old_string appears ${occurrences} times; provide more context or set replace_all=true`,
      'OLD_STRING_NOT_UNIQUE'
    );
  }
  const after = replaceAll === true
    ? text.split(oldValue).join(newValue)
    : text.replace(oldValue, () => newValue);
  await fsp.writeFile(absolute, after, 'utf8');
  return {
    path: relativeToRoot(root, absolute),
    absolutePath: absolute,
    replaced: replaceAll === true ? occurrences : 1,
    before: text,
    after,
  };
}

// ---- apply_patch (DSH / Codex patch format) ----

function parsePatchSections(input) {
  const rawLines = String(input || '').split(/\r?\n/);
  let index = 0;
  while (index < rawLines.length && rawLines[index].trim() === '') index += 1;
  if (rawLines[index]?.trim() !== '*** Begin Patch') {
    throw new AgentPathError('Patch must start with "*** Begin Patch"', 'INVALID_PATCH');
  }
  index += 1;
  const sections = [];
  let current = null;
  const finish = () => {
    if (current) sections.push(current);
    current = null;
  };
  for (; index < rawLines.length; index += 1) {
    const line = rawLines[index];
    if (line.trim() === '*** End Patch') {
      finish();
      return sections;
    }
    const addMatch = line.match(/^\*\*\* Add File:\s*(.+?)\s*$/);
    if (addMatch) {
      finish();
      current = { type: 'add', path: addMatch[1], lines: [] };
      continue;
    }
    const deleteMatch = line.match(/^\*\*\* Delete File:\s*(.+?)\s*$/);
    if (deleteMatch) {
      finish();
      current = { type: 'delete', path: deleteMatch[1] };
      continue;
    }
    const updateMatch = line.match(/^\*\*\* Update File:\s*(.+?)\s*$/);
    if (updateMatch) {
      finish();
      current = { type: 'update', path: updateMatch[1], moveTo: '', hunks: [], lines: [] };
      continue;
    }
    const moveMatch = line.match(/^\*\*\* Move to:\s*(.+?)\s*$/);
    if (moveMatch && current && current.type === 'update') {
      current.moveTo = moveMatch[1];
      continue;
    }
    if (!current) {
      if (line.trim() === '') continue;
      throw new AgentPathError('Patch content appears before a file header', 'INVALID_PATCH');
    }
    if (current.type === 'add') {
      if (line.startsWith('+')) current.lines.push(line.slice(1));
      else if (line === '') current.lines.push('');
      else throw new AgentPathError('Add File lines must start with "+"', 'INVALID_PATCH');
      continue;
    }
    if (current.type === 'update') {
      current.lines.push(line);
    }
  }
  throw new AgentPathError('Patch is missing "*** End Patch"', 'INVALID_PATCH');
}

function parseUpdateHunks(lines) {
  const hunks = [];
  let current = null;
  let anchorEnd = false;
  const flush = () => {
    if (current) {
      current.endOfFile = anchorEnd;
      hunks.push(current);
    }
    current = null;
    anchorEnd = false;
  };
  for (const line of lines) {
    if (line.startsWith('@@')) {
      flush();
      current = { oldLines: [], newLines: [] };
      continue;
    }
    if (line === '*** End of File') {
      anchorEnd = true;
      continue;
    }
    if (!current) current = { oldLines: [], newLines: [] };
    if (line.startsWith(' ')) {
      current.oldLines.push(line.slice(1));
      current.newLines.push(line.slice(1));
    } else if (line.startsWith('-')) {
      current.oldLines.push(line.slice(1));
    } else if (line.startsWith('+')) {
      current.newLines.push(line.slice(1));
    } else if (line === '') {
      current.oldLines.push('');
      current.newLines.push('');
    } else {
      throw new AgentPathError('Unsupported patch line', 'INVALID_PATCH');
    }
  }
  flush();
  return hunks;
}

function findHunkStart(content, oldBlock, fromIndex, anchorEnd) {
  if (!oldBlock) {
    return anchorEnd ? content.length : fromIndex;
  }
  if (anchorEnd) {
    const end = content.length;
    if (oldBlock.length === 0) return end;
    if (content.endsWith(oldBlock)) {
      const start = content.length - oldBlock.length;
      return start >= fromIndex ? start : -1;
    }
    return -1;
  }
  const found = content.indexOf(oldBlock, fromIndex);
  return found >= 0 ? found : -1;
}

export async function applyPatch(root, patchText, { allowOutside = false } = {}) {
  const sections = parsePatchSections(patchText);
  if (sections.length === 0) {
    throw new AgentPathError('Patch contains no file operations', 'EMPTY_PATCH');
  }
  const changes = [];
  for (const section of sections) {
    if (section.type === 'add') {
      const content = section.lines.join('\n') + (section.lines.length > 0 ? '\n' : '');
      const written = await writeTextFile(root, section.path, content, { allowOutside });
      changes.push({ path: written.path, action: 'add', before: null, after: content });
      continue;
    }
    if (section.type === 'delete') {
      const absolute = resolveWorkspacePath(root, section.path, { allowOutside });
      const { text } = await readMaybeText(absolute);
      await fsp.unlink(absolute);
      changes.push({ path: relativeToRoot(root, absolute), action: 'delete', before: text, after: null });
      continue;
    }
    const absolute = resolveWorkspacePath(root, section.path, { allowOutside });
    const { text } = await readMaybeText(absolute);
    const hunks = parseUpdateHunks(section.lines);
    let next = text;
    let cursor = 0;
    for (const hunk of hunks) {
      const oldBlock = hunk.oldLines.join('\n');
      const newBlock = hunk.newLines.join('\n');
      const start = findHunkStart(next, oldBlock, cursor, hunk.endOfFile === true);
      if (start < 0) {
        throw new AgentPathError(`Patch hunk did not match in ${section.path}`, 'PATCH_HUNK_MISMATCH');
      }
      next = next.slice(0, start) + newBlock + next.slice(start + oldBlock.length);
      cursor = start + newBlock.length;
    }
    let targetPath = absolute;
    let relativePath = relativeToRoot(root, absolute);
    if (section.moveTo) {
      targetPath = resolveWorkspacePath(root, section.moveTo, { allowOutside });
      relativePath = relativeToRoot(root, targetPath);
      await fsp.mkdir(path.dirname(targetPath), { recursive: true });
    }
    await fsp.writeFile(targetPath, next, 'utf8');
    if (section.moveTo && targetPath !== absolute) {
      await fsp.unlink(absolute);
    }
    changes.push({
      path: relativePath,
      action: section.moveTo ? 'move' : 'update',
      from: section.moveTo ? relativeToRoot(root, absolute) : undefined,
      before: text,
      after: next,
    });
  }
  return {
    changes,
    summary: changes.map(item => `${item.action} ${item.path}`).join('\n'),
  };
}

// ---- glob / grep ----

function escapeRegexChar(ch) {
  return /[\\^$.*+?()[\]{}|]/.test(ch) ? `\\${ch}` : ch;
}

function globFragment(pattern) {
  let out = '';
  for (let index = 0; index < pattern.length; index += 1) {
    const ch = pattern[index];
    if (ch === '*') {
      if (pattern[index + 1] === '*') {
        if (pattern[index + 2] === '/') {
          out += '(?:.*/)?';
          index += 2;
        } else {
          out += '.*';
          index += 1;
        }
      } else {
        out += '[^/]*';
      }
    } else if (ch === '?') {
      out += '[^/]';
    } else if (ch === '{') {
      const close = pattern.indexOf('}', index + 1);
      if (close < 0) {
        out += '\\{';
      } else {
        const inner = pattern.slice(index + 1, close);
        const parts = inner.split(',').map(part => globFragment(part));
        out += `(?:${parts.join('|')})`;
        index = close;
      }
    } else {
      out += escapeRegexChar(ch);
    }
  }
  return out;
}

export function globToRegExp(pattern) {
  let source = String(pattern || '').replace(/\\/g, '/').trim();
  if (source.startsWith('./')) source = source.slice(2);
  const anchored = source.includes('/');
  const body = globFragment(source);
  return new RegExp(anchored ? `^${body}$` : `(?:^|/)${body}$`);
}

export function matchGlob(pattern, relativePath) {
  const value = String(relativePath || '').split(path.sep).join('/');
  try {
    return globToRegExp(pattern).test(value);
  } catch (error) {
    return false;
  }
}

async function walkFiles(startDir, { maxVisits = GLOB_MAX_VISITS } = {}) {
  const files = [];
  let visits = 0;
  let truncated = false;
  const stack = [startDir];
  while (stack.length > 0) {
    const dir = stack.pop();
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch (error) {
      continue;
    }
    for (const entry of entries) {
      visits += 1;
      if (visits > maxVisits) {
        truncated = true;
        return { files, truncated, visits };
      }
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        files.push(full);
      }
    }
  }
  return { files, truncated, visits };
}

export async function globFiles(root, pattern, {
  path: searchPath = '.',
  allowOutside = false,
} = {}) {
  const base = resolveWorkspacePath(root, searchPath, { allowOutside });
  let stat;
  try {
    stat = await fsp.stat(base);
  } catch (error) {
    throw new AgentPathError(`Search path does not exist: ${searchPath}`, 'SEARCH_PATH_MISSING');
  }
  if (!stat.isDirectory()) {
    throw new AgentPathError('glob path must be a directory', 'NOT_A_DIRECTORY');
  }
  const matcher = globToRegExp(pattern);
  const { files, truncated } = await walkFiles(base);
  const matched = [];
  for (const file of files) {
    const relFromBase = path.relative(base, file).split(path.sep).join('/');
    const relFromRoot = relativeToRoot(root, file);
    if (!matcher.test(relFromBase) && !matcher.test(relFromRoot)) continue;
    let fileStat = null;
    try {
      fileStat = await fsp.stat(file);
    } catch (error) {}
    matched.push({ path: relFromRoot, absolutePath: file, mtimeMs: fileStat ? fileStat.mtimeMs : 0 });
  }
  matched.sort((a, b) => b.mtimeMs - a.mtimeMs || a.path.localeCompare(b.path));
  const limited = matched.slice(0, GLOB_MAX_RESULTS).map(item => item.path);
  return {
    pattern,
    path: relativeToRoot(root, base),
    paths: limited,
    total: matched.length,
    truncated: truncated || matched.length > limited.length,
  };
}

export async function grepFiles(root, pattern, {
  path: searchPath = '.',
  include = '',
  allowOutside = false,
} = {}) {
  let matcher;
  try {
    matcher = new RegExp(String(pattern || ''));
  } catch (error) {
    throw new AgentPathError(`Invalid regular expression: ${error.message}`, 'INVALID_REGEX');
  }
  const base = resolveWorkspacePath(root, searchPath, { allowOutside });
  let stat;
  try {
    stat = await fsp.stat(base);
  } catch (error) {
    throw new AgentPathError(`Search path does not exist: ${searchPath}`, 'SEARCH_PATH_MISSING');
  }
  const files = [];
  if (stat.isFile()) {
    files.push(base);
  } else {
    const walked = await walkFiles(base);
    files.push(...walked.files);
  }
  const matches = [];
  let total = 0;
  let truncated = false;
  let filesScanned = 0;
  for (const file of files) {
    if (matches.length >= GREP_MAX_MATCHES) {
      truncated = true;
      break;
    }
    const rel = relativeToRoot(root, file);
    if (include) {
      const includeAnchored = String(include).includes('/');
      if (!matchGlob(include, includeAnchored ? rel : path.basename(file))) continue;
    }
    let buffer;
    try {
      const fileStat = await fsp.stat(file);
      if (fileStat.size > 2 * 1024 * 1024) continue;
      buffer = await fsp.readFile(file);
    } catch (error) {
      continue;
    }
    if (isBinaryBuffer(buffer)) continue;
    filesScanned += 1;
    const lines = buffer.toString('utf8').split(/\r?\n/);
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      matcher.lastIndex = 0;
      if (!matcher.test(line)) continue;
      total += 1;
      if (matches.length < GREP_MAX_MATCHES) {
        matches.push({ path: rel, line: index + 1, text: line.slice(0, 400) });
      } else {
        truncated = true;
      }
    }
  }
  const grouped = [];
  let currentPath = '';
  for (const match of matches) {
    if (match.path !== currentPath) {
      currentPath = match.path;
      grouped.push(`${match.path}:`);
    }
    grouped.push(`  ${match.line}: ${match.text}`);
  }
  return {
    pattern,
    path: relativeToRoot(root, base),
    matches,
    total,
    truncated: truncated || total > matches.length,
    filesScanned,
    text: grouped.join('\n'),
  };
}

export async function listDirectory(root, dirPath = '.', { allowOutside = false } = {}) {
  const base = resolveWorkspacePath(root, dirPath, { allowOutside });
  const entries = await fsp.readdir(base, { withFileTypes: true });
  const items = [];
  for (const entry of entries) {
    const full = path.join(base, entry.name);
    let size = 0;
    let mtimeMs = 0;
    try {
      const fileStat = await fsp.stat(full);
      size = fileStat.size;
      mtimeMs = fileStat.mtimeMs;
    } catch (error) {}
    items.push({
      name: entry.name,
      path: relativeToRoot(root, full),
      type: entry.isDirectory() ? 'dir' : (entry.isFile() ? 'file' : 'other'),
      size,
      mtimeMs,
    });
  }
  items.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : (a.type === 'dir' ? -1 : 1)));
  return { path: relativeToRoot(root, base), entries: items };
}

export async function workspaceInstructions(root) {
  const base = normalizeRoot(root);
  const candidates = ['AGENTS.md', 'CLAUDE.md', path.join('.agents', 'AGENTS.md')];
  const chunks = [];
  for (const relative of candidates) {
    const full = path.join(base, relative);
    try {
      const stat = await fsp.stat(full);
      if (!stat.isFile() || stat.size > 256 * 1024) continue;
      const text = await fsp.readFile(full, 'utf8');
      if (text.trim()) chunks.push(`# ${relative.split(path.sep).join('/')}\n${text.trim()}`);
    } catch (error) {}
  }
  return chunks.join('\n\n').slice(0, 24000);
}

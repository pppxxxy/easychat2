// Skill discovery for the desktop agent (SKILL.md progressive disclosure).
//
// Mirrors the DSH skill idea: the system prompt only lists name + description, and the
// model loads full instructions on demand through the `skill` tool. Both DSH-style
// folders and EasyChat2's `.easychat/skills` convention are scanned.
import fsp from 'node:fs/promises';
import path from 'node:path';

export const SKILL_ROOTS = [
  '.agents/skills',
  '.claude/skills',
  '.dsh/skills',
  '.easychat/skills',
  'skills',
];
export const SKILL_FILE = 'SKILL.md';
export const SKILL_DESCRIPTION_MAX = 240;
export const SKILL_CATALOG_MAX = 24;

export function parseSkillFrontmatter(text) {
  const source = String(text || '');
  const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  const meta = {};
  let body = source;
  if (match) {
    body = source.slice(match[0].length);
    for (const rawLine of match[1].split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const colon = line.indexOf(':');
      if (colon <= 0) continue;
      const key = line.slice(0, colon).trim().toLowerCase();
      let value = line.slice(colon + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      meta[key] = value;
    }
  }
  const firstLine = body.split(/\r?\n/).map(line => line.trim())
    .find(line => line && !line.startsWith('#') && !line.startsWith('>')) || '';
  const allowedTools = String(meta['allowed-tools'] || '')
    .split(',')
    .map(item => item.trim())
    .filter(Boolean);
  return {
    meta,
    body,
    description: String(meta.description || firstLine).trim().slice(0, SKILL_DESCRIPTION_MAX),
    allowedTools,
  };
}

export async function scanSkills(root) {
  const base = path.resolve(String(root || '.'));
  const found = [];
  const seen = new Set();
  for (const relativeRoot of SKILL_ROOTS) {
    const directory = path.join(base, relativeRoot);
    let entries;
    try {
      entries = await fsp.readdir(directory, { withFileTypes: true });
    } catch (error) {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const skillFile = path.join(directory, entry.name, SKILL_FILE);
      let text;
      try {
        const stat = await fsp.stat(skillFile);
        if (!stat.isFile() || stat.size > 512 * 1024) continue;
        text = await fsp.readFile(skillFile, 'utf8');
      } catch (error) {
        continue;
      }
      const parsed = parseSkillFrontmatter(text);
      const name = String(parsed.meta.name || entry.name).trim();
      if (!name || seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      found.push({
        name,
        description: parsed.description,
        allowedTools: parsed.allowedTools,
        root: relativeRoot,
        dirName: entry.name,
        path: path.relative(base, skillFile).split(path.sep).join('/'),
        absolutePath: skillFile,
      });
    }
  }
  found.sort((a, b) => a.name.localeCompare(b.name));
  return found;
}

export async function readSkill(root, name) {
  const skills = await scanSkills(root);
  const wanted = String(name || '').trim().toLowerCase();
  const found = skills.find(item => item.name.toLowerCase() === wanted || item.dirName.toLowerCase() === wanted);
  if (!found) {
    throw new Error(`Unknown skill: ${name}`);
  }
  const text = await fsp.readFile(found.absolutePath, 'utf8');
  return { ...found, content: text };
}

export function skillCatalogPrompt(skills) {
  const list = Array.isArray(skills) ? skills : [];
  if (list.length === 0) return '';
  const shown = list.slice(0, SKILL_CATALOG_MAX);
  const lines = [
    '## Skills',
    'The workspace exposes the following skills. When a task matches one, call the `skill` tool with its exact name to load the full instructions before acting.',
    ...shown.map(item => `- ${item.name}: ${item.description || '(no description)'}`),
  ];
  if (list.length > shown.length) {
    lines.push(`- ... ${list.length - shown.length} more skills are available; ask the user or inspect the skills directory.`);
  }
  return lines.join('\n');
}

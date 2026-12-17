import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { parseSkillFrontmatter, readSkill, scanSkills } from '../../electron/agent/skills.js';

test('skills: parse frontmatter with fallback description and allowed-tools', () => {
  const parsed = parseSkillFrontmatter([
    '---',
    'name: demo-skill',
    'description: "Does demo things"',
    'allowed-tools: read, grep',
    '---',
    '# Demo',
    'body text',
  ].join('\n'));
  assert.equal(parsed.meta.name, 'demo-skill');
  assert.equal(parsed.description, 'Does demo things');
  assert.deepEqual(parsed.allowedTools, ['read', 'grep']);

  const fallback = parseSkillFrontmatter('# Heading\n\nFirst real line.\nSecond line.');
  assert.equal(fallback.description, 'First real line.');
});

test('skills: scan workspace folders and load full instructions by name', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'easychat-agent-skills-'));
  try {
    const dir = path.join(root, '.agents', 'skills', 'review');
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(
      path.join(dir, 'SKILL.md'),
      '---\nname: code-review\ndescription: Review changes carefully\n---\n# Review\nStep 1\n',
      'utf8'
    );
    const skills = await scanSkills(root);
    assert.equal(skills.length, 1);
    assert.equal(skills[0].name, 'code-review');
    assert.equal(skills[0].description, 'Review changes carefully');
    assert.equal(skills[0].path, '.agents/skills/review/SKILL.md');
    const loaded = await readSkill(root, 'code-review');
    assert.ok(loaded.content.includes('Step 1'));
    await assert.rejects(() => readSkill(root, 'missing'), /Unknown skill/);
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
});

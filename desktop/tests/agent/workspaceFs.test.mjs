import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  applyPatch,
  editTextFile,
  globFiles,
  grepFiles,
  listDirectory,
  readTextFile,
  workspaceInstructions,
  writeTextFile,
} from '../../electron/agent/workspaceFs.js';

async function makeRoot() {
  return fsp.mkdtemp(path.join(os.tmpdir(), 'easychat-agent-fs-'));
}

test('workspaceFs: read / write / edit with line numbers and uniqueness checks', async () => {
  const root = await makeRoot();
  try {
    const written = await writeTextFile(root, 'notes/a.txt', 'one\ntwo\nthree\n');
    assert.equal(written.created, true);
    assert.equal(written.path, 'notes/a.txt');
    const read = await readTextFile(root, 'notes/a.txt', { offset: 2, limit: 2 });
    assert.equal(read.totalLines, 4);
    assert.equal(read.startLine, 2);
    assert.equal(read.endLine, 3);
    assert.deepEqual(read.lines, [{ number: 2, text: 'two' }, { number: 3, text: 'three' }]);
    assert.equal(read.truncated, true);
    const edited = await editTextFile(root, 'notes/a.txt', {
      oldString: 'two',
      newString: 'TWO',
    });
    assert.equal(edited.replaced, 1);
    assert.equal(edited.after, 'one\nTWO\nthree\n');
    await writeTextFile(root, 'dup.txt', 'a a a');
    await assert.rejects(
      () => editTextFile(root, 'dup.txt', { oldString: 'a', newString: 'b' }),
      /appears 3 times/
    );
    const all = await editTextFile(root, 'dup.txt', { oldString: 'a', newString: 'b', replaceAll: true });
    assert.equal(all.replaced, 3);
    assert.equal(all.after, 'b b b');
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test('workspaceFs: paths outside the workspace are rejected unless allowed', async () => {
  const root = await makeRoot();
  try {
    await assert.rejects(
      () => readTextFile(root, '../escape.txt'),
      error => error.code === 'PATH_OUTSIDE_WORKSPACE'
    );
    await assert.rejects(
      () => writeTextFile(root, path.join(os.tmpdir(), 'easychat-agent-outside.txt'), 'x'),
      error => error.code === 'PATH_OUTSIDE_WORKSPACE'
    );
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test('workspaceFs: apply_patch add / update / move / delete', async () => {
  const root = await makeRoot();
  try {
    const added = await applyPatch(root, [
      '*** Begin Patch',
      '*** Add File: hello.txt',
      '+hello',
      '+world',
      '*** End Patch',
    ].join('\n'));
    assert.equal(added.changes[0].action, 'add');
    assert.equal(added.changes[0].path, 'hello.txt');

    const updated = await applyPatch(root, [
      '*** Begin Patch',
      '*** Update File: hello.txt',
      '@@',
      ' hello',
      '-world',
      '+agent',
      '*** End Patch',
    ].join('\n'));
    assert.equal(updated.changes[0].action, 'update');
    assert.equal(updated.changes[0].after, 'hello\nagent\n');

    const moved = await applyPatch(root, [
      '*** Begin Patch',
      '*** Update File: hello.txt',
      '*** Move to: sub/moved.txt',
      '@@',
      ' hello',
      '-agent',
      '+done',
      '*** End Patch',
    ].join('\n'));
    assert.equal(moved.changes[0].path, 'sub/moved.txt');
    assert.equal(moved.changes[0].action, 'move');
    assert.equal(await fsp.readFile(path.join(root, 'sub', 'moved.txt'), 'utf8'), 'hello\ndone\n');
    assert.equal(fs.existsSync(path.join(root, 'hello.txt')), false);

    const deleted = await applyPatch(root, [
      '*** Begin Patch',
      '*** Delete File: sub/moved.txt',
      '*** End Patch',
    ].join('\n'));
    assert.equal(deleted.changes[0].action, 'delete');
    assert.equal(fs.existsSync(path.join(root, 'sub', 'moved.txt')), false);

    await assert.rejects(
      () => applyPatch(root, 'not a patch'),
      error => error.code === 'INVALID_PATCH'
    );
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test('workspaceFs: glob, grep, listDirectory and workspace instructions', async () => {
  const root = await makeRoot();
  try {
    await writeTextFile(root, 'src/app.js', 'const needle = 1;\nconsole.log(needle);\n');
    await writeTextFile(root, 'src/lib/util.js', 'export const x = "needle";\n');
    await writeTextFile(root, 'README.md', '# demo\n');
    await writeTextFile(root, 'AGENTS.md', 'Always run tests.');

    const globbed = await globFiles(root, '**/*.js');
    assert.deepEqual(globbed.paths.sort(), ['src/app.js', 'src/lib/util.js']);
    const basenameGlob = await globFiles(root, '*.md');
    assert.deepEqual(basenameGlob.paths.sort(), ['AGENTS.md', 'README.md']);

    const grep = await grepFiles(root, 'needle', { include: '*.js' });
    assert.equal(grep.total, 3);
    assert.ok(grep.text.includes('src/app.js:'));
    assert.ok(grep.matches.some(match => match.path === 'src/lib/util.js' && match.line === 1));
    await assert.rejects(() => grepFiles(root, '[invalid'), error => error.code === 'INVALID_REGEX');

    const listing = await listDirectory(root, 'src');
    assert.deepEqual(listing.entries.map(entry => entry.name), ['lib', 'app.js']);

    const instructions = await workspaceInstructions(root);
    assert.ok(instructions.includes('Always run tests.'));
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
});

// 对话框「记住上次目录」：按用途分槽记忆，裸文件名接到上次目录后面。
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

import { createDialogDefaults, withLastDir } from '../../electron/ipc/dialogDefaults.js';

function memoryFs(initial = {}) {
  const files = { ...initial };
  return {
    files,
    fsImpl: {
      readFileSync: file => {
        if (!(file in files)) throw new Error('ENOENT');
        return files[file];
      },
      writeFileSync: (file, content) => { files[file] = String(content); },
      mkdirSync: () => {},
    },
  };
}

test('没有记忆时 get 给空串，withLastDir 原样返回 options', () => {
  const defaults = createDialogDefaults({ file: '' });
  assert.equal(defaults.get('open'), '');
  const options = { properties: ['openFile'] };
  assert.equal(withLastDir(defaults, 'open', options), options);
});

test('记住一次选择后，下次同用途的对话框从那个目录开始', () => {
  const defaults = createDialogDefaults({ file: '' });
  defaults.remember('open', path.join('C:', 'Users', 'test', 'Downloads', 'a.png'));
  assert.equal(defaults.get('open'), path.join('C:', 'Users', 'test', 'Downloads'));
  assert.equal(withLastDir(defaults, 'open', { properties: ['openFile'] }).defaultPath,
    path.join('C:', 'Users', 'test', 'Downloads'));
});

test('不同用途各记各的（导入备份的目录不该污染导出角色卡的目录）', () => {
  const defaults = createDialogDefaults({ file: '' });
  defaults.remember('backup:pick', path.join('D:', 'backups', 'b.json'));
  defaults.remember('card:pick', path.join('E:', 'cards', 'c.png'));
  assert.equal(defaults.get('backup:pick'), path.join('D:', 'backups'));
  assert.equal(defaults.get('card:pick'), path.join('E:', 'cards'));
  assert.equal(defaults.get('media:image'), '');
});

test('另存为：裸文件名接到上次目录后面；完整路径原样保留', () => {
  const defaults = createDialogDefaults({ file: '' });
  defaults.remember('save', path.join('C:', 'Users', 'test', 'Desktop', 'old.json'));

  const bare = withLastDir(defaults, 'save', { defaultPath: 'new-export.json' });
  assert.equal(bare.defaultPath, path.join('C:', 'Users', 'test', 'Desktop', 'new-export.json'));

  const absolute = withLastDir(defaults, 'save', { defaultPath: path.join('F:', 'x', 'y.json') });
  assert.equal(absolute.defaultPath, path.join('F:', 'x', 'y.json'));
});

test('记忆会落盘，重开进程（新实例）仍记得', () => {
  const { files, fsImpl } = memoryFs();
  const first = createDialogDefaults({ file: 'last-dirs.json', fsImpl });
  first.remember('open', path.join('C:', 'a', 'b', 'c.png'));
  assert.ok(files['last-dirs.json'], '应当写盘');

  const second = createDialogDefaults({ file: 'last-dirs.json', fsImpl });
  assert.equal(second.get('open'), path.join('C:', 'a', 'b'));
});

test('状态文件损坏时当作没有记忆（不崩）', () => {
  const { fsImpl } = memoryFs({ 'last-dirs.json': '{broken' });
  const defaults = createDialogDefaults({ file: 'last-dirs.json', fsImpl });
  assert.equal(defaults.get('open'), '');
});

test('写盘失败不影响本次对话框', () => {
  const failing = {
    readFileSync: () => { throw new Error('ENOENT'); },
    writeFileSync: () => { throw new Error('EACCES'); },
    mkdirSync: () => { throw new Error('EACCES'); },
  };
  const defaults = createDialogDefaults({ file: 'last-dirs.json', fsImpl: failing });
  assert.doesNotThrow(() => defaults.remember('open', path.join('C:', 'a', 'b.png')));
  assert.equal(defaults.get('open'), path.join('C:', 'a'));
});

test('重复记住同一目录不会反复写盘', () => {
  const writes = [];
  const fsImpl = {
    readFileSync: () => { throw new Error('ENOENT'); },
    writeFileSync: (file, content) => writes.push(content),
    mkdirSync: () => {},
  };
  const defaults = createDialogDefaults({ file: 'last-dirs.json', fsImpl });
  defaults.remember('open', path.join('C:', 'a', 'one.png'));
  defaults.remember('open', path.join('C:', 'a', 'two.png'));
  assert.equal(writes.length, 1);
});

test('空参数被忽略（不把 dirname("") 记成 "."）', () => {
  const defaults = createDialogDefaults({ file: '' });
  defaults.remember('', 'x.png');
  defaults.remember('open', '');
  assert.equal(defaults.get('open'), '');
  assert.equal(defaults.get(''), '');
});

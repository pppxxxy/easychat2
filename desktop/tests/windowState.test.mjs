// 窗口状态记忆：位置/尺寸/最大化/缩放跨启动保留，且不会把窗口放到屏幕外。
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

import {
  DEFAULT_WINDOW,
  MIN_WINDOW,
  readWindowState,
  resolveBounds,
  writeWindowState,
} from '../electron/windowState.js';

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

const DISPLAYS = [
  { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1032 } },
];

test('读回：合法状态原样返回，bounds/zoom/maximized 分开校验', () => {
  const { fsImpl } = memoryFs({
    'w.json': JSON.stringify({
      bounds: { x: 100, y: 80, width: 1400, height: 900 },
      maximized: true,
      zoom: 1.5,
    }),
  });
  const state = readWindowState('w.json', fsImpl);
  assert.deepEqual(state.bounds, { x: 100, y: 80, width: 1400, height: 900 });
  assert.equal(state.maximized, true);
  assert.equal(state.zoom, 1.5);
});

test('读回：文件不存在/损坏/字段不合法一律 null（调用方走默认，不崩）', () => {
  assert.equal(readWindowState('', memoryFs().fsImpl), null);
  assert.equal(readWindowState('missing.json', memoryFs().fsImpl), null);
  assert.equal(readWindowState('bad.json', memoryFs({ 'bad.json': '{oops' }).fsImpl), null);
  assert.equal(readWindowState('arr.json', memoryFs({ 'arr.json': '[1,2]' }).fsImpl), null);
  // bounds 缺字段 / 尺寸非正 → 整个 bounds 丢掉，但 maximized 仍可用。
  const partial = readWindowState('p.json', memoryFs({
    'p.json': JSON.stringify({ bounds: { x: 1, y: 2, width: 0, height: 900 }, maximized: false }),
  }).fsImpl);
  assert.equal(partial.bounds, undefined);
  assert.equal(partial.maximized, false);
});

test('读回：离谱的 zoom 被丢弃（不把界面缩到看不见）', () => {
  const state = readWindowState('z.json', memoryFs({
    'z.json': JSON.stringify({ zoom: 99 }),
  }).fsImpl);
  assert.equal(state.zoom, undefined);
});

test('落盘：写进去能读回来', () => {
  const { files, fsImpl } = memoryFs();
  writeWindowState(path.join('dir', 'w.json'), {
    bounds: { x: 10, y: 20, width: 1000, height: 700 },
    maximized: false,
    zoom: -0.5,
  }, fsImpl);
  const state = readWindowState(path.join('dir', 'w.json'), fsImpl);
  assert.deepEqual(state.bounds, { x: 10, y: 20, width: 1000, height: 700 });
  assert.equal(state.zoom, -0.5);
  assert.ok(files[path.join('dir', 'w.json')]);
});

test('落盘失败不影响使用（静默忽略）', () => {
  const failing = {
    readFileSync: () => { throw new Error('ENOENT'); },
    writeFileSync: () => { throw new Error('EACCES'); },
    mkdirSync: () => { throw new Error('EACCES'); },
  };
  assert.doesNotThrow(() => writeWindowState('w.json', { maximized: true }, failing));
});

test('resolveBounds：记得的位置仍在屏幕上就原样用', () => {
  const bounds = resolveBounds(
    { bounds: { x: 100, y: 80, width: 1400, height: 900 } },
    DISPLAYS,
  );
  assert.deepEqual(bounds, { x: 100, y: 80, width: 1400, height: 900 });
});

test('resolveBounds：尺寸小于最小值时抬到最小值', () => {
  const bounds = resolveBounds({ bounds: { x: 0, y: 0, width: 400, height: 300 } }, DISPLAYS);
  assert.equal(bounds.width, MIN_WINDOW.width);
  assert.equal(bounds.height, MIN_WINDOW.height);
});

test('resolveBounds：窗口跑到屏幕外（外接屏拔掉）→ 返回 null，交给系统重新摆', () => {
  // 第二块屏（x: 1920 起）已经不在了。
  assert.equal(
    resolveBounds({ bounds: { x: 2400, y: 100, width: 1200, height: 800 } }, DISPLAYS),
    null,
  );
  // 只露出一条窄边也算屏幕外。
  assert.equal(
    resolveBounds({ bounds: { x: 1900, y: 100, width: 1200, height: 800 } }, DISPLAYS),
    null,
  );
});

test('resolveBounds：没有记忆 → null；拿不到屏幕列表时信任记住的位置', () => {
  assert.equal(resolveBounds(null, DISPLAYS), null);
  // 屏幕信息拿不到（Electron 正常不会这样）时无法校验可见性：保留用户调好的
  // 位置与尺寸，比退回默认尺寸更符合预期——窗口即便偏了也能手动拖回来。
  assert.deepEqual(
    resolveBounds({ bounds: { x: 1, y: 1, width: 1000, height: 700 } }, []),
    { x: 1, y: 1, width: 1000, height: 700 },
  );
});

test('默认窗口尺寸不小于最小尺寸（默认值本身合法）', () => {
  assert.ok(DEFAULT_WINDOW.width >= MIN_WINDOW.width);
  assert.ok(DEFAULT_WINDOW.height >= MIN_WINDOW.height);
});

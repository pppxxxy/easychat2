// 角色删除确认（桌面唯一实现，角色库页与侧栏共用）。
//
// 回归重点：侧栏的 × 曾经**直接删**（连带会话一起消失、零确认），而角色库页同一动作
// 有两段确认。这里用行为测试锁住「必须先确认、且能看见会连带删掉什么」。
import test from 'node:test';
import assert from 'node:assert/strict';

import { confirmCharacterDelete } from '../../src/character/characterDeleteConfirm.js';
import { getCurrentAlert, resolveAlert } from '../../src/platform/alert.js';

// 词条替身：原样回 key（带参数时拼上），断言只关心「用了哪个 key / 参数」，不关心文案。
const t = (key, params) => (params ? `${key}(${JSON.stringify(params)})` : key);

function drainAlerts() {
  let guard = 0;
  while (getCurrentAlert() && guard < 20) {
    resolveAlert(0);
    guard += 1;
  }
}

function press(label) {
  const alert = getCurrentAlert();
  assert.ok(alert, '没有待确认的弹窗');
  const index = alert.buttons.findIndex(button => button.text === label);
  assert.ok(index >= 0, `弹窗里没有「${label}」按钮：${alert.buttons.map(b => b.text).join(' / ')}`);
  resolveAlert(index);
}

test('默认角色不删、也不弹确认', async () => {
  drainAlerts();
  let called = false;
  const shown = await confirmCharacterDelete({
    t,
    character: { id: 'default', name: '默认' },
    collectImpact: async () => { called = true; return { sessionIds: [], linkedMoments: 0 }; },
    onDelete: () => { called = true; },
  });
  assert.equal(shown, false);
  assert.equal(called, false, '默认角色既不该统计影响也不该删');
  assert.equal(getCurrentAlert(), null);
});

test('无关联数据：两按钮（取消/删除），删除只删角色', async () => {
  drainAlerts();
  const deletes = [];
  const shown = await confirmCharacterDelete({
    t,
    character: { id: 'c1', name: '小林' },
    collectImpact: async ids => {
      assert.deepEqual(ids, ['c1']);
      return { sessionIds: [], linkedMoments: 0 };
    },
    onDelete: (id, options) => deletes.push([id, options]),
  });
  assert.equal(shown, true);
  const alert = getCurrentAlert();
  assert.equal(alert.title, 'character.library.delete.title');
  assert.match(alert.message, /introSingle/);
  assert.deepEqual(alert.buttons.map(b => b.text), ['common.cancel', 'common.delete']);

  press('common.delete');
  assert.deepEqual(deletes, [['c1', { deleteMemories: false }]]);
});

test('有关联数据：三按钮并写明会连带删掉多少，选「连记忆一起删」时 deleteMemories=true', async () => {
  drainAlerts();
  const deletes = [];
  await confirmCharacterDelete({
    t,
    character: { id: 'c2', name: '阿杰' },
    collectImpact: async () => ({ sessionIds: ['s1', 's2', 's3'], linkedMoments: 5 }),
    onDelete: (id, options) => deletes.push([id, options]),
  });
  const alert = getCurrentAlert();
  assert.match(alert.message, /withLinked/);
  assert.match(alert.message, /detail\.memories/, '应写明连带删除的会话数');
  assert.match(alert.message, /detail\.moments/, '应写明连带删除的动态数');
  assert.deepEqual(
    alert.buttons.map(b => b.text),
    ['common.cancel', 'character.library.delete.onlyCharacter', 'common.delete'],
  );

  press('common.delete');
  assert.deepEqual(deletes, [['c2', { deleteMemories: true }]]);
});

test('只删角色：保留会话与记忆', async () => {
  drainAlerts();
  const deletes = [];
  await confirmCharacterDelete({
    t,
    character: { id: 'c3', name: '小满' },
    collectImpact: async () => ({ sessionIds: ['s1'], linkedMoments: 0 }),
    onDelete: (id, options) => deletes.push([id, options]),
  });
  press('character.library.delete.onlyCharacter');
  assert.deepEqual(deletes, [['c3', { deleteMemories: false }]]);
});

test('取消：什么都不删', async () => {
  drainAlerts();
  const deletes = [];
  await confirmCharacterDelete({
    t,
    character: { id: 'c4', name: '路人' },
    collectImpact: async () => ({ sessionIds: [], linkedMoments: 0 }),
    onDelete: (id, options) => deletes.push([id, options]),
  });
  press('common.cancel');
  assert.deepEqual(deletes, []);
});

test('关联数据读不出来：不弹删除确认，只给错误提示（fail-closed）', async () => {
  drainAlerts();
  const deletes = [];
  const shown = await confirmCharacterDelete({
    t,
    character: { id: 'c5', name: '读不出' },
    collectImpact: async () => { throw new Error('storage down'); },
    onDelete: (id, options) => deletes.push([id, options]),
  });
  assert.equal(shown, false);
  const alert = getCurrentAlert();
  assert.equal(alert.title, 'common.error.deleteFailed');
  assert.deepEqual(alert.buttons.map(b => b.text), ['OK'], '错误提示不能带「删除」按钮');
  drainAlerts();
  assert.deepEqual(deletes, [], '读不出关联数据时绝不能删');
});

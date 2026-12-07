// 扩展入口标题词条：id → 词条必须真实存在（否则界面上会露出原始 key）。
//
// 事故（2026-12-07，从冒烟截图里看到）：子页顶栏用 `ext.home.${id}` 拼 key，
// 而入口 id 与词条名并不总一致（screenWatch 的词条是 ext.home.screen）——
// 界面直接显示 `ext.home.screenWatch`。i18n 校验脚本只查**字面量** t('key')，
// 模板串恰好被跳过，所以一直没被发现。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP = path.resolve(HERE, '..', '..');
const ROOT = path.resolve(DESKTOP, '..');

function flatten(object, prefix = '', out = new Map()) {
  for (const [key, value] of Object.entries(object || {})) {
    if (value && typeof value === 'object') flatten(value, `${prefix}${key}.`, out);
    else out.set(`${prefix}${key}`, value);
  }
  return out;
}

const zh = flatten((await import(pathToFileURL(path.join(ROOT, 'src', 'i18n', 'locales', 'zh-CN.js')).href)).default);
const en = flatten((await import(pathToFileURL(path.join(ROOT, 'src', 'i18n', 'locales', 'en.js')).href)).default);

test('扩展入口的 labelKey / descKey 在 zh-CN 与 en 都存在', () => {
  const source = fs.readFileSync(path.join(DESKTOP, 'src', 'extension', 'ExtensionScreen.jsx'), 'utf8');
  const keys = [...source.matchAll(/(?:labelKey|descKey):\s*'([^']+)'/g)].map(match => match[1]);
  assert.ok(keys.length >= 20, `只解析到 ${keys.length} 个入口词条，正则可能失效`);

  const missingZh = keys.filter(key => !zh.has(key));
  const missingEn = keys.filter(key => !en.has(key));
  assert.deepEqual(missingZh, [], `zh-CN 缺这些词条：${missingZh.join(', ')}`);
  assert.deepEqual(missingEn, [], `en 缺这些词条：${missingEn.join(', ')}`);
});

test('入口 id 与词条名不一致时，顶栏用入口表取词条（不再拼 ext.home.${id}）', () => {
  const screen = fs.readFileSync(path.join(DESKTOP, 'src', 'extension', 'ExtensionScreen.jsx'), 'utf8');
  assert.match(screen, /export function extensionLabelKey\(id\)/);
  assert.match(screen, /if \(item && item\.id === target\) return item\.labelKey;/);

  const app = fs.readFileSync(path.join(DESKTOP, 'src', 'provider', 'DesktopApp.jsx'), 'utf8');
  assert.match(app, /import ExtensionScreen, \{ extensionLabelKey \} from '\.\.\/extension\/ExtensionScreen\.jsx';/);
  assert.match(app, /\{t\(extensionLabelKey\(extensionScreenId\)\)\}/);
  assert.doesNotMatch(app, /t\(`ext\.home\.\$\{/, '顶栏不该再自己拼 ext.home.${id}');
});

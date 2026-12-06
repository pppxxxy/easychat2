// 桌面测试的依赖自洽：CI 的桌面 job 是**独立安装**（working-directory: desktop、
// npm ci），父目录（手机端）的 node_modules 不存在。
//
// 真实事故（2026-12）：tests/integration/chatStream.test.mjs 用 @babel/core 把共享层
// 转成 CJS。本机能过——Node 会沿目录向上找到仓库根的 node_modules；CI 里整份测试
// 在加载阶段 MODULE_NOT_FOUND，连带后面的构建全红。这类错误只在 CI 出现，本机
// 怎么跑都是绿的，所以必须有门禁而不是靠记得。
//
// 做法：让 esbuild 把每个测试文件当入口**只解析**（write:false、bare 包全部 external，
// 不 resolve 也不执行），从 metafile 收集静态 import/export/dynamic import 的说明符；
// 再补一条行首 `const x = require('pkg')` 的扫描覆盖 createRequire 用法。
// 注释与断言字符串里出现的 "require('expo-speech')" 不是行首赋值形式，故不误判。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP = path.resolve(HERE, '..');
const TESTS = path.join(DESKTOP, 'tests');

function listSources(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const target = path.join(dir, entry.name);
    return entry.isDirectory() ? listSources(target) : target.endsWith('.mjs') ? [target] : [];
  });
}

/** 取包名（@scope/name 保留两段）；相对路径、内置模块返回空串。 */
function packageName(specifier) {
  const value = String(specifier || '');
  if (!value || value.startsWith('.') || value.startsWith('/') || value.startsWith('node:')) return '';
  if (/^[a-z]+:/i.test(value)) return ''; // data: / file: 等
  return value.startsWith('@') ? value.split('/').slice(0, 2).join('/') : value.split('/')[0];
}

test('桌面测试只 import desktop/package.json 声明过的包（CI 是独立安装）', async () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(DESKTOP, 'package.json'), 'utf8'));
  const declared = new Set([
    ...Object.keys(pkg.dependencies || {}),
    ...Object.keys(pkg.devDependencies || {}),
  ]);

  const files = listSources(TESTS);
  assert.ok(files.length >= 60, `测试文件只扫到 ${files.length} 个，扫描逻辑可能失效`);

  const result = await build({
    entryPoints: files,
    outdir: 'hermetic-deps-out', // 多入口必须给 outdir；write:false 不会真的落盘
    absWorkingDir: DESKTOP,
    bundle: true,
    write: false,
    metafile: true,
    logLevel: 'silent',
    platform: 'node',
    format: 'esm',
    external: ['*'],
  });

  const specifiers = new Set();
  for (const input of Object.values(result.metafile.inputs)) {
    for (const item of input.imports || []) {
      if (item.external) specifiers.add(item.path);
    }
  }
  // createRequire 的用法（esbuild 不把 ESM 里的 require() 当依赖）。
  const requireLine = /^[ \t]*(?:const|let|var)\s+[^=\n]+=\s*require\(\s*['"]([^'"]+)['"]\s*\)/gm;
  for (const file of files) {
    for (const match of fs.readFileSync(file, 'utf8').matchAll(requireLine)) {
      specifiers.add(match[1]);
    }
  }

  // 扫描器自身的哨兵：这些必然出现，否则说明解析没生效、下面的断言会假绿。
  assert.ok(specifiers.has('node:test'), 'esbuild 没有收集到 node:test，扫描失效');

  const missing = [...new Set([...specifiers].map(packageName).filter(Boolean))]
    .filter(name => !declared.has(name))
    .sort();
  assert.deepEqual(
    missing,
    [],
    `这些包在 desktop/tests 里被 import/require，但没写进 desktop/package.json：${missing.join(', ')}。`
      + 'CI 只在 desktop/ 里 npm ci（父目录 node_modules 不存在），会直接 MODULE_NOT_FOUND。',
  );
});
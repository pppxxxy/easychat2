// 桌面测试的依赖自洽：CI 的桌面 job 是**独立安装**（working-directory: desktop、
// npm ci），父目录（手机端）的 node_modules 不存在。
//
// 真实事故（2026-12，两次）：
//   1. chatStream.test.mjs 用 @babel/core 转译共享层——本机向上找到仓库根的
//      node_modules 能过，CI 加载阶段 MODULE_NOT_FOUND。
//   2. crossPlatformCompat.test.mjs 里 `cardHelpers.js -> cardParser.js -> png.js
//      -> parsecard`，parsecard 只写在手机 package.json；只扫测试文件的直接
//      import 抓不到，必须跟着**相对 import** 进共享层。
// 两次都只在 CI 出现，本机怎么跑都是绿的，所以门禁必须覆盖传递依赖。
//
// 做法：esbuild 从每个测试文件出发 bundle（write:false，不执行），相对 import
// 照常跟随、裸包全部 external；只沿 `import-statement`（静态）建图——dynamic
// import 可能永远不执行（共享层有不少按平台懒加载），不该算作加载期依赖。
// require() 另用行首赋值形式扫描（createRequire 用法）；注释与断言字符串里的
// "require('expo-speech')" 不是行首赋值形式，故不误判。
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

// 相对路径留在 bundle 里继续跟随，裸包一律 external（不 resolve、不下载）。
const externalBare = {
  name: 'external-bare',
  setup(buildApi) {
    buildApi.onResolve({ filter: /.*/ }, args => {
      if (args.kind === 'entry-point') return null;
      const specifier = args.path;
      if (specifier.startsWith('.') || specifier.startsWith('/')) return null;
      return { path: specifier, external: true };
    });
  },
};

test('桌面测试静态依赖图只 import desktop/package.json 声明过的包', async () => {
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
    // 共享层有 JSX-in-.js（Vite 侧转译），这里只解析不产出。
    loader: { '.js': 'jsx' },
    plugins: [externalBare],
  });

  const inputs = result.metafile.inputs;
  assert.ok(
    Object.keys(inputs).length > files.length,
    `只解析到 ${Object.keys(inputs).length} 个文件（入口 ${files.length} 个），没有跟随相对 import`,
  );

  // 静态依赖图：只跟 import-statement，dynamic import 不算加载期依赖。
  const graph = new Map();
  for (const [input, info] of Object.entries(inputs)) {
    const deps = [];
    for (const item of info.imports || []) {
      if (item.external || item.kind !== 'import-statement') continue;
      const resolved = item.path.replace(/^\.\//, '');
      if (inputs[resolved]) deps.push(resolved);
    }
    graph.set(input, deps);
  }

  const specifiers = new Set();
  for (const file of files) {
    const entry = path.relative(DESKTOP, file).split(path.sep).join('/');
    const stack = [entry];
    const seen = new Set();
    while (stack.length) {
      const current = stack.pop();
      if (!current || seen.has(current)) continue;
      seen.add(current);
      for (const item of inputs[current]?.imports || []) {
        if (!item.external || item.kind !== 'import-statement') continue;
        specifiers.add(item.path);
      }
      for (const dep of graph.get(current) || []) stack.push(dep);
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
  assert.ok(specifiers.has('node:test'), '没有收集到 node:test，扫描失效');

  const missing = [...new Set([...specifiers].map(packageName).filter(Boolean))]
    .filter(name => !declared.has(name))
    .sort();
  assert.deepEqual(
    missing,
    [],
    `这些包在 desktop/tests 的静态依赖图里，但没写进 desktop/package.json：${missing.join(', ')}。`
      + 'CI 只在 desktop/ 里 npm ci（父目录 node_modules 不存在），会直接 MODULE_NOT_FOUND。',
  );
});
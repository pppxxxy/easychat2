// 桌面测试的依赖自洽：CI 的桌面 job 是**独立安装**（working-directory: desktop、
// npm ci），父目录（手机端）的 node_modules 不存在。
//
// 真实事故（2026-12，三次，一次比一次深）：
//   1. chatStream.test.mjs 用 @babel/core 转译共享层——本机向上找到仓库根的
//      node_modules 能过，CI 加载阶段 MODULE_NOT_FOUND。
//   2. crossPlatformCompat.test.mjs 里 `cardHelpers.js -> cardParser.js -> png.js
//      -> parsecard`：只扫测试文件的直接 import 抓不到，必须跟着**相对 import**
//      进共享层。
//   3. 声明了 parsecard 之后 CI **依旧**红：Node 解析裸包只看**导入方文件所在目录**
//      往上找 node_modules，而导入方是 `repo/src/character/cardParser/png.js`
//      ——查找链是 repo/node_modules，根本到不了 desktop/node_modules。
//      「在 desktop/package.json 里声明」只决定装不装，不决定解析得到。
//      于是补了 tests/hooks/desktopResolveHook.mjs（共享层裸包改从 desktop 解析）。
//
// 所以门禁要同时守住三件事：
//   a. 静态依赖图里的裸包都写进了 desktop/package.json（声明）；
//   b. 它们真的装在 desktop/node_modules 里（可解析，仓库根那份不算）；
//   c. 解析兜底钩子接在 npm test 上且行为正确（否则共享层的裸包照样解析不到）。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { build as viteBuild } from 'vite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP = path.resolve(HERE, '..');
const REPO_ROOT = path.resolve(DESKTOP, '..');
const TESTS = path.join(DESKTOP, 'tests');
const REGISTER_FLAG = 'registerDesktopResolve';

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

/** 静态依赖图：只跟 import-statement（dynamic import 可能永远不执行）。 */
async function staticGraph() {
  const files = listSources(TESTS);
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

  // 从每个入口出发做 DFS，收集静态可达文件上的外部裸包。
  const specifiers = new Map(); // specifier -> Set(importer)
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
        if (!specifiers.has(item.path)) specifiers.set(item.path, new Set());
        specifiers.get(item.path).add(current);
      }
      for (const dep of graph.get(current) || []) stack.push(dep);
    }
  }

  // createRequire 的用法（esbuild 不把 ESM 里的 require() 当依赖）。
  const requireLine = /^[ \t]*(?:const|let|var)\s+[^=\n]+=\s*require\(\s*['"]([^'"]+)['"]\s*\)/gm;
  for (const file of files) {
    for (const match of fs.readFileSync(file, 'utf8').matchAll(requireLine)) {
      if (!specifiers.has(match[1])) specifiers.set(match[1], new Set());
      specifiers.get(match[1]).add(path.relative(DESKTOP, file).split(path.sep).join('/'));
    }
  }

  return { files, inputs, specifiers };
}

test('桌面测试静态依赖图只 import desktop/package.json 声明过的包', async () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(DESKTOP, 'package.json'), 'utf8'));
  const declared = new Set([
    ...Object.keys(pkg.dependencies || {}),
    ...Object.keys(pkg.devDependencies || {}),
  ]);

  const { files, inputs, specifiers } = await staticGraph();

  // 扫描器自身的哨兵：这些必然出现，否则说明解析没生效、下面的断言会假绿。
  assert.ok(files.length >= 60, `测试文件只扫到 ${files.length} 个，扫描逻辑可能失效`);
  assert.ok(
    Object.keys(inputs).length > files.length,
    `只解析到 ${Object.keys(inputs).length} 个文件（入口 ${files.length} 个），没有跟随相对 import`,
  );
  assert.ok(specifiers.has('node:test'), '没有收集到 node:test，扫描失效');

  const missing = [...new Set([...specifiers.keys()].map(packageName).filter(Boolean))]
    .filter(name => !declared.has(name))
    .sort();
  assert.deepEqual(
    missing,
    [],
    `这些包在 desktop/tests 的静态依赖图里，但没写进 desktop/package.json：${missing.join(', ')}。`
      + 'CI 只在 desktop/ 里 npm ci（父目录 node_modules 不存在），会直接 MODULE_NOT_FOUND。',
  );
});

test('静态依赖图里的裸包必须真的装在 desktop/node_modules（仓库根那份不算）', async () => {
  const { specifiers } = await staticGraph();
  const names = [...new Set([...specifiers.keys()].map(packageName).filter(Boolean))].sort();
  assert.ok(names.length > 0, '没有收集到任何裸包，扫描失效');

  const notInstalled = names.filter(
    name => !fs.existsSync(path.join(DESKTOP, 'node_modules', name, 'package.json')),
  );
  assert.deepEqual(
    notInstalled,
    [],
    `这些包只有仓库根的 node_modules 里有，desktop/node_modules 里没有：${notInstalled.join(', ')}。`
      + 'CI 的桌面 job 只在 desktop/ 里 npm ci，仓库根不装，解析兜底钩子也救不了——先 npm install。',
  );
});

test('解析兜底钩子接在 npm test 上，且文件齐全', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(DESKTOP, 'package.json'), 'utf8'));
  for (const script of ['test', 'test:coverage']) {
    assert.ok(
      String(pkg.scripts?.[script] || '').includes(`--import ./tests/hooks/${REGISTER_FLAG}.mjs`),
      `npm run ${script} 没有预加载解析兜底钩子（--import ./tests/hooks/${REGISTER_FLAG}.mjs）：`
        + '共享层（repo/src/**）里的裸包 import 在 CI 下会解析到仓库根，必红。',
    );
  }

  const registerFile = path.join(TESTS, 'hooks', `${REGISTER_FLAG}.mjs`);
  const hookFile = path.join(TESTS, 'hooks', 'desktopResolveHook.mjs');
  assert.ok(fs.existsSync(registerFile), `缺少 ${registerFile}`);
  assert.ok(fs.existsSync(hookFile), `缺少 ${hookFile}`);
  assert.match(
    fs.readFileSync(registerFile, 'utf8'),
    /register\(\s*['"]\.\/desktopResolveHook\.mjs['"]/,
    '注册文件没有注册 desktopResolveHook.mjs',
  );

  // 哨兵：钩子必须真的随本进程启动（直接 `node --test 单个文件` 时会失败并提示用 npm test）。
  assert.ok(
    process.execArgv.some(arg => String(arg).includes(REGISTER_FLAG)),
    `本进程没有预加载 ${REGISTER_FLAG}（execArgv=${JSON.stringify(process.execArgv)}）。`
      + '请用 npm test / npm run test:coverage 运行，否则共享层的裸包解析兜底不生效。',
  );
});

test('解析兜底钩子：共享层的裸包改从 desktop 解析，desktop 失败才回落默认', async () => {
  const hook = await import('./hooks/desktopResolveHook.mjs');
  assert.equal(typeof hook.resolve, 'function');

  const desktopParent = pathToFileURL(path.join(DESKTOP, 'package.json')).href;
  const sharedImporter = pathToFileURL(path.join(REPO_ROOT, 'src', 'character', 'cardParser', 'png.js')).href;
  const insideImporter = pathToFileURL(path.join(DESKTOP, 'src', 'render', 'markdown.js')).href;

  const seen = [];
  const okNext = async (specifier, context) => {
    seen.push({ specifier, parentURL: context?.parentURL });
    return { url: 'file:///fake.js', shortCircuit: true };
  };

  // 1) 共享层发起的裸包：先按 desktop 解析。
  seen.length = 0;
  await hook.resolve('parsecard', { parentURL: sharedImporter }, okNext);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].parentURL, desktopParent, '共享层的裸包没有改从 desktop 解析');

  // 2) desktop 内部发起的裸包：不干预（默认解析已经能看到 desktop/node_modules）。
  seen.length = 0;
  await hook.resolve('marked', { parentURL: insideImporter }, okNext);
  assert.equal(seen[0].parentURL, insideImporter, 'desktop 内部的裸包不该被改写');

  // 3) 相对路径 / 内置模块 / 协议：一律不碰。
  for (const specifier of ['./json.js', '../i18n/index.js', 'node:fs', 'data:text/javascript,1']) {
    seen.length = 0;
    await hook.resolve(specifier, { parentURL: sharedImporter }, okNext);
    assert.equal(seen[0].parentURL, sharedImporter, `${specifier} 不该被钩子改写`);
  }

  // 4) desktop 解析失败时回落到默认解析（本机仓库根还有手机端那份时仍可用），
  //    两条都失败时报 desktop 那条错误——它才是 CI 的真实失败原因。
  const calls = [];
  const flakyNext = async (specifier, context) => {
    calls.push(context?.parentURL);
    if (context?.parentURL === desktopParent) {
      const error = new Error('desktop 解析失败');
      error.code = 'ERR_MODULE_NOT_FOUND';
      throw error;
    }
    return { url: 'file:///root.js', shortCircuit: true };
  };
  const fallback = await hook.resolve('parsecard', { parentURL: sharedImporter }, flakyNext);
  assert.equal(fallback.url, 'file:///root.js');
  assert.deepEqual(calls, [desktopParent, sharedImporter]);

  const bothFail = async (specifier, context) => {
    const error = new Error(`fail@${context?.parentURL === desktopParent ? 'desktop' : 'default'}`);
    error.code = 'ERR_MODULE_NOT_FOUND';
    throw error;
  };
  await assert.rejects(
    () => hook.resolve('parsecard', { parentURL: sharedImporter }, bothFail),
    /fail@desktop/,
  );
});

test('共享层 png.js 在桌面独立安装下可加载（CI 第三次报错的现场）', async () => {
  const target = path.join(REPO_ROOT, 'src', 'character', 'cardParser', 'png.js');
  const mod = await import(pathToFileURL(target).href);
  assert.equal(typeof mod.readCardJsonFromPng, 'function');
  assert.equal(typeof mod.parseCardFromPng, 'function');
});

test('Vite 配置里有共享层裸包解析兜底（构建期与测试期同一根因）', () => {
  const config = fs.readFileSync(path.join(DESKTOP, 'vite.config.mjs'), 'utf8');
  assert.match(config, /sharedBareDeps\(\)/, 'vite.config.mjs 没有 sharedBareDeps 插件');
  assert.match(
    config,
    /plugins:\s*\[[^\]]*sharedBareDeps\(\)/,
    'sharedBareDeps 没有挂到 plugins 上',
  );
});

test('渲染构建：共享层的第三方依赖必须解析到 desktop/node_modules', async () => {
  const toPosix = value => String(value).split('?')[0].replace(/\\/g, '/');
  const lower = value => toPosix(value).toLowerCase();
  const desktopRoot = toPosix(DESKTOP) + '/';
  // desktop/node_modules 可能是联接/符号链接（本机验证 CI 独立性时会这么搭），
  // 解析结果会被 realpath 到真实位置——逻辑路径与 realpath 都要认。
  const desktopModules = [toPosix(path.join(DESKTOP, 'node_modules')) + '/'];
  try {
    desktopModules.push(toPosix(fs.realpathSync(path.join(DESKTOP, 'node_modules'))) + '/');
  } catch {
    // 没装依赖时 realpath 失败：留给构建本身报错
  }
  const insideDesktopModules = id => {
    const value = lower(id);
    return desktopModules.some(prefix => value.startsWith(lower(prefix)));
  };

  // 共享层（desktop/ 之外、非 node_modules）模块 → 它解析到的依赖 id。
  const sharedImports = new Map();
  const observer = {
    name: 'hermetic-deps-observer',
    moduleParsed(info) {
      const file = toPosix(info.id || '');
      if (!file || file.includes('/node_modules/')) return;
      if (file.startsWith(desktopRoot)) return; // desktop 内部模块默认就能看到 desktop/node_modules
      sharedImports.set(file, (info.importedIds || []).map(toPosix));
    },
  };

  // 真跑一次构建（不落盘）：解析不到就是 CI 的真实失败。
  await viteBuild({
    root: DESKTOP,
    configFile: path.join(DESKTOP, 'vite.config.mjs'),
    logLevel: 'silent',
    write: false,
    build: {
      outDir: path.join(os.tmpdir(), 'easychat2-hermetic-build'),
      emptyOutDir: false,
    },
    plugins: [observer],
  });

  assert.ok(sharedImports.size > 50, `构建图里只看到 ${sharedImports.size} 个共享层模块，观察器可能失效`);

  const fromRoot = [];
  for (const [importer, ids] of sharedImports) {
    for (const id of ids) {
      if (!id.includes('/node_modules/')) continue;
      if (!insideDesktopModules(id)) fromRoot.push(`${importer} -> ${id}`);
    }
  }
  assert.deepEqual(
    fromRoot,
    [],
    `这些共享层依赖解析到了 desktop/node_modules 之外（多半是仓库根的手机端 node_modules）：\n${fromRoot.join('\n')}\n`
      + 'CI 的桌面 job 只在 desktop/ 里 npm ci，仓库根那份不存在，构建会直接失败。',
  );
});

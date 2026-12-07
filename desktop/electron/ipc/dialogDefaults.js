// 对话框「记住上次目录」（桌面原生预期）。
//
// 现状问题：所有 showOpenDialog 都不传 defaultPath，showSaveDialog 的 defaultPath
// 只给裸文件名——Electron 会按**进程 CWD** 解析，也就是「从哪个目录启动 exe，
// 另存为就开在哪个目录」。用户每次导入/导出都要从 CWD 一层层点进去。
//
// 这里只做一件事：按用途（kind）分槽记住上次选定的目录，下次作为 defaultPath。
// 零 Electron 依赖（dialog 由调用方注入），可在 Node 里直测。
import fs from 'node:fs';
import path from 'node:path';

export function createDialogDefaults({ file = '', fsImpl = fs } = {}) {
  let state = {};
  if (file) {
    try {
      const parsed = JSON.parse(fsImpl.readFileSync(file, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) state = parsed;
    } catch (error) {
      state = {}; // 首次运行 / 文件损坏：当作没有记忆
    }
  }

  return {
    /** 取某用途上次记住的目录；没有则空串。 */
    get(kind) {
      const dir = state[String(kind || '')];
      return typeof dir === 'string' && dir ? dir : '';
    },
    /** 记住一次成功选择（传文件路径即可，内部取 dirname）。失败静默忽略。 */
    remember(kind, filePath) {
      const key = String(kind || '');
      const target = String(filePath || '');
      if (!key || !target) return;
      const dir = path.dirname(target);
      if (!dir || dir === state[key]) return;
      state = { ...state, [key]: dir };
      if (!file) return;
      try {
        fsImpl.mkdirSync(path.dirname(file), { recursive: true });
        fsImpl.writeFileSync(file, JSON.stringify(state));
      } catch (error) {
        // 记不住不影响本次对话框：下次仍然从默认位置开始。
      }
    },
  };
}

/**
 * 给 showOpenDialog / showSaveDialog 的 options 补上 defaultPath。
 * 调用方已给的 defaultPath 若是**裸文件名**（无分隔符、非绝对路径），就接到上次目录后面；
 * 若是完整路径则原样保留。
 */
export function withLastDir(defaults, kind, options = {}) {
  const dir = defaults && typeof defaults.get === 'function' ? defaults.get(kind) : '';
  if (!dir) return options;
  const current = options.defaultPath ? String(options.defaultPath) : '';
  if (!current) return { ...options, defaultPath: dir };
  const isBareName = !path.isAbsolute(current)
    && !current.includes('/')
    && !current.includes('\\');
  return { ...options, defaultPath: isBareName ? path.join(dir, current) : current };
}

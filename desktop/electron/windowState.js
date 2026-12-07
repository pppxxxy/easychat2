// 窗口状态记忆（桌面原生预期）：位置/尺寸/最大化/缩放级别跨启动保留。
//
// 现状问题：窗口几何写死 1280×820，每次启动都回到同一位置；用户调好的大小、
// 位置、最大化状态全部丢失；Chromium 的 Ctrl +/- 缩放也不落盘，重启归零。
//
// 零 Electron 依赖：屏幕信息由调用方传入（screen.getAllDisplays() 的形状），
// 所以「窗口跑到屏幕外」这类边界能在 Node 里直测。
import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_WINDOW = { width: 1280, height: 820 };
export const MIN_WINDOW = { width: 960, height: 600 };
// 窗口至少要有这么多像素落在某个屏幕内，否则视为「屏幕外」（外接屏拔掉后的典型情况）。
const MIN_VISIBLE = 120;

function toPositiveInt(value) {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) && number > 0 ? number : 0;
}

/** 读回窗口状态；文件不存在/损坏/字段不合法一律返回 null（调用方走默认值）。 */
export function readWindowState(file, fsImpl = fs) {
  if (!file) return null;
  try {
    const parsed = JSON.parse(fsImpl.readFileSync(file, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const state = {};
    const bounds = parsed.bounds;
    if (bounds && typeof bounds === 'object') {
      const width = toPositiveInt(bounds.width);
      const height = toPositiveInt(bounds.height);
      const x = Math.floor(Number(bounds.x));
      const y = Math.floor(Number(bounds.y));
      if (width && height && Number.isFinite(x) && Number.isFinite(y)) {
        state.bounds = { x, y, width, height };
      }
    }
    if (typeof parsed.maximized === 'boolean') state.maximized = parsed.maximized;
    const zoom = Number(parsed.zoom);
    if (Number.isFinite(zoom) && Math.abs(zoom) <= 5) state.zoom = zoom;
    return state;
  } catch (error) {
    return null;
  }
}

/** 落盘窗口状态。失败静默忽略：记不住不该影响使用。 */
export function writeWindowState(file, state, fsImpl = fs) {
  if (!file || !state) return;
  try {
    fsImpl.mkdirSync(path.dirname(file), { recursive: true });
    fsImpl.writeFileSync(file, JSON.stringify(state));
  } catch (error) {
    // 忽略
  }
}

/**
 * 把记住的 bounds 校准成「现在能用」的：尺寸不小于最小值，且窗口确实落在某块屏幕上。
 * @param {object|null} state readWindowState 的结果
 * @param {Array<{bounds:{x,y,width,height}, workArea?:{x,y,width,height}}>} displays
 * @returns {{x,y,width,height}|null} null = 别用记住的位置，让 Electron 走默认居中
 */
export function resolveBounds(state, displays, {
  min = MIN_WINDOW,
  fallback = DEFAULT_WINDOW,
} = {}) {
  const bounds = state && state.bounds;
  if (!bounds) return null;
  const width = Math.max(min.width, toPositiveInt(bounds.width) || fallback.width);
  const height = Math.max(min.height, toPositiveInt(bounds.height) || fallback.height);
  const list = Array.isArray(displays) ? displays : [];
  if (list.length === 0) return { x: bounds.x, y: bounds.y, width, height };

  for (const display of list) {
    const area = (display && (display.workArea || display.bounds)) || null;
    if (!area) continue;
    const overlapX = Math.min(bounds.x + width, area.x + area.width) - Math.max(bounds.x, area.x);
    const overlapY = Math.min(bounds.y + height, area.y + area.height) - Math.max(bounds.y, area.y);
    if (overlapX >= MIN_VISIBLE && overlapY >= MIN_VISIBLE) {
      return { x: bounds.x, y: bounds.y, width, height };
    }
  }
  // 记住的位置已经不在任何屏幕上（外接屏拔掉 / 分辨率变了）：只保留尺寸，位置交给系统。
  return null;
}

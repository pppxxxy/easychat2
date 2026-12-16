// RN 契约的最小 FormData 实现（桌面渲染进程）。
//
// 共享层按 React Native 约定用 FormData 上传：`form.append('file', { uri, name, type })`
// 或普通字符串字段。浏览器原生 FormData 会把对象转成 "[object Object]" 且不可枚举，
// 导致 multipart 路径（语音转写、multipart 生图）全部发坏。
// 这里保留 `_parts` 数组（与 RN 实现同形状）供 platform/fetch.js 与 platform/xhr.js 读取，
// 主进程据此组装 multipart（见 electron/ipc/http.js）。
export default class DesktopFormData {
  constructor() {
    this._parts = [];
  }

  append(name, value) {
    this._parts.push([String(name), value]);
  }

  getParts() {
    return this._parts.slice();
  }

  entries() {
    return this._parts[Symbol.iterator]();
  }
}

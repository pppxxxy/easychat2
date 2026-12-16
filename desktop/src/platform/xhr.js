// XMLHttpRequest 适配（design.md「适配层契约 4」）：只实现 src/network/api.js 用到的子集。
//
// 用到的成员（逐项核对过 api.js）：open / setRequestHeader / send / abort /
// status / responseText（getter）/ onprogress / onload / onerror / onabort。
//
// 事件顺序保证：主进程保证 status -> 若干 chunk -> 恰好一次 done/error；
// 这里再用单调递增 seq 丢弃乱序/重复块（IPC 理论上保序，但崩溃恢复与多通道不担保）。
// 语义细节：chunk 与 onprogress 不依赖 status——api.js 的 drainIncremental 判据是
// `!xhr.status || 2xx`，明确允许 status 尚未到达时的早到增量；abort 在已结算后
// 不再触发 onabort（对齐 RN 的 XHR 行为，见 api.js:491 注释）。
import { createLazyDefault } from './bridge.js';
import { formDataToMultipart } from './fetch.js';

function base64ToBytes(base64) {
  const binary = typeof atob === 'function'
    ? atob(String(base64 || ''))
    : Buffer.from(String(base64 || ''), 'base64').toString('binary');
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export function createXHRFactory(bridge) {
  return class DesktopXMLHttpRequest {
    constructor() {
      this.readyState = 0;
      this.status = 0;
      this.onprogress = null;
      this.onload = null;
      this.onerror = null;
      this.onabort = null;
      this.responseType = '';
      this.response = null;
      this._text = '';
      this._binaryChunks = [];
      this._headers = {};
      this._method = 'GET';
      this._url = '';
      this._requestId = null;
      this._unsubscribe = null;
      this._settled = false;
      this._aborted = false;
      this._lastSeq = 0;
    }

    get responseText() {
      return this._text;
    }

    open(method, url) {
      this._method = String(method || 'GET');
      this._url = String(url || '');
      this.readyState = 1;
    }

    setRequestHeader(name, value) {
      this._headers[String(name)] = String(value);
    }

    send(body) {
      if (this._settled || this._requestId !== null) return;
      this._unsubscribe = bridge.http.onEvent(event => this._onEvent(event));
      // multipart：共享层用 RN 形状的 FormData（append 文件项 {uri,name,type}）时
      // 转成主进程可组装的结构；不是的仍按字符串/JSON 发。
      let payloadBody = body == null ? null : String(body);
      if (body && typeof body === 'object' && Array.isArray(body._parts)) {
        try {
          const { fields, file } = formDataToMultipart(body);
          payloadBody = { multipart: { fields, file } };
        } catch (error) {
          this._fail(error);
          return;
        }
      }
      bridge.http.start({
        method: this._method,
        url: this._url,
        headers: this._headers,
        body: payloadBody,
        responseType: this.responseType === 'arraybuffer' ? 'arraybuffer' : 'text',
      }).then(result => {
        this._requestId = result && result.requestId;
        // 极端竞态：abort 在 start 返回前被调用 —— 补发中止。
        if (this._aborted) bridge.http.abort(this._requestId);
      }).catch(error => this._fail(error));
    }

    abort() {
      if (this._settled) return;
      this._aborted = true;
      if (this._requestId !== null) bridge.http.abort(this._requestId);
      // 主进程会回 http:abort；若请求尚未建立（start 前），这里直接结算。
      if (this._requestId === null) this._emitAbort();
    }

    _onEvent(event) {
      if (!event || event.requestId !== this._requestId) return;
      switch (event.type) {
        case 'status':
          this.status = Number(event.status) || 0;
          break;
        case 'chunk': {
          if (this._settled) return;
          if (typeof event.seq === 'number') {
            if (event.seq <= this._lastSeq) return; // 乱序/重复块丢弃
            this._lastSeq = event.seq;
          }
          // 二进制模式（云 TTS 的 arraybuffer 响应）：主进程按块送 base64。
          if (event.base64 !== undefined) {
            this._binaryChunks.push(base64ToBytes(event.base64));
          } else {
            this._text += String(event.text || '');
          }
          if (typeof this.onprogress === 'function') this.onprogress();
          break;
        }
        case 'done':
          this._finalizeResponse();
          if (this._settle()) {
            this.readyState = 4;
            if (typeof this.onload === 'function') this.onload();
          }
          break;
        case 'error':
          this._fail(new Error((event && event.error) || 'xhr error'));
          break;
        case 'abort':
          this._emitAbort();
          break;
        default:
          break;
      }
    }

    _finalizeResponse() {
      if (this.responseType === 'arraybuffer') {
        const chunks = this._binaryChunks;
        let total = 0;
        for (const chunk of chunks) total += chunk.length;
        const merged = new Uint8Array(total);
        let offset = 0;
        for (const chunk of chunks) {
          merged.set(chunk, offset);
          offset += chunk.length;
        }
        this._binaryChunks = [];
        this.response = merged.buffer;
      } else if (this.responseType === 'blob') {
        const chunks = this._binaryChunks;
        let total = 0;
        for (const chunk of chunks) total += chunk.length;
        const merged = new Uint8Array(total);
        let offset = 0;
        for (const chunk of chunks) {
          merged.set(chunk, offset);
          offset += chunk.length;
        }
        this._binaryChunks = [];
        this.response = new Blob([merged]);
      } else {
        this.response = this._text;
      }
    }

    _settle() {
      if (this._settled) return false;
      this._settled = true;
      if (this._unsubscribe) {
        this._unsubscribe();
        this._unsubscribe = null;
      }
      return true;
    }

    _fail(error) {
      if (!this._settle()) return;
      this.readyState = 4;
      if (typeof this.onerror === 'function') this.onerror(error);
    }

    _emitAbort() {
      if (!this._settle()) return;
      this.readyState = 4;
      if (typeof this.onabort === 'function') this.onabort();
    }
  };
}

export default createLazyDefault(createXHRFactory);

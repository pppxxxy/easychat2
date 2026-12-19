// Renderer bridge injected by the lightweight WebView2 shell.
// Exposes the same window.easychat2 contract as electron/preload.cjs.
(function () {
  var PATHS = __EASYCHAT2_PATHS_JSON__;
  var host = window.chrome.webview.hostObjects.sync.easychat2Host;
  var pending = new Map();
  var nextId = 1;
  var subscribers = { 'http:event': new Set(), 'notify:click': new Set(), 'agent:event': new Set() };

  window.chrome.webview.addEventListener('message', function (event) {
    var msg = event && event.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.kind === 'event') {
      var subs = subscribers[msg.channel];
      if (!subs) return;
      Array.from(subs).forEach(function (fn) {
        try { fn(msg.payload); } catch (error) {}
      });
      return;
    }
    if (msg.kind === 'response') {
      var entry = pending.get(msg.id);
      if (!entry) return;
      pending.delete(msg.id);
      if (msg.ok) entry.resolve(msg.value);
      else {
        var err = new Error((msg.error && msg.error.message) || 'bridge error');
        err.code = msg.error && msg.error.code;
        entry.reject(err);
      }
    }
  });

  function call(channel) {
    var args = Array.prototype.slice.call(arguments, 1);
    return new Promise(function (resolve, reject) {
      var id = nextId++;
      pending.set(id, { resolve: resolve, reject: reject });
      window.chrome.webview.postMessage({ kind: 'invoke', id: id, channel: channel, args: args });
    });
  }

  function syncCall(channel) {
    var args = Array.prototype.slice.call(arguments, 1);
    var raw = host.SyncCall(channel, JSON.stringify(args));
    var result = JSON.parse(raw);
    if (!result || result.ok !== true) {
      var err = new Error((result && result.error && result.error.message) || 'desktop sync call failed');
      err.code = result && result.error && result.error.code;
      throw err;
    }
    return result.value;
  }

  function bytesToBase64(bytes) {
    var out = '';
    var chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      out += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + chunk, bytes.length)));
    }
    return btoa(out);
  }

  function base64ToBytes(base64) {
    var binary = atob(String(base64 || ''));
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function onEventSet(channel) {
    return function (handler) {
      if (typeof handler !== 'function') return function () {};
      var set = subscribers[channel];
      set.add(handler);
      return function () { set.delete(handler); };
    };
  }

  var bridge = {
    app: {
      paths: PATHS,
      info: function () { return call('app:info'); },
      openExternal: function (url) { return call('app:openExternal', url); },
      openPath: function (uri) { return call('app:openPath', uri); },
      setMenuLabels: function (labels) { return call('app:setMenuLabels', labels); },
    },
    kv: {
      get: function (key) { return call('kv:get', key); },
      set: function (key, value) { return call('kv:set', key, value); },
      remove: function (key) { return call('kv:remove', key); },
      keys: function () { return call('kv:keys'); },
      multiGet: function (keys) { return call('kv:multiGet', keys); },
      multiSet: function (entries) { return call('kv:multiSet', entries); },
      multiRemove: function (keys) { return call('kv:multiRemove', keys); },
    },
    fs: {
      stat: function (uri) { return call('fs:stat', uri); },
      read: function (uri, encoding) { return call('fs:read', uri, encoding); },
      write: function (uri, data, encoding) { return call('fs:write', uri, data, encoding); },
      mkdir: function (uri, intermediates) { return call('fs:mkdir', uri, intermediates); },
      readDir: function (uri) { return call('fs:readDir', uri); },
      copy: function (from, to) { return call('fs:copy', from, to); },
      move: function (from, to) { return call('fs:move', from, to); },
      delete: function (uri, idempotent) { return call('fs:delete', uri, idempotent); },
      download: function (url, to, options) { return call('fs:download', url, to, options); },
      freeSpace: function () { return call('fs:freeSpace'); },
      openHandle: function (uri) { return call('fs:openHandle', uri); },
      readBytes: function (handleId, length) {
        return call('fs:readBytes', handleId, length).then(function (b64) { return base64ToBytes(b64); });
      },
      closeHandle: function (handleId) { return call('fs:closeHandle', handleId); },
      sync: {
        stat: function (uri) { return syncCall('fs:sync:stat', uri); },
        openHandle: function (uri) { return syncCall('fs:sync:openHandle', uri); },
        readBytes: function (handleId, length) { return base64ToBytes(syncCall('fs:sync:readBytes', handleId, length)); },
        writeBytes: function (handleId, bytes) { return syncCall('fs:sync:writeBytes', handleId, bytesToBase64(bytes)); },
        closeHandle: function (handleId) { return syncCall('fs:sync:closeHandle', handleId); },
        create: function (uri, options) { return syncCall('fs:sync:create', uri, options); },
        writeAll: function (uri, bytes) { return syncCall('fs:sync:writeAll', uri, bytesToBase64(bytes)); },
        readAll: function (uri) { return base64ToBytes(syncCall('fs:sync:readAll', uri)); },
        delete: function (uri) { return syncCall('fs:sync:delete', uri); },
      },
    },
    secret: {
      available: function () { return call('secret:available'); },
      get: function (id) { return call('secret:get', id); },
      set: function (id, value) { return call('secret:set', id, value); },
      remove: function (id) { return call('secret:remove', id); },
    },
    dialog: {
      alert: function (title, message, buttons) { return call('dialog:alert', title, message, buttons); },
      open: function (filters, multi) { return call('dialog:open', filters, multi); },
      save: function (defaultName, filters) { return call('dialog:save', defaultName, filters); },
      reveal: function (target) { return call('dialog:reveal', target); },
    },
    media: {
      pick: function (kind) { return call('media:pick', kind); },
    },
    backup: {
      pick: function () { return call('backup:pick'); },
      saveAs: function (sourceUri, defaultName, filters) { return call('backup:saveAs', sourceUri, defaultName, filters); },
      pickCard: function () { return call('card:pick'); },
    },
    clipboard: {
      write: function (text) { return call('clipboard:write', text); },
      read: function () { return call('clipboard:read'); },
    },
    notify: {
      show: function (payload) { return call('notify:show', payload); },
      onClick: onEventSet('notify:click'),
    },
    books: {
      docxXml: function (base64) { return call('books:docxXml', { base64: base64 }); },
    },
    overlay: {
      start: function () { return call('overlay:start'); },
      stop: function () { return call('overlay:stop'); },
      state: function () { return call('overlay:state'); },
    },
    capture: {
      appScreen: function () { return call('capture:appScreen'); },
      screen: function () { return call('capture:screen'); },
    },
    http: {
      start: function (payload) { return call('http:start', payload); },
      abort: function (requestId) { return call('http:abort', requestId); },
      onEvent: onEventSet('http:event'),
    },
    agent: {
      env: function () { return call('agent:env'); },
      pickWorkspace: function (options) { return call('agent:pickWorkspace', options); },
      defaultWorkspace: function () { return call('agent:defaultWorkspace'); },
      read: function (payload) { return call('agent:read', payload); },
      write: function (payload) { return call('agent:write', payload); },
      edit: function (payload) { return call('agent:edit', payload); },
      applyPatch: function (payload) { return call('agent:applyPatch', payload); },
      glob: function (payload) { return call('agent:glob', payload); },
      grep: function (payload) { return call('agent:grep', payload); },
      listDir: function (payload) { return call('agent:listDir', payload); },
      resolvePath: function (payload) { return call('agent:resolvePath', payload); },
      instructions: function (payload) { return call('agent:instructions', payload); },
      skills: function (payload) { return call('agent:skills', payload); },
      skillRead: function (payload) { return call('agent:skillRead', payload); },
      shellExec: function (payload) { return call('agent:shellExec', payload); },
      pythonExec: function (payload) { return call('agent:pythonExec', payload); },
      cancel: function (callId) { return call('agent:cancel', callId); },
      jobList: function () { return call('agent:jobList'); },
      jobOutput: function (payload) { return call('agent:jobOutput', payload); },
      jobKill: function (payload) { return call('agent:jobKill', payload); },
      sessionList: function () { return call('agent:sessionList'); },
      sessionRead: function (id) { return call('agent:sessionRead', id); },
      sessionWrite: function (payload) { return call('agent:sessionWrite', payload); },
      sessionDelete: function (id) { return call('agent:sessionDelete', id); },
      mcpConnect: function (payload) { return call('agent:mcpConnect', payload); },
      mcpCall: function (payload) { return call('agent:mcpCall', payload); },
      mcpDisconnect: function () { return call('agent:mcpDisconnect'); },
      onEvent: onEventSet('agent:event'),
    },
  };

  window.easychat2 = bridge;

  // The overlay window uses Electron's -webkit-app-region: drag in its CSS; WebView2
  // does not implement that, so emulate dragging for the overlay page here.
  if (String(window.location.hash || '') === '#overlay') {
    document.addEventListener('mousedown', function (event) {
      if (event.button !== 0) return;
      var target = event.target;
      if (target && target.closest && target.closest('button')) return;
      var lastX = event.screenX;
      var lastY = event.screenY;
      function onMove(ev) {
        var dx = ev.screenX - lastX;
        var dy = ev.screenY - lastY;
        if (!dx && !dy) return;
        lastX = ev.screenX;
        lastY = ev.screenY;
        call('overlay:move', dx, dy).catch(function () {});
      }
      function onUp() {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
      }
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
  }
})();

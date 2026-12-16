// 桌面语音消息的纯函数口径（Node 可直测）：录音 MIME 协商、文件后缀/命名、计时格式化。
//
// 手机侧用 expo-audio 的 AudioRecorder（原生 m4a）；桌面渲染层用 Chromium 的
// MediaRecorder（webm/opus 或 ogg/opus）。两边共用同一套时长口径（voiceDuration.js）
// 与语音消息构造（voiceMessages.js）；mime 随消息存，播放按消息的 mime 走。

export const RECORDER_MIME_CANDIDATES = Object.freeze([
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
  'audio/ogg',
]);

// 优先带 opus 编码的 webm（Chromium 在 Windows/macOS/Linux 都支持）；都不支持时
// 返回 'audio/webm'（MediaRecorder 不传 mimeType 时默认就是它）。
export function pickRecorderMime(isSupported) {
  const check = typeof isSupported === 'function' ? isSupported : () => false;
  for (const mime of RECORDER_MIME_CANDIDATES) {
    try {
      if (check(mime)) return mime;
    } catch (error) {}
  }
  return 'audio/webm';
}

export function voiceExtensionForMime(mime) {
  const value = String(mime || '').toLowerCase();
  if (value.includes('ogg')) return 'ogg';
  if (value.includes('mp4') || value.includes('m4a') || value.includes('aac')) return 'm4a';
  if (value.includes('mpeg') || value.includes('mp3')) return 'mp3';
  if (value.includes('wav')) return 'wav';
  return 'webm';
}

export function voiceFileName(stamp, random, mime) {
  const stampPart = Math.max(0, Math.floor(Number(stamp) || 0)).toString(36);
  const randPart = String(random || '').replace(/[^a-z0-9]/gi, '').slice(0, 8).toLowerCase() || 'voice';
  return `voice-${stampPart}-${randPart}.${voiceExtensionForMime(mime)}`;
}

// 录音时长显示：0:07（秒级向上取整，避免 0:00 看起来没在录）。
export function formatRecordingElapsed(elapsedMs) {
  const totalSeconds = Math.max(0, Math.ceil((Number(elapsedMs) || 0) / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds < 10 ? '0' : ''}${seconds}`;
}

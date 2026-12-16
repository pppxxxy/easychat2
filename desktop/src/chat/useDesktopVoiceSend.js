// 桌面语音消息：录音（MediaRecorder）→ 转写（共享 transcribeAudio）→ 语音消息发送。
//
// 与手机 ChatScreen 的 onStartVoice / onStopVoice 同口径：
//   · 单聊、非群聊、就绪且未在发送 / 多选；
//   · 未选开场白时先走开场白选择（与发送同一条前置分支）；
//   · 时长口径复用共享 voiceDuration.js（<0.5s 丢弃提示、到 60s 上限自动停并保留）；
//   · 转写来源走共享 resolveCharacterTranscription（角色专属配置优先）；
//     无来源 / 该来源不支持 / 网络失败都给明确提示，仍以占位文本发送（不阻断）；
//   · 转写文本回填输入框（让用户可见），消息本体是语音气泡（共享 createVoiceMessage）。
//
// 与手机的唯一形态差异：手机是「按住说、松开发」（触摸习惯），桌面是「点一下开始、
// 再点结束并发送」（鼠标/键盘没有长按habit），旁边有取消按钮。
import { useCallback, useEffect, useRef, useState } from 'react';

import { maskSecrets } from '../../../src/storage/secrets.js';
import { markMediaWrite } from '../../../src/storage/mediaProtection.js';
import { recordDiagnostic } from '../../../src/storage/diagnostics.js';
import { resolveCharacterTranscription } from '../../../src/character/runtimeConfig.js';
import {
  isUnsupportedTranscriptionError,
  transcribeAudio,
} from '../../../src/transcription.js';
import { classifyRecordingDuration, MAX_DURATION_MS } from '../../../src/chat/voiceDuration.js';
import { setInput } from '../../../src/chat/inputStore.js';
import { useTranslation } from '../../../src/i18n/I18nContext.js';
import { Alert } from '../platform/alert.js';
import { getBridge } from '../platform/bridge.js';
import { documentDirectory } from '../platform/fileSystem.js';
import { pickRecorderMime, voiceFileName } from './desktopVoice.js';

async function blobToBase64(blob) {
  const buffer = await blob.arrayBuffer();
  return Buffer.from(buffer).toString('base64');
}

export default function useDesktopVoiceSend({
  ready,
  isSending,
  isGroup,
  sessionOwnerMissing,
  selectionOpen,
  greetingReady,
  activeSessionId,
  characterId,
  captureSessionGuard,
  isSessionGuardCurrent,
  sendMessage,
  requestGreeting,
}) {
  const { t } = useTranslation();
  const tRef = useRef(t);
  tRef.current = t;
  const [recording, setRecording] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [busy, setBusy] = useState(false);
  const recordingRef = useRef(false);
  const busyRef = useRef(false);
  const recorderRef = useRef(null);
  const streamRef = useRef(null);
  const pickedMimeRef = useRef('audio/webm');
  const chunksRef = useRef([]);
  const startedAtRef = useRef(0);
  const limitReachedRef = useRef(false);
  const tickRef = useRef(null);
  const autoStopRef = useRef(null);
  const unsupportedTranscriptionRef = useRef({});
  const stopSendRef = useRef(null);

  const clearTimers = useCallback(() => {
    if (tickRef.current) {
      clearInterval(tickRef.current);
      tickRef.current = null;
    }
    if (autoStopRef.current) {
      clearTimeout(autoStopRef.current);
      autoStopRef.current = null;
    }
  }, []);

  const releaseStream = useCallback(() => {
    const stream = streamRef.current;
    streamRef.current = null;
    if (!stream || typeof stream.getTracks !== 'function') return;
    try {
      stream.getTracks().forEach(track => {
        try { track.stop(); } catch (error) {}
      });
    } catch (error) {}
  }, []);

  const voiceEnabled = !isGroup && !sessionOwnerMissing && ready;

  // 结束录音：落盘返回 { uri, mime, durationMs, stoppedByLimit }；过短丢弃并抛错。
  const finishRecording = useCallback(async () => {
    clearTimers();
    const recorder = recorderRef.current;
    recorderRef.current = null;
    recordingRef.current = false;
    setRecording(false);
    if (!recorder) {
      releaseStream();
      return null;
    }
    if (recorder.state !== 'inactive') {
      await new Promise(resolve => {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          resolve();
        };
        try {
          recorder.addEventListener('stop', done, { once: true });
          recorder.stop();
        } catch (error) {
          done();
        }
      });
    }
    releaseStream();
    const chunks = chunksRef.current;
    chunksRef.current = [];
    const elapsed = Date.now() - startedAtRef.current;
    const durationClass = classifyRecordingDuration(elapsed);
    if (durationClass === 'tooShort') {
      throw new Error(tRef.current('chat.voice.error.tooShort'));
    }
    const mime = String(recorder.mimeType || pickedMimeRef.current || 'audio/webm');
    const blob = new Blob(chunks, { type: mime });
    const base64 = await blobToBase64(blob);
    const bridge = getBridge();
    const directory = `${documentDirectory}voice/`;
    const uri = `${directory}${voiceFileName(Date.now(), Math.random().toString(36).slice(2), mime)}`;
    try {
      await bridge.fs.mkdir(directory, true);
      // 先登记保护再写盘（与手机 persistVoiceFile 同序）。
      markMediaWrite(uri);
      await bridge.fs.write(uri, base64, 'base64');
    } catch (error) {
      try { await bridge.fs.delete(uri, true); } catch (deleteError) {}
      throw error;
    }
    return {
      uri,
      mime,
      durationMs: elapsed,
      stoppedByLimit: limitReachedRef.current || durationClass === 'tooLong',
    };
  }, [clearTimers, releaseStream]);

  const startRecording = useCallback(async () => {
    if (!voiceEnabled || isSending || selectionOpen || busyRef.current || recordingRef.current) return false;
    if (!isGroup && !greetingReady) {
      if (typeof requestGreeting === 'function') {
        requestGreeting(activeSessionId ? 'reselect' : 'new');
      }
      return false;
    }
    const media = typeof navigator !== 'undefined' ? navigator.mediaDevices : null;
    const Recorder = typeof globalThis !== 'undefined' ? globalThis.MediaRecorder : null;
    if (!media || typeof media.getUserMedia !== 'function' || typeof Recorder !== 'function') {
      throw new Error(tRef.current('chat.voice.error.unsupported'));
    }
    let stream;
    try {
      stream = await media.getUserMedia({ audio: true });
    } catch (error) {
      const name = String((error && error.name) || '');
      if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
        throw new Error(tRef.current('chat.voice.error.micPermission'));
      }
      throw new Error(tRef.current('chat.voice.error.unsupported'));
    }
    const mime = pickRecorderMime(candidate => (
      typeof Recorder.isTypeSupported === 'function' && Recorder.isTypeSupported(candidate)
    ));
    let recorder;
    try {
      recorder = new Recorder(stream, { mimeType: mime });
    } catch (error) {
      try {
        recorder = new Recorder(stream);
      } catch (fallbackError) {
        try { stream.getTracks().forEach(track => track.stop()); } catch (stopError) {}
        throw new Error(tRef.current('chat.voice.error.unsupported'));
      }
    }
    chunksRef.current = [];
    recorder.ondataavailable = event => {
      const chunk = event && event.data;
      if (chunk && chunk.size > 0) chunksRef.current.push(chunk);
    };
    streamRef.current = stream;
    recorderRef.current = recorder;
    pickedMimeRef.current = mime;
    startedAtRef.current = Date.now();
    limitReachedRef.current = false;
    setElapsedMs(0);
    recordingRef.current = true;
    setRecording(true);
    try {
      recorder.start();
    } catch (error) {
      recorderRef.current = null;
      recordingRef.current = false;
      setRecording(false);
      releaseStream();
      throw new Error(tRef.current('chat.voice.error.unsupported'));
    }
    tickRef.current = setInterval(() => {
      setElapsedMs(Date.now() - startedAtRef.current);
    }, 250);
    // 到 60 秒上限自动停 + 照常转写发送（手机同一承诺：已录内容保留、不丢）。
    autoStopRef.current = setTimeout(() => {
      autoStopRef.current = null;
      if (!recordingRef.current) return;
      limitReachedRef.current = true;
      stopSendRef.current?.();
    }, MAX_DURATION_MS);
    return true;
  }, [activeSessionId, greetingReady, isGroup, isSending, releaseStream, requestGreeting, selectionOpen, voiceEnabled]);

  const start = useCallback(async () => {
    try {
      return await startRecording();
    } catch (error) {
      Alert.alert(
        tRef.current('chat.voice.startFail.title'),
        maskSecrets((error && error.message) || tRef.current('chat.voice.startFail.body'))
      );
      return false;
    }
  }, [startRecording]);

  const cancel = useCallback(async () => {
    clearTimers();
    const recorder = recorderRef.current;
    recorderRef.current = null;
    recordingRef.current = false;
    setRecording(false);
    setElapsedMs(0);
    if (recorder) {
      try {
        if (recorder.state !== 'inactive') recorder.stop();
      } catch (error) {}
    }
    chunksRef.current = [];
    releaseStream();
  }, [clearTimers, releaseStream]);

  const stopAndSend = useCallback(async () => {
    if (busyRef.current || !recordingRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    let audio = null;
    try {
      audio = await finishRecording();
      if (audio && audio.stoppedByLimit) {
        Alert.alert(tRef.current('chat.voice.autoStop.title'), tRef.current('chat.voice.autoStop.body'));
      }
    } catch (error) {
      Alert.alert(
        tRef.current('chat.voice.recordFail.title'),
        maskSecrets((error && error.message) || tRef.current('common.error.retry'))
      );
      busyRef.current = false;
      setBusy(false);
      return false;
    }
    if (!audio || !audio.uri) {
      busyRef.current = false;
      setBusy(false);
      return false;
    }
    const guard = captureSessionGuard();
    let text = '';
    try {
      const target = await resolveCharacterTranscription(characterId);
      if (target.source === 'none') {
        Alert.alert(tRef.current('chat.voice.noTranscription.title'), tRef.current('chat.voice.noTranscription.body'));
      }
      const knownBySession = unsupportedTranscriptionRef.current;
      const sessionKey = String((guard && guard.sessionId) || '');
      if (target.source !== 'none' && knownBySession[sessionKey] !== target.url) {
        try {
          const result = await transcribeAudio({ config: target, fileUri: audio.uri, mime: audio.mime });
          text = String((result && result.text) || '').trim();
        } catch (error) {
          if (isUnsupportedTranscriptionError(error)) {
            knownBySession[sessionKey] = target.url;
            Alert.alert(tRef.current('chat.voice.unsupported.title'), tRef.current('chat.voice.unsupported.body'));
          } else {
            recordDiagnostic('api', error, 'voice-transcribe');
            Alert.alert(
              tRef.current('chat.voice.transcribeFail.title'),
              tRef.current('chat.voice.transcribeFail.body', {
                reason: String((error && error.message) || tRef.current('chat.voice.unknownReason')),
              })
            );
          }
        }
      }
    } catch (error) {}
    if (!isSessionGuardCurrent(guard)) {
      busyRef.current = false;
      setBusy(false);
      return false;
    }
    if (text) setInput(text);
    try {
      return await sendMessage(text, [], guard, {
        uri: audio.uri,
        mime: audio.mime,
        durationMs: audio.durationMs,
        text,
      });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [captureSessionGuard, characterId, finishRecording, isSessionGuardCurrent, sendMessage]);

  useEffect(() => {
    stopSendRef.current = stopAndSend;
  }, [stopAndSend]);

  // 卸载/切走：停录并释放麦克风（否则录音一直占着设备，离开聊天页别的应用录不了）。
  useEffect(() => () => {
    clearTimers();
    const recorder = recorderRef.current;
    recorderRef.current = null;
    recordingRef.current = false;
    if (recorder) {
      try { if (recorder.state !== 'inactive') recorder.stop(); } catch (error) {}
    }
    releaseStream();
  }, [clearTimers, releaseStream]);

  return {
    recording,
    elapsedMs,
    busy,
    start,
    stopAndSend,
    cancel,
    voiceEnabled,
  };
}

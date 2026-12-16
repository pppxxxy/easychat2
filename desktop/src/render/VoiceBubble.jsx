// 语音消息气泡（桌面）：显示时长与播放/暂停，播放本机音频文件。
//
// 与手机 VoiceBubble 同一判据：message.audio = { uri, mime, durationMs }。
// 播放走 platform/audio（HTMLAudioElement，桌面已用于云 TTS 播放）；URI 经
// mediaUrl 转 easychat2-media://（voice/ 在允许目录内）。文件缺失/损坏时显示
// 「语音不可用」，不阻断聊天（与手机同一提示词条）。
import { useCallback, useEffect, useRef, useState } from 'react';

import { formatVoiceDuration } from '../../../src/chat/voiceMessages.js';
import { useTranslation } from '../../../src/i18n/I18nContext.js';
import { mediaUrl } from '../platform/mediaUrl.js';
import { createAudioPlayer } from '../platform/audio.js';

export default function VoiceBubble({ message, isUser = false, palette, fonts }) {
  const { t } = useTranslation();
  const audio = (message && message.audio) || {};
  const uri = String(audio.uri || '');
  const [state, setState] = useState('idle'); // idle | playing | error
  const playerRef = useRef(null);
  const subscriptionRef = useRef(null);

  const cleanup = useCallback(() => {
    if (subscriptionRef.current) {
      try { subscriptionRef.current.remove(); } catch (error) {}
      subscriptionRef.current = null;
    }
    if (playerRef.current) {
      try { playerRef.current.pause(); } catch (error) {}
      try { playerRef.current.remove(); } catch (error) {}
      playerRef.current = null;
    }
  }, []);

  useEffect(() => cleanup, [cleanup]);

  const stop = useCallback(() => {
    cleanup();
    setState('idle');
  }, [cleanup]);

  const play = useCallback(() => {
    if (state === 'playing') {
      stop();
      return;
    }
    const source = uri ? (mediaUrl(uri) || (/^https?:/i.test(uri) ? uri : null)) : null;
    if (!source) {
      setState('error');
      return;
    }
    cleanup();
    try {
      const player = createAudioPlayer({ uri: source });
      playerRef.current = player;
      subscriptionRef.current = player.addListener('playbackStatusUpdate', status => {
        if (!status) return;
        if (status.didJustFinish) {
          stop();
        } else if (status.error || status.isLoaded === false) {
          cleanup();
          setState('error');
        }
      });
      player.play();
      setState('playing');
    } catch (error) {
      cleanup();
      setState('error');
    }
  }, [cleanup, state, stop, uri]);

  const foreground = isUser ? palette.primaryContrast : palette.accentText || palette.text;
  const background = isUser ? palette.primary : palette.surfaceAlt;
  if (state === 'error') {
    return (
      <span style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        padding: '7px 12px',
        borderRadius: 999,
        background: palette.surfaceAlt,
        color: palette.textFaint,
        fontSize: fonts.scaled(12),
      }}
      >
        <span aria-hidden="true">⚠</span>
        {t('chat.voice.unavailable')}
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={event => {
        event.stopPropagation();
        play();
      }}
      aria-label={state === 'playing' ? t('chat.voice.stopA11y') : t('chat.voice.playA11y')}
      title={state === 'playing' ? t('chat.voice.stopA11y') : t('chat.voice.playA11y')}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 8,
        padding: '7px 14px',
        borderRadius: 999,
        border: 'none',
        background,
        color: foreground,
        cursor: 'pointer',
        fontSize: fonts.scaled(12),
        fontWeight: 600,
      }}
    >
      <span aria-hidden="true" style={{ fontSize: 15, lineHeight: 1 }}>{state === 'playing' ? '⏸' : '▶'}</span>
      <span aria-hidden="true" style={{
        display: 'inline-block',
        width: 26,
        height: 2,
        borderRadius: 2,
        background: 'currentColor',
        opacity: 0.55,
      }}
      />
      <span>{formatVoiceDuration(audio.durationMs)}</span>
    </button>
  );
}

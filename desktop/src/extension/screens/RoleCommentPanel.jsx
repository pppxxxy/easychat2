// 角色评论（桌面）：音乐/书籍共用的「和角色一起听/读」面板。
//
// 与手机同一套链路（不重写提示词）：
//   · 提示词：music/commentPrompts 的 buildOpeningCommentPrompt / buildTriggerCommentPrompt，
//     books/commentPrompts 的 buildPassageCommentPrompt；
//   · 请求体：prompt/chatPipeline 的 buildRequestMessages + filterRequestMedia（可附 30 秒音频片段）；
//   · 落库：appendMusicComment / appendBookComment（含损坏保护与串行队列）。
// 触发方式：音乐——开播自动开场、播到打点自动评论（宿主经 request 传入）、手动按钮；
// 书籍——由宿主传入当前页/章摘录（excerpt），按钮让角色聊聊这段。
import { useCallback, useEffect, useRef, useState } from 'react';

import { useApp } from '../../../../src/context/AppContext.js';
import { useTranslation } from '../../../../src/i18n/I18nContext.js';
import { getApiConfigs } from '../../../../src/storage/apiConfigs.js';
import { getEnabledGlobalPresetPrompts } from '../../../../src/storage/globalPresets.js';
import { getUserProfile } from '../../../../src/storage/personas.js';
import { getConfigFingerprint, sendChatMessage } from '../../../../src/network/api.js';
import { buildRequestMessages, filterRequestMedia } from '../../../../src/prompt/chatPipeline.js';
import { appendBookComment, getBookComments } from '../../../../src/books/comments.js';
import { buildPassageCommentPrompt } from '../../../../src/books/commentPrompts.js';
import { appendMusicComment, getMusicComments } from '../../../../src/music/comments.js';
import {
  MUSIC_AUDIO_MAX_BYTES,
  buildOpeningCommentPrompt,
  buildTriggerCommentPrompt,
  canAttachSongAudio,
  resolveOnlineAudioSupport,
} from '../../../../src/music/commentPrompts.js';
import {
  MUSIC_CLIP_SAMPLE_RATES,
  MUSIC_CLIP_SECONDS,
  getMusicClipSettings,
  saveMusicClipSettings,
} from '../../../../src/storage/settings.js';
import { Button, Card, Row, Select, TextInput } from '../../settings/ui.jsx';
import { Alert } from '../../platform/alert.js';
import { getBridge } from '../../platform/bridge.js';

function formatAt(ms) {
  const value = Number(ms);
  if (!Number.isFinite(value) || value <= 0) return '';
  const total = Math.round(value / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export default function RoleCommentPanel({
  kind,
  target,
  palette,
  fonts,
  onCountChange,
  onQuoteComment = null,
  // 音乐：打点触发/开播自动开场由宿主以 request={seq, kind, atMs, note} 传入。
  request = null,
  clipAudio = null,
  positionMs = 0,
  // 书籍：当前页/章摘录与章节锚点。
  chapterTitle = '',
  chapterBlockIndex = 0,
  excerpt = '',
}) {
  const { t } = useTranslation();
  const { characters } = useApp();
  const isMusic = kind === 'music';
  const targetId = String((target && target.id) || '');
  const [list, setList] = useState([]);
  const [corrupt, setCorrupt] = useState(false);
  const [roleId, setRoleId] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [clipSettings, setClipSettings] = useState({ clipSeconds: 30, sampleRate: 16000 });
  const [audioSupported, setAudioSupported] = useState(false);
  const busyRef = useRef(false);
  const roleIdRef = useRef(roleId);
  roleIdRef.current = roleId;
  const targetRef = useRef(target);
  targetRef.current = target;
  const lastSeqRef = useRef(0);

  const load = useCallback(async () => {
    if (!targetId) return;
    setCorrupt(false);
    try {
      const items = isMusic ? await getMusicComments(targetId) : await getBookComments(targetId);
      setList(Array.isArray(items) ? items : []);
    } catch (error) {
      // 读路径在损坏时会拒绝（不是返回空表）——如实提示，绝不显示「还没有评论」。
      setCorrupt(true);
      setList([]);
    }
  }, [isMusic, targetId]);

  useEffect(() => {
    setRoleId(current => {
      if (current && (Array.isArray(characters) ? characters : []).some(item => item.id === current)) return current;
      return (Array.isArray(characters) && characters[0]) ? String(characters[0].id || '') : '';
    });
  }, [characters]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (typeof onCountChange === 'function') onCountChange(list.length); }, [list.length, onCountChange]);

  // 当前模型是否具备听音频能力（UI 提示 + 是否附片段）；切角色/切歌时重读。
  useEffect(() => {
    if (!isMusic) return undefined;
    let cancelled = false;
    Promise.all([
      getApiConfigs().catch(() => ({ configs: [], activeId: '' })),
      getMusicClipSettings().catch(() => null),
    ]).then(([apiConfig, clip]) => {
      if (cancelled) return;
      setAudioSupported(resolveOnlineAudioSupport(apiConfig));
      if (clip) setClipSettings(clip);
    });
    return () => { cancelled = true; };
  }, [isMusic, roleId, targetId]);

  const updateClip = async patch => {
    const next = { ...clipSettings, ...patch };
    setClipSettings(next);
    try {
      await saveMusicClipSettings(next);
    } catch (error) {}
  };

  // 单次生成（音乐 kind: manual/opening/trigger；书籍：manual）。
  const generate = useCallback(async ({ kind: requestKind = 'manual', atMs = 0, noteText = '', excerptText = '' } = {}) => {
    const currentTarget = targetRef.current;
    if (!currentTarget || busyRef.current) return;
    const character = (Array.isArray(characters) ? characters : []).find(item => item.id === roleIdRef.current);
    if (!character) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const [profile, presets, apiConfig] = await Promise.all([
        getUserProfile().catch(() => null),
        getEnabledGlobalPresetPrompts().catch(() => []),
        getApiConfigs(),
      ]);
      const activeConfig = apiConfig.configs.find(item => item.id === apiConfig.activeId) || apiConfig.configs[0];
      if (!activeConfig) throw new Error(t('forge.error.noModel'));

      // 音乐：模型支持听音频时附 30 秒片段（裁剪失败退回整首原文件，再不行退回纯文字）。
      let songAudio = null;
      const canHear = isMusic && resolveOnlineAudioSupport(apiConfig);
      if (isMusic && canHear && currentTarget.uri) {
        const startMs = requestKind === 'opening' ? 0 : Math.max(0, Math.floor(Number(atMs) || 0));
        if (typeof clipAudio === 'function') {
          try {
            const clipped = await clipAudio({
              uri: currentTarget.uri,
              startMs,
              durationMs: Math.max(1, Number(clipSettings.clipSeconds) || 30) * 1000,
              sampleRate: Number(clipSettings.sampleRate) || 16000,
            });
            if (clipped && clipped.base64) songAudio = { base64: clipped.base64, mime: clipped.mime || 'audio/wav' };
          } catch (error) {
            songAudio = null;
          }
        }
        if (!songAudio && canAttachSongAudio(currentTarget, MUSIC_AUDIO_MAX_BYTES)) {
          try {
            const base64 = await getBridge().fs.read(currentTarget.uri, 'base64');
            if (base64) songAudio = { base64, mime: String(currentTarget.mime || '').trim() };
          } catch (error) {
            songAudio = null;
          }
        }
      }
      const withAudio = !!songAudio;
      const prompt = isMusic
        ? (requestKind === 'opening'
          ? buildOpeningCommentPrompt({ songName: currentTarget.name, durationMs: currentTarget.durationMs, withAudio })
          : buildTriggerCommentPrompt({
            songName: currentTarget.name,
            positionMs: Number(atMs) || 0,
            durationMs: currentTarget.durationMs,
            note: noteText,
            withAudio,
          }))
        : buildPassageCommentPrompt({
          bookName: String(currentTarget.name || ''),
          chapterTitle: String(chapterTitle || ''),
          excerpt: String(excerptText || ''),
        });

      const rawMessages = buildRequestMessages({
        character,
        historyMessages: [],
        userText: prompt,
        userProfile: profile || {},
        globalPresets: presets,
        summaryText: '',
        memorySnippets: '',
        pluginContext: '',
        images: [],
        quote: null,
        voiceAudio: songAudio,
      });
      const messages = filterRequestMedia(rawMessages, {
        allowVision: false,
        allowAudio: isMusic ? resolveOnlineAudioSupport(apiConfig) : false,
      });
      const reply = await sendChatMessage(messages, {
        stream: false,
        expectedConfigId: String(activeConfig.id || ''),
        expectedConfigFingerprint: getConfigFingerprint(activeConfig),
      });
      const text = String(reply == null ? '' : reply).trim();
      if (!text) throw new Error(t('forge.screen.error.emptyAiReply'));

      const base = {
        id: `c-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        characterId: String(character.id || ''),
        characterName: String(character.name || ''),
        text,
        createdAt: Date.now(),
        source: isMusic ? (requestKind === 'manual' ? 'manual' : requestKind) : 'manual',
      };
      if (isMusic) {
        await appendMusicComment(targetId, { ...base, atMs: requestKind === 'opening' ? 0 : Math.max(0, Math.floor(Number(atMs) || 0)) });
      } else {
        await appendBookComment(targetId, {
          ...base,
          anchor: {
            blockIndex: Number(chapterBlockIndex) || 0,
            anchorText: '',
            excerpt: String(excerptText || '').slice(0, 120),
          },
          chapterTitle: String(chapterTitle || ''),
        });
      }
      await load();
    } catch (error) {
      Alert.alert(
        t('forge.alert.generateFailed.title'),
        String((error && error.message) || t('forge.alert.generateFailed.bodyRetry'))
      );
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [chapterBlockIndex, chapterTitle, clipSettings.clipSeconds, clipSettings.sampleRate, clipAudio, characters, isMusic, load, t, targetId]);

  // 宿主自动请求（开场白 / 打点触发）：seq 变化时执行一次。
  useEffect(() => {
    if (!isMusic || !request || !request.seq) return;
    if (request.seq === lastSeqRef.current) return;
    if (String(request.songId || '') && String(request.songId || '') !== targetId) return;
    lastSeqRef.current = request.seq;
    if (!roleIdRef.current) return;
    generate({
      kind: request.kind === 'opening' ? 'opening' : 'trigger',
      atMs: request.atMs,
      noteText: request.note || '',
    });
  }, [isMusic, request, targetId, generate]);

  const ask = async () => {
    if (isMusic) {
      await generate({ kind: 'manual', atMs: Number(positionMs) || 0, noteText: note });
    } else {
      await generate({ kind: 'manual', excerptText: excerpt || note });
    }
  };

  if (!targetId) return null;

  const roleOptions = (Array.isArray(characters) ? characters : []).map(item => ({
    value: item.id,
    label: item.name || t('common.unnamedCharacter'),
  }));
  const selectedCharacter = (Array.isArray(characters) ? characters : []).find(item => item.id === roleId);
  const characterLabel = String((selectedCharacter && selectedCharacter.name) || '').trim() || t('common.characterFallback');

  return (
    <Card
      title={isMusic ? t('music.comments.title') : t('books.comments.title')}
      palette={palette}
      fonts={fonts}
    >
      {corrupt ? (
        <div style={{ fontSize: fonts.scaled(11), color: palette.danger || '#ff5a5f', lineHeight: 1.6 }}>
          {isMusic ? t('music.load.failed.body') : t('books.load.failed.body')}
        </div>
      ) : null}
      {/* 音频能力提示 + 切片设置（仅音乐；与手机 MusicScreen 同一份设置键）。 */}
      {isMusic && !audioSupported ? (
        <div style={{ fontSize: fonts.scaled(10), color: palette.textFaint, lineHeight: 1.6 }}>
          {t('music.comments.noAudio')}
        </div>
      ) : null}
      {isMusic && audioSupported ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={{ fontSize: fonts.scaled(10), color: palette.textMuted }}>{t('music.clip.duration')}</span>
          <Row>
            {MUSIC_CLIP_SECONDS.map(seconds => (
              <Button
                key={seconds}
                label={t('music.clip.seconds', { count: seconds })}
                onClick={() => updateClip({ clipSeconds: seconds })}
                palette={palette}
                fonts={fonts}
                primary={clipSettings.clipSeconds === seconds}
              />
            ))}
          </Row>
          <span style={{ fontSize: fonts.scaled(10), color: palette.textMuted }}>{t('music.clip.sampleRate')}</span>
          <Row>
            {MUSIC_CLIP_SAMPLE_RATES.map(rate => (
              <Button
                key={rate}
                label={t('music.clip.khz', { rate: rate / 1000 })}
                onClick={() => updateClip({ sampleRate: rate })}
                palette={palette}
                fonts={fonts}
                primary={clipSettings.sampleRate === rate}
              />
            ))}
          </Row>
        </div>
      ) : null}
      {!corrupt && list.length === 0 ? (
        <div style={{ fontSize: fonts.scaled(11), color: palette.textMuted }}>
          {isMusic
            ? (roleOptions.length > 0
              ? t('music.comments.empty', { character: characterLabel })
              : t('music.comments.empty.noCharacter'))
            : (roleOptions.length > 0
              ? t('books.comments.empty', { character: characterLabel })
              : t('books.comments.empty.noCharacter'))}
        </div>
      ) : null}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
        {list.map(comment => (
          <div
            key={comment.id}
            style={{
              fontSize: fonts.scaled(12),
              lineHeight: 1.65,
              borderLeft: `2px solid ${palette.primaryMuted || palette.primary}`,
              paddingLeft: 8,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'space-between' }}>
              <span style={{ fontWeight: 700, color: palette.textMuted }}>
                {comment.characterName || t('common.unnamedCharacter')}
                {comment.atMs ? ` · ${formatAt(comment.atMs)}` : ''}
                {comment.chapterTitle ? ` · ${comment.chapterTitle}` : ''}
              </span>
              {typeof onQuoteComment === 'function' && comment.characterId ? (
                <button
                  type="button"
                  onClick={() => onQuoteComment(comment)}
                  style={{
                    background: 'transparent',
                    border: 'none',
                    color: palette.primary,
                    cursor: 'pointer',
                    fontSize: fonts.scaled(10),
                    textDecoration: 'underline',
                    padding: 0,
                  }}
                >
                  {isMusic ? t('music.comments.quote') : t('books.comments.quote')}
                </button>
              ) : null}
            </div>
            {String(comment.text || '')}
          </div>
        ))}
      </div>
      <Row>
        {/* 音乐：手动打点说明；书籍：当前页摘录（为空时可手写摘录）。 */}
        <div style={{ flex: 1, minWidth: 140 }}>
          <TextInput
            value={note}
            onChange={setNote}
            placeholder={isMusic ? t('music.player.mark') : t('books.comments.title')}
            palette={palette}
            fonts={fonts}
          />
        </div>
      </Row>
      <Row>
        <Select
          value={roleId}
          options={roleOptions}
          onChange={setRoleId}
          palette={palette}
          fonts={fonts}
          disabled={roleOptions.length === 0 || busy}
        />
        <Button
          label={busy ? t('forge.screen.busy') : (isMusic
            ? t('chat.bubble.generateImage')
            : t('books.comments.generate', { character: characterLabel }))}
          onClick={ask}
          palette={palette}
          fonts={fonts}
          primary
          disabled={busy || !roleId}
        />
      </Row>
      <div style={{ fontSize: fonts.scaled(10), color: palette.textFaint, lineHeight: 1.6 }}>
        {t('desktop.roleComments.hint')}
      </div>
    </Card>
  );
}

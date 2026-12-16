// 音乐库（桌面）：查看 / 播放 / 删除已导入的本地音乐。
//
// 数据与判定全部复用共享层：
//   · music/library.js —— getMusicItems / deleteMusicItems（含分键损坏保护与陈键清扫）；
//   · music/importMusic.js —— 手机侧的导入编排；桌面用自己的文件选择对话框
//     （media:pick），因此这里只复用「落盘到 documents/music + 建索引」这条结果形状。
//
// 与手机的平台差异：手机上音乐靠 expo-audio 在原生侧播放；桌面用 <audio> 元素。
// 文件本身就在 documents/music/ 下（共享层的目录常量），媒体协议 mediaUrl() 能直接
// 喂给 <audio src>，不需要额外 IPC。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useApp } from '../../../../src/context/AppContext.js';
import { useTranslation } from '../../../../src/i18n/I18nContext.js';
import { deleteMusicItems, getMusicItems, saveMusicItem, saveMusicDuration } from '../../../../src/music/library.js';
import { MUSIC_DIR_NAME, normalizeMusicItem } from '../../../../src/music/library.js';
import { deleteMusicCommentsForSongs } from '../../../../src/music/comments.js';
import { purgeSongsFromPlaylists } from '../../../../src/music/playlists.js';
import { markMediaWrite } from '../../../../src/storage/mediaProtection.js';
import { Alert } from '../../platform/alert.js';
import { getBridge } from '../../platform/bridge.js';
import useDesktopMusicPlayer from './useDesktopMusicPlayer.js';
import useDesktopMusicClips from './useDesktopMusicClips.js';
import { makeTriggerId } from '../../../../src/music/triggers.js';
import { saveMusicTriggers } from '../../../../src/music/library.js';
import { documentDirectory } from '../../platform/fileSystem.js';
import { mediaUrl } from '../../platform/mediaUrl.js';
import { Button, Card, Row } from '../../settings/ui.jsx';
import MusicPlaylistPanel from './MusicPlaylistPanel.jsx';
import RoleCommentPanel from './RoleCommentPanel.jsx';

// 秒 → mm:ss（播放进度用；毫秒版是上面的 formatDuration）。
function formatClock(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const minutes = Math.floor(total / 60);
  return `${minutes}:${String(total % 60).padStart(2, '0')}`;
}

function formatDuration(ms) {
  const value = Number(ms);
  if (!Number.isFinite(value) || value <= 0) return '--:--';
  const total = Math.round(value / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export default function MusicScreen({ palette, fonts, onOpenChat = null }) {
  const { t } = useTranslation();
  const { ensureCharacterSession, setPendingQuote, switchSession } = useApp();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  // 歌单筛选后的可见曲目（空数组 = 未启用歌单，显示全部）。
  const [visibleItems, setVisibleItems] = useState([]);
  // 播放器：上/下一首、前后 15 秒、倍速、播放模式全部走共享纯函数
  // （music/playerSettingsPure.js），桌面只把它作用到 <audio> 上。
  const player = useDesktopMusicPlayer({
    items,
    onDurationKnown: durationMs => {
      const id = playerRef.current ? playerRef.current.playingId : '';
      if (!id) return;
      saveMusicDuration(id, durationMs).catch(() => {});
      setItems(current => current.map(item => (item.id === id ? { ...item, durationMs } : item)));
    },
  });
  // 切片 + 自动评论：判定全在共享层（triggers.js / commentPrompts.js），
  // 桌面只需把播放进度接上去（手机走隐藏 WebView，桌面直接 AudioContext）。
  const clips = useDesktopMusicClips({
    onTriggerFired: crossed => {
      // 打点被播到：把这一批打点交给当前曲目的评论面板去生成评论。
      const first = Array.isArray(crossed) ? crossed[0] : null;
      if (first) {
        setAutoRequest({
          seq: (autoSeqRef.current += 1),
          songId: playerRef.current ? playerRef.current.playingId : '',
          kind: 'trigger',
          atMs: Number(first.atMs) || 0,
          note: String(first.note || ''),
        });
      }
    },
  });
  // 自动请求（开播开场白 / 播到打点）：交给 RoleCommentPanel 的 request prop。
  const [autoRequest, setAutoRequest] = useState(null);
  const autoSeqRef = useRef(0);
  const openingDoneRef = useRef('');
  const audioRef = player.audioRef;
  const playingId = player.playingId;
  const playerRef = useRef(null);
  playerRef.current = player;

  // 开播自动开场评论：每首歌首次播放时触发一次（与手机 openingDoneRef 同口径）。
  useEffect(() => {
    if (!playingId) return;
    if (openingDoneRef.current === playingId) return;
    openingDoneRef.current = playingId;
    setAutoRequest({
      seq: (autoSeqRef.current += 1),
      songId: playingId,
      kind: 'opening',
      atMs: 0,
      note: '',
    });
  }, [playingId]);

  // 接话：切到该角色当前会话并把评论作为引用带入输入区（与手机 handleQuoteComment 同口径）。
  const handleQuoteComment = async comment => {
    if (!comment || !comment.characterId) return;
    try {
      const session = await ensureCharacterSession(comment.characterId);
      if (!session || !session.id) throw new Error('no-session');
      setPendingQuote({
        sessionId: session.id,
        payload: {
          id: '',
          name: comment.characterName || t('common.characterFallback'),
          role: 'assistant',
          text: comment.text,
        },
      });
      if (typeof switchSession === 'function') await switchSession(session.id).catch(() => {});
      if (typeof onOpenChat === 'function') onOpenChat();
    } catch (error) {
      Alert.alert(t('music.comments.quoteFailed.title'), t('music.comments.quoteFailed.body'));
    }
  };

  const removeTriggerById = triggerId => {
    const current = items.find(entry => entry.id === playingId);
    if (!current) return;
    const next = (Array.isArray(current.triggers) ? current.triggers : []).filter(item => item.id !== triggerId);
    saveMusicTriggers(playingId, next)
      .then(saved => {
        setItems(list => list.map(entry => (entry.id === playingId ? { ...entry, triggers: (saved && saved.triggers) || next } : entry)));
      })
      .catch(() => {});
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const list = await getMusicItems();
      setItems(list);
    } catch (error) {
      // 读失败（损坏）不伪装成空库：保留当前列表并告知，避免用户以为音乐被删了。
      Alert.alert(t('music.load.failed.title'), t('music.load.failed.body'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => { load(); }, [load]);

  // 导入：桌面走 media.pick（多选），把文件复制进 documents/music/ 后建索引。
  const importFiles = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await getBridge().media.pick('audio');
      const picked = result && !result.canceled && Array.isArray(result.items) ? result.items : [];
      for (const item of picked) {
        const ext = (String(item.uri || '').split('.').pop() || 'mp3').slice(0, 5);
        const id = `music-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const destination = `${documentDirectory}${MUSIC_DIR_NAME}/${id}.${ext}`;
        await getBridge().fs.copy(item.uri, destination);
        // 登记媒体写入：备份导出时不会把这些文件当孤儿清掉。
        markMediaWrite(destination);
        await saveMusicItem(normalizeMusicItem({
          id,
          name: String(item.name || '').replace(/\.[^.]+$/, '') || id,
          uri: destination,
          size: Number(item.size) || 0,
          mime: String(item.mime || ''),
          addedAt: Date.now(),
        }));
        getBridge().fs.delete(item.uri, true).catch(() => {});
      }
      await load();
    } catch (error) {
      Alert.alert(t('settings.api.saved.title'), t('common.error.storageOrPermission'));
    } finally {
      setBusy(false);
    }
  };

  const removeItem = item => {
    if (!item || busy) return;
    Alert.alert(t('common.delete'), item.name, [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.delete'),
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          try {
            // 删掉正在播的那首：先停播，再删（否则 audio 会继续读已删文件）。
            if (playingId === item.id) player.pause();
            await deleteMusicItems([item.id]);
            // 与手机 handleDelete 同口径：评论、歌单引用、音频文件一并清理。
            deleteMusicCommentsForSongs([item.id]).catch(() => {});
            purgeSongsFromPlaylists([item.id]).catch(() => {});
            if (item.uri) getBridge().fs.delete(item.uri, true).catch(() => {});
            await load();
          } catch (error) {
            Alert.alert(t('settings.api.saved.title'), t('common.error.storageOrPermission'));
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  };

  const play = item => {
    if (!item) return;
    const src = mediaUrl(item.uri);
    if (!src) {
      Alert.alert(t('chat.bubble.mediaMissing'), t('chat.bubble.mediaMissingHint'));
      return;
    }
    player.toggle(item, src);
  };

  const total = useMemo(() => items.length, [items]);
  // 歌单筛选生效时只显示选中歌单里的歌；未选歌单（visibleItems 为空）显示全部。
  const shownItems = useMemo(
    () => (Array.isArray(visibleItems) && visibleItems.length > 0 ? visibleItems : items),
    [visibleItems, items]
  );
  const playingItem = items.find(entry => entry.id === playingId) || null;

  return (
    <div style={{ flex: 1, overflow: 'auto', padding: 16, minWidth: 0 }}>
      <Card
        title={t('music.title')}
        hint={t('music.empty.body')}
        palette={palette}
        fonts={fonts}
      >
        <Row>
          <Button
            label={busy ? t('backup.progress.ratio') : t('music.import')}
            onClick={importFiles}
            palette={palette}
            fonts={fonts}
            primary
            disabled={busy}
          />
          <Button
            label={loading ? t('backup.progress.ratio') : t('ext.home.music.summary', { count: total })}
            onClick={load}
            palette={palette}
            fonts={fonts}
            disabled={loading}
          />
        </Row>
        {/* 歌单（复用共享 useMusicPlaylists）：筛选回给本页控制列表显示。 */}
        <MusicPlaylistPanel
          items={items}
          palette={palette}
          fonts={fonts}
          onFilteredChange={setVisibleItems}
        />
        <audio
          ref={audioRef}
          onLoadedMetadata={player.handlers.onLoadedMetadata}
          onEnded={player.handlers.onEnded}
          onTimeUpdate={event => {
            player.handlers.onTimeUpdate(event);
            // 毫秒口径与共享 triggers 一致（手机同样用 ms）。
            const node = event.currentTarget;
            const positionMs = Math.round((Number(node.currentTime) || 0) * 1000);
            // 打点来自当前正在播的那首（audio 元素在卡片外，拿不到 item 变量）。
            const current = items.find(entry => entry.id === playingId);
            const triggers = Array.isArray(current && current.triggers) ? current.triggers : [];
            clips.onPositionChange(positionMs, triggers);
          }}
          style={{ display: 'none' }}
        />
        {/* 自绘控制条：手机有上/下一首、前后 15 秒、倍速、播放模式；<audio controls>
            只有系统默认那几项，且样式随平台漂移，所以这里自己画。 */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
          <Button label={t('music.a11y.prev')} onClick={() => player.step(-1)} palette={palette} fonts={fonts} />
          <Button
            label={t('music.a11y.back15')}
            onClick={() => player.seekBy(-player.seekStepSeconds)}
            palette={palette}
            fonts={fonts}
          />
          <Button
            label={playingId ? t('music.a11y.pause') : t('music.a11y.play')}
            onClick={() => {
              if (playingId) player.pause();
              else if (shownItems[0]) play(shownItems[0]);
            }}
            palette={palette}
            fonts={fonts}
            primary
          />
          <Button
            label={t('music.a11y.forward15')}
            onClick={() => player.seekBy(player.seekStepSeconds)}
            palette={palette}
            fonts={fonts}
          />
          <Button label={t('music.a11y.next')} onClick={() => player.step(1)} palette={palette} fonts={fonts} />
          <Button
            label={`${t('music.a11y.playMode')} · ${player.playModeLabel}`}
            onClick={player.cycleMode}
            palette={palette}
            fonts={fonts}
          />
          <Button
            label={`${t('music.a11y.rate')} · ${player.rateLabel}`}
            onClick={player.cycleRate}
            palette={palette}
            fonts={fonts}
          />
          {/* 打点：把当前播放位置记成一个触发点，播到那里时让角色评论。
              判定与存储都在共享层（triggers.js 的 makeTriggerId / normalizeTriggers）。 */}
          <Button
            label={t('music.player.mark')}
            onClick={() => {
              const node = audioRef.current;
              if (!node || !playingId) return;
              const atMs = Math.round((Number(node.currentTime) || 0) * 1000);
              const target = items.find(entry => entry.id === playingId);
              if (!target) return;
              // 共享 normalizeTriggers 的字段口径是 atMs（不是 positionMs）；
              // 同刻打点去重，避免同一秒叠出两条评论。
              const next = [
                ...(Array.isArray(target.triggers) ? target.triggers : []).filter(item => item.atMs !== atMs),
                { id: makeTriggerId(), atMs, note: '' },
              ];
              saveMusicTriggers(playingId, next)
                .then(saved => {
                  setItems(current => current.map(entry => (
                    entry.id === playingId ? { ...entry, triggers: (saved && saved.triggers) || next } : entry
                  )));
                })
                .catch(() => {});
            }}
            palette={palette}
            fonts={fonts}
            disabled={!playingId}
          />
          <span style={{ fontSize: fonts.scaled(10), color: palette.textFaint }}>
            {formatClock(player.position)} / {formatClock(player.duration)}
          </span>
        </div>
        {/* 进度条：拖动即跳转（与手机 progressBar 同一语义）。 */}
        <input
          type="range"
          min="0"
          max="1000"
          value={player.duration > 0 ? Math.round((player.position / player.duration) * 1000) : 0}
          onChange={event => player.seekTo(Number(event.target.value) / 1000)}
          aria-label={t('music.a11y.progressBar')}
          style={{ width: '100%', marginTop: 4 }}
        />
        {/* 时间轴打点：点时间跳过去，× 删除（与手机 trigger chips 同口径）。 */}
        {playingItem && Array.isArray(playingItem.triggers) && playingItem.triggers.length > 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 6 }}>
            <span style={{ fontSize: fonts.scaled(10), color: palette.textFaint }}>{t('music.triggers.hint')}</span>
            <Row>
              {playingItem.triggers.map(trigger => (
                <span key={trigger.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <Button
                    label={formatClock((Number(trigger.atMs) || 0) / 1000)}
                    onClick={() => {
                      const node = audioRef.current;
                      if (node) node.currentTime = (Number(trigger.atMs) || 0) / 1000;
                    }}
                    palette={palette}
                    fonts={fonts}
                  />
                  {trigger.note ? (
                    <span style={{ fontSize: fonts.scaled(10), color: palette.textMuted }}>{trigger.note}</span>
                  ) : null}
                  <Button
                    label="×"
                    onClick={() => removeTriggerById(trigger.id)}
                    palette={palette}
                    fonts={fonts}
                    tone={palette.danger || '#ff5a5f'}
                  />
                </span>
              ))}
            </Row>
          </div>
        ) : null}
      </Card>

      {shownItems.length === 0 && !loading ? (
        <Card palette={palette} fonts={fonts} title={t('music.empty.title')}>
          <div style={{ fontSize: fonts.scaled(12), color: palette.textMuted, lineHeight: 1.7 }}>
            {t('music.empty.body')}
          </div>
        </Card>
      ) : null}

      {/* 宽屏自适应网格：通栏卡片在 1280~2560px 下九成是空白，窄窗口自动退回单列。 */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 12 }}>
      {shownItems.map(item => (
        <Card key={item.id} palette={palette} fonts={fonts} title={item.name || t('common.unnamedCharacter')}>
          <Row>
            <Button
              label={playingId === item.id ? t('music.a11y.pause') : t('music.a11y.play')}
              onClick={() => play(item)}
              palette={palette}
              fonts={fonts}
              primary={playingId === item.id}
              disabled={busy}
            />
            <span style={{ fontSize: fonts.scaled(11), color: palette.textMuted }}>
              {formatDuration(item.durationMs)}
            </span>
            <Button
              label={t('common.delete')}
              onClick={() => removeItem(item)}
              palette={palette}
              fonts={fonts}
              tone={palette.danger || '#ff5a5f'}
              disabled={busy}
            />
          </Row>
          {/* 和角色一起听：让选中的角色就这首歌说一句短评。 */}
          {playingId === item.id || items.length === 1 ? (
            <RoleCommentPanel
              kind="music"
              target={item}
              palette={palette}
              fonts={fonts}
              clipAudio={clips.clip}
              positionMs={playingId === item.id ? Math.round((Number(player.position) || 0) * 1000) : 0}
              request={autoRequest && autoRequest.songId === item.id ? autoRequest : null}
              onQuoteComment={handleQuoteComment}
            />
          ) : null}
        </Card>
      ))}
      </div>
    </div>
  );
}
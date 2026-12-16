import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert } from 'react-native';

import {
  createMusicPlaylist,
  deleteMusicPlaylist,
  getMusicPlaylists,
  renameMusicPlaylist,
  setSongInPlaylist,
} from './playlists.js';

// 歌单域：列表加载、当前筛选、命名弹窗草稿、创建/重命名/删除、加入/移出歌单。
// 从 MusicScreen 原样搬出（行为不变），依赖 items（曲库）与 t 由面板注入。
export default function useMusicPlaylists({ items, t }) {
  // 歌单：列表 + 当前筛选（'' = 全部）+ 命名弹窗 + 「加入/移出歌单」选择器。
  const [playlists, setPlaylists] = useState([]);
  const [playlistFilter, setPlaylistFilter] = useState('');
  const [playlistPrompt, setPlaylistPrompt] = useState({
    visible: false,
    mode: 'create',
    playlistId: '',
    draft: '',
  });
  const [playlistSaving, setPlaylistSaving] = useState(false);
  const [playlistPickerSongId, setPlaylistPickerSongId] = useState('');

  const reloadPlaylists = useCallback(async () => {
    try {
      setPlaylists(await getMusicPlaylists());
    } catch (error) {
      // 歌单读取失败不阻断听歌：保持当前列表，避免把界面清空成「没有歌单」误导用户。
    }
  }, []);

  useEffect(() => {
    reloadPlaylists();
  }, [reloadPlaylists]);

  const activePlaylist = useMemo(
    () => playlists.find(item => item.id === playlistFilter) || null,
    [playlists, playlistFilter]
  );
  const visibleItems = useMemo(
    () => (activePlaylist
      ? items.filter(item => activePlaylist.songIds.includes(item.id))
      : items),
    [items, activePlaylist]
  );
  const playlistPickerSong = useMemo(
    () => items.find(item => item.id === playlistPickerSongId) || null,
    [items, playlistPickerSongId]
  );

  const openCreatePlaylist = useCallback(() => {
    setPlaylistPrompt({ visible: true, mode: 'create', playlistId: '', draft: '' });
  }, []);

  const openRenamePlaylist = useCallback(playlist => {
    if (!playlist) return;
    setPlaylistPrompt({
      visible: true,
      mode: 'rename',
      playlistId: playlist.id,
      draft: playlist.name,
    });
  }, []);

  const closePlaylistPrompt = useCallback(() => {
    if (playlistSaving) return;
    setPlaylistPrompt({ visible: false, mode: 'create', playlistId: '', draft: '' });
  }, [playlistSaving]);

  // 具名提交（供没有弹层层级的宿主直接给参数，例如桌面行内表单）：
  // 状态闭包里的 playlistPrompt 在这些宿主里可能还没刷新，不能靠它读草稿。
  const submitPlaylistName = useCallback(async ({ mode = 'create', playlistId = '', draft = '' } = {}) => {
    if (playlistSaving) return false;
    const name = String(draft || '').trim();
    if (!name) {
      Alert.alert(t('music.playlists.title'), t('music.playlists.nameEmpty'));
      return false;
    }
    const duplicated = playlists.some(item => (
      item.name === name
      && (mode === 'create' || item.id !== playlistId)
    ));
    if (duplicated) {
      Alert.alert(t('music.playlists.title'), t('music.playlists.duplicate'));
      return false;
    }
    setPlaylistSaving(true);
    try {
      if (mode === 'rename') {
        await renameMusicPlaylist(playlistId, name);
      } else {
        await createMusicPlaylist(name);
      }
      await reloadPlaylists();
      setPlaylistPrompt({ visible: false, mode: 'create', playlistId: '', draft: '' });
      return true;
    } catch (error) {
      Alert.alert(t('music.playlists.title'), t('music.playlists.saveFailed'));
      return false;
    } finally {
      setPlaylistSaving(false);
    }
  }, [playlistSaving, playlists, reloadPlaylists, t]);

  const confirmPlaylistName = useCallback(async () => submitPlaylistName({
    mode: playlistPrompt.mode,
    playlistId: playlistPrompt.playlistId,
    draft: playlistPrompt.draft,
  }), [playlistPrompt, submitPlaylistName]);

  const confirmDeletePlaylist = useCallback(playlist => {
    if (!playlist) return;
    Alert.alert(
      t('music.playlists.delete.title'),
      t('music.playlists.delete.body', { name: playlist.name }),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('common.delete'),
          style: 'destructive',
          onPress: () => {
            deleteMusicPlaylist(playlist.id)
              .then(() => {
                setPlaylistFilter(current => (current === playlist.id ? '' : current));
                return reloadPlaylists();
              })
              .catch(() => {
                Alert.alert(t('music.playlists.title'), t('music.playlists.saveFailed'));
              });
          },
        },
      ]
    );
  }, [reloadPlaylists, t]);

  // 在「加入/移出歌单」弹窗/列表里勾选：只更新目标歌单，其余保持不动。
  // songIdOverride：宿主在同一次点击里刚选了歌（state 尚未刷新）时显式传入目标歌。
  const toggleSongInPlaylist = useCallback((playlist, included, songIdOverride = '') => {
    const songId = String(songIdOverride || playlistPickerSongId || '');
    if (!songId || !playlist) return;
    setSongInPlaylist(playlist.id, songId, included)
      .then(updated => {
        setPlaylists(list => list.map(item => (item.id === updated.id ? updated : item)));
      })
      .catch(() => {
        Alert.alert(t('music.playlists.title'), t('music.playlists.saveFailed'));
      });
  }, [playlistPickerSongId, t]);

  return {
    playlists,
    playlistFilter,
    setPlaylistFilter,
    playlistPrompt,
    setPlaylistPrompt,
    playlistSaving,
    playlistPickerSongId,
    setPlaylistPickerSongId,
    activePlaylist,
    visibleItems,
    playlistPickerSong,
    reloadPlaylists,
    openCreatePlaylist,
    openRenamePlaylist,
    closePlaylistPrompt,
    submitPlaylistName,
    confirmPlaylistName,
    confirmDeletePlaylist,
    toggleSongInPlaylist,
  };
}

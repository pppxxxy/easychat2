// S2/S3：桌面 Provider 与「角色/会话/聊天」最小闭环界面。
//
// 三个 Provider 全部**逐字复用** src/ 的实现（单一事实源）：
// - I18nProvider / ThemeProvider / AppProvider 只依赖 storage 与 i18n 纯逻辑，
//   平台差异由 vite 别名 + 适配层吸收（见 vite.config.mjs）。
// 聊天编排复用 useSessionMessages + useChatSend（desktop/src/provider/useDesktopChat.js），
// 保留配置指纹校验、迟到回复丢弃、串行落盘与草稿恢复等既有语义。
//
// 界面只做桌面首版所需：角色列表 / 会话列表 / 文本收发（流式）/ 重新生成 /
// 语言与主题切换 / 应用内 Alert；正文渲染（Markdown/富 HTML/媒体）见 render/。
// 附件与表情包发送在 S4b 接入。
import { useCallback, useEffect, useRef, useState } from 'react';

import { AppProvider, useApp } from '../../../src/context/AppContext.js';
import { I18nProvider, useTranslation } from '../../../src/i18n/I18nContext.js';
import { ThemeProvider, useTheme } from '../../../src/theme/ThemeContext.js';
import { createGroupSession } from '../../../src/storage/sessionList.js';
import { requestGreetingPicker } from '../chat/greetingRequest.js';
import { Alert } from '../platform/alert.js';
import { getBridge } from '../platform/bridge.js';
import {
  acknowledgeDisclaimer,
  completeOnboarding,
} from '../../../src/storage/settings.js';
import BackupPanel from '../backup/BackupPanel.jsx';
import { applyCharacterCard, pickCharacterCard } from '../backup/services.js';
import { decodeCardShareCode } from '../../../src/share/cardShare.js';
import CharacterEditScreen from '../character/CharacterEditScreen.jsx';
import CharacterLibraryScreen from '../character/CharacterLibraryScreen.jsx';
import ExtensionScreen, { extensionLabelKey } from '../extension/ExtensionScreen.jsx';
import { resolveExtensionRoute } from '../extension/extensionRoutes.js';
import RoleLockGate from '../settings/RoleLockGate.jsx';
import MemoryListScreen from '../memory/MemoryListScreen.jsx';
import GroupCreatePanel from '../group/GroupCreatePanel.jsx';
import useDesktopBackgroundTasks from './useDesktopBackgroundTasks.js';
import useDesktopCharacterDelete from '../character/useDesktopCharacterDelete.js';
import { confirmCharacterDelete } from '../character/characterDeleteConfirm.js';
import DisclaimerDialog from '../settings/DisclaimerDialog.jsx';
import SettingsScreen from '../settings/SettingsScreen.jsx';
import AnnouncementDialog, { useCachedAnnouncement, useStartupAnnouncement } from '../settings/AnnouncementDialog.jsx';
import { getCharacterEditGuard, shouldConfirmTabLeave } from '../../../src/character/characterEditGuard.js';
import ImportOverlay from '../character/ImportOverlay.jsx';
import useDesktopNotificationJump from './useDesktopNotificationJump.js';
import useDesktopFirstRunGate from './useDesktopFirstRunGate.js';
import { isOnboardingDone } from '../../../src/storage/settings/onboarding.js';
import TutorialDialog from '../settings/TutorialDialog.jsx';
import ChatPane from './ChatPane.jsx';
import AlertHost from './AlertHost.jsx';
import Avatar from './ShellAvatar.jsx';

const DEFAULT_NEW_CHARACTER = {
  name: 'New Character',
  description: '',
  personality: '',
  scenario: '',
  systemPrompt: '',
  firstMes: '',
  alternateGreetings: [],
  examples: '',
  tags: [],
  lorebook: [],
  regex: [],
};

// 应用内 Alert 宿主已抽到 ./AlertHost.jsx（键盘可达：Esc/Enter/焦点陷阱/aria）。


function Shell() {
  const { t, localeId, setLocaleId } = useTranslation();
  const { theme, fonts, tokens, themeId, setThemeId, themes, reloadAppearance } = useTheme();
  const {
    characters,
    activeId,
    sessions,
    activeSessionId,
    loaded,
    startupError,
    switchCharacter,
    addCharacter,
    deleteCharacter,
    deleteCharacters,
    ensureCharacterSession,
    switchSession,
    refreshSessions,
    updateCharacter,
    pinCharacter,
    refreshAppData,
    setPendingTarget,
  } = useApp();
  const [busy, setBusy] = useState('');
  // 导入进度遮罩：解析大卡期间界面必须有反馈，否则用户会以为点坏了再点一次。
  // 阶段只有 reading → saving 两档（与手机 CharacterEntryModals 一致）。
  const [importStatus, setImportStatus] = useState(null);
  const [showBackup, setShowBackup] = useState(false);
  const [view, setView] = useState('chat');
  // 设置页初始分区：聊天内「语音转文字设置」入口需要直达「对话体验」分区。
  const [settingsSection, setSettingsSection] = useState('api');
  // 角色库页（卡片网格）与角色编辑页分开：库页是「选谁」，编辑页是「改什么」。
  const [characterScreen, setCharacterScreen] = useState('library');
  // 创建群聊：与手机一致从角色库/记忆侧发起，成功后直接进聊天页。
  const [groupCreateOpen, setGroupCreateOpen] = useState(false);
  // 扩展页的二级路由（手机侧是 native-stack，桌面用 id → 组件表，见 extension/extensionRoutes.js）。
  const [extensionScreenId, setExtensionScreenId] = useState('');
  const [showTutorial, setShowTutorial] = useState(false);
  const [tutorialChapter, setTutorialChapter] = useState('');
  const [showDisclaimer, setShowDisclaimer] = useState(false);
  const [appVersion, setAppVersion] = useState('');
  // 应用内公告：启动静默拉取（命中才弹）+ 设置页只读缓存。
  // **必须声明在 appVersion 之后**：提前引用会 TDZ（打包后整页白屏，S36 踩过）。
  const [showAnnouncement, setShowAnnouncement] = useState(false);
  const cachedAnnouncement = useCachedAnnouncement();
  const startupAnnouncement = useStartupAnnouncement({ localVersion: appVersion });
  const announcementRelease = startupAnnouncement.release || cachedAnnouncement;

  // 通知点击 → 跳会话（细节在 useDesktopNotificationJump）。
  useDesktopNotificationJump({
    enabled: loaded,
    onJump: useCallback(target => {
      setView('chat');
      (async () => {
        if (target.characterId) await switchCharacter(target.characterId).catch(() => {});
        await switchSession(target.sessionId).catch(() => {});
        if (target.messageId) setPendingTarget({ sessionId: target.sessionId, messageId: target.messageId });
      })().catch(() => {});
    }, [setPendingTarget, switchCharacter, switchSession]),
  });

  // 首启门禁（免责声明→教程→主界面）：判定在 useDesktopFirstRunGate。
  const { stage: firstRunStage, setStage: setFirstRunStage } = useDesktopFirstRunGate();

  useEffect(() => {
    getBridge().app.info()
      .then(info => setAppVersion(String((info && info.version) || '')))
      .catch(() => {});
  }, []);

  // 菜单栏文案在主进程没有 i18n provider：这里用 desktop.menu.* 词条算好传过去，
  // 语言切换时重发（否则菜单栏停留在启动时的语言）。
  useEffect(() => {
    const bridge = getBridge();
    if (typeof bridge.app.setMenuLabels !== 'function') return;
    bridge.app.setMenuLabels({
      file: t('desktop.menu.file'),
      edit: t('desktop.menu.edit'),
      view: t('desktop.menu.view'),
      help: t('desktop.menu.help'),
      openDataDir: t('desktop.menu.openDataDir'),
      quit: t('desktop.menu.quit'),
      undo: t('desktop.menu.undo'),
      redo: t('desktop.menu.redo'),
      cut: t('desktop.menu.cut'),
      copy: t('desktop.menu.copy'),
      paste: t('desktop.menu.paste'),
      selectAll: t('desktop.menu.selectAll'),
      reload: t('desktop.menu.reload'),
      zoomIn: t('desktop.menu.zoomIn'),
      zoomOut: t('desktop.menu.zoomOut'),
      zoomReset: t('desktop.menu.zoomReset'),
      devtools: t('desktop.menu.devtools'),
      about: t('desktop.menu.about'),
    }).catch(() => {});
  }, [t]);

  const activeCharacter = characters.find(character => character.id === activeId) || null;

  // 应用级到点任务（主动消息 + 自动备份）：挂在根上，与手机一样「不看用户在哪一页」。
  // 此前主动消息的调度写在扩展页里，关掉那个页面就不再触发——那是真实的功能差距。
  const charactersRef = useRef(characters);
  charactersRef.current = characters;
  useDesktopBackgroundTasks({
    ready: loaded && firstRunStage === 'done',
    charactersRef,
    appVersion,
    refreshAppData,
  });

  // 角色删除：必须连带处理它的会话/动态/向量记忆（手机 runCharacterDelete 同一编排）。
  // 此前桌面只删角色表那一行，留下的会话与动态成了孤儿数据。
  const characterDelete = useDesktopCharacterDelete({
    deleteCharacter,
    deleteCharacters,
    refreshSessions,
  });

  // 每个角色第一次成为当前角色时补一个开场白会话。
  // 注意不能只做一次（原 ensuredRef 是一次性锁）：新建角色或在库里切换到一个还没有会话的
  // 角色后，聊天页会一直停在空态——用户只能靠顶栏「+」自救。这里按角色 id 记账。
  const ensuredCharacterRef = useRef('');
  useEffect(() => {
    if (!loaded || !activeCharacter || !activeId) return;
    if (ensuredCharacterRef.current === activeId) return;
    if (sessions.some(session => session.characterId === activeId)) {
      ensuredCharacterRef.current = activeId;
      return;
    }
    ensuredCharacterRef.current = activeId;
    ensureCharacterSession(activeId).catch(() => {
      // 建会话失败就允许下次重试（否则这个角色永远没有会话）。
      ensuredCharacterRef.current = '';
    });
  }, [loaded, activeCharacter, sessions, activeId, ensureCharacterSession]);

  useEffect(() => {
    if (!loaded) return;
    globalThis.__easychat2S2 = {
      loaded,
      counts: { characters: characters.length, sessions: sessions.length },
      activeId,
      activeSessionId,
    };
  }, [loaded, characters.length, sessions.length, activeId, activeSessionId]);

  const run = async (name, action) => {
    setBusy(name);
    try {
      await action();
    } finally {
      setBusy('');
    }
  };

  // 角色卡导入（角色库页入口）：解析成功才落库；错误按「过大 / 解析失败 / 其它」分档。
  const importCard = async () => {
    if (busy) return;
    setBusy('importCard');
    try {
      const picked = await pickCharacterCard();
      if (picked.canceled) return;
      if (picked.empty) {
        Alert.alert(t('character.detail.importEmpty.title'), t('character.detail.importEmpty.body'));
        return;
      }
      // 大卡（> 1MB）另给一档文案与体积标签，与手机同一判据。
      const sizeBytes = Number(picked.size || 0);
      setImportStatus({ phase: 'saving', large: sizeBytes > 1024 * 1024 });
      const applied = await applyCharacterCard(picked, {
        addCharacter,
        ensureCharacterSession,
        updateCharacter,
      });
      setImportStatus(null);
      Alert.alert(
        t('character.detail.importOk.title'),
        t('backup.card.importDone', {
          name: (applied.created && applied.created.name) || picked.patch.name || '',
        })
      );
      setCharacterScreen('library');
    } catch (error) {
      if (error && error.code === 'TOO_LARGE') {
        Alert.alert(
          t('character.detail.importTooLarge.title'),
          t('character.detail.importTooLarge.body', { size: '32 MB' })
        );
      } else if (error && error.code === 'PARSE') {
        Alert.alert(
          t('character.detail.importParseFail.title'),
          error.detail || t('character.detail.importParseFail.fallback')
        );
      } else {
        Alert.alert(
          t('character.detail.importFail.title'),
          String((error && error.message) || t('common.error.retryLater'))
        );
      }
    } finally {
      setBusy('');
    }
  };

  const createGroup = async ({ members, name, avatarUri, bgUri }) => {
    if (busy) return null;
    setBusy('group');
    try {
      const created = await createGroupSession(members, name, { avatarUri, bgUri });
      await refreshSessions().catch(() => {});
      setGroupCreateOpen(false);
      if (created && created.id) {
        await switchSession(created.id).catch(() => {});
        setView('chat');
      }
      return created;
    } catch (error) {
      Alert.alert(
        t('character.library.group.createFail.title'),
        String((error && error.message) || t('common.error.storageOrPermission'))
      );
      return null;
    } finally {
      setBusy('');
    }
  };

  const palette = theme.colors;
  const page = {
    height: '100vh',
    display: 'flex',
    background: palette.background,
    color: palette.text,
    fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans SC", sans-serif',
    overflow: 'hidden',
  };
  const sidebar = {
    width: 288,
    flex: 'none',
    borderRight: `1px solid ${palette.divider}`,
    display: 'flex',
    flexDirection: 'column',
    background: palette.surface,
  };
  const row = { display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', borderRadius: 10 };
  const ghost = {
    background: 'transparent',
    color: palette.textMuted,
    border: `1px solid ${palette.divider}`,
    borderRadius: 8,
    padding: '6px 10px',
    cursor: 'pointer',
    fontSize: fonts.scaled(12),
  };

  return (
    <div style={page}>
      <aside style={sidebar}>
        <div style={{ padding: '14px 16px 8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong style={{ fontSize: fonts.scaled(15) }}>{t('app.tab.character')}</strong>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              style={ghost}
              title={t('character.library.cardTitle')}
              onClick={() => {
                setCharacterScreen('library');
                setView('character');
                setShowBackup(false);
              }}
            >
              ☰
            </button>
            <button
              type="button"
              style={ghost}
              disabled={!!busy}
              title={t('character.library.new')}
              onClick={() => {
                // 新建后直接进编辑页（新角色已由 addCharacter 设为当前角色）。
                run('add', () => addCharacter(DEFAULT_NEW_CHARACTER))
                  .then(() => {
                    setCharacterScreen('edit');
                    setView('character');
                        setShowBackup(false);
                  });
              }}
            >
              +
            </button>
          </div>
        </div>
        <div style={{ overflow: 'auto', flex: 1, padding: '0 8px 12px' }}>
          {characters.map(character => (
            <div
              key={character.id}
              role="button"
              tabIndex={0}
              onClick={() => switchCharacter(character.id)}
              onKeyDown={event => { if (event.key === 'Enter') switchCharacter(character.id); }}
              style={{
                ...row,
                cursor: 'pointer',
                background: character.id === activeId ? palette.surfaceAlt : 'transparent',
                border: `1px solid ${character.id === activeId ? palette.primaryMuted : 'transparent'}`,
                marginBottom: 4,
              }}
            >
              <Avatar uri={character.avatarUri} name={character.name} />
              <span style={{ flex: 1, fontSize: fonts.scaled(13), overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {character.name || '—'}
              </span>
              <button
                type="button"
                style={{ ...ghost, padding: '2px 8px' }}
                disabled={!!busy}
                title={t('common.delete')}
                onClick={event => {
                  event.stopPropagation();
                  // 与角色库页同一套确认：先看会连带删掉多少会话/动态，再由用户选
                  // 「只删角色」还是「连记忆一起删」。此前这里是直接删，没有任何确认。
                  run('delete', () => confirmCharacterDelete({
                    t,
                    character,
                    collectImpact: ids => characterDelete.collectDeleteImpact(ids),
                    onDelete: (id, options = {}) => characterDelete.runDelete([id], {
                      deleteMemories: options.deleteMemories === true,
                    }),
                  }));
                }}
              >
                ×
              </button>
            </div>
          ))}
        </div>
        <div style={{ padding: 12, borderTop: `1px solid ${palette.divider}`, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {[{ id: 'zh-CN', key: 'settings.language.zh' }, { id: 'en', key: 'settings.language.en' }].map(option => (
            <button
              key={option.id}
              type="button"
              style={{ ...ghost, background: localeId === option.id ? palette.primary : 'transparent', color: localeId === option.id ? palette.primaryContrast : palette.textMuted }}
              onClick={() => setLocaleId(option.id)}
            >
              {t(option.key)}
            </button>
          ))}
          {themes.slice(0, 3).map(option => (
            <button
              key={option.id}
              type="button"
              style={{ ...ghost, background: themeId === option.id ? palette.primary : 'transparent', color: themeId === option.id ? palette.primaryContrast : palette.textMuted }}
              onClick={() => setThemeId(option.id)}
            >
              {option.id}
            </button>
          ))}
        </div>
      </aside>

      <main style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
        <header style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '14px 20px', borderBottom: `1px solid ${palette.divider}` }}>
          <strong style={{ fontSize: fonts.scaled(17) }}>EasyChat2 Desktop</strong>
          <span style={{ color: palette.textMuted, fontSize: fonts.scaled(12) }}>
            {loaded ? `${characters.length} / ${sessions.length}` : '…'}
          </span>
          {startupError ? <span style={{ color: palette.danger || '#ff8787', fontSize: fonts.scaled(12) }}>{String(startupError.title || 'startup error')}</span> : null}
          <span style={{ flex: 1 }} />
          {[
            { id: 'chat', label: t('app.tab.chat'), action: () => setView('chat') },
            { id: 'character', label: t('app.tab.character'), action: () => setView('character') },
            { id: 'memory', label: t('app.tab.memory'), action: () => setView('memory') },
            { id: 'extension', label: t('app.tab.extension'), action: () => setView('extension') },
            { id: 'settings', label: t('app.tab.settings'), action: () => setView('settings') },
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              style={{ ...ghost, background: view === tab.id && !showBackup ? palette.surfaceAlt : 'transparent' }}
              onClick={() => {
                // 未保存编辑拦截：判定与手机 App.js 的 tabPress 共用
                // shouldConfirmTabLeave（只在「角色编辑页 + 脏 + 目标不是角色页」时拦）。
                const guard = getCharacterEditGuard();
                if (shouldConfirmTabLeave({
                  dirty: guard.dirty,
                  currentName: '角色',
                  targetName: tab.id === 'character' ? '角色' : tab.id,
                })) {
                  Alert.alert(
                    t('app.tabLeave.title'),
                    t('app.tabLeave.body'),
                    [
                      { text: t('app.tabLeave.stay'), style: 'cancel' },
                      {
                        text: t('app.tabLeave.leave'),
                        onPress: () => {
                          setView(tab.id);
                          setShowBackup(false);
                          setExtensionScreenId('');
                        },
                      },
                      {
                        text: t('app.tabLeave.saveAndLeave'),
                        onPress: async () => {
                          // 保存成功才离开；失败留在原页（与手机一致）。
                          const saved = await guard.save();
                          if (saved) {
                            setView(tab.id);
                            setShowBackup(false);
                            setExtensionScreenId('');
                          }
                        },
                      },
                    ]
                  );
                  return;
                }
                setView(tab.id);
                setShowBackup(false);
                // 切走扩展页时回到扩展首页（手机上 Stack 也是这个行为）。
                setExtensionScreenId('');
              }}
            >
              {tab.label}
            </button>
          ))}
          {/* 新建会话：与手机「聊天页 ⋯ → 新对话」同语义——**真的新建**一段，
              旧对话保留在「记忆」里。此前这里调 ensureCharacterSession，它遇到已有会话
              就只返回旧会话，按了等于没反应（手机版没有这个问题，故照它修）。
              现在改走「先选开场白、再建会话」：不带开场白建出来的会话
              greetingSelected=false，共享发送链路会**静默拒绝发送**（这是手机版
              靠开场白选择器规避的坑，桌面此前踩在上面）。 */}
          <button
            type="button"
            style={ghost}
            title={t('chat.session.newChat.title')}
            disabled={!!busy || !activeCharacter}
            onClick={() => {
              Alert.alert(
                t('chat.session.newChat.title'),
                t('chat.session.newChat.bodySingle'),
                [
                  { text: t('common.cancel'), style: 'cancel' },
                  {
                    text: t('chat.session.newChat.confirm'),
                    onPress: () => {
                      // 选择器挂在 ChatPane 里（它持有 messagesRef / setMessages），
                      // 顶栏只发一次请求，由 ChatPane 消费。
                      setView('chat');
                      requestGreetingPicker();
                    },
                  },
                ]
              );
            }}
          >
            +
          </button>
        </header>

        {view === 'settings' ? (
          <SettingsScreen
            palette={palette}
            fonts={fonts}
            version={appVersion}
            character={activeCharacter}
            initialSection={settingsSection}
            onTutorial={() => { setTutorialChapter(''); setShowTutorial(true); }}
            onDisclaimer={() => setShowDisclaimer(true)}
            onBackup={() => setShowBackup(true)}
            onAnnouncement={() => setShowAnnouncement(true)}
            hasAnnouncement={!!cachedAnnouncement}
          />
        ) : view === 'character' ? (
          characterScreen === 'library' ? (
            <CharacterLibraryScreen
              characters={characters}
              activeId={activeId}
              palette={palette}
              fonts={fonts}
              busy={!!busy}
              onOpen={id => {
                // 打开 = 切换角色 + 进聊天页（与侧栏点击同义）。
                switchCharacter(id);
                setView('chat');
              }}
              onCreate={() => run('add', () => addCharacter(DEFAULT_NEW_CHARACTER)).then(() => setCharacterScreen('edit'))}
              onEdit={id => {
                if (id !== activeId) switchCharacter(id);
                setCharacterScreen('edit');
              }}
              onCollectDeleteImpact={ids => characterDelete.collectDeleteImpact(ids)}
              onDelete={(id, options = {}) => run(
                'delete',
                () => characterDelete.runDelete([id], { deleteMemories: options.deleteMemories === true })
              )}
              onPin={(id, pinned) => run('pin', () => pinCharacter(id, pinned))}
              onImport={importCard}
              onImportShareCode={async text => {
                // 分享码 → 卡片 JSON → 走与「导入角色卡」同一条落库链路。
                const json = decodeCardShareCode(text);
                const fields = JSON.parse(json);
                const applied = await applyCharacterCard(
                  { patch: fields, fields, isPng: false },
                  { addCharacter, ensureCharacterSession, updateCharacter }
                );
                Alert.alert(
                  t('character.detail.importOk.title'),
                  t('backup.card.importDone', {
                    name: (applied.created && applied.created.name) || fields.name || '',
                  })
                );
                setCharacterScreen('library');
              }}
            />
          ) : (
            <CharacterEditScreen
              character={activeCharacter}
              palette={palette}
              fonts={fonts}
              onBack={() => setCharacterScreen('library')}
              onSaved={next => updateCharacter(next)}
              // 导入到制卡：切到扩展页并直接落到制卡工坊（与手机 navigate 到
              // ext-forge 同一语义）。草稿已由编辑页写入共享存储，这里只负责导航。
              onOpenForge={() => {
                setView('extension');
                setExtensionScreenId('forge');
              }}
            />
          )
        ) : view === 'memory' ? (
          <MemoryListScreen
            palette={palette}
            fonts={fonts}
            onOpenSession={session => {
              // 与手机一致：切换角色 + 会话后再进聊天页。
              if (session.type !== 'group' && session.characterId && session.characterId !== activeId) {
                switchCharacter(session.characterId).catch(() => {});
              }
              switchSession(session.id);
              setView('chat');
              // 全库搜索的结果带 messageId：转成 pendingTarget，聊天页消费后定位到那条消息
              // （ChatPane 已按手机 ChatScreen 的口径消费 pendingTarget）。
              if (session.messageId) {
                setPendingTarget({ sessionId: session.id, messageId: session.messageId });
              }
            }}
            onTutorial={topic => { setTutorialChapter(String(topic || '')); setShowTutorial(true); }}
            onCreateGroup={() => setGroupCreateOpen(true)}
          />
        ) : view === 'extension' ? (
          extensionScreenId ? (
            (() => {
              const RouteScreen = resolveExtensionRoute(extensionScreenId);
              if (!RouteScreen) return null;
              return (
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
                  {/* 返回栏：手机侧由 native-stack 自带，桌面这里显式给一个。 */}
                  <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '8px 16px',
                    borderBottom: `1px solid ${palette.divider}`,
                    flex: 'none',
                  }}
                  >
                    <button
                      type="button"
                      onClick={() => setExtensionScreenId('')}
                      style={{
                        background: 'transparent',
                        color: palette.textMuted,
                        border: `1px solid ${palette.divider}`,
                        borderRadius: 8,
                        padding: '4px 10px',
                        cursor: 'pointer',
                        fontSize: fonts.scaled(12),
                      }}
                    >
                      {t('common.back')}
                    </button>
                    <strong style={{ fontSize: fonts.scaled(14) }}>
                      {t(extensionLabelKey(extensionScreenId))}
                    </strong>
                  </div>
                  <RouteScreen
                    palette={palette}
                    fonts={fonts}
                    onOpenChat={() => {
                      // 子页面里要「跳到某条对话」时用（如日记的来源会话）：
                      // 关掉二级路由并切回聊天视图——手机侧是 navigate(ROUTE_NAMES.chat)。
                      setExtensionScreenId('');
                      setView('chat');
                    }}
                  />
                </div>
              );
            })()
          ) : (
            <ExtensionScreen palette={palette} fonts={fonts} onOpen={setExtensionScreenId} />
          )
        ) : activeSessionId ? (
          // 单角色锁：上锁的角色要先输入密码才渲染聊天面板。
          // 闸门放在 ChatPane 之前而不是包住整个 App——手机上它也只在聊天路由判定。
          <RoleLockGate
            characterId={activeCharacter ? activeCharacter.id : ''}
            characterName={activeCharacter ? activeCharacter.name : ''}
            palette={palette}
            fonts={fonts}
          >
            <ChatPane
              palette={palette}
              fonts={fonts}
              tokens={tokens}
              onOpenTranscription={() => {
                setSettingsSection('experience');
                setView('settings');
              }}
              onOpenSystemSettings={() => {
                setSettingsSection('api');
                setView('settings');
              }}
              // 「编辑角色」是聊天菜单的一等公民（手机同款）；公告复用免责条款弹层。
              onEditCharacter={() => { setCharacterScreen('edit'); setView('character'); }}
              onOpenNotice={() => setShowDisclaimer(true)}
            />
          </RoleLockGate>
        ) : (
          <section style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: palette.textMuted }}>
            {t('chat.list.emptyTitle')} …
          </section>
        )}
      </main>
      <GroupCreatePanel
        open={groupCreateOpen}
        onClose={() => setGroupCreateOpen(false)}
        characters={characters}
        palette={palette}
        fonts={fonts}
        busy={busy === 'group'}
        onCreate={createGroup}
      />
      <AlertHost palette={palette} fonts={fonts} />
      <BackupPanel
        open={showBackup}
        onClose={() => setShowBackup(false)}
        palette={palette}
        fonts={fonts}
        app={{
          character: activeCharacter,
          addCharacter,
          ensureCharacterSession,
          updateCharacter,
          refreshAppData,
          reloadAppearance,
        }}
      />
      <TutorialDialog
        open={showTutorial || firstRunStage === 'onboarding'}
        onClose={() => {
          setShowTutorial(false);
          if (firstRunStage === 'onboarding') {
            completeOnboarding()
              .then(() => setFirstRunStage('done'))
              .catch(() => {});
          }
        }}
        palette={palette}
        fonts={fonts}
        initialChapterId={tutorialChapter}
      />
      <DisclaimerDialog
        open={showDisclaimer || firstRunStage === 'disclaimer'}
        onClose={() => {
          setShowDisclaimer(false);
          if (firstRunStage === 'disclaimer') {
            acknowledgeDisclaimer()
              .then(() => isOnboardingDone())
              .then(done => setFirstRunStage(done ? 'done' : 'onboarding'))
              .catch(() => {
                Alert.alert(t('app.save.failed.title'), t('app.save.failed.body'));
              });
          }
        }}
        palette={palette}
        fonts={fonts}
      />
      <ImportOverlay status={importStatus} palette={palette} fonts={fonts} />
      {/* 应用内公告：启动命中（新版本且未忽略）时自动打开；设置页「更新说明」也复用同一个弹窗。 */}
      <AnnouncementDialog
        open={showAnnouncement || startupAnnouncement.visible}
        release={announcementRelease}
        onClose={() => {
          setShowAnnouncement(false);
          startupAnnouncement.close();
        }}
        palette={palette}
        fonts={fonts}
      />
    </div>
  );
}

export default function DesktopApp() {
  return (
    <I18nProvider>
      <ThemeProvider>
        <AppProvider>
          <Shell />
        </AppProvider>
      </ThemeProvider>
    </I18nProvider>
  );
}

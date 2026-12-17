// Top-level navigation tabs (extracted from DesktopApp to keep the shell under its line budget).
import { getCharacterEditGuard, shouldConfirmTabLeave } from '../../../src/character/characterEditGuard.js';
import { Alert } from '../platform/alert.js';

export default function HeaderTabs({
  view,
  showBackup,
  t,
  palette,
  ghost,
  onNavigate,
}) {
  const tabs = [
    { id: 'chat', label: t('app.tab.chat') },
    { id: 'agent', label: t('desktop.agent.tab') },
    { id: 'character', label: t('app.tab.character') },
    { id: 'memory', label: t('app.tab.memory') },
    { id: 'extension', label: t('app.tab.extension') },
    { id: 'settings', label: t('app.tab.settings') },
  ];

  const navigate = tabId => {
    const guard = getCharacterEditGuard();
    if (shouldConfirmTabLeave({
      dirty: guard.dirty,
      currentName: '角色',
      targetName: tabId === 'character' ? '角色' : tabId,
    })) {
      Alert.alert(
        t('app.tabLeave.title'),
        t('app.tabLeave.body'),
        [
          { text: t('app.tabLeave.stay'), style: 'cancel' },
          { text: t('app.tabLeave.leave'), onPress: () => onNavigate(tabId) },
          {
            text: t('app.tabLeave.saveAndLeave'),
            onPress: async () => {
              const saved = await guard.save();
              if (saved) onNavigate(tabId);
            },
          },
        ]
      );
      return;
    }
    onNavigate(tabId);
  };

  return tabs.map(tab => (
    <button
      key={tab.id}
      type="button"
      style={{ ...ghost, background: view === tab.id && !showBackup ? palette.surfaceAlt : 'transparent' }}
      onClick={() => navigate(tab.id)}
    >
      {tab.label}
    </button>
  ));
}

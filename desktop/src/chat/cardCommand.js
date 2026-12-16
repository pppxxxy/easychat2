// 富 HTML 卡片命令按钮：先确认再直接发送（手机 ChatScreen.onSlashCommand 同口径）。
//
// 与手机一致：`/send ` 前缀剥掉再发；用户确认框里展示命令原文（脱敏、截断）。
import { maskSecrets } from '../../../src/storage/secrets.js';
import { Alert } from '../platform/alert.js';

export function runCardCommand({ command, chat, t }) {
  const rawCommand = String(command || '');
  if (!rawCommand.trim()) return;
  const execute = () => {
    const body = rawCommand.replace(/^\/send\s+/, '');
    const guard = chat.captureSessionGuard();
    Promise.resolve(chat.sendMessage(body, [], guard)).catch(error => {
      Alert.alert(t('chat.send.fail.title'), maskSecrets(String((error && error.message) || t('common.error.retryLater'))));
    });
  };
  Alert.alert(
    t('chat.cardCommand.title'),
    t('chat.cardCommand.body', { command: maskSecrets(rawCommand.slice(0, 500)) }),
    [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('chat.send.action'), onPress: execute },
    ]
  );
}

export default runCardCommand;

// 主动消息的「前台到点」调度（桌面）。
//
// 手机侧靠 Android AlarmReceiver 在**进程退出后**也能唤起；桌面没有等价载体，所以
// 这里只做诚实的那一半：**应用窗口开着时**到点就生成并提醒。文案里已明确写了这一点
// （desktop.proactive.desktopOnlyHint），不假装能在关闭后触发。
//
// 与手机同一套判定/上下文（不重写提示词，也不绕过用户配置）：
//   · proactive/proactiveRequest —— 多风格按权重抽取、完整请求消息（角色设定/人设/
//     世界书/记忆摘要/衔接会话历史/全局预设/角色作息/时间感知/空回复占位）；
//   · storage/moments.js —— 槽位（含 apiConfigId / model 全局选择）；
//   · storage/sessionMessages 的 appendProactiveMessage —— 幂等落库；
//   · bindProactiveSlotSession —— 「新建对话」首次落库后固定复用同一段会话。
// 落库后刷新 AppContext（refreshAppData），聊天页/会话列表立刻能看到新消息。
import { useCallback, useEffect, useRef } from 'react';

import { buildProactiveVariants, buildProactiveRequestMessages } from '../../../src/proactive/proactiveRequest.js';
import { buildProactiveMessageId } from '../../../src/proactive/proactiveInbox.js';
import { appendProactiveMessage } from '../../../src/storage/sessionMessages.js';
import { bindProactiveSlotSession, getProactiveSettings } from '../../../src/storage/moments.js';
import { getChatOptions } from '../../../src/storage/settings.js';
import { getMessagesBySession, getSessionSummaries, getSessions } from '../../../src/storage/sessions.js';
import { getEnabledGlobalPresetPrompts } from '../../../src/storage/globalPresets.js';
import { getUserProfile } from '../../../src/storage/personas.js';
import { getCharacterSchedule } from '../../../src/storage/schedule.js';
import { buildSchedulePrompt, isScheduleActive } from '../../../src/chat/schedule.js';
import {
  buildMemorySummaryText,
  isBuiltinAssistant,
  isSessionScopedMemory,
} from '../../../src/memory/memorySummary.js';
import { sendChatMessage } from '../../../src/network/api.js';
import { getBridge } from '../platform/bridge.js';
import { isSlotDue, pickVariant } from './slotTiming.js';

const POLL_MS = 60 * 1000;

export { isSlotDue, pickVariant } from './slotTiming.js';

async function loadContext({ character, sessionTargetId }) {
  let historyMessages = [];
  let summaryText = '';
  const targetId = String(sessionTargetId || '');
  if (targetId) {
    try {
      const [messages, summaries, sessions] = await Promise.all([
        getMessagesBySession(targetId),
        getSessionSummaries(targetId),
        getSessions(),
      ]);
      historyMessages = Array.isArray(messages) ? messages : [];
      const scoped = isBuiltinAssistant(character)
        || isSessionScopedMemory(sessions, character && character.id, undefined, targetId);
      summaryText = buildMemorySummaryText(character, summaries, scoped);
    } catch (error) {
      historyMessages = [];
      summaryText = '';
    }
  }
  let globalPresets = [];
  let userProfile = null;
  try { globalPresets = await getEnabledGlobalPresetPrompts(); } catch (error) { globalPresets = []; }
  try { userProfile = await getUserProfile(); } catch (error) { userProfile = null; }
  let scheduleText = '';
  let scheduleActive = false;
  try {
    const schedule = character && character.id ? await getCharacterSchedule(character.id) : null;
    if (isScheduleActive(schedule)) {
      scheduleText = buildSchedulePrompt(schedule);
      scheduleActive = true;
    }
  } catch (error) {
    scheduleText = '';
    scheduleActive = false;
  }
  let timeAware = false;
  try {
    const options = await getChatOptions();
    timeAware = !!(options && options.timeAware === true);
  } catch (error) {
    timeAware = false;
  }
  return {
    historyMessages,
    summaryText,
    globalPresets,
    userProfile,
    scheduleText,
    timeAware: timeAware || scheduleActive,
  };
}

export default function useProactiveForeground({ enabled, charactersRef, refreshAppData }) {
  const runningRef = useRef(false);

  const tick = useCallback(async () => {
    if (runningRef.current) return;
    runningRef.current = true;
    try {
      const settings = await getProactiveSettings().catch(() => null);
      const slots = settings && Array.isArray(settings.slots) ? settings.slots : [];
      const now = new Date();
      const due = slots.filter(slot => isSlotDue(slot, now));
      if (due.length === 0) return;
      const characters = Array.isArray(charactersRef.current) ? charactersRef.current : [];
      let wroteAny = false;

      for (const slot of due) {
        const character = characters.find(item => item.id === String(slot.roleId || ''));
        // 角色被删了：跳过（不静默造一条无主消息）。
        if (!character) continue;
        // 多风格按权重抽一条（与手机原生按 variants 权重抽取同一判定）；单风格也走同一条。
        const variant = pickVariant(buildProactiveVariants(slot.styles));
        if (!variant) continue;
        const messageType = variant.messageType || slot.messageType || 'DEFAULT';
        const customPrompt = variant.customPrompt !== undefined ? variant.customPrompt : (slot.customPrompt || '');

        // 衔接会话：绑定仍有效才带历史（会话被删则当作新建对话，稍后重新绑定）。
        const sessionsList = await getSessions().catch(() => []);
        const targetId = String(slot.sessionTargetId || '');
        const boundValid = !!targetId && (Array.isArray(sessionsList) ? sessionsList : []).some(item => (
          item && item.type !== 'group'
          && String(item.id || '') === targetId
          && String(item.characterId || '') === String(slot.roleId || '')
        ));
        const context = await loadContext({ character, sessionTargetId: boundValid ? targetId : '' });
        const messages = buildProactiveRequestMessages({
          character,
          ...context,
          messageType,
          customPrompt,
        });

        // 用槽配置的 API/模型（settings.apiConfigId / settings.model；空 = 当前默认配置）。
        const configId = String(settings.apiConfigId || '');
        const model = String(settings.model || '');
        const options = { stream: false };
        if (configId) {
          options.configId = configId;
          if (model) options.model = model;
        }
        let reply;
        try {
          reply = await sendChatMessage(messages, options);
        } catch (error) {
          // 本轮发送失败不阻塞其它槽；下次轮询会重试（幂等 id 尚未落库）。
          continue;
        }
        const text = String(reply == null ? '' : reply).trim();
        if (!text) continue;

        const messageId = buildProactiveMessageId(slot.slotId, now);
        const result = await appendProactiveMessage(character.id, {
          id: messageId,
          text,
          sessionTargetId: boundValid ? targetId : '',
          createdAt: Date.now(),
          proactive: true,
          slotId: String(slot.slotId || ''),
        }).catch(() => null);
        if (!result || !result.sessionId) continue;
        wroteAny = true;
        // 首次新建会话：把槽绑定到它，之后固定复用同一段会话。
        if (result.created && slot.slotId) {
          await bindProactiveSlotSession(slot.slotId, result.sessionId).catch(() => {});
        }
        const notifySessionId = String(result.sessionId || targetId || '');

        // 系统通知：窗口开着时的提醒。不可用时只记一条 warn（消息已落库，进会话就能看到）。
        try {
          const shown = await getBridge().notify.show({
            title: String(character.name || '') || undefined,
            body: text.slice(0, 200),
            // 点击通知跳到这条消息所在的会话（与手机 ProactiveMessageBridge 同一语义）。
            target: {
              characterId: String(character.id || ''),
              sessionId: notifySessionId,
              messageId,
            },
          });
          if ((!shown || shown.ok !== true) && typeof console !== 'undefined' && console.warn) {
            console.warn('[proactive] system notification unavailable:', shown && shown.reason);
          }
        } catch (error) {}
      }
      if (wroteAny && typeof refreshAppData === 'function') {
        await refreshAppData().catch(() => {});
      }
    } finally {
      runningRef.current = false;
    }
  }, [charactersRef, refreshAppData]);

  useEffect(() => {
    if (!enabled) return undefined;
    // 打开即查一次（窗口可能刚好在到点时打开），之后每分钟一次。
    tick();
    const timer = setInterval(tick, POLL_MS);
    return () => clearInterval(timer);
  }, [enabled, tick]);

  return { tick };
}

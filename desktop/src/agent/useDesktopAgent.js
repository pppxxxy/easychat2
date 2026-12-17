// React orchestration hook for the desktop agent screen.
import { useCallback, useEffect, useRef, useState } from 'react';

import { getActiveApiConfig, getActiveModel } from '../../../src/storage/apiConfigs.js';
import { loadAgentSettings, normalizeAgentSettings, saveAgentSettings } from './agentSettings.js';
import { compactAgentSession, runAgentTurn } from './harness.js';
import { createAgentSession } from './sessionModel.js';
import { getBridge } from '../platform/bridge.js';

export default function useDesktopAgent() {
  const bridge = getBridge();
  const [ready, setReady] = useState(false);
  const [env, setEnv] = useState(null);
  const envRef = useRef(null);
  envRef.current = env;
  const [settings, setSettings] = useState(() => normalizeAgentSettings({}));
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const [session, setSession] = useState(null);
  const sessionRef = useRef(null);
  sessionRef.current = session;
  const [sessions, setSessions] = useState([]);
  const [running, setRunning] = useState(false);
  const runningRef = useRef(false);
  runningRef.current = running;
  const [liveText, setLiveText] = useState('');
  const [liveReasoning, setLiveReasoning] = useState('');
  const [pendingApproval, setPendingApproval] = useState(null);
  const approvalQueueRef = useRef([]);
  const [pendingQuestion, setPendingQuestion] = useState(null);
  const questionRef = useRef(null);
  const [skills, setSkills] = useState([]);
  const skillsRef = useRef([]);
  skillsRef.current = skills;
  const [instructions, setInstructions] = useState('');
  const instructionsRef = useRef('');
  instructionsRef.current = instructions;
  const [mcpTools, setMcpTools] = useState([]);
  const mcpToolsRef = useRef([]);
  mcpToolsRef.current = mcpTools;
  const [mcpReport, setMcpReport] = useState([]);
  const [jobs, setJobs] = useState([]);
  const [liveOutputs, setLiveOutputs] = useState({});
  const [modelName, setModelName] = useState('');
  const abortRef = useRef(null);
  const persistRef = useRef(Promise.resolve());
  const mountedRef = useRef(true);

  const persistSession = useCallback(next => {
    if (!bridge || !next || !next.id) return;
    persistRef.current = persistRef.current
      .catch(() => {})
      .then(() => bridge.agent.sessionWrite({ id: next.id, data: next }))
      .catch(() => {});
  }, [bridge]);

  const refreshSessions = useCallback(async () => {
    if (!bridge) return [];
    try {
      const list = await bridge.agent.sessionList();
      if (mountedRef.current) setSessions(Array.isArray(list) ? list : []);
      return Array.isArray(list) ? list : [];
    } catch (error) {
      return [];
    }
  }, [bridge]);

  const refreshWorkspaceData = useCallback(async settingsArg => {
    if (!bridge) return;
    const current = settingsArg || settingsRef.current;
    const root = String(current.workspaceRoot || '');
    if (!root) return;
    const [instr, skillList] = await Promise.all([
      bridge.agent.instructions({ root }).catch(() => ''),
      bridge.agent.skills({ root }).catch(() => []),
    ]);
    if (!mountedRef.current) return;
    setInstructions(String(instr || ''));
    instructionsRef.current = String(instr || '');
    const nextSkills = Array.isArray(skillList) ? skillList : [];
    setSkills(nextSkills);
    skillsRef.current = nextSkills;
    const servers = Array.isArray(current.mcpServers) ? current.mcpServers : [];
    if (servers.length > 0) {
      const result = await bridge.agent.mcpConnect({ servers }).catch(error => ({
        servers: [],
        tools: [],
        error: String((error && error.message) || error),
      }));
      if (!mountedRef.current) return;
      const tools = Array.isArray(result && result.tools) ? result.tools : [];
      setMcpTools(tools);
      mcpToolsRef.current = tools;
      setMcpReport(Array.isArray(result && result.servers) ? result.servers : []);
    } else {
      await bridge.agent.mcpDisconnect().catch(() => {});
      if (!mountedRef.current) return;
      setMcpTools([]);
      mcpToolsRef.current = [];
      setMcpReport([]);
    }
  }, [bridge]);

  useEffect(() => {
    mountedRef.current = true;
    if (!bridge || !bridge.agent) return () => { mountedRef.current = false; };
    (async () => {
      let envInfo = null;
      try {
        envInfo = await bridge.agent.env();
      } catch (error) {
        envInfo = { platform: 'unknown', arch: '', shellLabel: 'shell', documentsRoot: '' };
      }
      let nextSettings = await loadAgentSettings();
      if (!nextSettings.workspaceRoot) {
        const fallback = await bridge.agent.defaultWorkspace().catch(() => null);
        if (fallback && fallback.path) {
          nextSettings = normalizeAgentSettings({ ...nextSettings, workspaceRoot: fallback.path });
          await saveAgentSettings(nextSettings);
        }
      }
      if (!mountedRef.current) return;
      setEnv(envInfo);
      envRef.current = envInfo;
      settingsRef.current = nextSettings;
      setSettings(nextSettings);
      const list = await refreshSessions();
      if (list.length > 0) {
        const data = await bridge.agent.sessionRead(list[0].id).catch(() => null);
        if (data && mountedRef.current) {
          sessionRef.current = data;
          setSession(data);
        }
      } else {
        const fresh = createAgentSession({ workspaceRoot: nextSettings.workspaceRoot });
        sessionRef.current = fresh;
        setSession(fresh);
      }
      try {
        const config = await getActiveApiConfig();
        if (mountedRef.current) setModelName(config ? getActiveModel(config) : '');
      } catch (error) {}
      await refreshWorkspaceData(nextSettings);
      try {
        const listJobs = await bridge.agent.jobList();
        if (mountedRef.current) setJobs(Array.isArray(listJobs) ? listJobs : []);
      } catch (error) {}
      if (mountedRef.current) setReady(true);
    })();
    return () => {
      mountedRef.current = false;
      if (abortRef.current) abortRef.current.abort();
      try { bridge.agent.mcpDisconnect().catch(() => {}); } catch (error) {}
    };
  }, [bridge, refreshSessions, refreshWorkspaceData]);

  useEffect(() => {
    if (!bridge || !bridge.agent || typeof bridge.agent.onEvent !== 'function') return undefined;
    const unsubscribe = bridge.agent.onEvent(payload => {
      if (!payload || typeof payload !== 'object') return;
      if (payload.type === 'shell-output') {
        const key = String(payload.callId || payload.jobId || '');
        if (!key) return;
        setLiveOutputs(previous => {
          const combined = `${previous[key] || ''}${String(payload.chunk || '')}`;
          return { ...previous, [key]: combined.slice(-12000) };
        });
      } else if (payload.type === 'job-update') {
        bridge.agent.jobList().then(list => {
          if (mountedRef.current) setJobs(Array.isArray(list) ? list : []);
        }).catch(() => {});
      }
    });
    return () => {
      if (typeof unsubscribe === 'function') unsubscribe();
    };
  }, [bridge]);

  const requestApproval = useCallback(request => new Promise(resolve => {
    const entry = { ...(request || {}), resolve };
    approvalQueueRef.current.push(entry);
    if (approvalQueueRef.current.length === 1) setPendingApproval(entry);
  }), []);

  const respondApproval = useCallback(decision => {
    const current = approvalQueueRef.current.shift();
    if (current && typeof current.resolve === 'function') current.resolve(decision);
    setPendingApproval(approvalQueueRef.current[0] || null);
  }, []);

  const askUser = useCallback((questions, exec) => new Promise(resolve => {
    const entry = {
      callId: String((exec && exec.callId) || ''),
      questions: Array.isArray(questions) ? questions : [],
      resolve,
    };
    questionRef.current = entry;
    setPendingQuestion(entry);
  }), []);

  const respondQuestion = useCallback(answers => {
    const current = questionRef.current;
    questionRef.current = null;
    setPendingQuestion(null);
    if (current && typeof current.resolve === 'function') current.resolve(answers);
  }, []);

  const sendMessage = useCallback(async rawText => {
    const text = String(rawText || '').trim();
    if (!text || runningRef.current || !bridge) return false;
    let base = sessionRef.current;
    if (!base) {
      base = createAgentSession({ workspaceRoot: settingsRef.current.workspaceRoot });
      sessionRef.current = base;
      setSession(base);
    }
    if (settingsRef.current.workspaceRoot && base.workspaceRoot !== settingsRef.current.workspaceRoot) {
      base = { ...base, workspaceRoot: settingsRef.current.workspaceRoot };
    }
    const controller = new AbortController();
    abortRef.current = controller;
    runningRef.current = true;
    setRunning(true);
    setLiveText('');
    setLiveReasoning('');
    setLiveOutputs({});
    let model = modelName;
    try {
      const config = await getActiveApiConfig();
      model = config ? getActiveModel(config) : '';
      if (mountedRef.current) setModelName(model);
    } catch (error) {}
    const runtime = {
      bridge,
      settings: settingsRef.current,
      env: envRef.current || {},
      skills: skillsRef.current,
      instructions: instructionsRef.current,
      mcpTools: mcpToolsRef.current,
      modelName: model,
      requestApproval,
      askUser,
      onLiveEvent: payload => {
        if (!mountedRef.current || !payload) return;
        if (payload.type === 'assistant-delta') setLiveText(String(payload.text || ''));
        else if (payload.type === 'reasoning-delta') setLiveReasoning(String(payload.text || ''));
        else if (payload.type === 'turn-end') {
          setLiveText('');
          setLiveReasoning('');
        }
      },
    };
    const result = await runAgentTurn({
      session: base,
      userText: text,
      runtime,
      signal: controller.signal,
      onSessionUpdate: next => {
        sessionRef.current = next;
        if (mountedRef.current) setSession(next);
        persistSession(next);
      },
    });
    persistSession(result.session);
    await persistRef.current.catch(() => {});
    runningRef.current = false;
    abortRef.current = null;
    if (mountedRef.current) {
      sessionRef.current = result.session;
      setSession(result.session);
      setRunning(false);
      setLiveText('');
      setLiveReasoning('');
      refreshSessions().catch(() => {});
    }
    return result.status === 'completed';
  }, [bridge, modelName, persistSession, refreshSessions, requestApproval, askUser]);

  const abort = useCallback(() => {
    if (abortRef.current) abortRef.current.abort();
    const queued = approvalQueueRef.current.splice(0);
    for (const entry of queued) {
      if (entry && typeof entry.resolve === 'function') entry.resolve('deny');
    }
    setPendingApproval(null);
    const question = questionRef.current;
    questionRef.current = null;
    setPendingQuestion(null);
    if (question && typeof question.resolve === 'function') question.resolve([]);
  }, []);

  const newSession = useCallback(() => {
    if (runningRef.current) return;
    const fresh = createAgentSession({ workspaceRoot: settingsRef.current.workspaceRoot });
    sessionRef.current = fresh;
    setSession(fresh);
    setLiveText('');
    setLiveReasoning('');
    setLiveOutputs({});
  }, []);

  const selectSession = useCallback(async id => {
    if (runningRef.current || !bridge || !id) return;
    const data = await bridge.agent.sessionRead(id).catch(() => null);
    if (data) {
      sessionRef.current = data;
      setSession(data);
      setLiveText('');
      setLiveReasoning('');
      setLiveOutputs({});
    }
  }, [bridge]);

  const deleteSession = useCallback(async id => {
    if (!bridge || !id || runningRef.current) return;
    await bridge.agent.sessionDelete(id).catch(() => {});
    const list = await refreshSessions();
    const activeId = sessionRef.current && sessionRef.current.id;
    if (activeId === id) {
      if (list.length > 0) {
        const data = await bridge.agent.sessionRead(list[0].id).catch(() => null);
        if (data) {
          sessionRef.current = data;
          setSession(data);
          return;
        }
      }
      newSession();
    }
  }, [bridge, newSession, refreshSessions]);

  const updateSettings = useCallback(async patch => {
    const next = normalizeAgentSettings({ ...settingsRef.current, ...(patch || {}) });
    settingsRef.current = next;
    setSettings(next);
    await saveAgentSettings(next);
    if (patch && (Object.prototype.hasOwnProperty.call(patch, 'workspaceRoot') || Object.prototype.hasOwnProperty.call(patch, 'mcpServers'))) {
      await refreshWorkspaceData(next);
    }
    return next;
  }, [refreshWorkspaceData]);

  const pickWorkspace = useCallback(async () => {
    if (!bridge) return { canceled: true };
    const result = await bridge.agent.pickWorkspace({
      defaultPath: settingsRef.current.workspaceRoot,
    }).catch(() => ({ canceled: true }));
    if (result && !result.canceled && result.path) {
      await updateSettings({ workspaceRoot: result.path });
    }
    return result;
  }, [bridge, updateSettings]);

  const compactNow = useCallback(async () => {
    if (!bridge || runningRef.current) return false;
    const base = sessionRef.current;
    if (!base) return false;
    const result = await compactAgentSession({
      session: base,
    });
    if (!result.summary) return false;
    sessionRef.current = result.session;
    if (mountedRef.current) setSession(result.session);
    persistSession(result.session);
    await persistRef.current.catch(() => {});
    return true;
  }, [bridge, persistSession]);

  const refreshJobs = useCallback(async () => {
    if (!bridge) return;
    try {
      const list = await bridge.agent.jobList();
      if (mountedRef.current) setJobs(Array.isArray(list) ? list : []);
    } catch (error) {}
  }, [bridge]);

  const refreshWorkspace = useCallback(() => refreshWorkspaceData(settingsRef.current), [refreshWorkspaceData]);

  return {
    ready,
    env,
    settings,
    sessions,
    session,
    running,
    liveText,
    liveReasoning,
    liveOutputs,
    pendingApproval,
    pendingQuestion,
    skills,
    instructions,
    mcpTools,
    mcpReport,
    jobs,
    modelName,
    sendMessage,
    abort,
    newSession,
    selectSession,
    deleteSession,
    updateSettings,
    pickWorkspace,
    compactNow,
    respondApproval,
    respondQuestion,
    refreshJobs,
    refreshWorkspace,
  };
}

// Agent settings persisted in the desktop kv store.
import { getBridge } from '../platform/bridge.js';
import {
  APPROVAL_ASK,
  APPROVAL_AUTO,
  DEFAULT_MAX_ROUNDS,
  PERMISSION_WORKSPACE_WRITE,
  isApprovalPolicy,
  isPermissionPreset,
} from './constants.js';

export const AGENT_SETTINGS_KEY = '@easychat2_desktop_agent_settings_v1';

export const DEFAULT_AGENT_SETTINGS = Object.freeze({
  workspaceRoot: '',
  permission: PERMISSION_WORKSPACE_WRITE,
  approval: APPROVAL_ASK,
  maxRounds: DEFAULT_MAX_ROUNDS,
  mcpServers: [],
});

function normalizeMcpServer(raw, index) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const env = source.env && typeof source.env === 'object' && !Array.isArray(source.env)
    ? Object.fromEntries(Object.entries(source.env).map(([key, value]) => [String(key), String(value ?? '')]))
    : {};
  return {
    id: String(source.id || `server-${index + 1}`),
    name: String(source.name || source.id || `Server ${index + 1}`),
    command: String(source.command || ''),
    args: Array.isArray(source.args) ? source.args.map(String) : [],
    env,
    cwd: String(source.cwd || ''),
    enabled: source.enabled !== false,
  };
}

export function normalizeAgentSettings(raw) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const maxRounds = Math.trunc(Number(source.maxRounds));
  return {
    workspaceRoot: String(source.workspaceRoot || '').trim(),
    permission: isPermissionPreset(source.permission) ? source.permission : DEFAULT_AGENT_SETTINGS.permission,
    approval: isApprovalPolicy(source.approval) ? source.approval : DEFAULT_AGENT_SETTINGS.approval,
    maxRounds: Number.isFinite(maxRounds) && maxRounds > 0 ? Math.min(Math.max(1, maxRounds), 60) : DEFAULT_MAX_ROUNDS,
    mcpServers: Array.isArray(source.mcpServers)
      ? source.mcpServers.map(normalizeMcpServer).filter(server => server.command.trim() !== '')
      : [],
  };
}

export async function loadAgentSettings() {
  try {
    const raw = await getBridge().kv.get(AGENT_SETTINGS_KEY);
    if (!raw) return normalizeAgentSettings(DEFAULT_AGENT_SETTINGS);
    return normalizeAgentSettings(JSON.parse(raw));
  } catch (error) {
    return normalizeAgentSettings(DEFAULT_AGENT_SETTINGS);
  }
}

export async function saveAgentSettings(next) {
  const normalized = normalizeAgentSettings(next);
  try {
    await getBridge().kv.set(AGENT_SETTINGS_KEY, JSON.stringify(normalized));
  } catch (error) {
    // Persisting preferences is best-effort; the in-memory settings still apply.
  }
  return normalized;
}

export { APPROVAL_ASK, APPROVAL_AUTO };

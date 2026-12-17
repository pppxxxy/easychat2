// Desktop agent constants and defaults (DSH-inspired permission presets).
export const PERMISSION_READ_ONLY = 'read-only';
export const PERMISSION_WORKSPACE_WRITE = 'workspace-write';
export const PERMISSION_FULL_ACCESS = 'full-access';

export const PERMISSION_PRESETS = Object.freeze([
  { id: PERMISSION_READ_ONLY, labelKey: 'desktop.agent.permission.readOnly', descKey: 'desktop.agent.permission.readOnlyDesc' },
  { id: PERMISSION_WORKSPACE_WRITE, labelKey: 'desktop.agent.permission.workspaceWrite', descKey: 'desktop.agent.permission.workspaceWriteDesc' },
  { id: PERMISSION_FULL_ACCESS, labelKey: 'desktop.agent.permission.fullAccess', descKey: 'desktop.agent.permission.fullAccessDesc' },
]);

export const APPROVAL_ASK = 'ask';
export const APPROVAL_AUTO = 'auto';

export const APPROVAL_POLICIES = Object.freeze([
  { id: APPROVAL_ASK, labelKey: 'desktop.agent.approval.ask', descKey: 'desktop.agent.approval.askDesc' },
  { id: APPROVAL_AUTO, labelKey: 'desktop.agent.approval.auto', descKey: 'desktop.agent.approval.autoDesc' },
]);

export const DEFAULT_MAX_ROUNDS = 24;
export const TOOL_RESULT_CHAR_LIMIT = 16000;
export const TOOL_RESULT_HISTORY_LIMIT = 4000;
export const COMPACT_CHAR_THRESHOLD = 120000;

export function isPermissionPreset(value) {
  return PERMISSION_PRESETS.some(item => item.id === value);
}

export function isApprovalPolicy(value) {
  return APPROVAL_POLICIES.some(item => item.id === value);
}

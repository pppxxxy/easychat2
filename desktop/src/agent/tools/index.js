// Assemble all built-in tools for the desktop agent runtime.
import { createCharacterTools } from './characterTools.js';
import { createExecTools } from './execTools.js';
import { createFsTools } from './fsTools.js';
import { createMcpTools } from './mcpTools.js';
import { createMetaTools } from './metaTools.js';
import { createWebTools } from './webTools.js';

export function buildAgentTools({
  bridge,
  getState,
  runtime = {},
  env = {},
  mcpTools = [],
  requestApproval = null,
} = {}) {
  if (!bridge || !bridge.agent) throw new Error('buildAgentTools requires the desktop agent bridge');
  return [
    ...createFsTools({ bridge, getState }),
    ...createCharacterTools(),
    ...createExecTools({ bridge, getState, env }),
    ...createWebTools({ requestApproval }),
    ...createMetaTools({ getState, runtime }),
    ...createMcpTools({ bridge, mcpTools }),
  ];
}

// Wrap MCP-discovered tools as regular agent tool definitions.
import { defineTool } from '../toolRegistry.js';

export function createMcpTools({ bridge, mcpTools = [] }) {
  return (Array.isArray(mcpTools) ? mcpTools : []).map(tool => {
    const readOnly = tool.readOnlyHint === true;
    return defineTool({
      name: tool.name,
      description: tool.description || `MCP tool ${tool.toolName} from ${tool.serverName}`,
      parameters: tool.parameters || { type: 'object', properties: {} },
      readOnly,
      mutating: !readOnly,
      requiresApproval: !readOnly,
      concurrencySafe: false,
      timeoutMs: 130000,
      presentCall: args => ({
        card: 'generic',
        title: `${tool.serverName}: ${tool.toolName}`,
        server: tool.serverName,
        tool: tool.toolName,
        args,
      }),
      async execute(args) {
        const result = await bridge.agent.mcpCall({ name: tool.name, args });
        return {
          text: String((result && result.text) || '(empty result)'),
          isError: result && result.isError === true,
          meta: {
            card: 'generic',
            title: `${tool.serverName}: ${tool.toolName}`,
            server: tool.serverName,
            tool: tool.toolName,
            mcp: true,
          },
          raw: result,
        };
      },
    });
  });
}

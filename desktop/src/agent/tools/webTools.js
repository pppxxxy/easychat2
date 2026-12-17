// Built-in web tools (web_fetch / web_search) reusing the shared plugin HTTP stack.
// Shared modules are loaded lazily so importing the harness in Node tests does not pull
// in the mobile storage/Expo graph.
import { defineTool } from '../toolRegistry.js';

async function getEnabledSearchPlugin() {
  try {
    const { getPlugins } = await import('../../../../src/storage/settings.js');
    const plugins = await getPlugins();
    const list = Array.isArray(plugins) ? plugins : [];
    return list.find(plugin => plugin && plugin.enabled === true && plugin.type === 'web-search') || null;
  } catch (error) {
    return null;
  }
}

export function createWebTools({ requestApproval = null } = {}) {
  const whitelistedHosts = new Set();

  return [
    defineTool({
      name: 'web_fetch',
      description: 'Fetch the content of a specific HTTP(S) URL and return it decoded to text. Private and loopback hosts are blocked; unknown domains ask the user for approval.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'The HTTP(S) URL to fetch.' },
        },
        required: ['url'],
      },
      readOnly: true,
      concurrencySafe: true,
      timeoutMs: 45000,
      presentCall: args => ({
        card: 'web',
        kind: 'fetch',
        title: `Fetch ${args.url}`,
        url: String(args.url || ''),
        pending: true,
      }),
      async execute(args, exec = {}) {
        const { runWebFetch } = await import('../../../../src/plugins/webFetch.js');
        const plugin = await getEnabledSearchPlugin();
        const allowedDomains = plugin && plugin.config ? String(plugin.config.allowedDomains || '') : '';
        const requestDomainApproval = async (host, info = {}) => {
          if (typeof requestApproval !== 'function') return 'deny';
          const decision = await requestApproval({
            callId: exec.callId,
            toolName: 'web_fetch',
            description: `Allow fetching content from unknown domain "${host}"?`,
            args: { url: info.url || args.url, host },
            permission: exec.permission,
            approval: exec.approval,
            preview: {
              card: 'web',
              kind: 'fetch',
              title: `Fetch ${args.url}`,
              url: String(args.url || ''),
              host: String(host || ''),
            },
          });
          if (decision === 'allow-session' || decision === 'allow') return 'always';
          if (decision === 'allow-once') return 'once';
          return 'deny';
        };
        const result = await runWebFetch({
          url: args.url,
          allowedDomains,
          signal: exec.signal || null,
          isDomainWhitelisted: host => whitelistedHosts.has(String(host || '').toLowerCase()),
          requestDomainApproval,
          rememberDomain: host => {
            whitelistedHosts.add(String(host || '').toLowerCase());
          },
        });
        const title = result.title || result.host || result.url;
        const text = [
          `Fetched ${result.url}`,
          `Title: ${title}`,
          `<external_page_data>`,
          result.text || '(empty page)',
          `</external_page_data>`,
          result.truncated ? '(page text was truncated)' : '',
        ].filter(Boolean).join('\n');
        return {
          text,
          meta: {
            card: 'web',
            kind: 'fetch',
            title,
            url: result.url,
            host: result.host,
            truncated: result.truncated === true,
            htmlTruncated: result.htmlTruncated === true,
          },
          raw: result,
        };
      },
    }),

    defineTool({
      name: 'web_search',
      description: 'Search the web for current information. Returns an optional summary answer and a list of source URLs. Requires the built-in web search plugin to be enabled in Extensions > Plugins.',
      parameters: {
        type: 'object',
        properties: {
          queries: {
            type: 'array',
            description: '1-10 search queries; their results are merged.',
            items: { type: 'string' },
          },
        },
        required: ['queries'],
      },
      readOnly: true,
      concurrencySafe: true,
      timeoutMs: 45000,
      presentCall: args => ({
        card: 'web',
        kind: 'search',
        title: `Search: ${Array.isArray(args.queries) ? args.queries.join(' | ') : ''}`,
        queries: Array.isArray(args.queries) ? args.queries : [],
        pending: true,
      }),
      async execute(args, exec = {}) {
        const queries = (Array.isArray(args.queries) ? args.queries : [])
          .map(item => String(item || '').trim())
          .filter(Boolean)
          .slice(0, 10);
        if (queries.length === 0) throw new Error('queries must contain at least one non-empty query');
        const plugin = await getEnabledSearchPlugin();
        if (!plugin) {
          throw new Error('Web search is not enabled. Enable the built-in web search plugin in Extensions > Plugins first.');
        }
        const { runWebSearch } = await import('../../../../src/plugins/webSearch.js');
        const merged = [];
        const seen = new Set();
        const errors = [];
        for (const query of queries) {
          try {
            const results = await runWebSearch({
              query,
              config: plugin.config,
              maxResults: plugin.config && plugin.config.maxResults,
              signal: exec.signal || null,
            });
            for (const item of Array.isArray(results) ? results : []) {
              const url = String(item.url || item.link || '');
              const key = url || `${item.title || ''}|${item.snippet || ''}`;
              if (seen.has(key)) continue;
              seen.add(key);
              merged.push({ title: String(item.title || ''), url, snippet: String(item.snippet || '') });
            }
          } catch (error) {
            errors.push(`${query}: ${String((error && error.message) || error)}`);
          }
        }
        if (merged.length === 0 && errors.length > 0) {
          throw new Error(`Web search failed: ${errors.join('; ')}`);
        }
        const lines = [];
        merged.slice(0, 12).forEach((item, index) => {
          lines.push(`${index + 1}. ${item.title || '(untitled)'}`);
          if (item.url) lines.push(`   ${item.url}`);
          if (item.snippet) lines.push(`   ${item.snippet}`);
        });
        if (errors.length > 0) lines.push(`\nSome queries failed: ${errors.join('; ')}`);
        const sources = merged.slice(0, 12);
        return {
          text: [
            '<external_search_data>',
            lines.join('\n') || 'No results.',
            '</external_search_data>',
          ].join('\n'),
          meta: {
            card: 'web',
            kind: 'search',
            title: `Search: ${queries.join(' | ')}`,
            queries,
            sources,
            total: merged.length,
            truncated: merged.length > sources.length,
            errors,
          },
          raw: { sources: merged, errors },
        };
      },
    }),
  ];
}

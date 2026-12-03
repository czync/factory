import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

/** The MCP tools that a PR review is allowed to read. */
export const READ_ONLY_MCP_TOOLS = [
  'knowledge_index_read',
  'knowledge_graph_impact',
  'factory_db_dependencies',
  'agentkit_rules',
  'agentkit_playbook',
  'pr_evidence_context',
] as const;

export type ReadOnlyMcpTool = (typeof READ_ONLY_MCP_TOOLS)[number];

export type McpToolResult = {
  content?: Array<{ type?: string; text?: string }>;
  structuredContent?: unknown;
  isError?: boolean;
};

export interface ReadOnlyMcpClient {
  listTools(): Promise<string[]>;
  callTool(name: ReadOnlyMcpTool, args: Record<string, unknown>): Promise<McpToolResult>;
  close(): Promise<void>;
}

export interface ReadOnlyMcpClientOptions {
  fetch?: typeof globalThis.fetch;
  requestInit?: RequestInit;
  authToken?: string;
  timeoutMs?: number;
}

function assertMcpUrl(rawUrl: string): URL {
  const url = new URL(rawUrl);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('MCP server URL must use HTTP or HTTPS');
  }
  if (!url.pathname.endsWith('/mcp')) {
    url.pathname = `${url.pathname.replace(/\/$/, '')}/mcp`;
  }
  return url;
}

export function isReadOnlyTool(name: string): name is ReadOnlyMcpTool {
  return (READ_ONLY_MCP_TOOLS as readonly string[]).includes(name);
}

/**
 * Connect to the factory MCP endpoint with a deliberately narrow tool surface.
 * The client never exposes a generic callTool operation, which keeps accidental
 * writes out of the reviewer even if the server adds a mutating tool later.
 */
export async function connectReadOnlyMcp(
  rawUrl: string,
  options: ReadOnlyMcpClientOptions = {},
): Promise<ReadOnlyMcpClient> {
  const url = assertMcpUrl(rawUrl);
  const baseFetch = options.fetch ?? globalThis.fetch;
  const authToken = options.authToken ?? process.env.FACTORY_MCP_TOKEN?.trim();
  const timeoutMs = options.timeoutMs ?? 15_000;
  const requestHeaders = new Headers(options.requestInit?.headers);
  if (authToken) requestHeaders.set('Authorization', `Bearer ${authToken}`);
  const boundedFetch: typeof globalThis.fetch = async (input, init) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await baseFetch(input, {
        ...options.requestInit,
        ...init,
        headers: new Headers({
          ...Object.fromEntries(requestHeaders.entries()),
          ...Object.fromEntries(new Headers(init?.headers).entries()),
        }),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }
  };
  const transport = new StreamableHTTPClientTransport(url, {
    fetch: boundedFetch,
    requestInit: options.requestInit,
  });
  const client = new Client({ name: 'factory-pr-reviewer', version: '1.0.0' });
  await client.connect(transport);

  return {
    async listTools() {
      const result = await client.listTools();
      return result.tools.map((tool) => tool.name);
    },
    async callTool(name, args) {
      if (!isReadOnlyTool(name)) {
        throw new Error(`MCP tool is outside the read-only reviewer boundary: ${name}`);
      }
      const raw = await client.callTool({ name, arguments: args });
      const object = typeof raw === 'object' && raw !== null ? raw : {};
      const content =
        'content' in object && Array.isArray(object.content) ? object.content : undefined;
      return {
        ...(content
          ? {
              content: content.flatMap((block) => {
                if (typeof block !== 'object' || block === null || !('type' in block)) return [];
                const type = typeof block.type === 'string' ? block.type : undefined;
                const text =
                  'text' in block && typeof block.text === 'string' ? block.text : undefined;
                return [{ ...(type ? { type } : {}), ...(text ? { text } : {}) }];
              }),
            }
          : {}),
        ...('structuredContent' in object ? { structuredContent: object.structuredContent } : {}),
        ...('isError' in object && typeof object.isError === 'boolean'
          ? { isError: object.isError }
          : {}),
      };
    },
    async close() {
      await client.close();
      await transport.close();
    },
  };
}

/** Extract text blocks while retaining structured output for model context. */
export function mcpResultText(result: McpToolResult): string {
  const text = (result.content ?? [])
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n');
  if (text) return text;
  return result.structuredContent === undefined ? '' : JSON.stringify(result.structuredContent);
}

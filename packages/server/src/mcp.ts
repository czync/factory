import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import {
  getDbDependencies,
  getGraphImpact,
  getKnowledgeIndex,
  getPrEvidenceContext,
  loadAgentKitPlaybook,
  loadAgentKitPrinciples,
  loadAgentKitRules,
} from './state.ts';

const APP_ID_SCHEMA = z
  .string()
  .trim()
  .regex(/^[A-Z0-9][A-Z0-9_-]{1,31}$/i, 'Invalid appId format')
  .describe('Application identifier, e.g. APP-012');

const NODE_ID_SCHEMA = z
  .string()
  .trim()
  .regex(/^[A-Z0-9][A-Z0-9_.:/-]{1,127}$/i, 'Invalid nodeId format')
  .describe('Entity ID such as APP-012, dbo.sp_post, or NAV_VALUATION_DTL');

const WP_SCHEMA = z
  .string()
  .trim()
  .regex(/^WP-\d{2}$/i, 'Expected Work Package ID such as WP-00')
  .optional()
  .describe('Optional Work Package filter, e.g. WP-00 or WP-01');

function buildFactoryMcpServer(): McpServer {
  const server = new McpServer({
    name: 'factory-server',
    version: '0.4.0',
  });

  server.registerTool(
    'knowledge_index_read',
    {
      title: 'Read OpenWiki Index & Grounded Claims',
      description:
        'Read progressive OpenWiki index and grounded claims (including verification status and fixture provenance) for a target Custody application.',
      inputSchema: {
        appId: APP_ID_SCHEMA,
      },
    },
    async ({ appId }) => ({
      content: [
        {
          type: 'text',
          text: JSON.stringify(getKnowledgeIndex(appId), null, 2),
        },
      ],
    }),
  );

  server.registerTool(
    'knowledge_graph_impact',
    {
      title: 'Query CodeGraph Blast Radius',
      description:
        'Compute upstream/downstream CodeGraph dependencies and shared Sybase table blast radius for an app or table.',
      inputSchema: {
        nodeId: NODE_ID_SCHEMA,
      },
    },
    async ({ nodeId }) => ({
      content: [
        {
          type: 'text',
          text: JSON.stringify(getGraphImpact(nodeId), null, 2),
        },
      ],
    }),
  );

  server.registerTool(
    'factory_db_dependencies',
    {
      title: 'Query Shared Sybase DB Locks',
      description:
        'Return dual-source (static AST + Sybase MDA runtime audit) shared table dependencies and Wave locks.',
      inputSchema: {
        appId: APP_ID_SCHEMA.optional().describe(
          'Optional application ID to filter by, e.g. APP-012',
        ),
      },
    },
    async ({ appId }) => ({
      content: [
        {
          type: 'text',
          text: JSON.stringify(getDbDependencies(appId), null, 2),
        },
      ],
    }),
  );

  server.registerTool(
    'agentkit_rules',
    {
      title: 'Read @factory/agent-kit Rules',
      description:
        'Fetch cached versioned Work Package (WP-00 ~ WP-04) rules, checks, and remediations from @factory/agent-kit.',
      inputSchema: {
        wp: WP_SCHEMA,
      },
    },
    async ({ wp }) => ({
      content: [
        {
          type: 'text',
          text: JSON.stringify(loadAgentKitRules(wp), null, 2),
        },
      ],
    }),
  );

  server.registerTool(
    'agentkit_playbook',
    {
      title: 'Read @factory/agent-kit Playbook (Lazy-Loaded)',
      description:
        'Fetch the list of available factory-mode playbooks or load a single playbook by id (e.g. as-is-migration, wp00-baseline-capture, bug-fix).',
      inputSchema: {
        id: z
          .string()
          .trim()
          .regex(/^[a-z0-9-]{2,64}$/)
          .optional()
          .describe('Optional playbook id; omit to list all 21 available playbooks'),
      },
    },
    async ({ id }) => ({
      content: [
        {
          type: 'text',
          text: JSON.stringify(loadAgentKitPlaybook(id), null, 2),
        },
      ],
    }),
  );

  server.registerTool(
    'agentkit_principle',
    {
      title: 'Read @factory/agent-kit Principles (Lazy-Loaded)',
      description:
        'Fetch the index of all 20 engineering principles or load specific principles by id (e.g. ["prove-it-works", "laziness-protocol"]).',
      inputSchema: {
        ids: z
          .array(
            z
              .string()
              .trim()
              .regex(/^[a-z0-9-]{2,64}$/),
          )
          .max(10)
          .optional()
          .describe('Optional array of principle ids; omit to list all 20 available principles'),
      },
    },
    async ({ ids }) => ({
      content: [
        {
          type: 'text',
          text: JSON.stringify(loadAgentKitPrinciples(ids), null, 2),
        },
      ],
    }),
  );

  server.registerTool(
    'pr_evidence_context',
    {
      title: 'Read PR & Onboarding Evidence Context',
      description:
        'Return SHA-256 verified WP-00 baseline status, recorded Onboarding receipts, and recent Batch PR runs for an application.',
      inputSchema: {
        appId: APP_ID_SCHEMA,
      },
    },
    async ({ appId }) => ({
      content: [
        {
          type: 'text',
          text: JSON.stringify(getPrEvidenceContext(appId), null, 2),
        },
      ],
    }),
  );

  return server;
}

export async function handleMcpRequest(req: Request): Promise<Response> {
  if (req.method !== 'POST') {
    return new Response(
      JSON.stringify({
        error: 'Method Not Allowed. Use POST /mcp for stateless JSON-RPC requests.',
      }),
      {
        status: 405,
        headers: {
          'Content-Type': 'application/json',
          Allow: 'POST, OPTIONS',
        },
      },
    );
  }

  const server = buildFactoryMcpServer();
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    maxRequestBodySize: 256 * 1024,
  });

  await server.connect(transport);
  try {
    return await transport.handleRequest(req);
  } finally {
    await Promise.allSettled([server.close(), transport.close()]);
  }
}

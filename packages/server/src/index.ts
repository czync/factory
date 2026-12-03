import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { z } from 'zod';
import { MCP_TOOL_COUNT } from '../../shared/mcp.ts';
import { handleMcpRequest } from './mcp.ts';
import { createMockHarnessRouter } from './mockHarness.ts';
import { createMockPortalsRouter } from './mockPortals.ts';
import { dispatchInvocation, normalizeDispatch, parseAndDispatchWebhook } from './agentcore.ts';
import {
  LedgerConflictError,
  ObservationSchema,
  WikiPublishPostSchema,
  getPublishedWiki,
  recordPublishedWiki,
  getPublishedSnapshotId,
  ingestObservations,
  publishFactsBundle,
  readBundleDirectory,
} from './ledger.ts';
import {
  REPO_ROOT,
  StateConflictError,
  getDbDependencies,
  getGraphImpact,
  getGraphSnapshot,
  getKnowledgeIndex,
  getPrEvidenceContext,
  getPrReviewerMetrics,
  listBatchPrRuns,
  listFactEvidence,
  listOnboardingReceipts,
  loadAgentKitManifest,
  loadAgentKitPlaybook,
  loadAgentKitPrinciples,
  loadAgentKitRules,
  recordBatchPrRunWithStatus,
  recordOnboardingReceiptWithStatus,
  recordPrFindingDisposition,
  listAgentCoreDispatches,
  listPrReviewSummaries,
} from './state.ts';

const MAX_REST_BODY_BYTES = 64 * 1024;

const DEFAULT_ALLOWED_ORIGINS = [
  'http://127.0.0.1:5173',
  'http://localhost:5173',
  'http://127.0.0.1:4310',
  'http://localhost:4310',
];

const APP_ID_REGEX = /^[A-Z0-9][A-Z0-9_-]{1,31}$/i;
const CLIENT_OP_ID_REGEX = /^[A-Za-z0-9][A-Za-z0-9._:-]{5,127}$/;

const OnboardingReceiptPostSchema = z
  .object({
    appId: z.string().trim().regex(APP_ID_REGEX, 'Invalid appId format'),
    step: z.string().trim().min(1).max(160),
    channel: z.enum(['GHE API', 'Harness API', 'Portal Autofill']),
    receipt: z.string().trim().min(1).max(256),
    mode: z.enum(['live', 'dry-run']).default('dry-run'),
    clientOperationId: z
      .string()
      .trim()
      .regex(CLIENT_OP_ID_REGEX, 'Invalid clientOperationId format')
      .optional(),
  })
  .strict();

const BatchPrRunPostSchema = z
  .object({
    recipeId: z
      .string()
      .trim()
      .regex(/^[a-z0-9][a-z0-9_-]{1,63}$/i, 'Invalid recipeId format'),
    repos: z.array(z.string().trim().regex(APP_ID_REGEX, 'Invalid repo appId')).min(1).max(100),
    mode: z.enum(['live', 'dry-run']).default('dry-run'),
    prUrls: z.array(z.string().trim().url().max(512)).max(100).default([]),
    commitShas: z
      .record(
        z.string().trim().regex(APP_ID_REGEX),
        z
          .string()
          .trim()
          .regex(/^[a-f0-9]{40}$/i),
      )
      .optional(),
    clientOperationId: z
      .string()
      .trim()
      .regex(CLIENT_OP_ID_REGEX, 'Invalid clientOperationId format')
      .optional(),
  })
  .strict()
  .refine((data) => data.mode !== 'live' || data.prUrls.length > 0, {
    message: 'Live batch PR runs must include at least one verified upstream PR URL',
    path: ['prUrls'],
  });

const FactsIngestPostSchema = z
  .object({
    bundlePath: z.string().trim().min(1).max(2048),
    expectedSnapshotId: z.string().trim().min(1).max(256).nullable(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/i),
  })
  .strict();

const MdaIngestPostSchema = z
  .object({
    observations: z.array(ObservationSchema).max(10000),
  })
  .strict();

export function isLoopbackHost(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase();
  return (
    normalized === '127.0.0.1' ||
    normalized === 'localhost' ||
    normalized === '::1' ||
    normalized === '[::1]'
  );
}

function buildAllowedOrigins(): Set<string> {
  const set = new Set<string>(DEFAULT_ALLOWED_ORIGINS);
  const extra = process.env.FACTORY_ALLOWED_ORIGINS ?? '';
  for (const raw of extra.split(',')) {
    const trimmed = raw.trim().replace(/\/$/, '');
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      set.add(parsed.origin);
    } catch {
      // Ignore malformed origin entry
    }
  }
  return set;
}

export function normalizeHostEntry(raw: string): string | null {
  const trimmed = raw.trim().toLowerCase();
  if (
    !trimmed ||
    trimmed === '0.0.0.0' ||
    trimmed === '::' ||
    trimmed === '[::]' ||
    /[\s/]/.test(trimmed)
  ) {
    return null;
  }
  const extracted = extractHostWithoutPort(trimmed);
  if (extracted) {
    return extracted;
  }
  if (trimmed.includes(':') && !trimmed.startsWith('[')) {
    return extractHostWithoutPort(`[${trimmed}]`);
  }
  return null;
}

export function buildAllowedHostnames(bindHost: string): Set<string> {
  const set = new Set<string>(['127.0.0.1', 'localhost', '[::1]']);
  const normalizedBind = normalizeHostEntry(bindHost);
  if (normalizedBind) {
    set.add(normalizedBind);
  }
  const extra = process.env.FACTORY_ALLOWED_HOSTS ?? '';
  for (const raw of extra.split(',')) {
    const normalized = normalizeHostEntry(raw);
    if (normalized) {
      set.add(normalized);
    }
  }
  return set;
}

export function extractHostWithoutPort(hostHeader: string): string | null {
  const trimmed = hostHeader.trim().toLowerCase();
  if (!trimmed || /[\s/]/.test(trimmed)) return null;
  if (trimmed.startsWith('[')) {
    const closeIdx = trimmed.indexOf(']');
    if (closeIdx === -1) return null;
    const hostPart = trimmed.slice(0, closeIdx + 1);
    const rest = trimmed.slice(closeIdx + 1);
    if (rest === '') return hostPart;
    if (!/^:\d{1,5}$/.test(rest)) return null;
    const port = Number(rest.slice(1));
    return port >= 1 && port <= 65535 ? hostPart : null;
  }
  const parts = trimmed.split(':');
  if (parts.length === 1) return parts[0] ?? null;
  if (parts.length === 2) {
    const [hostPart, portPart] = parts;
    if (!hostPart || !portPart || !/^\d{1,5}$/.test(portPart)) return null;
    const port = Number(portPart);
    return port >= 1 && port <= 65535 ? hostPart : null;
  }
  return null;
}

function tokensMatchConstantTime(provided: string, expected: string): boolean {
  const a = createHash('sha256').update(provided).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader) return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

function parsePaginationQuery(c: Context): { limit?: number; offset?: number; appId?: string } {
  const limitRaw = c.req.query('limit');
  const offsetRaw = c.req.query('offset');
  const appId = c.req.query('appId');
  const limit = limitRaw && /^\d+$/.test(limitRaw) ? Number(limitRaw) : undefined;
  const offset = offsetRaw && /^\d+$/.test(offsetRaw) ? Number(offsetRaw) : undefined;
  return { limit, offset, appId };
}

export interface FactoryServerOptions {
  hostname?: string;
  distDir?: string;
}

export function createFactoryServer(options: FactoryServerOptions = {}) {
  const bindHost = options.hostname ?? process.env.FACTORY_SERVER_HOST?.trim() ?? '127.0.0.1';
  const nonLoopback = !isLoopbackHost(bindHost);

  const app = new Hono();

  // 1. Host header allowlist (DNS rebinding protection)
  app.use('*', async (c, next) => {
    const hostHeader = c.req.header('host');
    if (hostHeader) {
      const hostname = extractHostWithoutPort(hostHeader);
      const allowedHosts = buildAllowedHostnames(bindHost);
      if (!hostname || !allowedHosts.has(hostname)) {
        return c.json({ error: 'Forbidden Host header' }, 403);
      }
    } else if (nonLoopback) {
      return c.json({ error: 'Missing Host header' }, 403);
    }
    return next();
  });

  // 2. Same-origin requests and explicitly allowed cross-origin clients
  app.use('*', async (c, next) => {
    const origin = c.req.header('origin');
    if (origin && !buildAllowedOrigins().has(origin)) {
      const requestUrl = new URL(c.req.url);
      const sameOrigin =
        origin === requestUrl.origin && c.req.header('host')?.toLowerCase() === requestUrl.host;
      if (!sameOrigin) return c.json({ error: 'Origin not allowed' }, 403);
    }
    return next();
  });

  app.use(
    '*',
    cors({
      origin: (origin) => {
        const allowedOrigins = buildAllowedOrigins();
        return allowedOrigins.has(origin) ? origin : null;
      },
      allowMethods: ['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization', 'Accept', 'Mcp-Protocol-Version', 'x-api-key'],
      credentials: true,
      maxAge: 600,
    }),
  );

  // 3. Bearer token authentication with optional read/write token separation
  const requireAuth = (scope: 'read' | 'write') => {
    return async (c: Context, next: () => Promise<void>) => {
      if (c.req.method === 'OPTIONS') {
        return next();
      }
      const apiToken = process.env.FACTORY_API_TOKEN?.trim() || '';
      const writeToken = process.env.FACTORY_WRITE_TOKEN?.trim() || '';
      const authConfigured = Boolean(apiToken || writeToken);

      if (!authConfigured && !nonLoopback) {
        return next();
      }
      if (!authConfigured && nonLoopback) {
        return c.json(
          { error: 'Server misconfigured: FACTORY_API_TOKEN is required on non-loopback host' },
          503,
        );
      }

      const provided = extractBearerToken(c.req.header('authorization'));
      if (!provided) {
        return c.json({ error: 'Unauthorized: Bearer token required' }, 401, {
          'WWW-Authenticate': 'Bearer realm="factory-server"',
        });
      }

      if (scope === 'write') {
        const expectedWrite = writeToken || apiToken;
        if (!expectedWrite || !tokensMatchConstantTime(provided, expectedWrite)) {
          return c.json({ error: 'Forbidden: insufficient write token scope' }, 403);
        }
        return next();
      }

      const validRead =
        (Boolean(apiToken) && tokensMatchConstantTime(provided, apiToken)) ||
        (Boolean(writeToken) && tokensMatchConstantTime(provided, writeToken));
      if (!validRead) {
        return c.json({ error: 'Unauthorized: invalid Bearer token' }, 401);
      }
      return next();
    };
  };

  app.get('/health', (c) => {
    const manifest = loadAgentKitManifest();
    return c.json({
      status: 'ok',
      service: 'factory-server',
      version: '0.4.0',
      agentKitVersion: manifest.version,
      mcpEndpoint: '/mcp',
      mcpTools: MCP_TOOL_COUNT,
    });
  });

  // GHE is authenticated with the signed webhook body. The route deliberately
  // sits outside /api so a webhook does not need a bearer token as well.
  const handleGheWebhook = async (c: Context) => {
    let body: string;
    try {
      body = await c.req.text();
      const result = await parseAndDispatchWebhook(body, {
        event: c.req.header('x-github-event'),
        delivery: c.req.header('x-github-delivery'),
        signature: c.req.header('x-hub-signature-256'),
      });
      return c.json(result ? { ...result } : { accepted: true, ignored: true }, 202);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const status = /signature|verification/i.test(message) ? 401 : 400;
      return c.json({ error: message }, status as 400 | 401);
    }
  };
  app.post('/webhooks/ghe', handleGheWebhook);
  app.post('/api/agentcore/webhook', handleGheWebhook);

  // Apply read auth to GET /api/* and write auth + body size cap to POST /api/*
  app.use('/api/*', async (c, next) => {
    const scope = c.req.method === 'POST' ? 'write' : 'read';
    return requireAuth(scope)(c, next);
  });

  const limitBody = (maxSize: number) => bodyLimit({
    maxSize,
    onError: (c) => c.json({ error: `Payload Too Large (max ${maxSize} bytes)` }, 413),
  });

  const maxWikiBytes = 4 * 1024 * 1024;
  const limitWiki = limitBody(maxWikiBytes);
  const limitRest = limitBody(MAX_REST_BODY_BYTES);
  app.use('/api/*', async (c, next) => {
    if (c.req.method !== 'POST') return next();
    const isWiki = /^\/api\/wiki\/[^/]+$/.test(c.req.path);
    const maxSize = isWiki ? maxWikiBytes : MAX_REST_BODY_BYTES;
    const contentLength = c.req.header('content-length');
    if (contentLength && Number(contentLength) > maxSize) {
      return c.json({ error: `Payload Too Large (max ${maxSize} bytes)` }, 413);
    }
    return (isWiki ? limitWiki : limitRest)(c, next);
  });

  app.post('/api/agentcore/dispatch', async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON payload' }, 400);
    }
    try {
      const dispatch = normalizeDispatch(rawBody);
      const parsed =
        rawBody && typeof rawBody === 'object' ? (rawBody as Record<string, unknown>) : {};
      const operationId =
        typeof parsed.clientOperationId === 'string' ? parsed.clientOperationId.trim() : '';
      const result = await dispatchInvocation(dispatch.mode, dispatch.job, {
        dedupeKey: operationId
          ? `manual:${operationId}`
          : `manual:${dispatch.mode}:${dispatch.job.jobId}:${randomUUID()}`,
      });
      return c.json(result, 202);
    } catch (error) {
      return c.json(
        {
          error: 'Invalid AgentCore dispatch payload',
          detail: error instanceof Error ? error.message : String(error),
        },
        400,
      );
    }
  });

  app.get('/api/agentcore/dispatches', (c) => {
    const workerMode = c.req.query('workerMode');
    return c.json({
      dispatches: listAgentCoreDispatches({
        workerMode:
          workerMode === 'pr-reviewer' || workerMode === 'kb-builder' ? workerMode : undefined,
      }),
    });
  });

  app.get('/api/agentcore/reviews', (c) => {
    const prRaw = c.req.query('prNumber');
    const prNumber = prRaw && /^\d+$/.test(prRaw) ? Number(prRaw) : undefined;
    return c.json({
      reviews: listPrReviewSummaries({ appId: c.req.query('appId'), prNumber }),
    });
  });

  app.get('/api/agentcore/reviews/metrics', (c) => {
    return c.json(getPrReviewerMetrics({ appId: c.req.query('appId') }));
  });

  app.post('/api/agentcore/reviews/:reviewId/findings/:fingerprint/disposition', async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON payload' }, 400);
    }
    const schema = z.object({
      status: z.enum(['fixed', 'dismissed_fp', 'intentional', 'ignored']),
      reason: z.string().trim().max(512).optional(),
      updatedBy: z.string().trim().max(128).optional(),
    });
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid finding disposition payload', detail: parsed.error.message }, 400);
    }
    const reviewId = c.req.param('reviewId');
    const fingerprint = c.req.param('fingerprint');
    const updated = recordPrFindingDisposition(reviewId, fingerprint, parsed.data);
    if (!updated) {
      return c.json({ error: `Review "${reviewId}" not found` }, 404);
    }
    return c.json({ review: updated });
  });

  app.get('/api/agent-kit', (c) => {
    return c.json({
      manifest: loadAgentKitManifest(),
      rules: loadAgentKitRules(c.req.query('wp')),
    });
  });

  app.get('/api/agent-kit/rules', (c) => {
    return c.json(loadAgentKitRules(c.req.query('wp')));
  });

  app.get('/api/agent-kit/playbooks', (c) => {
    return c.json(loadAgentKitPlaybook());
  });

  app.get('/api/agent-kit/playbooks/:id', (c) => {
    const id = c.req.param('id');
    const result = loadAgentKitPlaybook(id);
    if (result.error || !result.playbook) {
      return c.json(
        { error: result.error ?? `Playbook "${id}" not found`, available: result.available },
        404,
      );
    }
    if (c.req.query('format') === 'markdown') {
      return c.text(result.playbook.content, 200, {
        'Content-Type': 'text/markdown; charset=utf-8',
      });
    }
    return c.json(result);
  });

  app.get('/api/agent-kit/principles', (c) => {
    const idsParam = c.req.query('ids');
    const ids = idsParam
      ? idsParam
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;
    return c.json(loadAgentKitPrinciples(ids));
  });

  app.get('/api/agent-kit/principles/:id', (c) => {
    const id = c.req.param('id');
    const result = loadAgentKitPrinciples([id]);
    const item = result.principles?.[0];
    if (!item) {
      return c.json({ error: `Principle "${id}" not found`, available: result.available }, 404);
    }
    if (c.req.query('format') === 'markdown') {
      return c.text(item.content, 200, { 'Content-Type': 'text/markdown; charset=utf-8' });
    }
    return c.json({ version: result.version, principle: item });
  });

  app.get('/api/ingest/head', (c) => {
    return c.json({ snapshotId: getPublishedSnapshotId() });
  });

  app.get('/api/graph', (c) => {
    return c.json(getGraphSnapshot());
  });

  app.get('/api/graph/impact/:nodeId', (c) => {
    return c.json(getGraphImpact(c.req.param('nodeId')));
  });

  app.get('/api/facts/evidence', (c) => {
    const rawLimit = Number(c.req.query('limit') ?? '50');
    const rawOffset = Number(c.req.query('offset') ?? '0');
    return c.json(
      listFactEvidence({
        node: c.req.query('node'),
        from: c.req.query('from') ?? undefined,
        to: c.req.query('to') ?? undefined,
        evidenceId: c.req.query('evidenceId') ?? undefined,
        limit: Number.isFinite(rawLimit) ? rawLimit : 50,
        offset: Number.isFinite(rawOffset) ? rawOffset : 0,
      }),
    );
  });

  app.post('/api/ingest/facts', async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON payload' }, 400);
    }
    const parsed = FactsIngestPostSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Invalid facts ingest payload', issues: parsed.error.issues }, 400);
    }
    try {
      const bundle = readBundleDirectory(parsed.data.bundlePath);
      if (bundle.manifest.sha256.toLowerCase() !== parsed.data.sha256.toLowerCase()) {
        return c.json({ error: 'Bundle hash mismatch' }, 400);
      }
      const result = publishFactsBundle(bundle, parsed.data.expectedSnapshotId);
      return c.json(result, result.created ? 201 : 200);
    } catch (error) {
      if (error instanceof LedgerConflictError) {
        return c.json({ error: 'Snapshot conflict', detail: error.message }, 409);
      }
      return c.json(
        {
          error: 'Failed to ingest facts',
          detail: error instanceof Error ? error.message : 'Invalid bundle',
        },
        400,
      );
    }
  });

  app.post('/api/ingest/mda', async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON payload' }, 400);
    }
    const parsed = MdaIngestPostSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Invalid MDA ingest payload', issues: parsed.error.issues }, 400);
    }
    try {
      return c.json(ingestObservations(parsed.data.observations), 201);
    } catch (error) {
      return c.json(
        {
          error: 'Failed to ingest observations',
          detail: error instanceof Error ? error.message : 'Invalid observation',
        },
        400,
      );
    }
  });

  app.get('/api/wiki/:appId', (c) => {
    const appId = c.req.param('appId');
    const index = getKnowledgeIndex(appId);
    const published = getPublishedWiki(appId, 'bundleSha256' in index ? index.bundleSha256 : undefined);
    if (
      published &&
      (!('bundleSha256' in index) || published.bundleSha256 === index.bundleSha256)
    ) {
      return c.json({
        ...index,
        publishedWiki: published,
      });
    }
    return c.json(index);
  });

  app.post('/api/wiki/:appId', async (c) => {
    const appId = c.req.param('appId');
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON payload' }, 400);
    }
    const parsed = WikiPublishPostSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Invalid wiki publish payload', issues: parsed.error.issues }, 400);
    }
    const record = recordPublishedWiki(appId, parsed.data);
    return c.json(
      {
        appId: record.appId,
        commitSha: record.commitSha,
        claimCount: record.claims.length,
        publishedAt: record.publishedAt,
      },
      201,
    );
  });

  app.get('/api/db-dependencies', (c) => {
    return c.json(getDbDependencies(c.req.query('appId')));
  });

  app.get('/api/evidence/:appId', (c) => {
    return c.json(getPrEvidenceContext(c.req.param('appId')));
  });

  app.get('/api/onboarding/receipts', (c) => {
    return c.json({ receipts: listOnboardingReceipts(parsePaginationQuery(c)) });
  });

  app.post('/api/onboarding/receipts', async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON payload' }, 400);
    }

    const parsed = OnboardingReceiptPostSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        { error: 'Invalid onboarding receipt payload', issues: parsed.error.issues },
        400,
      );
    }

    try {
      const { record, created } = recordOnboardingReceiptWithStatus({
        appId: parsed.data.appId.toUpperCase(),
        step: parsed.data.step,
        channel: parsed.data.channel,
        receipt: parsed.data.receipt,
        mode: parsed.data.mode,
        ...(parsed.data.clientOperationId
          ? { clientOperationId: parsed.data.clientOperationId }
          : {}),
      });
      return c.json(record, created ? 201 : 200);
    } catch (err) {
      if (err instanceof StateConflictError) {
        return c.json({ error: 'Idempotency conflict', detail: err.message }, 409);
      }
      return c.json(
        {
          error: 'Failed to persist onboarding receipt',
          detail: err instanceof Error ? err.message : 'Storage write error',
        },
        500,
      );
    }
  });

  app.get('/api/batch-prs/runs', (c) => {
    return c.json({ runs: listBatchPrRuns(parsePaginationQuery(c)) });
  });

  app.post('/api/batch-prs/runs', async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON payload' }, 400);
    }

    const parsed = BatchPrRunPostSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Invalid batch PR run payload', issues: parsed.error.issues }, 400);
    }

    try {
      const normalizedShas = parsed.data.commitShas
        ? Object.fromEntries(
            Object.entries(parsed.data.commitShas).map(([k, v]) => [
              k.toUpperCase(),
              v.toLowerCase(),
            ]),
          )
        : undefined;
      const { record, created } = recordBatchPrRunWithStatus({
        recipeId: parsed.data.recipeId,
        repos: parsed.data.repos.map((r) => r.toUpperCase()),
        mode: parsed.data.mode,
        prUrls: parsed.data.prUrls,
        ...(normalizedShas ? { commitShas: normalizedShas } : {}),
        ...(parsed.data.clientOperationId
          ? { clientOperationId: parsed.data.clientOperationId }
          : {}),
      });
      return c.json(record, created ? 201 : 200);
    } catch (err) {
      if (err instanceof StateConflictError) {
        return c.json({ error: 'Idempotency conflict', detail: err.message }, 409);
      }
      return c.json(
        {
          error: 'Failed to persist batch PR run',
          detail: err instanceof Error ? err.message : 'Storage write error',
        },
        500,
      );
    }
  });

  // Mock enterprise portal APIs (ServiceNow / SailPoint / Jira Intake) for browser automation testing
  app.route('/api/mock-portals', createMockPortalsRouter());

  // Mock Harness NextGen Gateway APIs (/gateway/pipeline/api/*, /gateway/ng/api/*, /gateway/log-service/*, /gateway/sto/*)
  app.route('/gateway', createMockHarnessRouter());

  // Stateless JSON-RPC HTTP MCP Endpoint (POST only; 405 for standalone SSE GET/DELETE)
  app.use('/mcp', requireAuth('read'));
  app.post('/mcp', (c) => handleMcpRequest(c.req.raw));
  app.on(['GET', 'DELETE', 'PUT', 'PATCH'], '/mcp', (c) =>
    c.json({ error: 'Method Not Allowed. Use POST /mcp for stateless JSON-RPC requests.' }, 405, {
      Allow: 'POST, OPTIONS',
    }),
  );

  // Explicit JSON 404 for unmatched API routes so they never fall through to SPA index.html
  app.all('/api', requireAuth('read'), (c) => c.json({ error: 'API route not found' }, 404));
  app.all('/api/*', (c) => c.json({ error: 'API route not found' }, 404));

  // Optional static hosting + SPA index.html fallback using resolved absolute distDir
  const distDir = options.distDir ? resolve(options.distDir) : resolve(REPO_ROOT, 'dist');
  if (existsSync(distDir)) {
    app.use('/*', serveStatic({ root: distDir }));
    const serveSpaIndex = serveStatic({ root: distDir, path: 'index.html' });
    app.on(['GET', 'HEAD'], '/*', async (c, next) => {
      if (
        c.req.path === '/api' ||
        c.req.path.startsWith('/api/') ||
        c.req.path === '/gateway' ||
        c.req.path.startsWith('/gateway/') ||
        c.req.path === '/mcp' ||
        c.req.path.startsWith('/mcp/') ||
        c.req.path === '/health'
      ) {
        return next();
      }
      return serveSpaIndex(c, next);
    });
  }

  return app;
}

export function isDirectServerEntry(
  argv1: string | undefined = process.argv[1],
  metaUrl: string = import.meta.url,
): boolean {
  if (!argv1) return false;
  try {
    return pathToFileURL(resolve(argv1)).href === metaUrl;
  } catch {
    return false;
  }
}

const isDirectRun = isDirectServerEntry();
if (isDirectRun) {
  const rawPort = process.env.FACTORY_SERVER_PORT ?? '4310';
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error(`[factory-server] Invalid FACTORY_SERVER_PORT "${rawPort}". Expected 1..65535.`);
    process.exit(1);
  }

  const hostname = process.env.FACTORY_SERVER_HOST?.trim() || '127.0.0.1';
  const hasAuthToken = Boolean(
    process.env.FACTORY_API_TOKEN?.trim() || process.env.FACTORY_WRITE_TOKEN?.trim(),
  );
  if (!isLoopbackHost(hostname) && !hasAuthToken) {
    console.error(
      `[factory-server] Refusing to bind to non-loopback host "${hostname}" without FACTORY_API_TOKEN or FACTORY_WRITE_TOKEN set.`,
    );
    process.exit(1);
  }

  const listenHostname =
    hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
  const app = createFactoryServer({ hostname });
  serve({ fetch: app.fetch, port, hostname: listenHostname }, (info) => {
    const displayHost =
      listenHostname.includes(':') && !listenHostname.startsWith('[')
        ? `[${listenHostname}]`
        : listenHostname;
    console.log(`[factory-server] listening on http://${displayHost}:${info.port}`);
    console.log(
      `[factory-server] MCP endpoint ready at http://${displayHost}:${info.port}/mcp (${MCP_TOOL_COUNT} read-only tools, POST JSON mode)`,
    );
  });
}

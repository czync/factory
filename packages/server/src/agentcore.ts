import { createHmac, timingSafeEqual, createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type {
  Invocation,
  KnowledgeJob,
  PriorFinding,
  ReviewJob,
  ReviewRiskTier,
  ReviewSourceTool,
} from '../../../cloud/agentcore/src/contract.ts';
import {
  invocationSchema,
  priorFindingSchema,
  reviewRiskTiers,
  reviewSourceTools,
} from '../../../cloud/agentcore/src/contract.ts';
import { getPublishedSnapshotId } from './ledger.ts';
import {
  listPrReviewSummaries,
  recordAgentCoreDispatchWithStatus,
  recordPrReviewSummary,
  updateAgentCoreDispatch,
  type PrReviewSummary,
} from './state.ts';

const RepoSchema = z.union([
  z.string().trim().min(1).max(256),
  z.object({ owner: z.string().trim().min(1).max(128), name: z.string().trim().min(1).max(128) }),
]);

const RawDispatchSchema = z
  .object({
    workerMode: z.enum(['pr-reviewer', 'kb-builder', 'knowledge-builder']).optional(),
    mode: z.string().trim().min(1).max(32).optional(),
    job: z.record(z.string(), z.unknown()).optional(),
    jobId: z.string().trim().min(1).max(256).optional(),
    appId: z.string().trim().min(1).max(64).optional(),
    repo: RepoSchema.optional(),
    initiatorUser: z.string().trim().min(1).max(256).optional(),
    prNumber: z.number().int().positive().optional(),
    baseSha: z.string().trim().min(1).max(128).optional(),
    headSha: z.string().trim().min(1).max(128).optional(),
    prTitle: z.string().trim().min(1).max(256).optional(),
    prBody: z.string().max(4000).optional(),
    sourceTool: reviewSourceTools.optional(),
    reviewRound: z.number().int().min(1).max(20).optional(),
    previousReviewedHeadSha: z.string().trim().min(1).max(128).optional(),
    priorFindings: z.array(priorFindingSchema).max(50).optional(),
    riskTierOverride: reviewRiskTiers.optional(),
    commitSha: z.string().trim().min(1).max(128).optional(),
    previousCommitSha: z.string().trim().min(1).max(128).optional(),
    expectedSnapshotId: z.string().trim().min(1).max(256).nullable().optional(),
    scanMode: z.enum(['incremental', 'full']).optional(),
    factoryServerUrl: z.string().url().optional(),
  })
  .passthrough();

const DispatchMode = z.enum(['pr-reviewer', 'kb-builder']);
type DispatchMode = z.infer<typeof DispatchMode>;

export interface DispatchAccepted {
  accepted: true;
  duplicate: boolean;
  dispatchId: string;
  sessionId: string;
  jobId: string;
  workerMode: DispatchMode;
}

interface DispatchContext {
  dedupeKey: string;
  eventId?: string;
}

function recordString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function normalizeRepo(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (value && typeof value === 'object') {
    const owner = recordString((value as { owner?: unknown }).owner);
    const name = recordString((value as { name?: unknown }).name);
    if (owner && name) return `${owner}/${name}`;
  }
  return undefined;
}

function sessionIdFor(mode: DispatchMode, job: Invocation): string {
  if (mode === 'pr-reviewer') {
    const review = job as ReviewJob;
    return `pr-${job.appId}-${review.prNumber}-${review.headSha}`;
  }
  const kb = job as KnowledgeJob;
  return `kb-${job.appId}-${kb.commitSha}`;
}

function manualSessionId(mode: DispatchMode, job: Invocation): string {
  return `manual-${mode}-${job.appId}-${Date.now()}-${randomUUID().slice(0, 8)}`;
}

export function normalizeDispatch(raw: unknown): { mode: DispatchMode; job: Invocation } {
  const parsed = RawDispatchSchema.parse(raw);
  const nested = parsed.job ?? {};
  const value = (key: string): unknown => nested[key] ?? parsed[key as keyof typeof parsed];
  const directMode = recordString(value('workerMode')) ?? recordString(parsed.workerMode);
  const modeField = recordString(parsed.mode);
  const rawMode =
    directMode ??
    (modeField === 'pr-reviewer' || modeField === 'kb-builder' || modeField === 'knowledge-builder'
      ? modeField
      : undefined);
  const mode = DispatchMode.parse(rawMode === 'knowledge-builder' ? 'kb-builder' : rawMode);
  const jobId = recordString(value('jobId'));
  const appId = recordString(value('appId'));
  const repo = normalizeRepo(value('repo'));
  const initiatorUser = recordString(value('initiatorUser'));
  if (!jobId || !appId || !repo || !initiatorUser) {
    throw new Error('Dispatch requires jobId, appId, repo, and initiatorUser.');
  }
  const common = { jobId, appId, repo, initiatorUser, workerMode: mode };
  if (mode === 'pr-reviewer') {
    const prNumber = value('prNumber');
    const baseSha = recordString(value('baseSha'));
    const headSha = recordString(value('headSha'));
    if (
      typeof prNumber !== 'number' ||
      !Number.isInteger(prNumber) ||
      prNumber < 1 ||
      !baseSha ||
      !headSha
    ) {
      throw new Error('PR reviewer dispatch requires prNumber, baseSha, and headSha.');
    }
    const prTitle = recordString(value('prTitle'));
    const rawPrBody = value('prBody');
    const prBody = typeof rawPrBody === 'string' && rawPrBody.length > 0 ? rawPrBody.slice(0, 4000) : undefined;
    const sourceToolRaw = value('sourceTool');
    const sourceTool =
      typeof sourceToolRaw === 'string' ? reviewSourceTools.parse(sourceToolRaw) : undefined;
    const reviewRoundRaw = value('reviewRound');
    const reviewRound = typeof reviewRoundRaw === 'number' ? reviewRoundRaw : undefined;
    const previousReviewedHeadSha = recordString(value('previousReviewedHeadSha'));
    const priorFindingsRaw = value('priorFindings');
    const priorFindings = Array.isArray(priorFindingsRaw)
      ? z.array(priorFindingSchema).max(50).parse(priorFindingsRaw)
      : undefined;
    const riskTierRaw = value('riskTierOverride');
    const riskTierOverride =
      typeof riskTierRaw === 'string' ? reviewRiskTiers.parse(riskTierRaw) : undefined;
    const job = {
      mode,
      job: {
        ...common,
        prNumber,
        baseSha,
        headSha,
        ...(prTitle ? { prTitle } : {}),
        ...(prBody ? { prBody } : {}),
        ...(sourceTool ? { sourceTool } : {}),
        ...(reviewRound !== undefined ? { reviewRound } : {}),
        ...(previousReviewedHeadSha ? { previousReviewedHeadSha } : {}),
        ...(priorFindings && priorFindings.length > 0 ? { priorFindings } : {}),
        ...(riskTierOverride ? { riskTierOverride } : {}),
      } as ReviewJob,
    };
    const checked = invocationSchema.safeParse(job.job);
    if (!checked.success) throw new Error(`Invalid invocation: ${checked.error.message}`);
    return { mode, job: checked.data };
  }
  const commitSha = recordString(value('commitSha'));
  if (!commitSha) throw new Error('Knowledge builder dispatch requires commitSha.');
  const previousCommitSha = recordString(value('previousCommitSha'));
  const expectedSnapshotId = value('expectedSnapshotId');
  if (
    expectedSnapshotId !== undefined &&
    expectedSnapshotId !== null &&
    typeof expectedSnapshotId !== 'string'
  ) {
    throw new Error('expectedSnapshotId must be a string or null.');
  }
  const scanMode =
    value('scanMode') ?? (parsed.workerMode ? parsed.mode : undefined) ?? nested.mode;
  const modeValue = scanMode === undefined ? 'incremental' : scanMode;
  if (modeValue !== 'incremental' && modeValue !== 'full') {
    throw new Error('scanMode must be incremental or full.');
  }
  const job = {
    mode,
    job: {
      ...common,
      commitSha,
      ...(previousCommitSha ? { previousCommitSha } : {}),
      expectedSnapshotId:
        expectedSnapshotId === undefined ? (getPublishedSnapshotId() ?? null) : expectedSnapshotId,
      mode: modeValue,
    } as KnowledgeJob,
  };
  const checked = invocationSchema.safeParse(job.job);
  if (!checked.success) throw new Error(`Invalid invocation: ${checked.error.message}`);
  return { mode, job: checked.data };
}

function bodyWithResponse(value: unknown): unknown {
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as unknown;
    } catch {
      return value;
    }
  }
  if (value && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    if ('payload' in object) return bodyWithResponse(object.payload);
    if ('body' in object) return bodyWithResponse(object.body);
    if ('result' in object) return bodyWithResponse(object.result);
  }
  return value;
}

async function invokeLocal(job: Invocation, sessionId: string): Promise<unknown> {
  const configured = process.env.AGENTCORE_LOCAL_URL?.trim();
  if (!configured) {
    const aws = await import('../../../cloud/agentcore/src/aws.ts');
    return aws.invokeAws(job, sessionId);
  }
  const endpoint = new URL(
    '/invocations',
    configured.endsWith('/') ? configured : `${configured}/`,
  );
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-AgentCore-Session-Id': sessionId },
    body: JSON.stringify(job),
  });
  const text = await response.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text) as unknown;
  } catch {
    // Keep text in the error below.
  }
  if (!response.ok) {
    throw new Error(
      `AgentCore local runtime returned HTTP ${response.status}: ${text.slice(0, 512)}`,
    );
  }
  return body;
}

function summaryFromResult(
  job: ReviewJob,
  result: unknown,
): Omit<PrReviewSummary, 'id' | 'recordedAt'> {
  const body = bodyWithResponse(result);
  const object = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const returnedJobId = recordString(object.jobId);
  const verdict = recordString(object.verdict);
  const summary =
    object.summaryMarkdown ?? object.summary ?? object.stage2Semantic ?? object.stage1Deterministic;
  if (returnedJobId !== job.jobId || !verdict || summary === undefined) {
    throw new Error('AgentCore reviewer returned an incomplete review summary.');
  }
  const reviewRound =
    typeof object.reviewRound === 'number' && Number.isInteger(object.reviewRound)
      ? object.reviewRound
      : job.reviewRound;
  const rawTier = recordString(object.riskTier);
  const riskTier: ReviewRiskTier | undefined =
    rawTier === 'quick' || rawTier === 'standard' || rawTier === 'deep' ? rawTier : undefined;
  const escalatedToHuman =
    typeof object.escalatedToHuman === 'boolean' ? object.escalatedToHuman : undefined;
  return {
    jobId: job.jobId,
    appId: job.appId,
    prNumber: job.prNumber,
    headSha: job.headSha,
    verdict,
    ...(reviewRound !== undefined ? { reviewRound } : {}),
    ...(riskTier ? { riskTier } : {}),
    ...(escalatedToHuman !== undefined ? { escalatedToHuman } : {}),
    summary: body,
  };
}

function inferSourceTool(pullRequest: Record<string, unknown>): ReviewSourceTool | undefined {
  const title = recordString(pullRequest.title)?.toLowerCase() ?? '';
  const head = (pullRequest.head ?? {}) as Record<string, unknown>;
  const branchRef = recordString(head.ref)?.toLowerCase() ?? '';
  const labels = Array.isArray(pullRequest.labels)
    ? pullRequest.labels
        .map((label) =>
          label && typeof label === 'object'
            ? (recordString((label as Record<string, unknown>).name)?.toLowerCase() ?? '')
            : '',
        )
        .join(' ')
    : '';
  const haystack = `${title} ${branchRef} ${labels}`;
  if (haystack.includes('blitzy')) return 'blitzy';
  if (haystack.includes('copilot')) return 'copilot-squad';
  return undefined;
}

function collectConvergenceContext(
  appId: string,
  prNumber: number,
  currentHeadSha: string,
): {
  reviewRound?: number;
  previousReviewedHeadSha?: string;
  priorFindings?: PriorFinding[];
} {
  const history = listPrReviewSummaries({ appId, prNumber, limit: 20 });
  if (history.length === 0) return {};
  const priorShas = new Set(history.map((item) => item.headSha));
  const reviewRound = priorShas.has(currentHeadSha) ? priorShas.size : priorShas.size + 1;
  const latestDifferent = history.find(
    (item) => /^[0-9a-f]{40}$/.test(item.headSha) && item.headSha !== currentHeadSha,
  );
  const byFingerprint = new Map<string, PriorFinding>();
  // Iterate oldest-to-newest so newer dispositions override older ones.
  for (const row of [...history].reverse()) {
    const dispositions = row.findingDispositions ?? {};
    const summaryObj =
      row.summary && typeof row.summary === 'object'
        ? (row.summary as Record<string, unknown>)
        : {};
    const stage2 =
      summaryObj.stage2Semantic && typeof summaryObj.stage2Semantic === 'object'
        ? (summaryObj.stage2Semantic as Record<string, unknown>)
        : {};
    const rawFindings = Array.isArray(stage2.findings) ? stage2.findings : [];
    for (const raw of rawFindings) {
      if (!raw || typeof raw !== 'object') continue;
      const f = raw as Record<string, unknown>;
      const severity = recordString(f.severity)?.toUpperCase();
      const category = recordString(f.category) ?? 'SEMANTIC_REVIEW';
      const message = recordString(f.message);
      if (
        !message ||
        !severity ||
        !['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(severity)
      ) {
        continue;
      }
      const file = recordString(f.file);
      const line = typeof f.line === 'number' && Number.isInteger(f.line) && f.line > 0 ? f.line : undefined;
      const fingerprint =
        recordString(f.fingerprint) ??
        createHash('sha256')
          .update(`${category}|${file ?? ''}|${message.slice(0, 120)}`)
          .digest('hex')
          .slice(0, 16);
      const explicitOrigin = recordString(f.origin);
      const disp = dispositions[fingerprint]?.status;
      const status: PriorFinding['status'] =
        disp ?? (explicitOrigin === 'pre_existing' ? 'pre_existing' : 'open');
      byFingerprint.set(fingerprint, {
        fingerprint,
        severity: severity as PriorFinding['severity'],
        category: category.slice(0, 64),
        ...(file ? { file: file.slice(0, 512) } : {}),
        ...(line !== undefined ? { line } : {}),
        message: message.slice(0, 512),
        status,
      });
    }
    for (const [fp, disp] of Object.entries(dispositions)) {
      const existing = byFingerprint.get(fp);
      if (existing) {
        existing.status = disp.status;
      }
    }
  }
  const priorFindings = [...byFingerprint.values()].slice(0, 50);
  return {
    reviewRound,
    ...(latestDifferent ? { previousReviewedHeadSha: latestDifferent.headSha } : {}),
    ...(priorFindings.length > 0 ? { priorFindings } : {}),
  };
}

export async function dispatchInvocation(
  mode: DispatchMode,
  job: Invocation,
  context: DispatchContext,
): Promise<DispatchAccepted> {
  const sessionId = context.eventId ? sessionIdFor(mode, job) : manualSessionId(mode, job);
  const queued = recordAgentCoreDispatchWithStatus({
    dedupeKey: context.dedupeKey,
    ...(context.eventId ? { eventId: context.eventId } : {}),
    workerMode: mode,
    sessionId,
    jobId: job.jobId,
    status: 'queued',
    payload: job,
    createdAt: new Date().toISOString(),
  });
  if (!queued.created) {
    return {
      accepted: true,
      duplicate: true,
      dispatchId: queued.record.id,
      sessionId: queued.record.sessionId,
      jobId: queued.record.jobId,
      workerMode: queued.record.workerMode,
    };
  }
  void (async () => {
    try {
      const result = await invokeLocal(job, sessionId);
      if (mode === 'pr-reviewer')
        recordPrReviewSummary(summaryFromResult(job as ReviewJob, result));
      updateAgentCoreDispatch(queued.record.id, {
        status: 'completed',
        completedAt: new Date().toISOString(),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      updateAgentCoreDispatch(queued.record.id, {
        status: 'failed',
        completedAt: new Date().toISOString(),
        error: message.slice(0, 4096),
      });
    }
  })();
  return {
    accepted: true,
    duplicate: false,
    dispatchId: queued.record.id,
    sessionId,
    jobId: job.jobId,
    workerMode: mode,
  };
}

function signatureMatches(rawBody: string, signature: string | undefined, secret: string): boolean {
  if (!signature?.startsWith('sha256=')) return false;
  const provided = signature.slice('sha256='.length);
  if (!/^[a-f0-9]{64}$/i.test(provided)) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
  return timingSafeEqual(Buffer.from(provided.toLowerCase(), 'hex'), Buffer.from(expected, 'hex'));
}

export async function parseAndDispatchWebhook(
  rawBody: string,
  headers: { event?: string; delivery?: string; signature?: string },
): Promise<DispatchAccepted | null> {
  const secret = process.env.GHE_WEBHOOK_SECRET?.trim();
  if (!secret) throw new Error('GHE_WEBHOOK_SECRET is required for webhook verification.');
  if (!signatureMatches(rawBody, headers.signature, secret))
    throw new Error('Invalid webhook signature.');
  const payload: unknown = JSON.parse(rawBody);
  if (!payload || typeof payload !== 'object')
    throw new Error('Webhook payload must be an object.');
  const event = headers.event?.trim().toLowerCase();
  const object = payload as Record<string, unknown>;
  const repository = (object.repository ?? {}) as Record<string, unknown>;
  const pullRequest = (object.pull_request ?? {}) as Record<string, unknown>;
  const sender = (object.sender ?? {}) as Record<string, unknown>;
  const appId = recordString(object.appId) ?? recordString(repository.name);
  const repo = recordString(repository.full_name) ?? normalizeRepo(repository);
  const initiatorUser =
    recordString(object.initiatorUser) ?? recordString(sender.login) ?? 'ghe-webhook';
  const senderType = recordString(sender.type)?.toLowerCase();
  const senderLogin = recordString(sender.login)?.toLowerCase() ?? '';
  if (senderType === 'bot' || senderLogin.endsWith('[bot]') || senderLogin.endsWith('-bot'))
    return null;
  const delivery = headers.delivery?.trim() || createHash('sha256').update(rawBody).digest('hex');
  if (!appId || !repo) throw new Error('Webhook payload is missing repository metadata.');
  let dispatch: { mode: DispatchMode; job: Invocation } | null = null;
  if (event === 'pull_request') {
    const action = recordString(object.action);
    const prNumber = typeof pullRequest.number === 'number' ? pullRequest.number : undefined;
    const base = (pullRequest.base ?? {}) as Record<string, unknown>;
    const head = (pullRequest.head ?? {}) as Record<string, unknown>;
    const baseSha = recordString(base.sha);
    const headSha = recordString(head.sha);
    if (pullRequest.draft === true) return null;
    const headUser = (head.user ?? {}) as Record<string, unknown>;
    const headLogin = recordString(headUser.login)?.toLowerCase() ?? '';
    if (headLogin.endsWith('[bot]') || headLogin.endsWith('-bot')) return null;
    if (
      action &&
      ['opened', 'synchronize', 'reopened', 'ready_for_review'].includes(action) &&
      prNumber &&
      baseSha &&
      headSha
    ) {
      const prTitle = recordString(pullRequest.title);
      const prBody =
        typeof pullRequest.body === 'string' && pullRequest.body.trim().length > 0
          ? pullRequest.body.slice(0, 4000)
          : undefined;
      const sourceTool = inferSourceTool(pullRequest);
      const convergence = collectConvergenceContext(appId, prNumber, headSha);
      dispatch = normalizeDispatch({
        workerMode: 'pr-reviewer',
        jobId: `rev_${appId}_${prNumber}_${headSha.slice(0, 12)}`,
        appId,
        repo,
        prNumber,
        baseSha,
        headSha,
        initiatorUser,
        ...(prTitle ? { prTitle } : {}),
        ...(prBody ? { prBody } : {}),
        ...(sourceTool ? { sourceTool } : {}),
        ...convergence,
      });
    } else if (action === 'closed' && pullRequest.merged === true && headSha) {
      const commitSha = recordString(pullRequest.merge_commit_sha) ?? headSha;
      dispatch = normalizeDispatch({
        workerMode: 'kb-builder',
        jobId: `kb_${appId}_${commitSha}`,
        appId,
        repo,
        commitSha,
        previousCommitSha: baseSha,
        initiatorUser,
        mode: 'incremental',
      });
    }
  } else if (event === 'push') {
    const ref = recordString(object.ref);
    const defaultBranch = recordString(repository.default_branch) ?? 'main';
    const commitSha = recordString(object.after);
    if (ref === `refs/heads/${defaultBranch}` && commitSha && commitSha !== '0'.repeat(40)) {
      dispatch = normalizeDispatch({
        workerMode: 'kb-builder',
        jobId: `kb_${appId}_${commitSha}`,
        appId,
        repo,
        commitSha,
        previousCommitSha: recordString(object.before),
        initiatorUser,
        mode: 'incremental',
      });
    }
  }
  if (!dispatch) return null;
  const targetKey =
    dispatch.mode === 'pr-reviewer'
      ? `pr:${appId}:${(dispatch.job as ReviewJob).prNumber}:${(dispatch.job as ReviewJob).headSha}`
      : `kb:${appId}:${(dispatch.job as KnowledgeJob).commitSha}`;
  return dispatchInvocation(dispatch.mode, dispatch.job, {
    dedupeKey: targetKey,
    eventId: delivery,
  });
}

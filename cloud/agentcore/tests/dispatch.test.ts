import { createHmac } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createFactoryServer } from '../../../packages/server/src/index.ts';
import { normalizeDispatch } from '../../../packages/server/src/agentcore.ts';

const previousFetch = globalThis.fetch;
const previousState = process.env.FACTORY_STATE_FILE;
const previousLegacy = process.env.FACTORY_LEGACY_STATE_FILE;
const previousSecret = process.env.GHE_WEBHOOK_SECRET;
const previousLocal = process.env.AGENTCORE_LOCAL_URL;
let stateDir: string;

const dispatchedJobs: Array<Record<string, unknown>> = [];

test.before(async () => {
  stateDir = await mkdtemp(join(tmpdir(), 'factory-agentcore-dispatch-'));
  process.env.FACTORY_STATE_FILE = join(stateDir, 'state.json');
  process.env.FACTORY_LEGACY_STATE_FILE = '';
  process.env.GHE_WEBHOOK_SECRET = 'test-secret';
  process.env.AGENTCORE_LOCAL_URL = 'http://agentcore.test';
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/invocations')) {
      const job = JSON.parse(String(init?.body)) as Record<string, unknown>;
      dispatchedJobs.push(job);
      return new Response(
        JSON.stringify({
          jobId: job.jobId,
          verdict: job.reviewRound === 2 ? 'APPROVED' : 'CHANGES_REQUESTED',
          reviewRound: typeof job.reviewRound === 'number' ? job.reviewRound : 1,
          riskTier: 'standard',
          stage2Semantic: {
            findings:
              job.reviewRound === 2
                ? []
                : [
                    {
                      fingerprint: 'fp_test_noise_01',
                      severity: 'HIGH',
                      category: 'MIGRATION_SEMANTICS',
                      origin: 'introduced',
                      file: 'src/app.ts',
                      line: 12,
                      message: 'Potential false positive finding',
                      evidence: ['src/app.ts:12'],
                    },
                  ],
          },
          summaryMarkdown: 'deterministic test summary',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    return previousFetch(input, init);
  }) as typeof fetch;
});

test.after(async () => {
  globalThis.fetch = previousFetch;
  if (previousState === undefined) delete process.env.FACTORY_STATE_FILE;
  else process.env.FACTORY_STATE_FILE = previousState;
  if (previousLegacy === undefined) delete process.env.FACTORY_LEGACY_STATE_FILE;
  else process.env.FACTORY_LEGACY_STATE_FILE = previousLegacy;
  if (previousSecret === undefined) delete process.env.GHE_WEBHOOK_SECRET;
  else process.env.GHE_WEBHOOK_SECRET = previousSecret;
  if (previousLocal === undefined) delete process.env.AGENTCORE_LOCAL_URL;
  else process.env.AGENTCORE_LOCAL_URL = previousLocal;
  await rm(stateDir, { recursive: true, force: true });
});

test('normalizes and validates worker-specific invocation fields', () => {
  const result = normalizeDispatch({
    workerMode: 'kb-builder',
    jobId: 'kb_test_1',
    appId: 'APP-012',
    repo: 'custody/app-012',
    commitSha: 'a'.repeat(40),
    initiatorUser: 'engineer@example.test',
    mode: 'full',
  });
  assert.equal(result.mode, 'kb-builder');
  assert.equal(result.job.workerMode, 'kb-builder');
  if (result.job.workerMode !== 'kb-builder') {
    throw new Error('Expected kb-builder job');
  }
  assert.equal(result.job.mode, 'full');
  assert.throws(() =>
    normalizeDispatch({
      workerMode: 'pr-reviewer',
      jobId: 'bad',
      appId: 'APP-012',
      repo: 'custody/app-012',
      prNumber: 1,
      baseSha: 'short',
      headSha: 'short',
      initiatorUser: 'engineer@example.test',
    }),
  );
});

test('verifies GHE signature, deduplicates target, and persists review summary', async () => {
  const app = createFactoryServer();
  const payload = {
    action: 'opened',
    repository: {
      name: 'APP-012',
      full_name: 'custody/app-012',
      default_branch: 'main',
    },
    pull_request: {
      number: 418,
      draft: false,
      base: { sha: 'b'.repeat(40) },
      head: { sha: 'c'.repeat(40), user: { login: 'engineer' } },
    },
    sender: { login: 'engineer', type: 'User' },
  };
  const body = JSON.stringify(payload);
  const signature = `sha256=${createHmac('sha256', 'test-secret').update(body).digest('hex')}`;
  const first = await app.fetch(
    new Request('http://localhost/webhooks/ghe', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'pull_request',
        'x-github-delivery': 'delivery-1',
        'x-hub-signature-256': signature,
      },
      body,
    }),
  );
  assert.equal(first.status, 202);
  const duplicate = await app.fetch(
    new Request('http://localhost/webhooks/ghe', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'pull_request',
        'x-github-delivery': 'delivery-2',
        'x-hub-signature-256': signature,
      },
      body,
    }),
  );
  assert.equal(duplicate.status, 202);
  assert.equal((await duplicate.json()).duplicate, true);
  await new Promise((resolve) => setTimeout(resolve, 25));
  const reviews = await app.fetch(new Request('http://localhost/api/agentcore/reviews'));
  assert.equal(reviews.status, 200);
  const firstReviewsBody = (await reviews.json()) as { reviews: Array<{ id: string }> };
  assert.equal(firstReviewsBody.reviews.length, 1);

  // Record a false-positive disposition on the Round 1 finding.
  const reviewId = firstReviewsBody.reviews[0]!.id;
  const dispRes = await app.fetch(
    new Request(
      `http://localhost/api/agentcore/reviews/${encodeURIComponent(reviewId)}/findings/fp_test_noise_01/disposition`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          status: 'dismissed_fp',
          reason: 'Verified safe in local fixture',
          updatedBy: 'engineer',
        }),
      },
    ),
  );
  assert.equal(dispRes.status, 200);

  // Round 2 synchronize webhook carries reviewRound=2, previousReviewedHeadSha, and dismissed_fp status.
  const round2Payload = {
    action: 'synchronize',
    repository: {
      name: 'APP-012',
      full_name: 'custody/app-012',
      default_branch: 'main',
    },
    pull_request: {
      number: 418,
      title: 'WP-01: migrate custody config',
      body: '## Rollback\ngit revert',
      draft: false,
      base: { sha: 'b'.repeat(40) },
      head: { sha: 'd'.repeat(40), ref: 'feat/copilot-wp01', user: { login: 'engineer' } },
    },
    sender: { login: 'engineer', type: 'User' },
  };
  const round2Body = JSON.stringify(round2Payload);
  const round2Sig = `sha256=${createHmac('sha256', 'test-secret').update(round2Body).digest('hex')}`;
  const round2Res = await app.fetch(
    new Request('http://localhost/webhooks/ghe', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'pull_request',
        'x-github-delivery': 'delivery-3',
        'x-hub-signature-256': round2Sig,
      },
      body: round2Body,
    }),
  );
  assert.equal(round2Res.status, 202);
  await new Promise((resolve) => setTimeout(resolve, 25));

  const round2Job = dispatchedJobs.find((j) => j.headSha === 'd'.repeat(40));
  assert.ok(round2Job);
  assert.equal(round2Job.reviewRound, 2);
  assert.equal(round2Job.previousReviewedHeadSha, 'c'.repeat(40));
  assert.equal(round2Job.prTitle, 'WP-01: migrate custody config');
  assert.equal(round2Job.sourceTool, 'copilot-squad');
  assert.ok(
    Array.isArray(round2Job.priorFindings) &&
      round2Job.priorFindings.some(
        (f: { fingerprint?: string; status?: string }) =>
          f.fingerprint === 'fp_test_noise_01' && f.status === 'dismissed_fp',
      ),
  );

  const metricsRes = await app.fetch(
    new Request('http://localhost/api/agentcore/reviews/metrics?appId=APP-012'),
  );
  assert.equal(metricsRes.status, 200);
  const metrics = (await metricsRes.json()) as {
    totalReviews: number;
    uniquePrs: number;
    averageRoundsPerPr: number;
    findingDispositions: { dismissed_fp: number };
    falsePositiveRate: number;
  };
  assert.equal(metrics.totalReviews, 2);
  assert.equal(metrics.uniquePrs, 1);
  assert.equal(metrics.averageRoundsPerPr, 2);
  assert.equal(metrics.findingDispositions.dismissed_fp, 1);
  assert.equal(metrics.falsePositiveRate, 1);
});

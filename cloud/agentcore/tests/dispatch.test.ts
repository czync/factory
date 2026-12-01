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

test.before(async () => {
  stateDir = await mkdtemp(join(tmpdir(), 'factory-agentcore-dispatch-'));
  process.env.FACTORY_STATE_FILE = join(stateDir, 'state.json');
  process.env.FACTORY_LEGACY_STATE_FILE = '';
  process.env.GHE_WEBHOOK_SECRET = 'test-secret';
  process.env.AGENTCORE_LOCAL_URL = 'http://agentcore.test';
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/invocations')) {
      const job = JSON.parse(String(init?.body)) as { jobId: string };
      return new Response(
        JSON.stringify({
          jobId: job.jobId,
          verdict: 'PASS',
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
  assert.equal((await reviews.json()).reviews.length, 1);
});

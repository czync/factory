import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  verifyGoldenMasterEvidenceContent,
  verifyWp00BaselineContent,
} from '../../agent-kit/engine/deterministicCheck.ts';
import { runBatchPrCommand } from '../src/commands/batchPr.ts';
import { runVerifyCommand } from '../src/commands/verify.ts';
import { deriveAppParams } from '../src/lib/derive.ts';
import { StateConflictError, recordBatchPrRunWithStatus } from '../../server/src/state.ts';

const DIGEST_A = 'a'.repeat(64);
const DIGEST_B = 'b'.repeat(64);
const SHA_BASE = '1'.repeat(40);
const SHA_HEAD = '2'.repeat(40);

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'factory-verify-batch-'));
  try {
    await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function setExitCodeForTest(): { restore: () => void } {
  const previous = process.exitCode;
  process.exitCode = undefined;
  return { restore: () => (process.exitCode = previous) };
}

test('Golden Master comparator provenance is shared with the CLI baseline verifier', () => {
  const withoutComparator = {
    wp: 'WP-00',
    appId: 'APP-012',
    baselineSha256: DIGEST_A,
    files: { 'src/main.txt': DIGEST_A },
    verificationLevel: 'golden_master_verified',
    goldenMaster: {
      buildFingerprintSha256: DIGEST_A,
      sampleDatasetSha256: DIGEST_A,
      legacyOutputSha256: DIGEST_A,
      targetOutputSha256: DIGEST_B,
      parityPassed: true,
      verifiedAt: new Date().toISOString(),
    },
  };
  const rejected = verifyWp00BaselineContent(JSON.stringify(withoutComparator), {
    expectedAppId: 'APP-012',
    requireGoldenMaster: true,
  });
  assert.equal(rejected.ok, false);
  assert.match(rejected.reason, /comparatorVersion/);

  const accepted = verifyGoldenMasterEvidenceContent({
    ...withoutComparator.goldenMaster,
    comparatorVersion: '1.0.0',
  });
  assert.equal(accepted.ok, true);
});

test('init-baseline applies the shared comparator rule before writing a golden baseline', async () => {
  await withTempDir(async (dir) => {
    await writeFile(join(dir, 'source.txt'), 'legacy source\n');
    const reportPath = join(dir, 'golden-master.json');
    const report = {
      buildFingerprintSha256: DIGEST_A,
      sampleDatasetSha256: DIGEST_A,
      legacyOutputSha256: DIGEST_A,
      targetOutputSha256: DIGEST_B,
      parityPassed: true,
      verifiedAt: new Date().toISOString(),
    };
    await writeFile(reportPath, JSON.stringify(report));
    await assert.rejects(
      runVerifyCommand(dir, {
        app: 'APP-012',
        initBaseline: true,
        goldenMasterReport: reportPath,
      }),
      /comparatorVersion/,
    );
    await assert.rejects(readFile(join(dir, '.factory', 'wp00-baseline.json')));

    await writeFile(reportPath, JSON.stringify({ ...report, comparatorVersion: '1.0.0' }));
    const exit = setExitCodeForTest();
    try {
      const result = await runVerifyCommand(dir, {
        app: 'APP-012',
        initBaseline: true,
        goldenMasterReport: reportPath,
      });
      assert.equal(result.errors, 0);
      const baseline = JSON.parse(
        await readFile(join(dir, '.factory', 'wp00-baseline.json'), 'utf8'),
      ) as { goldenMaster?: { comparatorVersion?: string } };
      assert.equal(baseline.goldenMaster?.comparatorVersion, '1.0.0');
    } finally {
      exit.restore();
    }
  });
});

test('verify rejects init-baseline plus write-evidence before writing either artifact', async () => {
  await withTempDir(async (dir) => {
    await writeFile(join(dir, 'source.txt'), 'legacy source\n');
    const exit = setExitCodeForTest();
    try {
      const result = await runVerifyCommand(dir, {
        app: 'APP-012',
        initBaseline: true,
        writeEvidence: true,
      });
      assert.equal(result.errors, 1);
      await assert.rejects(readFile(join(dir, '.factory', 'wp00-baseline.json')));
      await assert.rejects(readFile(join(dir, '.factory', 'evidence-manifest.json')));
      assert.equal(process.exitCode, 1);
    } finally {
      exit.restore();
    }
  });
});

test('verify records Git guardrail failures in exit status and evidence', async () => {
  await withTempDir(async (dir) => {
    await writeFile(join(dir, 'source.txt'), 'safe source\n');
    const exit = setExitCodeForTest();
    try {
      const result = await runVerifyCommand(dir, { wp: 'WP-01', writeEvidence: true });
      assert.ok(result.errors > 0);
      assert.equal(process.exitCode, 1);
      assert.ok(result.evidencePath);
      const evidence = JSON.parse(await readFile(result.evidencePath!, 'utf8')) as {
        status: string;
        summary: { errors: number };
      };
      assert.equal(evidence.status, 'failed');
      assert.ok(evidence.summary.errors > 0);
    } finally {
      exit.restore();
    }
  });
});

test('batch-pr local apply is strictly offline even when GHE credentials exist', async () => {
  await withTempDir(async (dir) => {
    await mkdir(join(dir, deriveAppParams('APP-012').appSlug), { recursive: true });
    const originalFetch = globalThis.fetch;
    const originalBaseUrl = process.env.GHE_BASE_URL;
    const originalToken = process.env.GHE_TOKEN;
    let fetchCalls = 0;
    globalThis.fetch = async () => {
      fetchCalls++;
      throw new Error('local apply must not call fetch');
    };
    process.env.GHE_BASE_URL = 'https://ghe.example.test';
    process.env.GHE_TOKEN = 'test-token';
    const exit = setExitCodeForTest();
    try {
      await runBatchPrCommand({
        recipe: 'standard-ecs-dockerfile',
        repos: 'APP-012',
        apply: true,
        localDir: dir,
        server: 'http://127.0.0.1:4310',
      });
      assert.equal(fetchCalls, 0);
      assert.equal(process.exitCode, undefined);
      assert.ok(await readFile(join(dir, deriveAppParams('APP-012').appSlug, 'Dockerfile')));
    } finally {
      exit.restore();
      globalThis.fetch = originalFetch;
      if (originalBaseUrl === undefined) delete process.env.GHE_BASE_URL;
      else process.env.GHE_BASE_URL = originalBaseUrl;
      if (originalToken === undefined) delete process.env.GHE_TOKEN;
      else process.env.GHE_TOKEN = originalToken;
    }
  });
});

test('batch-pr rejects retry payloads whose recipe or repos do not match CLI arguments', async (t) => {
  const diagnostic = t.mock.method(console, 'error', () => {});
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = async () => {
    fetchCalls++;
    throw new Error('invalid retry must not call fetch');
  };
  const cases = [
    {
      recipe: 'standard-ecs-dockerfile',
      repos: 'APP-012',
      payload: { recipeId: 'legacy-path-rewrite', repos: ['APP-012'] },
    },
    {
      recipe: 'standard-ecs-dockerfile',
      repos: 'APP-012',
      payload: { recipeId: 'standard-ecs-dockerfile', repos: ['APP-014'] },
    },
  ];
  try {
    for (const item of cases) {
      const exit = setExitCodeForTest();
      try {
        await runBatchPrCommand({
          recipe: item.recipe,
          repos: item.repos,
          apply: false,
          server: 'http://127.0.0.1:4310',
          retrySyncJson: JSON.stringify(item.payload),
        });
        assert.equal(process.exitCode, 1);
      } finally {
        exit.restore();
      }
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(fetchCalls, 0);
  assert.equal(diagnostic.mock.calls.length, 2);
});

test('batch-pr rejects local apply plus retry before any network request', async (t) => {
  const diagnostic = t.mock.method(console, 'error', () => {});
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = async () => {
    fetchCalls++;
    throw new Error('conflicting local retry must not call fetch');
  };
  const exit = setExitCodeForTest();
  try {
    await runBatchPrCommand({
      recipe: 'standard-ecs-dockerfile',
      repos: 'APP-012',
      apply: true,
      localDir: '/tmp/factory-test-local-apply',
      server: 'http://127.0.0.1:4310',
      retrySyncJson: JSON.stringify({ recipeId: 'standard-ecs-dockerfile', repos: ['APP-012'] }),
    });
    assert.equal(process.exitCode, 1);
  } finally {
    exit.restore();
    globalThis.fetch = originalFetch;
  }
  assert.equal(fetchCalls, 0);
  assert.equal(diagnostic.mock.calls.length, 1);
});

async function runRemoteBatchWithPullResponse(
  pullStatus: number,
  pullData: unknown,
): Promise<{ calls: string[]; exitCode: typeof process.exitCode }> {
  const originalFetch = globalThis.fetch;
  const originalBaseUrl = process.env.GHE_BASE_URL;
  const originalToken = process.env.GHE_TOKEN;
  const calls: string[] = [];
  let branchReadCount = 0;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push(`${method} ${url}`);
    if (url.endsWith('/api/v3/repos/custody/nav-valuation-batch')) {
      return jsonResponse({ default_branch: 'main' });
    }
    if (url.endsWith('/git/ref/heads/main')) {
      return jsonResponse({ object: { sha: SHA_BASE } });
    }
    if (url.endsWith('/git/ref/heads/factory/standard-ecs-dockerfile')) {
      branchReadCount++;
      return branchReadCount === 1
        ? jsonResponse(null, 404)
        : jsonResponse({ object: { sha: SHA_HEAD } });
    }
    if (url.endsWith('/git/refs/heads/factory/standard-ecs-dockerfile')) {
      return jsonResponse(null, 404);
    }
    if (url.endsWith('/git/refs')) {
      return jsonResponse({ object: { sha: SHA_BASE } }, 201);
    }
    if (url.includes('/contents/Dockerfile?ref=')) {
      return jsonResponse(null, 404);
    }
    if (url.endsWith('/contents/Dockerfile')) {
      return jsonResponse({ commit: { sha: SHA_HEAD } });
    }
    if (url.includes('/pulls?state=open&')) {
      return jsonResponse(pullData);
    }
    if (url.endsWith('/pulls')) {
      return jsonResponse(pullData, pullStatus);
    }
    throw new Error(`unexpected request ${method} ${url}`);
  };
  process.env.GHE_BASE_URL = 'https://ghe.example.test';
  process.env.GHE_TOKEN = 'test-token';
  const exit = setExitCodeForTest();
  try {
    await runBatchPrCommand({
      recipe: 'standard-ecs-dockerfile',
      repos: 'APP-012',
      apply: true,
      server: 'http://127.0.0.1:4310',
    });
    return { calls, exitCode: process.exitCode };
  } finally {
    exit.restore();
    globalThis.fetch = originalFetch;
    if (originalBaseUrl === undefined) delete process.env.GHE_BASE_URL;
    else process.env.GHE_BASE_URL = originalBaseUrl;
    if (originalToken === undefined) delete process.env.GHE_TOKEN;
    else process.env.GHE_TOKEN = originalToken;
  }
}

test('batch-pr requires a real head.sha on a newly created PR', async () => {
  const result = await runRemoteBatchWithPullResponse(201, {
    html_url: 'https://ghe.example.test/custody/nav-valuation-batch/pulls/1',
    number: 1,
  });
  assert.equal(result.exitCode, 1);
  assert.ok(
    result.calls.some((call) =>
      call.endsWith('POST https://ghe.example.test/api/v3/repos/custody/nav-valuation-batch/pulls'),
    ),
  );
  assert.equal(
    result.calls.some((call) => call.includes('/api/batch-prs/runs')),
    false,
  );
});

test('batch-pr requires a real head.sha when reusing a 422 existing PR', async () => {
  const result = await runRemoteBatchWithPullResponse(422, [
    {
      html_url: 'https://ghe.example.test/custody/nav-valuation-batch/pulls/1',
      number: 1,
      head: {},
    },
  ]);
  assert.equal(result.exitCode, 1);
  assert.equal(
    result.calls.some((call) => call.includes('/api/batch-prs/runs')),
    false,
  );
});

test('batch-pr run idempotency treats commitShas as part of the payload', async () => {
  const originalStateFile = process.env.FACTORY_STATE_FILE;
  const stateFile = join(tmpdir(), `factory-state-${Date.now()}-${Math.random()}.json`);
  process.env.FACTORY_STATE_FILE = stateFile;
  const base = {
    recipeId: 'standard-ecs-dockerfile',
    repos: ['APP-012'],
    mode: 'live' as const,
    prUrls: ['https://ghe.example.test/pulls/1'],
    commitShas: { 'APP-012': SHA_HEAD },
    clientOperationId: 'op_commit-sha-test',
  };
  try {
    const first = recordBatchPrRunWithStatus(base);
    const replay = recordBatchPrRunWithStatus(base);
    assert.equal(first.created, true);
    assert.equal(replay.created, false);
    assert.throws(
      () =>
        recordBatchPrRunWithStatus({
          ...base,
          commitShas: { 'APP-012': SHA_BASE },
        }),
      (error: unknown) => error instanceof StateConflictError,
    );
  } finally {
    if (originalStateFile === undefined) delete process.env.FACTORY_STATE_FILE;
    else process.env.FACTORY_STATE_FILE = originalStateFile;
    await rm(stateFile, { force: true });
  }
});

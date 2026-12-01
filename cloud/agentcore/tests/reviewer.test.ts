import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { ReviewJob } from '../src/contract.ts';
import { reviewPr } from '../src/workers/prReviewer.ts';
import {
  isReadOnlyTool,
  READ_ONLY_MCP_TOOLS,
  type ReadOnlyMcpClient,
} from '../src/shared/mcpClient.ts';

const roots: string[] = [];

after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function git(root: string, args: string[]): string {
  return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
}

function fixture(prefix: string): { root: string; baseSha: string; headSha: string } {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  git(root, ['init', '-q']);
  git(root, ['config', 'user.email', 'factory-test@example.invalid']);
  git(root, ['config', 'user.name', 'Factory Test']);
  writeFileSync(join(root, 'README.md'), 'baseline\n');
  git(root, ['add', '.']);
  git(root, ['commit', '-qm', 'baseline\n\nMigration-App: APP-TEST\nAgent-Kit-Version: 3.0.0']);
  const baseSha = git(root, ['rev-parse', 'HEAD']);
  return { root, baseSha, headSha: baseSha };
}

function job(base: string, head: string): ReviewJob {
  return {
    workerMode: 'pr-reviewer',
    jobId: 'rev_test_1',
    appId: 'APP-TEST',
    repo: 'custody/app-test',
    prNumber: 7,
    baseSha: base,
    headSha: head,
    initiatorUser: 'tester@example.invalid',
  };
}

function completeFixture(prefix: string): { root: string; job: ReviewJob } {
  const fixtureData = fixture(prefix);
  const hashA = 'a'.repeat(64);
  mkdirSync(join(fixtureData.root, '.factory'), { recursive: true });
  mkdirSync(join(fixtureData.root, '.harness'), { recursive: true });
  writeFileSync(
    join(fixtureData.root, '.factory', 'wp00-baseline.json'),
    JSON.stringify(
      {
        wp: 'WP-00',
        appId: 'APP-TEST',
        appSlug: 'app-test',
        verificationLevel: 'golden_master_verified',
        generatedBy: '@factory/cli',
        agentKitVersion: '3.0.0',
        fileCount: 1,
        baselineSha256: hashA,
        files: { 'README.md': hashA },
        goldenMaster: {
          buildFingerprintSha256: hashA,
          sampleDatasetSha256: hashA,
          legacyOutputSha256: hashA,
          targetOutputSha256: hashA,
          parityPassed: true,
          verifiedAt: '2026-11-30T00:00:00Z',
        },
        createdAt: '2026-11-30T00:00:00Z',
      },
      null,
      2,
    ),
  );
  writeFileSync(
    join(fixtureData.root, '.factory', 'wp04-db-alignment.json'),
    JSON.stringify(
      {
        wp: 'WP-04',
        appId: 'APP-TEST',
        aligned: true,
        sharedTables: [],
        mdaAuditChecked: true,
        mdaObservationWindow: '2026-11-01..2026-11-30',
      },
      null,
      2,
    ),
  );
  writeFileSync(
    join(fixtureData.root, '.harness', 'pipeline.yaml'),
    'pipeline:\n  identifier: APP-TEST\n  template:\n    templateRef: org.factory_ecs_asis_v2\n    vaultMount: secret/custody/app-test\n',
  );
  writeFileSync(
    join(fixtureData.root, 'Dockerfile'),
    'FROM cgr.dev/chainguard/jre:latest\nUSER 65532:65532\nHEALTHCHECK CMD wget -qO- http://127.0.0.1:8080/health || exit 1\n',
  );
  git(fixtureData.root, ['add', '.']);
  git(fixtureData.root, ['commit', '-qm', 'prepare baseline']);
  const baseSha = git(fixtureData.root, ['rev-parse', 'HEAD']);
  writeFileSync(join(fixtureData.root, 'changed.txt'), 'business change\n');
  git(fixtureData.root, ['add', 'changed.txt']);
  git(fixtureData.root, [
    'commit',
    '-qm',
    'change\n\nMigration-App: APP-TEST\nMigration-WP: WP-01\nAI-Tool: copilot-squad\nAgent-Kit-Version: 3.0.0',
  ]);
  const headSha = git(fixtureData.root, ['rev-parse', 'HEAD']);
  return { root: fixtureData.root, job: job(baseSha, headSha) };
}

test('Stage 1 blockers short-circuit the model and semantic MCP calls', async () => {
  const data = fixture('factory-reviewer-blocker-');
  let modelCalls = 0;
  const result = await reviewPr(job(data.baseSha, data.headSha), data.root, {
    modelClient: {
      async converse() {
        modelCalls++;
        return '{"verdict":"APPROVED","findings":[]}';
      },
    },
  });

  assert.equal(result.verdict, 'CHANGES_REQUESTED');
  assert.equal(result.stage2Semantic, undefined);
  assert.equal(modelCalls, 0);
  assert.ok(result.stage1Deterministic.checks.some((check) => check.status === 'BLOCKER'));
});

test('passing Stage 1 loads every read-only context tool before semantic review', async () => {
  const data = completeFixture('factory-reviewer-semantic-');
  const calls: string[] = [];
  const mcpClient: ReadOnlyMcpClient = {
    async listTools() {
      return [...READ_ONLY_MCP_TOOLS];
    },
    async callTool(name) {
      calls.push(name);
      return { content: [{ type: 'text', text: JSON.stringify({ tool: name, readOnly: true }) }] };
    },
    async close() {
      return undefined;
    },
  };
  let prompt = '';
  const result = await reviewPr(data.job, data.root, {
    mcpClient,
    modelClient: {
      async converse(value) {
        prompt = value;
        return '{"verdict":"APPROVED","findings":[],"summaryMarkdown":"approved"}';
      },
    },
  });

  assert.equal(result.verdict, 'APPROVED');
  assert.equal(result.stage1Deterministic.passed, true);
  assert.deepEqual(calls, [
    'knowledge_graph_impact',
    'factory_db_dependencies',
    'agentkit_rules',
    'pr_evidence_context',
    'knowledge_index_read',
  ]);
  assert.match(prompt, /APP-TEST/);
  assert.deepEqual(result.stage2Semantic?.mcpToolsCalled, calls);
});

test('deterministic HIGH finding or failed runtime-verify overrides model APPROVED', async () => {
  const data = completeFixture('factory-reviewer-override-');
  writeFileSync(
    join(data.root, '.factory', 'runtime-verify.json'),
    JSON.stringify({
      appId: 'APP-TEST',
      gitCommit: data.job.headSha,
      status: 'FAIL',
      mode: 'dual_run_parity',
      comparatorVersion: '1.0.0',
      fixtureDatasetSha256: 'b'.repeat(64),
      diffClusters: 2,
      unexplainedDiffClusters: 2,
      verifiedAt: '2026-11-30T00:00:00Z',
    }),
  );

  const result = await reviewPr(data.job, data.root, {
    modelClient: {
      async converse() {
        return '{"verdict":"APPROVED","findings":[],"summaryMarkdown":"looks good"}';
      },
    },
  });

  assert.equal(result.stage1Deterministic.passed, true);
  assert.equal(result.runtimeVerify?.status, 'FAIL');
  assert.equal(result.verdict, 'CHANGES_REQUESTED');
});

test('MCP tool allowlist rejects a mutating tool name', () => {
  assert.equal(isReadOnlyTool('knowledge_index_read'), true);
  assert.equal(isReadOnlyTool('publish_facts'), false);
  assert.equal(isReadOnlyTool('post_pr_comment'), false);
});

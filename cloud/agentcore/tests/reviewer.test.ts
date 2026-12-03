import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { ReviewJob } from '../src/contract.ts';
import {
  buildPrioritizedDiff,
  classifyRiskTier,
  findingFingerprint,
  MAX_AUTO_REVIEW_ROUNDS,
  reviewPr,
} from '../src/workers/prReviewer.ts';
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

test('passing Stage 1 loads every read-only context tool (including playbook and all rules) and repo REVIEW.md', async () => {
  const data = completeFixture('factory-reviewer-semantic-');
  writeFileSync(
    join(data.root, '.factory', 'REVIEW.md'),
    '# App Review Guide\n- Do not file formatting nitpicks.\n- Verify Vault mount names.\n',
  );
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const mcpClient: ReadOnlyMcpClient = {
    async listTools() {
      return [...READ_ONLY_MCP_TOOLS];
    },
    async callTool(name, args) {
      calls.push({ name, args });
      return { content: [{ type: 'text', text: JSON.stringify({ tool: name, readOnly: true }) }] };
    },
    async close() {
      return undefined;
    },
  };
  let prompt = '';
  const result = await reviewPr(
    {
      ...data.job,
      prTitle: 'WP-01: update changed.txt configuration',
      prBody: '## Testing\nRan factory verify.\n## Rollback\ngit revert.',
    },
    data.root,
    {
      mcpClient,
      modelClient: {
        async converse(value) {
          prompt = value;
          return JSON.stringify({
            verdict: 'APPROVED',
            explainer: ['Updates changed.txt config; revert via git revert.'],
            findings: [],
          });
        },
      },
    },
  );

  assert.equal(result.verdict, 'APPROVED');
  assert.equal(result.stage1Deterministic.passed, true);
  assert.deepEqual(
    calls.map((c) => c.name),
    [
      'knowledge_graph_impact',
      'factory_db_dependencies',
      'agentkit_rules',
      'agentkit_playbook',
      'pr_evidence_context',
      'knowledge_index_read',
    ],
  );
  assert.deepEqual(calls.find((c) => c.name === 'agentkit_rules')?.args, {});
  assert.deepEqual(calls.find((c) => c.name === 'agentkit_playbook')?.args, {
    id: 'pr-auto-review',
  });
  assert.match(prompt, /APP-TEST/);
  assert.match(prompt, /WP-01: update changed\.txt configuration/);
  assert.match(prompt, /Verify Vault mount names/);
  assert.equal(result.stage2Semantic?.repoGuideLoaded, '.factory/REVIEW.md');
  assert.deepEqual(result.stage2Semantic?.explainer, [
    'Updates changed.txt config; revert via git revert.',
  ]);
  assert.match(result.summaryMarkdown, /30-Second Change Explainer/);
  assert.deepEqual(
    result.stage2Semantic?.mcpToolsCalled,
    calls.map((c) => c.name),
  );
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
  assert.equal(isReadOnlyTool('agentkit_playbook'), true);
  assert.equal(isReadOnlyTool('publish_facts'), false);
  assert.equal(isReadOnlyTool('post_pr_comment'), false);
});

test('pre-existing legacy endpoint on untouched lines is non-blocking while newly added lines block', async () => {
  const data = completeFixture('factory-reviewer-preexisting-');
  // Commit a legacy file BEFORE the PR base containing a legacy endpoint on line 1.
  writeFileSync(
    join(data.root, 'legacy.cfg'),
    'endpoint = sybase://legacy-cluster/custody\nmode = batch\n',
  );
  git(data.root, ['add', 'legacy.cfg']);
  git(data.root, ['commit', '-qm', 'legacy baseline']);
  const baseSha = git(data.root, ['rev-parse', 'HEAD']);

  // Touch only line 2 (unrelated As-Is edit); line 1 is untouched pre-existing legacy code.
  writeFileSync(
    join(data.root, 'legacy.cfg'),
    'endpoint = sybase://legacy-cluster/custody\nmode = ecs-batch\n',
  );
  git(data.root, ['add', 'legacy.cfg']);
  git(data.root, [
    'commit',
    '-qm',
    'update mode\n\nMigration-App: APP-TEST\nMigration-WP: WP-01\nAI-Tool: copilot-squad\nAgent-Kit-Version: 3.0.0',
  ]);
  const headSha = git(data.root, ['rev-parse', 'HEAD']);

  const preExistingResult = await reviewPr(
    { ...data.job, baseSha, headSha },
    data.root,
    {
      modelClient: {
        async converse() {
          return '{"verdict":"APPROVED","findings":[]}';
        },
      },
    },
  );
  assert.equal(preExistingResult.verdict, 'APPROVED');
  assert.ok(
    preExistingResult.stage2Semantic?.findings.some(
      (f) => f.origin === 'pre_existing' && f.actionability === 'info',
    ),
  );

  // Now introduce a brand new legacy endpoint line in the diff -> must block.
  writeFileSync(
    join(data.root, 'legacy.cfg'),
    'endpoint = sybase://legacy-cluster/custody\nmode = ecs-batch\nbackup = sybase://backup-cluster/custody\n',
  );
  git(data.root, ['add', 'legacy.cfg']);
  git(data.root, [
    'commit',
    '-qm',
    'add sybase\n\nMigration-App: APP-TEST\nMigration-WP: WP-01\nAI-Tool: copilot-squad\nAgent-Kit-Version: 3.0.0',
  ]);
  const introducedHeadSha = git(data.root, ['rev-parse', 'HEAD']);
  const introducedResult = await reviewPr(
    { ...data.job, baseSha, headSha: introducedHeadSha },
    data.root,
    {
      modelClient: {
        async converse() {
          return '{"verdict":"APPROVED","findings":[]}';
        },
      },
    },
  );
  assert.equal(introducedResult.verdict, 'CHANGES_REQUESTED');
  assert.ok(
    introducedResult.stage2Semantic?.findings.some(
      (f) => f.origin === 'introduced' && f.severity === 'HIGH',
    ),
  );
});

test('convergence guardrail escalates to human after MAX_AUTO_REVIEW_ROUNDS without invoking LLM', async () => {
  const data = completeFixture('factory-reviewer-convergence-');
  let modelCalls = 0;
  const result = await reviewPr(
    { ...data.job, reviewRound: MAX_AUTO_REVIEW_ROUNDS + 1 },
    data.root,
    {
      modelClient: {
        async converse() {
          modelCalls++;
          return '{"verdict":"APPROVED","findings":[]}';
        },
      },
    },
  );

  assert.equal(modelCalls, 0);
  assert.equal(result.verdict, 'CHANGES_REQUESTED');
  assert.equal(result.escalatedToHuman, true);
  assert.equal(result.stage2Semantic?.diffScope, 'escalated');
  assert.ok(
    result.stage2Semantic?.findings.some((f) => f.category === 'CONVERGENCE_LIMIT_REACHED'),
  );
});

test('round 2 switches to incremental diff and suppresses previously dismissed_fp findings', async () => {
  const data = completeFixture('factory-reviewer-incremental-');
  const prevHeadSha = data.job.headSha;
  writeFileSync(join(data.root, 'followup.txt'), 'round two fix\n');
  git(data.root, ['add', 'followup.txt']);
  git(data.root, [
    'commit',
    '-qm',
    'round 2\n\nMigration-App: APP-TEST\nMigration-WP: WP-01\nAI-Tool: copilot-squad\nAgent-Kit-Version: 3.0.0',
  ]);
  const newHeadSha = git(data.root, ['rev-parse', 'HEAD']);

  const fp = findingFingerprint({
    category: 'MIGRATION_SEMANTICS',
    file: 'changed.txt',
    message: 'False positive warning on changed.txt',
  });
  let receivedPrompt = '';
  const result = await reviewPr(
    {
      ...data.job,
      headSha: newHeadSha,
      reviewRound: 2,
      previousReviewedHeadSha: prevHeadSha,
      priorFindings: [
        {
          fingerprint: fp,
          severity: 'HIGH',
          category: 'MIGRATION_SEMANTICS',
          file: 'changed.txt',
          line: 1,
          message: 'False positive warning on changed.txt',
          status: 'dismissed_fp',
        },
      ],
    },
    data.root,
    {
      modelClient: {
        async converse(prompt) {
          receivedPrompt = prompt;
          return JSON.stringify({
            verdict: 'APPROVED',
            findings: [
              {
                severity: 'HIGH',
                category: 'MIGRATION_SEMANTICS',
                origin: 'introduced',
                actionability: 'blocking',
                file: 'changed.txt',
                line: 1,
                message: 'False positive warning on changed.txt',
                evidence: ['changed.txt:1'],
              },
            ],
          });
        },
      },
    },
  );

  assert.equal(result.stage2Semantic?.diffScope, 'incremental');
  assert.match(receivedPrompt, /followup\.txt/);
  assert.match(receivedPrompt, /Excluded prior findings/);
  assert.equal(result.stage2Semantic?.findings.length, 0);
  assert.equal(result.verdict, 'APPROVED');
});

test('deep risk tier runs independent false-positive verifier and drops rejected findings', async () => {
  const data = completeFixture('factory-reviewer-deep-');
  mkdirSync(join(data.root, 'sql'), { recursive: true });
  writeFileSync(join(data.root, 'sql', 'nav.sql'), 'SELECT account_id FROM dbo.NAV_VALUATION;\n');
  git(data.root, ['add', 'sql/nav.sql']);
  git(data.root, [
    'commit',
    '-qm',
    'add sql\n\nMigration-App: APP-TEST\nMigration-WP: WP-04\nAI-Tool: blitzy\nAgent-Kit-Version: 3.0.0',
  ]);
  const headSha = git(data.root, ['rev-parse', 'HEAD']);

  const candidateFp = findingFingerprint({
    category: 'MIGRATION_SEMANTICS',
    file: 'sql/nav.sql',
    message: 'Suspected implicit conversion in SQL query',
  });
  let calls = 0;
  const result = await reviewPr(
    { ...data.job, headSha, sourceTool: 'blitzy' },
    data.root,
    {
      modelClient: {
        async converse() {
          calls++;
          if (calls === 1) {
            return JSON.stringify({
              verdict: 'APPROVED',
              findings: [
                {
                  severity: 'HIGH',
                  category: 'MIGRATION_SEMANTICS',
                  origin: 'introduced',
                  actionability: 'blocking',
                  file: 'sql/nav.sql',
                  line: 1,
                  message: 'Suspected implicit conversion in SQL query',
                  evidence: ['sql/nav.sql:1'],
                },
              ],
            });
          }
          return JSON.stringify({
            decisions: [
              {
                fingerprint: candidateFp,
                verdict: 'reject_fp',
                reason: 'No type coercion present on SELECT account_id.',
              },
            ],
          });
        },
      },
    },
  );

  assert.equal(calls, 2);
  assert.equal(result.riskTier, 'deep');
  assert.equal(result.stage2Semantic?.verifierInvoked, true);
  assert.equal(result.stage2Semantic?.verifierRejectedCount, 1);
  assert.equal(result.stage2Semantic?.findings.length, 0);
  assert.equal(result.verdict, 'APPROVED');
});

test('risk classifier and prioritized diff prioritize high-risk files and skip lockfiles', () => {
  const sampleJob = job('a'.repeat(40), 'b'.repeat(40));
  assert.equal(classifyRiskTier(sampleJob, ['docs/readme.md'], 10, {}), 'quick');
  assert.equal(classifyRiskTier(sampleJob, ['src/service.ts'], 40, {}), 'standard');
  assert.equal(classifyRiskTier(sampleJob, ['.github/workflows/ci.yml'], 5, {}), 'deep');
  assert.equal(classifyRiskTier({ ...sampleJob, sourceTool: 'blitzy' }, ['README.md'], 2, {}), 'deep');

  const syntheticDiff = [
    'diff --git a/pnpm-lock.yaml b/pnpm-lock.yaml\n+lockfile noise\n',
    `diff --git a/docs/guide.md b/docs/guide.md\n+${'d'.repeat(1200)}\n`,
    'diff --git a/sql/sp_post.sql b/sql/sp_post.sql\n+SELECT 1;\n',
    'diff --git a/.harness/pipeline.yaml b/.harness/pipeline.yaml\n+templateRef: org.factory_ecs_asis_v2\n',
  ].join('');
  const prioritized = buildPrioritizedDiff(syntheticDiff, 1700);
  assert.deepEqual(prioritized.ignoredFiles, ['pnpm-lock.yaml']);
  assert.ok(prioritized.text.indexOf('.harness/pipeline.yaml') < prioritized.text.indexOf('sql/sp_post.sql'));
  assert.ok(prioritized.omittedFiles.includes('docs/guide.md'));
});

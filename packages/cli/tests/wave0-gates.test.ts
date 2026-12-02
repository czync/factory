import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import {
  scanDiffForSilentKillers,
  verifyRuntimeEvidenceContent,
  verifyWaveGateContent,
} from '../../agent-kit/engine/deterministicCheck.ts';
import type { SilentKillerRule } from '../../agent-kit/engine/deterministicCheck.ts';
import { checkUnregisteredSharedTableWrites } from '../../scanner/gate.ts';

const GUARDRAILS_PATH = resolve(import.meta.dirname, '../../agent-kit/rules/guardrails.json');
const SILENT_KILLER_RULES = (
  JSON.parse(readFileSync(GUARDRAILS_PATH, 'utf8')) as { silentKillerRules: SilentKillerRule[] }
).silentKillerRules;

test('Stage 1 shared-table write gate blocks unregistered direct and trigger-induced writes and flags dynamic SQL for REVIEW', () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-wp04-gate-'));
  try {
    mkdirSync(join(dir, '.factory'), { recursive: true });
    writeFileSync(
      join(dir, '.factory', 'wp04-db-alignment.json'),
      JSON.stringify({
        appId: 'APP-012',
        aligned: true,
        sharedTables: ['DBO.EVENTS'],
      }),
    );

    // Trigger-induced WRITE to DBO.UNREGISTERED_AUDIT when COBOL inserts into DBO.EVENTS
    writeFileSync(
      join(dir, 'schema.sql'),
      `CREATE TRIGGER TRG_EVENTS_AUDIT ON DBO.EVENTS FOR INSERT AS
BEGIN
  INSERT INTO DBO.UNREGISTERED_AUDIT (ID) VALUES (1);
END
`,
    );
    writeFileSync(
      join(dir, 'POSTING.cbl'),
      `       IDENTIFICATION DIVISION.
       PROGRAM-ID. POSTING.
       PROCEDURE DIVISION.
           EXEC SQL
             INSERT INTO DBO.EVENTS (ID) VALUES (1)
           END-EXEC.
           EXEC SQL
             EXEC (:WS-DYN-SQL)
           END-EXEC.
           STOP RUN.
`,
    );

    const blocked = checkUnregisteredSharedTableWrites({ root: dir, appId: 'APP-012' });
    assert.equal(blocked.checked, true);
    assert.equal(blocked.ok, false);
    assert.equal(
      blocked.violations.some((v) => v.table === 'TABLE:DBO.UNREGISTERED_AUDIT'),
      true,
    );
    assert.ok(blocked.unknownDiagnostics.length >= 1);

    // Register DBO.UNREGISTERED_AUDIT -> write gate passes, dynamic SQL diagnostic still surfaces for REVIEW
    writeFileSync(
      join(dir, '.factory', 'wp04-db-alignment.json'),
      JSON.stringify({
        appId: 'APP-012',
        aligned: true,
        sharedTables: ['DBO.EVENTS', 'DBO.UNREGISTERED_AUDIT'],
      }),
    );
    const passed = checkUnregisteredSharedTableWrites({ root: dir, appId: 'APP-012' });
    assert.equal(passed.checked, true);
    assert.equal(passed.ok, true);
    assert.ok(passed.unknownDiagnostics.length >= 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('silent-killer diff scanner catches Sybase empty-string, bare @Transactional, double BigDecimal, and in-loop SQL with zero false positives on safe code', () => {
  const badDiff = `diff --git a/queries/settle.sql b/queries/settle.sql
+++ b/queries/settle.sql
@@ -1,0 +1,2 @@
+-- WHERE channel = '' (comment must be ignored)
+SELECT * FROM DBO.TXN WHERE channel = '';
diff --git a/src/SettleService.java b/src/SettleService.java
+++ b/src/SettleService.java
@@ -10,0 +10,8 @@
+@Transactional
+public void postLedger() {
+  BigDecimal fee = new BigDecimal(0.15);
+  for (String id : ids) { jdbcTemplate.queryForObject("SELECT 1", Integer.class); }
+}
`;
  const hits = scanDiffForSilentKillers(badDiff, SILENT_KILLER_RULES);
  const hitIds = new Set(hits.map((h) => h.ruleId));
  assert.equal(hitIds.has('GUARD-SQL-EMPTY-01'), true);
  assert.equal(hitIds.has('GUARD-JAVA-TX-01'), true);
  assert.equal(hitIds.has('GUARD-JAVA-DEC-01'), true);
  assert.equal(hitIds.has('GUARD-PERF-N1-01'), true);
  assert.equal(hits.filter((h) => h.ruleId === 'GUARD-SQL-EMPTY-01').length, 1);

  const safeDiff = `diff --git a/queries/settle.sql b/queries/settle.sql
+++ b/queries/settle.sql
@@ -1,0 +1,1 @@
+SELECT * FROM DBO.TXN WHERE channel IS NULL;
diff --git a/src/SettleService.java b/src/SettleService.java
+++ b/src/SettleService.java
@@ -10,0 +10,5 @@
+@Transactional(rollbackFor = Exception.class)
+public void postLedger() {
+  BigDecimal fee = new BigDecimal("0.15");
+}
`;
  const safeHits = scanDiffForSilentKillers(safeDiff, SILENT_KILLER_RULES);
  assert.equal(safeHits.length, 0);
});

test('runtime-verify rejects offsetting control totals with record diffs and rejects batch duration regressions', () => {
  const base = {
    appId: 'APP-012',
    gitCommit: 'abc1234',
    status: 'PASS',
    mode: 'dual_run_parity',
    comparatorVersion: 'cmp-1.0.0',
    fixtureDatasetSha256: 'a'.repeat(64),
    diffClusters: 0,
    unexplainedDiffClusters: 0,
    verifiedAt: '2026-12-02T12:00:00Z',
  };

  // Counterexample 1: Control total is 0 (offsetting errors) but 2 records differ -> FAIL
  const offsetting = verifyRuntimeEvidenceContent(
    JSON.stringify({ ...base, recordLevelDiffCount: 2, controlTotalDiff: 0 }),
    'abc1234',
    { requireFinancialMetrics: true },
  );
  assert.equal(offsetting.status, 'FAIL');
  assert.match(offsetting.reason, /Record-level reconciliation failed/);

  // Counterexample 2: Batch duration regression (2.0x > 1.5x) -> FAIL
  const slowBatch = verifyRuntimeEvidenceContent(
    JSON.stringify({
      ...base,
      recordLevelDiffCount: 0,
      controlTotalDiff: 0,
      legacyDurationMs: 1000,
      targetDurationMs: 2000,
    }),
    'abc1234',
    { requireFinancialMetrics: true },
  );
  assert.equal(slowBatch.status, 'FAIL');
  assert.match(slowBatch.reason, /duration regression/i);

  // Clean financial dual-run within batch window -> PASS
  const clean = verifyRuntimeEvidenceContent(
    JSON.stringify({
      ...base,
      recordLevelDiffCount: 0,
      controlTotalDiff: 0,
      legacyDurationMs: 1000,
      targetDurationMs: 1200,
    }),
    'abc1234',
    { requireFinancialMetrics: true },
  );
  assert.equal(clean.status, 'PASS');
});

test('6-slot wave-gate rejects unverified rollback drills and passes complete wave readiness cards', () => {
  const validCard = {
    waveId: 'WAVE-0',
    sharedTableWriters: [{ table: 'DBO.SHARED_LEDGER', singleWriterOwner: 'APP-A' }],
    rollbackPlan: {
      preFirstWriteStrategy: 'Switch traffic back to legacy ECS task',
      postFirstWriteStrategy: 'Freeze writes and run reverse CDC reconciliation',
      dryRunVerified: true,
      dryRunEvidenceRef: 's3://factory-evidence/wave0/rollback-drill-2026-12-02.json',
      dbaSignOff: 'dba-lead@bank.internal',
    },
    batchWindow: {
      deadlineTime: '04:00+08:00',
      maxDurationRatio: 1.5,
      rerunIdempotencyVerified: true,
    },
    externalConsumers: [{ name: 'REG-REPORTING-EOD', owner: 'ops-reg@bank.internal', sampleVerified: true }],
    testDataBaseline: {
      fixtureDatasetSha256: 'b'.repeat(64),
      naturalNoiseBaselineRef: 's3://factory-evidence/wave0/noise-baseline.json',
      crossTableIntegrityPreserved: true,
    },
    governance: {
      smeOwner: 'ledger-sme@bank.internal',
      decommissionCriteria: '30 days clean observation + month-end close sign-off',
      observationPeriodDays: 30,
    },
  };

  assert.equal(verifyWaveGateContent(JSON.stringify(validCard), 'WAVE-0').ok, true);

  const noDrill = {
    ...validCard,
    rollbackPlan: { ...validCard.rollbackPlan, dryRunVerified: false },
  };
  const resNoDrill = verifyWaveGateContent(JSON.stringify(noDrill), 'WAVE-0');
  assert.equal(resNoDrill.ok, false);
  assert.match(resNoDrill.reason, /dryRunVerified/);
});

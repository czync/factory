import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { scanRepository } from '../index.ts';
import { databaseImpact, graphImpact, sharedTableHotspots } from '../impact.ts';
import {
  getLatestLedgerSnapshot,
  getLedgerWikiIndex,
  ingestObservations,
  listLedgerEvidence,
  publishFactsBundle,
} from '../../server/src/ledger.ts';

function withTempLedger(fn: (dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'factory-cross-app-'));
  const prevDb = process.env.FACTORY_LEDGER_DB;
  process.env.FACTORY_LEDGER_DB = join(dir, 'ledger.sqlite');
  try {
    fn(dir);
  } finally {
    if (prevDb === undefined) delete process.env.FACTORY_LEDGER_DB;
    else process.env.FACTORY_LEDGER_DB = prevDb;
    rmSync(dir, { recursive: true, force: true });
  }
}

test('multi-app publish aggregates App A and App B shared tables without overwriting App A and merges MDA observations', () => {
  withTempLedger((dir) => {
    const repoA = join(dir, 'repo-a');
    const repoB = join(dir, 'repo-b');
    mkdirSync(repoA, { recursive: true });
    mkdirSync(repoB, { recursive: true });

    writeFileSync(
      join(repoA, 'PAYA.cbl'),
      `       IDENTIFICATION DIVISION.
       PROGRAM-ID. PAYA.
       PROCEDURE DIVISION.
           EXEC SQL
             UPDATE DBO.SHARED_LEDGER SET BAL = BAL + 1
           END-EXEC.
           STOP RUN.
`,
    );
    writeFileSync(
      join(repoB, 'RPTB.cbl'),
      `       IDENTIFICATION DIVISION.
       PROGRAM-ID. RPTB.
       PROCEDURE DIVISION.
           EXEC SQL
             SELECT BAL FROM DBO.SHARED_LEDGER
           END-EXEC.
           STOP RUN.
`,
    );

    const { bundle: bundleA } = scanRepository({ root: repoA, appId: 'APP-A' });
    const { bundle: bundleB } = scanRepository({ root: repoB, appId: 'APP-B' });

    const pubA = publishFactsBundle(bundleA, null);
    assert.equal(pubA.created, true);

    const pubB = publishFactsBundle(bundleB, pubA.snapshotId);
    assert.equal(pubB.created, true);

    // Ingest DBA MDA runtime observation showing APP-C also writes to DBO.SHARED_LEDGER at runtime
    const obsResult = ingestObservations([
      {
        id: 'mda-001',
        environment: 'SYBASE-PROD',
        windowStart: '2026-11-01T00:00:00Z',
        windowEnd: '2026-11-30T23:59:59Z',
        from: 'APP-C',
        to: 'TABLE:DBO.SHARED_LEDGER',
        op: 'WRITE',
        count: 1420,
        attribution: 'assigned',
      },
      {
        id: 'mda-002',
        environment: 'SYBASE-PROD',
        windowStart: '2026-11-01T00:00:00Z',
        windowEnd: '2026-11-30T23:59:59Z',
        from: 'APP-B',
        to: 'TABLE:DBO.SHARED_LEDGER',
        op: 'READ',
        count: 8500,
        attribution: 'assigned',
      },
    ]);
    assert.equal(obsResult.items.some((i) => i.status === 'runtime_only_gap' && i.from === 'APP-C'), true);

    const snap = getLatestLedgerSnapshot();
    assert.ok(snap);

    // Both APP-A and APP-B entities + APP-C MDA node must be present
    const nodeIds = new Set(snap.nodes.map((n) => n.id));
    assert.equal(nodeIds.has('APP-A'), true);
    assert.equal(nodeIds.has('APP-B'), true);
    assert.equal(nodeIds.has('APP-C'), true);
    assert.equal(nodeIds.has('TABLE:DBO.SHARED_LEDGER'), true);

    // Cross-app blast radius from APP-A must include APP-B and APP-C via TABLE:DBO.SHARED_LEDGER
    const impactA = graphImpact('APP-A', snap);
    assert.deepEqual(impactA.sharedTables, ['TABLE:DBO.SHARED_LEDGER']);
    assert.deepEqual(impactA.blastRadiusApps, ['APP-B', 'APP-C']);

    // Database impact & shared table hotspots must reflect all 3 apps and multi-writer conflict
    const dbImpact = databaseImpact(snap);
    const shared = dbImpact.tables.find((t) => t.table === 'TABLE:DBO.SHARED_LEDGER');
    assert.ok(shared);
    assert.equal(shared.runtimeReadsPerDay, 8500);
    assert.deepEqual(
      shared.apps.map((a) => a.appId).sort(),
      ['APP-A', 'APP-B', 'APP-C'],
    );

    const hotspots = sharedTableHotspots(snap);
    assert.equal(hotspots.hotspots.length, 1);
    assert.equal(hotspots.hotspots[0]?.isSharedHotspot, true);
    assert.equal(hotspots.hotspots[0]?.multiWriterConflict, true);
    assert.deepEqual(hotspots.hotspots[0]?.writerApps, ['APP-A', 'APP-C']);
    assert.deepEqual(hotspots.hotspots[0]?.readerApps, ['APP-B']);

    // App A wiki index and evidence must remain queryable after App B published
    const wikiA = getLedgerWikiIndex('APP-A');
    assert.ok(wikiA);
    assert.ok(wikiA.claimCount > 0);
    const evA = listLedgerEvidence({ from: 'PROGRAM:PAYA' });
    assert.ok(evA && evA.total > 0);
  });
});

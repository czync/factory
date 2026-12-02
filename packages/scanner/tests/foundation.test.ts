import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { z } from 'zod';
import { emptyRecords, makeBundle, readBundle, toSnapshot, writeBundle } from '../contract.ts';
import { scanRepository } from '../index.ts';
import { databaseImpact, graphImpact } from '../impact.ts';
import { createFactoryServer } from '../../server/src/index.ts';

const temp = mkdtempSync(join(tmpdir(), 'factory-facts-'));
after(() => rmSync(temp, { recursive: true, force: true }));
const root = join(temp, 'pay'),
  out = join(temp, 'artifacts', 'pay');
const options = {
  root,
  appId: 'APP-PAY',
  ddlDir: 'ddl',
  scheduleDir: 'schedule',
  copyPaths: ['first', 'second'],
};
function put(path: string, text: string) {
  const dest = join(root, path);
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, text);
}
put(
  'pay.cob',
  `@OPTIONS SRF(FREE)
IDENTIFICATION DIVISION.
PROGRAM-ID. PAY.
DATA DIVISION.
WORKING-STORAGE SECTION.
01 WS-TARGET PIC X(12).
PROCEDURE DIVISION.
MOVE "SETTLE" TO WS-TARGET.
CALL WS-TARGET.
ACCEPT WS-TARGET.
CALL WS-TARGET.
COPY MEMBER.
EXEC SQL EXEC dbo.sp_pay END-EXEC.
EXEC SQL SELECT 'END-EXEC' INTO :WS-TARGET FROM dbo.tx END-EXEC.
EXEC SQL EXEC (@sql) END-EXEC.
GOBACK.
`,
);
put(
  'other.cbl',
  '000100 IDENTIFICATION DIVISION.\n000200 PROGRAM-ID. OTHER.\n000300 PROCEDURE DIVISION.\n000400     GOBACK.\n',
);
put('second/MEMBER.cpy', 'CALL "OLD".\n');
put(
  'ddl/catalog.sql',
  `CREATE PROCEDURE dbo.sp_pay AS
SELECT amount FROM dbo.pay_view;
INSERT INTO dbo.tx (amount) VALUES (1);
GO
CREATE VIEW dbo.pay_view AS SELECT amount FROM dbo.base_pay;
GO
CREATE TRIGGER dbo.tx_log ON dbo.tx FOR INSERT AS
INSERT INTO dbo.audit_log (amount) VALUES (1);
GO
`,
);
put('schedule/jobs.jil', 'insert_job: PAYJOB job_type: c\ncommand: ./run.sh\n');
put('schedule/crontab', '4 2 * * * ./run.sh\n');
put('schedule/run.sh', '#!/bin/sh\nexec ./PAY\n');
const initial = scanRepository(options).bundle;
function edge(from: string, to: string, op: string) {
  const f = initial.facts.find((e) => e.from === from && e.to === to && e.op === op);
  assert.ok(f, from + ' -> ' + to + ' (' + op + ')');
  return f;
}
test('JIL and cron reach the compiled program, procedure, view and table; INSERT activates a write-only trigger', () => {
  const { nodes, edges } = toSnapshot(initial);
  for (const e of nodes.filter(
    (n) => n.kind === 'scheduler' && !edges.some((e) => e.to === n.id),
  )) {
    const visited = new Set([e.id]);
    for (const id of visited) for (const f of edges.filter((f) => f.from === id)) visited.add(f.to);
    for (const id of [
      'EXECUTABLE:PAY',
      'PROGRAM:PAY',
      'PROCEDURE:DBO.SP_PAY',
      'VIEW:DBO.PAY_VIEW',
      'TABLE:DBO.BASE_PAY',
      'TABLE:DBO.AUDIT_LOG',
    ])
      assert.ok(visited.has(id), e.id + ' reaches ' + id);
  }
  assert.ok(
    nodes.filter((n) => n.kind === 'scheduler' && !edges.some((e) => e.to === n.id)).length >= 2,
  );
  const snap = toSnapshot(initial);
  assert.ok(graphImpact('APP-PAY', snap).sharedTables.includes('TABLE:DBO.AUDIT_LOG'));
  const audit = databaseImpact(snap, 'APP-PAY').tables.find(
    (t) => t.table === 'TABLE:DBO.AUDIT_LOG',
  );
  assert.deepEqual(audit?.apps[0]?.ops, ['WRITE']);
  const readOnly = {
    ...snap,
    edges: snap.edges.filter((e) => !e.ops?.includes('WRITE') || e.from.startsWith('TRIGGER:')),
  };
  assert.ok(!graphImpact('APP-PAY', readOnly).sharedTables.includes('TABLE:DBO.AUDIT_LOG'));
  edge('PROGRAM:PAY', 'PROCEDURE:DBO.SP_PAY', 'CALL');
  edge('PROCEDURE:DBO.SP_PAY', 'VIEW:DBO.PAY_VIEW', 'READ');
  edge('VIEW:DBO.PAY_VIEW', 'TABLE:DBO.BASE_PAY', 'READ');
  assert.match(edge('TABLE:DBO.TX', 'TRIGGER:DBO.TX_LOG', 'TRIGGER').condition ?? '', /INSERT/i);
  edge('TRIGGER:DBO.TX_LOG', 'TABLE:DBO.AUDIT_LOG', 'WRITE');
  assert.ok(!initial.facts.some((f) => f.to === 'TABLE:DBO.AUDIT_LOG' && f.op === 'READ'));
});
test('SQL literals preserve the island and dynamic SQL produces located fallback evidence', () => {
  const f = edge('PROGRAM:PAY', 'TABLE:DBO.TX', 'READ');
  const e = initial.evidence.find((e) => f.evidenceIds.includes(e.id))!;
  assert.match(
    readFileSync(join(root, e.filePath)).subarray(e.byteStart, e.byteEnd).toString(),
    /FROM dbo.tx/i,
  );
  const d = initial.diagnostics.find(
    (d) => d.object === 'PROGRAM:PAY' && d.code === 'PARSE_FALLBACK' && d.span.lineStart === 15,
  );
  assert.ok(d, JSON.stringify(initial.diagnostics));
  assert.ok(
    !initial.entities.some(
      (e) => /@SQL|HOST-VAR|WS-TARGET/i.test(e.id) && e.kind === 'sybase_table',
    ),
  );
});
test('reaching values and unknown writes retain definition and call evidence', () => {
  const f = edge('PROGRAM:PAY', 'PROGRAM:SETTLE', 'CALL');
  assert.equal(f.status, 'resolved');
  assert.deepEqual(
    initial.evidence
      .filter((e) => f.evidenceIds.includes(e.id))
      .map((e) => e.lineStart)
      .sort((a, b) => a - b),
    [8, 9],
  );
  const unknown = initial.facts.find((f) => f.from === 'PROGRAM:PAY' && f.status === 'unknown');
  assert.ok(unknown);
  assert.ok(initial.evidence.some((e) => unknown.evidenceIds.includes(e.id) && e.lineStart === 11));
});
test('COPY shadowing invalidates just the dependent unit and matches a clean scan', () => {
  writeBundle(out, initial);
  const previous = readBundle(out);
  assert.deepEqual(scanRepository({ ...options, previous }).stats, { scanned: 0, reused: 2 });
  put('first/MEMBER.cpy', 'CALL "NEW".\n');
  const incremental = scanRepository({ ...options, previous });
  const clean = scanRepository(options);
  assert.deepEqual(incremental.stats, { scanned: 1, reused: 1 });
  assert.deepEqual(
    { ...incremental.bundle, manifest: { ...incremental.bundle.manifest, publishedAt: '' } },
    { ...clean.bundle, manifest: { ...clean.bundle.manifest, publishedAt: '' } },
  );
  assert.ok(incremental.bundle.entities.some((e) => e.id === 'PROGRAM:NEW'));
  assert.ok(!incremental.bundle.entities.some((e) => e.id === 'PROGRAM:OLD'));
});

test('library-qualified COPY fingerprint follows resolver fallback order', () => {
  const libraryRoot = join(temp, 'library-copy');
  mkdirSync(join(libraryRoot, 'copies', 'COMMON'), { recursive: true });
  writeFileSync(
    join(libraryRoot, 'main.cob'),
    '@OPTIONS SRF(FREE)\nPROGRAM-ID. LIBRARY.\nCOPY MEMBER OF COMMON.\n',
  );
  writeFileSync(join(libraryRoot, 'copies', 'COMMON', 'MEMBER.cpy'), 'CALL "OLD".\n');
  const scanOptions = {
    root: libraryRoot,
    appId: 'APP-LIBRARY',
    copyPaths: ['copies'],
  };
  const initial = scanRepository(scanOptions);
  writeFileSync(join(libraryRoot, 'copies', 'COMMON', 'MEMBER.cpy'), 'CALL "NEW".\n');
  const incremental = scanRepository({ ...scanOptions, previous: initial.bundle });
  const clean = scanRepository(scanOptions);
  assert.equal(incremental.stats.scanned, 1);
  assert.deepEqual(
    { ...incremental.bundle, manifest: { ...incremental.bundle.manifest, publishedAt: '' } },
    { ...clean.bundle, manifest: { ...clean.bundle.manifest, publishedAt: '' } },
  );
  assert.ok(incremental.bundle.entities.some((e) => e.id === 'PROGRAM:NEW'));
  assert.ok(!incremental.bundle.entities.some((e) => e.id === 'PROGRAM:OLD'));
});
test('REST, SQLite evidence, offline CLI and MCP share published snapshots including empty and replay', async () => {
  process.env.FACTORY_LEDGER_DB = join(temp, 'ledger.sqlite');
  process.env.FACTORY_ARTIFACT_ROOT = dirname(out);
  const app = createFactoryServer();
  async function request(path: string, body?: unknown, status = 200) {
    const response = await app.request('http://localhost' + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const raw = await response.text();
    assert.equal(response.status, status, raw);
    return JSON.parse(raw);
  }
  const mcp = async () =>
    JSON.parse(
      (
        await request('/mcp', {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'knowledge_graph_impact', arguments: { nodeId: 'PROCEDURE:DBO.SP_PAY' } },
        })
      ).result.content[0].text,
    );
  writeBundle(out, initial);
  const publish = { bundlePath: out, sha256: initial.manifest.sha256, expectedSnapshotId: null };
  await request('/api/ingest/facts', publish, 201);
  await request('/api/ingest/facts', publish);
  await request('/api/ingest/facts', { ...publish, sha256: '0'.repeat(64) }, 400);
  await request('/api/ingest/facts', { padding: 'x'.repeat(65536) }, 413);
  const graph = await request('/api/graph'),
    impact = await request('/api/graph/impact/PROCEDURE:DBO.SP_PAY');
  assert.equal(graph.snapshotId, initial.manifest.snapshotId);
  assert.equal(impact.snapshotId, graph.snapshotId);
  assert.deepEqual(await mcp(), impact);
  assert.equal(impact.node.kind, 'procedure');
  const local = JSON.parse(
    execFileSync(
      process.execPath,
      [resolve('packages/cli/src/index.ts'), 'graph', impact.node.id, '--local', out],
      { encoding: 'utf8' },
    ),
  );
  const { coverage, ...localImpact } = local;
  assert.equal(coverage.scope, 'single_repo');
  assert.deepEqual(localImpact, impact);
  const e = impact.directEdges.find((e: { to: string }) => e.to === 'VIEW:DBO.PAY_VIEW');
  assert.deepEqual(
    e,
    graph.edges.find((f: { from: string; to: string }) => f.from === e.from && f.to === e.to),
  );
  const page = await request('/api/facts/evidence?evidenceId=' + e.evidenceIds[0]);
  assert.equal(page.snapshotId, graph.snapshotId);
  assert.equal(page.total, 1);
  assert.equal(page.items[0].id, e.evidenceIds[0]);
  assert.equal(page.items[0].from, impact.node.id);
  const observation = {
    id: 'mda-1',
    from: 'PROCEDURE:DBO.SP_PAY',
    to: 'VIEW:DBO.PAY_VIEW',
    op: 'READ',
    attribution: 'assigned',
    environment: 'prod',
    windowStart: '2026-01-01T00:00:00Z',
    windowEnd: '2026-01-02T00:00:00Z',
    count: 7,
  };
  const observed = {
    observations: [
      observation,
      { ...observation, id: 'mda-2', to: 'TABLE:RUNTIME' },
      { ...observation, id: 'mda-3', from: null, attribution: 'unassigned' },
      { ...observation, id: 'uat-1', environment: 'uat', to: 'TABLE:UAT_ONLY' },
    ],
  };
  const reconciliation = await request('/api/ingest/mda', observed, 201);
  assert.equal(reconciliation.snapshotId, graph.snapshotId);
  assert.deepEqual(reconciliation, await request('/api/ingest/mda', observed, 201));
  const statuses = new Set(reconciliation.items.map((i: { status: string }) => i.status));
  assert.deepEqual(
    statuses,
    new Set(['verified', 'static_only', 'runtime_only_gap', 'unassigned']),
  );
  assert.ok(
    reconciliation.items.some(
      (i: typeof observation & { status: string }) =>
        i.environment === 'uat' &&
        i.from === observation.from &&
        i.to === observation.to &&
        i.status === 'static_only',
    ),
  );
  const empty = makeBundle(
    {
      ...initial.manifest,
      coverage: { scope: 'single_repo', listing: null, sources: {}, units: {} },
    },
    emptyRecords(),
  );
  const emptyDir = join(dirname(out), 'empty');
  writeBundle(emptyDir, empty);
  const pushEmpty = {
    bundlePath: emptyDir,
    sha256: empty.manifest.sha256,
    expectedSnapshotId: graph.snapshotId,
  };
  await request('/api/ingest/facts', { ...pushEmpty, expectedSnapshotId: null }, 409);
  await request('/api/ingest/facts', pushEmpty, 201);
  const blank = await request('/api/graph');
  assert.deepEqual(blank.nodes, []);
  assert.deepEqual(blank.edges, []);
  const missing = await mcp();
  assert.equal(missing.snapshotId, empty.manifest.snapshotId);
  assert.equal(missing.node, null);
  assert.deepEqual(missing, await request('/api/graph/impact/PROCEDURE:DBO.SP_PAY'));
  assert.deepEqual(missing.directEdges, []);
  const noEvidence = await request('/api/facts/evidence');
  assert.equal(noEvidence.snapshotId, missing.snapshotId);
  assert.deepEqual(noEvidence.items, []);
  assert.equal(z.number().parse(noEvidence.total), 0);
  const old = makeBundle(
    { ...initial.manifest, commit: 'older-unseen' },
    initial,
    '2001-01-01T00:00:00.000Z',
  );
  const oldDir = join(dirname(out), 'older');
  writeBundle(oldDir, old);
  await request(
    '/api/ingest/facts',
    {
      bundlePath: oldDir,
      sha256: old.manifest.sha256,
      expectedSnapshotId: empty.manifest.snapshotId,
    },
    409,
  );
  assert.equal((await request('/api/graph')).snapshotId, empty.manifest.snapshotId);
  const override = join(temp, 'explicit.json');
  writeFileSync(override, JSON.stringify({ ...toSnapshot(initial), snapshotId: 'file-override' }));
  process.env.FACTORY_KNOWLEDGE_SNAPSHOT_FILE = override;
  try {
    assert.equal((await request('/api/graph')).snapshotId, 'file-override');
    assert.equal((await request('/api/facts/evidence')).snapshotId, 'file-override');
  } finally {
    delete process.env.FACTORY_KNOWLEDGE_SNAPSHOT_FILE;
  }
});

test('CLI scan publishes and replays its bundle through the server routes and can query it offline', () => {
  const cliOut = join(temp, 'cli-artifacts', 'bundle');
  const env = {
    ...process.env,
    FACTORY_LEDGER_DB: join(temp, 'cli.sqlite'),
    FACTORY_ARTIFACT_ROOT: dirname(cliOut),
  };
  // Exercise the CLI transport against the real HTTP router where TCP listen is unavailable.
  const serverModule = new URL('../../server/src/index.ts', import.meta.url).href;
  const preload =
    'data:text/javascript,' +
    encodeURIComponent(
      'import {createFactoryServer} from ' +
        JSON.stringify(serverModule) +
        ';const app=createFactoryServer();globalThis.fetch=(url,init)=>app.fetch(new Request(url,init));',
    );
  const args = ['--import', preload, resolve('packages/cli/src/index.ts')];
  const scan = [
    'scan',
    root,
    '--app-id',
    'APP-PAY',
    '--copy-path',
    'first',
    '--copy-path',
    'second',
    '--ddl-dir',
    'ddl',
    '--schedule-dir',
    'schedule',
    '--out',
    cliOut,
    '--push',
  ];
  function cli(command: string[]) {
    return JSON.parse(
      execFileSync(process.execPath, [...args, ...command], { env, encoding: 'utf8' }),
    );
  }
  const first = cli(scan),
    retry = cli(scan);
  assert.equal(first.pushed, true);
  assert.equal(first.snapshotId, retry.snapshotId);
  assert.equal(retry.reused, 2);
  const remote = cli(['graph', 'PROGRAM:PAY', '--json']);
  const { coverage, ...local } = cli(['graph', 'PROGRAM:PAY', '--local', cliOut]);
  assert.equal(local.snapshotId, first.snapshotId);
  assert.equal(coverage.scope, 'single_repo');
  assert.deepEqual(local, remote);
});

test('direct reads and writes aggregate by relation and invalid source ranges cannot be published', () => {
  const dir = join(temp, 'aggregate');
  mkdirSync(dir);
  writeFileSync(
    join(dir, 'book.cob'),
    `@OPTIONS SRF(FREE)
PROGRAM-ID. BOOK.
PROCEDURE DIVISION.
EXEC SQL SELECT amount FROM dbo.tx END-EXEC.
EXEC SQL UPDATE dbo.tx SET amount = :WS-AMOUNT END-EXEC.
`,
  );
  const b = scanRepository({ root: dir, appId: 'APP-BOOK' }).bundle;
  const edges = toSnapshot(b).edges.filter(
    (e) => e.from === 'PROGRAM:BOOK' && e.to === 'TABLE:DBO.TX',
  );
  assert.equal(edges.length, 1);
  assert.deepEqual(edges[0]!.ops!.toSorted(), ['READ', 'WRITE']);
  assert.equal(edges[0]!.statementCount, 2);
  assert.equal(edges[0]!.evidenceCount, 2);
  const damaged = structuredClone(b);
  damaged.evidence[0]!.byteEnd = Number.MAX_SAFE_INTEGER;
  assert.throws(() => makeBundle(b.manifest, damaged), /source range/);
});

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { scanRepository } from '../../scanner/index.ts';
import { readBundle, writeBundle } from '../../scanner/contract.ts';
import { createFactoryServer } from '../../server/src/index.ts';
import { runScanCommand } from '../src/commands/scan.ts';

test('a scan feeds the Graphify export, Wiki claims and incident evidence from the same snapshot', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'factory-knowledge-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const old = { ...process.env };
  t.after(() => {
    process.env = old;
  });
  process.env.FACTORY_LEDGER_DB = join(root, 'ledger.sqlite');
  process.env.FACTORY_ARTIFACT_ROOT = root;
  delete process.env.FACTORY_KNOWLEDGE_SNAPSHOT_FILE;
  writeFileSync(
    join(root, 'payments.cbl'),
    [
      '@OPTIONS SRF(FREE)',
      'IDENTIFICATION DIVISION.',
      'PROGRAM-ID. PAYMENT.',
      'PROCEDURE DIVISION.',
      'EXEC SQL SELECT amount FROM dbo.tx END-EXEC.',
      'EXEC SQL UPDATE dbo.tx SET amount = 0 END-EXEC.',
      'CALL WS-NAME.',
      'GOBACK.',
    ].join('\n'),
  );
  const bundle = scanRepository({ root, appId: 'PAY' }).bundle;
  const out = join(root, 'bundle');
  writeBundle(out, bundle);
  const cli = new URL('../src/index.ts', import.meta.url);
  const { fileURLToPath } = await import('node:url');
  const exported = JSON.parse(
    execFileSync(process.execPath, [fileURLToPath(cli), 'graph-export', out], { encoding: 'utf8' }),
  );
  assert.equal(exported.graph.snapshotId, bundle.manifest.snapshotId);
  const link = exported.links.find((item: { target: string }) => item.target === 'TABLE:DBO.TX');
  assert.equal(link.source, 'PROGRAM:PAYMENT');
  assert.deepEqual(link.relation.split('/').sort(), ['READ', 'WRITE']);
  assert.equal(link.evidence_ids.length, 2);
  assert.equal(link.source_file, 'payments.cbl');
  const app = createFactoryServer();
  const response = await app.request('/api/ingest/facts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      expectedSnapshotId: null,
      bundlePath: out,
      sha256: bundle.manifest.sha256,
    }),
  });
  assert.equal(response.status, 201);
  const wiki = await (await app.request('/api/wiki/pay')).json();
  assert.equal(wiki.snapshotId, exported.graph.snapshotId);
  assert.equal(wiki.claimCount, bundle.facts.length);
  assert.ok(
    wiki.claims.some(
      (c: { line: number; verified: boolean; summary: string }) =>
        c.line === 6 && !c.verified && c.summary.includes('WRITE TABLE:DBO.TX'),
    ),
  );
  assert.equal((await (await app.request('/api/wiki/OTHER')).json()).claimCount, 0);
  const result = await (await app.request('/api/facts/evidence?node=program:payment')).json();
  assert.ok(result.items.some((e: { from: string }) => e.from === 'PAY'));
  assert.ok(result.items.some((e: { to: string }) => e.to === 'TABLE:DBO.TX'));
});

test('scan --push retains a queryable bundle when the server is offline', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'factory-offline-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'pay.cbl'), '       PROGRAM-ID. PAYMENT.\n');
  t.mock.method(globalThis, 'fetch', async () => {
    throw Error('offline');
  });
  const out = resolve(root, '.factory/bundle');
  await assert.rejects(
    runScanCommand(root, {
      appId: 'PAY',
      copyPath: [],
      out,
      push: true,
      server: 'http://localhost',
    }),
    /Local bundle saved.*offline.*retry/,
  );
  assert.equal(readBundle(out).manifest.appId, 'PAY');
});

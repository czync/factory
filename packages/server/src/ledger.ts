import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import {
  aggregateFacts,
  contentId,
  EntitySchema,
  EvidenceSchema,
  FactSchema,
  ObservationSchema,
  readBundle,
} from '../../scanner/contract.ts';
import type { Bundle, GraphNode, Observation } from '../../scanner/contract.ts';
import type { PublishedKnowledgeSnapshot } from './state.ts';
export { ObservationSchema };

const schema = `
CREATE TABLE IF NOT EXISTS published_wikis (
  app_id TEXT NOT NULL, digest TEXT NOT NULL, payload TEXT NOT NULL,
  PRIMARY KEY(app_id, digest)
);
CREATE TABLE IF NOT EXISTS snapshots (
  snapshot_id TEXT PRIMARY KEY, published_at TEXT NOT NULL, manifest_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS entities (
  snapshot_id TEXT NOT NULL REFERENCES snapshots, entity_id TEXT NOT NULL, payload TEXT NOT NULL,
  PRIMARY KEY(snapshot_id,entity_id)
);
CREATE TABLE IF NOT EXISTS dependency_facts (
  snapshot_id TEXT NOT NULL REFERENCES snapshots, fact_id TEXT NOT NULL,
  from_id TEXT NOT NULL,to_id TEXT NOT NULL,op TEXT NOT NULL,payload TEXT NOT NULL,
  PRIMARY KEY(snapshot_id,fact_id)
);
CREATE INDEX IF NOT EXISTS fact_endpoints ON dependency_facts(snapshot_id,from_id,to_id,op);
CREATE TABLE IF NOT EXISTS evidence (
  snapshot_id TEXT NOT NULL REFERENCES snapshots,evidence_id TEXT NOT NULL,
  from_id TEXT COLLATE NOCASE NOT NULL,to_id TEXT COLLATE NOCASE NOT NULL,payload TEXT NOT NULL,
  PRIMARY KEY(snapshot_id,evidence_id)
);
CREATE INDEX IF NOT EXISTS evidence_endpoints ON evidence(snapshot_id,from_id,to_id,evidence_id);
CREATE TABLE IF NOT EXISTS observations (
  snapshot_id TEXT REFERENCES snapshots, observation_id TEXT NOT NULL,
  environment TEXT NOT NULL,window_start TEXT NOT NULL,window_end TEXT NOT NULL,payload TEXT NOT NULL,
  UNIQUE(snapshot_id,environment,window_start,window_end,observation_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS observed_window ON observations(COALESCE(snapshot_id,''),environment,window_start,window_end,observation_id);
CREATE TABLE IF NOT EXISTS diagnostics (
  snapshot_id TEXT NOT NULL REFERENCES snapshots,object_id TEXT NOT NULL,code TEXT NOT NULL,payload TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS copy_search_context (
  snapshot_id TEXT NOT NULL REFERENCES snapshots,owner TEXT NOT NULL,member TEXT NOT NULL,
  directories_json TEXT NOT NULL,selected TEXT,payload TEXT NOT NULL
);`;
const headQuery = 'SELECT snapshot_id,published_at FROM snapshots ORDER BY rowid DESC LIMIT 1';
function ledgerPath() {
  return resolve(
    process.env.FACTORY_LEDGER_DB?.trim() || resolve(homedir(), '.factory', 'ledger.sqlite'),
  );
}
function read<T>(query: (db: DatabaseSync) => T): T | null {
  const path = ledgerPath();
  if (!existsSync(path)) return null;
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='snapshots'").get()) return null;
    return query(db);
  } finally {
    db.close();
  }
}
function transaction<T>(fn: (db: DatabaseSync) => T) {
  const path = ledgerPath();
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  try {
    db.exec(
      'PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; BEGIN IMMEDIATE',
    );
    db.exec(schema);
    const value = fn(db);
    db.exec('COMMIT');
    return value;
  } finally {
    // Closing a connection rolls back any unfinished transaction.
    db.close();
  }
}
function head(db: DatabaseSync) {
  const row = db.prepare(headQuery).get();
  return row
    ? { snapshotId: String(row.snapshot_id), publishedAt: String(row.published_at) }
    : null;
}
function appHeads(db: DatabaseSync) {
  const rows = db
    .prepare(
      `SELECT s.snapshot_id, s.published_at,
        UPPER(COALESCE(json_extract(s.manifest_json, '$.appId'), s.snapshot_id)) AS app_id,
        json_extract(s.manifest_json, '$.sha256') AS digest
       FROM snapshots s
       JOIN (
         SELECT UPPER(COALESCE(json_extract(manifest_json, '$.appId'), snapshot_id)) AS app_key,
                MAX(rowid) AS max_rowid
         FROM snapshots
         GROUP BY app_key
       ) latest ON s.rowid = latest.max_rowid
       ORDER BY s.rowid DESC`,
    )
    .all();
  return rows.map((row) => ({
    snapshotId: String(row.snapshot_id),
    publishedAt: String(row.published_at),
    appId: String(row.app_id),
    digest: row.digest == null ? null : String(row.digest),
  }));
}
function placeholders(count: number) {
  return Array.from({ length: count }, () => '?').join(',');
}
export function getPublishedSnapshotId() {
  return read((db) => head(db)?.snapshotId ?? null);
}
export class LedgerConflictError extends Error {}
export function readBundleDirectory(path: string) {
  const configured = process.env.FACTORY_ARTIFACT_ROOT?.trim();
  if (!configured) throw Error('FACTORY_ARTIFACT_ROOT must name the shared artifact directory');
  const root = realpathSync(configured);
  const candidate = realpathSync(resolve(root, path)),
    rel = relative(root, candidate);
  if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel))
    throw Error('Bundle outside FACTORY_ARTIFACT_ROOT');
  return readBundle(candidate);
}
function saveObservations(db: DatabaseSync, snapshotId: string | null, data: Observation[]) {
  const insert = db.prepare(`INSERT INTO observations VALUES(?,?,?,?,?,?)
    ON CONFLICT DO UPDATE SET payload=excluded.payload`);
  for (const o of data)
    insert.run(snapshotId, o.id, o.environment, o.windowStart, o.windowEnd, JSON.stringify(o));
}
export function publishFactsBundle(bundle: Bundle, expectedSnapshotId: string | null) {
  return transaction((db) => {
    const { snapshotId, publishedAt } = bundle.manifest;
    const latest = head(db);
    if (snapshotId === latest?.snapshotId) return { ...latest, created: false };
    if (
      (latest?.snapshotId ?? null) !== expectedSnapshotId ||
      (latest && Date.parse(publishedAt) < Date.parse(latest.publishedAt)) ||
      db.prepare('SELECT 1 FROM snapshots WHERE snapshot_id=?').get(snapshotId)
    )
      throw new LedgerConflictError('Published head has changed or bundle is superseded');
    db.prepare('INSERT INTO snapshots VALUES(?,?,?)').run(
      snapshotId,
      publishedAt,
      JSON.stringify(bundle.manifest),
    );
    const entities = db.prepare('INSERT INTO entities VALUES(?,?,?)');
    for (const e of bundle.entities) entities.run(snapshotId, e.id, JSON.stringify(e));
    const facts = db.prepare('INSERT INTO dependency_facts VALUES(?,?,?,?,?,?)');
    for (const f of bundle.facts)
      facts.run(snapshotId, f.id, f.from, f.to, f.op, JSON.stringify(f));
    const evidence = db.prepare('INSERT INTO evidence VALUES(?,?,?,?,?)');
    for (const e of bundle.evidence)
      evidence.run(snapshotId, e.id, e.from, e.to, JSON.stringify(e));
    const diagnostics = db.prepare('INSERT INTO diagnostics VALUES(?,?,?,?)');
    for (const d of bundle.diagnostics)
      diagnostics.run(snapshotId, d.object, d.code, JSON.stringify(d));
    const searches = db.prepare('INSERT INTO copy_search_context VALUES(?,?,?,?,?,?)');
    for (const c of bundle.copySearchContext)
      searches.run(
        snapshotId,
        c.owner,
        c.member,
        JSON.stringify(c.directories),
        c.selected,
        JSON.stringify(c),
      );
    saveObservations(db, snapshotId, bundle.observations);
    return { snapshotId, publishedAt, created: true };
  });
}
function payload<T>(schema: z.ZodType<T>, row: { [key: string]: unknown }) {
  return schema.parse(JSON.parse(String(row.payload)));
}
export function getLatestLedgerSnapshot(): PublishedKnowledgeSnapshot | null {
  return read((db) => {
    const current = head(db);
    if (!current) return null;
    const heads = appHeads(db);
    const ids = heads.map((h) => h.snapshotId);
    const inClause = placeholders(ids.length);
    // Aggregate immutable latest snapshot per appId so publishing App B never hides App A.
    const nodeMap = new Map<string, GraphNode>();
    for (const r of db
      .prepare(`SELECT payload FROM entities WHERE snapshot_id IN (${inClause}) ORDER BY rowid`)
      .all(...ids)) {
      const entity = payload(EntitySchema, r);
      nodeMap.set(entity.id, entity);
    }
    const factMap = new Map<string, ReturnType<typeof FactSchema.parse>>();
    for (const r of db
      .prepare(`SELECT payload FROM dependency_facts WHERE snapshot_id IN (${inClause}) ORDER BY rowid`)
      .all(...ids)) {
      const fact = payload(FactSchema, r);
      factMap.set(fact.id, fact);
    }
    const evidenceMap = new Map<string, ReturnType<typeof EvidenceSchema.parse>>();
    for (const r of db
      .prepare(`SELECT payload FROM evidence WHERE snapshot_id IN (${inClause}) ORDER BY rowid`)
      .all(...ids)) {
      const ev = payload(EvidenceSchema, r);
      evidenceMap.set(ev.id, ev);
    }
    const edges = aggregateFacts([...factMap.values()]);
    const edgeKey = (from: string, to: string, op: string) => JSON.stringify([from, to, op]);
    const staticOps = new Set<string>();
    for (const e of edges) {
      for (const op of e.ops ?? []) staticOps.add(edgeKey(e.from, e.to, op));
    }
    // Merge assigned DBA runtime observations (MDA) into impact graph and table read counts.
    const obsRows = db
      .prepare(
        `SELECT payload FROM observations
         WHERE snapshot_id IS NULL OR snapshot_id IN (${inClause})
         ORDER BY rowid`,
      )
      .all(...ids);
    const runtimeEdgeMap = new Map<
      string,
      { from: string; to: string; ops: Set<Observation['op']>; evidenceIds: string[]; count: number }
    >();
    const tableReadCounts = new Map<string, number>();
    for (const row of obsRows) {
      const obs = payload(ObservationSchema, row);
      if (obs.attribution !== 'assigned' || !obs.from || obs.count <= 0) continue;
      if (obs.op === 'READ') {
        tableReadCounts.set(obs.to, (tableReadCounts.get(obs.to) ?? 0) + obs.count);
      }
      if (!nodeMap.has(obs.from)) {
        nodeMap.set(obs.from, {
          id: obs.from,
          label: obs.from,
          kind: obs.from.startsWith('APP-') ? 'app' : 'program',
          wave: 'W?',
          subtitle: `Observed in ${obs.environment}`,
        });
      }
      if (!nodeMap.has(obs.to)) {
        nodeMap.set(obs.to, {
          id: obs.to,
          label: obs.to,
          kind: 'sybase_table',
          wave: 'W?',
          subtitle: `Observed in ${obs.environment}`,
        });
      }
      const evId = contentId(['runtime_observation', obs.id, obs.from, obs.to, obs.op]);
      if (!evidenceMap.has(evId)) {
        evidenceMap.set(evId, {
          id: evId,
          from: obs.from,
          to: obs.to,
          op: obs.op,
          filePath: `mda://${obs.environment}/${obs.windowStart}..${obs.windowEnd}`,
          lineStart: 1,
          lineEnd: 1,
          byteStart: 0,
          byteEnd: 0,
          sha256: contentId([obs.id, obs.environment, obs.windowStart, obs.windowEnd]),
          copyChain: [],
          reasons: ['runtime_observation'],
          sourceKind: 'runtime_observation',
          detail: `DBA MDA observation (${obs.environment}, count=${obs.count})`,
        });
      }
      if (!staticOps.has(edgeKey(obs.from, obs.to, obs.op))) {
        const pairKey = JSON.stringify([obs.from, obs.to]);
        const bucket = runtimeEdgeMap.get(pairKey) ?? {
          from: obs.from,
          to: obs.to,
          ops: new Set<Observation['op']>(),
          evidenceIds: [],
          count: 0,
        };
        bucket.ops.add(obs.op);
        bucket.evidenceIds.push(evId);
        bucket.count += obs.count;
        runtimeEdgeMap.set(pairKey, bucket);
      }
    }
    for (const [tableId, reads] of tableReadCounts) {
      const node = nodeMap.get(tableId);
      if (node && node.kind === 'sybase_table') {
        nodeMap.set(tableId, { ...node, runtimeReadsPerDay: (node.runtimeReadsPerDay ?? 0) + reads });
      }
    }
    for (const bucket of runtimeEdgeMap.values()) {
      const ops = [...bucket.ops].sort();
      edges.push({
        from: bucket.from,
        to: bucket.to,
        kind: 'runtime_audit',
        label: `${ops.join('/')} (MDA)`,
        ops,
        statementCount: bucket.count,
        evidenceCount: bucket.evidenceIds.length,
        evidenceIds: bucket.evidenceIds,
        resolutionStatus: 'resolved',
      });
    }
    return {
      ...current,
      source: 'published_snapshot',
      nodes: [...nodeMap.values()],
      edges,
      claims: [],
      evidence: [...evidenceMap.values()],
    };
  });
}
export const WikiPublishPostSchema = z
    .object({
      jobId: z.string().trim().min(1).max(128),
      commitSha: z.union([z.string().trim().min(7).max(64), z.string().regex(/^worktree-[a-f0-9]{64}$/)]),
      bundleSha256: z
        .string()
        .regex(/^[a-f0-9]{64}$/i)
        .optional(),
      markdown: z.string().min(1).max(60_000),
      changedFiles: z.array(z.string().max(512)).max(2000).default([]),
      claims: z
        .array(
          z.object({
            id: z.string().min(1).max(512),
            from: z.string().min(1).max(512),
            to: z.string().min(1).max(512),
            op: z.string().min(1).max(64),
            filePath: z.string().min(1).max(512),
            lineStart: z.number().int().positive(),
            lineEnd: z.number().int().positive(),
            sha256: z.string().regex(/^[a-f0-9]{64}$/i),
            sourceKind: z.string().min(1).max(64),
            detail: z.string().max(2000),
          }),
        )
        .max(2000)
        .default([]),
    })
    .strict();
const PublishedWikiSchema = WikiPublishPostSchema.extend({
  appId: z.string(), publishedAt: z.iso.datetime(),
});
export function recordPublishedWiki(appId: string, input: z.infer<typeof WikiPublishPostSchema>) {
  const record = { ...input, appId: appId.trim().toUpperCase(), publishedAt: new Date().toISOString() };
  return transaction((db) => {
    db.prepare('INSERT OR REPLACE INTO published_wikis VALUES(?,?,?)')
      .run(record.appId, record.bundleSha256 ?? '', JSON.stringify(record));
    return record;
  });
}
export function getPublishedWiki(appId: string, digest?: string | null) {
  if (digest === null) return null;
  return read((db) => {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='published_wikis'").get()) return null;
    const key = appId.trim().toUpperCase();
    const row = digest === undefined
      ? db.prepare('SELECT payload FROM published_wikis WHERE app_id=? ORDER BY rowid DESC LIMIT 1').get(key)
      : db.prepare('SELECT payload FROM published_wikis WHERE app_id=? AND digest=?').get(key, digest);
    return row ? payload(PublishedWikiSchema, row) : null;
  });
}
export function getLedgerWikiIndex(appId: string) {
  return read((db) => {
    const heads = appHeads(db);
    const current = heads[0];
    if (!current) return null;
    const normalizedApp = appId.trim().toUpperCase();
    const appHead = heads.find((h) => h.appId === normalizedApp) ?? null;
    const rows = appHead
      ? db
          .prepare(`SELECT f.payload AS fact, e.payload FROM dependency_facts f
      JOIN evidence e ON e.snapshot_id=f.snapshot_id
        AND e.evidence_id=json_extract(f.payload,'$.evidenceIds[0]')
      WHERE f.snapshot_id=? ORDER BY f.rowid`)
          .all(appHead.snapshotId)
      : [];
    const claims = rows.map((row) => {
      const fact = FactSchema.parse(JSON.parse(String(row.fact)));
      const evidence = payload(EvidenceSchema, row);
      const status = fact.status && fact.status !== 'resolved' ? ' [' + fact.status + ']' : '';
      return {
        id: fact.id,
        appId: normalizedApp,
        summary: `${fact.from} ${fact.op} ${fact.to}${status}`,
        filePath: evidence.filePath,
        line: evidence.lineStart,
        sha256: evidence.sha256,
        sha256Short: evidence.sha256.slice(0, 12),
        status: 'unverified' as const,
        verified: false,
        evidenceSource: 'scan_bundle_sha256' as const,
      };
    });
    const active = appHead ?? current;
    return {
      snapshotId: active.snapshotId,
      publishedAt: active.publishedAt,
      source: 'published_snapshot' as const,
      appId: normalizedApp,
      okfVersion: '0.2',
      indexPath: `migration-knowledge/${normalizedApp}/openwiki/index.md`,
      bundleSha256: appHead ? appHead.digest : null,
      claimCount: claims.length,
      evidenceMode: 'published_snapshot' as const,
      claims,
    };
  });
}

export function listLedgerEvidence(opts?: {
  node?: string;
  from?: string;
  to?: string;
  evidenceId?: string;
  offset?: number;
  limit?: number;
}) {
  return read((db) => {
    const current = head(db);
    if (!current) return null;
    const ids = appHeads(db).map((h) => h.snapshotId);
    const terms = [`snapshot_id IN (${placeholders(ids.length)})`],
      values: string[] = [...ids];
    for (const [col, value] of [
      ['from_id', opts?.from],
      ['to_id', opts?.to],
      ['evidence_id', opts?.evidenceId],
    ] as const) {
      if (value?.trim()) {
        terms.push(col + '=?');
        values.push(value.trim());
      }
    }
    if (opts?.node?.trim()) {
      terms.push('(from_id=? OR to_id=?)');
      values.push(opts.node.trim(), opts.node.trim());
    }
    const where = terms.join(' AND ');
    const total = Number(
      db.prepare('SELECT COUNT(*) AS n FROM evidence WHERE ' + where).get(...values)?.n,
    );
    const items = db
      .prepare(
        'SELECT payload FROM evidence WHERE ' + where + ' ORDER BY evidence_id LIMIT ? OFFSET ?',
      )
      .all(
        ...values,
        Math.min(200, Math.max(1, Math.trunc(opts?.limit ?? 50))),
        Math.max(0, Math.trunc(opts?.offset ?? 0)),
      )
      .map((r) => payload(EvidenceSchema, r));
    return { ...current, source: 'published_snapshot' as const, total, items };
  });
}
export function ingestObservations(observations: Observation[]) {
  return transaction((db) => {
    const snapshotId = head(db)?.snapshotId ?? null;
    saveObservations(db, snapshotId, observations);
    const ids = appHeads(db).map((h) => h.snapshotId);
    const staticRows = ids.length
      ? db
          .prepare(
            `SELECT DISTINCT from_id,to_id,op FROM dependency_facts WHERE snapshot_id IN (${placeholders(ids.length)}) AND COALESCE(json_extract(payload,'$.status'),'resolved')='resolved'`,
          )
          .all(...ids)
      : [];
    const relations = staticRows.map((r) => ({
      from: String(r.from_id),
      to: String(r.to_id),
      op: FactSchema.shape.op.parse(r.op),
    }));
    const pair = (r: Pick<Observation, 'from' | 'to' | 'op'>) =>
      JSON.stringify([r.from, r.to, r.op]);
    const pairs = new Set(relations.map(pair));
    const windows = new Map(
      observations.map((o) => [
        JSON.stringify([o.environment, o.windowStart, o.windowEnd]),
        { environment: o.environment, windowStart: o.windowStart, windowEnd: o.windowEnd },
      ]),
    );
    const rows = db.prepare(
      'SELECT payload FROM observations WHERE snapshot_id IS ? AND environment=? AND window_start=? AND window_end=? ORDER BY observation_id',
    );
    const items: Array<
      Observation & { status: 'verified' | 'static_only' | 'runtime_only_gap' | 'unassigned' }
    > = [];
    for (const w of windows.values()) {
      const seen = new Set<string>();
      for (const row of rows.all(snapshotId, w.environment, w.windowStart, w.windowEnd)) {
        const o = payload(ObservationSchema, row);
        const assigned = o.from !== null && o.attribution === 'assigned';
        if (assigned) seen.add(pair(o));
        const status = !assigned
          ? 'unassigned'
          : pairs.has(pair(o))
            ? o.count
              ? 'verified'
              : 'static_only'
            : 'runtime_only_gap';
        items.push({ ...o, status });
      }
      for (const r of relations)
        if (!seen.has(pair(r)))
          items.push({
            ...r,
            ...w,
            id: contentId([r, w]),
            count: 0,
            attribution: 'assigned',
            status: 'static_only',
          });
    }
    return { snapshotId, items };
  });
}

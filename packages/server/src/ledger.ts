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
import type { Bundle, Observation } from '../../scanner/contract.ts';
import type { PublishedKnowledgeSnapshot } from './state.ts';
export { ObservationSchema };

const schema = `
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
    // Snapshot rows are immutable. Pinning the ID keeps all three queries on one revision.
    const nodes = db
      .prepare('SELECT payload FROM entities WHERE snapshot_id=? ORDER BY rowid')
      .all(current.snapshotId)
      .map((r) => payload(EntitySchema, r));
    const facts = db
      .prepare('SELECT payload FROM dependency_facts WHERE snapshot_id=? ORDER BY rowid')
      .all(current.snapshotId)
      .map((r) => payload(FactSchema, r));
    const evidence = db
      .prepare('SELECT payload FROM evidence WHERE snapshot_id=? ORDER BY rowid')
      .all(current.snapshotId)
      .map((r) => payload(EvidenceSchema, r));
    return {
      ...current,
      source: 'published_snapshot',
      nodes,
      edges: aggregateFacts(facts),
      claims: [],
      evidence,
    };
  });
}
export function listLedgerEvidence(opts?: {
  from?: string;
  to?: string;
  evidenceId?: string;
  offset?: number;
  limit?: number;
}) {
  return read((db) => {
    const current = head(db);
    if (!current) return null;
    const terms = ['snapshot_id=?'],
      values = [current.snapshotId];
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
    const staticRows = db
      .prepare(
        "SELECT DISTINCT from_id,to_id,op FROM dependency_facts WHERE snapshot_id=? AND COALESCE(json_extract(payload,'$.status'),'resolved')='resolved'",
      )
      .all(snapshotId);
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

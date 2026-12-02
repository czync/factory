import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

export interface GroundedClaim {
  id: string;
  appId: string;
  summary: string;
  filePath: string;
  line: number;
  sha256?: string;
  sha256Short: string;
  status: 'fresh' | 'stale' | 'fixture' | 'unverified';
  verified?: boolean;
  evidenceSource?: 'local_repo_sha256' | 'reference_fixture';
}

export type GraphNodeKind =
  | 'app'
  | 'sybase_table'
  | 'target_infra'
  | 'scheduler'
  | 'program'
  | 'procedure'
  | 'view'
  | 'trigger';

export type GraphEdgeOp = 'READ' | 'WRITE' | 'CALL' | 'TRIGGER' | 'INCLUDE';

export interface GraphNode {
  id: string;
  label: string;
  subtitle: string;
  kind: GraphNodeKind;
  wave: string;
  runtimeReadsPerDay?: number;
}

export interface GraphEdge {
  from: string;
  to: string;
  kind: 'extracted' | 'runtime_audit' | 'blast_radius';
  label: string;
  ops?: GraphEdgeOp[];
  statementCount?: number;
  evidenceCount?: number;
  evidenceIds?: string[];
  condition?: string;
  resolutionStatus?: 'resolved' | 'candidate' | 'unknown' | 'unverifiable';
}

export interface FactEvidenceRecord {
  id: string;
  from: string;
  to: string;
  op: GraphEdgeOp;
  filePath: string;
  lineStart: number;
  lineEnd: number;
  byteStart?: number;
  byteEnd?: number;
  sha256?: string;
  copyChain?: Array<{ member: string; filePath?: string; line?: number }>;
  sourceKind: 'build_evidence' | 'static_analysis' | 'runtime_observation' | 'human_review';
  detail?: string;
}

export interface PublishedKnowledgeSnapshot {
  snapshotId: string;
  publishedAt: string;
  source: 'published_snapshot' | 'reference_fixture';
  nodes: GraphNode[];
  edges: GraphEdge[];
  claims: GroundedClaim[];
  evidence: FactEvidenceRecord[];
}

const id = z.string().min(1).max(512);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const count = z.number().int().nonnegative();
const positive = z.number().int().positive();
const operation = z.enum(['READ', 'WRITE', 'CALL', 'INCLUDE', 'TRIGGER']);
const resolution = z.enum(['resolved', 'candidate', 'unknown', 'unverifiable']);
export const SpanSchema = z.object({
  filePath: id,
  lineStart: positive,
  lineEnd: positive,
  byteStart: count,
  byteEnd: count,
  copyChain: z.array(z.object({ member: id, filePath: id, line: positive })),
  reasons: z.array(z.string()),
});
export const EntitySchema = z.object({
  id,
  label: id,
  kind: z.enum([
    'app',
    'program',
    'procedure',
    'view',
    'trigger',
    'sybase_table',
    'scheduler',
    'target_infra',
  ]),
  wave: z.string(),
  subtitle: z.string(),
});
export const FactSchema = z.object({
  id,
  from: id,
  to: id,
  op: operation,
  statementId: id,
  evidenceIds: z.array(id).min(1),
  condition: z.string().optional(),
  status: resolution.optional(),
});
export const EvidenceSchema = SpanSchema.extend({
  id,
  from: id,
  to: id,
  op: operation,
  detail: z.string(),
  sha256: digest,
  sourceKind: z.enum(['static_analysis', 'build_evidence', 'runtime_observation', 'human_review']),
});
export const ObservationSchema = z
  .object({
    id,
    from: id.nullable(),
    to: id,
    op: operation,
    environment: id,
    windowStart: z.iso.datetime({ offset: true }),
    windowEnd: z.iso.datetime({ offset: true }),
    attribution: z.enum(['assigned', 'unassigned']),
    count,
  })
  .refine(
    (o) =>
      Date.parse(o.windowStart) <= Date.parse(o.windowEnd) &&
      (o.attribution !== 'assigned' || o.from !== null),
    'Invalid observation window or attribution',
  );
const DiagnosticSchema = z.object({ object: id, code: id, message: id, span: SpanSchema });
const CopyContextSchema = z.object({
  owner: id,
  member: id,
  directories: z.array(z.string()),
  selected: id.nullable(),
  span: SpanSchema,
});
const schemas = {
  entities: EntitySchema,
  facts: FactSchema,
  evidence: EvidenceSchema,
  observations: ObservationSchema,
  diagnostics: DiagnosticSchema,
  copySearchContext: CopyContextSchema,
};
const records = z.object({
  entities: z.array(EntitySchema),
  facts: z.array(FactSchema),
  evidence: z.array(EvidenceSchema),
  observations: z.array(ObservationSchema),
  diagnostics: z.array(DiagnosticSchema),
  copySearchContext: z.array(CopyContextSchema),
});
export const FactRecordSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('entities'), value: EntitySchema }),
  z.object({ kind: z.literal('facts'), value: FactSchema }),
  z.object({ kind: z.literal('evidence'), value: EvidenceSchema }),
  z.object({ kind: z.literal('observations'), value: ObservationSchema }),
  z.object({ kind: z.literal('diagnostics'), value: DiagnosticSchema }),
  z.object({ kind: z.literal('copySearchContext'), value: CopyContextSchema }),
]);
export const ManifestSchema = z.object({
  schemaVersion: z.literal(1),
  producer: id,
  appId: id,
  repo: id,
  commit: id,
  profileHash: digest,
  coverage: z.object({
    scope: z.literal('single_repo'),
    sources: z.record(id, z.object({ sha256: digest, bytes: count, lines: positive })),
    listing: z.string().nullable(),
    units: z
      .record(
        id,
        z.object({
          fingerprint: digest,
          entityIds: z.array(id),
          factIds: z.array(id),
          contextIds: z.array(digest),
          diagnosticIds: z.array(digest),
        }),
      )
      .default({}),
  }),
  counts: z.object({
    entities: count,
    facts: count,
    evidence: count,
    observations: count,
    diagnostics: count,
    copySearchContext: count,
  }),
  snapshotId: digest,
  publishedAt: z.iso.datetime(),
  sha256: digest,
});
export type Span = z.infer<typeof SpanSchema>;
export type Entity = z.infer<typeof EntitySchema>;
export type Fact = z.infer<typeof FactSchema>;
export type Evidence = z.infer<typeof EvidenceSchema>;
export type Observation = z.infer<typeof ObservationSchema>;
export type Diagnostic = z.infer<typeof DiagnosticSchema>;
export type CopyContext = z.infer<typeof CopyContextSchema>;
export type Manifest = z.infer<typeof ManifestSchema>;
export type Records = z.infer<typeof records>;
export type Bundle = Records & { manifest: Manifest };
export interface Sink {
  appId: string;
  entities: Map<string, Entity>;
  entity(id: string, kind: Entity['kind'], label?: string): string;
  edge(
    from: string,
    to: string,
    op: Fact['op'],
    span: Span,
    detail: string,
    options?: { condition?: string; status?: Fact['status']; assignments?: Span[] },
  ): void;
  diag(object: string, message: string, span: Span, code?: string): void;
  copy(context: CopyContext): void;
}
export function sha256(data: string | Buffer) {
  return createHash('sha256').update(data).digest('hex');
}
export function emptyRecords(): Records {
  return {
    entities: [],
    facts: [],
    evidence: [],
    observations: [],
    diagnostics: [],
    copySearchContext: [],
  };
}

const keys = Object.keys(schemas) as (keyof Records)[];
function encode(data: Records) {
  return keys
    .flatMap((kind) => data[kind].map((value) => JSON.stringify({ kind, value }) + '\n'))
    .join('');
}
type Metadata = Pick<Manifest, 'appId' | 'repo' | 'commit' | 'coverage' | 'profileHash'>;
export function contentId(value: unknown) {
  return sha256(
    JSON.stringify(value, (_key, item: unknown) =>
      item && typeof item === 'object' && !Array.isArray(item)
        ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
        : item,
    ),
  );
}
function identity(m: Metadata & { producer: string; sha256: string }) {
  return contentId([1, m.producer, m.appId, m.repo, m.commit, m.profileHash, m.coverage, m.sha256]);
}
export function makeBundle(
  metadata: Metadata,
  data: Records,
  publishedAt = new Date().toISOString(),
): Bundle {
  const parsed = records.parse(data);
  const counts = Object.fromEntries(keys.map((key) => [key, parsed[key].length]));
  const content = { ...metadata, producer: 'factory-scanner/1', sha256: sha256(encode(parsed)) };
  const manifest = ManifestSchema.parse({
    ...content,
    schemaVersion: 1,
    publishedAt,
    counts,
    snapshotId: identity(content),
  });
  const bundle = { manifest, ...parsed };
  validateBundle(bundle);
  return bundle;
}
function validateBundle(b: Bundle) {
  const m = b.manifest;
  if (identity(m) !== m.snapshotId || keys.some((key) => m.counts[key] !== b[key].length))
    throw Error('Manifest identity or counts mismatch');
  function checkSpan(s: Span) {
    const source = m.coverage.sources[s.filePath];
    if (
      !source ||
      s.byteStart > s.byteEnd ||
      s.byteEnd > source.bytes ||
      s.lineStart > s.lineEnd ||
      s.lineEnd > source.lines
    )
      throw Error('Invalid source range: ' + s.filePath);
    for (const site of s.copyChain)
      if (site.line > (m.coverage.sources[site.filePath]?.lines ?? 0))
        throw Error('Invalid COPY site');
  }
  const nodes = new Set(b.entities.map((e) => e.id));
  const evidence = new Map(b.evidence.map((e) => [e.id, e]));
  for (const entries of [b.entities, b.facts, b.evidence, b.observations]) {
    if (new Set(entries.map((e) => e.id)).size !== entries.length)
      throw Error('Duplicate record ID');
  }
  for (const e of b.evidence) {
    checkSpan(e);
    if (
      m.coverage.sources[e.filePath]?.sha256 !== e.sha256 ||
      !nodes.has(e.from) ||
      !nodes.has(e.to)
    )
      throw Error('Invalid evidence provenance');
  }
  for (const f of b.facts) {
    if (
      !nodes.has(f.from) ||
      !nodes.has(f.to) ||
      f.evidenceIds.some((k) => {
        const e = evidence.get(k);
        return !e || e.from !== f.from || e.to !== f.to || e.op !== f.op;
      })
    )
      throw Error('Invalid dependency references: ' + f.id);
  }
  const contexts = new Set(b.copySearchContext.map(contentId));
  const diagnostics = new Set(b.diagnostics.map(contentId));
  const facts = new Set(b.facts.map((f) => f.id));
  for (const d of [...b.diagnostics, ...b.copySearchContext]) checkSpan(d.span);
  for (const c of b.copySearchContext) {
    if (c.selected && !Object.hasOwn(m.coverage.sources, c.selected))
      throw Error('Missing COPY source: ' + c.selected);
  }
  for (const [path, unit] of Object.entries(m.coverage.units)) {
    if (
      !Object.hasOwn(m.coverage.sources, path) ||
      unit.entityIds.some((id) => !nodes.has(id)) ||
      unit.factIds.some((id) => !facts.has(id)) ||
      unit.contextIds.some((id) => !contexts.has(id)) ||
      unit.diagnosticIds.some((id) => !diagnostics.has(id))
    )
      throw Error('Invalid compilation unit references: ' + path);
  }
}
export function writeBundle(dir: string, b: Bundle) {
  validateBundle(b);
  mkdirSync(dir, { recursive: true });
  for (const [name, data] of [
    ['facts.jsonl', encode(b)],
    ['manifest.json', JSON.stringify(b.manifest, null, 2)],
  ] as const) {
    const target = join(dir, name),
      tmp = target + '.' + randomUUID();
    writeFileSync(tmp, data);
    renameSync(tmp, target);
  }
}
function readArtifact(path: string, limit: number) {
  // Keep validation and read on the same descriptor, including when a producer replaces a file.
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.size > limit) throw Error('Invalid artifact type or size: ' + path);
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}
export function readBundle(dir: string): Bundle {
  const manifestPath = join(dir, 'manifest.json');
  let manifestRaw: unknown;
  try {
    manifestRaw = JSON.parse(readArtifact(manifestPath, 32 * 1024 * 1024).toString('utf8'));
  } catch (error) {
    throw Error(
      `Invalid fact bundle manifest "${manifestPath}": ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  const manifest = ManifestSchema.parse(manifestRaw);
  const bytes = readArtifact(join(dir, 'facts.jsonl'), 256 * 1024 * 1024);
  if (sha256(bytes) !== manifest.sha256) throw Error('facts.jsonl SHA-256 mismatch');
  const data = emptyRecords();
  const lines = bytes.toString('utf8').split('\n');
  if (lines.at(-1) === '') lines.pop();
  for (const [index, line] of lines.entries()) {
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch (error) {
      throw Error(
        `Invalid fact bundle record at ${dir}/facts.jsonl line ${index + 1}: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
    const row = FactRecordSchema.parse(raw);
    switch (row.kind) {
      case 'entities':
        data.entities.push(row.value);
        break;
      case 'facts':
        data.facts.push(row.value);
        break;
      case 'evidence':
        data.evidence.push(row.value);
        break;
      case 'diagnostics':
        data.diagnostics.push(row.value);
        break;
      case 'observations':
        data.observations.push(row.value);
        break;
      case 'copySearchContext':
        data.copySearchContext.push(row.value);
        break;
    }
  }
  const bundle = { manifest, ...data };
  validateBundle(bundle);
  return bundle;
}
export function aggregateFacts(facts: Fact[]): GraphEdge[] {
  const groups = new Map<
    string,
    { edge: GraphEdge; statements: Set<string>; evidence: Set<string> }
  >();
  for (const f of facts) {
    const relation = f.op === 'READ' || f.op === 'WRITE' ? 'ACCESS' : f.op;
    const key = JSON.stringify([f.from, f.to, relation, f.condition, f.status ?? 'resolved']);
    let group = groups.get(key);
    if (!group) {
      group = {
        edge: {
          from: f.from,
          to: f.to,
          kind: 'extracted',
          label: relation,
          ops: [],
          condition: f.condition,
          resolutionStatus: f.status ?? 'resolved',
        },
        statements: new Set(),
        evidence: new Set(),
      };
      groups.set(key, group);
    }
    if (!group.edge.ops!.includes(f.op)) group.edge.ops!.push(f.op);
    group.statements.add(f.statementId);
    for (const id of f.evidenceIds) group.evidence.add(id);
  }
  return [...groups.values()].map(({ edge, statements, evidence }) => ({
    ...edge,
    statementCount: statements.size,
    evidenceCount: evidence.size,
    evidenceIds: [...evidence],
  }));
}
export function toSnapshot(bundle: Bundle): PublishedKnowledgeSnapshot {
  return {
    snapshotId: bundle.manifest.snapshotId,
    publishedAt: bundle.manifest.publishedAt,
    source: 'published_snapshot',
    nodes: bundle.entities,
    edges: aggregateFacts(bundle.facts),
    evidence: bundle.evidence,
    claims: [],
  };
}

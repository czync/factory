import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  existsSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { verifyGoldenMasterEvidenceContent } from '../../agent-kit/engine/deterministicCheck.ts';
import type {
  FactEvidenceRecord,
  GraphEdge,
  GraphEdgeOp,
  GraphNode,
  GraphNodeKind,
  GroundedClaim,
  PublishedKnowledgeSnapshot,
} from '../../scanner/contract.ts';
import { databaseImpact, graphImpact } from '../../scanner/impact.ts';
import { getLatestLedgerSnapshot, getLedgerWikiIndex, getPublishedWiki, listLedgerEvidence } from './ledger.ts';

export type {
  FactEvidenceRecord,
  GraphEdge,
  GraphEdgeOp,
  GraphNode,
  GraphNodeKind,
  GroundedClaim,
  PublishedKnowledgeSnapshot,
};

const __dirname = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(__dirname, '../../..');
export const AGENT_KIT_DIR = resolve(REPO_ROOT, 'packages/agent-kit');

export const MAX_HISTORY_ITEMS = 500;
const LOCK_STALE_MS = 10_000;
const LOCK_SPIN_ATTEMPTS = 60;
const LOCK_WAIT_MS = 20;
const MAX_STATE_FILE_BYTES = 16 * 1024 * 1024; // 16 MiB state JSON safety ceiling
export const MAX_BASELINE_MANIFEST_BYTES = 2 * 1024 * 1024; // 2 MiB WP-00 manifest ceiling
const MAX_HASH_FILE_BYTES = 100 * 1024 * 1024; // 100 MiB ceiling for WP-00 streaming SHA-256
const HASH_CHUNK_BYTES = 64 * 1024;

const DEFAULT_IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  '.factory',
  'coverage',
  '.next',
  '.turbo',
  'migration-factory-assets',
]);

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function resolveStateFilePath(): string {
  const override = process.env.FACTORY_STATE_FILE?.trim();
  if (override) {
    return resolve(override);
  }
  return resolve(homedir(), '.factory', 'server-state.json');
}

export function resolveLegacyStateFilePath(): string | null {
  const explicitLegacy = process.env.FACTORY_LEGACY_STATE_FILE?.trim();
  if (explicitLegacy) {
    return resolve(explicitLegacy);
  }
  if (process.env.FACTORY_STATE_FILE?.trim()) {
    return null;
  }
  return resolve(REPO_ROOT, '.factory-server-state.json');
}

export class StateConflictError extends Error {
  readonly statusCode = 409;
  constructor(message: string) {
    super(message);
    this.name = 'StateConflictError';
  }
}

export interface AgentKitRule {
  id: string;
  wp: string;
  severity: 'error' | 'warn';
  title: string;
  check: 'file_exists' | 'forbidden_pattern';
  target?: string;
  filePattern?: string;
  pattern?: string;
  caseSensitive?: boolean;
  remediation: string;
}

export interface AgentKitManifest {
  name: string;
  version: string;
  updatedAt: string;
  router?: string;
  guardrails?: string;
  schemas?: Record<string, string>;
  playbooks?: string[];
  principles?: string[];
  workPackages: Array<{
    id: string;
    title: string;
    required: boolean;
    summary: string;
  }>;
  batchRecipes: Array<{
    id: string;
    title: string;
    targetPath: string;
    template?: string;
    replacements?: Array<{ from: string; to: string; caseSensitive?: boolean }>;
    description: string;
  }>;
}

export interface OnboardingReceipt {
  id: string;
  appId: string;
  step: string;
  channel: 'GHE API' | 'Harness API' | 'Portal Autofill';
  receipt: string;
  mode: 'live' | 'dry-run';
  recordedAt: string;
  clientOperationId?: string;
}

export interface BatchPrRun {
  id: string;
  recipeId: string;
  repos: string[];
  mode: 'live' | 'dry-run';
  prUrls: string[];
  commitShas?: Record<string, string>;
  createdAt: string;
  clientOperationId?: string;
}

interface PersistedState {
  onboardingReceipts: OnboardingReceipt[];
  batchPrRuns: BatchPrRun[];
  agentCoreDispatches?: AgentCoreDispatch[];
  prReviewSummaries?: PrReviewSummary[];
  legacyMigratedAt?: string;
}

export interface AgentCoreDispatch {
  id: string;
  dedupeKey: string;
  eventId?: string;
  workerMode: 'pr-reviewer' | 'kb-builder';
  sessionId: string;
  jobId: string;
  status: 'queued' | 'completed' | 'failed';
  payload: unknown;
  createdAt: string;
  completedAt?: string;
  error?: string;
}

export interface PrFindingDisposition {
  status: 'fixed' | 'dismissed_fp' | 'intentional' | 'ignored';
  reason?: string;
  updatedBy?: string;
  updatedAt: string;
}

export interface PrReviewSummary {
  id: string;
  jobId: string;
  appId: string;
  prNumber: number;
  headSha: string;
  verdict: string;
  reviewRound?: number;
  riskTier?: 'quick' | 'standard' | 'deep';
  escalatedToHuman?: boolean;
  findingDispositions?: Record<string, PrFindingDisposition>;
  summary: unknown;
  recordedAt: string;
}

const OnboardingReceiptSchema = z.object({
  id: z.string().min(1).max(128),
  appId: z.string().min(2).max(32),
  step: z.string().min(1).max(160),
  channel: z.enum(['GHE API', 'Harness API', 'Portal Autofill']),
  receipt: z.string().min(1).max(256),
  mode: z.enum(['live', 'dry-run']),
  recordedAt: z.string().min(1).max(64),
  clientOperationId: z.string().min(6).max(128).optional(),
});

const BatchPrRunSchema = z.object({
  id: z.string().min(1).max(128),
  recipeId: z.string().min(1).max(64),
  repos: z.array(z.string().min(2).max(32)).min(1).max(100),
  mode: z.enum(['live', 'dry-run']),
  prUrls: z.array(z.string().max(512)).max(100),
  commitShas: z.record(z.string(), z.string().regex(/^[a-f0-9]{40}$/i)).optional(),
  createdAt: z.string().min(1).max(64),
  clientOperationId: z.string().min(6).max(128).optional(),
});

const PersistedStateSchema = z.object({
  onboardingReceipts: z.array(OnboardingReceiptSchema).default([]),
  batchPrRuns: z.array(BatchPrRunSchema).default([]),
  agentCoreDispatches: z
    .array(
      z.object({
        id: z.string().min(1).max(128),
        dedupeKey: z.string().min(1).max(512),
        eventId: z.string().min(1).max(256).optional(),
        workerMode: z.enum(['pr-reviewer', 'kb-builder']),
        sessionId: z.string().min(1).max(256),
        jobId: z.string().min(1).max(256),
        status: z.enum(['queued', 'completed', 'failed']),
        payload: z.unknown(),
        createdAt: z.string().min(1).max(64),
        completedAt: z.string().min(1).max(64).optional(),
        error: z.string().max(4096).optional(),
      }),
    )
    .default([]),
  prReviewSummaries: z
    .array(
      z.object({
        id: z.string().min(1).max(128),
        jobId: z.string().min(1).max(256),
        appId: z.string().min(1).max(64),
        prNumber: z.number().int().positive(),
        headSha: z.string().min(1).max(128),
        verdict: z.string().min(1).max(128),
        reviewRound: z.number().int().min(1).max(20).optional(),
        riskTier: z.enum(['quick', 'standard', 'deep']).optional(),
        escalatedToHuman: z.boolean().optional(),
        findingDispositions: z
          .record(
            z.string().min(1).max(128),
            z.object({
              status: z.enum(['fixed', 'dismissed_fp', 'intentional', 'ignored']),
              reason: z.string().max(512).optional(),
              updatedBy: z.string().max(128).optional(),
              updatedAt: z.string().min(1).max(64),
            }),
          )
          .optional(),
        summary: z.unknown(),
        recordedAt: z.string().min(1).max(64),
      }),
    )
    .default([]),
  legacyMigratedAt: z.string().min(1).max(64).optional(),
});

const AgentKitRuleSchema = z.object({
  id: z.string().min(1),
  wp: z.string().min(1),
  severity: z.enum(['error', 'warn']),
  title: z.string().min(1),
  check: z.enum(['file_exists', 'forbidden_pattern']),
  target: z.string().optional(),
  filePattern: z.string().optional(),
  pattern: z.string().optional(),
  caseSensitive: z.boolean().optional(),
  remediation: z.string().min(1),
});

const AgentKitRulesFileSchema = z.object({
  version: z.string().min(1),
  rules: z.array(AgentKitRuleSchema),
});

const AgentKitManifestSchema = z.object({
  name: z.string().min(1),
  version: z.string().min(1),
  updatedAt: z.string().min(1),
  router: z.string().min(1).optional(),
  guardrails: z.string().min(1).optional(),
  schemas: z.record(z.string(), z.string()).optional(),
  playbooks: z.array(z.string().min(1)).optional(),
  principles: z.array(z.string().min(1)).optional(),
  workPackages: z.array(
    z.object({
      id: z.string().min(1),
      title: z.string().min(1),
      required: z.boolean(),
      summary: z.string().min(1),
    }),
  ),
  batchRecipes: z.array(
    z.object({
      id: z.string().min(1),
      title: z.string().min(1),
      targetPath: z.string().min(1),
      template: z.string().optional(),
      replacements: z
        .array(
          z.object({
            from: z.string(),
            to: z.string(),
            caseSensitive: z.boolean().optional(),
          }),
        )
        .optional(),
      description: z.string().min(1),
    }),
  ),
});

const GoldenMasterEvidenceSchema = z.object({
  buildFingerprintSha256: z.string().regex(/^[a-f0-9]{64}$/),
  sampleDatasetSha256: z.string().regex(/^[a-f0-9]{64}$/),
  legacyOutputSha256: z.string().regex(/^[a-f0-9]{64}$/),
  targetOutputSha256: z.string().regex(/^[a-f0-9]{64}$/),
  parityPassed: z.boolean(),
  comparatorVersion: z.string().optional(),
  verifiedAt: z.string().min(1),
});

const BaselineManifestSchema = z.object({
  wp: z.literal('WP-00'),
  appId: z
    .string()
    .regex(/^[A-Z0-9][A-Z0-9_-]{1,31}$/i)
    .optional(),
  appSlug: z.string().min(1).max(128).optional(),
  verificationLevel: z.enum(['snapshot_verified', 'golden_master_verified']).optional(),
  agentKitVersion: z.string().min(1),
  baselineSha256: z.string().regex(/^[a-f0-9]{64}$/),
  fileCount: z.number().int().positive(),
  files: z.record(z.string(), z.string().regex(/^[a-f0-9]{64}$/)),
  goldenMaster: GoldenMasterEvidenceSchema.optional(),
  gitCommit: z.string().nullable().optional(),
  createdAt: z.string().min(1),
});

export const GRAPH_NODES: GraphNode[] = [
  {
    id: 'APP-012',
    label: 'APP-012',
    subtitle: 'nav-valuation-batch',
    kind: 'app',
    wave: 'W1',
  },
  {
    id: 'APP-014',
    label: 'APP-014',
    subtitle: 'custody-recon-engine',
    kind: 'app',
    wave: 'W1',
  },
  {
    id: 'APP-022',
    label: 'APP-022',
    subtitle: 'reg-reporting-eod',
    kind: 'app',
    wave: 'W2',
  },
  {
    id: 'NAV_VALUATION_DTL',
    label: 'NAV_VALUATION_DTL',
    subtitle: 'Sybase Shared Core Table',
    kind: 'sybase_table',
    wave: 'W2',
    runtimeReadsPerDay: 42810,
  },
  {
    id: 'POSITION_LEDGER',
    label: 'POSITION_LEDGER',
    subtitle: 'Sybase Position Master',
    kind: 'sybase_table',
    wave: 'W2',
    runtimeReadsPerDay: 91200,
  },
  {
    id: 'AURORA_RDS_W2',
    label: 'Aurora RDS',
    subtitle: 'Wave W2 Target Cluster',
    kind: 'target_infra',
    wave: 'W2',
  },
  {
    id: 'AUTOSYS_EOD',
    label: 'AutoSys EOD',
    subtitle: '22:15-23:00 EST Window',
    kind: 'scheduler',
    wave: 'W1',
  },
];

export const GRAPH_EDGES: GraphEdge[] = [
  { from: 'APP-012', to: 'NAV_VALUATION_DTL', kind: 'extracted', label: 'writes MKT_VAL_BASE' },
  {
    from: 'APP-014',
    to: 'NAV_VALUATION_DTL',
    kind: 'runtime_audit',
    label: 'reads EOD snapshot',
  },
  { from: 'APP-022', to: 'NAV_VALUATION_DTL', kind: 'blast_radius', label: 'regulatory rollup' },
  { from: 'APP-014', to: 'POSITION_LEDGER', kind: 'runtime_audit', label: 'joins position key' },
  {
    from: 'NAV_VALUATION_DTL',
    to: 'AURORA_RDS_W2',
    kind: 'extracted',
    label: 'dual-write target',
  },
  { from: 'NAV_VALUATION_DTL', to: 'AUTOSYS_EOD', kind: 'blast_radius', label: 'SLA 22:30 EST' },
];

export const OPENWIKI_CLAIMS: GroundedClaim[] = [
  {
    id: 'CLM-012-1',
    appId: 'APP-012',
    summary:
      'Writes end-of-day base market value (MKT_VAL_BASE) at 22:15 EST before APP-014 reconciliation snapshot starts.',
    filePath: 'src/batch/eod_nav.pc',
    line: 142,
    sha256Short: '8f3a1c',
    status: 'fixture',
  },
  {
    id: 'CLM-012-2',
    appId: 'APP-012',
    summary:
      'Uses hardcoded legacy Solaris Sybase interfaces path; remediated by Batch PR recipe legacy-path-rewrite.',
    filePath: 'bin/run_nav.ksh',
    line: 19,
    sha256Short: '4d90e2',
    status: 'fixture',
  },
  {
    id: 'CLM-014-1',
    appId: 'APP-014',
    summary:
      'Reads NAV_VALUATION_DTL and POSITION_LEDGER via read-only Sybase cursor; blocked on W2 data-first lock.',
    filePath: 'src/recon/nav_reader.java',
    line: 88,
    sha256Short: '9c11b7',
    status: 'fixture',
  },
  {
    id: 'CLM-022-1',
    appId: 'APP-022',
    summary:
      'Generates SEC/Custody EOD regulatory report from NAV_VALUATION_DTL; requires 100% WP-00 numeric equivalence.',
    filePath: 'src/report/eod_export.py',
    line: 204,
    sha256Short: '2e77fa',
    status: 'fixture',
  },
];

interface AgentKitSnapshot {
  manifest: AgentKitManifest;
  rulesVersion: string;
  rules: AgentKitRule[];
}

function loadAgentKitSnapshotFromDisk(): AgentKitSnapshot {
  const manifestPath = resolve(AGENT_KIT_DIR, 'manifest.json');
  const rulesPath = resolve(AGENT_KIT_DIR, 'rules/work-packages.json');
  const manifest = AgentKitManifestSchema.parse(JSON.parse(readFileSync(manifestPath, 'utf8')));
  const rulesFile = AgentKitRulesFileSchema.parse(JSON.parse(readFileSync(rulesPath, 'utf8')));
  return {
    manifest,
    rulesVersion: rulesFile.version,
    rules: rulesFile.rules,
  };
}

let cachedAgentKit: AgentKitSnapshot | null = null;

function getAgentKitSnapshot(): AgentKitSnapshot {
  if (!cachedAgentKit) {
    cachedAgentKit = loadAgentKitSnapshotFromDisk();
  }
  return cachedAgentKit;
}

export function reloadAgentKitCache(): AgentKitSnapshot {
  const next = loadAgentKitSnapshotFromDisk();
  cachedAgentKit = next;
  return next;
}

interface LockMetadata {
  pid: number;
  createdAt: number;
  token: string;
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function parseLockMetadata(lockPath: string): LockMetadata | null {
  try {
    const raw = readFileSync(lockPath, 'utf8').trim();
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LockMetadata>;
    if (
      typeof parsed.pid === 'number' &&
      typeof parsed.createdAt === 'number' &&
      typeof parsed.token === 'string' &&
      parsed.token.length > 0
    ) {
      return { pid: parsed.pid, createdAt: parsed.createdAt, token: parsed.token };
    }
  } catch {
    // Malformed or partially written lockfile
  }
  return null;
}

export function acquireFileLock(lockPath: string): () => void {
  mkdirSync(dirname(lockPath), { recursive: true, mode: 0o700 });
  const token = `${process.pid}:${Date.now()}:${randomUUID()}`;

  for (let attempt = 0; attempt < LOCK_SPIN_ATTEMPTS; attempt++) {
    try {
      const fd = openSync(lockPath, 'wx', 0o600);
      let createdIno = 0;
      try {
        const payload = `${JSON.stringify({ pid: process.pid, createdAt: Date.now(), token })}\n`;
        writeSync(fd, payload, 0, 'utf8');
        fsyncSync(fd);
        createdIno = fstatSync(fd).ino;
      } finally {
        closeSync(fd);
      }

      let released = false;
      return () => {
        if (released) return;
        released = true;
        try {
          const curStat = lstatSync(lockPath);
          if (curStat.isSymbolicLink() || !curStat.isFile()) return;
          if (createdIno > 0 && curStat.ino !== createdIno) return;
          const meta = parseLockMetadata(lockPath);
          if (!meta || meta.token !== token) {
            return;
          }
          unlinkSync(lockPath);
        } catch {
          // Ignore already removed or rotated lock
        }
      };
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'EEXIST') throw err;
      try {
        const lockStat = lstatSync(lockPath);
        if (lockStat.isSymbolicLink()) {
          throw new Error(`Refusing to wait on symbolic link state lock: ${lockPath}`);
        }
        const ageMs = Date.now() - lockStat.mtimeMs;
        const meta = parseLockMetadata(lockPath);
        const ownerDead = meta ? !isProcessAlive(meta.pid) && ageMs > 250 : ageMs > LOCK_STALE_MS;
        if (ownerDead) {
          const verifyStat = lstatSync(lockPath);
          if (!verifyStat.isSymbolicLink() && verifyStat.ino === lockStat.ino) {
            unlinkSync(lockPath);
            continue;
          }
        }
      } catch (statErr) {
        if (statErr instanceof Error && statErr.message.includes('symbolic link')) {
          throw statErr;
        }
        continue;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, LOCK_WAIT_MS);
    }
  }
  throw new Error(`Timed out acquiring state lock: ${lockPath}`);
}

function readStateFileStrict(
  stateFile: string,
  opts: { quarantineOnCorrupt: boolean },
): PersistedState {
  let stat;
  try {
    stat = lstatSync(stateFile);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return { onboardingReceipts: [], batchPrRuns: [] };
    }
    throw err;
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error(`Refusing to read non-regular state file: ${stateFile}`);
  }
  if (stat.size > MAX_STATE_FILE_BYTES) {
    throw new Error(
      `State file "${stateFile}" exceeds ${MAX_STATE_FILE_BYTES} bytes safety limit (${stat.size} bytes).`,
    );
  }
  const raw = readFileSync(stateFile, 'utf8');
  try {
    const parsed = PersistedStateSchema.parse(JSON.parse(raw));
    return {
      onboardingReceipts: parsed.onboardingReceipts.slice(0, MAX_HISTORY_ITEMS),
      batchPrRuns: parsed.batchPrRuns.slice(0, MAX_HISTORY_ITEMS),
      agentCoreDispatches: parsed.agentCoreDispatches.slice(0, MAX_HISTORY_ITEMS),
      prReviewSummaries: parsed.prReviewSummaries.slice(0, MAX_HISTORY_ITEMS),
      legacyMigratedAt: parsed.legacyMigratedAt,
    };
  } catch (err) {
    const parseReason = err instanceof Error ? err.message : String(err);
    if (!opts.quarantineOnCorrupt) {
      throw new Error(`Corrupted state file "${stateFile}": ${parseReason}`, { cause: err });
    }
    const backupPath = `${stateFile}.corrupt.${Date.now()}-${randomUUID().slice(0, 8)}`;
    try {
      renameSync(stateFile, backupPath);
    } catch (quarantineErr) {
      throw new Error(
        `Corrupted state file "${stateFile}" could not be quarantined (${quarantineErr instanceof Error ? quarantineErr.message : String(quarantineErr)}); failing closed to prevent data loss.`,
        { cause: quarantineErr },
      );
    }
    if (existsSync(stateFile) || !existsSync(backupPath)) {
      throw new Error(
        `Quarantine verification failed for corrupted state file "${stateFile}"; failing closed.`,
      );
    }
    console.warn(
      `[factory-server] Quarantined corrupted state file ${stateFile} → ${backupPath}: ${parseReason}`,
    );
    return { onboardingReceipts: [], batchPrRuns: [] };
  }
}

function writeStateAtomically(stateFile: string, state: PersistedState): void {
  const dir = dirname(stateFile);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    const existingStat = lstatSync(stateFile);
    if (existingStat.isSymbolicLink() || !existingStat.isFile()) {
      throw new Error(`Refusing to overwrite symlink or non-regular state file: ${stateFile}`);
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw err;
    }
  }

  const tmpPath = `${stateFile}.${process.pid}.${randomUUID()}.tmp`;
  const serialized = `${JSON.stringify(state, null, 2)}\n`;
  let fd: number | null = null;
  try {
    fd = openSync(tmpPath, 'wx', 0o600);
    writeSync(fd, serialized, 0, 'utf8');
    fsyncSync(fd);
    closeSync(fd);
    fd = null;
    renameSync(tmpPath, stateFile);
  } catch (err) {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // ignore close error
      }
    }
    try {
      if (existsSync(tmpPath)) unlinkSync(tmpPath);
    } catch {
      // ignore unlink error
    }
    throw err;
  }
}

function mergeStatesById(primary: PersistedState, legacy: PersistedState): PersistedState {
  const receiptById = new Map<string, OnboardingReceipt>();
  for (const r of primary.onboardingReceipts) {
    receiptById.set(r.id, r);
  }
  for (const r of legacy.onboardingReceipts) {
    const existing = receiptById.get(r.id);
    if (!existing) {
      receiptById.set(r.id, r);
    } else if (existing.appId !== r.appId || existing.receipt !== r.receipt) {
      throw new StateConflictError(
        `Legacy state migration conflict on onboarding receipt ID "${r.id}".`,
      );
    }
  }

  const runById = new Map<string, BatchPrRun>();
  for (const b of primary.batchPrRuns) {
    runById.set(b.id, b);
  }
  for (const b of legacy.batchPrRuns) {
    const existing = runById.get(b.id);
    if (!existing) {
      runById.set(b.id, b);
    } else if (existing.recipeId !== b.recipeId || existing.mode !== b.mode) {
      throw new StateConflictError(`Legacy state migration conflict on batch PR run ID "${b.id}".`);
    }
  }

  const onboardingReceipts = [...receiptById.values()]
    .sort((a, b) => compareCodeUnits(b.recordedAt, a.recordedAt))
    .slice(0, MAX_HISTORY_ITEMS);
  const batchPrRuns = [...runById.values()]
    .sort((a, b) => compareCodeUnits(b.createdAt, a.createdAt))
    .slice(0, MAX_HISTORY_ITEMS);

  return {
    onboardingReceipts,
    batchPrRuns,
    agentCoreDispatches: primary.agentCoreDispatches ?? [],
    prReviewSummaries: primary.prReviewSummaries ?? [],
    legacyMigratedAt: primary.legacyMigratedAt ?? new Date().toISOString(),
  };
}

function verifyMigratedStateIntegrity(expected: PersistedState, persisted: PersistedState): void {
  if (
    persisted.onboardingReceipts.length !== expected.onboardingReceipts.length ||
    persisted.batchPrRuns.length !== expected.batchPrRuns.length
  ) {
    throw new Error('Migrated state record count verification failed.');
  }
  for (let i = 0; i < expected.onboardingReceipts.length; i++) {
    if (persisted.onboardingReceipts[i]?.id !== expected.onboardingReceipts[i]?.id) {
      throw new Error('Migrated onboarding receipt ID verification failed.');
    }
  }
  for (let i = 0; i < expected.batchPrRuns.length; i++) {
    if (persisted.batchPrRuns[i]?.id !== expected.batchPrRuns[i]?.id) {
      throw new Error('Migrated batch PR run ID verification failed.');
    }
  }
}

function loadOrMigrateStateUnlocked(stateFile: string): PersistedState {
  const legacyFile = resolveLegacyStateFilePath();
  const stateExists = existsSync(stateFile);
  const legacyExists = Boolean(legacyFile && legacyFile !== stateFile && existsSync(legacyFile));

  if (stateExists) {
    let current: PersistedState;
    try {
      current = readStateFileStrict(stateFile, { quarantineOnCorrupt: false });
    } catch {
      const releaseLock = acquireFileLock(`${stateFile}.lock`);
      try {
        current = readStateFileStrict(stateFile, { quarantineOnCorrupt: true });
      } finally {
        releaseLock();
      }
    }
    if (!legacyExists || current.legacyMigratedAt) {
      return current;
    }
  }

  if (!legacyExists) {
    return { onboardingReceipts: [], batchPrRuns: [] };
  }

  const releaseLock = acquireFileLock(`${stateFile}.lock`);
  try {
    const legacyState = readStateFileStrict(legacyFile!, { quarantineOnCorrupt: false });
    const current = existsSync(stateFile)
      ? readStateFileStrict(stateFile, { quarantineOnCorrupt: true })
      : { onboardingReceipts: [], batchPrRuns: [] };

    if (current.legacyMigratedAt && existsSync(stateFile)) {
      return current;
    }

    const merged = mergeStatesById(current, legacyState);
    writeStateAtomically(stateFile, merged);
    const verified = readStateFileStrict(stateFile, { quarantineOnCorrupt: false });
    verifyMigratedStateIntegrity(merged, verified);
    return verified;
  } finally {
    releaseLock();
  }
}

function ensureFreshState(): PersistedState {
  const targetPath = resolveStateFilePath();
  return loadOrMigrateStateUnlocked(targetPath);
}

function mutatePersistedState<T>(mutator: (draft: PersistedState) => T): T {
  const stateFile = resolveStateFilePath();
  const legacyFile = resolveLegacyStateFilePath();
  const releaseLock = acquireFileLock(`${stateFile}.lock`);
  try {
    let current = existsSync(stateFile)
      ? readStateFileStrict(stateFile, { quarantineOnCorrupt: true })
      : { onboardingReceipts: [], batchPrRuns: [] };

    if (
      legacyFile &&
      legacyFile !== stateFile &&
      existsSync(legacyFile) &&
      !current.legacyMigratedAt
    ) {
      const legacyState = readStateFileStrict(legacyFile, { quarantineOnCorrupt: false });
      current = mergeStatesById(current, legacyState);
    }

    const next: PersistedState = {
      onboardingReceipts: [...current.onboardingReceipts],
      batchPrRuns: [...current.batchPrRuns],
      agentCoreDispatches: [...(current.agentCoreDispatches ?? [])],
      prReviewSummaries: [...(current.prReviewSummaries ?? [])],
      ...(current.legacyMigratedAt ? { legacyMigratedAt: current.legacyMigratedAt } : {}),
    };
    const result = mutator(next);
    next.onboardingReceipts = next.onboardingReceipts.slice(0, MAX_HISTORY_ITEMS);
    next.batchPrRuns = next.batchPrRuns.slice(0, MAX_HISTORY_ITEMS);
    next.agentCoreDispatches = (next.agentCoreDispatches ?? []).slice(0, MAX_HISTORY_ITEMS);
    next.prReviewSummaries = (next.prReviewSummaries ?? []).slice(0, MAX_HISTORY_ITEMS);
    writeStateAtomically(stateFile, next);
    return result;
  } finally {
    releaseLock();
  }
}

export function loadAgentKitManifest(): AgentKitManifest {
  return getAgentKitSnapshot().manifest;
}

export function loadAgentKitRules(wp?: string): { version: string; rules: AgentKitRule[] } {
  const snapshot = getAgentKitSnapshot();
  if (!wp) {
    return { version: snapshot.rulesVersion, rules: snapshot.rules };
  }
  const normalized = wp.trim().toUpperCase();
  return {
    version: snapshot.rulesVersion,
    rules: snapshot.rules.filter((r) => r.wp.toUpperCase() === normalized),
  };
}

export function loadAgentKitPlaybook(id?: string): {
  version: string;
  available: string[];
  playbook?: { id: string; content: string };
  error?: string;
} {
  const manifest = getAgentKitSnapshot().manifest;
  const available = manifest.playbooks ?? [];
  if (!id) {
    return { version: manifest.version, available };
  }
  const normalized = id.trim().toLowerCase();
  if (!available.includes(normalized)) {
    return {
      version: manifest.version,
      available,
      error: `Unknown playbook "${id}". Choose one of: ${available.join(', ')}`,
    };
  }
  const filePath = resolve(AGENT_KIT_DIR, 'playbooks', `${normalized}.md`);
  return {
    version: manifest.version,
    available,
    playbook: {
      id: normalized,
      content: readFileSync(filePath, 'utf8'),
    },
  };
}

export function loadAgentKitPrinciples(ids?: string[]): {
  version: string;
  available: string[];
  principles?: Array<{ id: string; content: string }>;
  unknownIds?: string[];
} {
  const manifest = getAgentKitSnapshot().manifest;
  const available = manifest.principles ?? [];
  if (!ids || ids.length === 0) {
    return { version: manifest.version, available };
  }
  const principles: Array<{ id: string; content: string }> = [];
  const unknownIds: string[] = [];
  for (const rawId of ids) {
    const normalized = rawId.trim().toLowerCase();
    if (!available.includes(normalized)) {
      unknownIds.push(rawId);
      continue;
    }
    const filePath = resolve(AGENT_KIT_DIR, 'principles', `${normalized}.md`);
    principles.push({
      id: normalized,
      content: readFileSync(filePath, 'utf8'),
    });
  }
  return {
    version: manifest.version,
    available,
    principles,
    ...(unknownIds.length > 0 ? { unknownIds } : {}),
  };
}

const GraphNodeSchema = z.object({
  id: z.string().min(1).max(128),
  label: z.string().min(1).max(128),
  subtitle: z.string().max(256).default(''),
  kind: z.enum([
    'app',
    'sybase_table',
    'target_infra',
    'scheduler',
    'program',
    'procedure',
    'view',
    'trigger',
  ]),
  wave: z.string().max(32).default('W?'),
  runtimeReadsPerDay: z.number().nonnegative().optional(),
});

const GraphEdgeSchema = z.object({
  from: z.string().min(1).max(128),
  to: z.string().min(1).max(128),
  kind: z.enum(['extracted', 'runtime_audit', 'blast_radius']),
  label: z.string().max(256).default(''),
  ops: z.array(z.enum(['READ', 'WRITE', 'CALL', 'TRIGGER', 'INCLUDE'])).optional(),
  statementCount: z.number().int().nonnegative().optional(),
  evidenceCount: z.number().int().nonnegative().optional(),
  evidenceIds: z.array(z.string().min(1).max(128)).optional(),
  condition: z.string().max(128).optional(),
  resolutionStatus: z.enum(['resolved', 'candidate', 'unknown', 'unverifiable']).optional(),
});

const GroundedClaimSchema = z.object({
  id: z.string().min(1).max(128),
  appId: z.string().min(1).max(128),
  summary: z.string().min(1).max(1024),
  filePath: z.string().min(1).max(512),
  line: z.number().int().positive(),
  sha256: z
    .string()
    .regex(/^[a-f0-9]{64}$/i)
    .optional(),
  sha256Short: z.string().min(1).max(64),
  status: z.enum(['fresh', 'stale', 'fixture', 'unverified']).default('unverified'),
  verified: z.boolean().optional(),
  evidenceSource: z.enum(['local_repo_sha256', 'reference_fixture']).optional(),
});

const FactEvidenceRecordSchema = z.object({
  id: z.string().min(1).max(128),
  from: z.string().min(1).max(128),
  to: z.string().min(1).max(128),
  op: z.enum(['READ', 'WRITE', 'CALL', 'TRIGGER', 'INCLUDE']),
  filePath: z.string().min(1).max(512),
  lineStart: z.number().int().positive(),
  lineEnd: z.number().int().positive(),
  byteStart: z.number().int().nonnegative().optional(),
  byteEnd: z.number().int().nonnegative().optional(),
  sha256: z
    .string()
    .regex(/^[a-f0-9]{64}$/i)
    .optional(),
  copyChain: z
    .array(
      z.object({
        member: z.string().min(1).max(128),
        filePath: z.string().max(512).optional(),
        line: z.number().int().positive().optional(),
      }),
    )
    .optional(),
  sourceKind: z.enum(['build_evidence', 'static_analysis', 'runtime_observation', 'human_review']),
  detail: z.string().max(512).optional(),
});

const PublishedKnowledgeSnapshotSchema = z.object({
  snapshotId: z.string().min(1).max(128),
  publishedAt: z.string().min(1).max(64),
  nodes: z.array(GraphNodeSchema),
  edges: z.array(GraphEdgeSchema),
  claims: z.array(GroundedClaimSchema).default([]),
  evidence: z.array(FactEvidenceRecordSchema).default([]),
});

export const FIXTURE_EVIDENCE: FactEvidenceRecord[] = [
  {
    id: 'ev-012-nav-1',
    from: 'APP-012',
    to: 'NAV_VALUATION_DTL',
    op: 'WRITE',
    filePath: 'src/batch/eod_nav.pc',
    lineStart: 142,
    lineEnd: 158,
    sourceKind: 'static_analysis',
    detail: 'UPDATE NAV_VALUATION_DTL SET MKT_VAL_BASE = :WS-VAL',
  },
  {
    id: 'ev-014-nav-1',
    from: 'APP-014',
    to: 'NAV_VALUATION_DTL',
    op: 'READ',
    filePath: 'src/recon/nav_reader.java',
    lineStart: 88,
    lineEnd: 102,
    sourceKind: 'runtime_observation',
    detail: 'MDA audit: 42,810 reads/day on NAV_VALUATION_DTL',
  },
];

export function resolveKnowledgeSnapshotFilePath(): string | null {
  const override = process.env.FACTORY_KNOWLEDGE_SNAPSHOT_FILE?.trim();
  if (override) {
    return resolve(override);
  }
  return null;
}

export function getPublishedKnowledgeSnapshot(): PublishedKnowledgeSnapshot {
  const snapshotPath = resolveKnowledgeSnapshotFilePath();
  if (snapshotPath && existsSync(snapshotPath)) {
    const stat = lstatSync(snapshotPath);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_STATE_FILE_BYTES) {
      throw new Error(`Invalid knowledge snapshot file at ${snapshotPath}`);
    }
    const raw = JSON.parse(readFileSync(snapshotPath, 'utf8'));
    const parsed = PublishedKnowledgeSnapshotSchema.parse(raw);
    return {
      snapshotId: parsed.snapshotId,
      publishedAt: parsed.publishedAt,
      source: 'published_snapshot',
      nodes: parsed.nodes,
      edges: parsed.edges,
      claims: parsed.claims,
      evidence: parsed.evidence,
    };
  }

  const ledgerSnapshot = getLatestLedgerSnapshot();
  if (ledgerSnapshot) {
    return ledgerSnapshot;
  }

  return {
    snapshotId: 'fixture-default',
    publishedAt: '1970-01-01T00:00:00.000Z',
    source: 'reference_fixture',
    nodes: GRAPH_NODES,
    edges: GRAPH_EDGES,
    claims: OPENWIKI_CLAIMS,
    evidence: FIXTURE_EVIDENCE,
  };
}

export function getGraphSnapshot() {
  const snapshot = getPublishedKnowledgeSnapshot();
  return {
    snapshotId: snapshot.snapshotId,
    publishedAt: snapshot.publishedAt,
    source: snapshot.source,
    nodes: snapshot.nodes,
    edges: snapshot.edges,
  };
}

export function listFactEvidence(opts?: {
  node?: string;
  from?: string;
  to?: string;
  evidenceId?: string;
  limit?: number;
  offset?: number;
}) {
  const ledgerEvidence = resolveKnowledgeSnapshotFilePath() ? null : listLedgerEvidence(opts);
  if (ledgerEvidence) {
    return ledgerEvidence;
  }
  const snapshot = getPublishedKnowledgeSnapshot();
  const nodeNorm = opts?.node?.trim().toUpperCase();
  const fromNorm = opts?.from?.trim().toUpperCase();
  const toNorm = opts?.to?.trim().toUpperCase();
  const idNorm = opts?.evidenceId?.trim();

  const filtered = snapshot.evidence.filter((item) => {
    if (nodeNorm && item.from.toUpperCase() !== nodeNorm && item.to.toUpperCase() !== nodeNorm)
      return false;
    if (idNorm && item.id !== idNorm) return false;
    if (fromNorm && item.from.toUpperCase() !== fromNorm) return false;
    if (toNorm && item.to.toUpperCase() !== toNorm) return false;
    return true;
  });

  const offset = Math.max(0, opts?.offset ?? 0);
  const limit = Math.min(200, Math.max(1, opts?.limit ?? 50));

  return {
    snapshotId: snapshot.snapshotId,
    publishedAt: snapshot.publishedAt,
    source: snapshot.source,
    total: filtered.length,
    items: filtered.slice(offset, offset + limit),
  };
}

export function getKnowledgeIndex(appId: string) {
  const normalized = appId.trim().toUpperCase();
  const snapshotFile = resolveKnowledgeSnapshotFilePath();
  if (!snapshotFile || !existsSync(snapshotFile)) {
    const index = getLedgerWikiIndex(normalized);
    if (index) return index;
    const wiki = getPublishedWiki(normalized);
    if (wiki) {
      const claims = wiki.claims.map((c) => ({
        id: c.id, appId: normalized, summary: c.detail || `${c.from} ${c.op} ${c.to}`,
        filePath: c.filePath, line: c.lineStart, sha256: c.sha256, sha256Short: c.sha256.slice(0, 12),
        status: 'unverified' as const, verified: false, evidenceSource: 'scan_bundle_sha256' as const,
      }));
      return {
        appId: normalized, snapshotId: wiki.bundleSha256 ?? wiki.commitSha, publishedAt: wiki.publishedAt,
        source: 'published_snapshot' as const, evidenceMode: 'published_snapshot' as const,
        okfVersion: '0.2', indexPath: `migration-knowledge/${normalized}/openwiki/index.md`, claimCount: claims.length, claims,
      };
    }
  }
  const snapshot = getPublishedKnowledgeSnapshot();
  const claims = snapshot.claims
    .filter((c) => c.appId.toUpperCase() === normalized)
    .map((claim) => {
      const expectedFullSha =
        typeof claim.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(claim.sha256)
          ? claim.sha256.toLowerCase()
          : null;

      if (!expectedFullSha) {
        return {
          ...claim,
          status: claim.status === 'fixture' ? ('fixture' as const) : claim.status,
          verified: Boolean(claim.verified),
          evidenceSource: claim.evidenceSource ?? ('reference_fixture' as const),
        };
      }

      const candidatePath = resolve(REPO_ROOT, claim.filePath);
      const relToRepo = relative(REPO_ROOT, candidatePath);
      const withinRepo =
        Boolean(relToRepo) && !relToRepo.startsWith('..') && !isAbsolute(relToRepo);

      if (withinRepo && existsSync(candidatePath)) {
        try {
          const stat = lstatSync(candidatePath);
          if (stat.isFile() && !stat.isSymbolicLink() && stat.size <= 512 * 1024) {
            const fullDigest = createHash('sha256')
              .update(readFileSync(candidatePath))
              .digest('hex');
            const matches = fullDigest === expectedFullSha;
            return {
              ...claim,
              sha256: expectedFullSha,
              sha256Short: fullDigest.slice(0, 12),
              status: matches ? ('fresh' as const) : ('stale' as const),
              verified: matches,
              evidenceSource: 'local_repo_sha256' as const,
            };
          }
        } catch {
          // Fall through to unverified status when source file cannot be read
        }
      }
      return {
        ...claim,
        sha256: expectedFullSha,
        sha256Short: expectedFullSha.slice(0, 12),
        status: 'unverified' as const,
        verified: false,
        evidenceSource: 'local_repo_sha256' as const,
      };
    });

  return {
    snapshotId: snapshot.snapshotId,
    publishedAt: snapshot.publishedAt,
    source: snapshot.source,
    appId: normalized,
    okfVersion: '0.2',
    indexPath: `migration-knowledge/${normalized}/openwiki/index.md`,
    claimCount: claims.length,
    evidenceMode:
      snapshot.source === 'published_snapshot'
        ? claims.length > 0 && claims.every((c) => c.verified)
          ? ('verified' as const)
          : ('published_snapshot' as const)
        : claims.every((c) => c.verified) && claims.length > 0
          ? ('verified' as const)
          : ('reference_fixture' as const),
    claims,
  };
}

export { getPublishedWiki, recordPublishedWiki } from './ledger.ts';
export function getGraphImpact(nodeId: string, snapshot = getPublishedKnowledgeSnapshot()) {
  return graphImpact(nodeId, snapshot);
}

export function getDbDependencies(appId?: string) {
  return databaseImpact(getPublishedKnowledgeSnapshot(), appId);
}

function resolveContainedBaselineExclude(root: string, relItem: string): string | null {
  const resolvedRoot = resolve(root);
  let realRoot: string;
  try {
    realRoot = realpathSync(resolvedRoot);
  } catch {
    return null;
  }
  const candidate = resolve(resolvedRoot, relItem);
  const relLogical = relative(resolvedRoot, candidate);
  if (relLogical.startsWith('..') || isAbsolute(relLogical)) {
    return null;
  }
  if (existsSync(candidate)) {
    try {
      const st = lstatSync(candidate);
      if (st.isSymbolicLink()) return null;
      const realCandidate = realpathSync(candidate);
      const relReal = relative(realRoot, realCandidate);
      if (relReal.startsWith('..') || isAbsolute(relReal)) return null;
    } catch {
      return null;
    }
  }
  return candidate;
}

function loadBaselineExcludePaths(root: string): Set<string> {
  const excluded = new Set<string>();
  const relKit = relative(root, AGENT_KIT_DIR);
  if (!relKit.startsWith('..') && !isAbsolute(relKit)) {
    excluded.add(AGENT_KIT_DIR);
  }
  const configPath = join(root, '.factory', 'verify-config.json');
  if (existsSync(configPath)) {
    try {
      const stat = lstatSync(configPath);
      if (stat.isFile() && !stat.isSymbolicLink() && stat.size < 64 * 1024) {
        const parsed = JSON.parse(readFileSync(configPath, 'utf8')) as { exclude?: unknown };
        if (Array.isArray(parsed.exclude)) {
          for (const item of parsed.exclude) {
            if (typeof item === 'string' && item.trim()) {
              const resolved = resolveContainedBaselineExclude(root, item.trim());
              if (resolved) excluded.add(resolved);
            }
          }
        }
      }
    } catch {
      // Ignore optional verify-config parse issues
    }
  }
  return excluded;
}

function hashRegularFileSha256(filePath: string): string {
  const fd = openSync(filePath, 'r');
  try {
    const hash = createHash('sha256');
    const chunk = Buffer.allocUnsafe(HASH_CHUNK_BYTES);
    let bytesRead = 0;
    while ((bytesRead = readSync(fd, chunk, 0, chunk.length, null)) > 0) {
      hash.update(chunk.subarray(0, bytesRead));
    }
    return hash.digest('hex');
  } finally {
    closeSync(fd);
  }
}

function walkBaselineRegularFiles(
  root: string,
  excludedAbsDirs: Set<string>,
): { files: Array<{ abs: string; rel: string; size: number }>; ok: boolean } {
  const files: Array<{ abs: string; rel: string; size: number }> = [];
  let ok = true;

  const visit = (dir: string) => {
    let entries: string[];
    try {
      entries = readdirSync(dir).sort(compareCodeUnits);
    } catch {
      ok = false;
      return;
    }
    for (const entry of entries) {
      if (!ok) return;
      if (DEFAULT_IGNORED_DIRS.has(entry)) continue;
      const full = join(dir, entry);
      if (excludedAbsDirs.has(full)) continue;

      let stat;
      try {
        stat = lstatSync(full);
      } catch {
        ok = false;
        return;
      }
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) {
        visit(full);
      } else if (stat.isFile()) {
        if (stat.size > MAX_HASH_FILE_BYTES) {
          ok = false;
          return;
        }
        files.push({
          abs: full,
          rel: relative(root, full).split('\\').join('/'),
          size: stat.size,
        });
      }
    }
  };

  visit(root);
  files.sort((a, b) => compareCodeUnits(a.rel, b.rel));
  return { files, ok };
}

function verifyLocalWp00Baseline(appId: string): {
  status: 'golden_master_verified' | 'snapshot_verified' | 'drifted' | 'pending_golden_master';
  snapshotVerified: boolean;
  goldenMasterVerified: boolean;
  baselineSha256: string | null;
  verifiedAt: string | null;
} {
  const baselineRoot = process.env.FACTORY_BASELINE_DIR
    ? resolve(process.env.FACTORY_BASELINE_DIR)
    : REPO_ROOT;
  const candidatePaths = [
    resolve(baselineRoot, '.factory', `wp00-baseline.${appId.toLowerCase()}.json`),
    resolve(baselineRoot, '.factory', 'wp00-baseline.json'),
  ];

  for (const manifestPath of candidatePaths) {
    if (!existsSync(manifestPath)) continue;
    try {
      const stat = lstatSync(manifestPath);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_BASELINE_MANIFEST_BYTES) {
        return {
          status: 'drifted',
          snapshotVerified: false,
          goldenMasterVerified: false,
          baselineSha256: null,
          verifiedAt: null,
        };
      }
      const parsed = BaselineManifestSchema.parse(JSON.parse(readFileSync(manifestPath, 'utf8')));
      // Require explicit appId binding — never allow an unbound or foreign app baseline to endorse another app.
      if (!parsed.appId || parsed.appId.toUpperCase() !== appId) {
        continue;
      }

      const manifestFileCount = Object.keys(parsed.files).length;
      if (parsed.fileCount <= 0 || manifestFileCount !== parsed.fileCount) {
        return {
          status: 'drifted',
          snapshotVerified: false,
          goldenMasterVerified: false,
          baselineSha256: parsed.baselineSha256,
          verifiedAt: parsed.createdAt,
        };
      }

      const excludedDirs = loadBaselineExcludePaths(baselineRoot);
      const walked = walkBaselineRegularFiles(baselineRoot, excludedDirs);
      if (!walked.ok || walked.files.length !== parsed.fileCount) {
        return {
          status: 'drifted',
          snapshotVerified: false,
          goldenMasterVerified: false,
          baselineSha256: parsed.baselineSha256,
          verifiedAt: parsed.createdAt,
        };
      }

      const aggregate = createHash('sha256');
      let allMatch = true;

      for (const { abs, rel } of walked.files) {
        if (!Object.prototype.hasOwnProperty.call(parsed.files, rel)) {
          allMatch = false;
          break;
        }
        const expectedHex = parsed.files[rel];
        const actualHex = hashRegularFileSha256(abs);
        if (actualHex !== expectedHex) {
          allMatch = false;
          break;
        }
        aggregate.update(`${rel}\0${actualHex}\n`);
      }

      if (allMatch && aggregate.digest('hex') === parsed.baselineSha256) {
        const goldenMasterVerified = verifyGoldenMasterEvidenceContent(parsed.goldenMaster).ok;
        return {
          status: goldenMasterVerified ? 'golden_master_verified' : 'snapshot_verified',
          snapshotVerified: true,
          goldenMasterVerified,
          baselineSha256: parsed.baselineSha256,
          verifiedAt: parsed.goldenMaster?.verifiedAt ?? parsed.createdAt,
        };
      }
      return {
        status: 'drifted',
        snapshotVerified: false,
        goldenMasterVerified: false,
        baselineSha256: parsed.baselineSha256,
        verifiedAt: parsed.createdAt,
      };
    } catch {
      return {
        status: 'drifted',
        snapshotVerified: false,
        goldenMasterVerified: false,
        baselineSha256: null,
        verifiedAt: null,
      };
    }
  }

  return {
    status: 'pending_golden_master',
    snapshotVerified: false,
    goldenMasterVerified: false,
    baselineSha256: null,
    verifiedAt: null,
  };
}

export function getPrEvidenceContext(appId: string) {
  const normalized = appId.trim().toUpperCase();
  const state = ensureFreshState();
  const receipts = state.onboardingReceipts.filter((r) => r.appId === normalized).slice(0, 50);
  const batchRuns = state.batchPrRuns.filter((r) => r.repos.includes(normalized)).slice(0, 50);
  const baseline = verifyLocalWp00Baseline(normalized);

  return {
    appId: normalized,
    wp00BaselineStatus: baseline.status,
    wp00SnapshotVerified: baseline.snapshotVerified,
    wp00GoldenMasterVerified: baseline.goldenMasterVerified,
    wp00ReleaseGateReady: baseline.goldenMasterVerified,
    wp00BaselineSha256: baseline.baselineSha256,
    wp00VerifiedAt: baseline.verifiedAt,
    onboardingReceipts: receipts,
    recentBatchPrRuns: batchRuns,
  };
}

export function listOnboardingReceipts(opts?: {
  limit?: number;
  offset?: number;
  appId?: string;
}): OnboardingReceipt[] {
  const state = ensureFreshState();
  const filtered = opts?.appId
    ? state.onboardingReceipts.filter((r) => r.appId === opts.appId!.trim().toUpperCase())
    : state.onboardingReceipts;
  const offset = Math.max(0, opts?.offset ?? 0);
  const limit = Math.min(MAX_HISTORY_ITEMS, Math.max(1, opts?.limit ?? 100));
  return filtered.slice(offset, offset + limit);
}

export function recordOnboardingReceiptWithStatus(
  input: Omit<OnboardingReceipt, 'id' | 'recordedAt'>,
): { record: OnboardingReceipt; created: boolean } {
  return mutatePersistedState((draft) => {
    if (input.clientOperationId) {
      const existing = draft.onboardingReceipts.find(
        (r) => r.clientOperationId === input.clientOperationId,
      );
      if (existing) {
        if (
          existing.appId !== input.appId ||
          existing.channel !== input.channel ||
          existing.receipt !== input.receipt ||
          existing.mode !== input.mode ||
          existing.step !== input.step
        ) {
          throw new StateConflictError(
            `clientOperationId "${input.clientOperationId}" was already recorded with a different onboarding receipt payload.`,
          );
        }
        return { record: existing, created: false };
      }
    }

    const item: OnboardingReceipt = {
      ...input,
      id: `rcpt_${randomUUID()}`,
      recordedAt: new Date().toISOString(),
    };
    draft.onboardingReceipts.unshift(item);
    return { record: item, created: true };
  });
}

export function listBatchPrRuns(opts?: {
  limit?: number;
  offset?: number;
  appId?: string;
}): BatchPrRun[] {
  const state = ensureFreshState();
  const filtered = opts?.appId
    ? state.batchPrRuns.filter((r) => r.repos.includes(opts.appId!.trim().toUpperCase()))
    : state.batchPrRuns;
  const offset = Math.max(0, opts?.offset ?? 0);
  const limit = Math.min(MAX_HISTORY_ITEMS, Math.max(1, opts?.limit ?? 100));
  return filtered.slice(offset, offset + limit);
}

function arraysEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function recordsEqual(
  a: Record<string, string> | undefined,
  b: Record<string, string> | undefined,
): boolean {
  const aEntries = Object.entries(a ?? {}).sort(([keyA], [keyB]) => compareCodeUnits(keyA, keyB));
  const bEntries = Object.entries(b ?? {}).sort(([keyA], [keyB]) => compareCodeUnits(keyA, keyB));
  if (aEntries.length !== bEntries.length) return false;
  for (let i = 0; i < aEntries.length; i++) {
    const [aKey, aValue] = aEntries[i]!;
    const [bKey, bValue] = bEntries[i]!;
    if (aKey !== bKey || aValue !== bValue) return false;
  }
  return true;
}

export function recordBatchPrRunWithStatus(input: Omit<BatchPrRun, 'id' | 'createdAt'>): {
  record: BatchPrRun;
  created: boolean;
} {
  return mutatePersistedState((draft) => {
    if (input.clientOperationId) {
      const existing = draft.batchPrRuns.find(
        (r) => r.clientOperationId === input.clientOperationId,
      );
      if (existing) {
        if (
          existing.recipeId !== input.recipeId ||
          existing.mode !== input.mode ||
          !arraysEqual(existing.repos, input.repos) ||
          !arraysEqual(existing.prUrls, input.prUrls) ||
          !recordsEqual(existing.commitShas, input.commitShas)
        ) {
          throw new StateConflictError(
            `clientOperationId "${input.clientOperationId}" was already recorded with a different batch PR run payload.`,
          );
        }
        return { record: existing, created: false };
      }
    }

    const item: BatchPrRun = {
      ...input,
      id: `batch_${randomUUID()}`,
      createdAt: new Date().toISOString(),
    };
    draft.batchPrRuns.unshift(item);
    return { record: item, created: true };
  });
}

export function listAgentCoreDispatches(opts?: {
  limit?: number;
  offset?: number;
  workerMode?: AgentCoreDispatch['workerMode'];
}): AgentCoreDispatch[] {
  const state = ensureFreshState();
  const rows = (state.agentCoreDispatches ?? []).filter((row) =>
    opts?.workerMode ? row.workerMode === opts.workerMode : true,
  );
  const offset = Math.max(0, opts?.offset ?? 0);
  const limit = Math.min(MAX_HISTORY_ITEMS, Math.max(1, opts?.limit ?? 100));
  return rows.slice(offset, offset + limit);
}

export function recordAgentCoreDispatchWithStatus(input: Omit<AgentCoreDispatch, 'id'>): {
  record: AgentCoreDispatch;
  created: boolean;
} {
  return mutatePersistedState((draft) => {
    const rows = draft.agentCoreDispatches ?? (draft.agentCoreDispatches = []);
    const existing = rows.find((row) => row.dedupeKey === input.dedupeKey);
    if (existing) {
      if (existing.jobId !== input.jobId || existing.workerMode !== input.workerMode) {
        throw new StateConflictError(
          `AgentCore dedupe key "${input.dedupeKey}" was already recorded for a different job.`,
        );
      }
      const staleQueued =
        existing.status === 'queued' &&
        Number.isFinite(Date.parse(existing.createdAt)) &&
        Date.now() - Date.parse(existing.createdAt) > 15 * 60_000;
      if (existing.status === 'failed' || staleQueued) {
        existing.sessionId = input.sessionId;
        existing.payload = input.payload;
        existing.status = 'queued';
        existing.createdAt = input.createdAt;
        existing.completedAt = undefined;
        existing.error = undefined;
        return { record: existing, created: true };
      }
      return { record: existing, created: false };
    }
    const record: AgentCoreDispatch = { ...input, id: `agentcore_${randomUUID()}` };
    rows.unshift(record);
    return { record, created: true };
  });
}

export function updateAgentCoreDispatch(
  id: string,
  update: Pick<AgentCoreDispatch, 'status'> &
    Partial<Pick<AgentCoreDispatch, 'completedAt' | 'error'>>,
): AgentCoreDispatch {
  return mutatePersistedState((draft) => {
    const record = (draft.agentCoreDispatches ?? []).find((row) => row.id === id);
    if (!record) throw new Error(`AgentCore dispatch "${id}" was not found.`);
    record.status = update.status;
    if (update.completedAt) record.completedAt = update.completedAt;
    if (update.error) record.error = update.error;
    return record;
  });
}

export function listPrReviewSummaries(opts?: {
  limit?: number;
  offset?: number;
  appId?: string;
  prNumber?: number;
}): PrReviewSummary[] {
  const state = ensureFreshState();
  const rows = (state.prReviewSummaries ?? []).filter((row) => {
    if (opts?.appId && row.appId !== opts.appId.trim().toUpperCase()) return false;
    if (opts?.prNumber !== undefined && row.prNumber !== opts.prNumber) return false;
    return true;
  });
  const offset = Math.max(0, opts?.offset ?? 0);
  const limit = Math.min(MAX_HISTORY_ITEMS, Math.max(1, opts?.limit ?? 100));
  return rows.slice(offset, offset + limit);
}

export function recordPrReviewSummary(input: Omit<PrReviewSummary, 'id' | 'recordedAt'>): {
  record: PrReviewSummary;
  created: boolean;
} {
  return mutatePersistedState((draft) => {
    const rows = draft.prReviewSummaries ?? (draft.prReviewSummaries = []);
    const existing = rows.find((row) => row.jobId === input.jobId);
    if (existing) {
      if (
        existing.appId !== input.appId ||
        existing.prNumber !== input.prNumber ||
        existing.headSha !== input.headSha
      ) {
        throw new StateConflictError(
          `Review job "${input.jobId}" was already persisted with a different PR.`,
        );
      }
      return { record: existing, created: false };
    }
    const record: PrReviewSummary = {
      ...input,
      id: `review_${randomUUID()}`,
      recordedAt: new Date().toISOString(),
    };
    rows.unshift(record);
    return { record, created: true };
  });
}

export function recordPrFindingDisposition(
  reviewId: string,
  fingerprint: string,
  disposition: Omit<PrFindingDisposition, 'updatedAt'>,
): PrReviewSummary | null {
  return mutatePersistedState((draft) => {
    const rows = draft.prReviewSummaries ?? [];
    const target = rows.find((row) => row.id === reviewId || row.jobId === reviewId);
    if (!target) return null;
    const map = target.findingDispositions ?? (target.findingDispositions = {});
    map[fingerprint] = {
      ...disposition,
      updatedAt: new Date().toISOString(),
    };
    return target;
  });
}

export interface PrReviewerMetrics {
  totalReviews: number;
  uniquePrs: number;
  approvedReviews: number;
  changesRequestedReviews: number;
  escalatedToHumanCount: number;
  averageRoundsPerPr: number;
  riskTierCounts: Record<'quick' | 'standard' | 'deep' | 'unspecified', number>;
  findingDispositions: Record<'fixed' | 'dismissed_fp' | 'intentional' | 'ignored', number>;
  falsePositiveRate: number | null;
}

export function getPrReviewerMetrics(opts?: { appId?: string }): PrReviewerMetrics {
  const rows = listPrReviewSummaries({ appId: opts?.appId, limit: MAX_HISTORY_ITEMS });
  const prMaxRound = new Map<string, number>();
  const riskTierCounts: PrReviewerMetrics['riskTierCounts'] = {
    quick: 0,
    standard: 0,
    deep: 0,
    unspecified: 0,
  };
  const findingDispositions: PrReviewerMetrics['findingDispositions'] = {
    fixed: 0,
    dismissed_fp: 0,
    intentional: 0,
    ignored: 0,
  };
  let approvedReviews = 0;
  let changesRequestedReviews = 0;
  let escalatedToHumanCount = 0;

  for (const row of rows) {
    const prKey = `${row.appId}#${row.prNumber}`;
    const round = row.reviewRound ?? 1;
    prMaxRound.set(prKey, Math.max(prMaxRound.get(prKey) ?? 0, round));
    if (row.verdict === 'APPROVED' || row.verdict === 'PASS') approvedReviews++;
    else changesRequestedReviews++;
    if (row.escalatedToHuman) escalatedToHumanCount++;
    if (row.riskTier) riskTierCounts[row.riskTier]++;
    else riskTierCounts.unspecified++;
    for (const disp of Object.values(row.findingDispositions ?? {})) {
      findingDispositions[disp.status]++;
    }
  }

  const uniquePrs = prMaxRound.size;
  const totalRounds = [...prMaxRound.values()].reduce((acc, value) => acc + value, 0);
  const totalDispositions = Object.values(findingDispositions).reduce((acc, n) => acc + n, 0);
  return {
    totalReviews: rows.length,
    uniquePrs,
    approvedReviews,
    changesRequestedReviews,
    escalatedToHumanCount,
    averageRoundsPerPr: uniquePrs > 0 ? Number((totalRounds / uniquePrs).toFixed(2)) : 0,
    riskTierCounts,
    findingDispositions,
    falsePositiveRate:
      totalDispositions > 0
        ? Number((findingDispositions.dismissed_fp / totalDispositions).toFixed(4))
        : null,
  };
}

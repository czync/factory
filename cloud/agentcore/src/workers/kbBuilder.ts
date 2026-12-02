import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { scanRepository } from '../../../../packages/scanner/index.ts';
import { writeBundle } from '../../../../packages/scanner/contract.ts';
import type { Bundle } from '../../../../packages/scanner/contract.ts';
import { converse } from '../aws.ts';
import type { KnowledgeJob } from '../contract.ts';

const BUSINESS_FILE = /\.(?:cob|cbl|cobol|cpy|copy|sql|ddl|jil|jcl|autosys|ksh|bash|sh|cron|crontab)$/i;

interface FactsPublishInput {
  job: KnowledgeJob;
  bundle: Bundle;
  bundlePath: string;
  artifactRoot: string;
  sha256: string;
  expectedSnapshotId: string | null;
  serverUrl: string;
}

interface FactsPublishResult {
  snapshotId: string | null;
  publishedAt?: string;
  created?: boolean;
}

interface WikiRefreshInput {
  job: KnowledgeJob;
  bundle: Bundle;
  changedFiles: string[];
  serverUrl: string;
  artifactRoot: string;
}

export interface WikiRefreshResult {
  changedFiles: number;
  updatedPages: string[];
  groundedClaims: number;
  skipped?: boolean;
}

export interface WikiRefreshAdapter {
  refresh(input: WikiRefreshInput): Promise<WikiRefreshResult>;
}

export interface GroundedClaim {
  id: string;
  from: string;
  to: string;
  op: string;
  filePath: string;
  lineStart: number;
  lineEnd: number;
  sha256: string;
  sourceKind: string;
  detail: string;
}

export interface KnowledgeResult {
  jobId: string;
  status: 'PUBLISHED' | 'PARTIAL_PUBLISHED' | 'CONFLICT' | 'FAILED';
  snapshotId: string | null;
  factsStats: {
    filesScanned: number;
    entities: number;
    edges: number;
    bundleSha256: string;
  };
  wikiStats: WikiRefreshResult;
  changedFiles: string[];
  durationMs: number;
  error?: string;
}

export class FactsPublishError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'FactsPublishError';
    this.status = status;
  }
}

export interface KnowledgeBuilderOptions {
  artifactRoot?: string;
  previousBundle?: Bundle;
  publishFacts?: (input: FactsPublishInput) => Promise<FactsPublishResult>;
  wikiAdapter?: WikiRefreshAdapter;
}

function safeJobPart(value: string): string {
  const normalized = value.trim().replace(/[^A-Za-z0-9._-]/g, '_');
  return normalized || 'job';
}

function artifactDirectory(job: KnowledgeJob, root: string, configured?: string): string {
  const artifactRoot = resolve(
    configured ||
      process.env.FACTORY_ARTIFACT_ROOT ||
      join(tmpdir(), 'factory-agentcore-artifacts'),
  );
  return join(
    artifactRoot,
    'agentcore',
    safeJobPart(job.appId),
    safeJobPart(job.jobId),
    basename(root),
  );
}

function gitNames(root: string, job: KnowledgeJob): string[] {
  if (job.previousCommitSha && job.previousCommitSha !== job.commitSha) {
    try {
      const text = execFileSync(
        'git',
        ['-C', root, 'diff', '--name-only', `${job.previousCommitSha}..${job.commitSha}`],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
      );
      return text
        .split(/\r?\n/)
        .map((name) => name.trim())
        .filter(Boolean);
    } catch {
      // A local checkout can be a worktree without the remote commit. Continue
      // with the files visible in the current checkout in that case.
    }
  }
  try {
    const text = execFileSync('git', ['-C', root, 'ls-files'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return text
      .split(/\r?\n/)
      .map((name) => name.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

function changedBusinessFiles(job: KnowledgeJob, root: string): string[] {
  return gitNames(root, job).filter((file) => BUSINESS_FILE.test(file) || basename(file) === 'crontab');
}

function jsonDigest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function defaultArtifactRoot(configured?: string): string {
  return resolve(
    configured ||
      process.env.FACTORY_ARTIFACT_ROOT ||
      join(tmpdir(), 'factory-agentcore-artifacts'),
  );
}

async function postFacts(input: FactsPublishInput): Promise<FactsPublishResult> {
  if (!input.serverUrl) throw new Error('FACTORY_SERVER_URL is required for facts publication');
  const response = await fetch(`${input.serverUrl.replace(/\/$/, '')}/api/ingest/facts`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(process.env.FACTORY_INGEST_TOKEN
        ? { Authorization: `Bearer ${process.env.FACTORY_INGEST_TOKEN}` }
        : {}),
    },
    body: JSON.stringify({
      bundlePath: relative(input.artifactRoot, input.bundlePath),
      expectedSnapshotId: input.expectedSnapshotId,
      sha256: input.sha256,
    }),
  });
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = undefined;
  }
  if (!response.ok) {
    const detail =
      body && typeof body === 'object' && 'detail' in body
        ? String((body as { detail: unknown }).detail)
        : `HTTP ${response.status}`;
    throw new FactsPublishError(response.status, detail);
  }
  if (!body || typeof body !== 'object')
    throw new Error('Factory server returned invalid ingest response');
  const snapshotId = (body as { snapshotId?: unknown }).snapshotId;
  if (typeof snapshotId !== 'string' || !snapshotId.trim()) {
    throw new Error('Factory server ingest response missing snapshotId receipt');
  }
  return {
    snapshotId,
    publishedAt:
      typeof (body as { publishedAt?: unknown }).publishedAt === 'string'
        ? (body as { publishedAt: string }).publishedAt
        : undefined,
    created: (body as { created?: unknown }).created === true,
  };
}

function markdownFallback(input: WikiRefreshInput): string {
  const { job, bundle, changedFiles } = input;
  const lines = [
    `# ${job.appId} OpenWiki`,
    '',
    `Generated from commit \`${bundle.manifest.commit}\`.`,
    '',
    `- Entities: ${bundle.manifest.counts.entities}`,
    `- Dependency facts: ${bundle.manifest.counts.facts}`,
    `- Evidence records: ${bundle.manifest.counts.evidence}`,
    '',
    '## Changed source files',
    '',
    ...(changedFiles.length
      ? changedFiles.map((file) => `- \`${file}\``)
      : ['- No business source changes']),
    '',
    'This page was produced by the deterministic local OpenWiki adapter.',
  ];
  return lines.join('\n') + '\n';
}

export function buildGroundedClaims(bundle: Bundle): GroundedClaim[] {
  return bundle.evidence.map((ev) => ({
    id: ev.id,
    from: ev.from,
    to: ev.to,
    op: ev.op,
    filePath: ev.filePath,
    lineStart: ev.lineStart,
    lineEnd: ev.lineEnd,
    sha256: ev.sha256,
    sourceKind: ev.sourceKind,
    detail: ev.detail,
  }));
}

export class LocalWikiRefreshAdapter implements WikiRefreshAdapter {
  async refresh(input: WikiRefreshInput): Promise<WikiRefreshResult> {
    if (input.job.mode === 'incremental' && input.changedFiles.length === 0) {
      return { changedFiles: 0, updatedPages: [], groundedClaims: 0, skipped: true };
    }

    const claims = buildGroundedClaims(input.bundle);
    const prompt = [
      'Create a concise OpenWiki overview in Markdown.',
      `Application: ${input.job.appId}`,
      `Commit: ${input.bundle.manifest.commit}`,
      `Changed files: ${input.changedFiles.join(', ') || '(none)'}`,
      `Entities: ${input.bundle.manifest.counts.entities}`,
      `Facts: ${input.bundle.manifest.counts.facts}`,
      `Grounded claims available: ${claims.length}`,
      'Every claim must retain a source file or line reference when one is available.',
    ].join('\n');
    let markdown = '';
    if (process.env.BEDROCK_MODEL_ID) markdown = (await converse(prompt)).trim();
    if (!markdown) markdown = markdownFallback(input);

    const commitTag = safeJobPart(input.job.commitSha.slice(0, 12));
    const appRoot = join(input.artifactRoot, 'openwiki', safeJobPart(input.job.appId), commitTag);
    mkdirSync(appRoot, { recursive: true });
    const pagePath = join(appRoot, 'overview.md');
    const claimsPath = join(appRoot, 'claims.json');
    writeFileSync(pagePath, markdown.endsWith('\n') ? markdown : markdown + '\n', 'utf8');
    writeFileSync(
      claimsPath,
      `${JSON.stringify({ appId: input.job.appId, commitSha: input.job.commitSha, bundleSha256: input.bundle.manifest.sha256, claims }, null, 2)}\n`,
      'utf8',
    );

    if (input.serverUrl) {
      const response = await fetch(
        `${input.serverUrl.replace(/\/$/, '')}/api/wiki/${encodeURIComponent(input.job.appId)}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(process.env.FACTORY_INGEST_TOKEN
              ? { Authorization: `Bearer ${process.env.FACTORY_INGEST_TOKEN}` }
              : {}),
          },
          body: JSON.stringify({
            jobId: input.job.jobId,
            commitSha: input.job.commitSha,
            bundleSha256: input.bundle.manifest.sha256,
            markdown,
            changedFiles: input.changedFiles,
            claims,
          }),
        },
      );
      if (!response.ok) {
        throw new Error(`OpenWiki publish returned HTTP ${response.status}`);
      }
    }

    return {
      changedFiles: input.changedFiles.length,
      updatedPages: [`${commitTag}/overview.md`, `${commitTag}/claims.json`],
      groundedClaims: claims.length,
    };
  }
}

export async function buildKnowledge(
  job: KnowledgeJob,
  root: string,
  options: KnowledgeBuilderOptions = {},
): Promise<KnowledgeResult> {
  const started = Date.now();
  const artifactRoot = defaultArtifactRoot(options.artifactRoot);
  const bundleResult = scanRepository({
    root,
    appId: job.appId,
    restrictCopyToRoot: true,
    ...(options.previousBundle ? { previous: options.previousBundle } : {}),
  });
  const bundle = bundleResult.bundle;
  const changedFiles = changedBusinessFiles(job, root);
  const bundleDir = artifactDirectory(job, root, artifactRoot);
  writeBundle(bundleDir, bundle);
  const serverUrl = process.env.FACTORY_SERVER_URL?.trim() || '';
  const publish = options.publishFacts || postFacts;
  const expectedSnapshotId = job.expectedSnapshotId ?? null;

  let published: FactsPublishResult;
  try {
    published = await publish({
      job,
      bundle,
      bundlePath: bundleDir,
      artifactRoot,
      sha256: bundle.manifest.sha256,
      expectedSnapshotId,
      serverUrl,
    });
  } catch (error) {
    const status =
      error instanceof FactsPublishError && error.status === 409 ? 'CONFLICT' : 'FAILED';
    return {
      jobId: job.jobId,
      status,
      snapshotId: null,
      factsStats: {
        filesScanned: bundleResult.stats.scanned,
        entities: bundle.manifest.counts.entities,
        edges: bundle.manifest.counts.facts,
        bundleSha256: bundle.manifest.sha256,
      },
      wikiStats: { changedFiles: 0, updatedPages: [], groundedClaims: 0, skipped: true },
      changedFiles,
      durationMs: Date.now() - started,
      error: error instanceof Error ? error.message : String(error),
    };
  }

  try {
    const wiki = options.wikiAdapter || new LocalWikiRefreshAdapter();
    const wikiStats = await wiki.refresh({
      job,
      bundle,
      changedFiles,
      serverUrl,
      artifactRoot,
    });
    return {
      jobId: job.jobId,
      status: 'PUBLISHED',
      snapshotId: published.snapshotId,
      factsStats: {
        filesScanned: bundleResult.stats.scanned,
        entities: bundle.manifest.counts.entities,
        edges: bundle.manifest.counts.facts,
        bundleSha256: bundle.manifest.sha256,
      },
      wikiStats,
      changedFiles,
      durationMs: Date.now() - started,
    };
  } catch (error) {
    return {
      jobId: job.jobId,
      status: 'PARTIAL_PUBLISHED',
      snapshotId: published.snapshotId,
      factsStats: {
        filesScanned: bundleResult.stats.scanned,
        entities: bundle.manifest.counts.entities,
        edges: bundle.manifest.counts.facts,
        bundleSha256: bundle.manifest.sha256,
      },
      wikiStats: { changedFiles: 0, updatedPages: [], groundedClaims: 0, skipped: true },
      changedFiles,
      durationMs: Date.now() - started,
      error: `Facts published (${published.snapshotId ?? 'unknown'}), wiki refresh failed: ${
        error instanceof Error ? error.message : String(error)
      }`,
    };
  }
}

export function bundleSha256(bundle: Bundle): string {
  return jsonDigest(bundle);
}

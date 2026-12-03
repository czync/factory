import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseGitPorcelainPaths,
  scanDiffForSilentKillers,
  verifyEvidenceManifestContent,
  verifyHardenedDockerfileContent,
  verifyHarnessPipelineContent,
  verifyRuntimeEvidenceContent,
  verifyWaveGateContent,
  verifyWp00BaselineContent,
  verifyWp04DbAlignmentContent,
} from '../../../../packages/agent-kit/engine/deterministicCheck.ts';
import type { SilentKillerRule } from '../../../../packages/agent-kit/engine/deterministicCheck.ts';
import { checkUnregisteredSharedTableWrites } from '../../../../packages/scanner/gate.ts';
import type { PriorFinding, ReviewJob, ReviewRiskTier } from '../contract.ts';
import { converse } from '../aws.ts';
import {
  connectReadOnlyMcp,
  mcpResultText,
  READ_ONLY_MCP_TOOLS,
  type ReadOnlyMcpClient,
} from '../shared/mcpClient.ts';

interface RuleDefinition {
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

interface GuardrailDefinition {
  frozenPaths: string[];
  requiredCommitTrailers: string[];
  asIsMaxChangedFilesWarning: number;
  excuseCommentRules: Array<{
    id: string;
    severity: 'error' | 'warn';
    title: string;
    pattern: string;
    remediation: string;
  }>;
  silentKillerRules: SilentKillerRule[];
}

interface AgentKitManifest {
  version: string;
}

export interface ModelClient {
  converse(prompt: string): Promise<string>;
}

export type CheckStatus = 'PASS' | 'WARN' | 'BLOCKER';
export type FindingSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export type FindingOrigin = 'introduced' | 'pre_existing';
export type FindingActionability = 'blocking' | 'nit' | 'info';
export type DiffScope = 'full' | 'incremental' | 'escalated';

export interface SemanticFinding {
  fingerprint?: string;
  severity: FindingSeverity;
  category: string;
  origin?: FindingOrigin;
  actionability?: FindingActionability;
  file?: string;
  line?: number;
  message: string;
  evidence: string[];
}

export interface Stage1Result {
  passed: boolean;
  agentKitVersion: string;
  checks: DeterministicCheck[];
  changedFiles: string[];
}

export interface DeterministicCheck {
  id: string;
  wp?: string;
  severity: 'error' | 'warn';
  status: CheckStatus;
  title: string;
  evidence: string[];
  remediation?: string;
}

export interface Stage2Result {
  modelId: string;
  riskTier: ReviewRiskTier;
  diffScope: DiffScope;
  reviewRound: number;
  repoGuideLoaded?: string;
  verifierInvoked?: boolean;
  verifierRejectedCount?: number;
  explainer?: string[];
  mcpToolsCalled: string[];
  findings: SemanticFinding[];
  contextErrors?: string[];
}

export interface RuntimeVerifySummary {
  status: 'PASS' | 'FAIL' | 'BLOCKED' | 'NOT_PROVIDED';
  reason: string;
}

export interface ReviewResult {
  jobId: string;
  verdict: 'APPROVED' | 'CHANGES_REQUESTED';
  reviewRound: number;
  riskTier: ReviewRiskTier;
  escalatedToHuman?: boolean;
  stage1Deterministic: Stage1Result;
  runtimeVerify?: RuntimeVerifySummary;
  stage2Semantic?: Stage2Result;
  summaryMarkdown: string;
  durationMs: number;
}

export interface ReviewerMcpClient extends ReadOnlyMcpClient {}

export interface ReviewPrOptions {
  modelClient?: ModelClient;
  mcpClient?: ReviewerMcpClient;
  now?: () => number;
}

export const MAX_AUTO_REVIEW_ROUNDS = 3;

const SECRET_PATTERN =
  /(?:password|passwd|passphrase|secret|token|api[-_]?key|private[-_]?key|authorization|bearer)\s*[:=]\s*['"]?[^\s'"`]{8,}/i;
const SEMANTIC_RISK_PATTERN = /(?:sybase:\/\/|prod-solaris|\/opt\/custody\/sybase\/interfaces)/i;
const MAX_DIFF_CHARS = 80_000;
const MAX_REPO_GUIDE_CHARS = 4_000;
const IGNORED_DIFF_PATH_PATTERN =
  /(?:^|\/)(?:pnpm-lock\.yaml|package-lock\.json|yarn\.lock|.*\.min\.(?:js|css)|.*\.map)$/i;
const HIGH_RISK_PATH_PATTERN =
  /(?:^\.github\/workflows\/|^\.harness\/|(^|\/)Dockerfile(?:\.|$)|\.(?:sql|ddl|cob|cbl|cpy|jil)$|(?:^|\/)[^/]*(?:auth|vault|security|secret|credential)[^/]*$)/i;
const DOC_OR_LOW_RISK_PATH_PATTERN = /\.(?:md|txt|rst|adoc|svg|png|jpg|jpeg|gif)$/i;

interface AddedDiffLine {
  file: string;
  line: number;
  text: string;
}

export function findingFingerprint(finding: {
  category: string;
  file?: string;
  message: string;
}): string {
  const normalizedMessage = finding.message.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 120);
  return createHash('sha256')
    .update(`${finding.category.toUpperCase()}|${finding.file ?? ''}|${normalizedMessage}`)
    .digest('hex')
    .slice(0, 16);
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8')) as unknown;
}

function asObject(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

function parseRules(value: unknown): RuleDefinition[] {
  const rules = asObject(value).rules;
  if (!Array.isArray(rules)) return [];
  return rules.flatMap((item) => {
    const row = asObject(item);
    const check = asString(row.check);
    const severity = asString(row.severity);
    if (
      typeof row.id !== 'string' ||
      typeof row.wp !== 'string' ||
      typeof row.title !== 'string' ||
      (check !== 'file_exists' && check !== 'forbidden_pattern') ||
      (severity !== 'error' && severity !== 'warn') ||
      typeof row.remediation !== 'string'
    ) {
      return [];
    }
    return [
      {
        id: row.id,
        wp: row.wp,
        severity,
        title: row.title,
        check,
        ...(typeof row.target === 'string' ? { target: row.target } : {}),
        ...(typeof row.filePattern === 'string' ? { filePattern: row.filePattern } : {}),
        ...(typeof row.pattern === 'string' ? { pattern: row.pattern } : {}),
        ...(typeof row.caseSensitive === 'boolean' ? { caseSensitive: row.caseSensitive } : {}),
        remediation: row.remediation,
      },
    ];
  });
}

function parseGuardrails(value: unknown): GuardrailDefinition {
  const row = asObject(value);
  const frozenPaths = asStringArray(row.frozenPaths);
  const requiredCommitTrailers = asStringArray(row.requiredCommitTrailers);
  const warning =
    typeof row.asIsMaxChangedFilesWarning === 'number' ? row.asIsMaxChangedFilesWarning : 25;
  const excuseCommentRules: GuardrailDefinition['excuseCommentRules'] = Array.isArray(
    row.excuseCommentRules,
  )
    ? row.excuseCommentRules.flatMap((item) => {
        const rule = asObject(item);
        const severity = asString(rule.severity);
        if (
          typeof rule.id !== 'string' ||
          typeof rule.title !== 'string' ||
          typeof rule.pattern !== 'string' ||
          typeof rule.remediation !== 'string' ||
          (severity !== 'error' && severity !== 'warn')
        ) {
          return [];
        }
        return [
          {
            id: rule.id,
            title: rule.title,
            pattern: rule.pattern,
            remediation: rule.remediation,
            severity: severity === 'error' ? 'error' : 'warn',
          },
        ];
      })
    : [];
  const silentKillerRules: SilentKillerRule[] = Array.isArray(row.silentKillerRules)
    ? row.silentKillerRules.flatMap((item) => {
        const rule = asObject(item);
        const severity = asString(rule.severity);
        if (
          typeof rule.id !== 'string' ||
          typeof rule.title !== 'string' ||
          typeof rule.pattern !== 'string' ||
          typeof rule.remediation !== 'string' ||
          (severity !== 'error' && severity !== 'warn')
        ) {
          return [];
        }
        return [
          {
            id: rule.id,
            title: rule.title,
            extensions: asStringArray(rule.extensions),
            pattern: rule.pattern,
            remediation: rule.remediation,
            severity: severity === 'error' ? 'error' : 'warn',
          },
        ];
      })
    : [];
  return {
    frozenPaths,
    requiredCommitTrailers,
    asIsMaxChangedFilesWarning: warning,
    excuseCommentRules,
    silentKillerRules,
  };
}

function runGit(root: string, args: string[]): string {
  try {
    return execFileSync('git', ['-C', root, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 8 * 1024 * 1024,
    }).trim();
  } catch {
    return '';
  }
}

function changedFiles(root: string, job: ReviewJob): string[] {
  const diff = runGit(root, ['diff', '--name-only', `${job.baseSha}..${job.headSha}`, '--']);
  if (diff)
    return diff
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .sort();
  const status = runGit(root, ['status', '--porcelain']);
  return parseGitPorcelainPaths(status);
}

function agentKitRoot(): string {
  const configured = process.env.FACTORY_AGENT_KIT_ROOT?.trim();
  return configured
    ? resolve(configured)
    : resolve(dirname(fileURLToPath(import.meta.url)), '../../../../packages/agent-kit');
}

function diffTextRange(root: string, fromSha: string, toSha: string): string {
  return runGit(root, ['diff', '--no-ext-diff', '--unified=3', `${fromSha}..${toSha}`, '--']);
}

function parseAddedLinesFromDiff(rawDiff: string): AddedDiffLine[] {
  const added: AddedDiffLine[] = [];
  let currentFile = '';
  let currentLine = 0;
  for (const line of rawDiff.split(/\r?\n/)) {
    if (line.startsWith('+++ b/')) {
      currentFile = line.slice('+++ b/'.length).trim();
      currentLine = 0;
      continue;
    }
    if (line.startsWith('+++ ')) {
      currentFile = '';
      currentLine = 0;
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      currentLine = Number(hunk[1]);
      continue;
    }
    if (!currentFile || currentLine === 0) continue;
    if (line.startsWith('+') && !line.startsWith('+++')) {
      added.push({ file: currentFile, line: currentLine, text: line.slice(1) });
      currentLine++;
    } else if (!line.startsWith('-') && !line.startsWith('\\')) {
      currentLine++;
    }
  }
  return added;
}

function diffPriorityScore(filePath: string): number {
  const lower = filePath.toLowerCase();
  if (
    lower.startsWith('.github/workflows/') ||
    lower.startsWith('.harness/') ||
    /(?:^|\/)dockerfile(?:\.|$)/i.test(lower) ||
    /(?:auth|vault|security|secret|credential)/i.test(lower)
  ) {
    return 0;
  }
  if (/\.(?:cob|cbl|cpy|sql|ddl|jil|sh|ksh)$/i.test(lower)) {
    return 1;
  }
  if (DOC_OR_LOW_RISK_PATH_PATTERN.test(lower) || /(?:^|\/)(?:tests?|__tests__)\//i.test(lower)) {
    return 3;
  }
  return 2;
}

export function buildPrioritizedDiff(rawDiff: string, maxChars = MAX_DIFF_CHARS): {
  text: string;
  omittedFiles: string[];
  ignoredFiles: string[];
} {
  if (!rawDiff.trim()) return { text: '', omittedFiles: [], ignoredFiles: [] };
  const chunks = rawDiff.split(/(?=^diff --git )/m).filter((part) => part.trim().length > 0);
  const ignoredFiles: string[] = [];
  const entries: Array<{ file: string; priority: number; chunk: string }> = [];

  for (const chunk of chunks) {
    const headerMatch = /^diff --git a\/(.+?) b\/(.+)$/m.exec(chunk);
    const file = headerMatch?.[2]?.trim() ?? 'unknown';
    if (IGNORED_DIFF_PATH_PATTERN.test(file)) {
      ignoredFiles.push(file);
      continue;
    }
    entries.push({ file, priority: diffPriorityScore(file), chunk });
  }

  entries.sort((a, b) => a.priority - b.priority || a.file.localeCompare(b.file));

  const kept: string[] = [];
  const omittedFiles: string[] = [];
  let used = 0;
  const reserve = 600;
  const budget = Math.max(1000, maxChars - reserve);

  for (const entry of entries) {
    if (used + entry.chunk.length <= budget) {
      kept.push(entry.chunk);
      used += entry.chunk.length;
    } else if (used < budget && kept.length === 0) {
      kept.push(entry.chunk.slice(0, budget));
      used = budget;
      omittedFiles.push(`${entry.file} (truncated)`);
    } else {
      omittedFiles.push(entry.file);
    }
  }

  const trailer: string[] = [];
  if (ignoredFiles.length > 0) {
    trailer.push(`[Ignored generated/lock files: ${ignoredFiles.join(', ')}]`);
  }
  if (omittedFiles.length > 0) {
    trailer.push(
      `[Diff budget reached (${maxChars} chars); lower-priority files omitted: ${omittedFiles.join(', ')}]`,
    );
  }
  const combined = [...kept, ...(trailer.length > 0 ? [trailer.join('\n')] : [])].join('\n');
  return { text: combined.slice(0, maxChars), omittedFiles, ignoredFiles };
}

function loadRepoReviewGuide(root: string): { path: string; content: string } | null {
  for (const candidate of ['.factory/REVIEW.md', 'REVIEW.md']) {
    const text = fileText(root, candidate);
    if (text && text.trim().length > 0) {
      return { path: candidate, content: text.trim().slice(0, MAX_REPO_GUIDE_CHARS) };
    }
  }
  return null;
}

export function classifyRiskTier(
  job: ReviewJob,
  files: string[],
  addedLineCount: number,
  context: Record<string, string>,
): ReviewRiskTier {
  if (job.riskTierOverride) return job.riskTierOverride;
  if (job.sourceTool === 'blitzy') return 'deep';
  if (addedLineCount > 1000 || files.length > 25) return 'deep';
  if (files.some((path) => HIGH_RISK_PATH_PATTERN.test(path))) return 'deep';
  const dbContext = context.factory_db_dependencies ?? '';
  if (/"sharedTables"\s*:\s*\[\s*\{|SHARED_TABLE|WAVE_LOCK|sharedBy/i.test(dbContext)) {
    return 'deep';
  }
  if (
    files.length <= 5 &&
    addedLineCount <= 120 &&
    files.every((path) => DOC_OR_LOW_RISK_PATH_PATTERN.test(path) || path.startsWith('.factory/'))
  ) {
    return 'quick';
  }
  return 'standard';
}

function fileText(root: string, relativePath: string): string | null {
  const absolute = resolve(root, relativePath);
  try {
    const stat = statSync(absolute);
    if (!stat.isFile() || stat.size > 2 * 1024 * 1024) return null;
    const text = readFileSync(absolute);
    if (text.includes(0)) return null;
    return text.toString('utf8');
  } catch {
    return null;
  }
}

function check(
  id: string,
  wp: string,
  severity: 'error' | 'warn',
  title: string,
  evidence: string[],
  remediation: string,
): DeterministicCheck {
  return {
    id,
    wp,
    severity,
    status: severity === 'error' ? 'BLOCKER' : 'WARN',
    title,
    evidence,
    remediation,
  };
}

function pass(
  id: string,
  wp: string,
  severity: 'error' | 'warn',
  title: string,
  evidence: string[] = [],
  remediation?: string,
): DeterministicCheck {
  return {
    id,
    wp,
    severity,
    status: 'PASS',
    title,
    evidence,
    ...(remediation ? { remediation } : {}),
  };
}

/** Run the same JSON rule sources consumed by `factory verify`. */
export function runDeterministicChecks(root: string, job: ReviewJob): Stage1Result {
  const kitRoot = agentKitRoot();
  const workPackageRules = parseRules(readJson(resolve(kitRoot, 'rules/work-packages.json')));
  const guardrails = parseGuardrails(readJson(resolve(kitRoot, 'rules/guardrails.json')));
  const manifest = asObject(
    readJson(resolve(kitRoot, 'manifest.json')),
  ) as unknown as AgentKitManifest;
  const version = asString(manifest.version, 'unknown');
  const files = changedFiles(root, job);
  const checks: DeterministicCheck[] = [];

  const baseResolved = runGit(root, ['rev-parse', '--verify', `${job.baseSha}^{commit}`]);
  const headResolved = runGit(root, ['rev-parse', '--verify', `${job.headSha}^{commit}`]);
  checks.push(
    baseResolved && headResolved
      ? pass('GUARD-GIT', 'WP-00', 'error', 'PR base and head commits are available', [
          job.baseSha,
          job.headSha,
        ])
      : check(
          'GUARD-GIT',
          'WP-00',
          'error',
          'PR base and head commits are available',
          [
            !baseResolved ? `missing base ${job.baseSha}` : '',
            !headResolved ? `missing head ${job.headSha}` : '',
          ].filter(Boolean),
          'Fetch both immutable PR commits before running the reviewer.',
        ),
  );

  for (const rule of workPackageRules) {
    if (rule.check === 'file_exists' && rule.target) {
      const target = resolve(root, rule.target);
      if (!existsSync(target) || !statSync(target).isFile()) {
        checks.push(
          check(rule.id, rule.wp, rule.severity, rule.title, [rule.target], rule.remediation),
        );
        continue;
      }
      const content = readFileSync(target, 'utf8');
      if (rule.id === 'WP00-01' || rule.id === 'WP00-02') {
        const res = verifyWp00BaselineContent(content, {
          expectedAppId: job.appId,
          requireGoldenMaster: rule.id === 'WP00-02',
        });
        checks.push(
          res.ok
            ? pass(rule.id, rule.wp, rule.severity, rule.title, [rule.target, res.reason])
            : check(
                rule.id,
                rule.wp,
                rule.severity,
                rule.title,
                [rule.target, res.reason],
                rule.remediation,
              ),
        );
        continue;
      }
      if (rule.id === 'WP02-01') {
        const res = verifyHardenedDockerfileContent(content);
        checks.push(
          res.ok
            ? pass(rule.id, rule.wp, rule.severity, rule.title, [rule.target, res.reason])
            : check(
                rule.id,
                rule.wp,
                rule.severity,
                rule.title,
                [rule.target, res.reason],
                rule.remediation,
              ),
        );
        continue;
      }
      if (rule.id === 'WP03-01') {
        const res = verifyHarnessPipelineContent(content, job.appId);
        checks.push(
          res.ok
            ? pass(rule.id, rule.wp, rule.severity, rule.title, [rule.target, res.reason])
            : check(
                rule.id,
                rule.wp,
                rule.severity,
                rule.title,
                [rule.target, res.reason],
                rule.remediation,
              ),
        );
        continue;
      }
      if (rule.id === 'WP04-02') {
        const res = verifyWp04DbAlignmentContent(content, job.appId);
        checks.push(
          res.ok
            ? pass(rule.id, rule.wp, rule.severity, rule.title, [rule.target, res.reason])
            : check(
                rule.id,
                rule.wp,
                rule.severity,
                rule.title,
                [rule.target, res.reason],
                rule.remediation,
              ),
        );
        continue;
      }
      checks.push(pass(rule.id, rule.wp, rule.severity, rule.title, [rule.target]));
      continue;
    }
    if (rule.check !== 'forbidden_pattern' || !rule.pattern) continue;
    let pattern: RegExp;
    try {
      pattern = new RegExp(rule.pattern, rule.caseSensitive ? 'm' : 'im');
    } catch {
      checks.push(
        check(rule.id, rule.wp, 'error', rule.title, ['invalid rule pattern'], rule.remediation),
      );
      continue;
    }
    const hits = files.filter((relativePath) => {
      if (rule.filePattern && !new RegExp(rule.filePattern, 'i').test(basename(relativePath)))
        return false;
      const text = fileText(root, relativePath);
      return text !== null && pattern.test(text);
    });
    checks.push(
      hits.length > 0
        ? check(rule.id, rule.wp, rule.severity, rule.title, hits.slice(0, 5), rule.remediation)
        : pass(rule.id, rule.wp, rule.severity, rule.title),
    );
  }

  const frozenHits = files.filter((path) => guardrails.frozenPaths.includes(path));
  checks.push(
    frozenHits.length > 0
      ? check(
          'GUARD-WP00',
          'WP-00',
          'error',
          'Frozen WP-00 baseline is unchanged',
          frozenHits,
          'Restore the frozen baseline or regenerate it through the WP-00 workflow.',
        )
      : pass('GUARD-WP00', 'WP-00', 'error', 'Frozen WP-00 baseline is unchanged'),
  );

  const fullDiff = baseResolved && headResolved ? diffTextRange(root, job.baseSha, job.headSha) : '';
  const addedDiffLines = parseAddedLinesFromDiff(fullDiff);
  const secretHits =
    baseResolved && headResolved
      ? [
          ...new Set(
            addedDiffLines
              .filter(({ text }) => SECRET_PATTERN.test(text))
              .map(({ file, line }) => `${file}:${line}`),
          ),
        ]
      : files
          .flatMap((path) => {
            const text = fileText(root, path);
            return text !== null && SECRET_PATTERN.test(text) ? [path] : [];
          });
  checks.push(
    secretHits.length > 0
      ? check(
          'GUARD-SECRET',
          'WP-01',
          'error',
          'No apparent hard-coded credentials in newly added diff lines',
          secretHits.slice(0, 5),
          'Move credentials to Vault-backed configuration and remove them from source control.',
        )
      : pass(
          'GUARD-SECRET',
          'WP-01',
          'error',
          'No apparent hard-coded credentials in newly added diff lines',
        ),
  );

  const latestMessage = runGit(root, ['log', '-1', '--pretty=%B', job.headSha]);
  const missingTrailers = guardrails.requiredCommitTrailers.filter(
    (trailer) => !new RegExp(`^${trailer}:\\s*.+$`, 'im').test(latestMessage),
  );
  checks.push(
    missingTrailers.length > 0
      ? check(
          'GUARD-TRAILER',
          'WP-01',
          'warn',
          'Required commit trailers are present',
          missingTrailers,
          'Add the required Migration-App and Agent-Kit-Version trailers.',
        )
      : pass('GUARD-TRAILER', 'WP-01', 'warn', 'Required commit trailers are present'),
  );

  if (files.length > guardrails.asIsMaxChangedFilesWarning) {
    checks.push(
      check(
        'GUARD-DIFF',
        'WP-01',
        'warn',
        'Changed file count is within the As-Is review threshold',
        [`${files.length} changed files`],
        'Split unrelated changes into atomic pull requests and verify the blast radius.',
      ),
    );
  } else {
    checks.push(
      pass(
        'GUARD-DIFF',
        'WP-01',
        'warn',
        'Changed file count is within the As-Is review threshold',
        [`${files.length} changed files`],
      ),
    );
  }

  const rawDiff = fullDiff;
  for (const rule of guardrails.excuseCommentRules) {
    let pattern: RegExp;
    try {
      pattern = new RegExp(rule.pattern, 'i');
    } catch {
      continue;
    }
    const excuseHits = addedDiffLines
      .filter(({ text }) => pattern.test(text))
      .map(({ file, line }) => `${file}:${line}`);
    checks.push(
      excuseHits.length > 0
        ? check(rule.id, 'WP-01', rule.severity, rule.title, excuseHits.slice(0, 5), rule.remediation)
        : pass(rule.id, 'WP-01', rule.severity, rule.title),
    );
  }

  const silentHits = scanDiffForSilentKillers(rawDiff, guardrails.silentKillerRules);
  for (const rule of guardrails.silentKillerRules) {
    const matched = silentHits.filter((h) => h.ruleId === rule.id);
    checks.push(
      matched.length > 0
        ? check(
            rule.id,
            'WP-04',
            rule.severity,
            rule.title,
            matched.map((m) => `${m.filePath}: ${m.line}`),
            rule.remediation,
          )
        : pass(rule.id, 'WP-04', rule.severity, rule.title),
    );
  }

  const wp04Gate = checkUnregisteredSharedTableWrites({ root, appId: job.appId });
  if (wp04Gate.checked) {
    checks.push(
      wp04Gate.ok
        ? pass('GUARD-WP04-WRITE', 'WP-04', 'error', wp04Gate.reason)
        : check(
            'GUARD-WP04-WRITE',
            'WP-04',
            'error',
            wp04Gate.reason,
            wp04Gate.violations.map(
              (v) => `${v.table} (${v.access}) ${v.evidencePaths.join(', ')}`.trim(),
            ),
            'Register the shared table in .factory/wp04-db-alignment.json and align wave single-writer ownership before merging.',
          ),
    );
    if (wp04Gate.unknownDiagnostics.length > 0) {
      checks.push(
        check(
          'GUARD-WP04-REVIEW',
          'WP-04',
          'warn',
          `${wp04Gate.unknownDiagnostics.length} dynamic/unparsed SQL diagnostic(s) require SME REVIEW`,
          wp04Gate.unknownDiagnostics.map((d) => `${d.filePath}:${d.line} [${d.code}] ${d.message}`),
          'Attach SME attestation or runtime evidence before cutover; LLM hypotheses cannot clear UNKNOWN blockers.',
        ),
      );
    }
  }

  const waveGatePath = resolve(root, '.factory/wave-gate.json');
  if (existsSync(waveGatePath) && statSync(waveGatePath).isFile()) {
    const wgRes = verifyWaveGateContent(readFileSync(waveGatePath, 'utf8'));
    checks.push(
      wgRes.ok
        ? pass('GUARD-WAVE-GATE', 'WP-00', 'error', wgRes.reason, ['.factory/wave-gate.json'])
        : check(
            'GUARD-WAVE-GATE',
            'WP-00',
            'error',
            wgRes.reason,
            ['.factory/wave-gate.json'],
            'Complete all 6 slots in .factory/wave-gate.json (including post-first-write rollback drill & DBA sign-off).',
          ),
    );
  }

  const evidenceManifestPath = resolve(root, '.factory/evidence-manifest.json');
  if (existsSync(evidenceManifestPath) && statSync(evidenceManifestPath).isFile()) {
    const manifestRes = verifyEvidenceManifestContent(
      readFileSync(evidenceManifestPath, 'utf8'),
      job.headSha,
    );
    checks.push(
      manifestRes.ok
        ? pass(
            'GUARD-EVIDENCE',
            'WP-00',
            'error',
            'Evidence manifest SHA-256 and commit match PR head',
            ['.factory/evidence-manifest.json', manifestRes.reason],
          )
        : check(
            'GUARD-EVIDENCE',
            'WP-00',
            'error',
            'Evidence manifest SHA-256 and commit match PR head',
            ['.factory/evidence-manifest.json', manifestRes.reason],
            'Re-run `factory verify --app <appId> --write-evidence` against the final PR HEAD commit.',
          ),
    );
  }

  return {
    passed: checks.every((item) => item.status !== 'BLOCKER'),
    agentKitVersion: version,
    checks,
    changedFiles: files,
  };
}

function localSemanticFindings(
  root: string,
  files: string[],
  addedLines: AddedDiffLine[],
): SemanticFinding[] {
  const addedByFile = new Map<string, AddedDiffLine[]>();
  for (const item of addedLines) {
    if (!SEMANTIC_RISK_PATTERN.test(item.text)) continue;
    const list = addedByFile.get(item.file) ?? [];
    list.push(item);
    addedByFile.set(item.file, list);
  }

  const findings: SemanticFinding[] = [];
  for (const relativePath of files) {
    const introducedMatches = addedByFile.get(relativePath) ?? [];
    if (introducedMatches.length > 0) {
      const first = introducedMatches[0]!;
      const extra =
        introducedMatches.length > 1
          ? ` (+${introducedMatches.length - 1} additional added occurrence(s) in this file — fix the entire class)`
          : '';
      const message = `Newly added code introduces a legacy Sybase or Solaris endpoint that requires migration review${extra}.`;
      findings.push({
        fingerprint: findingFingerprint({
          category: 'MIGRATION_SEMANTICS',
          file: relativePath,
          message: 'legacy Sybase or Solaris endpoint introduced',
        }),
        severity: 'HIGH',
        category: 'MIGRATION_SEMANTICS',
        origin: 'introduced',
        actionability: 'blocking',
        file: relativePath,
        line: first.line,
        message,
        evidence: introducedMatches.slice(0, 5).map((m) => `${m.file}:${m.line}`),
      });
      continue;
    }

    const text = fileText(root, relativePath);
    if (text === null || !SEMANTIC_RISK_PATTERN.test(text)) continue;
    const match = text.split(/\r?\n/).findIndex((line) => SEMANTIC_RISK_PATTERN.test(line));
    findings.push({
      fingerprint: findingFingerprint({
        category: 'MIGRATION_SEMANTICS',
        file: relativePath,
        message: 'pre-existing legacy Sybase or Solaris endpoint',
      }),
      severity: 'LOW',
      category: 'MIGRATION_SEMANTICS',
      origin: 'pre_existing',
      actionability: 'info',
      file: relativePath,
      ...(match >= 0 ? { line: match + 1 } : {}),
      message:
        'Pre-existing legacy Sybase or Solaris endpoint detected outside the PR diff (non-blocking tech debt; do not expand As-Is scope).',
      evidence: [match >= 0 ? `${relativePath}:${match + 1}` : relativePath],
    });
  }
  return findings;
}

function parseModelFindings(value: unknown): {
  verdict?: ReviewResult['verdict'];
  findings: SemanticFinding[];
  explainer: string[];
  summary?: string;
} {
  const row = asObject(value);
  const rawFindings = Array.isArray(row.findings) ? row.findings : [];
  const findings = rawFindings.flatMap((item) => {
    const finding = asObject(item);
    const severity = asString(finding.severity).toUpperCase();
    if (
      !['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(severity) ||
      typeof finding.message !== 'string'
    )
      return [];
    const category = asString(finding.category, 'SEMANTIC_REVIEW');
    const rawOrigin = asString(finding.origin).toLowerCase();
    const origin: FindingOrigin = rawOrigin === 'pre_existing' ? 'pre_existing' : 'introduced';
    const rawAction = asString(finding.actionability).toLowerCase();
    const actionability: FindingActionability =
      rawAction === 'nit' || rawAction === 'info' || rawAction === 'blocking'
        ? rawAction
        : origin === 'pre_existing'
          ? 'info'
          : severity === 'HIGH' || severity === 'CRITICAL'
            ? 'blocking'
            : 'info';
    const file = typeof finding.file === 'string' ? finding.file : undefined;
    const line = typeof finding.line === 'number' ? finding.line : undefined;
    const explicitFingerprint = asString(finding.fingerprint).trim();
    const fingerprint =
      explicitFingerprint || findingFingerprint({ category, file, message: finding.message });
    return [
      {
        fingerprint,
        severity: severity as SemanticFinding['severity'],
        category,
        origin,
        actionability,
        ...(file ? { file } : {}),
        ...(line !== undefined ? { line } : {}),
        message: finding.message,
        evidence: asStringArray(finding.evidence),
      },
    ];
  });
  const verdict = asString(row.verdict).toUpperCase();
  const explainer = asStringArray(row.explainer).slice(0, 6);
  return {
    ...(verdict === 'APPROVED' || verdict === 'CHANGES_REQUESTED' ? { verdict } : {}),
    findings,
    explainer,
    ...(typeof row.summaryMarkdown === 'string' ? { summary: row.summaryMarkdown } : {}),
  };
}

function parseModelResponse(
  raw: string,
): ReturnType<typeof parseModelFindings> & { valid: boolean } {
  const trimmed = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  if (!trimmed) return { findings: [], explainer: [], valid: false };
  try {
    const parsed = parseModelFindings(JSON.parse(trimmed) as unknown);
    return { ...parsed, valid: parsed.verdict !== undefined };
  } catch {
    return { findings: [], explainer: [], valid: false };
  }
}

interface ReviewPromptInput {
  job: ReviewJob;
  diff: string;
  context: Record<string, string>;
  riskTier: ReviewRiskTier;
  reviewRound: number;
  diffScope: DiffScope;
  repoGuide: { path: string; content: string } | null;
  openPriorFindings: PriorFinding[];
  excludedPriorFindings: PriorFinding[];
}

function promptForReview(input: ReviewPromptInput): string {
  const {
    job,
    diff,
    context,
    riskTier,
    reviewRound,
    diffScope,
    repoGuide,
    openPriorFindings,
    excludedPriorFindings,
  } = input;

  const tierInstructions =
    riskTier === 'quick'
      ? 'Risk tier is QUICK: perform a fast pass focused strictly on real regressions, broken config, or intent mismatch. Emit zero style nitpicks.'
      : riskTier === 'deep'
        ? 'Risk tier is DEEP (high-risk paths, shared DB, large diff, or Blitzy PR): inspect Migration Semantics, Blast Radius, Security (credentials, privilege escalation, SQL injection, CI/Harness tampering, Vault bypass), and Contract/WP-00 Evidence thoroughly.'
        : 'Risk tier is STANDARD: inspect Migration Semantics, Blast Radius, Security hazards, and Contract/WP-00 Evidence.';

  const convergenceInstructions =
    diffScope === 'incremental'
      ? [
          `This is incremental re-review round ${reviewRound} of max ${MAX_AUTO_REVIEW_ROUNDS}.`,
          'Review ONLY the new incremental diff and verify whether previously open findings were addressed.',
          'Do NOT re-report issues listed under excludedPriorFindings (already dismissed as false positive, intentional, or pre-existing).',
        ].join(' ')
      : [
          `This is initial full review round ${reviewRound} of max ${MAX_AUTO_REVIEW_ROUNDS}.`,
          'Group recurring defects by class of bug in one consolidated finding per class/file so the author can fix all instances in one pass.',
        ].join(' ');

  const sections = [
    'You are factory-pr-reviewer Stage 2. Produce JSON only (no prose outside JSON).',
    'You have read-only context. Never propose auto-merge or mutate any external system.',
    tierInstructions,
    convergenceInstructions,
    'Classification rules: Mark every finding with origin="introduced" (caused by this PR diff) or origin="pre_existing" (existed before this PR; never penalize the author for pre-existing issues). Mark actionability="blocking" (real bug/security/contract defect), "nit" (minor), or "info". Use category="SECURITY_REVIEW" for any security issue. Omit formatting/lint nitpicks. Always cite real file + line numbers.',
    `Job: ${JSON.stringify({
      jobId: job.jobId,
      appId: job.appId,
      repo: job.repo,
      prNumber: job.prNumber,
      sourceTool: job.sourceTool ?? 'unknown',
      riskTier,
      reviewRound,
      diffScope,
      ...(job.prTitle ? { prTitle: job.prTitle } : {}),
    })}`,
  ];

  if (job.prBody) {
    sections.push(`PR Intent / Testing / Rollback Description:\n${job.prBody}`);
  }
  if (repoGuide) {
    sections.push(`Repository Review Guide (${repoGuide.path}):\n${repoGuide.content}`);
  }
  if (openPriorFindings.length > 0) {
    sections.push(`Open findings from previous round:\n${JSON.stringify(openPriorFindings)}`);
  }
  if (excludedPriorFindings.length > 0) {
    sections.push(
      `Excluded prior findings (DO NOT re-report):\n${JSON.stringify(
        excludedPriorFindings.map((item) => ({
          fingerprint: item.fingerprint,
          status: item.status,
          category: item.category,
          file: item.file,
          message: item.message,
        })),
      )}`,
    );
  }
  sections.push(`Diff (${diffScope}):\n${diff || '(diff unavailable; rely on the deterministic checks)'}`);
  sections.push(`Read-only Factory context:\n${JSON.stringify(context)}`);
  sections.push(
    'Output JSON schema: {"verdict":"APPROVED"|"CHANGES_REQUESTED","explainer":["Concise bullet explaining changed slice, affected COBOL/SQL/shared tables, and rollback path"],"findings":[{"severity":"LOW|MEDIUM|HIGH|CRITICAL","category":"MIGRATION_SEMANTICS|BLAST_RADIUS|SECURITY_REVIEW|CONTRACT_EVIDENCE|SEMANTIC_REVIEW","origin":"introduced|pre_existing","actionability":"blocking|nit|info","file":"...","line":1,"message":"...","evidence":["..."]}],"summaryMarkdown":"..."}.',
  );
  return sections.join('\n\n');
}

function snippetAroundLine(root: string, relativePath: string, line?: number): string {
  const text = fileText(root, relativePath);
  if (text === null) return '(file unavailable)';
  const lines = text.split(/\r?\n/);
  const center = typeof line === 'number' && line >= 1 ? Math.min(line, lines.length) : 1;
  const start = Math.max(1, center - 5);
  const end = Math.min(lines.length, center + 5);
  return lines
    .slice(start - 1, end)
    .map((content, idx) => `${start + idx}: ${content}`)
    .join('\n');
}

async function verifyDeepFindings(
  root: string,
  model: ModelClient,
  candidates: SemanticFinding[],
  repoGuide: { path: string; content: string } | null,
): Promise<{ findings: SemanticFinding[]; rejectedCount: number }> {
  const highImpact = candidates.filter(
    (item) =>
      item.origin !== 'pre_existing' &&
      item.actionability !== 'nit' &&
      (item.severity === 'HIGH' ||
        item.severity === 'CRITICAL' ||
        (item.category === 'SECURITY_REVIEW' && item.severity === 'MEDIUM')),
  );
  if (highImpact.length === 0) return { findings: candidates, rejectedCount: 0 };

  const packet = highImpact.map((item) => ({
    fingerprint: item.fingerprint,
    severity: item.severity,
    category: item.category,
    file: item.file,
    line: item.line,
    message: item.message,
    evidence: item.evidence,
    codeSnippet: item.file ? snippetAroundLine(root, item.file, item.line) : undefined,
  }));

  const verifierPrompt = [
    'You are an independent false-positive verifier for factory-pr-reviewer (DEEP tier). Produce JSON only.',
    'For each candidate finding, check the exact source snippet and determine whether it is:',
    '- "confirm": concrete bug/security/migration defect introduced by this PR',
    '- "pre_existing": real issue in legacy code outside the PR change (downgrade to non-blocking)',
    '- "reject_fp": hallucinated, already mitigated in code, or stylistic nitpick',
    ...(repoGuide ? [`Repository Review Guide (${repoGuide.path}):\n${repoGuide.content}`] : []),
    `Candidate findings:\n${JSON.stringify(packet)}`,
    'Output JSON schema: {"decisions":[{"fingerprint":"...","verdict":"confirm|pre_existing|reject_fp","reason":"..."}]}.',
  ].join('\n\n');

  try {
    const raw = await model.converse(verifierPrompt);
    const trimmed = raw
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, '');
    const parsed = asObject(JSON.parse(trimmed) as unknown);
    const rawDecisions = Array.isArray(parsed.decisions) ? parsed.decisions : [];
    const decisionByFp = new Map<string, 'confirm' | 'pre_existing' | 'reject_fp'>();
    for (const item of rawDecisions) {
      const row = asObject(item);
      const fp = asString(row.fingerprint).trim();
      const decision = asString(row.verdict).toLowerCase();
      if (fp && (decision === 'confirm' || decision === 'pre_existing' || decision === 'reject_fp')) {
        decisionByFp.set(fp, decision);
      }
    }
    if (decisionByFp.size === 0) return { findings: candidates, rejectedCount: 0 };

    let rejectedCount = 0;
    const filtered: SemanticFinding[] = [];
    for (const item of candidates) {
      const decision = item.fingerprint ? decisionByFp.get(item.fingerprint) : undefined;
      if (decision === 'reject_fp') {
        rejectedCount++;
        continue;
      }
      if (decision === 'pre_existing') {
        filtered.push({
          ...item,
          severity: 'LOW',
          origin: 'pre_existing',
          actionability: 'info',
        });
        continue;
      }
      filtered.push(item);
    }
    return { findings: filtered, rejectedCount };
  } catch {
    // Fail safe: keep primary verified findings if secondary verifier fails.
    return { findings: candidates, rejectedCount: 0 };
  }
}

async function loadRestContext(
  job: ReviewJob,
  serverUrl: string,
): Promise<{ context: Record<string, string>; toolsCalled: string[]; errors: string[] }> {
  const base = serverUrl.replace(/\/$/, '');
  const token = (process.env.FACTORY_API_TOKEN || process.env.FACTORY_MCP_TOKEN || '').trim();
  const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
  const endpoints: Array<[string, string]> = [
    ['knowledge_graph_impact', `${base}/api/graph/impact/${encodeURIComponent(job.appId)}`],
    [
      'factory_db_dependencies',
      `${base}/api/db-dependencies?appId=${encodeURIComponent(job.appId)}`,
    ],
    ['agentkit_rules', `${base}/api/agent-kit/rules`],
    ['agentkit_playbook', `${base}/api/agent-kit/playbooks/pr-auto-review?format=markdown`],
    ['pr_evidence_context', `${base}/api/evidence/${encodeURIComponent(job.appId)}`],
    ['knowledge_index_read', `${base}/api/wiki/${encodeURIComponent(job.appId)}`],
  ];

  const context: Record<string, string> = {};
  const toolsCalled: string[] = [];
  const errors: string[] = [];

  for (const [name, url] of endpoints) {
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(10_000) });
      if (!res.ok) {
        errors.push(`REST ${name}: HTTP ${res.status}`);
        continue;
      }
      context[name] = await res.text();
      toolsCalled.push(name);
    } catch (error) {
      errors.push(`REST ${name}: ${error instanceof Error ? error.message : 'request failed'}`);
    }
  }
  return { context, toolsCalled, errors };
}

async function loadMcpContext(
  job: ReviewJob,
  client: ReviewerMcpClient,
): Promise<{ context: Record<string, string>; toolsCalled: string[]; errors: string[] }> {
  const context: Record<string, string> = {};
  const toolsCalled: string[] = [];
  const errors: string[] = [];
  try {
    const available = new Set(await client.listTools());
    const requested: Array<[(typeof READ_ONLY_MCP_TOOLS)[number], Record<string, unknown>]> = [
      ['knowledge_graph_impact', { nodeId: job.appId }],
      ['factory_db_dependencies', { appId: job.appId }],
      ['agentkit_rules', {}],
      ['agentkit_playbook', { id: 'pr-auto-review' }],
      ['pr_evidence_context', { appId: job.appId }],
      ['knowledge_index_read', { appId: job.appId }],
    ];
    for (const [name, args] of requested) {
      if (!available.has(name)) {
        errors.push(`MCP tool unavailable: ${name}`);
        continue;
      }
      try {
        const result = await client.callTool(name, args);
        if (result.isError) {
          errors.push(`MCP ${name}: ${mcpResultText(result) || 'tool returned error'}`);
          continue;
        }
        context[name] = mcpResultText(result);
        toolsCalled.push(name);
      } catch (error) {
        errors.push(`MCP ${name}: ${error instanceof Error ? error.message : 'request failed'}`);
      }
    }
  } catch (error) {
    errors.push(`MCP connection: ${error instanceof Error ? error.message : 'request failed'}`);
  }
  return { context, toolsCalled, errors };
}

function evaluateRuntimeVerify(root: string, job: ReviewJob): RuntimeVerifySummary {
  const runtimePath = resolve(root, '.factory/runtime-verify.json');
  if (!existsSync(runtimePath) || !statSync(runtimePath).isFile()) {
    return {
      status: 'NOT_PROVIDED',
      reason:
        'No .factory/runtime-verify.json attached; rely on WP-00 Golden Master or run runtime parity before Release.',
    };
  }
  const res = verifyRuntimeEvidenceContent(readFileSync(runtimePath, 'utf8'), job.headSha);
  return { status: res.status, reason: res.reason };
}

function filterVerifiedModelFindings(
  root: string,
  changed: string[],
  findings: SemanticFinding[],
  excludedFingerprints: Set<string>,
): SemanticFinding[] {
  const changedSet = new Set(changed);
  return findings.filter((finding) => {
    if (finding.fingerprint && excludedFingerprints.has(finding.fingerprint)) return false;
    if (!finding.file) return finding.evidence.length > 0;
    const text = fileText(root, finding.file);
    if (text === null) return false;
    if (!changedSet.has(finding.file) && finding.evidence.length === 0) return false;
    if (typeof finding.line === 'number') {
      const lineCount = text.split(/\r?\n/).length;
      if (finding.line < 1 || finding.line > lineCount) return false;
    }
    return true;
  });
}

function isBlockingFinding(item: SemanticFinding): boolean {
  if (item.origin === 'pre_existing' || item.actionability === 'nit') return false;
  if (item.severity === 'HIGH' || item.severity === 'CRITICAL') return true;
  if (item.category === 'SECURITY_REVIEW' && item.severity === 'MEDIUM') return true;
  return false;
}

/** Execute Stage 1 and, only after it passes, the convergence-aware read-only semantic review. */
export async function reviewPr(
  job: ReviewJob,
  root: string,
  options: ReviewPrOptions = {},
): Promise<ReviewResult> {
  const startedAt = options.now?.() ?? Date.now();
  const reviewRound = job.reviewRound ?? 1;
  const stage1Deterministic = runDeterministicChecks(root, job);
  const fullDiffRaw = diffTextRange(root, job.baseSha, job.headSha);
  const fullAddedLines = parseAddedLinesFromDiff(fullDiffRaw);
  const preliminaryRiskTier = classifyRiskTier(
    job,
    stage1Deterministic.changedFiles,
    fullAddedLines.length,
    {},
  );

  if (!stage1Deterministic.passed) {
    const blockers = stage1Deterministic.checks.filter((item) => item.status === 'BLOCKER');
    return {
      jobId: job.jobId,
      verdict: 'CHANGES_REQUESTED',
      reviewRound,
      riskTier: preliminaryRiskTier,
      stage1Deterministic,
      summaryMarkdown: `### AgentCore Read-Only Review\n\n- **Round:** ${reviewRound}/${MAX_AUTO_REVIEW_ROUNDS} · **Risk Tier:** \`${preliminaryRiskTier}\`\n- Stage 1 stopped after ${blockers.length} blocker(s). Stage 2 was not invoked.`,
      durationMs: Math.max(0, (options.now?.() ?? Date.now()) - startedAt),
    };
  }

  const runtimeVerify = evaluateRuntimeVerify(root, job);

  // Convergence guardrail: prevent infinite agent-author <-> agent-reviewer ping-pong loops.
  if (reviewRound > MAX_AUTO_REVIEW_ROUNDS) {
    const escalationFinding: SemanticFinding = {
      fingerprint: findingFingerprint({
        category: 'CONVERGENCE_LIMIT_REACHED',
        message: `pr exceeded ${MAX_AUTO_REVIEW_ROUNDS} automated review rounds`,
      }),
      severity: 'HIGH',
      category: 'CONVERGENCE_LIMIT_REACHED',
      origin: 'introduced',
      actionability: 'blocking',
      message: `Automated review round ${reviewRound} exceeded the convergence limit (${MAX_AUTO_REVIEW_ROUNDS} rounds). Pause automated fix-push loops and have an engineer reassess the approach.`,
      evidence: [`reviewRound=${reviewRound}`, `maxRounds=${MAX_AUTO_REVIEW_ROUNDS}`],
    };
    return {
      jobId: job.jobId,
      verdict: 'CHANGES_REQUESTED',
      reviewRound,
      riskTier: preliminaryRiskTier,
      escalatedToHuman: true,
      stage1Deterministic,
      runtimeVerify,
      stage2Semantic: {
        modelId: 'convergence-guardrail',
        riskTier: preliminaryRiskTier,
        diffScope: 'escalated',
        reviewRound,
        mcpToolsCalled: [],
        findings: [escalationFinding],
      },
      summaryMarkdown: [
        '### AgentCore Read-Only Review · Human Escalation Required',
        '',
        `- **Round:** ${reviewRound} (limit: ${MAX_AUTO_REVIEW_ROUNDS}) · **Risk Tier:** \`${preliminaryRiskTier}\``,
        `- **Stage 1 (Deterministic):** PASS (${stage1Deterministic.checks.length} checks)`,
        `- **Stage 2 (Runtime Verify):** ${runtimeVerify.status} — ${runtimeVerify.reason}`,
        '- **Action Required:** Automated review did not converge within 3 cycles. Stage 2 LLM was skipped to prevent infinite agent-to-agent loops; please review the approach with an engineer before pushing more automated fixes.',
      ].join('\n'),
      durationMs: Math.max(0, (options.now?.() ?? Date.now()) - startedAt),
    };
  }

  const contextClient = options.mcpClient;
  let client = contextClient;
  let ownsClient = false;
  const contextErrors: string[] = [];
  const serverUrl = process.env.FACTORY_SERVER_URL?.trim();
  const preferMcp = process.env.FACTORY_PREFER_MCP === '1';
  const contextConfigured = Boolean(options.mcpClient || serverUrl);
  let context: Record<string, string> = {};
  let toolsCalled: string[] = [];

  if (!client && serverUrl && !preferMcp) {
    const loaded = await loadRestContext(job, serverUrl);
    context = loaded.context;
    toolsCalled = loaded.toolsCalled;
    contextErrors.push(...loaded.errors);
  } else {
    if (!client && serverUrl) {
      try {
        client = await connectReadOnlyMcp(serverUrl);
        ownsClient = true;
      } catch (error) {
        contextErrors.push(
          `MCP connection: ${error instanceof Error ? error.message : 'request failed'}`,
        );
      }
    }
    if (client) {
      const loaded = await loadMcpContext(job, client);
      context = loaded.context;
      toolsCalled = loaded.toolsCalled;
      contextErrors.push(...loaded.errors);
      if (ownsClient) await client.close();
    }
  }

  const riskTier = classifyRiskTier(
    job,
    stage1Deterministic.changedFiles,
    fullAddedLines.length,
    context,
  );

  // Rounds 2-3 switch to incremental re-review when the previously reviewed commit is reachable.
  const canIncremental =
    reviewRound >= 2 &&
    Boolean(job.previousReviewedHeadSha) &&
    Boolean(runGit(root, ['rev-parse', '--verify', `${job.previousReviewedHeadSha}^{commit}`]));
  const diffScope: DiffScope = canIncremental ? 'incremental' : 'full';
  const reviewDiffRaw = canIncremental
    ? diffTextRange(root, job.previousReviewedHeadSha!, job.headSha)
    : fullDiffRaw;
  const prioritizedDiff = buildPrioritizedDiff(reviewDiffRaw, MAX_DIFF_CHARS);
  const activeAddedLines = canIncremental ? parseAddedLinesFromDiff(reviewDiffRaw) : fullAddedLines;

  const priorFindings = job.priorFindings ?? [];
  const excludedPriorFindings = priorFindings.filter(
    (item) =>
      item.status === 'dismissed_fp' ||
      item.status === 'intentional' ||
      item.status === 'pre_existing',
  );
  const openPriorFindings = priorFindings.filter((item) => !item.status || item.status === 'open');
  const excludedFingerprints = new Set(excludedPriorFindings.map((item) => item.fingerprint));

  const repoGuide = loadRepoReviewGuide(root);
  const localFindings = localSemanticFindings(
    root,
    stage1Deterministic.changedFiles,
    activeAddedLines,
  ).filter((item) => !item.fingerprint || !excludedFingerprints.has(item.fingerprint));

  const model = options.modelClient ?? { converse };
  const modelId = process.env.BEDROCK_MODEL_ID?.trim() || 'offline-deterministic';
  let parsed: ReturnType<typeof parseModelFindings> = { findings: [], explainer: [] };
  let modelSummary = '';
  let modelFailed = false;
  try {
    const response = await model.converse(
      promptForReview({
        job,
        diff: prioritizedDiff.text,
        context,
        riskTier,
        reviewRound,
        diffScope,
        repoGuide,
        openPriorFindings,
        excludedPriorFindings,
      }),
    );
    const result = parseModelResponse(response);
    modelFailed = !result.valid;
    if (modelFailed) contextErrors.push('model: response was not valid review JSON');
    parsed = result;
    modelSummary = result.summary ?? '';
  } catch (error) {
    modelFailed = true;
    contextErrors.push(`model: ${error instanceof Error ? error.message : 'request failed'}`);
  }

  let verifiedModelFindings = filterVerifiedModelFindings(
    root,
    stage1Deterministic.changedFiles,
    parsed.findings,
    excludedFingerprints,
  );
  let verifierInvoked = false;
  let verifierRejectedCount = 0;
  if (!modelFailed && riskTier === 'deep') {
    const candidateBlocking = verifiedModelFindings.filter((item) => isBlockingFinding(item));
    if (candidateBlocking.length > 0) {
      verifierInvoked = true;
      const verified = await verifyDeepFindings(root, model, verifiedModelFindings, repoGuide);
      verifiedModelFindings = verified.findings;
      verifierRejectedCount = verified.rejectedCount;
    }
  }

  const runtimeFindings: SemanticFinding[] =
    runtimeVerify.status === 'FAIL'
      ? [
          {
            fingerprint: findingFingerprint({
              category: 'RUNTIME_VERIFY_FAILED',
              file: '.factory/runtime-verify.json',
              message: runtimeVerify.reason,
            }),
            severity: 'HIGH',
            category: 'RUNTIME_VERIFY_FAILED',
            origin: 'introduced',
            actionability: 'blocking',
            file: '.factory/runtime-verify.json',
            message: runtimeVerify.reason,
            evidence: ['.factory/runtime-verify.json'],
          },
        ]
      : runtimeVerify.status === 'BLOCKED'
        ? [
            {
              fingerprint: findingFingerprint({
                category: 'RUNTIME_VERIFY_BLOCKED',
                file: '.factory/runtime-verify.json',
                message: runtimeVerify.reason,
              }),
              severity: 'MEDIUM',
              category: 'RUNTIME_VERIFY_BLOCKED',
              origin: 'introduced',
              actionability: 'info',
              file: '.factory/runtime-verify.json',
              message: runtimeVerify.reason,
              evidence: ['.factory/runtime-verify.json'],
            },
          ]
        : [];
  const availabilityFindings: SemanticFinding[] = [
    ...(modelFailed
      ? [
          {
            fingerprint: findingFingerprint({
              category: 'SEMANTIC_REVIEW_UNAVAILABLE',
              message: 'The semantic review model did not return a valid response.',
            }),
            severity: 'HIGH',
            category: 'SEMANTIC_REVIEW_UNAVAILABLE',
            origin: 'introduced',
            actionability: 'blocking',
            message: 'The semantic review model did not return a valid response.',
            evidence: [],
          } satisfies SemanticFinding,
        ]
      : []),
    ...(contextConfigured &&
    contextErrors.some((item) => item.startsWith('MCP ') || item.startsWith('REST '))
      ? [
          {
            fingerprint: findingFingerprint({
              category: 'CONTEXT_UNAVAILABLE',
              message: 'Read-only factory-server context could not be fully loaded.',
            }),
            severity: 'HIGH',
            category: 'CONTEXT_UNAVAILABLE',
            origin: 'introduced',
            actionability: 'blocking',
            message: 'Read-only factory-server context could not be fully loaded.',
            evidence: contextErrors.filter(
              (item) => item.startsWith('MCP ') || item.startsWith('REST '),
            ),
          } satisfies SemanticFinding,
        ]
      : []),
  ];
  const findings = [
    ...localFindings,
    ...runtimeFindings,
    ...verifiedModelFindings,
    ...availabilityFindings,
  ];
  const blockingFindings = findings.filter((item) => isBlockingFinding(item));
  const preExistingFindings = findings.filter((item) => item.origin === 'pre_existing');
  const hasHardFailure = blockingFindings.length > 0;
  const verdict: ReviewResult['verdict'] = hasHardFailure
    ? 'CHANGES_REQUESTED'
    : (parsed.verdict ?? 'APPROVED');

  const stage2Semantic: Stage2Result = {
    modelId,
    riskTier,
    diffScope,
    reviewRound,
    ...(repoGuide ? { repoGuideLoaded: repoGuide.path } : {}),
    ...(verifierInvoked ? { verifierInvoked: true, verifierRejectedCount } : {}),
    ...(parsed.explainer.length > 0 ? { explainer: parsed.explainer } : {}),
    mcpToolsCalled: toolsCalled,
    findings,
    ...(contextErrors.length > 0 ? { contextErrors } : {}),
  };

  const explainerBlock =
    parsed.explainer.length > 0
      ? `\n\n#### 30-Second Change Explainer\n${parsed.explainer.map((line) => `- ${line}`).join('\n')}`
      : '';
  const findingsLine =
    blockingFindings.length === 0
      ? `No blocking issues found (${preExistingFindings.length} pre-existing non-blocking note(s)).`
      : `${blockingFindings.length} blocking finding(s), ${preExistingFindings.length} pre-existing note(s).`;
  const summary =
    modelSummary ||
    `### AgentCore Read-Only Review\n\n- **Round:** ${reviewRound}/${MAX_AUTO_REVIEW_ROUNDS} (${diffScope} diff) · **Risk Tier:** \`${riskTier}\`\n- **Stage 1 (Deterministic):** PASS (${stage1Deterministic.checks.length} checks)\n- **Stage 2 (Runtime Verify):** ${runtimeVerify.status} — ${runtimeVerify.reason}\n- **Stage 3 (Semantic & Security Review):** ${findingsLine} · verdict=${verdict}${explainerBlock}`;
  return {
    jobId: job.jobId,
    verdict,
    reviewRound,
    riskTier,
    stage1Deterministic,
    runtimeVerify,
    stage2Semantic,
    summaryMarkdown: summary,
    durationMs: Math.max(0, (options.now?.() ?? Date.now()) - startedAt),
  };
}

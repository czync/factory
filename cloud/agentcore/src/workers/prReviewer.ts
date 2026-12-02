import { execFileSync } from 'node:child_process';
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
import type { ReviewJob } from '../contract.ts';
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

export interface SemanticFinding {
  severity: FindingSeverity;
  category: string;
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

const SECRET_PATTERN =
  /(?:password|passwd|passphrase|secret|token|api[-_]?key|private[-_]?key|authorization|bearer)\s*[:=]\s*['"]?[^\s'"`]{8,}/i;
const SEMANTIC_RISK_PATTERN = /(?:sybase:\/\/|prod-solaris|\/opt\/custody\/sybase\/interfaces)/i;
const MAX_DIFF_CHARS = 80_000;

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

function diffText(root: string, job: ReviewJob): string {
  return runGit(root, [
    'diff',
    '--no-ext-diff',
    '--unified=3',
    `${job.baseSha}..${job.headSha}`,
    '--',
  ]).slice(0, MAX_DIFF_CHARS);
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

  const changedTexts = files.flatMap((path) => {
    const text = fileText(root, path);
    return text === null ? [] : [{ path, text }];
  });
  const secretHits = changedTexts
    .filter(({ text }) => SECRET_PATTERN.test(text))
    .map(({ path }) => path);
  checks.push(
    secretHits.length > 0
      ? check(
          'GUARD-SECRET',
          'WP-01',
          'error',
          'No apparent hard-coded credentials in changed text',
          secretHits.slice(0, 5),
          'Move credentials to Vault-backed configuration and remove them from source control.',
        )
      : pass(
          'GUARD-SECRET',
          'WP-01',
          'error',
          'No apparent hard-coded credentials in changed text',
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

  const rawDiff = diffText(root, job);
  for (const rule of guardrails.excuseCommentRules) {
    let pattern: RegExp;
    try {
      pattern = new RegExp(rule.pattern, 'i');
    } catch {
      continue;
    }
    const addedLines = rawDiff
      .split(/\r?\n/)
      .filter((line) => line.startsWith('+') && !line.startsWith('+++'));
    const hits = addedLines.some((line) => pattern.test(line)) ? ['PR diff'] : [];
    checks.push(
      hits.length > 0
        ? check(rule.id, 'WP-01', rule.severity, rule.title, hits, rule.remediation)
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

function localSemanticFindings(root: string, files: string[]): SemanticFinding[] {
  return files.flatMap((relativePath) => {
    const text = fileText(root, relativePath);
    if (text === null || !SEMANTIC_RISK_PATTERN.test(text)) return [];
    const match = text.split(/\r?\n/).findIndex((line) => SEMANTIC_RISK_PATTERN.test(line));
    return [
      {
        severity: 'HIGH',
        category: 'MIGRATION_SEMANTICS',
        file: relativePath,
        ...(match >= 0 ? { line: match + 1 } : {}),
        message:
          'Changed code contains a legacy Sybase or Solaris endpoint that requires migration review.',
        evidence: [relativePath],
      },
    ];
  });
}

function parseModelFindings(value: unknown): {
  verdict?: ReviewResult['verdict'];
  findings: SemanticFinding[];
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
    return [
      {
        severity: severity as SemanticFinding['severity'],
        category: asString(finding.category, 'SEMANTIC_REVIEW'),
        ...(typeof finding.file === 'string' ? { file: finding.file } : {}),
        ...(typeof finding.line === 'number' ? { line: finding.line } : {}),
        message: finding.message,
        evidence: asStringArray(finding.evidence),
      },
    ];
  });
  const verdict = asString(row.verdict).toUpperCase();
  return {
    ...(verdict === 'APPROVED' || verdict === 'CHANGES_REQUESTED' ? { verdict } : {}),
    findings,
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
  if (!trimmed) return { findings: [], valid: false };
  try {
    const parsed = parseModelFindings(JSON.parse(trimmed) as unknown);
    return { ...parsed, valid: parsed.verdict !== undefined };
  } catch {
    return { findings: [], valid: false };
  }
}

function promptForReview(job: ReviewJob, diff: string, context: Record<string, string>): string {
  return [
    'You are factory-pr-reviewer Stage 2. Produce JSON only.',
    'Review migration semantics, blast radius, shared database locks, and WP-00 evidence.',
    'You have read-only context. Do not propose a merge or mutate any external system.',
    `Job: ${JSON.stringify({ jobId: job.jobId, appId: job.appId, repo: job.repo, prNumber: job.prNumber })}`,
    `Diff:\n${diff || '(diff unavailable; rely on the deterministic checks)'}`,
    `MCP context:\n${JSON.stringify(context)}`,
    'Output {"verdict":"APPROVED"|"CHANGES_REQUESTED","findings":[{"severity":"LOW|MEDIUM|HIGH|CRITICAL","category":"...","file":"...","line":1,"message":"...","evidence":["..."]}],"summaryMarkdown":"..."}.',
  ].join('\n\n');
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
      ['agentkit_rules', { wp: 'WP-00' }],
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
): SemanticFinding[] {
  const changedSet = new Set(changed);
  return findings.filter((finding) => {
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

/** Execute Stage 1 and, only after it passes, the read-only semantic review. */
export async function reviewPr(
  job: ReviewJob,
  root: string,
  options: ReviewPrOptions = {},
): Promise<ReviewResult> {
  const startedAt = options.now?.() ?? Date.now();
  const stage1Deterministic = runDeterministicChecks(root, job);
  if (!stage1Deterministic.passed) {
    const blockers = stage1Deterministic.checks.filter((item) => item.status === 'BLOCKER');
    return {
      jobId: job.jobId,
      verdict: 'CHANGES_REQUESTED',
      stage1Deterministic,
      summaryMarkdown: `### AgentCore Read-Only Review\n\nStage 1 stopped after ${blockers.length} blocker(s). Stage 2 was not invoked.`,
      durationMs: Math.max(0, (options.now?.() ?? Date.now()) - startedAt),
    };
  }

  const runtimeVerify = evaluateRuntimeVerify(root, job);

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

  const localFindings = localSemanticFindings(root, stage1Deterministic.changedFiles);
  const model = options.modelClient ?? { converse };
  const modelId = process.env.BEDROCK_MODEL_ID?.trim() || 'offline-deterministic';
  let parsed: ReturnType<typeof parseModelFindings> = { findings: [] };
  let modelSummary = '';
  let modelFailed = false;
  try {
    const response = await model.converse(promptForReview(job, diffText(root, job), context));
    const result = parseModelResponse(response);
    modelFailed = !result.valid;
    if (modelFailed) contextErrors.push('model: response was not valid review JSON');
    parsed = result;
    modelSummary = result.summary ?? '';
  } catch (error) {
    modelFailed = true;
    contextErrors.push(`model: ${error instanceof Error ? error.message : 'request failed'}`);
  }
  const verifiedModelFindings = filterVerifiedModelFindings(
    root,
    stage1Deterministic.changedFiles,
    parsed.findings,
  );
  const runtimeFindings: SemanticFinding[] =
    runtimeVerify.status === 'FAIL'
      ? [
          {
            severity: 'HIGH',
            category: 'RUNTIME_VERIFY_FAILED',
            file: '.factory/runtime-verify.json',
            message: runtimeVerify.reason,
            evidence: ['.factory/runtime-verify.json'],
          },
        ]
      : runtimeVerify.status === 'BLOCKED'
        ? [
            {
              severity: 'MEDIUM',
              category: 'RUNTIME_VERIFY_BLOCKED',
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
            severity: 'HIGH',
            category: 'SEMANTIC_REVIEW_UNAVAILABLE',
            message: 'The semantic review model did not return a valid response.',
            evidence: [],
          } satisfies SemanticFinding,
        ]
      : []),
    ...(contextConfigured &&
    contextErrors.some((item) => item.startsWith('MCP ') || item.startsWith('REST '))
      ? [
          {
            severity: 'HIGH',
            category: 'CONTEXT_UNAVAILABLE',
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
  const hasHardFailure = findings.some(
    (item) => item.severity === 'HIGH' || item.severity === 'CRITICAL',
  );
  const verdict: ReviewResult['verdict'] = hasHardFailure
    ? 'CHANGES_REQUESTED'
    : (parsed.verdict ?? 'APPROVED');
  const stage2Semantic = {
    modelId,
    mcpToolsCalled: toolsCalled,
    findings,
    ...(contextErrors.length > 0 ? { contextErrors } : {}),
  };
  const summary =
    modelSummary ||
    `### AgentCore Read-Only Review\n\n- **Stage 1 (Deterministic):** PASS (${stage1Deterministic.checks.length} checks)\n- **Stage 2 (Runtime Verify):** ${runtimeVerify.status} — ${runtimeVerify.reason}\n- **Stage 3 (Semantic Review):** ${findings.length} verified finding(s) · verdict=${verdict}`;
  return {
    jobId: job.jobId,
    verdict,
    stage1Deterministic,
    runtimeVerify,
    stage2Semantic,
    summaryMarkdown: summary,
    durationMs: Math.max(0, (options.now?.() ?? Date.now()) - startedAt),
  };
}

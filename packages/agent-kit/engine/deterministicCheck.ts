import { createHash } from 'node:crypto';

export interface DeterministicCheckOutcome {
  ok: boolean;
  reason: string;
}

export interface RuntimeVerifyEvidence {
  schemaVersion?: string;
  appId: string;
  gitCommit: string;
  status: 'PASS' | 'FAIL' | 'BLOCKED';
  mode: 'dual_run_parity' | 'smoke_runtime' | 'batch_replay';
  comparatorVersion: string;
  fixtureDatasetSha256: string;
  legacyRunId?: string;
  targetRunId?: string;
  diffClusters: number;
  unexplainedDiffClusters: number;
  recordLevelDiffCount?: number;
  controlTotalDiff?: number;
  legacyDurationMs?: number;
  targetDurationMs?: number;
  maxDurationRatio?: number;
  blockedReason?: string;
  verifiedAt: string;
}

export interface SilentKillerRule {
  id: string;
  severity: 'error' | 'warn';
  title: string;
  extensions: string[];
  pattern: string;
  remediation: string;
}

export interface SilentKillerHit {
  ruleId: string;
  severity: 'error' | 'warn';
  title: string;
  filePath: string;
  line: string;
  remediation: string;
}

export function scanDiffForSilentKillers(
  diffText: string,
  rules: SilentKillerRule[],
): SilentKillerHit[] {
  if (!diffText || rules.length === 0) return [];
  const compiled = rules.flatMap((rule) => {
    try {
      return [
        {
          rule,
          regex: new RegExp(rule.pattern, 'i'),
          exts: rule.extensions.map((e) => e.toLowerCase()),
        },
      ];
    } catch {
      return [];
    }
  });

  const hits: SilentKillerHit[] = [];
  let currentFile = '';
  for (const rawLine of diffText.split(/\r?\n/)) {
    if (rawLine.startsWith('+++ b/')) {
      currentFile = rawLine.slice(6).trim();
      continue;
    }
    if (rawLine.startsWith('+++ ')) {
      currentFile = rawLine.slice(4).trim();
      continue;
    }
    if (!rawLine.startsWith('+') || rawLine.startsWith('+++')) continue;
    const added = rawLine.slice(1);
    const trimmed = added.trim();
    if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('--')) {
      continue;
    }
    const lowerFile = currentFile.toLowerCase();
    for (const item of compiled) {
      if (item.exts.length > 0 && !item.exts.some((ext) => lowerFile.endsWith(ext))) continue;
      if (item.regex.test(added)) {
        hits.push({
          ruleId: item.rule.id,
          severity: item.rule.severity,
          title: item.rule.title,
          filePath: currentFile || 'PR diff',
          line: trimmed.slice(0, 140),
          remediation: item.rule.remediation,
        });
      }
    }
  }
  return hits;
}

const SHA256_HEX = /^[a-f0-9]{64}$/i;

/**
 * Parse `git status --porcelain` without stripping the leading status column.
 * Fixes the bug where `.trim().slice(3)` truncated the first character of unstaged paths.
 */
export function parseGitPorcelainPaths(stdout: string): string[] {
  const paths: string[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    if (rawLine.length < 4) continue;
    const payload = rawLine.slice(3).trim();
    if (!payload) continue;
    const renameIdx = payload.indexOf(' -> ');
    const target = renameIdx >= 0 ? payload.slice(renameIdx + 4).trim() : payload;
    const unquoted =
      target.startsWith('"') && target.endsWith('"') ? target.slice(1, -1) : target;
    if (unquoted) paths.push(unquoted);
  }
  return [...new Set(paths)].sort();
}

/**
 * Strip YAML full-line and inline comments (outside quotes) so comment-only tokens cannot spoof checks.
 */
export function stripYamlComments(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => {
      let inSingle = false;
      let inDouble = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === "'" && !inDouble) inSingle = !inSingle;
        else if (ch === '"' && !inSingle && line[i - 1] !== '\\') inDouble = !inDouble;
        else if (ch === '#' && !inSingle && !inDouble) {
          return line.slice(0, i);
        }
      }
      return line;
    })
    .join('\n');
}

/**
 * Shared WP02-01 verifier: rejects `HEALTHCHECK NONE`, requires non-root USER and real HEALTHCHECK CMD.
 */
export function verifyHardenedDockerfileContent(content: string): DeterministicCheckOutcome {
  const activeLines = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));

  const hasFrom = activeLines.some((l) => /^FROM\s+/i.test(l));
  if (!hasFrom) return { ok: false, reason: 'Dockerfile missing FROM instruction' };

  const userLines = activeLines.filter((l) => /^USER\s+/i.test(l));
  if (userLines.length === 0) {
    return { ok: false, reason: 'Dockerfile missing non-root USER instruction' };
  }
  const lastUser = userLines[userLines.length - 1] ?? '';
  if (/^USER\s+(root|0)(?:[:\s]|$)/i.test(lastUser)) {
    return { ok: false, reason: `Final container runtime user is root (${lastUser})` };
  }

  const healthLines = activeLines.filter((l) => /^HEALTHCHECK\s+/i.test(l));
  if (healthLines.length === 0) {
    return { ok: false, reason: 'Dockerfile missing HEALTHCHECK instruction' };
  }
  const lastHealth = healthLines[healthLines.length - 1] ?? '';
  if (/^HEALTHCHECK\s+NONE\b/i.test(lastHealth)) {
    return { ok: false, reason: 'Dockerfile explicitly disables healthcheck via HEALTHCHECK NONE' };
  }
  if (!/\bCMD\b/i.test(lastHealth)) {
    return { ok: false, reason: 'Dockerfile HEALTHCHECK must define a CMD probe' };
  }

  return { ok: true, reason: `non-root (${lastUser}) + active HEALTHCHECK CMD verified` };
}

/**
 * Shared WP03-01 verifier: strips YAML comments first so commented-out templates cannot pass.
 */
export function verifyHarnessPipelineContent(
  content: string,
  expectedAppId?: string,
): DeterministicCheckOutcome {
  const active = stripYamlComments(content);
  if (!active.trim()) {
    return { ok: false, reason: 'Harness pipeline YAML has no active (non-comment) content' };
  }
  if (!/org\.factory_ecs_asis_v2\b/.test(active)) {
    return {
      ok: false,
      reason: 'Missing active template reference `org.factory_ecs_asis_v2`',
    };
  }
  if (!/(?:vaultMount:\s*["']?secret\/custody\/[a-z0-9_-]+|\bvault\b)/im.test(active)) {
    return { ok: false, reason: 'Missing active Vault secret mount/connector reference' };
  }
  if (expectedAppId && !new RegExp(`\\b${expectedAppId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(active)) {
    return {
      ok: false,
      reason: `Harness pipeline does not reference bound appId ${expectedAppId} in active YAML`,
    };
  }
  return { ok: true, reason: 'active org.factory_ecs_asis_v2 + Vault reference verified' };
}

/**
 * Shared WP04-02 verifier: requires explicit static + MDA observation provenance when sharedTables is empty.
 */
export function verifyWp04DbAlignmentContent(
  content: string,
  expectedAppId?: string,
): DeterministicCheckOutcome {
  let parsed: Record<string, unknown>;
  try {
    const raw = JSON.parse(content) as unknown;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { ok: false, reason: 'wp04-db-alignment.json must be a JSON object' };
    }
    parsed = raw as Record<string, unknown>;
  } catch {
    return { ok: false, reason: 'wp04-db-alignment.json is not valid JSON' };
  }

  if (expectedAppId && typeof parsed.appId === 'string' && parsed.appId.toUpperCase() !== expectedAppId.toUpperCase()) {
    return {
      ok: false,
      reason: `appId mismatch (manifest=${parsed.appId}, expected=${expectedAppId})`,
    };
  }

  if (parsed.aligned !== true) {
    return { ok: false, reason: 'wp04-db-alignment.json must set aligned=true' };
  }

  if (!Array.isArray(parsed.sharedTables)) {
    return { ok: false, reason: 'wp04-db-alignment.json missing sharedTables array' };
  }

  if (parsed.sharedTables.length === 0) {
    const hasObservation =
      (typeof parsed.mdaObservationWindow === 'string' && parsed.mdaObservationWindow.trim().length > 0) ||
      parsed.mdaAuditChecked === true ||
      (typeof parsed.staticScanSnapshotId === 'string' && parsed.staticScanSnapshotId.trim().length > 0);
    if (!hasObservation) {
      return {
        ok: false,
        reason:
          'sharedTables is empty without provenance (provide mdaObservationWindow, mdaAuditChecked: true, or staticScanSnapshotId)',
      };
    }
  }

  return {
    ok: true,
    reason: `aligned=true (${parsed.sharedTables.length} shared table(s) verified)`,
  };
}

/**
 * Verify the Golden Master evidence fields shared by the CLI and PR reviewer.
 * Byte-identical output needs no comparator; normalized output must name the comparator.
 */
export function verifyGoldenMasterEvidenceContent(value: unknown): DeterministicCheckOutcome {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, reason: 'goldenMaster must be a JSON object' };
  }
  const gm = value as Record<string, unknown>;
  if (gm.parityPassed !== true) {
    return { ok: false, reason: 'goldenMaster.parityPassed is not true' };
  }
  const hashFields = [
    'buildFingerprintSha256',
    'sampleDatasetSha256',
    'legacyOutputSha256',
    'targetOutputSha256',
  ] as const;
  for (const field of hashFields) {
    if (typeof gm[field] !== 'string' || !SHA256_HEX.test(gm[field])) {
      return { ok: false, reason: `goldenMaster.${field} must be a valid SHA-256 hex digest` };
    }
  }
  const byteEqual = gm.legacyOutputSha256 === gm.targetOutputSha256;
  const hasComparator =
    typeof gm.comparatorVersion === 'string' && gm.comparatorVersion.trim().length > 0;
  if (!byteEqual && !hasComparator) {
    return {
      ok: false,
      reason: 'legacyOutputSha256 differs from targetOutputSha256 without comparatorVersion provenance',
    };
  }
  return {
    ok: true,
    reason: byteEqual
      ? 'Golden Master byte-identical parity verified'
      : `Golden Master normalized parity verified (comparator=${String(gm.comparatorVersion)})`,
  };
}

/**
 * Shared WP00-01 / WP00-02 baseline content verifier.
 * Ensures golden_master_verified cannot pass with missing goldenMaster, parityPassed !== true,
 * or differing hashes lacking comparator provenance.
 */
export function verifyWp00BaselineContent(
  content: string,
  opts: { expectedAppId?: string; requireGoldenMaster?: boolean } = {},
): DeterministicCheckOutcome {
  let parsed: Record<string, unknown>;
  try {
    const raw = JSON.parse(content) as unknown;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { ok: false, reason: 'wp00-baseline.json must be a JSON object' };
    }
    parsed = raw as Record<string, unknown>;
  } catch {
    return { ok: false, reason: 'wp00-baseline.json is not valid JSON' };
  }

  if (parsed.wp !== 'WP-00') {
    return { ok: false, reason: 'wp00-baseline.json missing wp="WP-00"' };
  }
  if (typeof parsed.appId !== 'string' || !parsed.appId.trim()) {
    return { ok: false, reason: 'wp00-baseline.json missing appId' };
  }
  if (
    opts.expectedAppId &&
    parsed.appId.toUpperCase() !== opts.expectedAppId.toUpperCase()
  ) {
    return {
      ok: false,
      reason: `appId mismatch (manifest=${parsed.appId}, expected=${opts.expectedAppId})`,
    };
  }
  if (typeof parsed.baselineSha256 !== 'string' || !SHA256_HEX.test(parsed.baselineSha256)) {
    return { ok: false, reason: 'wp00-baseline.json missing valid 64-char baselineSha256' };
  }
  const files = parsed.files;
  if (!files || typeof files !== 'object' || Array.isArray(files) || Object.keys(files).length === 0) {
    return { ok: false, reason: 'wp00-baseline.json has empty files map' };
  }

  const level = parsed.verificationLevel;
  const gm =
    parsed.goldenMaster && typeof parsed.goldenMaster === 'object' && !Array.isArray(parsed.goldenMaster)
      ? (parsed.goldenMaster as Record<string, unknown>)
      : null;

  if (opts.requireGoldenMaster || level === 'golden_master_verified') {
    if (!gm) {
      return {
        ok: false,
        reason: 'golden_master_verified requires goldenMaster dual-run evidence object',
      };
    }
    return verifyGoldenMasterEvidenceContent(gm);
  }

  return {
    ok: true,
    reason: `WP-00 snapshot bound to ${parsed.appId} (${Object.keys(files).length} files)`,
  };
}

/**
 * Verify Layer 3 runtime/dual-run evidence artifact (`.factory/runtime-verify.json`).
 */
export function verifyRuntimeEvidenceContent(
  content: string,
  expectedHeadSha?: string,
  opts: { requireFinancialMetrics?: boolean; defaultMaxDurationRatio?: number } = {},
): { status: 'PASS' | 'FAIL' | 'BLOCKED'; reason: string; evidence?: RuntimeVerifyEvidence } {
  let parsed: RuntimeVerifyEvidence;
  try {
    parsed = JSON.parse(content) as RuntimeVerifyEvidence;
  } catch {
    return { status: 'FAIL', reason: 'runtime-verify.json is not valid JSON' };
  }
  if (!parsed || typeof parsed !== 'object') {
    return { status: 'FAIL', reason: 'runtime-verify.json must be a JSON object' };
  }
  if (expectedHeadSha && parsed.gitCommit && parsed.gitCommit !== expectedHeadSha) {
    return {
      status: 'FAIL',
      reason: `runtime-verify.json gitCommit (${parsed.gitCommit}) does not match PR headSha (${expectedHeadSha})`,
      evidence: parsed,
    };
  }
  if (parsed.status === 'BLOCKED') {
    return {
      status: 'BLOCKED',
      reason: parsed.blockedReason || 'Runtime verification explicitly marked BLOCKED',
      evidence: parsed,
    };
  }
  if (parsed.status !== 'PASS') {
    return {
      status: 'FAIL',
      reason: `Runtime verification status is ${String(parsed.status)}`,
      evidence: parsed,
    };
  }
  if (typeof parsed.unexplainedDiffClusters !== 'number' || parsed.unexplainedDiffClusters > 0) {
    return {
      status: 'FAIL',
      reason: `Runtime parity has ${String(parsed.unexplainedDiffClusters)} unexplained diff cluster(s)`,
      evidence: parsed,
    };
  }
  if (!SHA256_HEX.test(parsed.fixtureDatasetSha256 ?? '')) {
    return {
      status: 'FAIL',
      reason: 'runtime-verify.json missing valid fixtureDatasetSha256',
      evidence: parsed,
    };
  }
  if (
    opts.requireFinancialMetrics &&
    (typeof parsed.recordLevelDiffCount !== 'number' || typeof parsed.controlTotalDiff !== 'number')
  ) {
    return {
      status: 'FAIL',
      reason:
        'Financial dual-run parity requires both recordLevelDiffCount and controlTotalDiff (control total alone cannot mask offsetting errors)',
      evidence: parsed,
    };
  }
  if (typeof parsed.recordLevelDiffCount === 'number' && parsed.recordLevelDiffCount > 0) {
    return {
      status: 'FAIL',
      reason: `Record-level reconciliation failed with ${parsed.recordLevelDiffCount} mismatched transaction(s)`,
      evidence: parsed,
    };
  }
  if (typeof parsed.controlTotalDiff === 'number' && parsed.controlTotalDiff !== 0) {
    return {
      status: 'FAIL',
      reason: `Control total mismatch detected (controlTotalDiff=${parsed.controlTotalDiff})`,
      evidence: parsed,
    };
  }
  if (
    typeof parsed.legacyDurationMs === 'number' &&
    typeof parsed.targetDurationMs === 'number' &&
    parsed.legacyDurationMs > 0
  ) {
    const maxRatio = parsed.maxDurationRatio ?? opts.defaultMaxDurationRatio ?? 1.5;
    const ratio = parsed.targetDurationMs / parsed.legacyDurationMs;
    if (ratio > maxRatio) {
      return {
        status: 'FAIL',
        reason: `Batch/runtime duration regression: target (${parsed.targetDurationMs}ms) is ${ratio.toFixed(2)}x legacy (${parsed.legacyDurationMs}ms), exceeding ${maxRatio}x threshold`,
        evidence: parsed,
      };
    }
  }
  return {
    status: 'PASS',
    reason: `${parsed.mode} passed (comparator=${parsed.comparatorVersion}, diffClusters=${parsed.diffClusters}, unexplained=0)`,
    evidence: parsed,
  };
}

/**
 * Verify wave-level 6-slot readiness card (`.factory/wave-gate.json`) owned by Wave Lead / DBA / Ops.
 */
export function verifyWaveGateContent(
  content: string,
  expectedWaveId?: string,
): DeterministicCheckOutcome {
  let parsed: Record<string, unknown>;
  try {
    const raw = JSON.parse(content) as unknown;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { ok: false, reason: 'wave-gate.json must be a JSON object' };
    }
    parsed = raw as Record<string, unknown>;
  } catch {
    return { ok: false, reason: 'wave-gate.json is not valid JSON' };
  }

  if (typeof parsed.waveId !== 'string' || !parsed.waveId.trim()) {
    return { ok: false, reason: 'wave-gate.json missing waveId' };
  }
  if (expectedWaveId && parsed.waveId.toUpperCase() !== expectedWaveId.toUpperCase()) {
    return {
      ok: false,
      reason: `waveId mismatch (manifest=${parsed.waveId}, expected=${expectedWaveId})`,
    };
  }

  // Slot 1: Shared table single writer ownership
  if (!Array.isArray(parsed.sharedTableWriters)) {
    return { ok: false, reason: 'Slot 1 missing sharedTableWriters array' };
  }
  for (const item of parsed.sharedTableWriters) {
    const row = item as Record<string, unknown>;
    if (!row || typeof row.table !== 'string' || typeof row.singleWriterOwner !== 'string' || !row.singleWriterOwner.trim()) {
      return { ok: false, reason: 'Slot 1 sharedTableWriters entries must specify table and singleWriterOwner' };
    }
  }

  // Slot 2: Post-first-write rollback drill
  const rollback = parsed.rollbackPlan as Record<string, unknown> | undefined;
  if (!rollback || typeof rollback !== 'object') {
    return { ok: false, reason: 'Slot 2 missing rollbackPlan' };
  }
  if (typeof rollback.preFirstWriteStrategy !== 'string' || !rollback.preFirstWriteStrategy.trim()) {
    return { ok: false, reason: 'Slot 2 rollbackPlan missing preFirstWriteStrategy' };
  }
  if (typeof rollback.postFirstWriteStrategy !== 'string' || !rollback.postFirstWriteStrategy.trim()) {
    return { ok: false, reason: 'Slot 2 rollbackPlan missing postFirstWriteStrategy' };
  }
  if (rollback.dryRunVerified !== true || typeof rollback.dryRunEvidenceRef !== 'string' || !rollback.dryRunEvidenceRef.trim()) {
    return {
      ok: false,
      reason: 'Slot 2 rollbackPlan cannot be marked ready without dryRunVerified=true and dryRunEvidenceRef',
    };
  }
  if (typeof rollback.dbaSignOff !== 'string' || !rollback.dbaSignOff.trim()) {
    return { ok: false, reason: 'Slot 2 rollbackPlan missing dbaSignOff' };
  }

  // Slot 3: Batch window & rerun idempotency
  const batch = parsed.batchWindow as Record<string, unknown> | undefined;
  if (!batch || typeof batch !== 'object') {
    return { ok: false, reason: 'Slot 3 missing batchWindow' };
  }
  if (typeof batch.deadlineTime !== 'string' || !batch.deadlineTime.trim()) {
    return { ok: false, reason: 'Slot 3 batchWindow missing deadlineTime' };
  }
  if (batch.rerunIdempotencyVerified !== true) {
    return { ok: false, reason: 'Slot 3 batchWindow requires rerunIdempotencyVerified=true' };
  }

  // Slot 4: External consumers outside 78-app list
  if (!Array.isArray(parsed.externalConsumers)) {
    return { ok: false, reason: 'Slot 4 missing externalConsumers array' };
  }
  for (const c of parsed.externalConsumers) {
    const consumer = c as Record<string, unknown>;
    if (!consumer || typeof consumer.name !== 'string' || typeof consumer.owner !== 'string' || consumer.sampleVerified !== true) {
      return { ok: false, reason: 'Slot 4 externalConsumers entries require name, owner, and sampleVerified=true' };
    }
  }

  // Slot 5: Test data & natural noise baseline
  const data = parsed.testDataBaseline as Record<string, unknown> | undefined;
  if (!data || typeof data !== 'object') {
    return { ok: false, reason: 'Slot 5 missing testDataBaseline' };
  }
  if (typeof data.fixtureDatasetSha256 !== 'string' || !SHA256_HEX.test(data.fixtureDatasetSha256)) {
    return { ok: false, reason: 'Slot 5 testDataBaseline missing valid fixtureDatasetSha256' };
  }
  if (data.crossTableIntegrityPreserved !== true) {
    return { ok: false, reason: 'Slot 5 testDataBaseline requires crossTableIntegrityPreserved=true' };
  }

  // Slot 6: SME capacity & legacy decommission criteria
  const gov = parsed.governance as Record<string, unknown> | undefined;
  if (!gov || typeof gov !== 'object') {
    return { ok: false, reason: 'Slot 6 missing governance' };
  }
  if (typeof gov.smeOwner !== 'string' || !gov.smeOwner.trim()) {
    return { ok: false, reason: 'Slot 6 governance missing smeOwner' };
  }
  if (typeof gov.decommissionCriteria !== 'string' || !gov.decommissionCriteria.trim()) {
    return { ok: false, reason: 'Slot 6 governance missing decommissionCriteria' };
  }

  return {
    ok: true,
    reason: `Wave ${parsed.waveId} readiness card verified (6/6 slots green, rollback drill=${String(rollback.dryRunEvidenceRef)})`,
  };
}

/**
 * Recompute and verify `.factory/evidence-manifest.json` integrity against PR headSha.
 */
export function verifyEvidenceManifestContent(
  content: string,
  expectedHeadSha?: string,
): DeterministicCheckOutcome {
  let parsed: Record<string, unknown>;
  try {
    const raw = JSON.parse(content) as unknown;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { ok: false, reason: 'evidence-manifest.json must be a JSON object' };
    }
    parsed = raw as Record<string, unknown>;
  } catch {
    return { ok: false, reason: 'evidence-manifest.json is not valid JSON' };
  }

  const claimedHash = parsed.evidence_sha256;
  if (typeof claimedHash !== 'string' || !SHA256_HEX.test(claimedHash)) {
    return { ok: false, reason: 'evidence-manifest.json missing valid evidence_sha256' };
  }

  const { evidence_sha256: _ignored, ...rest } = parsed;
  const recomputed = createHash('sha256').update(JSON.stringify(rest), 'utf8').digest('hex');
  if (recomputed !== claimedHash) {
    return { ok: false, reason: 'evidence-manifest.json SHA-256 tamper detected' };
  }
  if (expectedHeadSha && parsed.gitCommit !== expectedHeadSha) {
    return {
      ok: false,
      reason: `evidence-manifest.json gitCommit (${String(parsed.gitCommit)}) does not match headSha (${expectedHeadSha})`,
    };
  }
  if (parsed.status !== 'passed') {
    return { ok: false, reason: `evidence-manifest.json status is ${String(parsed.status)}` };
  }
  return { ok: true, reason: `evidence_sha256 verified (${claimedHash.slice(0, 12)})` };
}

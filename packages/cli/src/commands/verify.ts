import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  existsSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
} from 'node:fs';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import {
  parseGitPorcelainPaths,
  scanDiffForSilentKillers,
  verifyGoldenMasterEvidenceContent,
  verifyHardenedDockerfileContent,
  verifyHarnessPipelineContent,
  verifyWaveGateContent,
  verifyWp00BaselineContent,
  verifyWp04DbAlignmentContent,
} from '../../../agent-kit/engine/deterministicCheck.ts';
import type { SilentKillerRule } from '../../../agent-kit/engine/deterministicCheck.ts';
import { checkUnregisteredSharedTableWrites } from '../../../scanner/gate.ts';
import {
  AGENT_KIT_DIR,
  APP_ID_PATTERN,
  REPO_ROOT,
  deriveAppParams,
  resolveContainedPath,
  writeFileSafeContained,
} from '../lib/derive.ts';

interface Rule {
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

interface WorkPackageDef {
  id: string;
  title: string;
  required: boolean;
  summary: string;
}

interface ManifestFile {
  version: string;
  workPackages: WorkPackageDef[];
}

export interface VerifyOptions {
  wp?: string;
  app?: string;
  initBaseline?: boolean;
  goldenMasterReport?: string;
  checkGuardrails?: boolean;
  writeEvidence?: boolean;
}

interface GuardrailExcuseRule {
  id: string;
  severity: 'error' | 'warn';
  title: string;
  pattern: string;
  remediation: string;
}

interface GuardrailsConfig {
  version: string;
  frozenPaths: string[];
  requiredCommitTrailers: string[];
  asIsMaxChangedFilesWarning: number;
  excuseCommentRules: GuardrailExcuseRule[];
  silentKillerRules?: SilentKillerRule[];
}

export interface GuardrailCheckSummary {
  frozenBaselineUntouched: boolean;
  excuseCommentHits: number;
  trailerChecked: boolean;
  missingTrailers: string[];
  changedFilesCount: number;
}

export interface VerifySummary {
  target: string;
  rulesExecuted: number;
  filesScanned: number;
  skippedSymlinks: number;
  skippedOversize: number;
  skippedBinary: number;
  skippedExcludedDirs: number;
  errors: number;
  warnings: number;
  guardrails?: GuardrailCheckSummary;
  evidencePath?: string;
}

export interface GoldenMasterEvidence {
  buildFingerprintSha256: string;
  sampleDatasetSha256: string;
  legacyOutputSha256: string;
  targetOutputSha256: string;
  parityPassed: boolean;
  comparatorVersion?: string;
  verifiedAt: string;
}

interface BaselineManifest {
  wp: 'WP-00';
  appId: string;
  appSlug: string;
  verificationLevel: 'snapshot_verified' | 'golden_master_verified';
  generatedBy: '@factory/cli';
  agentKitVersion: string;
  gitCommit: string | null;
  fileCount: number;
  baselineSha256: string;
  files: Record<string, string>;
  goldenMaster?: GoldenMasterEvidence;
  createdAt: string;
}

const MAX_IN_MEMORY_SCAN_BYTES = 10 * 1024 * 1024; // 10 MiB in-memory fast path; >10 MiB uses streaming scan
const MAX_HASH_FILE_BYTES = 100 * 1024 * 1024; // 100 MiB streaming SHA-256 & pattern scan ceiling
const MAX_BASELINE_MANIFEST_BYTES = 2 * 1024 * 1024; // 2 MiB parity ceiling shared with factory-server
const HASH_CHUNK_BYTES = 64 * 1024;
const STREAM_OVERLAP_CHARS = 4096;
const BINARY_SNIFF_BYTES = 8 * 1024;
const MAX_SAMPLE_HITS = 3;

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// Never blindly ignore "packages" — monorepo application code lives under packages/.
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

function loadRepoExcludePaths(root: string): Set<string> {
  const excluded = new Set<string>();

  // Exclude @factory/agent-kit's own rule definitions only when scanning the factory repo itself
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
              excluded.add(resolveContainedPath(root, item.trim()));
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

interface WalkResult {
  files: Array<{ abs: string; size: number }>;
  skippedSymlinks: number;
  skippedOversize: number;
  skippedExcludedDirs: number;
  unreadablePaths: string[];
  oversizeHashPaths: string[];
}

function walkRegularFiles(root: string, excludedAbsDirs: Set<string>): WalkResult {
  const result: WalkResult = {
    files: [],
    skippedSymlinks: 0,
    skippedOversize: 0,
    skippedExcludedDirs: 0,
    unreadablePaths: [],
    oversizeHashPaths: [],
  };

  const visit = (dir: string) => {
    let entries: string[];
    try {
      entries = readdirSync(dir).sort(compareCodeUnits);
    } catch {
      result.unreadablePaths.push(relative(root, dir) || '.');
      return;
    }

    for (const entry of entries) {
      if (DEFAULT_IGNORED_DIRS.has(entry)) continue;
      const full = join(dir, entry);
      if (excludedAbsDirs.has(full)) {
        result.skippedExcludedDirs++;
        continue;
      }

      let stat;
      try {
        stat = lstatSync(full);
      } catch {
        result.unreadablePaths.push(relative(root, full));
        continue;
      }

      if (stat.isSymbolicLink()) {
        result.skippedSymlinks++;
        continue;
      }

      if (stat.isDirectory()) {
        visit(full);
      } else if (stat.isFile()) {
        if (stat.size > MAX_HASH_FILE_BYTES) {
          result.skippedOversize++;
          result.oversizeHashPaths.push(relative(root, full));
        } else {
          result.files.push({ abs: full, size: stat.size });
        }
      }
    }
  };

  visit(root);
  return result;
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

function isBinaryFilePrefix(filePath: string): boolean {
  const fd = openSync(filePath, 'r');
  try {
    const probe = Buffer.allocUnsafe(BINARY_SNIFF_BYTES);
    const bytesRead = readSync(fd, probe, 0, probe.length, 0);
    return probe.subarray(0, bytesRead).includes(0);
  } finally {
    closeSync(fd);
  }
}

function computeWorkspaceDigests(
  root: string,
  files: Array<{ abs: string; size: number }>,
): { fileHashes: Record<string, string>; baselineSha256: string; unreadableFiles: string[] } {
  const fileHashes: Record<string, string> = {};
  const unreadableFiles: string[] = [];
  const sortedRel = files
    .map(({ abs }) => ({ abs, rel: relative(root, abs).split('\\').join('/') }))
    .sort((a, b) => compareCodeUnits(a.rel, b.rel));

  const aggregate = createHash('sha256');
  for (const { abs, rel } of sortedRel) {
    try {
      const hex = hashRegularFileSha256(abs);
      fileHashes[rel] = hex;
      aggregate.update(`${rel}\0${hex}\n`);
    } catch {
      unreadableFiles.push(rel);
    }
  }

  return {
    fileHashes,
    baselineSha256: aggregate.digest('hex'),
    unreadableFiles,
  };
}

function readGitCommitHead(root: string): string | null {
  try {
    const res = spawnSync('git', ['rev-parse', 'HEAD'], {
      cwd: root,
      encoding: 'utf8',
      timeout: 1500,
    });
    if (res.status === 0 && res.stdout) {
      const sha = res.stdout.trim();
      return /^[a-f0-9]{40}$/i.test(sha) ? sha : null;
    }
  } catch {
    // Optional git metadata
  }
  return null;
}

export function compilePatternMatcher(
  pattern: string,
  caseSensitive?: boolean,
): (text: string) => boolean {
  // Default: Unix paths starting with '/' are case-sensitive; hostnames/URIs/Docker directives are case-insensitive.
  const isCaseSensitive = caseSensitive ?? pattern.startsWith('/');
  const unescaped = pattern.replaceAll('\\.', '.').replaceAll('\\/', '/');
  const hasRegexMeta = /[\\^$*+?()[\]{}|]/.test(unescaped);
  if (!hasRegexMeta) {
    if (isCaseSensitive) {
      return (text: string) => text.includes(unescaped);
    }
    const lowerNeedle = unescaped.toLowerCase();
    return (text: string) => text.toLowerCase().includes(lowerNeedle);
  }
  const regex = new RegExp(pattern, isCaseSensitive ? 'm' : 'im');
  return (text: string) => regex.test(text);
}

function compileFileNameMatcher(
  filePattern: string | undefined,
): ((fileName: string) => boolean) | null {
  if (!filePattern) return null;
  const regex = new RegExp(filePattern, 'i');
  return (fileName: string) => regex.test(fileName);
}

interface CompiledPatternRule {
  rule: Rule & { pattern: string };
  fileMatches: ((fileName: string) => boolean) | null;
  matches: (text: string) => boolean;
  hitCount: number;
  samples: string[];
  incompleteReasons: string[];
}

function streamScanLargeTextFile(
  filePath: string,
  relPath: string,
  applicableRules: CompiledPatternRule[],
): { isBinary: boolean } {
  const fd = openSync(filePath, 'r');
  try {
    const chunkBuf = Buffer.allocUnsafe(HASH_CHUNK_BYTES);
    const decoder = new StringDecoder('utf8');
    const matchedInThisFile = new Set<string>();
    let overlap = '';
    let firstChunk = true;
    let bytesRead = 0;

    while ((bytesRead = readSync(fd, chunkBuf, 0, chunkBuf.length, null)) > 0) {
      const slice = chunkBuf.subarray(0, bytesRead);
      if (slice.includes(0)) {
        return { isBinary: true };
      }
      firstChunk = false;
      const decoded = decoder.write(slice);
      if (!decoded) continue;

      const windowText = overlap + decoded;
      for (const compiled of applicableRules) {
        if (matchedInThisFile.has(compiled.rule.id)) continue;
        if (compiled.matches(windowText)) {
          matchedInThisFile.add(compiled.rule.id);
          compiled.hitCount++;
          if (compiled.samples.length < MAX_SAMPLE_HITS) {
            compiled.samples.push(relPath);
          }
        }
      }

      if (matchedInThisFile.size === applicableRules.length) {
        return { isBinary: false };
      }

      if (windowText.length > STREAM_OVERLAP_CHARS) {
        const tailStart = windowText.length - STREAM_OVERLAP_CHARS;
        const newlineIdx = windowText.indexOf('\n', tailStart);
        overlap =
          newlineIdx !== -1 && newlineIdx < windowText.length - 256
            ? windowText.slice(newlineIdx + 1)
            : windowText.slice(tailStart);
      } else {
        overlap = windowText;
      }
    }

    const finalText = overlap + decoder.end();
    if (!firstChunk && finalText) {
      for (const compiled of applicableRules) {
        if (matchedInThisFile.has(compiled.rule.id)) continue;
        if (compiled.matches(finalText)) {
          matchedInThisFile.add(compiled.rule.id);
          compiled.hitCount++;
          if (compiled.samples.length < MAX_SAMPLE_HITS) {
            compiled.samples.push(relPath);
          }
        }
      }
    }

    return { isBinary: false };
  } finally {
    closeSync(fd);
  }
}

function parseGoldenMasterReport(filePath: string): GoldenMasterEvidence {
  const abs = resolve(filePath);
  const stat = lstatSync(abs);
  if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 512 * 1024) {
    throw new Error(`Invalid Golden Master report file: "${abs}"`);
  }
  const parsed = JSON.parse(readFileSync(abs, 'utf8')) as Partial<GoldenMasterEvidence>;
  const isHex64 = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/i.test(v);
  if (
    !isHex64(parsed.buildFingerprintSha256) ||
    !isHex64(parsed.sampleDatasetSha256) ||
    !isHex64(parsed.legacyOutputSha256) ||
    !isHex64(parsed.targetOutputSha256) ||
    typeof parsed.parityPassed !== 'boolean'
  ) {
    throw new Error(
      `Golden Master report "${abs}" must include 64-hex buildFingerprintSha256, sampleDatasetSha256, legacyOutputSha256, targetOutputSha256, and boolean parityPassed.`,
    );
  }
  if (parsed.parityPassed === true) {
    const evidenceCheck = verifyGoldenMasterEvidenceContent(parsed);
    if (!evidenceCheck.ok) {
      throw new Error(`Golden Master report "${abs}" is not verified: ${evidenceCheck.reason}`);
    }
  }
  return {
    buildFingerprintSha256: parsed.buildFingerprintSha256.toLowerCase(),
    sampleDatasetSha256: parsed.sampleDatasetSha256.toLowerCase(),
    legacyOutputSha256: parsed.legacyOutputSha256.toLowerCase(),
    targetOutputSha256: parsed.targetOutputSha256.toLowerCase(),
    parityPassed: parsed.parityPassed,
    ...(typeof parsed.comparatorVersion === 'string' && parsed.comparatorVersion.trim()
      ? { comparatorVersion: parsed.comparatorVersion.trim() }
      : {}),
    verifiedAt:
      typeof parsed.verifiedAt === 'string' && parsed.verifiedAt.trim()
        ? parsed.verifiedAt
        : new Date().toISOString(),
  };
}

function verifyBaselineIntegrity(
  root: string,
  relTarget: string,
  walk: WalkResult,
  expectedAppId?: string,
): {
  snapshotOk: boolean;
  goldenMasterOk: boolean;
  reason: string;
  goldenMasterReason: string;
} {
  let baselinePath: string;
  try {
    baselinePath = resolveContainedPath(root, relTarget);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Invalid baseline path';
    return { snapshotOk: false, goldenMasterOk: false, reason: msg, goldenMasterReason: msg };
  }

  if (!existsSync(baselinePath)) {
    const msg = `Missing ${relTarget}`;
    return { snapshotOk: false, goldenMasterOk: false, reason: msg, goldenMasterReason: msg };
  }

  let stat;
  try {
    stat = lstatSync(baselinePath);
  } catch {
    const msg = `Cannot stat ${relTarget}`;
    return { snapshotOk: false, goldenMasterOk: false, reason: msg, goldenMasterReason: msg };
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    const msg = `${relTarget} must be a regular non-symlink file`;
    return { snapshotOk: false, goldenMasterOk: false, reason: msg, goldenMasterReason: msg };
  }
  if (stat.size > MAX_BASELINE_MANIFEST_BYTES) {
    const msg = `${relTarget} exceeds ${MAX_BASELINE_MANIFEST_BYTES} bytes limit (${stat.size} bytes)`;
    return { snapshotOk: false, goldenMasterOk: false, reason: msg, goldenMasterReason: msg };
  }

  let baselineContent: string;
  let parsed: Partial<BaselineManifest>;
  try {
    baselineContent = readFileSync(baselinePath, 'utf8');
    parsed = JSON.parse(baselineContent) as Partial<BaselineManifest>;
  } catch {
    const msg = `${relTarget} is not valid JSON`;
    return { snapshotOk: false, goldenMasterOk: false, reason: msg, goldenMasterReason: msg };
  }

  const sharedSnapshotCheck = verifyWp00BaselineContent(baselineContent, {
    expectedAppId,
  });
  if (!sharedSnapshotCheck.ok) {
    return {
      snapshotOk: false,
      goldenMasterOk: false,
      reason: sharedSnapshotCheck.reason,
      goldenMasterReason: sharedSnapshotCheck.reason,
    };
  }

  if (
    parsed.wp !== 'WP-00' ||
    typeof parsed.baselineSha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(parsed.baselineSha256) ||
    typeof parsed.fileCount !== 'number' ||
    parsed.fileCount <= 0 ||
    !parsed.files ||
    typeof parsed.files !== 'object' ||
    Object.keys(parsed.files).length !== parsed.fileCount
  ) {
    const msg = `${relTarget} lacks a valid non-empty SHA-256 manifest; re-run \`factory verify --init-baseline --app <appId>\``;
    return { snapshotOk: false, goldenMasterOk: false, reason: msg, goldenMasterReason: msg };
  }

  if (typeof parsed.appId !== 'string' || !APP_ID_PATTERN.test(parsed.appId)) {
    const msg = `${relTarget} is missing bound appId; re-run \`factory verify --init-baseline --app <appId>\``;
    return { snapshotOk: false, goldenMasterOk: false, reason: msg, goldenMasterReason: msg };
  }

  const manifestAppId = parsed.appId.toUpperCase();
  if (expectedAppId && manifestAppId !== expectedAppId) {
    const msg = `${relTarget} is bound to ${manifestAppId}, refusing to verify foreign app ${expectedAppId}`;
    return { snapshotOk: false, goldenMasterOk: false, reason: msg, goldenMasterReason: msg };
  }

  if (walk.oversizeHashPaths.length > 0) {
    const msg = `Workspace contains ${walk.oversizeHashPaths.length} file(s) exceeding ${MAX_HASH_FILE_BYTES} bytes (${walk.oversizeHashPaths.slice(0, 3).join(', ')})`;
    return { snapshotOk: false, goldenMasterOk: false, reason: msg, goldenMasterReason: msg };
  }

  const { fileHashes, baselineSha256, unreadableFiles } = computeWorkspaceDigests(root, walk.files);
  if (unreadableFiles.length > 0) {
    const msg = `Could not read ${unreadableFiles.length} file(s) during baseline verification`;
    return { snapshotOk: false, goldenMasterOk: false, reason: msg, goldenMasterReason: msg };
  }

  const manifestKeys = Object.keys(parsed.files);
  const actualKeys = Object.keys(fileHashes);
  const drifted: string[] = [];

  if (manifestKeys.length !== actualKeys.length) {
    const allKeys = new Set([...manifestKeys, ...actualKeys]);
    for (const k of allKeys) {
      if (parsed.files[k] !== fileHashes[k]) {
        drifted.push(k);
        if (drifted.length >= 3) break;
      }
    }
    const msg = `WP-00 file set mismatch (${drifted.join(', ') || 'file count changed'})`;
    return { snapshotOk: false, goldenMasterOk: false, reason: msg, goldenMasterReason: msg };
  }

  for (const rel of actualKeys) {
    const expectedHex = parsed.files[rel];
    if (
      !Object.prototype.hasOwnProperty.call(parsed.files, rel) ||
      typeof expectedHex !== 'string' ||
      !/^[a-f0-9]{64}$/.test(expectedHex) ||
      expectedHex !== fileHashes[rel]
    ) {
      drifted.push(rel);
      if (drifted.length >= 3) break;
    }
  }

  if (drifted.length > 0 || baselineSha256 !== parsed.baselineSha256) {
    const msg = `WP-00 SHA-256 digest mismatch (${drifted.join(', ') || 'aggregate digest mismatch'})`;
    return { snapshotOk: false, goldenMasterOk: false, reason: msg, goldenMasterReason: msg };
  }

  const sharedGoldenMasterCheck = verifyWp00BaselineContent(baselineContent, {
    expectedAppId,
    requireGoldenMaster: true,
  });

  return {
    snapshotOk: true,
    goldenMasterOk: sharedGoldenMasterCheck.ok,
    reason: `snapshot_verified (appId=${manifestAppId}, ${actualKeys.length} files)`,
    goldenMasterReason: sharedGoldenMasterCheck.ok
      ? `golden_master_verified (appId=${manifestAppId}; ${sharedGoldenMasterCheck.reason})`
      : `snapshot_verified only for ${manifestAppId}; ${sharedGoldenMasterCheck.reason}`,
  };
}

function verifyHardenedDockerfile(
  root: string,
  relTarget: string,
): { ok: boolean; reason?: string } {
  let targetAbs: string;
  try {
    targetAbs = resolveContainedPath(root, relTarget);
  } catch {
    return { ok: false, reason: `Invalid path ${relTarget}` };
  }
  if (!existsSync(targetAbs)) {
    return { ok: false, reason: `Missing required ${relTarget}` };
  }
  const stat = lstatSync(targetAbs);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 512 * 1024) {
    return { ok: false, reason: `${relTarget} must be a regular non-symlink file` };
  }

  const content = readFileSync(targetAbs, 'utf8');
  return verifyHardenedDockerfileContent(content);
}

function verifyHarnessPipelineSpec(
  root: string,
  relTarget: string,
  expectedAppId?: string,
): { ok: boolean; reason?: string } {
  let targetAbs: string;
  try {
    targetAbs = resolveContainedPath(root, relTarget);
  } catch {
    return { ok: false, reason: `Invalid path ${relTarget}` };
  }
  if (!existsSync(targetAbs)) {
    return { ok: false, reason: `Missing required ${relTarget}` };
  }
  const stat = lstatSync(targetAbs);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 512 * 1024) {
    return { ok: false, reason: `${relTarget} must be a regular non-symlink file` };
  }

  const text = readFileSync(targetAbs, 'utf8');
  return verifyHarnessPipelineContent(text, expectedAppId);
}

function verifyWp04DbAlignment(
  root: string,
  relTarget: string,
  expectedAppId?: string,
): { ok: boolean; reason?: string } {
  let targetAbs: string;
  try {
    targetAbs = resolveContainedPath(root, relTarget);
  } catch {
    return { ok: false, reason: `Invalid path ${relTarget}` };
  }
  if (!existsSync(targetAbs)) {
    return {
      ok: false,
      reason: `Missing ${relTarget} (CodeGraph + Sybase MDA dependency reconciliation unverified)`,
    };
  }
  const stat = lstatSync(targetAbs);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 512 * 1024) {
    return { ok: false, reason: `${relTarget} must be a regular non-symlink JSON file` };
  }

  return verifyWp04DbAlignmentContent(readFileSync(targetAbs, 'utf8'), expectedAppId);
}

export async function runVerifyCommand(
  targetDir: string,
  opts: VerifyOptions,
): Promise<VerifySummary> {
  const root = resolve(targetDir || '.');
  if (!existsSync(root) || !lstatSync(root).isDirectory()) {
    console.error(`\n[error] Target directory does not exist or is not a directory: ${root}\n`);
    process.exitCode = 1;
    return {
      target: root,
      rulesExecuted: 0,
      filesScanned: 0,
      skippedSymlinks: 0,
      skippedOversize: 0,
      skippedBinary: 0,
      skippedExcludedDirs: 0,
      errors: 1,
      warnings: 0,
    };
  }

  if (opts.initBaseline && opts.writeEvidence) {
    console.error(
      '\n[error] `--init-baseline` cannot be combined with `--write-evidence`; initialize the baseline first, then run verification with evidence generation separately.\n',
    );
    process.exitCode = 1;
    return {
      target: root,
      rulesExecuted: 0,
      filesScanned: 0,
      skippedSymlinks: 0,
      skippedOversize: 0,
      skippedBinary: 0,
      skippedExcludedDirs: 0,
      errors: 1,
      warnings: 0,
    };
  }

  const rawAppOption = opts.app?.trim() || process.env.FACTORY_APP_ID?.trim() || undefined;
  let derivedApp: ReturnType<typeof deriveAppParams> | undefined;
  if (rawAppOption) {
    derivedApp = deriveAppParams(rawAppOption);
  }

  const manifest = JSON.parse(
    readFileSync(resolve(AGENT_KIT_DIR, 'manifest.json'), 'utf8'),
  ) as ManifestFile;
  const rulesFile = JSON.parse(
    readFileSync(resolve(AGENT_KIT_DIR, 'rules/work-packages.json'), 'utf8'),
  ) as { version: string; rules: Rule[] };

  const excludedDirs = loadRepoExcludePaths(root);

  if (opts.initBaseline) {
    if (!derivedApp) {
      console.error(
        '\n[error] `--init-baseline` requires `--app <appId>` (e.g. `factory verify --init-baseline --app APP-012`) to bind the baseline manifest to a specific application.\n',
      );
      process.exitCode = 1;
      return {
        target: root,
        rulesExecuted: 0,
        filesScanned: 0,
        skippedSymlinks: 0,
        skippedOversize: 0,
        skippedBinary: 0,
        skippedExcludedDirs: 0,
        errors: 1,
        warnings: 0,
      };
    }

    let goldenMaster: GoldenMasterEvidence | undefined;
    const defaultGmPath = join(root, '.factory', 'golden-master.json');
    if (opts.goldenMasterReport) {
      goldenMaster = parseGoldenMasterReport(opts.goldenMasterReport);
    } else if (existsSync(defaultGmPath)) {
      goldenMaster = parseGoldenMasterReport(defaultGmPath);
    }

    const walk = walkRegularFiles(root, excludedDirs);
    if (walk.unreadablePaths.length > 0 || walk.oversizeHashPaths.length > 0) {
      const problems = [...walk.unreadablePaths, ...walk.oversizeHashPaths].slice(0, 3).join(', ');
      console.error(`\n[error] Cannot initialize WP-00 baseline; unhashable paths: ${problems}\n`);
      process.exitCode = 1;
      return {
        target: root,
        rulesExecuted: 0,
        filesScanned: walk.files.length,
        skippedSymlinks: walk.skippedSymlinks,
        skippedOversize: walk.skippedOversize,
        skippedBinary: 0,
        skippedExcludedDirs: walk.skippedExcludedDirs,
        errors: 1,
        warnings: 0,
      };
    }

    if (walk.files.length === 0) {
      console.error(
        '\n[error] Cannot initialize WP-00 baseline on an empty directory (0 regular files found).\n',
      );
      process.exitCode = 1;
      return {
        target: root,
        rulesExecuted: 0,
        filesScanned: 0,
        skippedSymlinks: walk.skippedSymlinks,
        skippedOversize: walk.skippedOversize,
        skippedBinary: 0,
        skippedExcludedDirs: walk.skippedExcludedDirs,
        errors: 1,
        warnings: 0,
      };
    }

    const { fileHashes, baselineSha256, unreadableFiles } = computeWorkspaceDigests(
      root,
      walk.files,
    );
    if (unreadableFiles.length > 0) {
      console.error(
        `\n[error] Cannot hash unreadable file(s): ${unreadableFiles.slice(0, 3).join(', ')}\n`,
      );
      process.exitCode = 1;
      return {
        target: root,
        rulesExecuted: 0,
        filesScanned: walk.files.length,
        skippedSymlinks: walk.skippedSymlinks,
        skippedOversize: walk.skippedOversize,
        skippedBinary: 0,
        skippedExcludedDirs: walk.skippedExcludedDirs,
        errors: 1,
        warnings: 0,
      };
    }

    const verificationLevel: BaselineManifest['verificationLevel'] = goldenMaster?.parityPassed
      ? 'golden_master_verified'
      : 'snapshot_verified';

    const baselinePayload: BaselineManifest = {
      wp: 'WP-00',
      appId: derivedApp.appId,
      appSlug: derivedApp.appSlug,
      verificationLevel,
      generatedBy: '@factory/cli',
      agentKitVersion: rulesFile.version,
      gitCommit: readGitCommitHead(root),
      fileCount: Object.keys(fileHashes).length,
      baselineSha256,
      files: fileHashes,
      ...(goldenMaster ? { goldenMaster } : {}),
      createdAt: new Date().toISOString(),
    };

    const serialized = `${JSON.stringify(baselinePayload, null, 2)}\n`;
    const serializedBytes = Buffer.byteLength(serialized, 'utf8');
    if (serializedBytes > MAX_BASELINE_MANIFEST_BYTES) {
      console.error(
        `\n[error] Generated WP-00 manifest (${serializedBytes} bytes) exceeds ${MAX_BASELINE_MANIFEST_BYTES}-byte server verification limit. Configure .factory/verify-config.json excludes.\n`,
      );
      process.exitCode = 1;
      return {
        target: root,
        rulesExecuted: 0,
        filesScanned: baselinePayload.fileCount,
        skippedSymlinks: walk.skippedSymlinks,
        skippedOversize: walk.skippedOversize,
        skippedBinary: 0,
        skippedExcludedDirs: walk.skippedExcludedDirs,
        errors: 1,
        warnings: 0,
      };
    }

    const baselinePath = writeFileSafeContained(
      root,
      '.factory/wp00-baseline.json',
      serialized,
      0o600,
    );
    console.log(
      `[ok] Created WP-00 baseline manifest (${verificationLevel}, appId=${derivedApp.appId}, ${baselinePayload.fileCount} files, sha256:${baselineSha256.slice(0, 16)}…) → ${baselinePath}`,
    );
    return {
      target: root,
      rulesExecuted: 1,
      filesScanned: baselinePayload.fileCount,
      skippedSymlinks: walk.skippedSymlinks,
      skippedOversize: walk.skippedOversize,
      skippedBinary: 0,
      skippedExcludedDirs: walk.skippedExcludedDirs,
      errors: 0,
      warnings: 0,
    };
  }

  let errors = 0;
  let warnings = 0;

  console.log(`\nfactory verify · target=${root} (agent-kit v${rulesFile.version})\n`);

  const knownWpMap = new Map(manifest.workPackages.map((wp) => [wp.id.toUpperCase(), wp]));
  let selectedRules = rulesFile.rules;

  if (opts.wp) {
    const wpFilter = opts.wp.trim().toUpperCase();
    const wpDef = knownWpMap.get(wpFilter);
    if (!wpDef) {
      const validIds = [...knownWpMap.keys()].join(', ');
      console.error(`  [ERROR] Unknown Work Package "${opts.wp}". Valid IDs: ${validIds}\n`);
      process.exitCode = 1;
      return {
        target: root,
        rulesExecuted: 0,
        filesScanned: 0,
        skippedSymlinks: 0,
        skippedOversize: 0,
        skippedBinary: 0,
        skippedExcludedDirs: 0,
        errors: 1,
        warnings: 0,
      };
    }
    selectedRules = rulesFile.rules.filter((r) => r.wp.toUpperCase() === wpFilter);
    if (selectedRules.length === 0) {
      console.error(`  [ERROR] Work Package ${wpFilter} has 0 configured verification rules.\n`);
      process.exitCode = 1;
      return {
        target: root,
        rulesExecuted: 0,
        filesScanned: 0,
        skippedSymlinks: 0,
        skippedOversize: 0,
        skippedBinary: 0,
        skippedExcludedDirs: 0,
        errors: 1,
        warnings: 0,
      };
    }
  } else {
    for (const wpDef of manifest.workPackages) {
      if (!wpDef.required) continue;
      const count = rulesFile.rules.filter(
        (r) => r.wp.toUpperCase() === wpDef.id.toUpperCase(),
      ).length;
      if (count === 0) {
        errors++;
        console.log(
          `  [ERROR] ${wpDef.id} Required Work Package "${wpDef.title}" has 0 configured checks`,
        );
      }
    }
  }

  const patternRules: CompiledPatternRule[] = selectedRules
    .filter(
      (r): r is Rule & { pattern: string } => r.check === 'forbidden_pattern' && Boolean(r.pattern),
    )
    .map((rule) => ({
      rule,
      fileMatches: compileFileNameMatcher(rule.filePattern),
      matches: compilePatternMatcher(rule.pattern, rule.caseSensitive),
      hitCount: 0,
      samples: [],
      incompleteReasons: [],
    }));

  const needsWp00Integrity = selectedRules.some(
    (r) => (r.id === 'WP00-01' || r.id === 'WP00-02') && r.check === 'file_exists',
  );
  const needsTreeWalk = patternRules.length > 0 || needsWp00Integrity;

  const walk: WalkResult = needsTreeWalk
    ? walkRegularFiles(root, excludedDirs)
    : {
        files: [],
        skippedSymlinks: 0,
        skippedOversize: 0,
        skippedExcludedDirs: 0,
        unreadablePaths: [],
        oversizeHashPaths: [],
      };

  if (walk.unreadablePaths.length > 0) {
    const sample = walk.unreadablePaths.slice(0, 3).join(', ');
    for (const compiled of patternRules) {
      compiled.incompleteReasons.push(`unreadable path(s): ${sample}`);
    }
    if (patternRules.length === 0) {
      errors += walk.unreadablePaths.length;
      console.log(`  [ERROR] Unreadable path(s) during scan: ${sample}`);
    }
  }

  if (walk.oversizeHashPaths.length > 0) {
    for (const relOversize of walk.oversizeHashPaths) {
      const absOversize = join(root, relOversize);
      const fileName = basename(absOversize);
      let isBin = false;
      try {
        isBin = isBinaryFilePrefix(absOversize);
      } catch {
        isBin = false;
      }
      if (!isBin) {
        for (const compiled of patternRules) {
          if (!compiled.fileMatches || compiled.fileMatches(fileName)) {
            compiled.incompleteReasons.push(
              `file exceeds ${Math.round(MAX_HASH_FILE_BYTES / (1024 * 1024))} MiB ceiling: ${relOversize}`,
            );
          }
        }
      }
    }
    if (patternRules.length === 0) {
      errors += walk.oversizeHashPaths.length;
      console.log(
        `  [ERROR] File(s) exceed ${Math.round(MAX_HASH_FILE_BYTES / (1024 * 1024))} MiB verification ceiling: ${walk.oversizeHashPaths.slice(0, 3).join(', ')}`,
      );
    }
  }

  let skippedBinary = 0;
  const skippedOversize = walk.skippedOversize;
  let filesScanned = 0;

  if (patternRules.length > 0) {
    for (const { abs: file, size } of walk.files) {
      const fileName = basename(file);
      const relPath = relative(root, file);
      const applicableRules = patternRules.filter(
        (compiled) => !compiled.fileMatches || compiled.fileMatches(fileName),
      );
      if (applicableRules.length === 0) {
        continue;
      }

      if (size > MAX_IN_MEMORY_SCAN_BYTES) {
        try {
          const streamed = streamScanLargeTextFile(file, relPath, applicableRules);
          if (streamed.isBinary) {
            skippedBinary++;
          } else {
            filesScanned++;
          }
        } catch {
          for (const compiled of applicableRules) {
            compiled.incompleteReasons.push(`failed to stream-scan ${relPath}`);
          }
        }
        continue;
      }

      let buf: Buffer;
      try {
        buf = readFileSync(file);
      } catch {
        for (const compiled of applicableRules) {
          compiled.incompleteReasons.push(`failed to read ${relPath}`);
        }
        continue;
      }
      if (buf.includes(0)) {
        skippedBinary++;
        continue;
      }
      filesScanned++;
      const text = buf.toString('utf8');
      for (const compiled of applicableRules) {
        if (compiled.matches(text)) {
          compiled.hitCount++;
          if (compiled.samples.length < MAX_SAMPLE_HITS) {
            compiled.samples.push(relPath);
          }
        }
      }
    }
  }

  if (needsWp00Integrity) {
    filesScanned = Math.max(filesScanned, walk.files.length);
  }

  const patternResultById = new Map(patternRules.map((p) => [p.rule.id, p]));
  let cachedWp00Result: ReturnType<typeof verifyBaselineIntegrity> | null = null;

  for (const rule of selectedRules) {
    if (rule.check === 'file_exists' && rule.target) {
      if (rule.id === 'WP00-01' || rule.id === 'WP00-02') {
        if (!cachedWp00Result) {
          cachedWp00Result = verifyBaselineIntegrity(root, rule.target, walk, derivedApp?.appId);
        }
        const ok =
          rule.id === 'WP00-01' ? cachedWp00Result.snapshotOk : cachedWp00Result.goldenMasterOk;
        const reason =
          rule.id === 'WP00-01' ? cachedWp00Result.reason : cachedWp00Result.goldenMasterReason;

        if (ok) {
          console.log(`  [PASS] ${rule.id} (${rule.wp}) ${rule.title} — ${reason}`);
        } else {
          if (rule.severity === 'error') errors++;
          else warnings++;
          console.log(
            `  [${rule.severity.toUpperCase()}] ${rule.id} (${rule.wp}) ${rule.title} (${reason})`,
          );
          console.log(`         → ${rule.remediation}`);
        }
        continue;
      }

      if (rule.id === 'WP02-01') {
        const res = verifyHardenedDockerfile(root, rule.target);
        if (res.ok) {
          console.log(`  [PASS] ${rule.id} (${rule.wp}) ${rule.title} — ${res.reason}`);
        } else {
          if (rule.severity === 'error') errors++;
          else warnings++;
          console.log(
            `  [${rule.severity.toUpperCase()}] ${rule.id} (${rule.wp}) ${rule.title} (${res.reason})`,
          );
          console.log(`         → ${rule.remediation}`);
        }
        continue;
      }

      if (rule.id === 'WP03-01') {
        const res = verifyHarnessPipelineSpec(root, rule.target, derivedApp?.appId);
        if (res.ok) {
          console.log(`  [PASS] ${rule.id} (${rule.wp}) ${rule.title} — ${res.reason}`);
        } else {
          if (rule.severity === 'error') errors++;
          else warnings++;
          console.log(
            `  [${rule.severity.toUpperCase()}] ${rule.id} (${rule.wp}) ${rule.title} (${res.reason})`,
          );
          console.log(`         → ${rule.remediation}`);
        }
        continue;
      }

      if (rule.id === 'WP04-02') {
        const res = verifyWp04DbAlignment(root, rule.target, derivedApp?.appId);
        if (res.ok) {
          console.log(`  [PASS] ${rule.id} (${rule.wp}) ${rule.title} — ${res.reason}`);
        } else {
          if (rule.severity === 'error') errors++;
          else warnings++;
          console.log(
            `  [${rule.severity.toUpperCase()}] ${rule.id} (${rule.wp}) ${rule.title} (${res.reason})`,
          );
          console.log(`         → ${rule.remediation}`);
        }
        continue;
      }

      let ok = false;
      try {
        const targetAbs = resolveContainedPath(root, rule.target);
        if (existsSync(targetAbs)) {
          const stat = lstatSync(targetAbs);
          ok = stat.isFile() && !stat.isSymbolicLink();
        }
      } catch {
        ok = false;
      }

      if (ok) {
        console.log(`  [PASS] ${rule.id} (${rule.wp}) ${rule.title}`);
      } else {
        if (rule.severity === 'error') errors++;
        else warnings++;
        console.log(`  [${rule.severity.toUpperCase()}] ${rule.id} (${rule.wp}) ${rule.title}`);
        console.log(`         → ${rule.remediation}`);
      }
    } else if (rule.check === 'forbidden_pattern') {
      const compiled = patternResultById.get(rule.id);
      if (compiled && compiled.hitCount > 0) {
        if (rule.severity === 'error') errors++;
        else warnings++;
        const suffix =
          compiled.hitCount > compiled.samples.length
            ? ` (+${compiled.hitCount - compiled.samples.length} more)`
            : '';
        console.log(
          `  [${rule.severity.toUpperCase()}] ${rule.id} (${rule.wp}) matched in ${compiled.samples.join(', ')}${suffix}`,
        );
        console.log(`         → ${rule.remediation}`);
      } else if (compiled && compiled.incompleteReasons.length > 0) {
        errors++;
        console.log(
          `  [INCOMPLETE] ${rule.id} (${rule.wp}) ${rule.title} (${compiled.incompleteReasons[0]})`,
        );
        console.log(`         → ${rule.remediation}`);
      } else {
        console.log(`  [PASS] ${rule.id} (${rule.wp}) ${rule.title}`);
      }
    }
  }

  function runDeterministicGuardrails(
    root: string,
    allowFrozenBaselineEdit: boolean,
  ): { summary: GuardrailCheckSummary; errors: number; warnings: number } {
    const guardrailsPath = resolve(AGENT_KIT_DIR, 'rules/guardrails.json');
    const config = JSON.parse(readFileSync(guardrailsPath, 'utf8')) as GuardrailsConfig;

    let errors = 0;
    let warnings = 0;
    let frozenBaselineUntouched = true;
    let excuseCommentHits = 0;
    let trailerChecked = false;
    const missingTrailers: string[] = [];
    let changedFilesCount = 0;
    let diffCheckRan = false;

    const statusRes = spawnSync('git', ['status', '--porcelain'], {
      cwd: root,
      encoding: 'utf8',
      timeout: 5000,
    });

    const gitStatusOk = statusRes.status === 0 && !statusRes.error;
    if (gitStatusOk) {
      const changedPaths = parseGitPorcelainPaths(statusRes.stdout);
      changedFilesCount = changedPaths.length;

      if (!allowFrozenBaselineEdit) {
        for (const frozen of config.frozenPaths) {
          if (changedPaths.includes(frozen)) {
            frozenBaselineUntouched = false;
            errors++;
            console.log(
              `  [ERROR] GUARD-WP00 Frozen baseline modified outside --init-baseline (${frozen})`,
            );
            console.log(
              '         → Restore frozen baseline or re-run `factory verify --init-baseline --app <appId>` under WP-00.',
            );
          }
        }
      }

      if (changedFilesCount > config.asIsMaxChangedFilesWarning) {
        warnings++;
        console.log(
          `  [WARN]  GUARD-DIFF Changed files (${changedFilesCount}) exceed As-Is blast-radius threshold (${config.asIsMaxChangedFilesWarning})`,
        );
        console.log(
          '         → Verify scope against `knowledge_graph_impact` and split unrelated changes into separate atomic PRs.',
        );
      }

      const diffRes = spawnSync('git', ['diff', '-U0', 'HEAD'], {
        cwd: root,
        encoding: 'utf8',
        timeout: 5000,
        maxBuffer: 4 * 1024 * 1024,
      });
      if (diffRes.status === 0 && !diffRes.error) {
        diffCheckRan = true;
        if (diffRes.stdout) {
          const addedLines = diffRes.stdout
            .split('\n')
            .filter((line) => line.startsWith('+') && !line.startsWith('+++'));
          for (const rule of config.excuseCommentRules) {
            const re = new RegExp(rule.pattern, 'i');
            const matches = addedLines.filter((line) => re.test(line));
            if (matches.length > 0) {
              excuseCommentHits += matches.length;
              if (rule.severity === 'error') errors++;
              else warnings++;
              console.log(
                `  [${rule.severity.toUpperCase()}] ${rule.id} ${rule.title} (${matches.length} added line(s))`,
              );
              console.log(`         → ${rule.remediation}`);
            }
          }
          const silentHits = scanDiffForSilentKillers(diffRes.stdout, config.silentKillerRules ?? []);
          for (const hit of silentHits) {
            if (hit.severity === 'error') errors++;
            else warnings++;
            console.log(
              `  [${hit.severity.toUpperCase()}] ${hit.ruleId} ${hit.title} (${hit.filePath})`,
            );
            console.log(`         → ${hit.remediation}`);
          }
        }
      } else if (diffRes.status !== 0 || diffRes.error) {
        errors++;
        console.log('  [ERROR] GUARD-GIT Unable to read git diff');
      }
    } else {
      errors++;
      console.log('  [ERROR] GUARD-GIT Unable to run git status');
    }

    const wp04Gate = checkUnregisteredSharedTableWrites({
      root,
      appId: derivedApp?.appId ?? 'UNBOUND-APP',
    });
    if (wp04Gate.checked) {
      if (!wp04Gate.ok) {
        errors++;
        console.log(`  [ERROR] GUARD-WP04-WRITE ${wp04Gate.reason}`);
        for (const v of wp04Gate.violations) {
          console.log(
            `         → ${v.table} (${v.access}) at ${v.evidencePaths.join(', ') || 'transitive trigger/proc'}`,
          );
        }
      } else {
        console.log(`  [PASS]  GUARD-WP04-WRITE ${wp04Gate.reason}`);
      }
      if (wp04Gate.unknownDiagnostics.length > 0) {
        warnings++;
        console.log(
          `  [WARN]  GUARD-WP04-REVIEW ${wp04Gate.unknownDiagnostics.length} dynamic/unparsed SQL diagnostic(s) require SME REVIEW`,
        );
      }
    }

    const waveGatePath = resolve(root, '.factory/wave-gate.json');
    if (existsSync(waveGatePath)) {
      const wgRes = verifyWaveGateContent(readFileSync(waveGatePath, 'utf8'));
      if (!wgRes.ok) {
        errors++;
        console.log(`  [ERROR] GUARD-WAVE-GATE ${wgRes.reason}`);
      } else {
        console.log(`  [PASS]  GUARD-WAVE-GATE ${wgRes.reason}`);
      }
    }

    const logRes = spawnSync('git', ['log', '-1', '--pretty=%B'], {
      cwd: root,
      encoding: 'utf8',
      timeout: 5000,
    });
    if (logRes.status === 0 && logRes.stdout.trim()) {
      trailerChecked = true;
      const msg = logRes.stdout;
      for (const trailer of config.requiredCommitTrailers) {
        const trailerRe = new RegExp(`^${trailer}:\\s*.+$`, 'mi');
        if (!trailerRe.test(msg)) {
          missingTrailers.push(trailer);
        }
      }
      if (missingTrailers.length > 0) {
        warnings++;
        console.log(
          `  [WARN]  GUARD-TRAILER Latest commit missing trailer(s): ${missingTrailers.join(', ')}`,
        );
        console.log(
          '         → Add `Migration-App: <appId>` and `Agent-Kit-Version: <version>` trailers before opening a PR.',
        );
      } else {
        console.log('  [PASS]  GUARD-TRAILER Required commit trailers present');
      }
    } else {
      errors++;
      console.log('  [ERROR] GUARD-GIT Unable to read the latest commit');
    }

    if (gitStatusOk && !readGitCommitHead(root)) {
      errors++;
      console.log('  [ERROR] GUARD-GIT Unable to resolve repository HEAD commit SHA');
    }

    if (!gitStatusOk) {
      console.log('  [NOT RUN] GUARD-WP00 Frozen baseline check (git status unavailable)');
    } else if (frozenBaselineUntouched) {
      console.log('  [PASS]  GUARD-WP00 Frozen baseline untouched');
    }
    if (!diffCheckRan) {
      console.log('  [NOT RUN] GUARD-CMT-01 Diff excuse-comment check (git diff unavailable)');
    } else if (excuseCommentHits === 0) {
      console.log('  [PASS]  GUARD-CMT-01 No workaround/hack excuse comments in diff');
    }

    return {
      summary: {
        frozenBaselineUntouched,
        excuseCommentHits,
        trailerChecked,
        missingTrailers,
        changedFilesCount,
      },
      errors,
      warnings,
    };
  }

  function writeEvidenceManifest(
    root: string,
    appId: string,
    wp: string | undefined,
    agentKitVersion: string,
    summary: { rulesExecuted: number; filesScanned: number; errors: number; warnings: number },
    guardrails: GuardrailCheckSummary,
  ): string {
    const payloadWithoutHash = {
      schemaVersion: '3.0.0',
      appId,
      wp: wp ?? null,
      agentKitVersion,
      gitCommit: readGitCommitHead(root),
      generatedAt: new Date().toISOString(),
      status: summary.errors === 0 ? 'passed' : 'failed',
      summary,
      guardrails,
      blockedItems: [] as Array<{ check: string; reason: string }>,
    };
    const evidence_sha256 = createHash('sha256')
      .update(JSON.stringify(payloadWithoutHash), 'utf8')
      .digest('hex');

    const manifest = {
      ...payloadWithoutHash,
      evidence_sha256,
    };

    const relPath = '.factory/evidence-manifest.json';
    writeFileSafeContained(root, relPath, `${JSON.stringify(manifest, null, 2)}\n`);
    return resolveContainedPath(root, relPath);
  }

  const excludedNote =
    walk.skippedExcludedDirs > 0 && root === REPO_ROOT
      ? `${walk.skippedExcludedDirs} excluded (@factory/agent-kit definitions)`
      : `${walk.skippedExcludedDirs} excluded`;

  let guardrailSummary: GuardrailCheckSummary | undefined;
  if (opts.checkGuardrails || opts.writeEvidence) {
    console.log('\nDeterministic Guardrails (Stage 1 parity):');
    const guardRes = runDeterministicGuardrails(root, Boolean(opts.initBaseline));
    guardrailSummary = guardRes.summary;
    errors += guardRes.errors;
    warnings += guardRes.warnings;
  }

  let evidencePath: string | undefined;
  if (opts.writeEvidence) {
    const appIdForEvidence = derivedApp?.appId ?? 'UNBOUND-APP';
    const effectiveGuardrails: GuardrailCheckSummary = guardrailSummary ?? {
      frozenBaselineUntouched: true,
      excuseCommentHits: 0,
      trailerChecked: false,
      missingTrailers: [],
      changedFilesCount: 0,
    };
    evidencePath = writeEvidenceManifest(
      root,
      appIdForEvidence,
      opts.wp,
      rulesFile.version,
      {
        rulesExecuted: selectedRules.length,
        filesScanned,
        errors,
        warnings,
      },
      effectiveGuardrails,
    );
    console.log(`\n  [EVIDENCE] Wrote ${evidencePath}`);
  }

  console.log(
    `\nSummary: ${errors} error(s), ${warnings} warning(s) · rules=${selectedRules.length}, scanned=${filesScanned}, skipped=(symlinks:${walk.skippedSymlinks}, oversize:${skippedOversize}, binary:${skippedBinary}, dirs:${excludedNote}).\n`,
  );

  if (errors > 0) {
    process.exitCode = 1;
  }

  return {
    target: root,
    rulesExecuted: selectedRules.length,
    filesScanned,
    skippedSymlinks: walk.skippedSymlinks,
    skippedOversize,
    skippedBinary,
    skippedExcludedDirs: walk.skippedExcludedDirs,
    errors,
    warnings,
    guardrails: guardrailSummary,
    evidencePath,
  };
}

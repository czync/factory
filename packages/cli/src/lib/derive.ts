import { deriveAppParams, type DerivedAppParams } from '../../../shared/onboardingParams.ts';
export {
  APP_ID_PATTERN,
  deriveAppParams,
  validateAppId,
  type DerivedAppParams,
} from '../../../shared/onboardingParams.ts';
import { randomUUID } from 'node:crypto';
import {
  closeSync,
  existsSync,
  fchmodSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(__dirname, '../../../..');
export const AGENT_KIT_DIR = resolve(REPO_ROOT, 'packages/agent-kit');

export const PORTAL_SLUG_PATTERN = /^[a-z0-9][a-z0-9_-]{1,31}$/i;
export function validatePortalSlug(rawPortal: string): string {
  const trimmed = rawPortal.trim();
  if (!PORTAL_SLUG_PATTERN.test(trimmed)) {
    throw new Error(
      `Invalid portal identifier "${rawPortal}". Expected 2-32 alphanumeric, hyphen, or underscore characters.`,
    );
  }
  return trimmed.toLowerCase();
}

function findNearestExistingAncestor(targetPath: string): string {
  let current = resolve(targetPath);
  while (!existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return current;
}

function canonicalizeWithExistingAncestor(targetPath: string): string {
  const abs = resolve(targetPath);
  const ancestor = findNearestExistingAncestor(abs);
  const realAncestor = existsSync(ancestor) ? realpathSync(ancestor) : ancestor;
  const suffix = relative(ancestor, abs);
  return suffix ? resolve(realAncestor, suffix) : realAncestor;
}

export function resolveContainedPath(baseDir: string, ...segments: string[]): string {
  const resolvedBase = resolve(baseDir);
  const realBase = canonicalizeWithExistingAncestor(resolvedBase);
  const candidate = resolve(resolvedBase, ...segments);

  const relLogical = relative(resolvedBase, candidate);
  if (relLogical.startsWith('..') || isAbsolute(relLogical)) {
    throw new Error(`Path "${candidate}" escapes root boundary "${resolvedBase}".`);
  }

  const realCandidate = canonicalizeWithExistingAncestor(candidate);
  const relReal = relative(realBase, realCandidate);
  if (relReal.startsWith('..') || isAbsolute(relReal)) {
    throw new Error(
      `Real path "${realCandidate}" escapes root boundary "${realBase}" via symlink.`,
    );
  }

  try {
    const stat = lstatSync(candidate);
    if (stat.isSymbolicLink()) {
      throw new Error(`Refusing to operate on symbolic link path: "${candidate}".`);
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw err;
    }
  }

  return candidate;
}

function assertRegularTargetIfPresent(targetPath: string): void {
  try {
    const stat = lstatSync(targetPath);
    if (stat.isSymbolicLink()) {
      throw new Error(`Refusing to write to symbolic link path: "${targetPath}".`);
    }
    if (!stat.isFile()) {
      throw new Error(`Refusing to overwrite non-regular file path: "${targetPath}".`);
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw err;
    }
  }
}

function writeAtomicViaTempFile(outPath: string, content: string, fileMode: number): void {
  const tmpPath = `${outPath}.${process.pid}.${randomUUID()}.tmp`;
  let fd: number | null = null;
  try {
    fd = openSync(tmpPath, 'wx', fileMode);
    // Explicitly apply exact mode on the open descriptor so process.umask() never strips bits.
    fchmodSync(fd, fileMode);
    writeSync(fd, content, 0, 'utf8');
    fsyncSync(fd);
    closeSync(fd);
    fd = null;
    assertRegularTargetIfPresent(outPath);
    renameSync(tmpPath, outPath);
  } catch (err) {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // ignore close failure
      }
    }
    try {
      if (existsSync(tmpPath)) unlinkSync(tmpPath);
    } catch {
      // ignore cleanup failure
    }
    throw err;
  }
}

export function deriveUniqueAppTargets(rawAppIds: string[]): DerivedAppParams[] {
  const seenAppId = new Map<string, string>();
  const seenSlug = new Map<string, string>();
  const seenIamRole = new Map<string, string>();
  const seenNamespace = new Map<string, string>();
  const seenHarnessSvc = new Map<string, string>();

  const results: DerivedAppParams[] = [];
  for (const raw of rawAppIds) {
    const derived = deriveAppParams(raw);
    const prevAppId = seenAppId.get(derived.appId);
    if (prevAppId) {
      throw new Error(
        `Duplicate target "${raw}" collides with "${prevAppId}" (normalized appId "${derived.appId}").`,
      );
    }
    const prevSlug = seenSlug.get(derived.appSlug);
    if (prevSlug) {
      throw new Error(
        `Normalized target collision: "${raw}" and "${prevSlug}" both resolve to repository slug "${derived.appSlug}".`,
      );
    }
    const prevRole = seenIamRole.get(derived.iamRole);
    if (prevRole) {
      throw new Error(
        `Normalized target collision: "${raw}" and "${prevRole}" both resolve to IAM role "${derived.iamRole}".`,
      );
    }
    const prevNs = seenNamespace.get(derived.namespace);
    if (prevNs) {
      throw new Error(
        `Normalized target collision: "${raw}" and "${prevNs}" both resolve to namespace "${derived.namespace}".`,
      );
    }
    const prevSvc = seenHarnessSvc.get(derived.harnessService);
    if (prevSvc) {
      throw new Error(
        `Normalized target collision: "${raw}" and "${prevSvc}" both resolve to Harness service "${derived.harnessService}".`,
      );
    }

    seenAppId.set(derived.appId, raw);
    seenSlug.set(derived.appSlug, raw);
    seenIamRole.set(derived.iamRole, raw);
    seenNamespace.set(derived.namespace, raw);
    seenHarnessSvc.set(derived.harnessService, raw);
    results.push(derived);
  }
  return results;
}

export function writeFileSafeAtPath(targetPath: string, content: string, fileMode = 0o600): string {
  const outPath = resolve(targetPath);
  assertRegularTargetIfPresent(outPath);

  const parentDir = dirname(outPath);
  try {
    const parentStat = lstatSync(parentDir);
    if (
      parentStat.isSymbolicLink() &&
      parentDir !== '/tmp' &&
      parentDir !== '/var' &&
      parentDir !== '/etc'
    ) {
      throw new Error(`Refusing to write through symbolic link directory: "${parentDir}".`);
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw err;
    }
  }

  mkdirSync(parentDir, { recursive: true });
  assertRegularTargetIfPresent(outPath);
  writeAtomicViaTempFile(outPath, content, fileMode);
  return outPath;
}

export function writeFileSafeContained(
  baseDir: string,
  relPath: string,
  content: string,
  fileMode = 0o644,
): string {
  const outPath = resolveContainedPath(baseDir, relPath);
  const parentDir = dirname(outPath);
  mkdirSync(parentDir, { recursive: true });
  // Re-verify after mkdirSync that parent directory realpath did not escape baseDir
  resolveContainedPath(baseDir, relPath);
  writeAtomicViaTempFile(outPath, content, fileMode);
  return outPath;
}

function validateRenderedArtifact(
  templateRelPath: string,
  rendered: string,
  params: DerivedAppParams,
): void {
  if (/[\0\r]/.test(rendered)) {
    throw new Error(
      `Rendered template "${templateRelPath}" contains unexpected control characters.`,
    );
  }
  if (/\{\{[A-Z0-9_]+\}\}/.test(rendered)) {
    throw new Error(
      `Rendered template "${templateRelPath}" still contains unresolved placeholders.`,
    );
  }

  if (templateRelPath.endsWith('.yaml.tmpl') || templateRelPath.endsWith('.yml.tmpl')) {
    const lines = rendered.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('- ')) continue;
      if (!/^[a-zA-Z0-9_.-]+:\s*(?:.*)?$/.test(trimmed)) {
        throw new Error(
          `Rendered YAML "${templateRelPath}" failed structural validation at line ${i + 1}.`,
        );
      }
    }
    if (!rendered.includes(`"${params.appId}"`)) {
      throw new Error(`Rendered YAML "${templateRelPath}" is missing quoted appId scalar.`);
    }
    if (
      templateRelPath.includes('vault-inject') &&
      !rendered.includes(`role: "${params.iamRole}"`)
    ) {
      throw new Error(
        `Rendered Vault YAML "${templateRelPath}" does not match derived IAM role "${params.iamRole}".`,
      );
    }
  } else if (templateRelPath.includes('Dockerfile')) {
    if (
      !rendered.includes('FROM cgr.dev/chainguard/') ||
      !rendered.includes('USER 65532:65532') ||
      !rendered.includes(`COPY target/${params.appSlug}.jar /app/app.jar`)
    ) {
      throw new Error(`Rendered Dockerfile "${templateRelPath}" failed hardening invariant check.`);
    }
  }
}

export function renderTemplate(templateRelPath: string, params: DerivedAppParams): string {
  const fullPath = resolveContainedPath(AGENT_KIT_DIR, templateRelPath);
  const raw = readFileSync(fullPath, 'utf8');
  const rendered = raw
    .replaceAll('{{APP_ID}}', params.appId)
    .replaceAll('{{APP_ID_LOWER}}', params.appIdLower)
    .replaceAll('{{APP_SLUG}}', params.appSlug)
    .replaceAll('{{APP_IDENTIFIER}}', params.appIdentifier)
    .replaceAll('{{NAMESPACE}}', params.namespace)
    .replaceAll('{{COST_CENTER}}', params.costCenter)
    .replaceAll('{{IAM_ROLE}}', params.iamRole)
    .replaceAll('{{VAULT_SAFE}}', params.vaultSafe)
    .replaceAll('{{HARNESS_SERVICE}}', params.harnessService);

  validateRenderedArtifact(templateRelPath, rendered, params);
  return rendered;
}

export function buildFactoryAuthHeaders(scope: 'read' | 'write' = 'read'): Record<string, string> {
  const writeToken = process.env.FACTORY_WRITE_TOKEN?.trim();
  const apiToken = process.env.FACTORY_API_TOKEN?.trim();
  const token = scope === 'write' ? writeToken || apiToken : apiToken || writeToken;
  if (!token) return {};
  return { Authorization: `Bearer ${token}` };
}

export function generateClientOperationId(): string {
  return `op_${randomUUID()}`;
}

export function shellQuoteSingle(raw: string): string {
  return `'${raw.replaceAll("'", "'\\''")}'`;
}

export interface ServerSyncResult {
  ok: boolean;
  status?: number;
  id?: string;
  error?: string;
}

export async function syncToFactoryServer(
  serverUrl: string,
  path: string,
  payload: Record<string, unknown>,
): Promise<ServerSyncResult> {
  try {
    const res = await fetch(`${serverUrl.replace(/\/$/, '')}${path}`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...buildFactoryAuthHeaders('write'),
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(2000),
    });

    if (res.status >= 300 && res.status < 400) {
      return {
        ok: false,
        status: res.status,
        error: `HTTP ${res.status}: unexpected redirect (refusing to follow possible SSO login wall)`,
      };
    }

    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();

    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      if (contentType.includes('application/json')) {
        try {
          const errJson = (await res.json()) as { error?: string; detail?: string };
          if (errJson.error) {
            detail = errJson.detail
              ? `HTTP ${res.status}: ${errJson.error} (${errJson.detail})`
              : `HTTP ${res.status}: ${errJson.error}`;
          }
        } catch {
          // ignore body parse error
        }
      }
      return { ok: false, status: res.status, error: detail };
    }

    if (!contentType.includes('application/json')) {
      return {
        ok: false,
        status: res.status,
        error: `Unexpected Content-Type "${contentType || 'missing'}" (expected application/json; rejecting possible SSO HTML login response)`,
      };
    }

    let body: unknown;
    try {
      body = await res.json();
    } catch {
      return {
        ok: false,
        status: res.status,
        error: 'Malformed JSON body in factory-server confirmation response',
      };
    }

    if (!body || typeof body !== 'object') {
      return {
        ok: false,
        status: res.status,
        error: 'Invalid confirmation body from factory-server',
      };
    }

    const record = body as Record<string, unknown>;
    const id = record.id;
    const expectedPrefix = path.includes('/onboarding/receipts')
      ? 'rcpt_'
      : path.includes('/batch-prs/runs')
        ? 'batch_'
        : '';

    if (typeof id !== 'string' || !id || (expectedPrefix && !id.startsWith(expectedPrefix))) {
      return {
        ok: false,
        status: res.status,
        error: `Missing or invalid receipt ID in factory-server response (expected ${expectedPrefix || 'non-empty'}*)`,
      };
    }

    if (
      typeof payload.appId === 'string' &&
      (typeof record.appId !== 'string' ||
        record.appId.toUpperCase() !== payload.appId.toUpperCase())
    ) {
      return {
        ok: false,
        status: res.status,
        error: 'Returned receipt appId did not match requested appId',
      };
    }

    if (typeof payload.recipeId === 'string' && record.recipeId !== payload.recipeId) {
      return {
        ok: false,
        status: res.status,
        error: 'Returned batch run recipeId did not match requested recipeId',
      };
    }

    if (
      typeof payload.clientOperationId === 'string' &&
      record.clientOperationId !== undefined &&
      record.clientOperationId !== payload.clientOperationId
    ) {
      return {
        ok: false,
        status: res.status,
        error: 'Returned clientOperationId did not match requested clientOperationId',
      };
    }

    return { ok: true, status: res.status, id };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'factory-server unreachable',
    };
  }
}

export async function postToFactoryServer(
  serverUrl: string,
  path: string,
  payload: Record<string, unknown>,
): Promise<boolean> {
  const res = await syncToFactoryServer(serverUrl, path, payload);
  return res.ok;
}

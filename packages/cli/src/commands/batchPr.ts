import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import {
  AGENT_KIT_DIR,
  deriveUniqueAppTargets,
  generateClientOperationId,
  renderTemplate,
  resolveContainedPath,
  shellQuoteSingle,
  syncToFactoryServer,
  writeFileSafeContained,
  type DerivedAppParams,
} from '../lib/derive.ts';

const MAX_BATCH_REPOS = 100;
const MAX_SYNC_PAYLOAD_BYTES = 60 * 1024;
const MAX_REPLACEMENT_FILE_BYTES = 2 * 1024 * 1024;

interface ReplacementRule {
  from: string;
  to: string;
  caseSensitive?: boolean;
}

interface BatchRecipeEntry {
  id: string;
  title: string;
  targetPath: string;
  template?: string;
  replacements?: ReplacementRule[];
  description: string;
}

interface ManifestShape {
  version: string;
  batchRecipes: BatchRecipeEntry[];
}

export interface BatchPrOptions {
  recipe: string;
  repos: string;
  apply: boolean;
  localDir?: string;
  server: string;
  retrySyncJson?: string;
}

export interface LocalApplyOutcome {
  status: 'missing' | 'unchanged' | 'modified';
  updatedFiles: number;
  skippedNonUtf8Files: number;
  detailPath?: string;
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function arraysEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item): item is string => typeof item === 'string');
}

function applyReplacementRulesToText(original: string, replacements: ReplacementRule[]): string {
  let next = original;
  for (const rep of replacements) {
    if (rep.caseSensitive === false) {
      const rx = new RegExp(escapeRegExp(rep.from), 'gi');
      next = next.replace(rx, () => rep.to);
    } else {
      next = next.replaceAll(rep.from, rep.to);
    }
  }
  return next;
}

const strictUtf8Decoder = new TextDecoder('utf-8', { fatal: true });

export function applyReplacementsInContainedDir(
  baseDir: string,
  appSlug: string,
  replacements: ReplacementRule[],
): LocalApplyOutcome {
  if (!existsSync(baseDir)) {
    return { status: 'missing', updatedFiles: 0, skippedNonUtf8Files: 0 };
  }
  let baseStat;
  try {
    baseStat = lstatSync(baseDir);
  } catch {
    return { status: 'missing', updatedFiles: 0, skippedNonUtf8Files: 0 };
  }
  if (baseStat.isSymbolicLink() || !baseStat.isDirectory()) {
    return { status: 'missing', updatedFiles: 0, skippedNonUtf8Files: 0 };
  }

  const repoDir = resolveContainedPath(baseDir, appSlug);
  if (!existsSync(repoDir)) {
    return { status: 'missing', updatedFiles: 0, skippedNonUtf8Files: 0, detailPath: repoDir };
  }
  const repoStat = lstatSync(repoDir);
  if (repoStat.isSymbolicLink() || !repoStat.isDirectory()) {
    return { status: 'missing', updatedFiles: 0, skippedNonUtf8Files: 0, detailPath: repoDir };
  }

  let updatedFiles = 0;
  let skippedNonUtf8Files = 0;

  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      if (entry === '.git' || entry === 'node_modules' || entry === 'dist') continue;
      const full = join(dir, entry);
      const stat = lstatSync(full);
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) {
        walk(full);
      } else if (stat.isFile() && stat.size <= MAX_REPLACEMENT_FILE_BYTES) {
        const buf = readFileSync(full);
        if (buf.includes(0)) continue;

        let original: string;
        try {
          original = strictUtf8Decoder.decode(buf);
        } catch {
          skippedNonUtf8Files++;
          continue;
        }

        const next = applyReplacementRulesToText(original, replacements);
        if (next !== original) {
          const relToBase = relative(baseDir, full);
          const preservedMode = stat.mode & 0o777;
          writeFileSafeContained(baseDir, relToBase, next, preservedMode);
          updatedFiles++;
        }
      }
    }
  };

  walk(repoDir);
  return {
    status: updatedFiles > 0 ? 'modified' : 'unchanged',
    updatedFiles,
    skippedNonUtf8Files,
    detailPath: repoDir,
  };
}

function applyTemplateInContainedDir(
  baseDir: string,
  appSlug: string,
  targetPath: string,
  rendered: string,
): LocalApplyOutcome {
  if (!existsSync(baseDir)) {
    return { status: 'missing', updatedFiles: 0, skippedNonUtf8Files: 0, detailPath: baseDir };
  }
  let baseStat;
  try {
    baseStat = lstatSync(baseDir);
  } catch {
    return { status: 'missing', updatedFiles: 0, skippedNonUtf8Files: 0, detailPath: baseDir };
  }
  if (baseStat.isSymbolicLink() || !baseStat.isDirectory()) {
    return { status: 'missing', updatedFiles: 0, skippedNonUtf8Files: 0, detailPath: baseDir };
  }

  const relTarget = join(appSlug, targetPath);
  const resolvedOut = resolveContainedPath(baseDir, relTarget);
  let fileMode = 0o644;

  if (existsSync(resolvedOut)) {
    const existingStat = lstatSync(resolvedOut);
    if (existingStat.isSymbolicLink() || !existingStat.isFile()) {
      throw new Error(`Refusing to overwrite non-regular file at "${resolvedOut}".`);
    }
    fileMode = existingStat.mode & 0o777;
    const existingText = readFileSync(resolvedOut, 'utf8');
    if (existingText === rendered) {
      return {
        status: 'unchanged',
        updatedFiles: 0,
        skippedNonUtf8Files: 0,
        detailPath: resolvedOut,
      };
    }
  }

  const outPath = writeFileSafeContained(baseDir, relTarget, rendered, fileMode);
  return {
    status: 'modified',
    updatedFiles: 1,
    skippedNonUtf8Files: 0,
    detailPath: outPath,
  };
}

function encodeGitPathSegments(gitPath: string): string {
  return gitPath
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

async function gheJsonRequest(
  url: string,
  token: string,
  init: RequestInit = {},
): Promise<{ status: number; ok: boolean; data: unknown }> {
  const res = await fetch(url, {
    ...init,
    redirect: 'manual',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers as Record<string, string> | undefined),
    },
    signal: AbortSignal.timeout(6000),
  });

  if (res.status >= 300 && res.status < 400) {
    throw new Error(`GHE API returned unexpected redirect HTTP ${res.status} for ${url}`);
  }

  if (res.status === 404) {
    return { status: 404, ok: false, data: null };
  }

  const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
  if (!contentType.includes('json')) {
    throw new Error(
      `GHE API returned unexpected Content-Type "${contentType || 'missing'}" (HTTP ${res.status})`,
    );
  }

  const data = await res.json();
  return { status: res.status, ok: res.ok, data };
}

async function readBranchSha(
  repoApiBase: string,
  token: string,
  branchName: string,
): Promise<string | null> {
  const encodedBranch = encodeGitPathSegments(branchName);
  const primary = await gheJsonRequest(`${repoApiBase}/git/ref/heads/${encodedBranch}`, token);
  if (primary.status === 404) {
    const fallback = await gheJsonRequest(`${repoApiBase}/git/refs/heads/${encodedBranch}`, token);
    if (fallback.status === 404) return null;
    if (!fallback.ok) {
      throw new Error(`GHE git refs lookup failed (HTTP ${fallback.status}) for ${branchName}`);
    }
    const sha = (fallback.data as { object?: { sha?: unknown } } | null)?.object?.sha;
    return typeof sha === 'string' && /^[a-f0-9]{40}$/i.test(sha) ? sha.toLowerCase() : null;
  }
  if (!primary.ok) {
    throw new Error(`GHE git ref lookup failed (HTTP ${primary.status}) for ${branchName}`);
  }
  const sha = (primary.data as { object?: { sha?: unknown } } | null)?.object?.sha;
  if (typeof sha !== 'string' || !/^[a-f0-9]{40}$/i.test(sha)) {
    throw new Error(`GHE git ref response missing valid 40-hex SHA for ${branchName}`);
  }
  return sha.toLowerCase();
}

async function publishAndOpenUpstreamGhePullRequest(
  baseUrl: string,
  token: string,
  params: DerivedAppParams,
  recipe: BatchRecipeEntry,
): Promise<{ htmlUrl: string; number: number; headSha: string; baseSha: string }> {
  const repoApiBase = `${baseUrl.replace(/\/$/, '')}/api/v3/repos/custody/${encodeURIComponent(params.appSlug)}`;
  const branchName = `factory/${recipe.id}`;

  // 1. Read repository metadata & actual default branch
  const repoMeta = await gheJsonRequest(repoApiBase, token);
  if (!repoMeta.ok || !repoMeta.data || typeof repoMeta.data !== 'object') {
    throw new Error(
      `GHE repository lookup returned HTTP ${repoMeta.status} for custody/${params.appSlug}`,
    );
  }
  const defaultBranchRaw = (repoMeta.data as { default_branch?: unknown }).default_branch;
  const defaultBranch =
    typeof defaultBranchRaw === 'string' && defaultBranchRaw.trim()
      ? defaultBranchRaw.trim()
      : 'main';

  // 2. Read base commit SHA on defaultBranch
  const baseSha = await readBranchSha(repoApiBase, token, defaultBranch);
  if (!baseSha) {
    throw new Error(
      `Could not resolve base branch "${defaultBranch}" commit SHA for custody/${params.appSlug}`,
    );
  }

  // 3. Ensure factory/<recipe.id> branch exists
  let headSha = await readBranchSha(repoApiBase, token, branchName);
  if (!headSha) {
    const createdRef = await gheJsonRequest(`${repoApiBase}/git/refs`, token, {
      method: 'POST',
      body: JSON.stringify({
        ref: `refs/heads/${branchName}`,
        sha: baseSha,
      }),
    });
    if (!createdRef.ok) {
      throw new Error(
        `Failed to create branch "${branchName}" from ${defaultBranch}@${baseSha.slice(0, 8)} (HTTP ${createdRef.status})`,
      );
    }
    const refSha = (createdRef.data as { object?: { sha?: unknown } } | null)?.object?.sha;
    if (typeof refSha !== 'string' || !/^[a-f0-9]{40}$/i.test(refSha)) {
      throw new Error(`GHE branch creation response missing valid head SHA for ${branchName}`);
    }
    headSha = refSha.toLowerCase();
  }

  // 4. Commit deterministic recipe change onto factory/<recipe.id>
  if (recipe.template) {
    const rendered = renderTemplate(recipe.template, params);
    const encodedTarget = encodeGitPathSegments(recipe.targetPath);
    const existingFile = await gheJsonRequest(
      `${repoApiBase}/contents/${encodedTarget}?ref=${encodeURIComponent(branchName)}`,
      token,
    );

    let existingBlobSha: string | undefined;
    let alreadyMatches = false;
    if (existingFile.ok && existingFile.data && typeof existingFile.data === 'object') {
      const fileObj = existingFile.data as { sha?: unknown; content?: unknown; encoding?: unknown };
      if (typeof fileObj.sha === 'string') {
        existingBlobSha = fileObj.sha;
      }
      if (typeof fileObj.content === 'string' && fileObj.encoding === 'base64') {
        const decoded = Buffer.from(fileObj.content.replace(/\s+/g, ''), 'base64').toString('utf8');
        alreadyMatches = decoded === rendered;
      }
    }

    if (!alreadyMatches) {
      const putRes = await gheJsonRequest(`${repoApiBase}/contents/${encodedTarget}`, token, {
        method: 'PUT',
        body: JSON.stringify({
          message: `[Migration Factory] ${recipe.title} (${recipe.id}) for ${params.appId}`,
          content: Buffer.from(rendered, 'utf8').toString('base64'),
          branch: branchName,
          ...(existingBlobSha ? { sha: existingBlobSha } : {}),
        }),
      });
      if (!putRes.ok) {
        throw new Error(
          `Failed to commit ${recipe.targetPath} to ${branchName} (HTTP ${putRes.status})`,
        );
      }
      const commitSha = (putRes.data as { commit?: { sha?: unknown } } | null)?.commit?.sha;
      if (typeof commitSha !== 'string' || !/^[a-f0-9]{40}$/i.test(commitSha)) {
        throw new Error(`GHE Contents API commit response missing 40-hex commit SHA`);
      }
      headSha = commitSha.toLowerCase();
    }
  } else if (recipe.replacements) {
    const treeRes = await gheJsonRequest(
      `${repoApiBase}/git/trees/${encodeURIComponent(headSha)}?recursive=1`,
      token,
    );
    if (!treeRes.ok || !treeRes.data || typeof treeRes.data !== 'object') {
      throw new Error(
        `Failed to inspect repository tree for ${params.appSlug} (HTTP ${treeRes.status})`,
      );
    }
    const treeEntries = (treeRes.data as { tree?: unknown }).tree;
    if (!Array.isArray(treeEntries)) {
      throw new Error(`Invalid repository tree payload for ${params.appSlug}`);
    }

    for (const rawEntry of treeEntries) {
      if (!rawEntry || typeof rawEntry !== 'object') continue;
      const entry = rawEntry as { path?: unknown; type?: unknown; size?: unknown };
      if (
        entry.type !== 'blob' ||
        typeof entry.path !== 'string' ||
        (typeof entry.size === 'number' && entry.size > 256 * 1024)
      ) {
        continue;
      }
      if (entry.path.startsWith('node_modules/') || entry.path.startsWith('dist/')) {
        continue;
      }
      const encodedPath = encodeGitPathSegments(entry.path);
      const fileRes = await gheJsonRequest(
        `${repoApiBase}/contents/${encodedPath}?ref=${encodeURIComponent(branchName)}`,
        token,
      );
      if (!fileRes.ok || !fileRes.data || typeof fileRes.data !== 'object') continue;
      const fileObj = fileRes.data as { sha?: unknown; content?: unknown; encoding?: unknown };
      if (
        typeof fileObj.sha !== 'string' ||
        typeof fileObj.content !== 'string' ||
        fileObj.encoding !== 'base64'
      ) {
        continue;
      }
      const rawBuf = Buffer.from(fileObj.content.replace(/\s+/g, ''), 'base64');
      if (rawBuf.includes(0)) continue;
      let originalText: string;
      try {
        originalText = strictUtf8Decoder.decode(rawBuf);
      } catch {
        continue;
      }
      const rewritten = applyReplacementRulesToText(originalText, recipe.replacements);
      if (rewritten !== originalText) {
        const putRes = await gheJsonRequest(`${repoApiBase}/contents/${encodedPath}`, token, {
          method: 'PUT',
          body: JSON.stringify({
            message: `[Migration Factory] ${recipe.title} (${recipe.id}) in ${entry.path}`,
            content: Buffer.from(rewritten, 'utf8').toString('base64'),
            branch: branchName,
            sha: fileObj.sha,
          }),
        });
        if (!putRes.ok) {
          throw new Error(`Failed to commit replacement to ${entry.path} (HTTP ${putRes.status})`);
        }
        const commitSha = (putRes.data as { commit?: { sha?: unknown } } | null)?.commit?.sha;
        if (typeof commitSha === 'string' && /^[a-f0-9]{40}$/i.test(commitSha)) {
          headSha = commitSha.toLowerCase();
        }
      }
    }
  }

  // 5. Verify branch head SHA is ahead of baseSha (non-empty diff)
  const verifiedBranchSha = await readBranchSha(repoApiBase, token, branchName);
  if (!verifiedBranchSha || verifiedBranchSha !== headSha) {
    throw new Error(
      `Branch head SHA verification failed on ${branchName} (expected ${headSha}, got ${verifiedBranchSha ?? 'missing'})`,
    );
  }
  if (headSha === baseSha) {
    throw new Error(
      `No recipe diff produced relative to ${defaultBranch}@${baseSha.slice(0, 8)} on ${params.appSlug}; refusing to open empty PR`,
    );
  }

  // 6. Open or reuse verified Pull Request
  const prRes = await gheJsonRequest(`${repoApiBase}/pulls`, token, {
    method: 'POST',
    body: JSON.stringify({
      title: `[Migration Factory] ${recipe.title} (${recipe.id})`,
      head: branchName,
      base: defaultBranch,
      body: `${recipe.description}\n\nGenerated deterministically by @factory/agent-kit.\nVerified head SHA: ${headSha} (base: ${baseSha})`,
    }),
  });

  if (prRes.status === 422) {
    const existingPrs = await gheJsonRequest(
      `${repoApiBase}/pulls?state=open&head=${encodeURIComponent(`custody:${branchName}`)}&base=${encodeURIComponent(defaultBranch)}`,
      token,
    );
    if (existingPrs.ok && Array.isArray(existingPrs.data) && existingPrs.data.length > 0) {
      const pr = existingPrs.data[0] as {
        html_url?: unknown;
        number?: unknown;
        head?: { sha?: unknown };
      };
      const prHeadSha = typeof pr.head?.sha === 'string' ? pr.head.sha.toLowerCase() : null;
      if (
        typeof pr.html_url === 'string' &&
        typeof pr.number === 'number' &&
        prHeadSha !== null &&
        /^[a-f0-9]{40}$/i.test(prHeadSha) &&
        prHeadSha === headSha
      ) {
        return { htmlUrl: pr.html_url, number: pr.number, headSha: prHeadSha, baseSha };
      }
    }
    throw new Error(
      `GHE Pull Request API returned HTTP 422 and no matching open PR at ${headSha.slice(0, 8)} was found for ${params.appSlug}`,
    );
  }

  if (!prRes.ok || !prRes.data || typeof prRes.data !== 'object') {
    throw new Error(`GHE Pull Request API returned HTTP ${prRes.status} for ${params.appSlug}`);
  }

  const prData = prRes.data as {
    html_url?: unknown;
    number?: unknown;
    head?: { sha?: unknown };
  };
  if (typeof prData.html_url !== 'string' || typeof prData.number !== 'number') {
    throw new Error(
      `GHE Pull Request API response missing html_url or PR number for ${params.appSlug}`,
    );
  }
  if (typeof prData.head?.sha !== 'string' || !/^[a-f0-9]{40}$/i.test(prData.head.sha)) {
    throw new Error('Opened PR response missing a valid head SHA');
  }
  if (prData.head.sha.toLowerCase() !== headSha) {
    throw new Error(
      `Opened PR head SHA (${prData.head.sha}) did not match committed recipe SHA (${headSha})`,
    );
  }

  return { htmlUrl: prData.html_url, number: prData.number, headSha, baseSha };
}

export async function runBatchPrCommand(opts: BatchPrOptions): Promise<void> {
  if (opts.retrySyncJson && opts.apply && opts.localDir) {
    console.error(
      '\n[error] --retry-sync-json cannot be combined with --apply --local-dir; local apply is strictly offline and never syncs a receipt.\n',
    );
    process.exitCode = 1;
    return;
  }

  if (opts.retrySyncJson) {
    const rawParsed = JSON.parse(opts.retrySyncJson) as unknown;
    if (!rawParsed || typeof rawParsed !== 'object' || Array.isArray(rawParsed)) {
      console.error('\n[error] --retry-sync-json must be a JSON object.\n');
      process.exitCode = 1;
      return;
    }
    const payload = { ...(rawParsed as Record<string, unknown>) };
    if (payload.recipeId !== opts.recipe) {
      console.error(
        `\n[error] --retry-sync-json recipeId "${String(payload.recipeId ?? '')}" does not match CLI recipe "${opts.recipe}"; no receipt was synced.\n`,
      );
      process.exitCode = 1;
      return;
    }

    const rawPayloadRepos = payload.repos;
    if (!isStringArray(rawPayloadRepos) || rawPayloadRepos.length === 0) {
      console.error(
        '\n[error] --retry-sync-json repos must be a non-empty string array matching --repos; no receipt was synced.\n',
      );
      process.exitCode = 1;
      return;
    }

    let expectedRepos: string[];
    let payloadRepos: string[];
    try {
      expectedRepos = deriveUniqueAppTargets(
        opts.repos
          .split(',')
          .map((repo) => repo.trim())
          .filter(Boolean),
      ).map((params) => params.appId);
      payloadRepos = deriveUniqueAppTargets(rawPayloadRepos).map((params) => params.appId);
    } catch (err) {
      console.error(
        `\n[error] --retry-sync-json repos are invalid: ${err instanceof Error ? err.message : String(err)}; no receipt was synced.\n`,
      );
      process.exitCode = 1;
      return;
    }
    if (!arraysEqual(payloadRepos, expectedRepos)) {
      console.error(
        `\n[error] --retry-sync-json repos (${payloadRepos.join(',')}) do not match CLI --repos (${expectedRepos.join(',')}); no receipt was synced.\n`,
      );
      process.exitCode = 1;
      return;
    }
    if (typeof payload.clientOperationId !== 'string' || !payload.clientOperationId.trim()) {
      payload.clientOperationId = generateClientOperationId();
    }
    const syncRes = await syncToFactoryServer(opts.server, '/api/batch-prs/runs', payload);
    if (!syncRes.ok) {
      console.error(`\n[error] Receipt sync retry failed: ${syncRes.error ?? 'unknown error'}\n`);
      console.error(
        `  Retry again with the same operation ID:\n  factory batch-pr --recipe ${opts.recipe} --repos ${opts.repos} --server ${shellQuoteSingle(opts.server)} --retry-sync-json ${shellQuoteSingle(JSON.stringify(payload))}\n`,
      );
      process.exitCode = 1;
      return;
    }
    console.log(
      `\n[ok] Synced previously completed batch-pr run (${syncRes.id}) to factory-server.\n`,
    );
    return;
  }

  const manifest = JSON.parse(
    readFileSync(resolve(AGENT_KIT_DIR, 'manifest.json'), 'utf8'),
  ) as ManifestShape;

  const recipe = manifest.batchRecipes.find((r) => r.id === opts.recipe);
  if (!recipe) {
    const ids = manifest.batchRecipes.map((r) => r.id).join(', ');
    throw new Error(`Unknown recipe "${opts.recipe}". Available recipes: ${ids}`);
  }

  const rawRepoIds = opts.repos
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (rawRepoIds.length === 0) {
    throw new Error('Provide at least one app/repo via --repos (e.g. --repos APP-012,APP-014)');
  }

  if (rawRepoIds.length > MAX_BATCH_REPOS) {
    console.error(
      `\n[error] --repos accepts at most ${MAX_BATCH_REPOS} repositories per batch run (received ${rawRepoIds.length}). Split into smaller waves before applying.\n`,
    );
    process.exitCode = 1;
    return;
  }

  // Validate all IDs and reject normalized slug/IAM/namespace collisions BEFORE any side effects.
  const derivedList = deriveUniqueAppTargets(rawRepoIds);
  const repoList = derivedList.map((d) => d.appId);

  const localRoot = opts.localDir ? resolve(opts.localDir) : null;
  const gheBaseUrl = process.env.GHE_BASE_URL?.trim();
  const gheToken = process.env.GHE_TOKEN?.trim();
  const hasGheCreds = Boolean(gheBaseUrl && gheToken);

  // Explicit mode separation: when --local-dir is set, NEVER trigger remote GHE calls even if GHE credentials exist.
  const isLocalApply = Boolean(opts.apply && localRoot);
  const isLiveRemotePr = Boolean(opts.apply && !localRoot && hasGheCreds);

  if (opts.apply && !localRoot && !hasGheCreds) {
    console.error(
      '\n[error] Cannot run `--apply` for remote PRs without GHE_BASE_URL and GHE_TOKEN set (or pass `--local-dir <dir>` to materialize locally).\n',
    );
    process.exitCode = 1;
    return;
  }

  // Preflight estimated sync payload size before touching any local or remote repository.
  const estimatedPayloadBytes = Buffer.byteLength(
    JSON.stringify({
      recipeId: recipe.id,
      repos: repoList,
      mode: isLiveRemotePr ? 'live' : 'dry-run',
      prUrls: derivedList.map(
        (d) => `https://ghe.example.internal/custody/${d.appSlug}/pull/99999`,
      ),
      commitShas: Object.fromEntries(derivedList.map((d) => [d.appId, '0'.repeat(40)])),
      clientOperationId: 'op_00000000-0000-0000-0000-000000000000',
    }),
    'utf8',
  );
  if (estimatedPayloadBytes > MAX_SYNC_PAYLOAD_BYTES) {
    console.error(
      `\n[error] Batch run metadata (${estimatedPayloadBytes} bytes) exceeds factory-server payload limit (${MAX_SYNC_PAYLOAD_BYTES} bytes). Reduce --repos count.\n`,
    );
    process.exitCode = 1;
    return;
  }

  const mode: 'live' | 'dry-run' = isLiveRemotePr ? 'live' : 'dry-run';
  const displayMode = isLiveRemotePr ? 'live' : isLocalApply ? 'local-applied' : 'dry-run';
  const clientOperationId = generateClientOperationId();

  console.log(`\nfactory batch-pr · recipe=${recipe.id} (agent-kit v${manifest.version})`);
  console.log(`  target=${recipe.targetPath}  repos=${repoList.join(', ')}  mode=${displayMode}`);
  console.log(`  policy=never-push-default-branch (branch=factory/${recipe.id})\n`);

  const verifiedPrUrls: string[] = [];
  const commitShas: Record<string, string> = {};
  const succeededRepos: string[] = [];

  for (let i = 0; i < derivedList.length; i++) {
    const params = derivedList[i]!;

    if (recipe.template) {
      const rendered = renderTemplate(recipe.template, params);
      if (i === 0) {
        console.log(`--- diff preview (${params.appId} · ${recipe.targetPath}) ---`);
        for (const line of rendered.trimEnd().split('\n')) {
          console.log(`+ ${line}`);
        }
        console.log('--- end preview ---\n');
      }

      if (isLocalApply && localRoot) {
        const outcome = applyTemplateInContainedDir(
          localRoot,
          params.appSlug,
          recipe.targetPath,
          rendered,
        );
        if (outcome.status === 'missing') {
          console.error(
            `  [FAILED] ${params.appId} (${params.appSlug}) → missing local output directory ${outcome.detailPath ?? localRoot}`,
          );
          process.exitCode = 1;
          continue;
        }
        succeededRepos.push(params.appId);
        console.log(
          `  [LOCAL ${outcome.status.toUpperCase()}] ${params.appId} (${params.appSlug}) → ${outcome.detailPath} (no remote PR created)`,
        );
        continue;
      }
    } else if (recipe.replacements) {
      if (i === 0) {
        console.log(`--- replacement rules (${recipe.id}) ---`);
        for (const rep of recipe.replacements) {
          console.log(`- ${rep.from}`);
          console.log(`+ ${rep.to}`);
        }
        console.log('--- end rules ---\n');
      }

      if (isLocalApply && localRoot) {
        const outcome = applyReplacementsInContainedDir(
          localRoot,
          params.appSlug,
          recipe.replacements,
        );
        if (outcome.skippedNonUtf8Files > 0) {
          console.warn(
            `  [warn] ${params.appSlug}: skipped ${outcome.skippedNonUtf8Files} non-UTF-8 file(s) without modification`,
          );
        }
        if (outcome.status === 'missing') {
          console.error(
            `  [FAILED] ${params.appId} (${params.appSlug}) → missing local repository directory ${outcome.detailPath ?? join(localRoot, params.appSlug)}`,
          );
          process.exitCode = 1;
          continue;
        }
        succeededRepos.push(params.appId);
        console.log(
          `  [LOCAL ${outcome.status.toUpperCase()}] ${params.appId} (${params.appSlug}) → ${outcome.updatedFiles} file(s) updated in ${outcome.detailPath} (no remote PR created)`,
        );
        continue;
      }
    }

    if (isLiveRemotePr) {
      try {
        const upstream = await publishAndOpenUpstreamGhePullRequest(
          gheBaseUrl!,
          gheToken!,
          params,
          recipe,
        );
        verifiedPrUrls.push(upstream.htmlUrl);
        commitShas[params.appId] = upstream.headSha;
        succeededRepos.push(params.appId);
        console.log(
          `  [PR OPENED] ${params.appId} (${params.appSlug}) → #${upstream.number} ${upstream.htmlUrl} (sha:${upstream.headSha.slice(0, 8)})`,
        );
      } catch (err) {
        console.error(
          `  [FAILED] ${params.appId} (${params.appSlug}) → ${err instanceof Error ? err.message : String(err)}`,
        );
        process.exitCode = 1;
      }
    } else {
      succeededRepos.push(params.appId);
      console.log(
        `  [DRY-RUN] ${params.appId} (${params.appSlug}) → branch factory/${recipe.id} (no remote PR created)`,
      );
    }
  }

  if (succeededRepos.length === 0) {
    console.error(
      `\n[error] 0 repositories succeeded in ${displayMode} mode; skipping receipt creation.\n`,
    );
    process.exitCode = 1;
    return;
  }

  if (isLocalApply) {
    console.log('\nLocal apply complete. No factory-server or upstream GHE request was made.\n');
    return;
  }

  const runPayload: Record<string, unknown> = {
    recipeId: recipe.id,
    repos: succeededRepos,
    mode,
    prUrls: verifiedPrUrls,
    ...(Object.keys(commitShas).length > 0 ? { commitShas } : {}),
    clientOperationId,
  };

  const syncRes = await syncToFactoryServer(opts.server, '/api/batch-prs/runs', runPayload);
  if (!syncRes.ok && isLiveRemotePr) {
    console.warn(
      `\n[warn] Upstream PR(s) succeeded, but syncing run receipt to ${opts.server} failed (${syncRes.error ?? 'unreachable'}).`,
    );
    console.warn(
      `  Retry sync without re-creating PRs:\n  factory batch-pr --recipe ${recipe.id} --repos ${succeededRepos.join(',')} --server ${shellQuoteSingle(opts.server)} --retry-sync-json ${shellQuoteSingle(JSON.stringify(runPayload))}\n`,
    );
    process.exitCode = 1;
    return;
  }

  if (!opts.apply) {
    console.log(
      '\nDry-run complete. Re-run with --apply --local-dir <dir> to write files locally, or set GHE_BASE_URL + GHE_TOKEN with --apply to open verified PRs.\n',
    );
  }
}

import { execFile } from 'node:child_process';
import { createSign } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, sep } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import type { Invocation } from './contract.ts';

const execute = promisify(execFile);

async function installationToken(origin: URL, repo: string) {
  if (process.env.GHE_READ_TOKEN) return process.env.GHE_READ_TOKEN;
  const appId = process.env.GHE_APP_ID;
  const installation = process.env.GHE_INSTALLATION_ID;
  const key = process.env.GHE_APP_PRIVATE_KEY;
  if (!appId && !installation && !key) return undefined;
  if (!appId || !installation?.match(/^\d+$/) || !key)
    throw Error('Incomplete GHE App credentials');
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const claims =
    encode({ alg: 'RS256', typ: 'JWT' }) +
    '.' +
    encode({ iat: now - 60, exp: now + 540, iss: appId });
  const jwt = claims + '.' + createSign('RSA-SHA256').update(claims).sign(key, 'base64url');
  const url = new URL('/api/v3/app/installations/' + installation + '/access_tokens', origin);
  const response = await fetch(url, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    headers: {
      Authorization: 'Bearer ' + jwt,
      'Content-Type': 'application/json',
      Accept: 'application/vnd.github+json',
    },
    body: JSON.stringify({ permissions: { contents: 'read' }, repositories: [basename(repo)] }),
  });
  if (!response.ok) throw Error('GHE installation token request failed (' + response.status + ')');
  return z.object({ token: z.string().min(1) }).parse(await response.json()).token;
}

async function source(repo: string) {
  if (process.env.AGENTCORE_REPO_ROOT) {
    const base = await realpath(process.env.AGENTCORE_REPO_ROOT);
    const path = await realpath(join(base, repo));
    if (!path.startsWith(base + sep)) throw Error('Repository outside configured mirror root');
    return { url: path, protocol: 'file' };
  }
  const origin = new URL(process.env.GHE_ORIGIN ?? '');
  if (
    origin.protocol !== 'https:' ||
    origin.username ||
    origin.password ||
    origin.href !== origin.origin + '/'
  ) {
    throw Error('GHE_ORIGIN must be an HTTPS origin');
  }
  return {
    url: new URL('/' + repo + '.git', origin).href,
    protocol: 'https',
    token: await installationToken(origin, repo),
  };
}

export async function withCheckout<T>(
  job: Invocation,
  work: (root: string) => Promise<T>,
): Promise<T> {
  const remote = await source(job.repo);
  const dir = await mkdtemp(join(tmpdir(), 'factory-checkout-'));
  try {
    // A stable repository basename is part of the scanner snapshot identity.
    const root = join(dir, basename(job.repo));
    const env = {
      PATH: process.env.PATH,
      HOME: dir,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0',
      GIT_ALLOW_PROTOCOL: remote.protocol,
      GIT_SSL_CAINFO: process.env.GIT_SSL_CAINFO,
      ...(remote.token
        ? {
            GIT_CONFIG_COUNT: '1',
            GIT_CONFIG_KEY_0: 'http.extraHeader',
            GIT_CONFIG_VALUE_0:
              'Authorization: Basic ' +
              Buffer.from('x-access-token:' + remote.token).toString('base64'),
          }
        : {}),
    };
    const git = (...args: string[]) =>
      execute(
        'git',
        [
          '-c',
          'core.hooksPath=/dev/null',
          '-c',
          'core.symlinks=false',
          '-c',
          'http.followRedirects=false',
          ...args,
        ],
        { env, timeout: 120_000, maxBuffer: 4 * 1024 * 1024 },
      );
    const [head, base] =
      job.workerMode === 'pr-reviewer'
        ? [job.headSha, job.baseSha]
        : [job.commitSha, job.previousCommitSha];
    await git('init', '--quiet', '--template=', root);
    await git(
      '-C',
      root,
      'fetch',
      '--quiet',
      '--no-tags',
      '--depth=1',
      remote.url,
      ...new Set(base ? [head, base] : [head]),
    );
    if (
      job.workerMode === 'pr-reviewer' &&
      job.previousReviewedHeadSha &&
      job.previousReviewedHeadSha !== head &&
      job.previousReviewedHeadSha !== base
    ) {
      try {
        await git(
          '-C',
          root,
          'fetch',
          '--quiet',
          '--no-tags',
          '--depth=1',
          remote.url,
          job.previousReviewedHeadSha,
        );
      } catch {
        // Force-pushed prior commit may no longer be reachable; fall back to full base..head diff.
      }
    }
    await git('-C', root, 'checkout', '--quiet', '--detach', head);
    const actual = await git('-C', root, 'rev-parse', 'HEAD');
    if (actual.stdout.trim() !== head) throw Error('Checkout commit mismatch');
    return await work(root);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

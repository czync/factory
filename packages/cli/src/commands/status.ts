import { spawnSync } from 'node:child_process';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { readBundle } from '../../../scanner/contract.ts';
import { buildFactoryAuthHeaders, resolveContainedPath } from '../lib/derive.ts';

const healthSchema = z.object({
  status: z.literal('ok'), service: z.literal('factory-server'),
  mcpEndpoint: z.string(), mcpTools: z.number().int().nonnegative(),
});

export async function runStatusCommand(dir: string | undefined, opts: { json?: boolean; server?: string }) {
  const git = !dir && spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  const root = realpathSync(dir ?? (git && git.status === 0 ? git.stdout.trim() : '.'));
  if (!statSync(root).isDirectory()) throw Error('Expected a repository directory: ' + root);
  const nextActions: { reason: string; argv: string[] }[] = [];
  const problems: string[] = [];
  const bundleDir = resolveContainedPath(root, '.factory/bundle');
  let bundle = null;
  if (existsSync(join(bundleDir, 'manifest.json')) || existsSync(join(bundleDir, 'facts.jsonl'))) {
    try {
      const { manifest } = readBundle(bundleDir);
      bundle = { appId: manifest.appId, snapshotId: manifest.snapshotId, commit: manifest.commit, counts: manifest.counts };
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error));
    }
  }
  if (!bundle) {
    nextActions.push({ reason: 'Build a fact bundle from this checkout', argv: ['factory', 'scan', '.'] });
  } else {
    nextActions.push({ reason: 'Inspect this scan offline', argv: ['factory', 'graph', bundle.appId, '--local', '.factory/bundle', '--json'] });
    nextActions.push({ reason: 'Export Graphify-compatible graph JSON from this scan', argv: ['factory', 'graph', 'export', '.factory/bundle'] });
  }
  const kitLockPresent = existsSync(resolveContainedPath(root, '.factory/agent-kit.lock.json'));
  if (!kitLockPresent) nextActions.push({ reason: 'Install repository agent instructions', argv: ['factory', 'kit', 'sync', '.'] });
  const baselinePresent = existsSync(resolveContainedPath(root, '.factory/wp00-baseline.json'));
  if (baselinePresent) nextActions.push({ reason: 'Validate the existing WP-00 baseline', argv: ['factory', 'verify', '.', '--wp', 'WP-00'] });

  let server = null;
  if (opts.server) {
    try {
      const response = await fetch(opts.server.replace(/\/$/, '') + '/health', {
        redirect: 'manual', headers: { Accept: 'application/json', ...buildFactoryAuthHeaders('read') },
        signal: AbortSignal.timeout(2500),
      });
      if (!response.ok) throw Error('HTTP ' + response.status);
      server = healthSchema.parse(await response.json());
    } catch (error) {
      problems.push(`Factory server check failed: ${error instanceof Error ? error.message : String(error)}`);
      nextActions.push({ reason: 'Check the server process and endpoint', argv: ['factory', 'server', '--help'] });
    }
  }
  const report = { root, bundle, kitLockPresent, baselinePresent, server, problems, nextActions };
  if (opts.json) console.log(JSON.stringify(report, null, 2));
  else {
    console.log(`Repository: ${root}\nFact bundle: ${bundle ? bundle.appId + ' · ' + bundle.snapshotId : 'unavailable'}`);
    console.log(`Agent Kit lock: ${kitLockPresent ? 'present' : 'missing'}\nWP-00 baseline: ${baselinePresent ? 'present' : 'missing'}`);
    if (server) console.log(`Server: ${server.service} · ${server.mcpTools} MCP tools at ${server.mcpEndpoint}`);
    for (const problem of problems) console.error(problem);
    for (const action of nextActions) {
      const command = action.argv.map(arg => /^[a-z0-9_./:-]+$/i.test(arg) ? arg : "'" + arg.replaceAll("'", "'\\''") + "'").join(' ');
      console.log(`${action.reason}: ${command}`);
    }
  }
  if (problems.length) process.exitCode = 1;
}

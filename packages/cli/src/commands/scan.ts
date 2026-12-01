import { existsSync, realpathSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { z } from 'zod';
import { readBundle, writeBundle } from '../../../scanner/contract.ts';
import { scanRepository } from '../../../scanner/index.ts';
import { buildFactoryAuthHeaders } from '../lib/derive.ts';

interface Options {
  appId?: string;
  copyPath: string[];
  ddlDir?: string;
  scheduleDir?: string;
  listing?: string;
  out: string;
  push?: boolean;
  server: string;
}
export async function runScanCommand(dir: string, opts: Options) {
  const root = realpathSync(dir),
    out = resolve(opts.out);
  const base = opts.server.replace(/\/$/, '');
  async function request(path: string, body?: unknown) {
    const response = await fetch(base + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        ...buildFactoryAuthHeaders(body ? 'write' : 'read'),
        'Content-Type': 'application/json',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(60000),
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!response.ok) throw Error('HTTP ' + response.status + ': ' + (await response.text()));
    return response.json() as Promise<unknown>;
  }
  const expectedSnapshotId = opts.push
    ? z.object({ snapshotId: z.string().nullable() }).parse(await request('/api/ingest/head'))
        .snapshotId
    : null;
  const previous = existsSync(join(out, 'manifest.json')) ? readBundle(out) : undefined;
  const { bundle, stats } = scanRepository({
    root,
    appId: opts.appId ?? basename(root),
    copyPaths: opts.copyPath,
    ddlDir: opts.ddlDir,
    scheduleDir: opts.scheduleDir,
    listing: opts.listing,
    excludeDir: out,
    previous,
  });
  writeBundle(out, bundle);
  if (opts.push)
    await request('/api/ingest/facts', {
      bundlePath: realpathSync(out),
      expectedSnapshotId,
      sha256: bundle.manifest.sha256,
    });
  process.stdout.write(
    JSON.stringify({
      bundleDir: out,
      snapshotId: bundle.manifest.snapshotId,
      counts: bundle.manifest.counts,
      ...stats,
      pushed: Boolean(opts.push),
    }) + '\n',
  );
}

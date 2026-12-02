import { existsSync, realpathSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { z } from 'zod';
import type { Bundle } from '../../../scanner/contract.ts';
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
const SnapshotHeadSchema = z.object({ snapshotId: z.string().nullable() }).strict();
const PublishResponseSchema = z.object({ snapshotId: z.string() });

export async function runScanCommand(dir: string, opts: Options): Promise<void> {
  const root = realpathSync(dir),
    out = resolve(opts.out);
  const base = opts.server.replace(/\/$/, '');
  async function request(path: string, body?: unknown): Promise<unknown> {
    const url = base + path;
    const response = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: {
        ...buildFactoryAuthHeaders(body ? 'write' : 'read'),
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(60000),
      body: body ? JSON.stringify(body) : undefined,
    });
    if (response.status >= 300 && response.status < 400) {
      throw Error(`Unexpected redirect HTTP ${response.status} from ${url}`);
    }
    if (!response.ok) throw Error('HTTP ' + response.status + ': ' + (await response.text()));
    const contentType = response.headers.get('content-type') ?? '';
    const mediaType = contentType.split(';', 1)[0]?.trim().toLowerCase();
    if (mediaType !== 'application/json') {
      throw Error(`Expected JSON from ${url}, received "${contentType || 'missing'}" Content-Type`);
    }
    try {
      return await response.json();
    } catch (error) {
      throw Error(
        `Invalid JSON from ${url}: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
  }
  // Pin the remote head before scanning so a concurrent publication still conflicts.
  // Keep the local scan usable even when that initial request fails.
  let head: { snapshotId: string | null } | undefined;
  let headFailure: unknown;
  if (opts.push) {
    try {
      head = SnapshotHeadSchema.parse(await request('/api/ingest/head'));
    } catch (error) {
      headFailure = error;
    }
  }
  let previous: Bundle | undefined;
  if (existsSync(join(out, 'manifest.json'))) {
    try {
      previous = readBundle(out);
    } catch (error) {
      console.error(
        `[cache-warning] Ignoring invalid fact bundle cache at ${out}; rebuilding safely from source: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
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
  if (opts.push) {
    try {
      if (!head) throw headFailure;
      const published = PublishResponseSchema.parse(
        await request('/api/ingest/facts', {
          bundlePath: realpathSync(out),
          expectedSnapshotId: head.snapshotId,
          sha256: bundle.manifest.sha256,
        }),
      );
      if (published.snapshotId !== bundle.manifest.snapshotId) {
        throw Error(
          `Factory server acknowledged snapshotId ${published.snapshotId}, expected ${bundle.manifest.snapshotId}`,
        );
      }
    } catch (error) {
      throw Error(
        `Local bundle saved at ${out}. Publish failed: ${error instanceof Error ? error.message : String(error)}. Check the server and retry scan --push to reuse the bundle.`,
        { cause: error },
      );
    }
  }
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

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { z } from 'zod';
import {
  runKitPlaybookCommand,
  runKitPrincipleCommand,
  runKitSyncCommand,
} from '../src/commands/kitSync.ts';
import { runScanCommand } from '../src/commands/scan.ts';
import { AGENT_KIT_DIR } from '../src/lib/derive.ts';
import { readBundle, writeBundle } from '../../scanner/contract.ts';
import { scanRepository } from '../../scanner/index.ts';

const ManifestShape = z.object({
  version: z.string(),
  playbooks: z.array(z.string()),
  principles: z.array(z.string()),
});

function kitManifest() {
  const raw: unknown = JSON.parse(readFileSync(resolve(AGENT_KIT_DIR, 'manifest.json'), 'utf8'));
  return ManifestShape.parse(raw);
}

test('kit sync refuses to overwrite a generated file after a manual edit', async () => {
  const target = mkdtempSync(join(tmpdir(), 'factory-kit-sync-'));
  const previousExitCode = process.exitCode;
  try {
    process.exitCode = undefined;
    await runKitSyncCommand(target);
    const prompt = join(target, '.github/prompts/factory-bug-fix.prompt.md');
    const edited = readFileSync(prompt, 'utf8') + '\nmanual edit\n';
    writeFileSync(prompt, edited);

    const result = await runKitSyncCommand(target);

    assert.equal(process.exitCode, 1);
    assert.ok(result.driftedFiles.includes('.github/prompts/factory-bug-fix.prompt.md'));
    assert.equal(readFileSync(prompt, 'utf8'), edited);
  } finally {
    process.exitCode = previousExitCode;
    rmSync(target, { recursive: true, force: true });
  }
});

test('online and offline kit JSON have the same shape and forward read auth', async (t) => {
  const manifest = kitManifest();
  const playbookId = 'bug-fix';
  const principleId = 'prove-it-works';
  const playbookContent = readFileSync(
    resolve(AGENT_KIT_DIR, 'playbooks', `${playbookId}.md`),
    'utf8',
  );
  const principleContent = readFileSync(
    resolve(AGENT_KIT_DIR, 'principles', `${principleId}.md`),
    'utf8',
  );
  const requests: Array<{ url: string; headers: Headers }> = [];
  const outputs: string[] = [];
  t.mock.method(console, 'log', (...args: unknown[]) => {
    outputs.push(String(args[0] ?? ''));
  });
  const originalFetch = globalThis.fetch;
  const previousToken = process.env.FACTORY_API_TOKEN;
  process.env.FACTORY_API_TOKEN = 'read-token';
  globalThis.fetch = async (input, init) => {
    requests.push({ url: String(input), headers: new Headers(init?.headers) });
    if (String(input).includes('/playbooks/')) {
      return new Response(
        JSON.stringify({
          version: manifest.version,
          available: manifest.playbooks,
          playbook: { id: playbookId, content: playbookContent },
        }),
        { status: 200, headers: { 'content-type': 'application/json; charset=utf-8' } },
      );
    }
    return new Response(
      JSON.stringify({
        version: manifest.version,
        available: manifest.principles,
        principles: [{ id: principleId, content: principleContent }],
      }),
      { status: 200, headers: { 'content-type': 'application/json; charset=utf-8' } },
    );
  };
  try {
    process.exitCode = undefined;
    await runKitPlaybookCommand(playbookId, { server: 'http://factory', json: true });
    const onlinePlaybook: unknown = JSON.parse(outputs.at(-1) ?? '');
    outputs.length = 0;
    await runKitPlaybookCommand(playbookId, { offline: true, json: true });
    const offlinePlaybook: unknown = JSON.parse(outputs.at(-1) ?? '');
    assert.deepEqual(offlinePlaybook, onlinePlaybook);

    outputs.length = 0;
    await runKitPrincipleCommand([principleId], { server: 'http://factory', json: true });
    const onlinePrinciple: unknown = JSON.parse(outputs.at(-1) ?? '');
    outputs.length = 0;
    await runKitPrincipleCommand([principleId], { offline: true, json: true });
    const offlinePrinciple: unknown = JSON.parse(outputs.at(-1) ?? '');
    assert.deepEqual(offlinePrinciple, onlinePrinciple);
    assert.equal(requests[0]?.headers.get('authorization'), 'Bearer read-token');
    assert.equal(requests[0]?.headers.get('accept'), 'application/json');
    assert.equal(process.exitCode, undefined);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousToken === undefined) delete process.env.FACTORY_API_TOKEN;
    else process.env.FACTORY_API_TOKEN = previousToken;
  }
});

test('kit reads reject redirects and wrong content types with a failing exit code', async (t) => {
  const errors: string[] = [];
  t.mock.method(console, 'error', (...args: unknown[]) => {
    errors.push(String(args[0] ?? ''));
  });
  const originalFetch = globalThis.fetch;
  const previousExitCode = process.exitCode;
  try {
    globalThis.fetch = async () =>
      new Response('login', {
        status: 302,
        headers: { location: 'https://login.example.test', 'content-type': 'text/html' },
      });
    process.exitCode = undefined;
    await runKitPlaybookCommand('bug-fix', { server: 'http://factory', json: true });
    assert.equal(process.exitCode, 1);
    assert.match(errors.at(-1) ?? '', /redirect-error/);

    errors.length = 0;
    globalThis.fetch = async () =>
      new Response('<html>not json</html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
    process.exitCode = undefined;
    await runKitPrincipleCommand([], { server: 'http://factory', json: true });
    assert.equal(process.exitCode, 1);
    assert.match(errors.at(-1) ?? '', /Expected JSON/);
  } finally {
    globalThis.fetch = originalFetch;
    process.exitCode = previousExitCode;
  }
});

test('graph --json emits impact only and exits nonzero for a missing local node', () => {
  const root = mkdtempSync(join(tmpdir(), 'factory-graph-'));
  try {
    const bundle = scanRepository({ root, appId: 'APP-EMPTY' }).bundle;
    const bundleDir = join(root, 'bundle');
    writeBundle(bundleDir, bundle);
    const result = spawnSync(
      process.execPath,
      [
        resolve('packages/cli/src/index.ts'),
        'graph',
        'PROGRAM:MISSING',
        '--local',
        bundleDir,
        '--json',
      ],
      { cwd: resolve('.'), encoding: 'utf8' },
    );
    assert.equal(result.status, 1, result.stderr);
    const impact: unknown = JSON.parse(result.stdout);
    assert.ok(impact && typeof impact === 'object');
    assert.equal((impact as { node: unknown }).node, null);
    assert.equal(Object.hasOwn(impact, 'coverage'), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('scan safely rebuilds a corrupt cache and verifies the pushed snapshot receipt', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'factory-scan-'));
  const out = join(root, 'bundle');
  const previousExitCode = process.exitCode;
  try {
    writeFileSync(join(root, 'main.cob'), '       IDENTIFICATION DIVISION.\n');
    const first = spawnSync(
      process.execPath,
      [resolve('packages/cli/src/index.ts'), 'scan', root, '--app-id', 'APP-SCAN', '--out', out],
      { cwd: resolve('.'), encoding: 'utf8' },
    );
    assert.equal(first.status, 0, first.stderr);
    writeFileSync(join(out, 'manifest.json'), '{');
    const rebuilt = spawnSync(
      process.execPath,
      [resolve('packages/cli/src/index.ts'), 'scan', root, '--app-id', 'APP-SCAN', '--out', out],
      { cwd: resolve('.'), encoding: 'utf8' },
    );
    assert.equal(rebuilt.status, 0, rebuilt.stderr);
    assert.match(rebuilt.stderr, /cache-warning.*rebuilding safely/i);
    const rebuiltSummary: unknown = JSON.parse(rebuilt.stdout);
    assert.equal(typeof (rebuiltSummary as { snapshotId: unknown }).snapshotId, 'string');

    const requests: Array<{ url: string; body: string }> = [];
    const originalFetch = globalThis.fetch;
    t.after(() => {
      globalThis.fetch = originalFetch;
    });
    globalThis.fetch = async (input, init) => {
      requests.push({ url: String(input), body: String(init?.body ?? '') });
      if (requests.length === 1) {
        return new Response(JSON.stringify({ snapshotId: null }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          snapshotId: 'wrong-snapshot',
          publishedAt: new Date().toISOString(),
          created: true,
        }),
        { status: 201, headers: { 'content-type': 'application/json' } },
      );
    };
    process.exitCode = undefined;
    await assert.rejects(
      runScanCommand(root, {
        appId: 'APP-SCAN',
        copyPath: [],
        out,
        push: true,
        server: 'http://factory',
      }),
      /acknowledged snapshotId .* expected/,
    );
    assert.equal(requests.length, 2);
    const pushBody: unknown = JSON.parse(requests[1]?.body ?? '{}');
    assert.equal((pushBody as { expectedSnapshotId: unknown }).expectedSnapshotId, null);
  } finally {
    process.exitCode = previousExitCode;
    rmSync(root, { recursive: true, force: true });
  }
});

test('readBundle reports a malformed manifest clearly', () => {
  const root = mkdtempSync(join(tmpdir(), 'factory-bundle-'));
  try {
    writeFileSync(join(root, 'manifest.json'), '{');
    assert.throws(() => readBundle(root), /Invalid fact bundle manifest/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

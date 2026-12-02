import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  deriveUniqueAppTargets,
  resolveContainedPath,
  shellQuoteSingle,
  syncToFactoryServer,
  validatePortalSlug,
  writeFileSafeAtPath,
  writeFileSafeContained,
} from '../src/lib/derive.ts';

test('contained file operations reject traversal, symlink escapes and non-regular targets', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'factory-paths-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const base = join(root, 'base');
  const outside = join(root, 'outside');
  mkdirSync(base);
  mkdirSync(outside);
  writeFileSync(join(outside, 'keep'), 'original');
  symlinkSync(outside, join(base, 'link'));
  symlinkSync(join(outside, 'keep'), join(base, 'file'));
  for (const path of ['../outside/keep', join(outside, 'keep'), 'link/missing/child', 'file']) {
    assert.throws(() => writeFileSafeContained(base, path, 'overwritten'), /escapes|symbolic link/);
  }
  assert.throws(() => writeFileSafeAtPath(join(base, 'file'), 'overwritten'), /symbolic link/);
  assert.throws(() => writeFileSafeAtPath(join(base, 'link/keep'), 'overwritten'), /symbolic link/);
  assert.throws(() => writeFileSafeAtPath(base, 'overwrite directory'), /non-regular/);
  assert.equal(readFileSync(join(outside, 'keep'), 'utf8'), 'original');
  assert.deepEqual(readdirSync(outside), ['keep']);
  const target = writeFileSafeContained(base, 'safe/nested/file.json', 'one');
  assert.equal(target, resolveContainedPath(base, 'safe/nested/file.json'));
  writeFileSafeAtPath(target, 'two');
  assert.equal(readFileSync(target, 'utf8'), 'two');
  assert.equal(statSync(target).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(join(base, 'safe/nested')), ['file.json']);
});

test('target derivation rejects normalized collisions and traversal before template rendering', () => {
  assert.throws(() => deriveUniqueAppTargets(['app-012', ' APP-012 ']), /duplicate/i);
  assert.throws(() => deriveUniqueAppTargets(['unit-a', 'unit_a']), /collision/i);
  assert.throws(() => deriveUniqueAppTargets(['../app']), /invalid appId/i);
  assert.throws(() => validatePortalSlug('../x'), /invalid portal/i);
  assert.equal(validatePortalSlug(' SeRvIceNow '), 'servicenow');
  assert.equal(shellQuoteSingle("O'Brien"), "'O'\\''Brien'");
});

test('receipt confirmation verifies content type, receipt identity, operation ID and redirect behavior', async (t) => {
  const path = '/api/onboarding/receipts';
  const payload = { appId: 'APP-012', clientOperationId: 'op_request' };
  const valid = { ...payload, id: 'rcpt_123' };
  const cases = [
    { response: Response.json(valid), ok: true },
    {
      response: Response.json({ ...valid, clientOperationId: undefined }),
      error: /clientOperationId/,
    },
    {
      response: Response.json({ ...valid, clientOperationId: 'other' }),
      error: /clientOperationId/,
    },
    { response: Response.json({ ...valid, id: 'batch_123' }), error: /receipt ID/ },
    { response: Response.json({ ...valid, appId: 'APP-014' }), error: /appId/ },
    { response: new Response('<html>Login</html>'), error: /Content-Type/ },
    {
      response: new Response(JSON.stringify(valid), {
        headers: { 'Content-Type': 'text/plain; example=application/json' },
      }),
      error: /Content-Type/,
    },
    {
      response: new Response('{', { headers: { 'content-type': 'application/json' } }),
      error: /Malformed JSON/,
    },
    {
      response: new Response(null, {
        status: 302,
        headers: { location: 'https://example.test/login' },
      }),
      error: /redirect/,
    },
    { response: Response.json({ error: 'Forbidden' }, { status: 403 }), error: /403: Forbidden/ },
  ];
  for (const entry of cases) {
    const mock = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
      assert.equal(init.method, 'POST');
      assert.equal(init.redirect, 'manual');
      assert.equal(url, 'https://factory.test' + path);
      assert.deepEqual(JSON.parse(String(init.body)), payload);
      return entry.response;
    });
    const result = await syncToFactoryServer('https://factory.test/', path, payload);
    assert.equal(result.ok, entry.ok === true);
    if (entry.error) assert.match(result.error ?? '', entry.error);
    else assert.equal(result.id, valid.id);
    assert.equal(mock.mock.callCount(), 1);
    mock.mock.restore();
  }
});

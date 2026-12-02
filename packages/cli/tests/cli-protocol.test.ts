import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { verifyEvidenceManifestContent } from '../../agent-kit/engine/deterministicCheck.ts';
import manifest from '../../agent-kit/manifest.json' with { type: 'json' };
import registry from '../../agent-kit/codemods/registry.json' with { type: 'json' };
import { getPrEvidenceContext } from '../../server/src/state.ts';
import { createFactoryServer } from '../../server/src/index.ts';

function cli(args: string[], env: NodeJS.ProcessEnv = {}, preload?: string) {
  const imports = preload
    ? ['--import', 'data:text/javascript,' + encodeURIComponent(preload)]
    : [];
  return spawnSync(process.execPath, [...imports, resolve('packages/cli/src/index.ts'), ...args], {
    encoding: 'utf8',
    timeout: 10000,
    env: {
      ...process.env,
      FACTORY_API_TOKEN: '',
      FACTORY_WRITE_TOKEN: '',
      FACTORY_SERVER_URL: 'http://127.0.0.1:4310',
      ...env,
    },
  });
}

test('batch-pr choices, templates and commands agree with the codemod registry', () => {
  const ids = manifest.batchRecipes.map(({ id }) => id).sort();
  assert.deepEqual(ids, registry.codemods.map(({ id }) => id).sort());
  assert.equal(new Set(ids).size, ids.length);
  const help = cli(['batch-pr', '--help']);
  assert.equal(help.status, 0, help.stderr);
  for (const entry of registry.codemods) {
    const recipe = manifest.batchRecipes.find(({ id }) => id === entry.id);
    assert.ok(recipe);
    assert.equal(entry.kind, recipe.template ? 'template' : 'text-rewrite');
    assert.equal(entry.command, `factory batch-pr --recipe ${entry.id} --repos <appId>`);
    assert.ok(help.stdout.includes(entry.id));
  }
});

test('mcp-config validates the default URL and emits usable client token references', () => {
  for (const invalid of ['invalid', 'file:///tmp/server', 'https://example.test/mcp?q=1']) {
    const result = cli(['mcp-config'], { FACTORY_SERVER_URL: invalid });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /server url/i);
  }
  for (const client of ['cursor', 'vscode', 'copilot']) {
    const result = cli(['mcp-config', '--client', client, '--auth-mode', 'env'], {
      FACTORY_SERVER_URL: 'https://example.test/factory/',
      FACTORY_WRITE_TOKEN: 'test-write-secret',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(!result.stdout.includes('test-write-secret'));
    const config = JSON.parse(result.stdout);
    const entry = (config.servers ?? config.mcpServers).factory;
    assert.equal(entry.url, 'https://example.test/factory/mcp');
    assert.equal(
      entry.headers.Authorization,
      client === 'copilot' ? 'Bearer ${FACTORY_WRITE_TOKEN}' : 'Bearer ${env:FACTORY_WRITE_TOKEN}',
    );
  }
  const result = cli(['mcp-config', '--client', 'cursor'], {
    FACTORY_WRITE_TOKEN: 'write',
    FACTORY_API_TOKEN: 'read',
  });
  assert.equal(
    JSON.parse(result.stdout).mcpServers.factory.headers.Authorization,
    'Bearer ${env:FACTORY_API_TOKEN}',
  );
});

test('server help and health advertise the number of tools returned by MCP tools/list', async () => {
  const server = createFactoryServer();
  const health = await (await server.request('/health')).json();
  const response = await server.request('/mcp', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization:
        'Bearer ' + (process.env.FACTORY_API_TOKEN || process.env.FACTORY_WRITE_TOKEN || 'test'),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
  });
  assert.equal(response.status, 200);
  const { result } = await response.json();
  assert.ok(result.tools.length > 0);
  assert.equal(health.mcpTools, result.tools.length);
  const help = cli(['server', '--help']);
  assert.equal(help.status, 0);
  assert.ok(
    help.stdout.replace(/\s+/g, ' ').includes(`${result.tools.length} read-only MCP tools`),
  );
});

test('CDP commands honor the environment port and an explicit override', () => {
  const preload =
    "globalThis.fetch = async (url) => {console.error('CDP probe ' + url); throw Error('offline');};";
  for (const args of [
    ['inspect-form'],
    ['record', 'sailpoint', '--app', 'APP-012'],
    ['onboard', 'APP-012', '-c', 'portal'],
  ]) {
    for (const override of [false, true]) {
      const port = override ? '15223' : '15222';
      const result = cli(
        override ? [...args, '--attach-cdp', port] : args,
        { FACTORY_CDP_PORT: '15222' },
        preload,
      );
      assert.equal(result.status, 1, result.stderr);
      assert.ok(
        result.stderr.includes('CDP probe http://127.0.0.1:' + port + '/json/list'),
        result.stderr,
      );
    }
  }
});

test('server passes the selected port to its child process', () => {
  const childProbe =
    "if (process.argv[1]?.endsWith('/server/src/index.ts')) {console.log(process.env.FACTORY_SERVER_PORT);process.exit(0);}";
  const env = {
    FACTORY_SERVER_PORT: '15310',
    NODE_OPTIONS:
      '--import=data:text/javascript;base64,' + Buffer.from(childProbe).toString('base64'),
  };
  for (const [args, port] of [
    [['server'], '15310'],
    [['server', '--port', '15311'], '15311'],
  ] as const) {
    const result = cli([...args], env);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), port);
  }
});

test('onboard validates explicit sys_id before any upstream action during preview and apply', () => {
  const noFetch = "globalThis.fetch = () => { console.error('unexpected fetch'); throw Error(); };";
  for (const mode of [[], ['--dry-run']]) {
    const result = cli(
      ['onboard', 'APP-012', '--portal', 'servicenow', '--sys-id', 'bad', ...mode],
      {},
      noFetch,
    );
    assert.equal(result.status, 1);
    assert.match(result.stderr, /32-character hexadecimal/);
    assert.doesNotMatch(result.stderr, /unexpected fetch/);
  }
  const preview = cli([
    'onboard',
    'APP-012',
    '-c',
    'portal',
    '--portal',
    'servicenow',
    '--dry-run',
    '--sys-id',
    'a'.repeat(32),
  ]);
  assert.equal(preview.status, 0, preview.stderr);
});

test('authenticated CLI reads and receipt retries pass through Factory HTTP middleware and storage', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'factory-auth-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const serverUrl = new URL('../../server/src/index.ts', import.meta.url).href;
  const preload = `import {createFactoryServer} from ${JSON.stringify(serverUrl)};
    const app=createFactoryServer();
    globalThis.fetch = async (url,init) => {
      const req=new Request(url,init);
      const expected=req.method==='POST'?'test-write':'test-read';
      if (req.headers.get('authorization') !== 'Bearer '+expected) return new Response('wrong token',{status:401});
      return app.fetch(req);
    };`;
  const env = {
    FACTORY_API_TOKEN: 'test-read',
    FACTORY_WRITE_TOKEN: 'test-write',
    FACTORY_STATE_FILE: join(root, 'state.json'),
  };
  const read = cli(['kit', 'playbook', '--json'], env, preload);
  assert.equal(read.status, 0, read.stderr);
  assert.doesNotMatch(read.stderr, /falling back/i);
  assert.deepEqual(JSON.parse(read.stdout).available, manifest.playbooks);
  for (const command of ['playbook', 'principle']) {
    for (const options of [[], ['--offline']]) {
      const missing = cli(['kit', command, 'missing-kit-item', '--json', ...options], env, preload);
      assert.equal(missing.status, 1, missing.stderr);
      assert.equal(missing.stdout, '');
    }
  }
  const receipt = {
    appId: 'APP-012',
    step: 'test',
    channel: 'GHE API',
    receipt: 'test-receipt',
    mode: 'live',
    clientOperationId: 'op_cli_contract',
  };
  const args = ['onboard', receipt.appId, '--retry-sync-json', JSON.stringify(receipt)];
  const first = cli(args, env, preload);
  const retry = cli(args, env, preload);
  assert.equal(first.status, 0, first.stderr);
  assert.equal(retry.status, 0, retry.stderr);
  assert.match(first.stdout, /Synced onboarding receipt \(rcpt_/);
  assert.equal(retry.stdout, first.stdout);
});

test('server release gate verifies comparator provenance on a CLI-created baseline', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'factory-gm-'));
  const env = { FACTORY_BASELINE_DIR: root, FACTORY_STATE_FILE: join(root, '.factory/state.json') };
  const prior = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of Object.entries(prior)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(root, { recursive: true, force: true });
  });
  writeFileSync(join(root, 'source.txt'), 'baseline');
  mkdirSync(join(root, '.factory'));
  writeFileSync(
    join(root, '.factory/golden-master.json'),
    JSON.stringify({
      buildFingerprintSha256: 'a'.repeat(64),
      sampleDatasetSha256: 'b'.repeat(64),
      legacyOutputSha256: 'c'.repeat(64),
      targetOutputSha256: 'd'.repeat(64),
      parityPassed: true,
      comparatorVersion: 'normalizer-v1',
    }),
  );
  const init = cli(['verify', root, '--app', 'APP-012', '--init-baseline']);
  assert.equal(init.status, 0, init.stderr);
  assert.equal(getPrEvidenceContext('APP-012').wp00ReleaseGateReady, true);
  const path = join(root, '.factory/wp00-baseline.json');
  const data = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(data.goldenMaster.comparatorVersion, 'normalizer-v1');
  delete data.goldenMaster.comparatorVersion;
  writeFileSync(path, JSON.stringify(data));
  assert.equal(getPrEvidenceContext('APP-012').wp00ReleaseGateReady, false);
});

test('verify evidence fails closed when Git cannot run a guardrail', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'factory-verify-git-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'source.txt'), 'safe source\n');
  const args = ['verify', root, '--wp', 'WP-01', '--app', 'APP-012', '--write-evidence'];
  const evidencePath = join(root, '.factory/evidence-manifest.json');
  function verifyBlocked(unchecked: RegExp, preload?: string) {
    const result = cli(args, {}, preload);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.doesNotMatch(result.stdout, unchecked);
    const evidence = readFileSync(evidencePath, 'utf8');
    assert.notEqual(JSON.parse(evidence).status, 'passed');
    assert.equal(verifyEvidenceManifestContent(evidence).ok, false);
  }
  verifyBlocked(/\[PASS\]\s+GUARD-/);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
  git('init', '--quiet');
  verifyBlocked(/\[PASS\]\s+GUARD-(?:TRAILER|CMT)/);
  git('add', 'source.txt');
  git(
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.test',
    '-c',
    'commit.gpgsign=false',
    '-c',
    'core.hooksPath=/dev/null',
    'commit',
    '--quiet',
    '-m',
    'baseline',
    '-m',
    'Migration-App: APP-012\nMigration-WP: WP-01\nAI-Tool: test\nAgent-Kit-Version: 3',
  );
  const passed = cli(args);
  assert.equal(passed.status, 0, passed.stdout + passed.stderr);
  assert.equal(
    verifyEvidenceManifestContent(
      readFileSync(evidencePath, 'utf8'),
      git('rev-parse', 'HEAD').trim(),
    ).ok,
    true,
  );
  for (const [subcommand, unchecked] of [
    ['status', /\[PASS\]\s+GUARD-WP00/],
    ['diff', /\[PASS\]\s+GUARD-CMT/],
    ['log', /\[PASS\]\s+GUARD-TRAILER/],
  ] as const) {
    const preload = `import cp from 'node:child_process';import {syncBuiltinESMExports} from 'node:module';
      const spawn=cp.spawnSync;
      cp.spawnSync=(cmd,args,opts)=>cmd==='git' && args.includes(${JSON.stringify(subcommand)})
        ? {status:128,stdout:'',stderr:'injected git failure'} : spawn(cmd,args,opts);
      syncBuiltinESMExports();`;
    verifyBlocked(unchecked, preload);
  }
});

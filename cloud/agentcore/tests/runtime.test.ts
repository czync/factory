import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { invokeAws, converse } from '../src/aws.ts';
import { withCheckout } from '../src/checkout.ts';
import { invocationSchema, type ReviewJob } from '../src/contract.ts';
import { createFactoryServer } from '../../../packages/server/src/index.ts';
import { setTimeout as delay } from 'node:timers/promises';
import { createRuntime } from '../src/index.ts';
import { scanRepository } from '../../../packages/scanner/index.ts';

const pr: ReviewJob = {
  workerMode: 'pr-reviewer',
  jobId: 'test-1',
  appId: 'APP-42',
  initiatorUser: 'tester',
  repo: 'custody/pay',
  prNumber: 24,
  baseSha: 'a'.repeat(40),
  headSha: 'b'.repeat(40),
};

function deferred() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function setEnv(t: import('node:test').TestContext, key: string, value: string) {
  const original = process.env[key];
  process.env[key] = value;
  t.after(() => {
    if (original === undefined) delete process.env[key];
    else process.env[key] = original;
  });
}

test('runtime accepts only valid jobs for its deployed role and reports busy until completion', async (t) => {
  setEnv(t, 'WORKER_MODE', 'pr-reviewer');
  const entered = deferred();
  const finish = deferred();
  const app = createRuntime(async (job) => {
    assert.deepEqual(job, pr);
    entered.resolve();
    await finish.promise;
    return { jobId: job.jobId };
  });
  const invoke = (data: unknown) =>
    app.request('/invocations', { method: 'POST', body: JSON.stringify(data) });
  for (const value of [
    null,
    { ...pr, workerMode: 'kb-builder' },
    { ...pr, repo: '../secrets' },
    { ...pr, repo: 'https://remote.test/pay' },
    { ...pr, headSha: 'main' },
    { ...pr, mcpServerUrl: 'http://elsewhere' },
  ]) {
    assert.equal((await invoke(value)).status, 400);
  }
  assert.equal((await invoke({ padding: 'a'.repeat(70_000) })).status, 413);
  const pending = invoke({ ...pr, workerMode: undefined });
  await entered.promise;
  assert.deepEqual(await (await app.request('/ping')).json(), { status: 'HealthyBusy' });
  finish.resolve();
  assert.deepEqual(await (await pending).json(), { jobId: pr.jobId });
  assert.deepEqual(await (await app.request('/ping')).json(), { status: 'Healthy' });
});

test('review invocation checks the pinned commit, skips the model for blockers and cleans its clone', async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'factory-runtime-test-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  setEnv(t, 'AGENTCORE_REPO_ROOT', temp);
  setEnv(t, 'WORKER_MODE', 'pr-reviewer');
  const root = join(temp, pr.repo);
  mkdirSync(root, { recursive: true });
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      [
        '-C',
        root,
        '-c',
        'core.hooksPath=/dev/null',
        '-c',
        'user.name=factory',
        '-c',
        'user.email=factory@example.invalid',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      { encoding: 'utf8' },
    ).trim();
  git('init', '-q');
  git('commit', '--allow-empty', '-qm', 'Base');
  const baseSha = git('rev-parse', 'HEAD');
  writeFileSync(join(root, 'capture.mp4'), 'recording');
  git('add', 'capture.mp4');
  git('commit', '-qm', 'Recording');
  const job = { ...pr, baseSha, headSha: git('rev-parse', 'HEAD') };
  git('commit', '-qam', 'Later', '--allow-empty');
  let checkout = '';
  await assert.rejects(
    withCheckout(job, async (dir) => {
      checkout = dir;
      assert.equal(readFileSync(join(dir, 'capture.mp4'), 'utf8'), 'recording');
      throw Error('test cleanup');
    }),
    /test cleanup/,
  );
  assert.equal(existsSync(checkout), false);
  const response = await createRuntime().request('/invocations', {
    method: 'POST',
    body: JSON.stringify(job),
  });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.verdict, 'CHANGES_REQUESTED');
  assert.equal(result.stage1Deterministic.passed, false);

  setEnv(t, 'AGENTCORE_LOCAL_URL', 'http://runtime.test');
  setEnv(t, 'FACTORY_STATE_FILE', join(temp, 'state.json'));
  setEnv(t, 'FACTORY_LEGACY_STATE_FILE', join(temp, 'legacy.json'));
  setEnv(t, 'FACTORY_WRITE_TOKEN', 'dispatch-test-write');
  setEnv(t, 'FACTORY_MCP_TOKEN', 'dispatch-test-readonly');
  const server = createFactoryServer();
  const runtime = createRuntime();
  t.mock.method(globalThis, 'fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    assert.equal(new URL(request.url).hostname, 'runtime.test');
    return runtime.fetch(request);
  });
  const request = (token: string) =>
    server.request('/api/agentcore/dispatch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(job),
    });
  assert.equal((await request('dispatch-test-readonly')).status, 403);
  assert.equal((await request('dispatch-test-write')).status, 202);
  const headers = { Authorization: 'Bearer dispatch-test-write' };
  for (let attempt = 0; attempt < 200; attempt++) {
    const records = await (await server.request('/api/agentcore/reviews', { headers })).json();
    if (records.reviews.length) {
      assert.equal(records.reviews[0].verdict, result.verdict);
      assert.equal(records.reviews[0].headSha, job.headSha);
      return;
    }
    await delay(10);
  }
  assert.fail('Dispatched review was not persisted');
});

test('cloud scans keep repository COPY references inside the checkout', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-scope-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'work');
  mkdirSync(root);
  writeFileSync(join(dir, 'PRIVATE.cpy'), 'CALL "OUTSIDE".');
  writeFileSync(join(root, 'pay.cob'), '@OPTIONS SRF(FREE)\nPROGRAM-ID. PAY.\nCOPY ../PRIVATE.\n');
  const { bundle } = scanRepository({ root, appId: pr.appId, restrictCopyToRoot: true });
  assert(bundle.diagnostics.some((d) => d.code === 'COPY_OUT_OF_SCOPE'));
  assert.deepEqual(Object.keys(bundle.manifest.coverage.sources), ['pay.cob']);
});

test('AWS adapter selects each runtime ARN, passes session/payload, and parses Converse text', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-aws-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  setEnv(t, 'PATH', dir + ':' + process.env.PATH);
  setEnv(t, 'AGENTCORE_PR_RUNTIME_ARN', 'pr-arn');
  setEnv(t, 'AGENTCORE_KB_RUNTIME_ARN', 'kb-arn');
  setEnv(t, 'BEDROCK_MODEL_ID', 'model');
  writeFileSync(
    join(dir, 'aws'),
    `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const value = name => args[args.indexOf(name) + 1];
if (args[1] === 'invoke-agent-runtime') {
  const payload = JSON.parse(fs.readFileSync(value('--payload').slice(8)));
  const arn = value('--agent-runtime-arn');
  fs.writeFileSync(args[args.indexOf('--payload') + 2], JSON.stringify({ arn, session: value('--runtime-session-id'), payload }));
} else if (args[1] === 'converse') {
  const input = JSON.parse(fs.readFileSync(value('--cli-input-json').slice(7)));
  console.log(JSON.stringify({ output: { message: { content: [{ text: input.modelId }, ...input.messages[0].content] } } }));
} else process.exit(1);
`,
    { mode: 0o700 },
  );
  const kb = invocationSchema.parse({
    jobId: pr.jobId,
    appId: pr.appId,
    repo: pr.repo,
    initiatorUser: pr.initiatorUser,
    workerMode: 'kb-builder',
    commitSha: pr.headSha,
    mode: 'full',
  });
  const session = 'review-session-'.padEnd(40, 'a');
  for (const job of [pr, kb])
    assert.deepEqual(await invokeAws(job, session), {
      arn: job === pr ? 'pr-arn' : 'kb-arn',
      session,
      payload: job,
    });
  assert.equal(await converse('prompt'), 'modelprompt');
});

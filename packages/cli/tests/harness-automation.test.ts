import {
  deriveAppConnectors,
  deriveConnectorByType,
  hasPlaintextSecret,
} from '../../shared/harnessConnectors.ts';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { createFactoryServer } from '../../server/src/index.ts';
import {
  MOCK_HARNESS_ACCOUNT_ID,
  MOCK_HARNESS_OPTIONAL_API_TOKEN,
  MOCK_HARNESS_OPTIONAL_API_TOKEN as token,
  MOCK_HARNESS_ORG_ID,
  MOCK_HARNESS_SESSION_COOKIE,
  MOCK_HARNESS_SESSION_VALUE,
} from '../../server/src/mockHarness.ts';
import { buildHarnessWorkflowPlan, runHarnessWorkflow } from '../../shared/harnessWorkflow.ts';
import {
  BrowserSameOriginHarnessAdapter,
  CookieSessionHarnessAdapter,
  RestTokenHarnessAdapter,
  type WritePreview,
} from '../../shared/harnessAdapter.ts';
import { extractHarnessCookieCredential } from '../../shared/harnessCookieAuth.ts';
import {
  DEFAULT_HARNESS_EXTRACTION_CONFIG,
  extractHarnessEvidence,
  verifyPromotionCandidate,
} from '../../shared/harnessEvidence.ts';
import { parseRuntimeInputTemplate, planPipelineRun } from '../../shared/harnessRunPlanner.ts';
import { parseHarnessUrl, projectToAppId } from '../../shared/harnessUrl.ts';

const origin = 'https://harness.test';
const scope = {
  accountId: 'custody_bank_prod',
  orgId: 'custody',
  projectId: 'app_012_nav_valuation',
};
const project = 'app_014_custody_recon';
const pass = 'exec_app012_rel_uat_pass',
  failed = 'exec_app012_dev_failed',
  mismatch = 'exec_app012_prod_mismatch';
const digest = 'sha256:8f4e2a9c1b7d6e5f4a3b2c1d0e9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c3d2e1f';
const path =
  '/ng/account/custody_bank_prod/module/cd/orgs/custody/projects/' +
  scope.projectId +
  '/pipelines/nav_valuation_cicd/executions/' +
  pass;
test('resource context comes from the guarded route, hash or scoped query', () => {
  for (const href of [
    origin + path,
    origin + '/ng/#' + path.slice(3),
    origin +
      '/mock-portals/harness?' +
      new URLSearchParams({ ...scope, pipelineId: 'nav_valuation_cicd', planExecutionId: pass }),
  ]) {
    assert.deepEqual(parseHarnessUrl(href, origin), {
      ...scope,
      origin,
      pipelineId: 'nav_valuation_cicd',
      executionId: pass,
    });
  }
  for (const href of [
    'https://other.test' + path,
    origin + path + '?projectId=wrong',
    origin + '/other#' + path,
    origin + path.replace('nav_valuation_cicd', 'x%2Fy'),
    origin + '/mock-portals/harness-spoof',
  ])
    assert.throws(() => parseHarnessUrl(href, origin));
  assert.equal(projectToAppId(project), 'APP-014');
  assert.equal(projectToAppId('other_app_014'), undefined);
});

test('cookie SSO previews each Day-0 write and provisions inline entities before Git import and run', async () => {
  const app = createFactoryServer();
  const login = await app.request('/gateway/auth/login', { method: 'POST' });
  const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
  let confirmed = false;
  const previews: WritePreview[] = [];
  const writes: string[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, origin);
    assert.equal(init?.credentials, 'include');
    assert.equal(init?.redirect, 'error');
    const headers = new Headers(init?.headers);
    assert.deepEqual([...headers.keys()], init?.method === 'POST' ? ['content-type'] : []);
    if (init?.method === 'POST') writes.push(url.pathname);
    headers.set('Cookie', cookie);
    return app.request(url.href, { ...init, headers });
  };
  const adapter = new BrowserSameOriginHarnessAdapter(
    { ...scope, projectId: project },
    async (preview) => {
      previews.push(preview);
      return confirmed;
    },
    origin,
    fetcher,
  );
  const inputs = { appId: 'APP-014', serviceIdentifier: 'svc_app_014' };
  assert.equal((await adapter.listPipelines()).length, 0);
  await assert.rejects(adapter.triggerSelfServiceOnboarding(inputs), /Cancelled/);
  assert.equal(writes.length, 0);
  confirmed = true;
  await adapter.triggerSelfServiceOnboarding(inputs);
  for (const [name, count] of [
    ['service', 1],
    ['environment', 3],
    ['infrastructure', 3],
  ] as const) {
    const result = await app.request('/gateway/ng/api/' + name + 's?projectIdentifier=' + project, {
      headers: { cookie },
    });
    const rows = (await result.json()).data.content;
    assert.equal(rows.length, count);
    assert.ok(
      rows.every(
        (row: Record<string, { storeType: string; createdBy: string }>) =>
          row[name]?.storeType === 'INLINE' && row[name]?.createdBy === 'self-service-pipeline',
      ),
    );
  }
  const pipeline = {
    name: 'Recon',
    identifier: 'recon',
    gitDetails: {
      connectorRef: 'org.github',
      repoName: 'custody/recon',
      branchName: 'main',
      filePath: '.harness/recon.yaml',
      fileStoreType: 'GIT' as const,
    },
  };
  assert.equal((await adapter.importPipelineFromGit(pipeline)).storeType, 'REMOTE');
  await assert.rejects(adapter.importPipelineFromGit(pipeline), /409/);
  assert.equal((await adapter.listPipelines()).length, 1);
  await adapter.executePipeline('recon', { branch: 'main' });
  assert.equal(previews.length, 5);
  assert.equal(writes.length, 4);
});

test('REST evidence covers structured artifacts, scan policy, bounded redacted logs and pending approval candidates', async () => {
  const app = createFactoryServer();
  const fetcher: typeof fetch = async (input, init) => {
    const res = await app.request(String(input), init);
    if (String(input).includes('/log-service/blob?'))
      return new Response('Authorization: Bearer TOPSECRET\n' + (await res.text()));
    return res;
  };
  const adapter = new RestTokenHarnessAdapter(scope, origin, token, fetcher);
  assert.equal((await adapter.listApprovals()).length, 2);
  const evidence = await extractHarnessEvidence(adapter, pass);
  assert.equal(evidence.artifact.sha256, digest);
  assert.match(evidence.artifact.url!, /artifactory/);
  assert.deepEqual(
    evidence.scans.map((s) => [s.scanner, s.status]),
    [
      ['Veracode', 'PASS'],
      ['BlackDuck', 'PASS'],
    ],
  );
  assert.ok(evidence.logs.some((l) => l.snippet?.includes('Pushed manifest digest')));
  assert.equal(verifyPromotionCandidate(evidence.candidateSha256, digest), 'MATCH');
  const alternate = await extractHarnessEvidence(adapter, pass, {
    ...DEFAULT_HARNESS_EXTRACTION_CONFIG,
    sha256Paths: [],
    snippetLength: 8,
  });
  assert.equal(alternate.artifact.sha256, digest);
  assert.ok(alternate.logs.every((l) => l.snippet!.length <= 8));
  const broken = await extractHarnessEvidence(adapter, failed);
  assert.match(JSON.stringify(broken.failures), /ORA-00923/);
  assert.match(JSON.stringify(broken.issues), /CVE-2022-42003/);
  assert.match(JSON.stringify(broken.logs), /REDACTED/);
  assert.doesNotMatch(JSON.stringify(broken), /TOPSECRET/);
  assert.equal(
    verifyPromotionCandidate(
      (await extractHarnessEvidence(adapter, mismatch)).candidateSha256,
      digest,
    ),
    'MISMATCH',
  );
  assert.equal(verifyPromotionCandidate('bad', 'bad'), 'MISSING');
});

test('lazy stages, log download links and unavailable STO use scoped fallbacks', async () => {
  const app = createFactoryServer();
  let stages = 0,
    download = false,
    hostile = false;
  const adapter = new RestTokenHarnessAdapter(scope, origin, token, async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, origin);
    url.searchParams.delete('renderFullBottomGraph');
    if (url.searchParams.has('stageNodeId')) stages++;
    if (url.pathname.includes('/sto/')) return new Response(null, { status: 403 });
    if (url.pathname.endsWith('/blob') && !download) return new Response(null, { status: 405 });
    if (url.pathname.endsWith('/download')) {
      download = true;
      if (hostile) return Response.json({ link: 'https://elsewhere.test/gateway/leak' });
    }
    return app.request(url.href, init);
  });
  const graph = await adapter.getExecutionGraph(pass);
  assert.ok(stages >= 3);
  const key = graph.executionGraph.nodeMap.step_veracode_1!.logBaseKey!;
  assert.match(await adapter.getStepLog(key), /veracode/);
  assert.deepEqual(await adapter.getStoIssues(pass), []);
  download = false;
  hostile = true;
  await assert.rejects(adapter.getStepLog(key), /unsafe/);
});

function cli(
  args: string[],
  simulateFailure = false,
  env: Record<string, string | undefined> = {},
) {
  const module = pathToFileURL(resolve('packages/server/src/index.ts')).href;
  const setup =
    'import {createFactoryServer} from ' +
    JSON.stringify(module) +
    `; const app=createFactoryServer();
    globalThis.fetch=(input,init)=>{
      if (${simulateFailure} && String(input).includes('/pipeline/execute/'))
        init.body=JSON.stringify({...JSON.parse(init.body),simulateFinalStatus:'Failed',simulatePollsBeforeComplete:2});
      return app.request(String(input),init);
    };`;
  return spawnSync(
    process.execPath,
    [
      '--import',
      'data:text/javascript,' + encodeURIComponent(setup),
      'packages/cli/src/index.ts',
      'harness',
      ...args,
    ],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        HARNESS_API_KEY: token,
        HARNESS_PROJECT_ID: scope.projectId,
        ...env,
      },
    },
  );
}
test('CLI emits a self-contained guarded bookmarklet, offline preview, and evidence JSON', () => {
  const bookmark = cli(['bookmarklet', 'APP-012', '--origin', origin]);
  assert.equal(bookmark.status, 0, bookmark.stderr);
  const js = bookmark.stdout.trim().slice('javascript:'.length);
  const run = new Function('location', 'alert', js);
  let warning = '';
  run({ href: 'https://other.test' + path }, (v: string) => {
    warning = v;
  });
  assert.match(warning, /origin/);
  assert.doesNotMatch(js, /document\.cookie|window\.monaco|approve\.click|x-api-key/);
  assert.match(js, /dialog\.showModal/);
  const infra = cli([
    'run',
    'APP-014',
    '--project',
    project,
    '--pipeline',
    'self-service',
    '--dry-run',
  ]);
  assert.equal(infra.status, 0, infra.stderr);
  assert.equal(JSON.parse(infra.stdout).scope.projectId, project);
  const git = cli(['import-git', 'APP-014', '--project', project, '--dry-run']);
  assert.equal(git.status, 0, git.stderr);
  assert.equal(JSON.parse(git.stdout).scope.projectId, project);
  const report = cli(['execution', 'evidence', failed]);
  assert.equal(report.status, 0, report.stderr);
  assert.equal(JSON.parse(report.stdout).executionId, failed);
});

const pipelineId = 'nav_valuation_cicd';
const plannerInput = {
  appId: 'APP-012',
  projectId: scope.projectId,
  pipelineId,
  templateYaml:
    'variables:\n  - name: mode\n    type: String\n    value: <+input>.default(dev).allowedValues(dev,uat)\nbranch: <+input>\nserviceRef: <+input>',
};
test('planner correlates variables, validates edited values and resolves preset targets', () => {
  const fields = parseRuntimeInputTemplate(plannerInput.templateYaml).fields;
  assert.deepEqual(
    fields.map((f) => f.key),
    ['mode', 'branch', 'serviceRef'],
  );
  assert.equal(fields[0]!.defaultValue, 'dev');
  assert.deepEqual(fields[0]!.allowedValues, ['dev', 'uat']);
  assert.deepEqual(planPipelineRun(plannerInput).unresolvedFields, ['branch']);
  for (const [preset, branch, stages] of [
    ['dev-ci', 'develop', ['build_and_scan']],
    ['uat-deploy', 'release/2.4.1', ['build_and_scan', 'deploy_uat']],
  ] as const) {
    const plan = planPipelineRun({ ...plannerInput, preset });
    assert.equal(plan.branch, branch);
    assert.deepEqual(plan.stageIdentifiers, stages);
    assert.equal(plan.resolvedVars.serviceRef, 'svc_app_012');
    assert.equal(plan.readyToExecute, true);
    const edited = planPipelineRun({
      ...plannerInput,
      runtimeInputYaml: plan.runtimeInputYaml.replace('"dev"', '"prod"'),
    });
    assert.match(edited.validationErrors.join(), /mode.*dev.*uat/);
  }
  const ss = planPipelineRun({
    ...plannerInput,
    preset: 'self-service',
    templateYaml:
      'appId: <+input>\nserviceIdentifier: <+input>\ntargetProjectIdentifier: <+input>\ndeploymentType: <+input>\nenvironments: <+input>',
  });
  assert.equal(ss.projectId, 'platform_self_service');
  assert.equal(ss.pipelineId, 'ss_onboard_app_infra');
  assert.deepEqual(
    { ...ss.resolvedVars },
    {
      appId: 'APP-012',
      serviceIdentifier: 'svc_app_012',
      targetProjectIdentifier: scope.projectId,
      deploymentType: 'ECS',
      environments: 'dev,uat,prod',
    },
  );
});

test('scoped preflight, selective execution routes, bounded polling, interrupt and retry', async () => {
  const app = createFactoryServer();
  const requests: URL[] = [];
  const adapter = new RestTokenHarnessAdapter(scope, origin, token, async (input, init) => {
    requests.push(new URL(String(input)));
    return app.request(String(input), init);
  });
  const refs = ['app012_dev_inputs'];
  const stageIdentifiers = ['build_and_scan', 'deploy_uat'];
  assert.ok((await adapter.listInputSets(pipelineId)).some((r) => r.identifier === refs[0]));
  const schema = await adapter.getInputSetTemplate(pipelineId, stageIdentifiers);
  assert.deepEqual(schema.selectedStages, stageIdentifiers);
  const merged = await adapter.mergeInputSets(pipelineId, refs);
  assert.match(merged.mergedInputSetYaml, /branch: develop/);
  const started = await adapter.executePipeline(pipelineId, {
    branch: 'feature/test',
    inputSetReferences: refs,
    stageIdentifiers,
    simulatePollsBeforeComplete: 2,
  });
  assert.match(requests.at(-1)!.pathname, /inputSetList$/);
  assert.equal(requests.at(-1)!.searchParams.get('branch'), 'feature/test');
  const statuses = [started.planExecution.status];
  const state = await adapter.watchExecution(started.planExecution.uuid, {
    pollIntervalMs: 0,
    onUpdate: (s) => statuses.push(s.status),
  });
  assert.deepEqual(statuses, ['Running', 'Running', 'Success']);
  assert.deepEqual(state.stageStatuses, { build_and_scan: 'Success', deploy_uat: 'Success' });
  for (const override of [
    { runtimeInputYaml: 'branch: test' },
    { runtimeInputs: { branch: 'test' } },
  ]) {
    const run = await adapter.executePipeline(pipelineId, {
      ...override,
      branch: 'test',
      inputSetReferences: refs,
      simulateFinalStatus: 'Failed',
      simulatePollsBeforeComplete: 2,
    });
    assert.ok(requests.at(-1)!.pathname.endsWith('/execute/' + pipelineId));
    assert.equal(requests.at(-1)!.searchParams.get('branch'), 'test');
    const id = run.planExecution.uuid;
    const first = await adapter.watchExecution(id, { maxPolls: 1 });
    assert.equal(first.status, 'Running');
    assert.equal(first.timedOut, true);
    const final = await adapter.watchExecution(id, { maxPolls: 1 });
    assert.deepEqual(final.failedStages, ['build_and_scan']);
    assert.match(
      JSON.stringify((await extractHarnessEvidence(adapter, id)).failures),
      /Simulated CI/,
    );
  }
  const running = await adapter.executePipeline(pipelineId, { simulatePollsBeforeComplete: 5 });
  await adapter.interruptExecution(running.planExecution.uuid);
  assert.equal((await adapter.watchExecution(running.planExecution.uuid)).status, 'Aborted');
  const old = await adapter.watchExecution(failed);
  const retried = await adapter.retryExecution(pipelineId, failed, {
    retryStages: old.failedStages,
  });
  assert.notEqual(retried.planExecution.uuid, failed);
  assert.deepEqual((await adapter.watchExecution(retried.planExecution.uuid)).stageStatuses, {
    build_and_scan: 'Success',
  });
});

test('CLI discovers inputs, validates before execution, monitors and manages executions', () => {
  for (const args of [
    ['run', 'APP-012', '--pipeline', pipelineId, '--input-sets', 'app012_dev_inputs', '--dry-run'],
    [
      'run',
      'APP-012',
      '--pipeline',
      'uat-deploy',
      '--var',
      'RELEASE_TAG=v1',
      'environmentRef=dev',
      '--dry-run',
    ],
    ['run', 'APP-012', '--pipeline', pipelineId, '--input-sets', 'app012_dev_inputs', '--watch'],
    ['execution', 'retry', failed, '--watch'],
    ['execution', 'abort', pass, '--type', 'Abort'],
    ['execution', 'watch', pass],
  ]) {
    const res = cli(args);
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /runtimeInputYaml|Success|Aborted|Paused/);
  }
  const invalid = cli([
    'run',
    'APP-012',
    '--pipeline',
    'uat-deploy',
    '--var',
    'environmentRef=prod',
  ]);
  assert.equal(invalid.status, 1);
  assert.match(invalid.stdout, /environmentRef must be/);
  assert.doesNotMatch(invalid.stdout, /planExecution"/);
  const forensic = cli(['execution', 'watch', failed]);
  assert.equal(forensic.status, 1);
  assert.match(forensic.stdout, /ORA-00923/);
});

test('CLI applies file overrides to submitted YAML and reports forensics on a live failure', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-run-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'runtime.yaml');
  const args = ['run', 'APP-012', '--pipeline', 'dev-ci', '--runtime-yaml-file', file];
  writeFileSync(file, 'branch: feature/ci\nRELEASE_TAG: <+input>');
  const blocked = cli(args);
  assert.equal(blocked.status, 1);
  assert.match(blocked.stdout, /unresolvedFields/);
  const preview = cli([...args, '--var', 'RELEASE_TAG=rc1', '--dry-run']);
  assert.equal(preview.status, 0, preview.stderr);
  assert.match(JSON.parse(preview.stdout).inputs.runtimeInputYaml, /RELEASE_TAG: "rc1"/);
  const live = cli(
    [...args, '--var', 'RELEASE_TAG=rc1', '--watch', '--poll-interval-ms', '0'],
    true,
  );
  assert.equal(live.status, 1, live.stderr);
  assert.match(live.stdout, /"status":"Running"/);
  assert.match(live.stdout, /Simulated CI build failure/);
  const infra = cli(['run', 'APP-012', '--pipeline', 'self-service', '--watch']);
  assert.equal(infra.status, 0, infra.stderr);
  assert.match(infra.stdout, /"serviceIdentifier":"svc_app_012"/);
});

async function exerciseOverlay(onboarding: boolean) {
  const bookmark = onboarding
    ? cli(['bookmarklet', 'APP-014', '--project', project, '--origin', origin])
    : cli([
        'bookmarklet',
        'APP-012',
        '--origin',
        origin,
        '--preset',
        'uat-deploy',
        '--input-sets',
        'app012_release_inputs',
      ]);
  assert.equal(bookmark.status, 0, bookmark.stderr);
  assert.doesNotMatch(
    bookmark.stdout,
    /Verify PROD approval|document\.cookie|window\.monaco|approvalComments/,
  );
  const app = createFactoryServer();
  const login = await app.request('/gateway/auth/login', { method: 'POST' });
  const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
  const writes: string[] = [];
  let simulateFailure = true;
  const request: typeof fetch = async (url, init) => {
    assert.equal(init?.credentials, 'include');
    assert.equal(init.mode, 'same-origin');
    assert.equal(init.redirect, 'error');
    const headers = new Headers(init.headers);
    headers.set('Cookie', cookie);
    let body = init.body;
    if (init.method) {
      const path = new URL(String(url)).pathname;
      writes.push(path);
      if (path.endsWith('/execute/' + pipelineId))
        body = JSON.stringify({
          ...JSON.parse(String(body)),
          simulateFinalStatus: simulateFailure ? 'Failed' : 'Success',
          simulatePollsBeforeComplete: simulateFailure ? 2 : 10,
        });
    }
    return app.request(String(url), { ...init, headers, body });
  };
  class FakeDomEl {
    tag: string;
    id = '';
    type = '';
    value = '';
    textContent = '';
    checked = false;
    disabled = false;
    open = false;
    isConnected = true;
    returnValue = '';
    style: Record<string, string> = {};
    children: FakeDomEl[] = [];
    onclick?: () => Promise<void>;
    onclose?: () => void;
    onchange?: () => void;
    constructor(tag: string) {
      this.tag = tag;
    }
    append(...items: (string | FakeDomEl)[]) {
      this.children.push(...items.filter((item): item is FakeDomEl => typeof item !== 'string'));
    }
    replaceChildren() {
      this.children = [];
    }
    querySelectorAll() {
      return this.children.flatMap((el) => el.children).filter((el) => el.checked);
    }
    remove() {
      this.isConnected = false;
    }
    showModal() {
      this.open = true;
    }
    close(value = '') {
      this.open = false;
      this.returnValue = value;
      this.onclose?.();
    }
  }
  const elements: FakeDomEl[] = [];
  const doc = {
    body: new FakeDomEl('body'),
    getElementById: () => null,
    createElement: (tag: string) => {
      const el = new FakeDomEl(tag);
      elements.push(el);
      return el;
    },
    get cookie(): never {
      throw new Error('Credential access');
    },
  };
  const saved = new Map<string, string>();
  const storage = {
    getItem: (k: string) => saved.get(k),
    setItem: (k: string, v: string) => saved.set(k, v),
  };
  const location = { href: origin + path.split('/pipelines/')[0] + '/pipelines', origin };
  if (onboarding) location.href = location.href.replace(scope.projectId, project);
  const script = new Function(
    'location',
    'document',
    'fetch',
    'alert',
    'setInterval',
    'setTimeout',
    'sessionStorage',
    bookmark.stdout.trim().slice(11),
  );
  const tick = () => new Promise((resolve) => setTimeout(resolve, 1));
  async function until(check: () => boolean) {
    for (let i = 0; i < 500; i++) {
      if (check()) return;
      await tick();
    }
    assert.fail(
      'Overlay did not reach expected state: ' +
        elements.filter((el) => el.tag === 'pre').at(-1)?.textContent,
    );
  }
  const press = (label: string) => {
    const el = elements.findLast((el) => el.textContent === label && el.tag === 'button');
    assert.ok(el?.onclick, label);
    assert.ok(!el.disabled, label);
    return el.onclick();
  };
  async function dialog(expected: string, confirm = true) {
    await until(() => elements.some((el) => el.open));
    const el = elements.findLast((el) => el.open)!;
    assert.ok(
      el.children.some((child) => child.textContent.includes(expected)),
      expected,
    );
    await press(confirm ? 'Confirm' : 'Cancel');
  }
  script(
    location,
    doc,
    request,
    assert.fail,
    () => 0,
    (fn: () => void) => setTimeout(fn, 15),
    storage,
  );
  if (onboarding) {
    await until(() => elements.some((el) => el.textContent === 'No project connectors'));
    const create = press('Create Connector');
    await dialog('org.ghe_app_token');
    await create;
    assert.ok(
      elements.some((el) => el.textContent === 'conn_github_app_014 · Github · UNVERIFIED'),
    );
    const probe = press('Test Connection');
    await dialog('/connectors/testConnection/conn_github_app_014');
    await probe;
    assert.ok(elements.some((el) => el.textContent === 'conn_github_app_014 · Github · SUCCESS'));
    const preset = press('Self-Service Infra');
    await dialog('ss_onboard_app_infra');
    await dialog('inputSets/merge');
    await preset;
    const yaml = elements.find((el) => el.tag === 'textarea')!;
    for (const value of [project, 'APP-014', 'svc_app_014', 'ECS', 'dev,uat,prod'])
      assert.ok(yaml.value.includes(value), value);
    assert.doesNotMatch(yaml.value, /<\+input>/);
    yaml.value = yaml.value.replace('svc_app_014', 'svc_edited').replace('dev,uat,prod', 'uat');
    const run = press('Run Pipeline');
    await dialog('svc_edited');
    await run;
    await until(() => elements.some((el) => el.textContent === 'provision_entities · Success'));
    for (const [kind, id] of [
      ['service', 'svc_edited'],
      ['environment', 'uat'],
      ['infrastructure', 'ecs_uat_use1'],
    ] as const) {
      const res = await app.request('/gateway/ng/api/' + kind + 's?projectIdentifier=' + project, {
        headers: { cookie },
      });
      assert.deepEqual(
        (await res.json()).data.content.map(
          (row: Record<string, { identifier: string }>) => row[kind]?.identifier,
        ),
        [id],
      );
    }
    return;
  }
  await dialog('inputSets/template');
  await until(() => elements.some((el) => el.value === 'deploy_uat'));
  assert.ok(elements.some((el) => el.value === 'app012_release_inputs' && el.checked));
  const discover = press('Discover <+input> & Auto-Fill');
  await dialog('inputSets/template');
  await dialog('inputSets/merge');
  await discover;
  const yaml = elements.find((el) => el.tag === 'textarea')!;
  const valid = yaml.value;
  assert.match(valid, /release\/2.4.1/);
  yaml.value = valid.replace('environmentRef: "uat"', 'environmentRef: "prod"');
  await press('Run Pipeline');
  assert.ok(elements.some((el) => el.textContent.includes('environmentRef must be')));
  yaml.value = valid;
  await press('Save Last Run');
  assert.deepEqual(Object.keys(JSON.parse([...saved.values()][0]!)).sort(), [
    'branch',
    'inputSetReferences',
    'pipelineId',
    'stageIdentifiers',
  ]);
  const cancelled = press('Run Pipeline');
  await dialog('POST /gateway/pipeline/api/pipeline/execute/', false);
  await cancelled;
  assert.equal(writes.filter((p) => !p.endsWith('/listV2')).length, 3);
  const start = press('Run Pipeline');
  await dialog('branch=release%2F2.4.1');
  await start;
  await until(() => elements.some((el) => el.textContent.includes('Simulated CI build failure')));
  assert.ok(elements.some((el) => el.textContent === 'build_and_scan · Failed'));
  const retry = press('Retry Failed Stage');
  await dialog('retryStages=build_and_scan');
  await retry;
  assert.ok(
    elements.some((el) => el.textContent.includes('_retry_') && el.textContent.endsWith('Success')),
  );
  simulateFailure = false;
  const another = press('Run Pipeline');
  await dialog('/execute/' + pipelineId);
  await another;
  await until(() =>
    elements.some((el) => el.tag === 'strong' && el.textContent.endsWith(' · Running')),
  );
  const abort = press('Abort');
  await dialog('PUT /gateway/pipeline/api/pipeline/execute/interrupt/');
  await abort;
  assert.ok(elements.some((el) => el.textContent.endsWith(' · Aborted')));
  const restore = press('Restore Last Run');
  await dialog('inputSets/template');
  await restore;
  const stale = press('Import From Git');
  await until(() => elements.some((el) => el.open));
  location.href = origin + '/other';
  elements.findLast((el) => el.open)!.close('confirm');
  await stale;
  assert.ok(!writes.some((p) => p.endsWith('/import')));
  location.href = origin + path.replace(pass, failed);
  script(location, doc, request, assert.fail, () => 0, setTimeout, storage);
  await dialog('inputSets/template');
  await until(() => elements.some((el) => el.textContent.includes('ORA-00923')));
}

test('standalone composer previews every write, edits YAML, watches, retries, aborts and retires stale dialogs', () =>
  exerciseOverlay(false));
test('blank project composer creates and tests a connector and provisions edited self-service inputs', () =>
  exerciseOverlay(true));

test('connector templates and recursive secret guard', () => {
  const batch = deriveAppConnectors('APP-014');
  assert.deepEqual(batch, deriveAppConnectors('app-014'));
  assert.deepEqual(
    batch.map((c) => c.type),
    ['Github', 'Aws', 'Artifactory', 'HashiCorpVault'],
  );
  assert.equal(new Set(batch.map((c) => c.identifier)).size, 4);
  for (const c of [...batch, deriveConnectorByType('APP-014', 'DockerRegistry')])
    assert.equal(hasPlaintextSecret(c.spec), false);
  for (const value of [
    'ghp_fake',
    'github_pat_fake',
    'AKIA0123456789ABCDEF',
    'ASIA0123456789ABCDEF',
    'eyJhbGci.payload.signature',
    '-----BEGIN RSA PRIVATE KEY-----',
    'https://user:pass@ghe.test',
    'http://user:pass@ghe.test',
  ]) {
    assert.equal(hasPlaintextSecret({ nested: [value] }), true);
  }
  assert.equal(hasPlaintextSecret({ tokenRef: 'org.ghe_app_token' }), false);
  assert.equal(hasPlaintextSecret({ password: 'unencrypted' }), true);
});

test('connector CLI lists, creates and tests a batch, and upserts an existing connector', () => {
  const list = cli(['connector', 'list', 'APP-012', '--type', 'Aws']);
  assert.equal(list.status, 0, list.stderr);
  assert.deepEqual(
    JSON.parse(list.stdout).map((c: { type: string }) => c.type),
    ['Aws'],
  );
  const result = cli([
    'connector',
    'create',
    'APP-014',
    '--project',
    project,
    '--type',
    'all',
    '--test',
  ]);
  assert.equal(result.status, 0, result.stderr);
  const rows = result.stdout
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s));
  assert.deepEqual(
    rows.filter((r) => r.connector).map((r) => r.connector.type),
    deriveAppConnectors('APP-014').map((c) => c.type),
  );
  assert.equal(rows.filter((r) => r.status === 'SUCCESS').length, 4);
  const update = cli(['connector', 'create', 'APP-012', '--type', 'Aws', '--upsert']);
  assert.equal(update.status, 0, update.stderr);
  const probe = cli(['connector', 'test', 'APP-012', 'conn_aws_app_012']);
  assert.equal(probe.status, 0, probe.stderr);
  assert.equal(JSON.parse(probe.stdout).status, 'SUCCESS');
  assert.notEqual(cli(['connector', 'test', 'APP-012', 'unknown']).status, 0);
});

test('composable multi-app batch workflow chains connectors, self-service infra, git import, run, evidence, and is idempotent on rerun', async () => {
  const app = createFactoryServer();
  const plan = buildHarnessWorkflowPlan({
    accountId: MOCK_HARNESS_ACCOUNT_ID,
    orgId: MOCK_HARNESS_ORG_ID,
    template: 'full-onboard',
    apps: [
      {
        appId: 'APP-014',
        projectId: 'app_014_custody_recon',
        pipeline: {
          identifier: 'custody_recon_cicd',
          name: 'APP-014 Build & Release',
          gitDetails: {
            connectorRef: 'org.github_enterprise_custody',
            repoName: 'custody-org/app-014-custody-recon',
            branchName: 'develop',
            filePath: '.harness/custody_recon_cicd.yaml',
            fileStoreType: 'GIT',
          },
        },
      },
      {
        appId: 'APP-019',
        projectId: 'app_019_fx_settlement',
        pipeline: {
          identifier: 'fx_settlement_cicd',
          name: 'APP-019 Build & Release',
          gitDetails: {
            connectorRef: 'org.github_enterprise_custody',
            repoName: 'custody-org/app-019-fx-settlement',
            branchName: 'develop',
            filePath: '.harness/fx_settlement_cicd.yaml',
            fileStoreType: 'GIT',
          },
        },
      },
    ],
    pollIntervalMs: 0,
  });

  const adapterFor = (projectId: string) =>
    new RestTokenHarnessAdapter(
      { accountId: MOCK_HARNESS_ACCOUNT_ID, orgId: MOCK_HARNESS_ORG_ID, projectId },
      origin,
      MOCK_HARNESS_OPTIONAL_API_TOKEN,
      async (url, init) => app.request(String(url), init),
    );

  const first = await runHarnessWorkflow(plan, adapterFor);
  assert.equal(first.ok, true);
  assert.equal(first.completed, 10);
  assert.equal(first.failed, 0);

  // Verify evidence step chained $lastExecutionId and extracted SHA256
  const app14Evidence = first.results.find((r) => r.stepId === 'app-014-inspect-evidence');
  assert.equal(app14Evidence?.status, 'success');
  assert.match(JSON.stringify(app14Evidence?.detail), /sha256:[a-f0-9]{64}/);

  // Second run must be idempotent: create-connectors & import-git cleanly skipped on 409
  const second = await runHarnessWorkflow(plan, adapterFor);
  assert.equal(second.ok, true);
  assert.equal(second.skipped, 4);
  assert.equal(second.failed, 0);
});

test('CLI workflow plan, workflow run, auth-check, and official SAT token-mint work end-to-end', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-wf-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const planFile = join(dir, 'onboard-plan.json');

  const planned = cli([
    'run',
    'APP-014',
    '--project',
    project,
    '--flow',
    'full-onboard',
    '--dry-run',
    '--plan-out',
    planFile,
  ]);
  assert.equal(planned.status, 0, planned.stderr);
  assert.equal(JSON.parse(planned.stdout).stepCount, 5);
  assert.equal(JSON.parse(planned.stdout).written, planFile);

  const dry = cli(['run', '--from-plan', planFile, '--dry-run']);
  assert.equal(dry.status, 0, dry.stderr);
  assert.equal(JSON.parse(dry.stdout).stepCount, 5);

  const ran = cli(['run', '--from-plan', planFile, '--poll-interval-ms', '0']);
  assert.equal(ran.status, 0, ran.stderr);
  const report = JSON.parse(ran.stdout);
  assert.equal(report.ok, true);
  assert.equal(report.completed, 5);

  const authCheck = cli(['auth']);
  assert.equal(authCheck.status, 0, authCheck.stderr);
  const authJson = JSON.parse(authCheck.stdout);
  assert.equal(authJson.authenticated, true);
  assert.ok(authJson.accessibleProjects >= 4);

  const mintedMasked = cli([
    'auth',
    'mint',
    '--service-account',
    'sa_migration_factory',
    '--api-key-id',
    'key_factory_ci',
    '--token-id',
    'tok_2026_12',
    '--ttl-days',
    '30',
  ]);
  assert.equal(mintedMasked.status, 0, mintedMasked.stderr);
  assert.match(JSON.parse(mintedMasked.stdout).token, /MASKED/);

  const mintedOnce = cli([
    'auth',
    'mint',
    '--service-account',
    'sa_migration_factory',
    '--api-key-id',
    'key_factory_ci',
    '--token-id',
    'tok_2026_12',
    '--print-once',
  ]);
  assert.equal(mintedOnce.status, 0, mintedOnce.stderr);
  assert.match(JSON.parse(mintedOnce.stdout).token, /^sat\./);
});

test('browser overlay executes full composable batch workflow with a single confirmation dialog', async () => {
  const app = createFactoryServer();
  const login = await app.request('/gateway/auth/login', { method: 'POST' });
  const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0]!;
  const bookmark = cli(['bookmarklet', 'APP-014', '--project', project, '--origin', origin]);
  assert.equal(bookmark.status, 0, bookmark.stderr);

  class FakeDomEl {
    tag: string;
    id = '';
    type = '';
    value = '';
    textContent = '';
    checked = false;
    disabled = false;
    open = false;
    isConnected = true;
    returnValue = '';
    style: Record<string, string> = {};
    children: FakeDomEl[] = [];
    onclick?: () => Promise<void>;
    onclose?: () => void;
    onchange?: () => void;
    constructor(tag: string) {
      this.tag = tag;
    }
    append(...items: (string | FakeDomEl)[]) {
      this.children.push(...items.filter((item): item is FakeDomEl => typeof item !== 'string'));
    }
    replaceChildren() {
      this.children = [];
    }
    querySelectorAll() {
      return this.children.flatMap((el) => el.children).filter((el) => el.checked);
    }
    remove() {
      this.isConnected = false;
    }
    showModal() {
      this.open = true;
    }
    close(value = '') {
      this.open = false;
      this.returnValue = value;
      this.onclose?.();
    }
  }
  const elements: FakeDomEl[] = [];
  const doc = {
    body: new FakeDomEl('body'),
    getElementById: () => null,
    createElement: (tag: string) => {
      const el = new FakeDomEl(tag);
      elements.push(el);
      return el;
    },
    get cookie(): never {
      throw new Error('Credential access');
    },
  };
  const storage = { getItem: () => null, setItem: () => {} };
  const loc = {
    href: `${origin}/ng/account/${MOCK_HARNESS_ACCOUNT_ID}/module/cd/orgs/${MOCK_HARNESS_ORG_ID}/projects/${project}/pipelines`,
    origin,
  };
  const script = new Function(
    'location',
    'document',
    'fetch',
    'alert',
    'setInterval',
    'setTimeout',
    'sessionStorage',
    bookmark.stdout.trim().slice(11),
  );
  script(
    loc,
    doc,
    (url: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      headers.set('cookie', cookie);
      return app.request(String(url), { ...init, headers });
    },
    assert.fail,
    () => 0,
    (fn: () => void) => setTimeout(fn, 1),
    storage,
  );
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 400; i++) {
      if (check()) return;
      await new Promise((r) => setTimeout(r, 2));
    }
    assert.fail('Batch overlay timed out');
  };
  await until(() =>
    elements.some((el) => el.textContent === 'Run Batch Workflow' && el.tag === 'button'),
  );
  const runBatchBtn = elements.findLast(
    (el) => el.textContent === 'Run Batch Workflow' && el.tag === 'button',
  )!;
  const runPromise = runBatchBtn.onclick!();

  // Single Preview + Confirm dialog for the entire 5-step batch
  await until(() => elements.some((el) => el.open));
  const openDialog = elements.findLast((el) => el.open)!;
  assert.ok(openDialog.children.some((c) => c.textContent.includes('app-014-connectors')));
  assert.ok(openDialog.children.some((c) => c.textContent.includes('app-014-provision-infra')));
  assert.ok(openDialog.children.some((c) => c.textContent.includes('app-014-import-git')));
  const confirmBtn = elements.findLast(
    (el) => el.textContent === 'Confirm' && el.tag === 'button',
  )!;
  await confirmBtn.onclick!();
  await runPromise;

  assert.ok(elements.some((el) => el.textContent.includes('Done · ok=true completed=5')));
  const stateRes = await app.request('/gateway/mock-admin/state');
  const st = (await stateRes.json()) as {
    connectors: Array<{ projectIdentifier: string }>;
    services: Array<{ projectIdentifier: string }>;
  };
  assert.equal(st.connectors.filter((c) => c.projectIdentifier === project).length, 4);
  assert.equal(st.services.filter((s) => s.projectIdentifier === project).length, 1);
});

test('extractHarnessCookieCredential isolates the session token and hides it from errors', () => {
  const secret = MOCK_HARNESS_SESSION_VALUE;
  const cred = extractHarnessCookieCredential(
    `Cookie: ignored=nope; ${MOCK_HARNESS_SESSION_COOKIE}=${secret}`,
  );
  assert.equal(cred.tokenCookieName, MOCK_HARNESS_SESSION_COOKIE);
  assert.equal(cred.tokenKind, 'session');
  assert.equal(cred.cookieHeader.includes(`${MOCK_HARNESS_SESSION_COOKIE}=${secret}`), true);
  assert.equal(
    extractHarnessCookieCredential(secret).cookieHeader,
    `${MOCK_HARNESS_SESSION_COOKIE}=${secret}`,
  );
  const api = extractHarnessCookieCredential('sat.factory-token-value');
  assert.equal(api.tokenKind, 'api-token');
  assert.equal(api.apiToken, 'sat.factory-token-value');
  assert.equal(api.cookieHeader, '');
  assert.equal(
    extractHarnessCookieCredential('alpha=one; beta=two', 'beta').tokenCookieName,
    'beta',
  );
  try {
    extractHarnessCookieCredential(`alpha=${secret}; beta=other-secret`);
    assert.fail('expected an ambiguous cookie header to fail');
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    assert.match(message, /alpha/);
    assert.match(message, /beta/);
    assert.doesNotMatch(message, new RegExp(secret));
  }
  assert.throws(
    () => extractHarnessCookieCredential('harness_session=bad\r\nX-Injected: 1'),
    /Invalid cookie header/,
  );
});

test('cookie session token runs the full-onboard playbook without an API key', async () => {
  const app = createFactoryServer();
  const secret = `${MOCK_HARNESS_SESSION_COOKIE}=${MOCK_HARNESS_SESSION_VALUE}`;
  const cred = extractHarnessCookieCredential(`theme=dark; ${secret}`);
  const seen: string[] = [];
  const plan = buildHarnessWorkflowPlan({
    accountId: MOCK_HARNESS_ACCOUNT_ID,
    orgId: MOCK_HARNESS_ORG_ID,
    template: 'full-onboard',
    apps: [
      {
        appId: 'APP-014',
        projectId: project,
        pipeline: {
          identifier: 'custody_recon_cicd',
          name: 'APP-014 Build & Release',
          gitDetails: {
            connectorRef: 'org.github_enterprise_custody',
            repoName: 'custody-org/app-014-custody-recon',
            branchName: 'develop',
            filePath: '.harness/custody_recon_cicd.yaml',
            fileStoreType: 'GIT',
          },
        },
      },
    ],
    pollIntervalMs: 0,
  });
  const report = await runHarnessWorkflow(plan, (projectId) => {
    return new CookieSessionHarnessAdapter(
      { accountId: MOCK_HARNESS_ACCOUNT_ID, orgId: MOCK_HARNESS_ORG_ID, projectId },
      origin,
      cred.cookieHeader,
      (url, init) => {
        const headers = new Headers(init?.headers);
        seen.push(headers.get('cookie') ?? '');
        assert.equal(headers.get('x-api-key'), null);
        return Promise.resolve(app.request(String(url), init));
      },
    );
  });
  assert.equal(report.ok, true);
  assert.equal(report.completed, 5);
  assert.equal(report.failed, 0);
  assert.ok(seen.length > 0);
  assert.ok(seen.every((cookie) => cookie.includes(secret)));
});

test('CLI playbook takes the cookie token once and runs full-onboard', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-cookie-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cookieFile = join(dir, 'harness.cookie');
  const secret = `${MOCK_HARNESS_SESSION_COOKIE}=${MOCK_HARNESS_SESSION_VALUE}`;
  writeFileSync(cookieFile, `Cookie: theme=dark; ${secret}\n`);
  const cookieEnv = { HARNESS_API_KEY: '', HARNESS_COOKIE: '' };

  const missing = cli(['run', 'APP-014', '--flow', 'full-onboard'], false, cookieEnv);
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /HARNESS_COOKIE/);
  assert.doesNotMatch(missing.stderr, new RegExp(MOCK_HARNESS_SESSION_VALUE));

  const dry = cli(
    [
      'run',
      'APP-014',
      '--flow',
      'full-onboard',
      '--project',
      project,
      '--cookie-file',
      cookieFile,
      '--dry-run',
    ],
    false,
    cookieEnv,
  );
  assert.equal(dry.status, 0, dry.stderr);
  const preview = JSON.parse(dry.stdout);
  assert.equal(preview.dryRun, true);
  assert.equal(preview.appId, 'APP-014');
  assert.equal(preview.flow, 'full-onboard');
  assert.equal(preview.auth, undefined);
  assert.equal(preview.steps[0].projectId, project);
  assert.equal(preview.stepCount, 5);
  assert.doesNotMatch(dry.stdout + dry.stderr, new RegExp(MOCK_HARNESS_SESSION_VALUE));

  const ran = cli(
    ['run', 'APP-014', '--flow', 'full-onboard', '--project', project, '--poll-interval-ms', '0'],
    false,
    { HARNESS_API_KEY: '', HARNESS_COOKIE: secret },
  );
  assert.equal(ran.status, 0, ran.stderr);
  const body = JSON.parse(ran.stdout);
  assert.equal(body.appId, 'APP-014');
  assert.equal(body.flow, 'full-onboard');
  assert.equal(body.auth.authenticated, true);
  assert.equal(body.report.ok, true);
  assert.equal(body.report.completed, 5);
  assert.equal(body.report.failed, 0);
  assert.doesNotMatch(ran.stdout + ran.stderr, new RegExp(MOCK_HARNESS_SESSION_VALUE));

  const rejected = cli(['run', 'APP-012', '--flow', 'full-onboard'], false, {
    HARNESS_API_KEY: '',
    HARNESS_COOKIE: `${MOCK_HARNESS_SESSION_COOKIE}=not-a-session`,
  });
  assert.notEqual(rejected.status, 0);
  assert.match(rejected.stderr, /401/);
  assert.doesNotMatch(rejected.stderr, /not-a-session/);
});

test('run requires a mode, derives each app project, and previews a flow without credentials', () => {
  const bare = cli(['run', 'APP-014']);
  assert.notEqual(bare.status, 0);
  assert.match(bare.stderr, /--flow/);
  assert.match(bare.stderr, /--pipeline/);
  assert.match(bare.stderr, /--from-plan/);

  const dry = cli(['run', 'APP-014', '--flow', 'full-onboard', '--dry-run'], false, {
    HARNESS_API_KEY: '',
    HARNESS_COOKIE: '',
    HARNESS_PROJECT_ID: scope.projectId,
  });
  assert.equal(dry.status, 0, dry.stderr);
  const preview = JSON.parse(dry.stdout);
  assert.equal(preview.stepCount, 5);
  assert.equal(preview.steps[0].projectId, project);
  assert.equal(preview.auth, undefined);

  const mixed = cli([
    'run',
    'APP-014',
    'APP-019',
    '--flow',
    'connectors-and-infra',
    '--project',
    project,
    '--dry-run',
  ]);
  assert.notEqual(mixed.status, 0);
  assert.match(mixed.stderr, /--project/);

  const evidence = cli(['execution', 'evidence', failed], false, {
    HARNESS_PROJECT_ID: '',
    HARNESS_API_KEY: '',
  });
  assert.notEqual(evidence.status, 0);
  assert.match(evidence.stderr, /--project/);
  assert.doesNotMatch(evidence.stdout + evidence.stderr, /app_012_nav_valuation/);
});

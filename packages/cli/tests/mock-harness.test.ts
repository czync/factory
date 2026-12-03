import { HarnessGateway } from '../../shared/harnessAdapter.ts';
import { deriveAppConnectors } from '../../shared/harnessConnectors.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFactoryServer } from '../../server/src/index.ts';
import {
  MOCK_HARNESS_ACCOUNT_ID,
  MOCK_HARNESS_OPTIONAL_API_TOKEN,
  MOCK_HARNESS_ORG_ID,
} from '../../server/src/mockHarness.ts';

test('Mock Harness Gateway enforces SSO Cookie (or optional x-api-key) and supports full CI/CD lifecycle', async () => {
  const app = createFactoryServer();
  const baseQuery = `accountIdentifier=${MOCK_HARNESS_ACCOUNT_ID}&orgIdentifier=${MOCK_HARNESS_ORG_ID}&projectIdentifier=app_012_nav_valuation`;

  // 1. Unauthenticated request must fail with 401
  const unauthRes = await app.request(`/gateway/pipeline/api/pipelines/list?${baseQuery}`);
  assert.equal(unauthRes.status, 401);

  // 2. SSO login sets HttpOnly cookie; same-origin cookie works with zero extra headers
  const loginRes = await app.request('/gateway/auth/login', { method: 'POST' });
  assert.equal(loginRes.status, 200);
  const setCookie = loginRes.headers.get('set-cookie') ?? '';
  assert.match(setCookie, /harness_session=/);
  const cookiePair = setCookie.split(';')[0] ?? '';

  const listRes = await app.request(`/gateway/pipeline/api/pipelines/list?${baseQuery}`, {
    headers: { Cookie: cookiePair },
  });
  assert.equal(listRes.status, 200);
  const listJson = (await listRes.json()) as { data: { content: Array<{ identifier: string }> } };
  assert.equal(listJson.data.content[0]?.identifier, 'nav_valuation_cicd');

  // 3. Optional x-api-key header also works for short-term REST adapter
  const tokenRes = await app.request(
    `/gateway/ng/api/projects?accountIdentifier=${MOCK_HARNESS_ACCOUNT_ID}`,
    {
      headers: { 'x-api-key': MOCK_HARNESS_OPTIONAL_API_TOKEN },
    },
  );
  assert.equal(tokenRes.status, 200);

  // 4. L1 Summary intentionally omits Artifactory SHA256, logBaseKey, and security scan details
  const summaryRes = await app.request(
    `/gateway/pipeline/api/pipelines/execution/summary?${baseQuery}`,
    {
      method: 'POST',
      headers: { Cookie: cookiePair },
    },
  );
  assert.equal(summaryRes.status, 200);
  const summaryText = await summaryRes.text();
  assert.equal(summaryText.includes('logBaseKey'), false);
  assert.equal(summaryText.includes('ARTIFACT_SHA256'), false);

  // 5. L2 Execution Graph (renderFullBottomGraph=true) exposes SHA256, logBaseKey, Veracode/BlackDuck, and Approval
  const graphRes = await app.request(
    `/gateway/pipeline/api/pipelines/execution/v2/exec_app012_rel_uat_pass?${baseQuery}&renderFullBottomGraph=true`,
    { headers: { Cookie: cookiePair } },
  );
  assert.equal(graphRes.status, 200);
  const graphJson = (await graphRes.json()) as {
    data: {
      executionGraph: {
        nodeMap: Record<
          string,
          {
            identifier: string;
            logBaseKey?: string;
            outcomes?: { output?: { outputVariables?: Record<string, string> } };
          }
        >;
      };
    };
  };
  const buildNode = Object.values(graphJson.data.executionGraph.nodeMap).find(
    (n) => n.identifier === 'artifactory_publish',
  );
  assert.ok(buildNode?.logBaseKey);
  assert.match(
    buildNode.outcomes?.output?.outputVariables?.ARTIFACT_SHA256 ?? '',
    /^sha256:[a-f0-9]{64}$/,
  );

  // 6. L3 Log Service (GET blob + POST download) and STO issues
  const logRes = await app.request(
    `/gateway/log-service/blob?accountID=${MOCK_HARNESS_ACCOUNT_ID}&key=${encodeURIComponent(buildNode.logBaseKey)}`,
    { headers: { Cookie: cookiePair } },
  );
  assert.equal(logRes.status, 200);
  const logText = await logRes.text();
  assert.match(logText, /\[artifactory\] Pushed manifest digest sha256:/);

  const dlRes = await app.request(
    `/gateway/log-service/blob/download?accountID=${MOCK_HARNESS_ACCOUNT_ID}&prefix=${encodeURIComponent(buildNode.logBaseKey)}`,
    { method: 'POST', headers: { Cookie: cookiePair } },
  );
  assert.equal(dlRes.status, 200);
  const dlJson = (await dlRes.json()) as { status: string; link: string };
  assert.equal(dlJson.status, 'success');
  assert.match(dlJson.link, /^\/gateway\/log-service\/blob\?/);

  const stoRes = await app.request(
    `/gateway/sto/api/v2/issues?accountId=${MOCK_HARNESS_ACCOUNT_ID}&orgId=${MOCK_HARNESS_ORG_ID}&projectId=app_012_nav_valuation&pipelineExecutionId=exec_app012_dev_failed`,
    { headers: { Cookie: cookiePair } },
  );
  assert.equal(stoRes.status, 200);
  const stoJson = (await stoRes.json()) as { data: { content: Array<{ cve?: string }> } };
  assert.equal(stoJson.data.content[0]?.cve, 'CVE-2022-42003');

  // 7. Self-Service Pipeline provisions Service + Envs + Infras in app_014_custody_recon
  const ssQuery = `accountIdentifier=${MOCK_HARNESS_ACCOUNT_ID}&orgIdentifier=${MOCK_HARNESS_ORG_ID}&projectIdentifier=platform_self_service`;
  const ssRes = await app.request(
    `/gateway/pipeline/api/pipeline/execute/ss_onboard_app_infra?${ssQuery}`,
    {
      method: 'POST',
      headers: { Cookie: cookiePair, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        runtimeInputYaml: [
          'targetProjectIdentifier: app_014_custody_recon',
          'appId: APP-014',
          'serviceIdentifier: svc_app_014',
          'deploymentType: ECS',
          'environments: dev,uat,prod',
        ].join('\n'),
      }),
    },
  );
  assert.equal(ssRes.status, 200);

  const app14Query = `accountIdentifier=${MOCK_HARNESS_ACCOUNT_ID}&orgIdentifier=${MOCK_HARNESS_ORG_ID}&projectIdentifier=app_014_custody_recon`;
  const app14SvcsRes = await app.request(`/gateway/ng/api/services?${app14Query}`, {
    headers: { Cookie: cookiePair },
  });
  const app14Svcs = (await app14SvcsRes.json()) as {
    data: { content: Array<{ service: { identifier: string; createdBy: string } }> };
  };
  assert.equal(app14Svcs.data.content[0]?.service.identifier, 'svc_app_014');
  assert.equal(app14Svcs.data.content[0]?.service.createdBy, 'self-service-pipeline');

  // 8. Import From Git registers remote pipeline in app_014_custody_recon and rejects duplicate
  const importBody = JSON.stringify({
    pipeline: {
      identifier: 'custody_recon_cicd',
      name: 'Custody Recon Build & Release',
      orgIdentifier: MOCK_HARNESS_ORG_ID,
      projectIdentifier: 'app_014_custody_recon',
      gitDetails: {
        connectorRef: 'org.github_enterprise_custody',
        repoName: 'custody-org/app-014-custody-recon',
        branchName: 'develop',
        filePath: '.harness/custody_recon_cicd.yaml',
      },
    },
  });
  const importRes = await app.request(`/gateway/pipeline/api/pipelines/import?${app14Query}`, {
    method: 'POST',
    headers: { Cookie: cookiePair, 'Content-Type': 'application/json' },
    body: importBody,
  });
  assert.equal(importRes.status, 200);
  const dupImportRes = await app.request(`/gateway/pipeline/api/pipelines/import?${app14Query}`, {
    method: 'POST',
    headers: { Cookie: cookiePair, 'Content-Type': 'application/json' },
    body: importBody,
  });
  assert.equal(dupImportRes.status, 409);

  // 9. Approval decision updates approval & execution state
  const apprRes = await app.request(
    `/gateway/ng/api/approvals/approval-instance/appr_app012_prod_001?${baseQuery}`,
    {
      method: 'POST',
      headers: { Cookie: cookiePair, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'Approve',
        comments: 'Verified UAT SHA256 matches golden baseline',
        releaseEvidenceId: 'REL-EVID-APP012-2.4.1',
      }),
    },
  );
  assert.equal(apprRes.status, 200);
  const apprJson = (await apprRes.json()) as {
    data: { status: string; releaseEvidenceId: string };
  };
  assert.equal(apprJson.data.status, 'Approved');
  assert.equal(apprJson.data.releaseEvidenceId, 'REL-EVID-APP012-2.4.1');

  // 10. Reset restores clean baseline
  const resetRes = await app.request('/gateway/mock-admin/reset', { method: 'POST' });
  assert.equal(resetRes.status, 200);
});

test('blank project connector lifecycle rejects secrets before preview and at the gateway', async () => {
  const app = createFactoryServer();
  const scope = {
    accountId: MOCK_HARNESS_ACCOUNT_ID,
    orgId: MOCK_HARNESS_ORG_ID,
    projectId: 'app_014_custody_recon',
  };
  const requests: string[] = [];
  const previews: string[] = [];
  let fallback = false;
  const adapter = new HarnessGateway(
    scope,
    async (path, init) => {
      requests.push(path);
      if (fallback && /listV2|testConnection/.test(path))
        return new Response(null, { status: 405 });
      const headers = new Headers(init.headers);
      headers.set('x-api-key', MOCK_HARNESS_OPTIONAL_API_TOKEN);
      return app.request(path, { ...init, headers });
    },
    async (preview) => {
      previews.push(preview.method);
      return true;
    },
  );
  assert.deepEqual(await adapter.listConnectors(), []);
  const batch = deriveAppConnectors('APP-014');
  for (const c of batch)
    assert.equal((await adapter.createConnector(c)).connector.connectivityStatus, 'UNVERIFIED');
  const github = batch[0]!;
  await assert.rejects(adapter.createConnector(github), /HTTP 409/);
  assert.equal(
    (await adapter.updateConnector({ ...github, name: 'Updated' })).connector.name,
    'Updated',
  );
  assert.equal(previews.at(-1), 'PUT');
  for (const c of batch)
    assert.equal((await adapter.testConnector(c.identifier)).status, 'SUCCESS');
  assert.deepEqual(
    (await adapter.listConnectors()).map((c) => c.connectivityStatus),
    Array(4).fill('SUCCESS'),
  );
  fallback = true;
  assert.deepEqual(
    (await adapter.listConnectors(['Github', 'Aws'])).map((c) => c.type),
    ['Github', 'Aws'],
  );
  assert.equal((await adapter.testConnector(github.identifier)).status, 'SUCCESS');
  const unsafe = { ...github, spec: { tokenRef: 'ghp_exampleplaintext' } };
  const before = [requests.length, previews.length];
  await assert.rejects(adapter.createConnector(unsafe), /PLAINTEXT_SECRET_REJECTED/);
  await assert.rejects(adapter.updateConnector(unsafe), /PLAINTEXT_SECRET_REJECTED/);
  assert.deepEqual([requests.length, previews.length], before);
  for (const method of ['POST', 'PUT']) {
    const res = await app.request(
      '/gateway/ng/api/connectors?projectIdentifier=' + scope.projectId,
      {
        method,
        headers: {
          'x-api-key': MOCK_HARNESS_OPTIONAL_API_TOKEN,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ connector: unsafe }),
      },
    );
    assert.equal(res.status, 400);
    assert.equal((await res.json()).code, 'PLAINTEXT_SECRET_REJECTED');
  }
});

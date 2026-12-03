import { createHash, randomUUID } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { z } from 'zod';

export const MOCK_HARNESS_ACCOUNT_ID = 'custody_bank_prod';
export const MOCK_HARNESS_ORG_ID = 'custody';
export const MOCK_HARNESS_SESSION_COOKIE = 'harness_session';
export const MOCK_HARNESS_SESSION_VALUE = 'mock-sso-session-custody-v1';
export const MOCK_HARNESS_OPTIONAL_API_TOKEN =
  process.env.MOCK_HARNESS_API_TOKEN?.trim() || 'mock-harness-temp-token';

export interface MockHarnessProject {
  identifier: string;
  name: string;
  orgIdentifier: string;
  appId: string;
  repoName: string;
  description: string;
}

export interface MockHarnessGitDetails {
  connectorRef: string;
  repoName: string;
  branchName: string;
  filePath: string;
  fileStoreType: 'GIT';
}

export interface MockHarnessPipeline {
  identifier: string;
  name: string;
  orgIdentifier: string;
  projectIdentifier: string;
  storeType: 'REMOTE' | 'INLINE';
  gitDetails?: MockHarnessGitDetails;
  yaml: string;
  tags: Record<string, string>;
  createdAt: string;
  updatedAt: string;
}

export interface MockHarnessInputSet {
  identifier: string;
  name: string;
  pipelineIdentifier: string;
  orgIdentifier: string;
  projectIdentifier: string;
  storeType: 'REMOTE';
  gitDetails: MockHarnessGitDetails;
  yaml: string;
}

export interface MockHarnessService {
  identifier: string;
  name: string;
  orgIdentifier: string;
  projectIdentifier: string;
  storeType: 'INLINE';
  createdBy: 'self-service-pipeline' | 'seed';
  artifactRegistry: string;
  createdAt: string;
}

export interface MockHarnessEnvironment {
  identifier: string;
  name: string;
  orgIdentifier: string;
  projectIdentifier: string;
  type: 'PreProduction' | 'Production';
  storeType: 'INLINE';
  createdBy: 'self-service-pipeline' | 'seed';
  createdAt: string;
}

export interface MockHarnessInfrastructure {
  identifier: string;
  name: string;
  orgIdentifier: string;
  projectIdentifier: string;
  environmentRef: string;
  deploymentType: 'ECS' | 'SSH';
  clusterOrHost: string;
  storeType: 'INLINE';
  createdBy: 'self-service-pipeline' | 'seed';
  createdAt: string;
}

export type MockHarnessConnectorType =
  | 'Github'
  | 'Aws'
  | 'Artifactory'
  | 'HashiCorpVault'
  | 'DockerRegistry';

export interface MockHarnessConnector {
  identifier: string;
  name: string;
  description?: string;
  orgIdentifier: string;
  projectIdentifier: string;
  type: MockHarnessConnectorType;
  spec: Record<string, unknown>;
  tags?: Record<string, string>;
  connectivityStatus: 'SUCCESS' | 'FAILURE' | 'UNVERIFIED';
  lastTestedAt?: number;
  createdAt: string;
  updatedAt: string;
}

export interface MockHarnessGraphNode {
  uuid: string;
  identifier: string;
  name: string;
  stepType: string;
  nodeGroup?: string;
  status: 'Success' | 'Failed' | 'Paused' | 'Running' | 'Rejected' | 'Aborted' | 'NotStarted';
  baseFqn: string;
  parentStageUuid?: string;
  startTs: number;
  endTs?: number;
  logBaseKey?: string;
  failureInfo?: {
    message: string;
    responseMessages?: Array<{ code: string; level: string; message: string }>;
  };
  stepParameters?: Record<string, unknown>;
  outcomes?: Record<string, unknown>;
}

export interface MockHarnessApprovalRecord {
  approvalId: string;
  planExecutionId: string;
  nodeUuid: string;
  accountIdentifier: string;
  orgIdentifier: string;
  projectIdentifier: string;
  pipelineIdentifier: string;
  stageName: string;
  environment: 'uat' | 'prod';
  artifactUrl: string;
  artifactVersion: string;
  artifactSha256: string;
  uatVerifiedSha256: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  approver?: string;
  comment?: string;
  releaseEvidenceId?: string;
  decidedAt?: string;
}

export interface MockHarnessStoIssue {
  id: string;
  pipelineExecutionId: string;
  scanner: 'Veracode' | 'BlackDuck';
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  title: string;
  target: string;
  cve?: string;
  status: 'Open' | 'Fixed' | 'Exempted';
}

export interface MockHarnessExecution {
  planExecutionId: string;
  accountIdentifier: string;
  orgIdentifier: string;
  projectIdentifier: string;
  pipelineIdentifier: string;
  pipelineName: string;
  runSequence: number;
  status: 'Success' | 'Failed' | 'Paused' | 'Running' | 'Rejected' | 'Aborted';
  branch: string;
  startedBy: string;
  startTs: number;
  endTs?: number;
  runtimeInputYaml?: string;
  selectedStages?: string[];
  inputSetReferences?: string[];
  notes?: string;
  retriedFromExecutionId?: string;
  remainingRunningPolls?: number;
  finalStatusAfterPolls?: 'Success' | 'Failed';
  layoutNodeMap: Record<
    string,
    {
      nodeUuid: string;
      nodeType: 'Stage' | 'Step';
      nodeGroup: string;
      name: string;
      status: string;
    }
  >;
  nodeMap: Record<string, MockHarnessGraphNode>;
}

const ImportPipelineSchema = z
  .object({
    pipeline: z
      .object({
        identifier: z.string().trim().min(1).max(128),
        name: z.string().trim().min(1).max(160),
        orgIdentifier: z.string().trim().min(1).max(128).optional(),
        projectIdentifier: z.string().trim().min(1).max(128).optional(),
        gitDetails: z.object({
          connectorRef: z.string().trim().min(1).max(256),
          repoName: z.string().trim().min(1).max(256),
          branchName: z.string().trim().min(1).max(128),
          filePath: z.string().trim().min(1).max(512),
          fileStoreType: z.literal('GIT').optional(),
        }),
      })
      .optional(),
    identifier: z.string().trim().min(1).max(128).optional(),
    name: z.string().trim().min(1).max(160).optional(),
    gitDetails: z
      .object({
        connectorRef: z.string().trim().min(1).max(256),
        repoName: z.string().trim().min(1).max(256),
        branchName: z.string().trim().min(1).max(128),
        filePath: z.string().trim().min(1).max(512),
        fileStoreType: z.literal('GIT').optional(),
      })
      .optional(),
  })
  .refine((d) => Boolean(d.pipeline || (d.identifier && d.name && d.gitDetails)), {
    message: 'Expected either `pipeline` object or flat `identifier`, `name`, `gitDetails`.',
  });

const ExecutePipelineSchema = z
  .object({
    runtimeInputYaml: z.string().max(64 * 1024).optional(),
    inputs_yaml: z.string().max(64 * 1024).optional(),
    inputSetReferences: z.array(z.string().trim().min(1)).max(20).optional(),
    stageIdentifiers: z.array(z.string().trim().min(1)).max(20).optional(),
    withMergedPipelineYaml: z.boolean().optional(),
    branch: z.string().trim().min(1).max(128).optional(),
    notes: z.string().trim().max(1000).optional(),
    runtimeInputs: z.record(z.string(), z.unknown()).optional(),
    simulatePollsBeforeComplete: z.number().int().min(0).max(10).optional(),
    simulateFinalStatus: z.enum(['Success', 'Failed']).optional(),
  })
  .passthrough();

const InputSetTemplateSchema = z
  .object({
    stageIdentifiers: z.array(z.string().trim().min(1)).max(20).optional(),
  })
  .passthrough();

const InputSetMergeSchema = z
  .object({
    inputSetIdentifiers: z.array(z.string().trim().min(1)).max(20).optional(),
    inputSetReferences: z.array(z.string().trim().min(1)).max(20).optional(),
  })
  .passthrough();

const ConnectorPayloadSchema = z.object({
  connector: z.object({
    identifier: z
      .string()
      .trim()
      .regex(/^[A-Za-z_][A-Za-z0-9_]{1,127}$/, 'Connector identifier must be alphanumeric/underscore'),
    name: z.string().trim().min(1).max(160),
    description: z.string().trim().max(512).optional(),
    orgIdentifier: z.string().trim().min(1).max(128).optional(),
    projectIdentifier: z.string().trim().min(1).max(128).optional(),
    type: z.enum(['Github', 'Aws', 'Artifactory', 'HashiCorpVault', 'DockerRegistry']),
    spec: z.record(z.string(), z.unknown()),
    tags: z.record(z.string(), z.string()).optional(),
  }),
});

function hasPlaintextSecretInSpec(value: unknown): boolean {
  if (typeof value === 'string') {
    return (
      /\b(?:gh[pousr]_[A-Za-z0-9_]{10,}|github_pat_[A-Za-z0-9_]{10,}|(?:AKIA|ASIA)[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|-----BEGIN [A-Z0-9 ]+-----)/.test(
        value,
      ) || /^https?:\/\/[^/\s:@]+:[^/\s@]+@/.test(value)
    );
  }
  if (Array.isArray(value)) return value.some(hasPlaintextSecretInSpec);
  if (value && typeof value === 'object') {
    return Object.values(value).some(hasPlaintextSecretInSpec);
  }
  return false;
}

const ApprovalActionSchema = z.object({
  action: z.enum(['Approve', 'Reject']),
  comments: z.string().trim().max(2000).optional(),
  comment: z.string().trim().max(2000).optional(),
  releaseEvidenceId: z.string().trim().max(256).optional(),
  approver: z.string().trim().max(128).optional(),
});

function buildStandardPipelineYaml(
  appId: string,
  slug: string,
  projectId: string,
  identifier: string,
  name: string,
): string {
  return `pipeline:
  name: ${name}
  identifier: ${identifier}
  projectIdentifier: ${projectId}
  orgIdentifier: ${MOCK_HARNESS_ORG_ID}
  tags:
    appId: ${appId}
    managedBy: migration-factory
  template:
    templateRef: org.factory_ecs_asis_v2
    versionLabel: "2.4.1"
    templateInputs:
      properties:
        ci:
          codebase:
            build:
              type: branch
              spec:
                branch: <+input>
      stages:
        - stage:
            identifier: build_and_scan
            type: CI
            spec:
              execution:
                steps:
                  - step:
                      identifier: artifactory_publish
                      type: Run
                      spec:
                        envVariables:
                          APP_SLUG: ${slug}
                  - step:
                      identifier: veracode_sast
                      type: Security
                  - step:
                      identifier: blackduck_sca
                      type: Security
        - stage:
            identifier: deploy_uat
            type: Deployment
            spec:
              service:
                serviceRef: svc_${appId.toLowerCase().replace(/[^a-z0-9_]/g, '_')}
              environment:
                environmentRef: uat
        - stage:
            identifier: prod_approval
            type: Approval
            spec:
              execution:
                steps:
                  - step:
                      identifier: cab_prod_approval
                      type: HarnessApproval
                      spec:
                        approvalMessage: Verify Factory release_evidence_id and UAT SHA256 match
`;
}

function buildSelfServicePipelineYaml(): string {
  return `pipeline:
  name: Platform Self-Service App Infra Onboarding
  identifier: ss_onboard_app_infra
  projectIdentifier: platform_self_service
  orgIdentifier: ${MOCK_HARNESS_ORG_ID}
  tags:
    category: self-service
  variables:
    - name: targetProjectIdentifier
      type: String
      value: <+input>
    - name: appId
      type: String
      value: <+input>
    - name: serviceIdentifier
      type: String
      value: <+input>
    - name: deploymentType
      type: String
      value: <+input>.default(ECS).allowedValues(ECS,SSH)
    - name: environments
      type: String
      value: <+input>.default(dev,uat,prod)
  stages:
    - stage:
        name: Provision Harness Service Env Infra
        identifier: provision_entities
        type: Custom
        spec:
          execution:
            steps:
              - step:
                  name: Create Service Environment and Infrastructure Definitions
                  identifier: create_entities
                  type: ShellScript
`;
}

function parseRuntimeYamlScalars(yaml: string | undefined): Record<string, string> {
  if (!yaml) return {};
  const result: Record<string, string> = {};
  for (const rawLine of yaml.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^([A-Za-z0-9_.-]+)\s*:\s*(.+)$/);
    if (match?.[1] && match[2]) {
      result[match[1]] = match[2].replace(/^['"]|['"]$/g, '').trim();
    }
  }
  return result;
}

function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const chunk of cookieHeader.split(';')) {
    const idx = chunk.indexOf('=');
    if (idx === -1) continue;
    const key = chunk.slice(0, idx).trim();
    const val = chunk.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

function makeLogBaseKey(
  projectId: string,
  pipelineId: string,
  runSeq: number,
  stageId: string,
  stepId: string,
): string {
  return `accountId:${MOCK_HARNESS_ACCOUNT_ID}/orgId:${MOCK_HARNESS_ORG_ID}/projectId:${projectId}/pipelineId:${pipelineId}/runSequence:${runSeq}/level0:pipeline/level1:stages/level2:${stageId}/level3:spec/level4:execution/level5:steps/level6:${stepId}`;
}

export interface MockHarnessState {
  projects: MockHarnessProject[];
  pipelines: MockHarnessPipeline[];
  inputSets: MockHarnessInputSet[];
  connectors: MockHarnessConnector[];
  services: MockHarnessService[];
  environments: MockHarnessEnvironment[];
  infrastructures: MockHarnessInfrastructure[];
  executions: Map<string, MockHarnessExecution>;
  approvals: Map<string, MockHarnessApprovalRecord>;
  logs: Map<string, string>;
  stoIssues: MockHarnessStoIssue[];
  auditTrail: Array<{
    id: string;
    action: string;
    authMode: 'cookie-sso' | 'optional-api-token';
    actor: string;
    projectIdentifier: string;
    resourceId: string;
    timestamp: string;
    detail: Record<string, unknown>;
  }>;
}

const APP012_VERIFIED_SHA256 =
  'sha256:8f4e2a9c1b7d6e5f4a3b2c1d0e9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c3d2e1f';
const APP012_MISMATCH_SHA256 =
  'sha256:deadbeef00112233445566778899aabbccddeeff00112233445566778899aabb';

function createInitialMockHarnessState(): MockHarnessState {
  const now = new Date('2026-12-02T14:30:00.000Z').toISOString();
  const baseTs = Date.parse(now);

  const projects: MockHarnessProject[] = [
    {
      identifier: 'app_012_nav_valuation',
      name: 'APP-012 · NAV Valuation Batch',
      orgIdentifier: MOCK_HARNESS_ORG_ID,
      appId: 'APP-012',
      repoName: 'custody-org/app-012-nav-valuation',
      description: 'Per-app Harness project for APP-012 (As-Is ECS migration)',
    },
    {
      identifier: 'app_014_custody_recon',
      name: 'APP-014 · Custody Recon Engine',
      orgIdentifier: MOCK_HARNESS_ORG_ID,
      appId: 'APP-014',
      repoName: 'custody-org/app-014-custody-recon',
      description: 'Un-onboarded app project ready for Self-Service Pipeline + Import From Git',
    },
    {
      identifier: 'app_019_fx_settlement',
      name: 'APP-019 · FX Settlement Feed',
      orgIdentifier: MOCK_HARNESS_ORG_ID,
      appId: 'APP-019',
      repoName: 'custody-org/app-019-fx-settlement',
      description: 'Per-app Harness project for APP-019',
    },
    {
      identifier: 'platform_self_service',
      name: 'Platform Self-Service Onboarding',
      orgIdentifier: MOCK_HARNESS_ORG_ID,
      appId: 'PLATFORM',
      repoName: 'custody-org/harness-platform-templates',
      description: 'Central project hosting the Self-Service Pipeline that creates Service/Env/Infra',
    },
  ];

  const pipelines: MockHarnessPipeline[] = [
    {
      identifier: 'nav_valuation_cicd',
      name: 'NAV Valuation Build & Release',
      orgIdentifier: MOCK_HARNESS_ORG_ID,
      projectIdentifier: 'app_012_nav_valuation',
      storeType: 'REMOTE',
      gitDetails: {
        connectorRef: 'org.github_enterprise_custody',
        repoName: 'custody-org/app-012-nav-valuation',
        branchName: 'release/2.4.1',
        filePath: '.harness/nav_valuation_cicd.yaml',
        fileStoreType: 'GIT',
      },
      yaml: buildStandardPipelineYaml(
        'APP-012',
        'nav-valuation-batch',
        'app_012_nav_valuation',
        'nav_valuation_cicd',
        'NAV Valuation Build & Release',
      ),
      tags: { appId: 'APP-012', wave: 'W0' },
      createdAt: now,
      updatedAt: now,
    },
    {
      identifier: 'ss_onboard_app_infra',
      name: 'Self-Service: Provision Service / Env / Infra',
      orgIdentifier: MOCK_HARNESS_ORG_ID,
      projectIdentifier: 'platform_self_service',
      storeType: 'REMOTE',
      gitDetails: {
        connectorRef: 'org.github_enterprise_custody',
        repoName: 'custody-org/harness-platform-templates',
        branchName: 'main',
        filePath: '.harness/self-service/onboard_app_infra.yaml',
        fileStoreType: 'GIT',
      },
      yaml: buildSelfServicePipelineYaml(),
      tags: { category: 'self-service', scope: 'org' },
      createdAt: now,
      updatedAt: now,
    },
  ];

  const inputSets: MockHarnessInputSet[] = [
    {
      identifier: 'app012_dev_inputs',
      name: 'APP-012 DEV Input Set',
      pipelineIdentifier: 'nav_valuation_cicd',
      orgIdentifier: MOCK_HARNESS_ORG_ID,
      projectIdentifier: 'app_012_nav_valuation',
      storeType: 'REMOTE',
      gitDetails: {
        connectorRef: 'org.github_enterprise_custody',
        repoName: 'custody-org/app-012-nav-valuation',
        branchName: 'develop',
        filePath: '.harness/input-sets/dev.yaml',
        fileStoreType: 'GIT',
      },
      yaml: `inputSet:
  name: APP-012 DEV Input Set
  identifier: app012_dev_inputs
  orgIdentifier: ${MOCK_HARNESS_ORG_ID}
  projectIdentifier: app_012_nav_valuation
  pipeline:
    identifier: nav_valuation_cicd
    properties:
      ci:
        codebase:
          build:
            type: branch
            spec:
              branch: develop
`,
    },
    {
      identifier: 'app012_release_inputs',
      name: 'APP-012 Release/UAT/PROD Input Set',
      pipelineIdentifier: 'nav_valuation_cicd',
      orgIdentifier: MOCK_HARNESS_ORG_ID,
      projectIdentifier: 'app_012_nav_valuation',
      storeType: 'REMOTE',
      gitDetails: {
        connectorRef: 'org.github_enterprise_custody',
        repoName: 'custody-org/app-012-nav-valuation',
        branchName: 'release/2.4.1',
        filePath: '.harness/input-sets/release.yaml',
        fileStoreType: 'GIT',
      },
      yaml: `inputSet:
  name: APP-012 Release/UAT/PROD Input Set
  identifier: app012_release_inputs
  orgIdentifier: ${MOCK_HARNESS_ORG_ID}
  projectIdentifier: app_012_nav_valuation
  pipeline:
    identifier: nav_valuation_cicd
    properties:
      ci:
        codebase:
          build:
            type: branch
            spec:
              branch: release/2.4.1
`,
    },
  ];

  const services: MockHarnessService[] = [
    {
      identifier: 'svc_app_012',
      name: 'NAV Valuation Service',
      orgIdentifier: MOCK_HARNESS_ORG_ID,
      projectIdentifier: 'app_012_nav_valuation',
      storeType: 'INLINE',
      createdBy: 'seed',
      artifactRegistry: 'artifactory.aws.corp.internal/custody-docker/nav-valuation-batch',
      createdAt: now,
    },
  ];

  const environments: MockHarnessEnvironment[] = [
    {
      identifier: 'dev',
      name: 'AWS DEV (us-east-1)',
      orgIdentifier: MOCK_HARNESS_ORG_ID,
      projectIdentifier: 'app_012_nav_valuation',
      type: 'PreProduction',
      storeType: 'INLINE',
      createdBy: 'seed',
      createdAt: now,
    },
    {
      identifier: 'uat',
      name: 'AWS UAT (us-east-1)',
      orgIdentifier: MOCK_HARNESS_ORG_ID,
      projectIdentifier: 'app_012_nav_valuation',
      type: 'PreProduction',
      storeType: 'INLINE',
      createdBy: 'seed',
      createdAt: now,
    },
    {
      identifier: 'prod',
      name: 'AWS PROD (us-east-1)',
      orgIdentifier: MOCK_HARNESS_ORG_ID,
      projectIdentifier: 'app_012_nav_valuation',
      type: 'Production',
      storeType: 'INLINE',
      createdBy: 'seed',
      createdAt: now,
    },
  ];

  const infrastructures: MockHarnessInfrastructure[] = [
    {
      identifier: 'ecs_dev_use1',
      name: 'ECS Cluster custody-dev-use1',
      orgIdentifier: MOCK_HARNESS_ORG_ID,
      projectIdentifier: 'app_012_nav_valuation',
      environmentRef: 'dev',
      deploymentType: 'ECS',
      clusterOrHost: 'ecs://custody-dev-use1/nav-valuation-batch',
      storeType: 'INLINE',
      createdBy: 'seed',
      createdAt: now,
    },
    {
      identifier: 'ecs_uat_use1',
      name: 'ECS Cluster custody-uat-use1',
      orgIdentifier: MOCK_HARNESS_ORG_ID,
      projectIdentifier: 'app_012_nav_valuation',
      environmentRef: 'uat',
      deploymentType: 'ECS',
      clusterOrHost: 'ecs://custody-uat-use1/nav-valuation-batch',
      storeType: 'INLINE',
      createdBy: 'seed',
      createdAt: now,
    },
    {
      identifier: 'ecs_prod_use1',
      name: 'ECS Cluster custody-prod-use1',
      orgIdentifier: MOCK_HARNESS_ORG_ID,
      projectIdentifier: 'app_012_nav_valuation',
      environmentRef: 'prod',
      deploymentType: 'ECS',
      clusterOrHost: 'ecs://custody-prod-use1/nav-valuation-batch',
      storeType: 'INLINE',
      createdBy: 'seed',
      createdAt: now,
    },
  ];

  const logs = new Map<string, string>();
  const executions = new Map<string, MockHarnessExecution>();
  const approvals = new Map<string, MockHarnessApprovalRecord>();

  // --- Seed Execution 1: Release UAT Passed, Paused at PROD Approval (SHA256 MATCH) ---
  const exec1Id = 'exec_app012_rel_uat_pass';
  const e1BuildLog = makeLogBaseKey('app_012_nav_valuation', 'nav_valuation_cicd', 42, 'build_and_scan', 'artifactory_publish');
  const e1VeraLog = makeLogBaseKey('app_012_nav_valuation', 'nav_valuation_cicd', 42, 'build_and_scan', 'veracode_sast');
  const e1BdLog = makeLogBaseKey('app_012_nav_valuation', 'nav_valuation_cicd', 42, 'build_and_scan', 'blackduck_sca');
  const e1UatLog = makeLogBaseKey('app_012_nav_valuation', 'nav_valuation_cicd', 42, 'deploy_uat', 'ecs_rolling_deploy');

  logs.set(
    e1BuildLog,
    [
      '{"level":"INFO","pos":0,"out":"[mvn] Building nav-valuation-batch 2.4.1-rc.3 (commit 9b3e1f4a)\\n"}',
      '{"level":"INFO","pos":1,"out":"[docker] Built image artifactory.aws.corp.internal/custody-docker/nav-valuation-batch:2.4.1-rc.3\\n"}',
      `{"level":"INFO","pos":2,"out":"[artifactory] Pushed manifest digest ${APP012_VERIFIED_SHA256}\\n"}`,
      '{"level":"INFO","pos":3,"out":"[harness] Exported outputVariables: ARTIFACT_VERSION, ARTIFACT_SHA256, ARTIFACT_URL\\n"}',
    ].join('\n'),
  );
  logs.set(
    e1VeraLog,
    [
      '{"level":"INFO","pos":0,"out":"[veracode] Upload & scan completed for app=APP-012 build=2.4.1-rc.3\\n"}',
      '{"level":"INFO","pos":1,"out":"[veracode] Policy Evaluation: PASS (Critical: 0, High: 0, Medium: 2, Low: 5)\\n"}',
    ].join('\n'),
  );
  logs.set(
    e1BdLog,
    [
      '{"level":"INFO","pos":0,"out":"[blackduck] Detect scan completed for nav-valuation-batch 2.4.1-rc.3\\n"}',
      '{"level":"INFO","pos":1,"out":"[blackduck] Policy Violations: 0 (Critical: 0, High: 0, License Risk: NONE)\\n"}',
    ].join('\n'),
  );
  logs.set(
    e1UatLog,
    [
      `{"level":"INFO","pos":0,"out":"[ecs] Deploying immutable artifact ${APP012_VERIFIED_SHA256} to custody-uat-use1\\n"}`,
      '{"level":"INFO","pos":1,"out":"[wp00-dual-run] Golden Master diff passed: 0 amount mismatches across 14,820 NAV rows\\n"}',
    ].join('\n'),
  );

  executions.set(exec1Id, {
    planExecutionId: exec1Id,
    accountIdentifier: MOCK_HARNESS_ACCOUNT_ID,
    orgIdentifier: MOCK_HARNESS_ORG_ID,
    projectIdentifier: 'app_012_nav_valuation',
    pipelineIdentifier: 'nav_valuation_cicd',
    pipelineName: 'NAV Valuation Build & Release',
    runSequence: 42,
    status: 'Paused',
    branch: 'release/2.4.1',
    startedBy: 'alex.chen@corp.internal',
    startTs: baseTs - 24 * 60_000,
    layoutNodeMap: {
      stage_build_1: {
        nodeUuid: 'stage_build_1',
        nodeType: 'Stage',
        nodeGroup: 'CI',
        name: 'Build, Artifactory & Security Scan',
        status: 'Success',
      },
      stage_uat_1: {
        nodeUuid: 'stage_uat_1',
        nodeType: 'Stage',
        nodeGroup: 'CD',
        name: 'Deploy UAT & WP-00 Verification',
        status: 'Success',
      },
      stage_prod_appr_1: {
        nodeUuid: 'stage_prod_appr_1',
        nodeType: 'Stage',
        nodeGroup: 'Approval',
        name: 'PROD Manual Approval Gate',
        status: 'Paused',
      },
    },
    nodeMap: {
      stage_build_1: {
        uuid: 'stage_build_1',
        identifier: 'build_and_scan',
        name: 'Build, Artifactory & Security Scan',
        stepType: 'Stage',
        nodeGroup: 'CI',
        status: 'Success',
        baseFqn: 'pipeline.stages.build_and_scan',
        startTs: baseTs - 24 * 60_000,
        endTs: baseTs - 18 * 60_000,
      },
      step_build_art_1: {
        uuid: 'step_build_art_1',
        identifier: 'artifactory_publish',
        name: 'Build & Push Artifactory Artifact',
        stepType: 'Run',
        status: 'Success',
        baseFqn: 'pipeline.stages.build_and_scan.spec.execution.steps.artifactory_publish',
        parentStageUuid: 'stage_build_1',
        startTs: baseTs - 23 * 60_000,
        endTs: baseTs - 20 * 60_000,
        logBaseKey: e1BuildLog,
        outcomes: {
          output: {
            outputVariables: {
              ARTIFACT_URL:
                'artifactory.aws.corp.internal/custody-docker/nav-valuation-batch:2.4.1-rc.3',
              ARTIFACT_VERSION: '2.4.1-rc.3',
              ARTIFACT_SHA256: APP012_VERIFIED_SHA256,
            },
          },
        },
      },
      step_veracode_1: {
        uuid: 'step_veracode_1',
        identifier: 'veracode_sast',
        name: 'Veracode SAST Scan',
        stepType: 'Security',
        status: 'Success',
        baseFqn: 'pipeline.stages.build_and_scan.spec.execution.steps.veracode_sast',
        parentStageUuid: 'stage_build_1',
        startTs: baseTs - 20 * 60_000,
        endTs: baseTs - 19 * 60_000,
        logBaseKey: e1VeraLog,
        outcomes: {
          output: {
            outputVariables: {
              VERACODE_POLICY_STATUS: 'PASS',
              VERACODE_CRITICAL_COUNT: '0',
              VERACODE_HIGH_COUNT: '0',
            },
          },
        },
      },
      step_blackduck_1: {
        uuid: 'step_blackduck_1',
        identifier: 'blackduck_sca',
        name: 'Black Duck SCA Scan',
        stepType: 'Security',
        status: 'Success',
        baseFqn: 'pipeline.stages.build_and_scan.spec.execution.steps.blackduck_sca',
        parentStageUuid: 'stage_build_1',
        startTs: baseTs - 19 * 60_000,
        endTs: baseTs - 18 * 60_000,
        logBaseKey: e1BdLog,
        outcomes: {
          output: {
            outputVariables: {
              BLACKDUCK_POLICY_STATUS: 'PASS',
              BLACKDUCK_VIOLATIONS: '0',
            },
          },
        },
      },
      stage_uat_1: {
        uuid: 'stage_uat_1',
        identifier: 'deploy_uat',
        name: 'Deploy UAT & WP-00 Verification',
        stepType: 'Stage',
        nodeGroup: 'CD',
        status: 'Success',
        baseFqn: 'pipeline.stages.deploy_uat',
        startTs: baseTs - 18 * 60_000,
        endTs: baseTs - 12 * 60_000,
      },
      step_uat_deploy_1: {
        uuid: 'step_uat_deploy_1',
        identifier: 'ecs_rolling_deploy',
        name: 'Deploy to UAT ECS Cluster',
        stepType: 'EcsRollingDeploy',
        status: 'Success',
        baseFqn: 'pipeline.stages.deploy_uat.spec.execution.steps.ecs_rolling_deploy',
        parentStageUuid: 'stage_uat_1',
        startTs: baseTs - 18 * 60_000,
        endTs: baseTs - 12 * 60_000,
        logBaseKey: e1UatLog,
        outcomes: {
          artifacts: {
            primary: {
              identifier: 'nav-valuation-batch',
              tag: '2.4.1-rc.3',
              digest: APP012_VERIFIED_SHA256,
              registry: 'artifactory.aws.corp.internal',
            },
          },
          output: {
            outputVariables: {
              DEPLOYED_ENV: 'uat',
              DEPLOYED_ARTIFACT_SHA256: APP012_VERIFIED_SHA256,
              WP00_DUAL_RUN_STATUS: 'EQUIVALENT',
            },
          },
        },
      },
      stage_prod_appr_1: {
        uuid: 'stage_prod_appr_1',
        identifier: 'prod_approval',
        name: 'PROD Manual Approval Gate',
        stepType: 'Stage',
        nodeGroup: 'Approval',
        status: 'Paused',
        baseFqn: 'pipeline.stages.prod_approval',
        startTs: baseTs - 12 * 60_000,
      },
      step_prod_appr_1: {
        uuid: 'step_prod_appr_1',
        identifier: 'cab_prod_approval',
        name: 'CAB Production Promotion Approval',
        stepType: 'HarnessApproval',
        status: 'Paused',
        baseFqn: 'pipeline.stages.prod_approval.spec.execution.steps.cab_prod_approval',
        parentStageUuid: 'stage_prod_appr_1',
        startTs: baseTs - 12 * 60_000,
        stepParameters: {
          approvalId: 'appr_app012_prod_001',
          targetEnvironment: 'prod',
          candidateArtifactUrl:
            'artifactory.aws.corp.internal/custody-docker/nav-valuation-batch:2.4.1-rc.3',
          candidateArtifactSha256: APP012_VERIFIED_SHA256,
          approverGroups: ['ENT-APP012-RELEASE-APPROVERS'],
        },
        outcomes: {
          approval: {
            approvalId: 'appr_app012_prod_001',
            status: 'Pending',
            candidateArtifactSha256: APP012_VERIFIED_SHA256,
          },
        },
      },
    },
  });

  approvals.set('appr_app012_prod_001', {
    approvalId: 'appr_app012_prod_001',
    planExecutionId: exec1Id,
    nodeUuid: 'step_prod_appr_1',
    accountIdentifier: MOCK_HARNESS_ACCOUNT_ID,
    orgIdentifier: MOCK_HARNESS_ORG_ID,
    projectIdentifier: 'app_012_nav_valuation',
    pipelineIdentifier: 'nav_valuation_cicd',
    stageName: 'PROD Manual Approval Gate',
    environment: 'prod',
    artifactUrl: 'artifactory.aws.corp.internal/custody-docker/nav-valuation-batch:2.4.1-rc.3',
    artifactVersion: '2.4.1-rc.3',
    artifactSha256: APP012_VERIFIED_SHA256,
    uatVerifiedSha256: APP012_VERIFIED_SHA256,
    status: 'Pending',
  });

  // --- Seed Execution 2: DEV Build Failed (Red -> Green Log & Scan Forensics) ---
  const exec2Id = 'exec_app012_dev_failed';
  const e2CompileLog = makeLogBaseKey('app_012_nav_valuation', 'nav_valuation_cicd', 41, 'build_and_scan', 'compile_and_test');
  const e2BdLog = makeLogBaseKey('app_012_nav_valuation', 'nav_valuation_cicd', 41, 'build_and_scan', 'blackduck_sca');

  logs.set(
    e2CompileLog,
    [
      '{"level":"INFO","pos":0,"out":"[mvn] Compiling APP-012 branch develop (commit 7a11c9e2)\\n"}',
      '{"level":"ERROR","pos":1,"out":"[oracle-sql-check] ERROR src/main/resources/sql/nav_calc.sql:42: Sybase TOP 10 syntax is invalid in Oracle PL/SQL (use FETCH FIRST 10 ROWS ONLY)\\n"}',
      '{"level":"ERROR","pos":2,"out":"[mvn] Unit test NavCalcSqlTest#testTopHoldings FAILED: ORA-00923 FROM keyword not found where expected\\n"}',
      '{"level":"ERROR","pos":3,"out":"[harness] Step compile_and_test exited with status 1\\n"}',
    ].join('\n'),
  );
  logs.set(
    e2BdLog,
    [
      '{"level":"WARN","pos":0,"out":"[blackduck] Policy Violation: com.fasterxml.jackson.core:jackson-databind:2.12.3 (CVE-2022-42003 HIGH)\\n"}',
      '{"level":"ERROR","pos":1,"out":"[blackduck] Scan marked FAILED due to 1 High severity policy violation\\n"}',
    ].join('\n'),
  );

  executions.set(exec2Id, {
    planExecutionId: exec2Id,
    accountIdentifier: MOCK_HARNESS_ACCOUNT_ID,
    orgIdentifier: MOCK_HARNESS_ORG_ID,
    projectIdentifier: 'app_012_nav_valuation',
    pipelineIdentifier: 'nav_valuation_cicd',
    pipelineName: 'NAV Valuation Build & Release',
    runSequence: 41,
    status: 'Failed',
    branch: 'develop',
    startedBy: 'priya.patel@corp.internal',
    startTs: baseTs - 90 * 60_000,
    endTs: baseTs - 85 * 60_000,
    layoutNodeMap: {
      stage_build_2: {
        nodeUuid: 'stage_build_2',
        nodeType: 'Stage',
        nodeGroup: 'CI',
        name: 'Build, Artifactory & Security Scan',
        status: 'Failed',
      },
    },
    nodeMap: {
      stage_build_2: {
        uuid: 'stage_build_2',
        identifier: 'build_and_scan',
        name: 'Build, Artifactory & Security Scan',
        stepType: 'Stage',
        nodeGroup: 'CI',
        status: 'Failed',
        baseFqn: 'pipeline.stages.build_and_scan',
        startTs: baseTs - 90 * 60_000,
        endTs: baseTs - 85 * 60_000,
      },
      step_compile_2: {
        uuid: 'step_compile_2',
        identifier: 'compile_and_test',
        name: 'Compile & Oracle Compatibility Test',
        stepType: 'Run',
        status: 'Failed',
        baseFqn: 'pipeline.stages.build_and_scan.spec.execution.steps.compile_and_test',
        parentStageUuid: 'stage_build_2',
        startTs: baseTs - 89 * 60_000,
        endTs: baseTs - 86 * 60_000,
        logBaseKey: e2CompileLog,
        failureInfo: {
          message:
            'ORA-00923 in nav_calc.sql:42: Sybase TOP 10 syntax unsupported in Oracle PL/SQL',
          responseMessages: [
            {
              code: 'STEP_EXECUTION_FAILED',
              level: 'ERROR',
              message: 'Process exited with code 1 during Oracle SQL compatibility check',
            },
          ],
        },
        outcomes: {
          output: {
            outputVariables: {
              FAILED_SQL_FILE: 'src/main/resources/sql/nav_calc.sql',
              WP_CANDIDATE: 'WP-06',
            },
          },
        },
      },
      step_blackduck_2: {
        uuid: 'step_blackduck_2',
        identifier: 'blackduck_sca',
        name: 'Black Duck SCA Scan',
        stepType: 'Security',
        status: 'Failed',
        baseFqn: 'pipeline.stages.build_and_scan.spec.execution.steps.blackduck_sca',
        parentStageUuid: 'stage_build_2',
        startTs: baseTs - 86 * 60_000,
        endTs: baseTs - 85 * 60_000,
        logBaseKey: e2BdLog,
        failureInfo: {
          message: 'Black Duck SCA gate failed: 1 High CVE (CVE-2022-42003)',
        },
        outcomes: {
          output: {
            outputVariables: {
              BLACKDUCK_POLICY_STATUS: 'FAIL',
              BLACKDUCK_HIGH_COUNT: '1',
              BLACKDUCK_TOP_CVE: 'CVE-2022-42003',
            },
          },
        },
      },
    },
  });

  // --- Seed Execution 3: PROD Approval with SHA256 MISMATCH (Guardrail Red Block Test) ---
  const exec3Id = 'exec_app012_prod_mismatch';
  const e3BuildLog = makeLogBaseKey('app_012_nav_valuation', 'nav_valuation_cicd', 43, 'build_and_scan', 'artifactory_publish');
  logs.set(
    e3BuildLog,
    `{"level":"WARN","pos":0,"out":"[artifactory] Rebuilt artifact ${APP012_MISMATCH_SHA256} (DOES NOT MATCH UAT GOLDEN SHA256)\\n"}`,
  );

  executions.set(exec3Id, {
    planExecutionId: exec3Id,
    accountIdentifier: MOCK_HARNESS_ACCOUNT_ID,
    orgIdentifier: MOCK_HARNESS_ORG_ID,
    projectIdentifier: 'app_012_nav_valuation',
    pipelineIdentifier: 'nav_valuation_cicd',
    pipelineName: 'NAV Valuation Build & Release',
    runSequence: 43,
    status: 'Paused',
    branch: 'release/2.4.1-hotfix-rebuilt',
    startedBy: 'alex.chen@corp.internal',
    startTs: baseTs - 8 * 60_000,
    layoutNodeMap: {
      stage_build_3: {
        nodeUuid: 'stage_build_3',
        nodeType: 'Stage',
        nodeGroup: 'CI',
        name: 'Build, Artifactory & Security Scan',
        status: 'Success',
      },
      stage_prod_appr_3: {
        nodeUuid: 'stage_prod_appr_3',
        nodeType: 'Stage',
        nodeGroup: 'Approval',
        name: 'PROD Manual Approval Gate',
        status: 'Paused',
      },
    },
    nodeMap: {
      stage_build_3: {
        uuid: 'stage_build_3',
        identifier: 'build_and_scan',
        name: 'Build, Artifactory & Security Scan',
        stepType: 'Stage',
        nodeGroup: 'CI',
        status: 'Success',
        baseFqn: 'pipeline.stages.build_and_scan',
        startTs: baseTs - 8 * 60_000,
        endTs: baseTs - 5 * 60_000,
      },
      step_build_art_3: {
        uuid: 'step_build_art_3',
        identifier: 'artifactory_publish',
        name: 'Build & Push Artifactory Artifact',
        stepType: 'Run',
        status: 'Success',
        baseFqn: 'pipeline.stages.build_and_scan.spec.execution.steps.artifactory_publish',
        parentStageUuid: 'stage_build_3',
        startTs: baseTs - 7 * 60_000,
        endTs: baseTs - 5 * 60_000,
        logBaseKey: e3BuildLog,
        outcomes: {
          output: {
            outputVariables: {
              ARTIFACT_URL:
                'artifactory.aws.corp.internal/custody-docker/nav-valuation-batch:2.4.1-rebuilt',
              ARTIFACT_VERSION: '2.4.1-rebuilt',
              ARTIFACT_SHA256: APP012_MISMATCH_SHA256,
            },
          },
        },
      },
      stage_prod_appr_3: {
        uuid: 'stage_prod_appr_3',
        identifier: 'prod_approval',
        name: 'PROD Manual Approval Gate',
        stepType: 'Stage',
        nodeGroup: 'Approval',
        status: 'Paused',
        baseFqn: 'pipeline.stages.prod_approval',
        startTs: baseTs - 5 * 60_000,
      },
      step_prod_appr_3: {
        uuid: 'step_prod_appr_3',
        identifier: 'cab_prod_approval',
        name: 'CAB Production Promotion Approval',
        stepType: 'HarnessApproval',
        status: 'Paused',
        baseFqn: 'pipeline.stages.prod_approval.spec.execution.steps.cab_prod_approval',
        parentStageUuid: 'stage_prod_appr_3',
        startTs: baseTs - 5 * 60_000,
        stepParameters: {
          approvalId: 'appr_app012_prod_mismatch_002',
          targetEnvironment: 'prod',
          candidateArtifactUrl:
            'artifactory.aws.corp.internal/custody-docker/nav-valuation-batch:2.4.1-rebuilt',
          candidateArtifactSha256: APP012_MISMATCH_SHA256,
        },
        outcomes: {
          approval: {
            approvalId: 'appr_app012_prod_mismatch_002',
            status: 'Pending',
            candidateArtifactSha256: APP012_MISMATCH_SHA256,
          },
        },
      },
    },
  });

  approvals.set('appr_app012_prod_mismatch_002', {
    approvalId: 'appr_app012_prod_mismatch_002',
    planExecutionId: exec3Id,
    nodeUuid: 'step_prod_appr_3',
    accountIdentifier: MOCK_HARNESS_ACCOUNT_ID,
    orgIdentifier: MOCK_HARNESS_ORG_ID,
    projectIdentifier: 'app_012_nav_valuation',
    pipelineIdentifier: 'nav_valuation_cicd',
    stageName: 'PROD Manual Approval Gate',
    environment: 'prod',
    artifactUrl: 'artifactory.aws.corp.internal/custody-docker/nav-valuation-batch:2.4.1-rebuilt',
    artifactVersion: '2.4.1-rebuilt',
    artifactSha256: APP012_MISMATCH_SHA256,
    uatVerifiedSha256: APP012_VERIFIED_SHA256,
    status: 'Pending',
  });

  const stoIssues: MockHarnessStoIssue[] = [
    {
      id: 'sto_issue_001',
      pipelineExecutionId: exec2Id,
      scanner: 'BlackDuck',
      severity: 'HIGH',
      title: 'Deserialization recursion DoS in jackson-databind 2.12.3',
      target: 'pom.xml -> com.fasterxml.jackson.core:jackson-databind:2.12.3',
      cve: 'CVE-2022-42003',
      status: 'Open',
    },
    {
      id: 'sto_issue_002',
      pipelineExecutionId: exec1Id,
      scanner: 'Veracode',
      severity: 'MEDIUM',
      title: 'Improper Neutralization of CRLF Sequences in Logs',
      target: 'src/main/java/com/custody/nav/BatchLogger.java:88',
      status: 'Exempted',
    },
  ];

  const connectors: MockHarnessConnector[] = [
    {
      identifier: 'conn_github_app_012',
      name: 'APP-012 GitHub Enterprise',
      description: 'Git Experience & repo access via org secret ref',
      orgIdentifier: MOCK_HARNESS_ORG_ID,
      projectIdentifier: 'app_012_nav_valuation',
      type: 'Github',
      spec: {
        connectorType: 'Github',
        url: 'https://ghe.corp.internal/custody-org/app-012-nav-valuation',
        authentication: {
          type: 'Http',
          spec: {
            type: 'UsernameToken',
            spec: { username: 'svc-harness-ghe', tokenRef: 'org.ghe_app_token' },
          },
        },
        apiAccess: { type: 'Token', spec: { tokenRef: 'org.ghe_app_token' } },
        delegateSelectors: ['custody-aws-delegate'],
      },
      tags: { appId: 'APP-012' },
      connectivityStatus: 'SUCCESS',
      lastTestedAt: baseTs - 60_000,
      createdAt: now,
      updatedAt: now,
    },
    {
      identifier: 'conn_aws_app_012',
      name: 'APP-012 AWS ECS Deploy',
      description: 'Cross-account IAM role assumption via delegate',
      orgIdentifier: MOCK_HARNESS_ORG_ID,
      projectIdentifier: 'app_012_nav_valuation',
      type: 'Aws',
      spec: {
        connectorType: 'Aws',
        credential: {
          type: 'AssumeIAMRole',
          spec: {
            delegateSelectors: ['custody-aws-delegate'],
            roleArn: 'arn:aws:iam::849201928320:role/custody-app-012-ecs-role',
          },
        },
      },
      tags: { appId: 'APP-012' },
      connectivityStatus: 'SUCCESS',
      lastTestedAt: baseTs - 60_000,
      createdAt: now,
      updatedAt: now,
    },
    {
      identifier: 'conn_artifactory_app_012',
      name: 'APP-012 Artifactory',
      description: 'Enterprise Artifactory registry',
      orgIdentifier: MOCK_HARNESS_ORG_ID,
      projectIdentifier: 'app_012_nav_valuation',
      type: 'Artifactory',
      spec: {
        connectorType: 'Artifactory',
        artifactoryServerUrl: 'https://artifactory.aws.corp.internal/artifactory',
        auth: {
          type: 'UsernamePassword',
          spec: { username: 'svc-artifactory', passwordRef: 'org.artifactory_token' },
        },
        delegateSelectors: ['custody-aws-delegate'],
      },
      tags: { appId: 'APP-012' },
      connectivityStatus: 'SUCCESS',
      lastTestedAt: baseTs - 60_000,
      createdAt: now,
      updatedAt: now,
    },
    {
      identifier: 'conn_vault_app_012',
      name: 'APP-012 HashiCorp Vault',
      description: 'App-scoped Vault mount secret/custody/app-012',
      orgIdentifier: MOCK_HARNESS_ORG_ID,
      projectIdentifier: 'app_012_nav_valuation',
      type: 'HashiCorpVault',
      spec: {
        connectorType: 'HashiCorpVault',
        vaultUrl: 'https://vault.aws.corp.internal:8200',
        basePath: 'secret/custody/app-012',
        secretEngineVersion: 2,
        auth: {
          type: 'AppRole',
          spec: { appRoleId: 'approle-app-012', secretIdRef: 'org.vault_approle_secret_012' },
        },
        delegateSelectors: ['custody-aws-delegate'],
      },
      tags: { appId: 'APP-012' },
      connectivityStatus: 'SUCCESS',
      lastTestedAt: baseTs - 60_000,
      createdAt: now,
      updatedAt: now,
    },
  ];

  return {
    projects,
    pipelines,
    inputSets,
    connectors,
    services,
    environments,
    infrastructures,
    executions,
    approvals,
    logs,
    stoIssues,
    auditTrail: [],
  };
}

export function createMockHarnessRouter() {
  const router = new Hono();
  let state = createInitialMockHarnessState();

  const resolveAuth = (
    c: Context,
  ): { ok: true; authMode: 'cookie-sso' | 'optional-api-token'; actor: string } | { ok: false } => {
    const cookies = parseCookieHeader(c.req.header('cookie'));
    if (cookies[MOCK_HARNESS_SESSION_COOKIE] === MOCK_HARNESS_SESSION_VALUE) {
      return { ok: true, authMode: 'cookie-sso', actor: 'alex.chen@corp.internal' };
    }
    const apiKey = c.req.header('x-api-key')?.trim();
    if (apiKey && apiKey === MOCK_HARNESS_OPTIONAL_API_TOKEN) {
      return { ok: true, authMode: 'optional-api-token', actor: 'temp-rest-token-client' };
    }
    return { ok: false };
  };

  // --- SSO Session Bootstrap (sets same-origin HttpOnly Cookie automatically) ---
  router.post('/auth/login', (c) => {
    c.header(
      'Set-Cookie',
      `${MOCK_HARNESS_SESSION_COOKIE}=${MOCK_HARNESS_SESSION_VALUE}; Path=/; HttpOnly; SameSite=Lax`,
    );
    return c.json({
      status: 'SUCCESS',
      data: {
        authenticated: true,
        actor: 'alex.chen@corp.internal',
        accountIdentifier: MOCK_HARNESS_ACCOUNT_ID,
        orgIdentifier: MOCK_HARNESS_ORG_ID,
        authMode: 'cookie-sso',
      },
    });
  });

  router.get('/auth/session', (c) => {
    const auth = resolveAuth(c);
    if (!auth.ok) {
      return c.json({ status: 'ERROR', authenticated: false }, 401);
    }
    return c.json({
      status: 'SUCCESS',
      authenticated: true,
      actor: auth.actor,
      authMode: auth.authMode,
      accountIdentifier: MOCK_HARNESS_ACCOUNT_ID,
      orgIdentifier: MOCK_HARNESS_ORG_ID,
    });
  });

  // --- Admin State & Reset for Automated Testing ---
  router.get('/mock-admin/state', (c) => {
    return c.json({
      accountIdentifier: MOCK_HARNESS_ACCOUNT_ID,
      orgIdentifier: MOCK_HARNESS_ORG_ID,
      projects: state.projects,
      pipelinesCount: state.pipelines.length,
      connectors: state.connectors,
      services: state.services,
      environments: state.environments,
      infrastructures: state.infrastructures,
      executionsCount: state.executions.size,
      approvals: Array.from(state.approvals.values()),
      auditTrail: state.auditTrail,
    });
  });

  router.post('/mock-admin/reset', (c) => {
    state = createInitialMockHarnessState();
    return c.json({ status: 'SUCCESS', reset: true });
  });

  // Require Cookie SSO or optional x-api-key on all Harness NextGen gateway APIs
  router.use('/ng/*', async (c, next) => {
    const auth = resolveAuth(c);
    if (!auth.ok) {
      return c.json(
        {
          status: 'ERROR',
          code: 'UNAUTHORIZED',
          message:
            'Harness SSO session cookie (or optional x-api-key) required. Visit Mock Harness UI or POST /gateway/auth/login first.',
        },
        401,
      );
    }
    return next();
  });

  router.use('/pipeline/*', async (c, next) => {
    const auth = resolveAuth(c);
    if (!auth.ok) {
      return c.json(
        {
          status: 'ERROR',
          code: 'UNAUTHORIZED',
          message:
            'Harness SSO session cookie (or optional x-api-key) required. Visit Mock Harness UI or POST /gateway/auth/login first.',
        },
        401,
      );
    }
    return next();
  });

  router.use('/log-service/*', async (c, next) => {
    const auth = resolveAuth(c);
    if (!auth.ok) {
      return c.json({ status: 'ERROR', code: 'UNAUTHORIZED' }, 401);
    }
    return next();
  });

  router.use('/sto/*', async (c, next) => {
    const auth = resolveAuth(c);
    if (!auth.ok) {
      return c.json({ status: 'ERROR', code: 'UNAUTHORIZED' }, 401);
    }
    return next();
  });

  // --- NG Platform Entities (Projects / Connectors / SAT API Keys & Tokens / Services / Environments / Infrastructures / Approvals) ---
  router.get('/ng/api/projects', (c) => {
    return c.json({
      status: 'SUCCESS',
      data: { content: state.projects.map((project) => ({ project })) },
    });
  });

  // Official Harness NextGen Service Account API Key & Token creation endpoints
  router.post('/ng/api/apikey', async (c) => {
    const auth = resolveAuth(c);
    if (!auth.ok) return c.json({ status: 'ERROR', code: 'UNAUTHORIZED' }, 401);
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      return c.json({ status: 'ERROR', message: 'Invalid JSON payload' }, 400);
    }
    const identifier = typeof body.identifier === 'string' ? body.identifier.trim() : '';
    const parentId = typeof body.parentId === 'string' ? body.parentId.trim() : '';
    if (!identifier || !parentId) {
      return c.json({ status: 'ERROR', message: 'identifier and parentId are required' }, 400);
    }
    return c.json({
      status: 'SUCCESS',
      data: {
        identifier,
        name: typeof body.name === 'string' ? body.name : identifier,
        parentId,
        apikeyType: 'SERVICE_ACCOUNT',
        accountIdentifier: MOCK_HARNESS_ACCOUNT_ID,
      },
    });
  });

  router.post('/ng/api/token', async (c) => {
    const auth = resolveAuth(c);
    if (!auth.ok) return c.json({ status: 'ERROR', code: 'UNAUTHORIZED' }, 401);
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      return c.json({ status: 'ERROR', message: 'Invalid JSON payload' }, 400);
    }
    const identifier = typeof body.identifier === 'string' ? body.identifier.trim() : '';
    const apikeyId = typeof body.apikeyId === 'string' ? body.apikeyId.trim() : '';
    const parentId = typeof body.parentId === 'string' ? body.parentId.trim() : '';
    if (!identifier || !apikeyId || !parentId) {
      return c.json(
        { status: 'ERROR', message: 'identifier, apikeyId, and parentId are required' },
        400,
      );
    }
    const mintedToken = `sat.${MOCK_HARNESS_ACCOUNT_ID}.${identifier}.${createHash('sha256').update(`${parentId}:${apikeyId}:${identifier}`).digest('hex').slice(0, 24)}`;
    state.auditTrail.unshift({
      id: randomUUID(),
      action: 'sat:mint-token',
      authMode: auth.authMode,
      actor: auth.actor,
      projectIdentifier: typeof body.projectIdentifier === 'string' ? body.projectIdentifier : '*',
      resourceId: `${parentId}/${apikeyId}/${identifier}`,
      timestamp: new Date().toISOString(),
      detail: { validTo: body.validTo ?? null },
    });
    return c.json({ status: 'SUCCESS', data: mintedToken });
  });

  const listConnectorsHandler = async (c: Context) => {
    const projectIdentifier = c.req.query('projectIdentifier');
    const typeFilterQuery = c.req.query('type');
    let filterTypes: string[] = typeFilterQuery ? [typeFilterQuery] : [];
    if (c.req.method === 'POST') {
      try {
        const txt = await c.req.text();
        if (txt.trim()) {
          const parsed = JSON.parse(txt) as { filterTypes?: string[]; types?: string[] };
          if (Array.isArray(parsed.filterTypes)) filterTypes = parsed.filterTypes;
          else if (Array.isArray(parsed.types)) filterTypes = parsed.types;
        }
      } catch {
        return c.json({ status: 'ERROR', message: 'Invalid JSON payload' }, 400);
      }
    }
    const items = state.connectors.filter((conn) => {
      if (projectIdentifier && conn.projectIdentifier !== projectIdentifier) return false;
      if (filterTypes.length > 0 && !filterTypes.includes(conn.type)) return false;
      return true;
    });
    return c.json({
      status: 'SUCCESS',
      data: {
        content: items.map((connector) => ({
          connector,
          status: {
            status: connector.connectivityStatus,
            testedAt: connector.lastTestedAt ?? null,
          },
        })),
      },
    });
  };
  router.get('/ng/api/connectors', listConnectorsHandler);
  router.post('/ng/api/connectors/listV2', listConnectorsHandler);
  router.post('/ng/api/connectors/list', listConnectorsHandler);

  const testConnectorHandler = (c: Context) => {
    const auth = resolveAuth(c);
    if (!auth.ok) return c.json({ status: 'ERROR', code: 'UNAUTHORIZED' }, 401);

    const identifier = c.req.param('identifier') ?? '';
    const projectIdentifier = c.req.query('projectIdentifier');
    const connector = state.connectors.find(
      (x) =>
        x.identifier === identifier &&
        (!projectIdentifier || x.projectIdentifier === projectIdentifier),
    );
    if (!connector) {
      return c.json({ status: 'ERROR', message: `Connector "${identifier}" not found` }, 404);
    }

    const testedAt = Date.now();
    connector.connectivityStatus = 'SUCCESS';
    connector.lastTestedAt = testedAt;
    connector.updatedAt = new Date(testedAt).toISOString();

    state.auditTrail.unshift({
      id: randomUUID(),
      action: 'connector:test-connection',
      authMode: auth.authMode,
      actor: auth.actor,
      projectIdentifier: connector.projectIdentifier,
      resourceId: connector.identifier,
      timestamp: connector.updatedAt,
      detail: { type: connector.type, status: 'SUCCESS' },
    });

    return c.json({
      status: 'SUCCESS',
      data: {
        status: 'SUCCESS',
        errors: [],
        errorSummary: null,
        testedAt,
        delegateId: 'custody-aws-delegate',
      },
    });
  };
  router.post('/ng/api/connectors/testConnection/:identifier', testConnectorHandler);
  router.get('/ng/api/connectors/:identifier/test-connection', testConnectorHandler);

  router.post('/ng/api/connectors', async (c) => {
    const auth = resolveAuth(c);
    if (!auth.ok) return c.json({ status: 'ERROR', code: 'UNAUTHORIZED' }, 401);

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ status: 'ERROR', message: 'Invalid JSON payload' }, 400);
    }
    const parsed = ConnectorPayloadSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ status: 'ERROR', message: parsed.error.message }, 400);
    }
    const connInput = parsed.data.connector;
    if (hasPlaintextSecretInSpec(connInput.spec)) {
      return c.json(
        {
          status: 'ERROR',
          code: 'PLAINTEXT_SECRET_REJECTED',
          message:
            'Connector spec must use Harness secret references (e.g. org.ghe_app_token), never plaintext credentials.',
        },
        400,
      );
    }

    const orgIdentifier =
      connInput.orgIdentifier || c.req.query('orgIdentifier') || MOCK_HARNESS_ORG_ID;
    const projectIdentifier =
      connInput.projectIdentifier || c.req.query('projectIdentifier') || 'app_014_custody_recon';

    if (
      state.connectors.some(
        (x) =>
          x.projectIdentifier === projectIdentifier && x.identifier === connInput.identifier,
      )
    ) {
      return c.json(
        {
          status: 'ERROR',
          code: 'DUPLICATE_CONNECTOR',
          message: `Connector "${connInput.identifier}" already exists in project "${projectIdentifier}"`,
        },
        409,
      );
    }

    const timestamp = new Date().toISOString();
    const created: MockHarnessConnector = {
      identifier: connInput.identifier,
      name: connInput.name,
      description: connInput.description,
      orgIdentifier,
      projectIdentifier,
      type: connInput.type,
      spec: connInput.spec,
      tags: connInput.tags,
      connectivityStatus: 'UNVERIFIED',
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    state.connectors.push(created);

    state.auditTrail.unshift({
      id: randomUUID(),
      action: 'connector:create',
      authMode: auth.authMode,
      actor: auth.actor,
      projectIdentifier,
      resourceId: created.identifier,
      timestamp,
      detail: { type: created.type },
    });

    return c.json({ status: 'SUCCESS', data: { connector: created } }, 200);
  });

  router.put('/ng/api/connectors', async (c) => {
    const auth = resolveAuth(c);
    if (!auth.ok) return c.json({ status: 'ERROR', code: 'UNAUTHORIZED' }, 401);

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ status: 'ERROR', message: 'Invalid JSON payload' }, 400);
    }
    const parsed = ConnectorPayloadSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ status: 'ERROR', message: parsed.error.message }, 400);
    }
    const connInput = parsed.data.connector;
    if (hasPlaintextSecretInSpec(connInput.spec)) {
      return c.json(
        {
          status: 'ERROR',
          code: 'PLAINTEXT_SECRET_REJECTED',
          message: 'Connector spec must use Harness secret references, never plaintext credentials.',
        },
        400,
      );
    }
    const projectIdentifier =
      connInput.projectIdentifier || c.req.query('projectIdentifier') || 'app_014_custody_recon';
    const existing = state.connectors.find(
      (x) => x.projectIdentifier === projectIdentifier && x.identifier === connInput.identifier,
    );
    if (!existing) {
      return c.json(
        { status: 'ERROR', message: `Connector "${connInput.identifier}" not found` },
        404,
      );
    }

    existing.name = connInput.name;
    existing.description = connInput.description;
    existing.type = connInput.type;
    existing.spec = connInput.spec;
    existing.tags = connInput.tags;
    existing.updatedAt = new Date().toISOString();

    state.auditTrail.unshift({
      id: randomUUID(),
      action: 'connector:update',
      authMode: auth.authMode,
      actor: auth.actor,
      projectIdentifier,
      resourceId: existing.identifier,
      timestamp: existing.updatedAt,
      detail: { type: existing.type },
    });

    return c.json({ status: 'SUCCESS', data: { connector: existing } }, 200);
  });

  router.get('/ng/api/services', (c) => {
    const projectIdentifier = c.req.query('projectIdentifier');
    const items = projectIdentifier
      ? state.services.filter((s) => s.projectIdentifier === projectIdentifier)
      : state.services;
    return c.json({ status: 'SUCCESS', data: { content: items.map((service) => ({ service })) } });
  });

  router.get('/ng/api/environments', (c) => {
    const projectIdentifier = c.req.query('projectIdentifier');
    const items = projectIdentifier
      ? state.environments.filter((e) => e.projectIdentifier === projectIdentifier)
      : state.environments;
    return c.json({
      status: 'SUCCESS',
      data: { content: items.map((environment) => ({ environment })) },
    });
  });

  router.get('/ng/api/infrastructures', (c) => {
    const projectIdentifier = c.req.query('projectIdentifier');
    const environmentIdentifier = c.req.query('environmentIdentifier');
    const items = state.infrastructures.filter((infra) => {
      if (projectIdentifier && infra.projectIdentifier !== projectIdentifier) return false;
      if (environmentIdentifier && infra.environmentRef !== environmentIdentifier) return false;
      return true;
    });
    return c.json({
      status: 'SUCCESS',
      data: { content: items.map((infrastructure) => ({ infrastructure })) },
    });
  });

  router.get('/ng/api/approvals', (c) => {
    const projectIdentifier = c.req.query('projectIdentifier');
    const items = Array.from(state.approvals.values()).filter((a) =>
      projectIdentifier ? a.projectIdentifier === projectIdentifier : true,
    );
    return c.json({ status: 'SUCCESS', data: { content: items } });
  });

  router.post('/ng/api/approvals/approval-instance/:approvalId', async (c) => {
    const auth = resolveAuth(c);
    if (!auth.ok) return c.json({ status: 'ERROR', code: 'UNAUTHORIZED' }, 401);

    const approvalId = c.req.param('approvalId');
    const record = state.approvals.get(approvalId);
    if (!record) {
      return c.json({ status: 'ERROR', message: `Approval "${approvalId}" not found` }, 404);
    }

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ status: 'ERROR', message: 'Invalid JSON payload' }, 400);
    }
    const parsed = ApprovalActionSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ status: 'ERROR', message: parsed.error.message }, 400);
    }

    const decidedAt = new Date().toISOString();
    const commentText = parsed.data.comments ?? parsed.data.comment ?? '';
    record.status = parsed.data.action === 'Approve' ? 'Approved' : 'Rejected';
    record.approver = parsed.data.approver || auth.actor;
    record.comment = commentText;
    record.releaseEvidenceId = parsed.data.releaseEvidenceId;
    record.decidedAt = decidedAt;

    const exec = state.executions.get(record.planExecutionId);
    if (exec) {
      const nextStatus = parsed.data.action === 'Approve' ? 'Success' : 'Rejected';
      exec.status = nextStatus;
      exec.endTs = Date.now();
      const node = exec.nodeMap[record.nodeUuid];
      if (node) {
        node.status = nextStatus;
        node.endTs = Date.now();
        node.outcomes = {
          ...(node.outcomes ?? {}),
          approval: {
            approvalId,
            status: record.status,
            approver: record.approver,
            comment: record.comment,
            releaseEvidenceId: record.releaseEvidenceId,
            candidateArtifactSha256: record.artifactSha256,
            decidedAt,
          },
        };
      }
      if (node?.parentStageUuid && exec.nodeMap[node.parentStageUuid]) {
        exec.nodeMap[node.parentStageUuid]!.status = nextStatus;
        exec.nodeMap[node.parentStageUuid]!.endTs = Date.now();
      }
      if (node?.parentStageUuid && exec.layoutNodeMap[node.parentStageUuid]) {
        exec.layoutNodeMap[node.parentStageUuid]!.status = nextStatus;
      }
    }

    state.auditTrail.unshift({
      id: randomUUID(),
      action: `approval:${parsed.data.action.toLowerCase()}`,
      authMode: auth.authMode,
      actor: record.approver,
      projectIdentifier: record.projectIdentifier,
      resourceId: approvalId,
      timestamp: decidedAt,
      detail: {
        planExecutionId: record.planExecutionId,
        artifactSha256: record.artifactSha256,
        releaseEvidenceId: record.releaseEvidenceId ?? null,
        comment: commentText,
      },
    });

    return c.json({ status: 'SUCCESS', data: record });
  });

  // --- Pipeline CRUD & Import From Git ---
  const listPipelinesHandler = (c: Context) => {
    const projectIdentifier = c.req.query('projectIdentifier');
    const items = projectIdentifier
      ? state.pipelines.filter((p) => p.projectIdentifier === projectIdentifier)
      : state.pipelines;
    return c.json({
      status: 'SUCCESS',
      data: {
        content: items.map((p) => ({
          identifier: p.identifier,
          name: p.name,
          orgIdentifier: p.orgIdentifier,
          projectIdentifier: p.projectIdentifier,
          storeType: p.storeType,
          gitDetails: p.gitDetails,
          tags: p.tags,
          updatedAt: p.updatedAt,
        })),
      },
    });
  };
  router.get('/pipeline/api/pipelines/list', listPipelinesHandler);
  router.post('/pipeline/api/pipelines/list', listPipelinesHandler);

  router.get('/pipeline/api/pipelines/:pipelineId', (c) => {
    const pipelineId = c.req.param('pipelineId');
    const projectIdentifier = c.req.query('projectIdentifier');
    const found = state.pipelines.find(
      (p) =>
        p.identifier === pipelineId &&
        (!projectIdentifier || p.projectIdentifier === projectIdentifier),
    );
    if (!found) {
      return c.json({ status: 'ERROR', message: `Pipeline "${pipelineId}" not found` }, 404);
    }
    return c.json({
      status: 'SUCCESS',
      data: {
        yamlPipeline: found.yaml,
        pipelineData: found,
        gitDetails: found.gitDetails,
        storeType: found.storeType,
      },
    });
  });

  router.post('/pipeline/api/pipelines/import', async (c) => {
    const auth = resolveAuth(c);
    if (!auth.ok) return c.json({ status: 'ERROR', code: 'UNAUTHORIZED' }, 401);

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ status: 'ERROR', message: 'Invalid JSON payload' }, 400);
    }

    const parsed = ImportPipelineSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ status: 'ERROR', message: parsed.error.message }, 400);
    }

    const payload = parsed.data.pipeline ?? {
      identifier: parsed.data.identifier!,
      name: parsed.data.name!,
      gitDetails: parsed.data.gitDetails!,
    };
    const orgIdentifier =
      payload.orgIdentifier || c.req.query('orgIdentifier') || MOCK_HARNESS_ORG_ID;
    const projectIdentifier =
      payload.projectIdentifier || c.req.query('projectIdentifier') || 'app_014_custody_recon';

    const existing = state.pipelines.find(
      (p) => p.projectIdentifier === projectIdentifier && p.identifier === payload.identifier,
    );
    if (existing) {
      return c.json(
        {
          status: 'ERROR',
          code: 'DUPLICATE_PIPELINE',
          message: `Pipeline "${payload.identifier}" already imported in project "${projectIdentifier}"`,
        },
        409,
      );
    }

    const project = state.projects.find((p) => p.identifier === projectIdentifier);
    const appId = project?.appId ?? projectIdentifier.toUpperCase();
    const slug = payload.identifier.replace(/_/g, '-');
    const timestamp = new Date().toISOString();

    const imported: MockHarnessPipeline = {
      identifier: payload.identifier,
      name: payload.name,
      orgIdentifier,
      projectIdentifier,
      storeType: 'REMOTE',
      gitDetails: {
        connectorRef: payload.gitDetails.connectorRef,
        repoName: payload.gitDetails.repoName,
        branchName: payload.gitDetails.branchName,
        filePath: payload.gitDetails.filePath,
        fileStoreType: 'GIT',
      },
      yaml: buildStandardPipelineYaml(
        appId,
        slug,
        projectIdentifier,
        payload.identifier,
        payload.name,
      ),
      tags: { appId, importedFromGit: 'true' },
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    state.pipelines.push(imported);
    state.auditTrail.unshift({
      id: randomUUID(),
      action: 'pipeline:import-from-git',
      authMode: auth.authMode,
      actor: auth.actor,
      projectIdentifier,
      resourceId: imported.identifier,
      timestamp,
      detail: { gitDetails: imported.gitDetails },
    });

    return c.json(
      {
        status: 'SUCCESS',
        data: {
          identifier: imported.identifier,
          name: imported.name,
          orgIdentifier: imported.orgIdentifier,
          projectIdentifier: imported.projectIdentifier,
          storeType: imported.storeType,
          gitDetails: imported.gitDetails,
        },
      },
      200,
    );
  });

  router.get('/pipeline/api/inputSets', (c) => {
    const projectIdentifier = c.req.query('projectIdentifier');
    const pipelineIdentifier = c.req.query('pipelineIdentifier');
    const items = state.inputSets.filter((is) => {
      if (projectIdentifier && is.projectIdentifier !== projectIdentifier) return false;
      if (pipelineIdentifier && is.pipelineIdentifier !== pipelineIdentifier) return false;
      return true;
    });
    return c.json({ status: 'SUCCESS', data: { content: items } });
  });

  // --- Pre-Flight Runtime Input Schema Discovery (POST /pipeline/api/inputSets/template) ---
  router.post('/pipeline/api/inputSets/template', async (c) => {
    const auth = resolveAuth(c);
    if (!auth.ok) return c.json({ status: 'ERROR', code: 'UNAUTHORIZED' }, 401);

    const projectIdentifier = c.req.query('projectIdentifier') || 'app_012_nav_valuation';
    const pipelineIdentifier = c.req.query('pipelineIdentifier') || '';
    const pipeline = state.pipelines.find(
      (p) => p.identifier === pipelineIdentifier && p.projectIdentifier === projectIdentifier,
    );
    if (!pipeline) {
      return c.json(
        {
          status: 'ERROR',
          message: `Pipeline "${pipelineIdentifier}" not found in project "${projectIdentifier}"`,
        },
        404,
      );
    }

    let body: unknown = {};
    try {
      const txt = await c.req.text();
      body = txt.trim() ? JSON.parse(txt) : {};
    } catch {
      return c.json({ status: 'ERROR', message: 'Invalid JSON payload' }, 400);
    }
    const parsed = InputSetTemplateSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ status: 'ERROR', message: parsed.error.message }, 400);
    }
    const requestedStages = parsed.data.stageIdentifiers ?? [];

    let inputSetTemplateYaml: string;
    let availableStages: string[];
    if (pipelineIdentifier === 'ss_onboard_app_infra') {
      availableStages = ['provision_entities'];
      inputSetTemplateYaml = `pipeline:
  identifier: ${pipelineIdentifier}
  variables:
    - name: targetProjectIdentifier
      type: String
      value: <+input>
    - name: appId
      type: String
      value: <+input>
    - name: serviceIdentifier
      type: String
      value: <+input>
    - name: deploymentType
      type: String
      value: <+input>.default(ECS).allowedValues(ECS,SSH)
    - name: environments
      type: String
      value: <+input>.default(dev,uat,prod)
`;
    } else {
      availableStages = ['build_and_scan', 'deploy_uat', 'prod_approval'];
      const activeStages =
        requestedStages.length > 0
          ? availableStages.filter((s) => requestedStages.includes(s))
          : availableStages;
      const stageBlocks: string[] = [];
      if (activeStages.includes('build_and_scan')) {
        stageBlocks.push(`    - stage:
        identifier: build_and_scan
        type: CI
        spec:
          execution:
            steps:
              - step:
                  identifier: artifactory_publish
                  type: Run
                  spec:
                    envVariables:
                      RELEASE_TAG: <+input>.default(snapshot)`);
      }
      if (activeStages.includes('deploy_uat')) {
        stageBlocks.push(`    - stage:
        identifier: deploy_uat
        type: Deployment
        spec:
          service:
            serviceRef: <+input>
          environment:
            environmentRef: <+input>.default(uat).allowedValues(dev,uat)`);
      }
      if (activeStages.includes('prod_approval')) {
        stageBlocks.push(`    - stage:
        identifier: prod_approval
        type: Approval
        spec:
          execution:
            steps:
              - step:
                  identifier: cab_prod_approval
                  type: HarnessApproval`);
      }
      inputSetTemplateYaml = `pipeline:
  identifier: ${pipelineIdentifier}
  properties:
    ci:
      codebase:
        build:
          type: branch
          spec:
            branch: <+input>.default(${pipeline.gitDetails?.branchName ?? 'develop'})
  stages:
${stageBlocks.join('\n')}
`;
    }

    return c.json({
      status: 'SUCCESS',
      data: {
        inputSetTemplateYaml,
        availableStages,
        selectedStages: requestedStages.length > 0 ? requestedStages : availableStages,
      },
    });
  });

  // --- Merge Multiple GitHub Input Sets (POST /pipeline/api/inputSets/merge) ---
  router.post('/pipeline/api/inputSets/merge', async (c) => {
    const auth = resolveAuth(c);
    if (!auth.ok) return c.json({ status: 'ERROR', code: 'UNAUTHORIZED' }, 401);

    const projectIdentifier = c.req.query('projectIdentifier') || 'app_012_nav_valuation';
    const pipelineIdentifier = c.req.query('pipelineIdentifier') || '';

    let body: unknown = {};
    try {
      const txt = await c.req.text();
      body = txt.trim() ? JSON.parse(txt) : {};
    } catch {
      return c.json({ status: 'ERROR', message: 'Invalid JSON payload' }, 400);
    }
    const parsed = InputSetMergeSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ status: 'ERROR', message: parsed.error.message }, 400);
    }
    const refs = parsed.data.inputSetIdentifiers ?? parsed.data.inputSetReferences ?? [];
    const matched = refs
      .map((ref) =>
        state.inputSets.find(
          (is) =>
            is.identifier === ref &&
            is.projectIdentifier === projectIdentifier &&
            (!pipelineIdentifier || is.pipelineIdentifier === pipelineIdentifier),
        ),
      )
      .filter((x): x is MockHarnessInputSet => Boolean(x));

    if (refs.length > 0 && matched.length !== refs.length) {
      const foundIds = new Set(matched.map((m) => m.identifier));
      const missing = refs.filter((r) => !foundIds.has(r));
      return c.json(
        { status: 'ERROR', message: `InputSet(s) not found: ${missing.join(', ')}` },
        404,
      );
    }

    const mergedInputSetYaml = matched
      .map((m) => `# Merged from GitHub InputSet ${m.identifier} (${m.gitDetails.filePath})\n${m.yaml.trim()}`)
      .join('\n---\n');

    return c.json({
      status: 'SUCCESS',
      data: {
        mergedInputSetYaml,
        inputSetReferences: matched.map((m) => m.identifier),
        isErrorResponse: false,
      },
    });
  });

  // --- Interrupt / Abort Running Execution (PUT /pipeline/api/pipeline/execute/interrupt/:planExecutionId) ---
  router.put('/pipeline/api/pipeline/execute/interrupt/:planExecutionId', (c) => {
    const auth = resolveAuth(c);
    if (!auth.ok) return c.json({ status: 'ERROR', code: 'UNAUTHORIZED' }, 401);

    const planExecutionId = c.req.param('planExecutionId');
    const interruptType = c.req.query('interruptType') || 'AbortAll';
    const exec = state.executions.get(planExecutionId);
    if (!exec) {
      return c.json({ status: 'ERROR', message: `Execution "${planExecutionId}" not found` }, 404);
    }

    const nowTs = Date.now();
    const nextStatus: MockHarnessExecution['status'] =
      interruptType === 'Pause'
        ? 'Paused'
        : interruptType === 'Resume'
          ? 'Running'
          : 'Aborted';
    exec.status = nextStatus;
    exec.remainingRunningPolls = 0;
    if (nextStatus === 'Aborted') {
      exec.endTs = nowTs;
    }
    for (const node of Object.values(exec.nodeMap)) {
      if (node.status === 'Running' || node.status === 'Paused') {
        node.status = nextStatus;
        if (nextStatus === 'Aborted') node.endTs = nowTs;
      }
    }
    for (const ln of Object.values(exec.layoutNodeMap)) {
      if (ln.status === 'Running' || ln.status === 'Paused') {
        ln.status = nextStatus;
      }
    }

    state.auditTrail.unshift({
      id: randomUUID(),
      action: `pipeline:interrupt:${interruptType}`,
      authMode: auth.authMode,
      actor: auth.actor,
      projectIdentifier: exec.projectIdentifier,
      resourceId: planExecutionId,
      timestamp: new Date(nowTs).toISOString(),
      detail: { interruptType, nextStatus },
    });

    return c.json({
      status: 'SUCCESS',
      data: {
        planExecutionId,
        interruptType,
        status: nextStatus,
      },
    });
  });

  // --- Retry Failed Stage / Rerun Pipeline (POST /pipeline/api/pipeline/execute/retry/:pipelineId) ---
  router.post('/pipeline/api/pipeline/execute/retry/:pipelineId', async (c) => {
    const auth = resolveAuth(c);
    if (!auth.ok) return c.json({ status: 'ERROR', code: 'UNAUTHORIZED' }, 401);

    const pipelineId = c.req.param('pipelineId');
    const projectIdentifier = c.req.query('projectIdentifier') || 'app_012_nav_valuation';
    const orgIdentifier = c.req.query('orgIdentifier') || MOCK_HARNESS_ORG_ID;
    const sourceExecId = c.req.query('planExecutionId') || '';
    const runAllStages = c.req.query('runAllStages') === 'true';
    const retryStagesParam = c.req.query('retryStages') || '';

    const sourceExec = state.executions.get(sourceExecId);
    if (!sourceExec) {
      return c.json(
        { status: 'ERROR', message: `Source execution "${sourceExecId}" not found for retry` },
        404,
      );
    }

    const explicitStages = retryStagesParam
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const failedStages = Object.values(sourceExec.nodeMap)
      .filter((n) => n.stepType === 'Stage' && (n.status === 'Failed' || n.status === 'Aborted'))
      .map((n) => n.identifier);
    const retriedStages = runAllStages
      ? Object.values(sourceExec.nodeMap)
          .filter((n) => n.stepType === 'Stage')
          .map((n) => n.identifier)
      : explicitStages.length > 0
        ? explicitStages
        : failedStages.length > 0
          ? failedStages
          : ['build_and_scan'];

    const newExecId = `exec_${pipelineId}_retry_${randomUUID().slice(0, 8)}`;
    const runSequence = state.executions.size + 40;
    const nowTs = Date.now();
    const digestHex = createHash('sha256')
      .update(`${projectIdentifier}:${pipelineId}:retry:${sourceExecId}:${runSequence}`)
      .digest('hex');
    const artifactSha256 = `sha256:${digestHex}`;
    const logKey = makeLogBaseKey(
      projectIdentifier,
      pipelineId,
      runSequence,
      retriedStages[0] ?? 'build_and_scan',
      'retry_step',
    );
    state.logs.set(
      logKey,
      [
        `{"level":"INFO","pos":0,"out":"[retry] Retried stages=[${retriedStages.join(',')}] from ${sourceExecId} (runAllStages=${runAllStages})\\n"}`,
        `{"level":"INFO","pos":1,"out":"[artifactory] Pushed verified digest ${artifactSha256}\\n"}`,
      ].join('\n'),
    );

    const layoutNodeMap: MockHarnessExecution['layoutNodeMap'] = {};
    const nodeMap: Record<string, MockHarnessGraphNode> = {};
    for (const stageId of retriedStages) {
      const stageUuid = `stage_retry_${stageId}`;
      const stepUuid = `step_retry_${stageId}`;
      layoutNodeMap[stageUuid] = {
        nodeUuid: stageUuid,
        nodeType: 'Stage',
        nodeGroup: stageId.includes('deploy') ? 'CD' : 'CI',
        name: `Retried Stage · ${stageId}`,
        status: 'Success',
      };
      nodeMap[stageUuid] = {
        uuid: stageUuid,
        identifier: stageId,
        name: `Retried Stage · ${stageId}`,
        stepType: 'Stage',
        nodeGroup: stageId.includes('deploy') ? 'CD' : 'CI',
        status: 'Success',
        baseFqn: `pipeline.stages.${stageId}`,
        startTs: nowTs,
        endTs: nowTs + 1500,
      };
      nodeMap[stepUuid] = {
        uuid: stepUuid,
        identifier: `${stageId}_retry_exec`,
        name: `Retried Execution (${stageId})`,
        stepType: 'Run',
        status: 'Success',
        baseFqn: `pipeline.stages.${stageId}.spec.execution.steps.${stageId}_retry_exec`,
        parentStageUuid: stageUuid,
        startTs: nowTs,
        endTs: nowTs + 1500,
        logBaseKey: logKey,
        outcomes: {
          output: {
            outputVariables: {
              RETRIED_FROM: sourceExecId,
              ARTIFACT_SHA256: artifactSha256,
              ARTIFACT_VERSION: `2.4.${runSequence}-retry`,
              VERACODE_POLICY_STATUS: 'PASS',
              BLACKDUCK_POLICY_STATUS: 'PASS',
            },
          },
        },
      };
    }

    state.executions.set(newExecId, {
      planExecutionId: newExecId,
      accountIdentifier: MOCK_HARNESS_ACCOUNT_ID,
      orgIdentifier,
      projectIdentifier,
      pipelineIdentifier: pipelineId,
      pipelineName: sourceExec.pipelineName,
      runSequence,
      status: 'Success',
      branch: sourceExec.branch,
      startedBy: auth.actor,
      startTs: nowTs,
      endTs: nowTs + 1500,
      runtimeInputYaml: sourceExec.runtimeInputYaml,
      selectedStages: retriedStages,
      retriedFromExecutionId: sourceExecId,
      layoutNodeMap,
      nodeMap,
    });

    state.auditTrail.unshift({
      id: randomUUID(),
      action: 'pipeline:retry',
      authMode: auth.authMode,
      actor: auth.actor,
      projectIdentifier,
      resourceId: newExecId,
      timestamp: new Date(nowTs).toISOString(),
      detail: { sourceExecId, retriedStages, runAllStages },
    });

    return c.json({
      status: 'SUCCESS',
      data: {
        planExecution: {
          uuid: newExecId,
          status: 'Success',
          pipelineIdentifier: pipelineId,
          projectIdentifier,
          orgIdentifier,
          retriedFromExecutionId: sourceExecId,
          retriedStages,
        },
      },
    });
  });

  // --- Execute Pipeline (supports runtime YAML, InputSetList, selective stages, ?branch=, and live poll simulation!) ---
  const executePipelineHandler = async (c: Context) => {
    const auth = resolveAuth(c);
    if (!auth.ok) return c.json({ status: 'ERROR', code: 'UNAUTHORIZED' }, 401);

    const pipelineId = c.req.param('pipelineId') ?? '';
    const projectIdentifier = c.req.query('projectIdentifier') || 'app_012_nav_valuation';
    const orgIdentifier = c.req.query('orgIdentifier') || MOCK_HARNESS_ORG_ID;
    const queryBranch = c.req.query('branch');

    const pipeline = state.pipelines.find(
      (p) => p.identifier === pipelineId && p.projectIdentifier === projectIdentifier,
    );
    if (!pipeline) {
      return c.json(
        {
          status: 'ERROR',
          message: `Pipeline "${pipelineId}" not found in project "${projectIdentifier}"`,
        },
        404,
      );
    }

    let rawBody: unknown = {};
    try {
      const text = await c.req.text();
      rawBody = text.trim() ? JSON.parse(text) : {};
    } catch {
      return c.json({ status: 'ERROR', message: 'Invalid JSON payload' }, 400);
    }
    const parsed = ExecutePipelineSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ status: 'ERROR', message: parsed.error.message }, 400);
    }

    const effectiveRuntimeYaml = parsed.data.runtimeInputYaml ?? parsed.data.inputs_yaml;
    const inputSetRefs = parsed.data.inputSetReferences ?? [];
    const selectedStages = parsed.data.stageIdentifiers ?? [];

    // Resolve any referenced GitHub Input Sets so their branch/scalars take effect
    let inputSetBranch: string | undefined;
    const inputSetYamlParts: string[] = [];
    for (const ref of inputSetRefs) {
      const found = state.inputSets.find(
        (is) =>
          is.identifier === ref &&
          is.projectIdentifier === projectIdentifier &&
          is.pipelineIdentifier === pipelineId,
      );
      if (!found) {
        return c.json(
          { status: 'ERROR', message: `InputSet "${ref}" not found for pipeline "${pipelineId}"` },
          404,
        );
      }
      inputSetBranch = inputSetBranch ?? found.gitDetails.branchName;
      inputSetYamlParts.push(found.yaml);
    }

    const yamlVars = {
      ...parseRuntimeYamlScalars(inputSetYamlParts.join('\n')),
      ...parseRuntimeYamlScalars(effectiveRuntimeYaml),
    };
    const mergedInputs: Record<string, string> = {
      ...yamlVars,
      ...Object.fromEntries(
        Object.entries(parsed.data.runtimeInputs ?? {}).map(([k, v]) => [k, String(v)]),
      ),
    };

    const planExecutionId = `exec_${pipelineId}_${randomUUID().slice(0, 8)}`;
    const runSequence = state.executions.size + 40;
    const nowTs = Date.now();
    const nowIso = new Date(nowTs).toISOString();

    // Special behavior: Self-Service Pipeline provisions Service + Environments + Infrastructures!
    if (pipelineId === 'ss_onboard_app_infra') {
      const targetProject =
        mergedInputs.targetProjectIdentifier || 'app_014_custody_recon';
      const targetAppId = mergedInputs.appId || 'APP-014';
      const serviceId =
        mergedInputs.serviceIdentifier ||
        `svc_${targetAppId.toLowerCase().replace(/[^a-z0-9_]/g, '_')}`;
      const deploymentType = mergedInputs.deploymentType === 'SSH' ? 'SSH' : 'ECS';
      const envList = (mergedInputs.environments || 'dev,uat,prod')
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);

      if (
        !state.services.some(
          (s) => s.projectIdentifier === targetProject && s.identifier === serviceId,
        )
      ) {
        state.services.push({
          identifier: serviceId,
          name: `${targetAppId} Service`,
          orgIdentifier,
          projectIdentifier: targetProject,
          storeType: 'INLINE',
          createdBy: 'self-service-pipeline',
          artifactRegistry: `artifactory.aws.corp.internal/custody-docker/${targetAppId.toLowerCase()}`,
          createdAt: nowIso,
        });
      }

      const createdEnvs: string[] = [];
      const createdInfras: string[] = [];
      for (const envId of envList) {
        if (
          !state.environments.some(
            (e) => e.projectIdentifier === targetProject && e.identifier === envId,
          )
        ) {
          state.environments.push({
            identifier: envId,
            name: `AWS ${envId.toUpperCase()} (us-east-1)`,
            orgIdentifier,
            projectIdentifier: targetProject,
            type: envId === 'prod' ? 'Production' : 'PreProduction',
            storeType: 'INLINE',
            createdBy: 'self-service-pipeline',
            createdAt: nowIso,
          });
          createdEnvs.push(envId);
        }
        const infraId = `${deploymentType.toLowerCase()}_${envId}_use1`;
        if (
          !state.infrastructures.some(
            (i) =>
              i.projectIdentifier === targetProject &&
              i.environmentRef === envId &&
              i.identifier === infraId,
          )
        ) {
          state.infrastructures.push({
            identifier: infraId,
            name: `${deploymentType} Target custody-${envId}-use1`,
            orgIdentifier,
            projectIdentifier: targetProject,
            environmentRef: envId,
            deploymentType,
            clusterOrHost: `${deploymentType.toLowerCase()}://custody-${envId}-use1/${serviceId}`,
            storeType: 'INLINE',
            createdBy: 'self-service-pipeline',
            createdAt: nowIso,
          });
          createdInfras.push(infraId);
        }
      }

      const ssLogKey = makeLogBaseKey(
        projectIdentifier,
        pipelineId,
        runSequence,
        'provision_entities',
        'create_entities',
      );
      state.logs.set(
        ssLogKey,
        [
          `{"level":"INFO","pos":0,"out":"[self-service] Target project: ${targetProject} (${targetAppId})\\n"}`,
          `{"level":"INFO","pos":1,"out":"[self-service] Provisioned Service=${serviceId}, Envs=[${envList.join(',')}], Infras=[${createdInfras.join(',')}]\\n"}`,
        ].join('\n'),
      );

      state.executions.set(planExecutionId, {
        planExecutionId,
        accountIdentifier: MOCK_HARNESS_ACCOUNT_ID,
        orgIdentifier,
        projectIdentifier,
        pipelineIdentifier: pipelineId,
        pipelineName: pipeline.name,
        runSequence,
        status: 'Success',
        branch: queryBranch || parsed.data.branch || 'main',
        startedBy: auth.actor,
        startTs: nowTs,
        endTs: nowTs + 1200,
        runtimeInputYaml: effectiveRuntimeYaml,
        selectedStages: selectedStages.length > 0 ? selectedStages : ['provision_entities'],
        notes: parsed.data.notes,
        layoutNodeMap: {
          stage_ss_1: {
            nodeUuid: 'stage_ss_1',
            nodeType: 'Stage',
            nodeGroup: 'Custom',
            name: 'Provision Harness Service Env Infra',
            status: 'Success',
          },
        },
        nodeMap: {
          stage_ss_1: {
            uuid: 'stage_ss_1',
            identifier: 'provision_entities',
            name: 'Provision Harness Service Env Infra',
            stepType: 'Stage',
            nodeGroup: 'Custom',
            status: 'Success',
            baseFqn: 'pipeline.stages.provision_entities',
            startTs: nowTs,
            endTs: nowTs + 1200,
          },
          step_ss_1: {
            uuid: 'step_ss_1',
            identifier: 'create_entities',
            name: 'Create Service Environment and Infrastructure Definitions',
            stepType: 'ShellScript',
            status: 'Success',
            baseFqn: 'pipeline.stages.provision_entities.spec.execution.steps.create_entities',
            parentStageUuid: 'stage_ss_1',
            startTs: nowTs,
            endTs: nowTs + 1200,
            logBaseKey: ssLogKey,
            outcomes: {
              output: {
                outputVariables: {
                  TARGET_PROJECT: targetProject,
                  PROVISIONED_SERVICE: serviceId,
                  PROVISIONED_ENVS: envList.join(','),
                  PROVISIONED_INFRAS: createdInfras.join(','),
                },
              },
            },
          },
        },
      });

      state.auditTrail.unshift({
        id: randomUUID(),
        action: 'pipeline:execute-self-service',
        authMode: auth.authMode,
        actor: auth.actor,
        projectIdentifier: targetProject,
        resourceId: planExecutionId,
        timestamp: nowIso,
        detail: { serviceId, createdEnvs, createdInfras },
      });

      return c.json({
        status: 'SUCCESS',
        data: {
          planExecution: {
            uuid: planExecutionId,
            status: 'Success',
            pipelineIdentifier: pipelineId,
            projectIdentifier,
            orgIdentifier,
          },
          provisioned: {
            projectIdentifier: targetProject,
            serviceIdentifier: serviceId,
            environments: envList,
            infrastructures: createdInfras,
          },
        },
      });
    }

    // Standard App CI/CD pipeline execution (with selective stages & optional async poll simulation)
    const branch = queryBranch || parsed.data.branch || mergedInputs.branch || inputSetBranch || 'develop';
    const digestHex = createHash('sha256')
      .update(`${projectIdentifier}:${pipelineId}:${branch}:${runSequence}`)
      .digest('hex');
    const artifactSha256 = `sha256:${digestHex}`;
    const version = `2.4.${runSequence}`;
    const activeStages = selectedStages.length > 0 ? selectedStages : ['build_and_scan'];
    const remainingPolls = parsed.data.simulatePollsBeforeComplete ?? 0;
    const finalStatus: 'Success' | 'Failed' = parsed.data.simulateFinalStatus ?? 'Success';
    const initialStatus: MockHarnessExecution['status'] =
      remainingPolls > 0 ? 'Running' : finalStatus;

    const layoutNodeMap: MockHarnessExecution['layoutNodeMap'] = {};
    const nodeMap: Record<string, MockHarnessGraphNode> = {};

    if (activeStages.includes('build_and_scan')) {
      const logKey = makeLogBaseKey(
        projectIdentifier,
        pipelineId,
        runSequence,
        'build_and_scan',
        'artifactory_publish',
      );
      state.logs.set(
        logKey,
        [
          `{"level":"INFO","pos":0,"out":"[ci] Built ${pipelineId} from branch=${branch} version=${version} inputSets=[${inputSetRefs.join(',')}]\\n"}`,
          finalStatus === 'Failed'
            ? '{"level":"ERROR","pos":1,"out":"[ci] Simulated test failure during build_and_scan\\n"}'
            : `{"level":"INFO","pos":1,"out":"[artifactory] Pushed digest ${artifactSha256}\\n"}`,
        ].join('\n'),
      );
      layoutNodeMap.stage_ci_new = {
        nodeUuid: 'stage_ci_new',
        nodeType: 'Stage',
        nodeGroup: 'CI',
        name: 'Build, Artifactory & Security Scan',
        status: initialStatus,
      };
      nodeMap.stage_ci_new = {
        uuid: 'stage_ci_new',
        identifier: 'build_and_scan',
        name: 'Build, Artifactory & Security Scan',
        stepType: 'Stage',
        nodeGroup: 'CI',
        status: initialStatus,
        baseFqn: 'pipeline.stages.build_and_scan',
        startTs: nowTs,
        ...(initialStatus !== 'Running' ? { endTs: nowTs + 2500 } : {}),
      };
      nodeMap.step_ci_new = {
        uuid: 'step_ci_new',
        identifier: 'artifactory_publish',
        name: 'Build & Push Artifactory Artifact',
        stepType: 'Run',
        status: initialStatus,
        baseFqn: 'pipeline.stages.build_and_scan.spec.execution.steps.artifactory_publish',
        parentStageUuid: 'stage_ci_new',
        startTs: nowTs,
        ...(initialStatus !== 'Running' ? { endTs: nowTs + 2500 } : {}),
        logBaseKey: logKey,
        ...(initialStatus === 'Failed'
          ? { failureInfo: { message: 'Simulated CI build failure during build_and_scan' } }
          : {}),
        outcomes: {
          output: {
            outputVariables: {
              ARTIFACT_URL: `artifactory.aws.corp.internal/custody-docker/${pipelineId}:${version}`,
              ARTIFACT_VERSION: version,
              ARTIFACT_SHA256: artifactSha256,
              VERACODE_POLICY_STATUS: 'PASS',
              BLACKDUCK_POLICY_STATUS: 'PASS',
            },
          },
        },
      };
    }

    if (activeStages.includes('deploy_uat')) {
      const uatLogKey = makeLogBaseKey(
        projectIdentifier,
        pipelineId,
        runSequence,
        'deploy_uat',
        'ecs_rolling_deploy',
      );
      state.logs.set(
        uatLogKey,
        `{"level":"INFO","pos":0,"out":"[ecs] Deployed ${artifactSha256} to uat (branch=${branch})\\n"}`,
      );
      layoutNodeMap.stage_uat_new = {
        nodeUuid: 'stage_uat_new',
        nodeType: 'Stage',
        nodeGroup: 'CD',
        name: 'Deploy UAT & WP-00 Verification',
        status: initialStatus,
      };
      nodeMap.stage_uat_new = {
        uuid: 'stage_uat_new',
        identifier: 'deploy_uat',
        name: 'Deploy UAT & WP-00 Verification',
        stepType: 'Stage',
        nodeGroup: 'CD',
        status: initialStatus,
        baseFqn: 'pipeline.stages.deploy_uat',
        startTs: nowTs,
        ...(initialStatus !== 'Running' ? { endTs: nowTs + 3000 } : {}),
      };
      nodeMap.step_uat_new = {
        uuid: 'step_uat_new',
        identifier: 'ecs_rolling_deploy',
        name: 'Deploy to UAT ECS Cluster',
        stepType: 'EcsRollingDeploy',
        status: initialStatus,
        baseFqn: 'pipeline.stages.deploy_uat.spec.execution.steps.ecs_rolling_deploy',
        parentStageUuid: 'stage_uat_new',
        startTs: nowTs,
        ...(initialStatus !== 'Running' ? { endTs: nowTs + 3000 } : {}),
        logBaseKey: uatLogKey,
        outcomes: {
          output: {
            outputVariables: {
              DEPLOYED_ENV: mergedInputs.environmentRef || 'uat',
              DEPLOYED_ARTIFACT_SHA256: artifactSha256,
            },
          },
        },
      };
    }

    state.executions.set(planExecutionId, {
      planExecutionId,
      accountIdentifier: MOCK_HARNESS_ACCOUNT_ID,
      orgIdentifier,
      projectIdentifier,
      pipelineIdentifier: pipelineId,
      pipelineName: pipeline.name,
      runSequence,
      status: initialStatus,
      branch,
      startedBy: auth.actor,
      startTs: nowTs,
      ...(initialStatus !== 'Running' ? { endTs: nowTs + 2500 } : {}),
      runtimeInputYaml: effectiveRuntimeYaml,
      selectedStages: activeStages,
      inputSetReferences: inputSetRefs,
      notes: parsed.data.notes,
      remainingRunningPolls: remainingPolls,
      finalStatusAfterPolls: finalStatus,
      layoutNodeMap,
      nodeMap,
    });

    state.auditTrail.unshift({
      id: randomUUID(),
      action: inputSetRefs.length > 0 ? 'pipeline:execute-input-set-list' : 'pipeline:execute',
      authMode: auth.authMode,
      actor: auth.actor,
      projectIdentifier,
      resourceId: planExecutionId,
      timestamp: nowIso,
      detail: { pipelineId, branch, activeStages, inputSetRefs, artifactSha256, initialStatus },
    });

    return c.json({
      status: 'SUCCESS',
      data: {
        planExecution: {
          uuid: planExecutionId,
          status: initialStatus,
          pipelineIdentifier: pipelineId,
          projectIdentifier,
          orgIdentifier,
          selectedStages: activeStages,
          inputSetReferences: inputSetRefs,
        },
      },
    });
  };
  router.post('/pipeline/api/pipeline/execute/:pipelineId/inputSetList', executePipelineHandler);
  router.post('/pipeline/api/pipeline/execute/:pipelineId', executePipelineHandler);

  // --- L1 Summary (Intentionally coarse: NO Artifactory SHA256, NO logBaseKey, NO security scan details!) ---
  const summaryHandler = (c: Context) => {
    const projectIdentifier = c.req.query('projectIdentifier');
    const pipelineIdentifier = c.req.query('pipelineIdentifier');
    const list = Array.from(state.executions.values())
      .filter((e) => {
        if (projectIdentifier && e.projectIdentifier !== projectIdentifier) return false;
        if (pipelineIdentifier && e.pipelineIdentifier !== pipelineIdentifier) return false;
        return true;
      })
      .sort((a, b) => b.startTs - a.startTs);

    return c.json({
      status: 'SUCCESS',
      data: {
        content: list.map((e) => ({
          planExecutionId: e.planExecutionId,
          pipelineIdentifier: e.pipelineIdentifier,
          name: e.pipelineName,
          orgIdentifier: e.orgIdentifier,
          projectIdentifier: e.projectIdentifier,
          runSequence: e.runSequence,
          status: e.status,
          branch: e.branch,
          startedBy: e.startedBy,
          startTs: e.startTs,
          endTs: e.endTs ?? null,
          layoutNodeMap: e.layoutNodeMap,
        })),
      },
    });
  };
  router.get('/pipeline/api/pipelines/execution/summary', summaryHandler);
  router.post('/pipeline/api/pipelines/execution/summary', summaryHandler);

  // --- L2 Execution Graph (v2 + v1 alias) with lazy stageNodeId or renderFullBottomGraph=true ---
  const executionGraphHandler = (c: Context) => {
    const planExecutionId = c.req.param('planExecutionId') ?? '';
    const exec = state.executions.get(planExecutionId);
    if (!exec) {
      return c.json({ status: 'ERROR', message: `Execution "${planExecutionId}" not found` }, 404);
    }

    // Advance simulated live polling state if configured (`simulatePollsBeforeComplete`)
    if (exec.status === 'Running' && typeof exec.remainingRunningPolls === 'number') {
      if (exec.remainingRunningPolls > 0) {
        exec.remainingRunningPolls -= 1;
      }
      if (exec.remainingRunningPolls <= 0) {
        const finalSt = exec.finalStatusAfterPolls ?? 'Success';
        exec.status = finalSt;
        exec.endTs = Date.now();
        for (const node of Object.values(exec.nodeMap)) {
          if (node.status === 'Running') {
            node.status = finalSt;
            node.endTs = exec.endTs;
            if (finalSt === 'Failed' && node.stepType !== 'Stage') {
              node.failureInfo = { message: 'Simulated CI build failure during build_and_scan' };
            }
          }
        }
        for (const ln of Object.values(exec.layoutNodeMap)) {
          if (ln.status === 'Running') {
            ln.status = finalSt;
          }
        }
      }
    }

    const stageNodeId = c.req.query('stageNodeId');
    const renderFull = c.req.query('renderFullBottomGraph') === 'true';

    let filteredNodeMap: Record<string, MockHarnessGraphNode> = {};
    if (stageNodeId) {
      for (const [k, node] of Object.entries(exec.nodeMap)) {
        if (k === stageNodeId || node.parentStageUuid === stageNodeId) {
          filteredNodeMap[k] = node;
        }
      }
    } else if (renderFull) {
      filteredNodeMap = exec.nodeMap;
    } else {
      // Without stageNodeId or renderFullBottomGraph, return stage-level skeleton only (matches real Harness lazy load)
      for (const [k, node] of Object.entries(exec.nodeMap)) {
        if (node.stepType === 'Stage') {
          filteredNodeMap[k] = node;
        }
      }
    }

    return c.json({
      status: 'SUCCESS',
      data: {
        pipelineExecutionSummary: {
          planExecutionId: exec.planExecutionId,
          name: exec.pipelineName,
          pipelineIdentifier: exec.pipelineIdentifier,
          orgIdentifier: exec.orgIdentifier,
          projectIdentifier: exec.projectIdentifier,
          runSequence: exec.runSequence,
          status: exec.status,
          branch: exec.branch,
          startedBy: exec.startedBy,
          startTs: exec.startTs,
          endTs: exec.endTs ?? null,
          selectedStages: exec.selectedStages ?? [],
          inputSetReferences: exec.inputSetReferences ?? [],
          retriedFromExecutionId: exec.retriedFromExecutionId ?? null,
          layoutNodeMap: exec.layoutNodeMap,
          moduleInfo: { ci: {}, cd: {} },
        },
        executionGraph: {
          rootNodeId: Object.keys(exec.layoutNodeMap)[0] ?? null,
          nodeMap: filteredNodeMap,
        },
      },
    });
  };
  router.get('/pipeline/api/pipelines/execution/v2/:planExecutionId', executionGraphHandler);
  router.get('/pipeline/api/pipelines/execution/:planExecutionId', executionGraphHandler);

  // --- L3 Log Service (raw blob GET + async download POST) ---
  router.get('/log-service/blob', (c) => {
    const key = c.req.query('key') || c.req.query('prefix') || '';
    const logContent = state.logs.get(key);
    if (!logContent) {
      return c.json({ status: 'ERROR', message: `Log key "${key}" not found` }, 404);
    }
    return c.text(logContent, 200, { 'Content-Type': 'application/x-ndjson; charset=utf-8' });
  });

  router.post('/log-service/blob/download', (c) => {
    const accountId = c.req.query('accountID') || MOCK_HARNESS_ACCOUNT_ID;
    const prefix = c.req.query('prefix') || '';
    if (!state.logs.has(prefix)) {
      return c.json({ status: 'ERROR', message: `Log prefix "${prefix}" not found` }, 404);
    }
    return c.json({
      status: 'success',
      link: `/gateway/log-service/blob?accountID=${encodeURIComponent(accountId)}&key=${encodeURIComponent(prefix)}`,
    });
  });

  // --- L3 STO Security Issues ---
  router.get('/sto/api/v2/issues', (c) => {
    const execId = c.req.query('pipelineExecutionId');
    const items = execId
      ? state.stoIssues.filter((i) => i.pipelineExecutionId === execId)
      : state.stoIssues;
    return c.json({
      status: 'SUCCESS',
      data: {
        content: items,
        totalElements: items.length,
      },
    });
  });

  router.all('/*', (c) => c.json({ status: 'ERROR', message: 'Mock Harness gateway route not found' }, 404));

  return router;
}

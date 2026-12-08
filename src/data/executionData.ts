import { MIGRATION_WAVES } from './factoryWorkspaceData.ts';

export type OnboardingWave = 'W0' | 'W1' | 'W2';

export type OnboardingChannel = 'GHE API' | 'Harness API' | 'Portal Autofill';

export type OnboardingStepStatus = 'completed' | 'ready' | 'blocked';

export interface OnboardingStep {
  id: string;
  title: string;
  subtitle: string;
  channel: OnboardingChannel;
  portalName?: 'SailPoint' | 'ServiceNow' | 'CyberArk';
  prerequisiteStepId?: string;
  prerequisiteLabel?: string;
  status: OnboardingStepStatus;
  receipt?: string;
  fieldCount?: number;
  recipeSlug: string;
}

export interface OnboardingLogEntry {
  id: string;
  timestamp: string;
  level: 'cmd' | 'ok' | 'info' | 'warn';
  message: string;
}

export interface OnboardingDerivedParams {
  namespace: string;
  costCenter: string;
  iamRole: string;
  gheRepo: string;
  vaultPath: string;
}

export interface OnboardingApp {
  id: string;
  name: string;
  wave: OnboardingWave;
  track: 'As-Is' | 'Modernize';
  cdpPort: number;
  derivedParams: OnboardingDerivedParams;
  steps: OnboardingStep[];
  initialLogs: OnboardingLogEntry[];
}

const configuredOnboardingApps: OnboardingApp[] = [
  {
    id: 'APP-012',
    name: 'nav-valuation-batch',
    wave: 'W1',
    track: 'As-Is',
    cdpPort: 9222,
    derivedParams: {
      namespace: 'custody-nav-val-dev',
      costCenter: 'CC-4412',
      iamRole: 'arn:aws:iam::849102938411:role/custody-nav-val-ecs',
      gheRepo: 'custody-core/nav-valuation-batch',
      vaultPath: 'secret/custody/app-012',
    },
    steps: [
      {
        id: 'ghe',
        title: 'GHE Repo & Branch Protection',
        subtitle: 'Configured develop / release rules & factory-server webhook',
        channel: 'GHE API',
        status: 'completed',
        receipt: 'hook #9941',
        recipeSlug: 'ghe-branch-protect',
      },
      {
        id: 'harness',
        title: 'Harness Service & Dev Env',
        subtitle: 'Provisioned ECS service skeleton & Artifactory connector',
        channel: 'Harness API',
        prerequisiteStepId: 'ghe',
        prerequisiteLabel: 'GHE Repo & Branch Protection completed',
        status: 'completed',
        receipt: 'svc_nav_012',
        recipeSlug: 'harness-ecs-service',
      },
      {
        id: 'sailpoint',
        title: 'SailPoint AWS Role Group',
        subtitle: 'Attach to local SSO browser via Playwright CDP · 4 fields',
        channel: 'Portal Autofill',
        portalName: 'SailPoint',
        prerequisiteStepId: 'harness',
        prerequisiteLabel: 'Harness Service & Dev Env completed',
        status: 'ready',
        fieldCount: 4,
        recipeSlug: 'sailpoint-aws-group',
      },
      {
        id: 'cyberark',
        title: 'CyberArk Safe & Vault Mount',
        subtitle: 'Provision ECS secret mount & dual-control safe · 3 fields',
        channel: 'Portal Autofill',
        portalName: 'CyberArk',
        prerequisiteStepId: 'sailpoint',
        prerequisiteLabel: 'SailPoint AWS Role Group submitted',
        status: 'blocked',
        fieldCount: 3,
        recipeSlug: 'cyberark-safe-mount',
      },
      {
        id: 'servicenow',
        title: 'ServiceNow CMDB & ECS CI',
        subtitle: 'Register AWS ECS cluster CI & change template · 3 fields',
        channel: 'Portal Autofill',
        portalName: 'ServiceNow',
        prerequisiteStepId: 'cyberark',
        prerequisiteLabel: 'CyberArk Safe & Vault Mount submitted',
        status: 'blocked',
        fieldCount: 3,
        recipeSlug: 'servicenow-cmdb-ci',
      },
    ],
    initialLogs: [
      {
        id: 'l-012-1',
        timestamp: '10:14:02',
        level: 'cmd',
        message: 'factory onboard APP-012 --channel portal --portal sailpoint --attach-cdp=9222',
      },
      {
        id: 'l-012-2',
        timestamp: '10:14:03',
        level: 'ok',
        message: 'Reused local Chrome SSO session (m.chen@custody.internal)',
      },
      {
        id: 'l-012-3',
        timestamp: '10:14:03',
        level: 'info',
        message:
          'Loaded recipe sailpoint-aws-group · 4 derived parameters ready for human review & submit.',
      },
    ],
  },
  {
    id: 'APP-014',
    name: 'custody-recon-engine',
    wave: 'W1',
    track: 'As-Is',
    cdpPort: 9222,
    derivedParams: {
      namespace: 'custody-recon-dev',
      costCenter: 'CC-4412',
      iamRole: 'arn:aws:iam::849102938411:role/custody-recon-ecs',
      gheRepo: 'custody-core/custody-recon-engine',
      vaultPath: 'secret/custody/app-014',
    },
    steps: [
      {
        id: 'ghe',
        title: 'GHE Repo & Branch Protection',
        subtitle: 'Configured develop / release rules & factory-server webhook',
        channel: 'GHE API',
        status: 'completed',
        receipt: 'hook #9944',
        recipeSlug: 'ghe-branch-protect',
      },
      {
        id: 'harness',
        title: 'Harness Service & Dev Env',
        subtitle: 'Provisioned ECS service skeleton & Artifactory connector',
        channel: 'Harness API',
        prerequisiteStepId: 'ghe',
        status: 'completed',
        receipt: 'svc_recon_014',
        recipeSlug: 'harness-ecs-service',
      },
      {
        id: 'sailpoint',
        title: 'SailPoint AWS Role Group',
        subtitle: 'Playwright CDP autofill · 4 fields verified by engineer',
        channel: 'Portal Autofill',
        portalName: 'SailPoint',
        prerequisiteStepId: 'harness',
        status: 'completed',
        receipt: 'RITM0841712',
        fieldCount: 4,
        recipeSlug: 'sailpoint-aws-group',
      },
      {
        id: 'cyberark',
        title: 'CyberArk Safe & Vault Mount',
        subtitle: 'Playwright CDP autofill · 3 fields verified by engineer',
        channel: 'Portal Autofill',
        portalName: 'CyberArk',
        prerequisiteStepId: 'sailpoint',
        status: 'completed',
        receipt: 'SAFE-CUS-014',
        fieldCount: 3,
        recipeSlug: 'cyberark-safe-mount',
      },
      {
        id: 'servicenow',
        title: 'ServiceNow CMDB & ECS CI',
        subtitle: 'Playwright CDP autofill · 3 fields verified by engineer',
        channel: 'Portal Autofill',
        portalName: 'ServiceNow',
        prerequisiteStepId: 'cyberark',
        status: 'completed',
        receipt: 'CHG0291408',
        fieldCount: 3,
        recipeSlug: 'servicenow-cmdb-ci',
      },
    ],
    initialLogs: [
      {
        id: 'l-014-1',
        timestamp: '09:42:10',
        level: 'cmd',
        message: 'factory onboard APP-014 --channel all --dry-run',
      },
      {
        id: 'l-014-2',
        timestamp: '09:42:11',
        level: 'info',
        message:
          'Dry-run preview completed locally; no upstream submissions persisted. Live verification remains required before WP-00 baseline.',
      },
    ],
  },
  {
    id: 'APP-019',
    name: 'fx-settlement-feed',
    wave: 'W1',
    track: 'As-Is',
    cdpPort: 9222,
    derivedParams: {
      namespace: 'custody-fx-feed-dev',
      costCenter: 'CC-4418',
      iamRole: 'arn:aws:iam::849102938411:role/custody-fx-feed-ecs',
      gheRepo: 'custody-core/fx-settlement-feed',
      vaultPath: 'secret/custody/app-019',
    },
    steps: [
      {
        id: 'ghe',
        title: 'GHE Repo & Branch Protection',
        subtitle: 'Configured develop / release rules & factory-server webhook',
        channel: 'GHE API',
        status: 'completed',
        receipt: 'hook #9952',
        recipeSlug: 'ghe-branch-protect',
      },
      {
        id: 'harness',
        title: 'Harness Service & Dev Env',
        subtitle: 'Create ECS service definition, dev env & OIDC connector',
        channel: 'Harness API',
        prerequisiteStepId: 'ghe',
        prerequisiteLabel: 'GHE Repo & Branch Protection completed',
        status: 'ready',
        recipeSlug: 'harness-ecs-service',
      },
      {
        id: 'sailpoint',
        title: 'SailPoint AWS Role Group',
        subtitle: 'Attach to local SSO browser via Playwright CDP · 4 fields',
        channel: 'Portal Autofill',
        portalName: 'SailPoint',
        prerequisiteStepId: 'harness',
        prerequisiteLabel: 'Harness Service & Dev Env completed',
        status: 'blocked',
        fieldCount: 4,
        recipeSlug: 'sailpoint-aws-group',
      },
      {
        id: 'cyberark',
        title: 'CyberArk Safe & Vault Mount',
        subtitle: 'Provision ECS secret mount & dual-control safe · 3 fields',
        channel: 'Portal Autofill',
        portalName: 'CyberArk',
        prerequisiteStepId: 'sailpoint',
        prerequisiteLabel: 'SailPoint AWS Role Group submitted',
        status: 'blocked',
        fieldCount: 3,
        recipeSlug: 'cyberark-safe-mount',
      },
      {
        id: 'servicenow',
        title: 'ServiceNow CMDB & ECS CI',
        subtitle: 'Register AWS ECS cluster CI & change template · 3 fields',
        channel: 'Portal Autofill',
        portalName: 'ServiceNow',
        prerequisiteStepId: 'cyberark',
        prerequisiteLabel: 'CyberArk Safe & Vault Mount submitted',
        status: 'blocked',
        fieldCount: 3,
        recipeSlug: 'servicenow-cmdb-ci',
      },
    ],
    initialLogs: [
      {
        id: 'l-019-1',
        timestamp: '10:05:19',
        level: 'cmd',
        message: 'factory onboard APP-019 --channel harness --dry-run',
      },
      {
        id: 'l-019-2',
        timestamp: '10:05:20',
        level: 'info',
        message: 'Next actionable step: Harness Service & Dev Env (Harness API).',
      },
    ],
  },
  {
    id: 'APP-022',
    name: 'reg-reporting-eod',
    wave: 'W1',
    track: 'As-Is',
    cdpPort: 9222,
    derivedParams: {
      namespace: 'custody-reg-eod-dev',
      costCenter: 'CC-4425',
      iamRole: 'arn:aws:iam::849102938411:role/custody-reg-eod-ecs',
      gheRepo: 'custody-reg/reg-reporting-eod',
      vaultPath: 'secret/custody/app-022',
    },
    steps: [
      {
        id: 'ghe',
        title: 'GHE Repo & Branch Protection',
        subtitle: 'Configured develop / release rules & factory-server webhook',
        channel: 'GHE API',
        status: 'completed',
        receipt: 'hook #9960',
        recipeSlug: 'ghe-branch-protect',
      },
      {
        id: 'harness',
        title: 'Harness Service & Dev Env',
        subtitle: 'Provisioned ECS service skeleton & Artifactory connector',
        channel: 'Harness API',
        prerequisiteStepId: 'ghe',
        status: 'completed',
        receipt: 'svc_reg_022',
        recipeSlug: 'harness-ecs-service',
      },
      {
        id: 'sailpoint',
        title: 'SailPoint AWS Role Group',
        subtitle: 'Playwright CDP autofill · 4 fields verified by engineer',
        channel: 'Portal Autofill',
        portalName: 'SailPoint',
        prerequisiteStepId: 'harness',
        status: 'completed',
        receipt: 'RITM0841804',
        fieldCount: 4,
        recipeSlug: 'sailpoint-aws-group',
      },
      {
        id: 'cyberark',
        title: 'CyberArk Safe & Vault Mount',
        subtitle: 'Attach to local SSO browser via Playwright CDP · 3 fields',
        channel: 'Portal Autofill',
        portalName: 'CyberArk',
        prerequisiteStepId: 'sailpoint',
        prerequisiteLabel: 'SailPoint AWS Role Group submitted',
        status: 'ready',
        fieldCount: 3,
        recipeSlug: 'cyberark-safe-mount',
      },
      {
        id: 'servicenow',
        title: 'ServiceNow CMDB & ECS CI',
        subtitle: 'Register AWS ECS cluster CI & change template · 3 fields',
        channel: 'Portal Autofill',
        portalName: 'ServiceNow',
        prerequisiteStepId: 'cyberark',
        prerequisiteLabel: 'CyberArk Safe & Vault Mount submitted',
        status: 'blocked',
        fieldCount: 3,
        recipeSlug: 'servicenow-cmdb-ci',
      },
    ],
    initialLogs: [
      {
        id: 'l-022-1',
        timestamp: '10:11:44',
        level: 'cmd',
        message: 'factory onboard APP-022 --channel portal --portal cyberark --attach-cdp=9222',
      },
      {
        id: 'l-022-2',
        timestamp: '10:11:45',
        level: 'ok',
        message: 'Verified SailPoint ticket RITM0841804 · CyberArk Safe recipe unlocked.',
      },
    ],
  },
  {
    id: 'APP-004',
    name: 'custody-ledger-api',
    wave: 'W0',
    track: 'As-Is',
    cdpPort: 9222,
    derivedParams: {
      namespace: 'custody-ledger-dev',
      costCenter: 'CC-4401',
      iamRole: 'arn:aws:iam::849102938411:role/custody-ledger-ecs',
      gheRepo: 'custody-core/custody-ledger-api',
      vaultPath: 'secret/custody/app-004',
    },
    steps: [
      {
        id: 'ghe',
        title: 'GHE Repo & Branch Protection',
        subtitle: 'Configured develop / release rules & factory-server webhook',
        channel: 'GHE API',
        status: 'completed',
        receipt: 'hook #9810',
        recipeSlug: 'ghe-branch-protect',
      },
      {
        id: 'harness',
        title: 'Harness Service & Dev Env',
        subtitle: 'Provisioned ECS service skeleton & Artifactory connector',
        channel: 'Harness API',
        prerequisiteStepId: 'ghe',
        status: 'completed',
        receipt: 'svc_led_004',
        recipeSlug: 'harness-ecs-service',
      },
      {
        id: 'sailpoint',
        title: 'SailPoint AWS Role Group',
        subtitle: 'Playwright CDP autofill · 4 fields verified by engineer',
        channel: 'Portal Autofill',
        portalName: 'SailPoint',
        prerequisiteStepId: 'harness',
        status: 'completed',
        receipt: 'RITM0839104',
        fieldCount: 4,
        recipeSlug: 'sailpoint-aws-group',
      },
      {
        id: 'cyberark',
        title: 'CyberArk Safe & Vault Mount',
        subtitle: 'Playwright CDP autofill · 3 fields verified by engineer',
        channel: 'Portal Autofill',
        portalName: 'CyberArk',
        prerequisiteStepId: 'sailpoint',
        status: 'completed',
        receipt: 'SAFE-CUS-004',
        fieldCount: 3,
        recipeSlug: 'cyberark-safe-mount',
      },
    ],
    initialLogs: [
      {
        id: 'l-004-1',
        timestamp: '08:50:12',
        level: 'ok',
        message: 'Wave W0 pilot onboarding complete. ECS Dev & Vault mount healthy.',
      },
    ],
  },
  {
    id: 'APP-031',
    name: 'pricing-curve-loader',
    wave: 'W2',
    track: 'As-Is',
    cdpPort: 9222,
    derivedParams: {
      namespace: 'custody-pricing-dev',
      costCenter: 'CC-4430',
      iamRole: 'arn:aws:iam::849102938411:role/custody-pricing-ecs',
      gheRepo: 'custody-market/pricing-curve-loader',
      vaultPath: 'secret/custody/app-031',
    },
    steps: [
      {
        id: 'ghe',
        title: 'GHE Repo & Branch Protection',
        subtitle: 'Apply branch protection rules & register CodeGraph webhook',
        channel: 'GHE API',
        status: 'ready',
        recipeSlug: 'ghe-branch-protect',
      },
      {
        id: 'harness',
        title: 'Harness Service & Dev Env',
        subtitle: 'Create ECS service definition, dev env & OIDC connector',
        channel: 'Harness API',
        prerequisiteStepId: 'ghe',
        prerequisiteLabel: 'GHE Repo & Branch Protection completed',
        status: 'blocked',
        recipeSlug: 'harness-ecs-service',
      },
      {
        id: 'sailpoint',
        title: 'SailPoint AWS Role Group',
        subtitle: 'Attach to local SSO browser via Playwright CDP · 4 fields',
        channel: 'Portal Autofill',
        portalName: 'SailPoint',
        prerequisiteStepId: 'harness',
        prerequisiteLabel: 'Harness Service & Dev Env completed',
        status: 'blocked',
        fieldCount: 4,
        recipeSlug: 'sailpoint-aws-group',
      },
      {
        id: 'cyberark',
        title: 'CyberArk Safe & Vault Mount',
        subtitle: 'Provision ECS secret mount & dual-control safe · 3 fields',
        channel: 'Portal Autofill',
        portalName: 'CyberArk',
        prerequisiteStepId: 'sailpoint',
        prerequisiteLabel: 'SailPoint AWS Role Group submitted',
        status: 'blocked',
        fieldCount: 3,
        recipeSlug: 'cyberark-safe-mount',
      },
    ],
    initialLogs: [
      {
        id: 'l-031-1',
        timestamp: '10:02:01',
        level: 'cmd',
        message: 'factory onboard APP-031 --channel ghe --dry-run',
      },
      {
        id: 'l-031-2',
        timestamp: '10:02:02',
        level: 'info',
        message: 'Derived 5 parameters from inventory. Ready to run GHE API step.',
      },
    ],
  },
  {
    id: 'APP-045',
    name: 'client-statement-portal',
    wave: 'W2',
    track: 'Modernize',
    cdpPort: 9222,
    derivedParams: {
      namespace: 'custody-stmt-ui-dev',
      costCenter: 'CC-4445',
      iamRole: 'arn:aws:iam::849102938411:role/custody-stmt-ui-ecs',
      gheRepo: 'custody-web/client-statement-portal',
      vaultPath: 'secret/custody/app-045',
    },
    steps: [
      {
        id: 'ghe',
        title: 'GHE Repo & Branch Protection',
        subtitle: 'Configured develop / release rules & factory-server webhook',
        channel: 'GHE API',
        status: 'completed',
        receipt: 'hook #9978',
        recipeSlug: 'ghe-branch-protect',
      },
      {
        id: 'harness',
        title: 'Harness Service & Dev Env',
        subtitle: 'Provisioned ECS service skeleton & Artifactory connector',
        channel: 'Harness API',
        prerequisiteStepId: 'ghe',
        status: 'completed',
        receipt: 'svc_stmt_045',
        recipeSlug: 'harness-ecs-service',
      },
      {
        id: 'sailpoint',
        title: 'SailPoint AWS Role Group',
        subtitle: 'Attach to local SSO browser via Playwright CDP · 4 fields',
        channel: 'Portal Autofill',
        portalName: 'SailPoint',
        prerequisiteStepId: 'harness',
        prerequisiteLabel: 'Harness Service & Dev Env completed',
        status: 'ready',
        fieldCount: 4,
        recipeSlug: 'sailpoint-aws-group',
      },
      {
        id: 'servicenow',
        title: 'ServiceNow CMDB & ECS CI',
        subtitle: 'Register AWS ECS cluster CI & change template · 3 fields',
        channel: 'Portal Autofill',
        portalName: 'ServiceNow',
        prerequisiteStepId: 'sailpoint',
        prerequisiteLabel: 'SailPoint AWS Role Group submitted',
        status: 'blocked',
        fieldCount: 3,
        recipeSlug: 'servicenow-cmdb-ci',
      },
    ],
    initialLogs: [
      {
        id: 'l-045-1',
        timestamp: '10:08:30',
        level: 'cmd',
        message: 'factory onboard APP-045 --channel portal --portal sailpoint --attach-cdp=9222',
      },
      {
        id: 'l-045-2',
        timestamp: '10:08:31',
        level: 'ok',
        message: 'Reused local Chrome SSO session (m.chen@custody.internal)',
      },
      {
        id: 'l-045-3',
        timestamp: '10:08:31',
        level: 'info',
        message: 'SailPoint AWS Role Group ready · 4 derived fields staged.',
      },
    ],
  },
];

export function onboardingProgress(app: OnboardingApp) {
  const totalSteps = app.steps.length;
  const completedSteps = app.steps.filter((step) => step.status === 'completed').length;
  const next = app.steps.find((step) => step.status === 'ready');
  const nextActionLabel = next?.portalName
    ? `${next.portalName} ready`
    : (next?.channel ?? 'Live pending');
  const stage = completedSteps === totalSteps ? 'simulated' : 'onboarding';
  return {
    completedSteps,
    totalSteps,
    nextActionLabel,
    label: `${completedSteps}/${totalSteps} ${stage} · ${nextActionLabel}`,
  };
}

function inventorySteps(id: string): OnboardingStep[] {
  if (id === 'APP-W0-01')
    return [
      {
        id: 'sailpoint',
        title: 'SailPoint Role Groups & EntraID SCIM Mapping',
        subtitle: 'Pilot onboarding record',
        channel: 'Portal Autofill',
        portalName: 'SailPoint',
        status: 'completed',
        receipt: 'SP-87104',
        fieldCount: 4,
        recipeSlug: 'sailpoint-aws-group',
      },
      {
        id: 'harness',
        title: 'Harness Pipeline & Artifactory Repo Binding',
        subtitle: 'Pilot onboarding record',
        channel: 'Harness API',
        status: 'completed',
        receipt: 'HRN-4420',
        recipeSlug: 'harness-artifactory',
      },
    ];
  if (id === 'APP-W0-02')
    return [
      {
        id: 'servicenow',
        title: 'AWS Account / VPC / IAM Onboarding',
        subtitle: 'Pilot onboarding record',
        channel: 'Portal Autofill',
        portalName: 'ServiceNow',
        status: 'completed',
        receipt: 'RITM0089011',
        fieldCount: 3,
        recipeSlug: 'aws-landing',
      },
    ];
  return [
    {
      id: 'ghe',
      title: 'GHE Repo & Branch Protection',
      subtitle: 'Preview repository configuration locally',
      channel: 'GHE API',
      status: 'ready',
      recipeSlug: 'ghe-branch-protect',
    },
  ];
}

// Roadmap inventory can precede portal configuration. Start these apps with
// the repository dry-run and leave unconfigured account parameters empty.
export const INITIAL_ONBOARDING_APPS: OnboardingApp[] = [
  ...configuredOnboardingApps,
  ...MIGRATION_WAVES.flatMap(({ id: wave, apps }) => {
    if (wave === 'W3' || wave === 'W4') return [];
    return apps
      .filter((app) => !configuredOnboardingApps.some((a) => a.id === app.id))
      .map(({ id, name }): OnboardingApp => ({
        id,
        name,
        wave,
        track: 'As-Is',
        cdpPort: 9222,
        derivedParams: { namespace: '', costCenter: '', iamRole: '', gheRepo: name, vaultPath: '' },
        steps: inventorySteps(id),
        initialLogs: [],
      }));
  }),
];

/* ============================================================================
   BATCH PRs — Deterministic Mechanical Recipes (Zero Business Logic Edits)
   ============================================================================ */

export type BatchRecipeId =
  | 'harness-pipeline-yaml'
  | 'standard-ecs-dockerfile'
  | 'vault-secret-injection'
  | 'legacy-path-rewrite';

export interface DiffLine {
  oldLine?: number;
  newLine?: number;
  type: 'context' | 'add' | 'del' | 'hunk';
  content: string;
}

export type BatchRepoStatus = 'ready' | 'pr-open' | 'merged';

export interface BatchTargetRepo {
  appId: string;
  repoName: string;
  ghePath: string;
  wave: OnboardingWave;
  additions: number;
  deletions: number;
  status: BatchRepoStatus;
  prNumber?: number;
  lastDryRunAt?: string;
  branchName: string;
  diffLines: DiffLine[];
}

export interface BatchRecipe {
  id: BatchRecipeId;
  name: string;
  summary: string;
  targetFile: string;
  agentKitVersion: string;
  wpRef: string;
  repos: BatchTargetRepo[];
}

function buildHarnessDiff(appId: string, repoName: string, vaultSlug: string): DiffLine[] {
  return [
    { type: 'hunk', content: '@@ -1,11 +1,16 @@ .harness/pipeline.yaml' },
    { oldLine: 1, newLine: 1, type: 'context', content: 'pipeline:' },
    { oldLine: 2, newLine: 2, type: 'context', content: `  name: custody-${repoName}` },
    {
      oldLine: 3,
      type: 'del',
      content: '  projectIdentifier: legacy_solaris_builds',
    },
    {
      newLine: 3,
      type: 'add',
      content: '  projectIdentifier: custody_aws_migration',
    },
    { newLine: 4, type: 'add', content: '  template:' },
    { newLine: 5, type: 'add', content: '    templateRef: org.factory_ecs_asis_v2' },
    { newLine: 6, type: 'add', content: '    versionLabel: "2.4.1"' },
    { oldLine: 4, newLine: 7, type: 'context', content: '  properties:' },
    { newLine: 8, type: 'add', content: `    appIdentifier: ${appId}` },
    { newLine: 9, type: 'add', content: `    vaultMount: secret/custody/${vaultSlug}` },
    { newLine: 10, type: 'add', content: '    wp00BaselineRequired: true' },
    {
      oldLine: 5,
      type: 'del',
      content: '    artifactRegistry: artifactory-old.corp.internal',
    },
    {
      newLine: 11,
      type: 'add',
      content: '    artifactRegistry: artifactory.aws.corp.internal',
    },
    { oldLine: 6, newLine: 12, type: 'context', content: '    ecsCluster: custody-dev-ecs-01' },
    {
      oldLine: 7,
      type: 'del',
      content: '    deployStrategy: ssh_scp_bundle',
    },
    {
      newLine: 13,
      type: 'add',
      content: '    deployStrategy: ecs_rolling_blue_green',
    },
    { oldLine: 8, newLine: 14, type: 'context', content: '  tags:' },
    { newLine: 15, type: 'add', content: '    managedBy: factory-batch-pr' },
    { newLine: 16, type: 'add', content: '    agentKit: "2.4.1"' },
  ];
}

function buildDockerfileDiff(appId: string, binaryName: string, port: number): DiffLine[] {
  return [
    { type: 'hunk', content: '@@ -1,9 +1,17 @@ Dockerfile' },
    { oldLine: 1, type: 'del', content: 'FROM centos:7.9.2009' },
    {
      newLine: 1,
      type: 'add',
      content: 'FROM artifactory.aws.corp.internal/chainguard/glibc-dynamic:latest-2026',
    },
    { newLine: 2, type: 'add', content: `LABEL org.factory.app_id="${appId}"` },
    {
      newLine: 3,
      type: 'add',
      content: 'LABEL org.factory.recipe="standard-ecs-dockerfile@2.4.1"',
    },
    { oldLine: 2, newLine: 4, type: 'context', content: 'WORKDIR /app' },
    { oldLine: 3, type: 'del', content: 'USER root' },
    { newLine: 5, type: 'add', content: 'USER 65532:65532' },
    {
      oldLine: 4,
      newLine: 6,
      type: 'context',
      content: `COPY --chown=65532:65532 dist/${binaryName} /app/${binaryName}`,
    },
    { newLine: 7, type: 'add', content: 'ENV ECS_LOG_FORMAT=json \\' },
    { newLine: 8, type: 'add', content: '    TZ=America/New_York' },
    { oldLine: 5, newLine: 9, type: 'context', content: `EXPOSE ${port}` },
    { newLine: 10, type: 'add', content: `HEALTHCHECK --interval=30s --timeout=3s --retries=3 \\` },
    { newLine: 11, type: 'add', content: `  CMD ["/app/${binaryName}", "--healthcheck"]` },
    { oldLine: 6, newLine: 12, type: 'context', content: `ENTRYPOINT ["/app/${binaryName}"]` },
  ];
}

function buildVaultDiff(appId: string, vaultSlug: string, roleName: string): DiffLine[] {
  return [
    { type: 'hunk', content: '@@ -1,8 +1,18 @@ config/vault-agent.hcl' },
    { oldLine: 1, newLine: 1, type: 'context', content: 'exit_after_auth = false' },
    {
      oldLine: 2,
      type: 'del',
      content: 'vault { address = "https://vault-legacy.dc1.internal:8200" }',
    },
    {
      newLine: 2,
      type: 'add',
      content: 'vault { address = "https://vault.aws.corp.internal:8200" }',
    },
    { oldLine: 3, newLine: 3, type: 'context', content: 'auto_auth {' },
    {
      oldLine: 4,
      type: 'del',
      content: '  method "approle" { config = { role_id_file_path = "/etc/vault/role_id" } }',
    },
    { newLine: 4, type: 'add', content: '  method "aws" {' },
    { newLine: 5, type: 'add', content: '    mount_path = "auth/aws-ecs"' },
    { newLine: 6, type: 'add', content: `    config = { type = "iam", role = "${roleName}" }` },
    { newLine: 7, type: 'add', content: '  }' },
    { oldLine: 5, newLine: 8, type: 'context', content: '}' },
    { newLine: 9, type: 'add', content: 'template {' },
    { newLine: 10, type: 'add', content: `  source      = "/app/templates/${vaultSlug}.ctmpl"` },
    { newLine: 11, type: 'add', content: '  destination = "/run/secrets/db.env"' },
    {
      newLine: 12,
      type: 'add',
      content: `  # Managed by factory vault-secret-injection (${appId})`,
    },
    { newLine: 13, type: 'add', content: '}' },
  ];
}

function buildLegacyPathDiff(appId: string, scriptName: string): DiffLine[] {
  return [
    { type: 'hunk', content: `@@ -14,12 +14,12 @@ bin/${scriptName}` },
    { oldLine: 14, newLine: 14, type: 'context', content: '# Runtime environment bootstrap' },
    { oldLine: 15, newLine: 15, type: 'context', content: `export APP_CODE="${appId}"` },
    {
      oldLine: 16,
      type: 'del',
      content: 'export SYBASE_HOME="/opt/custody/sybase/OCS-15_0"',
    },
    {
      newLine: 16,
      type: 'add',
      content: 'export SYBASE_HOME="${FACTORY_SYBASE_HOME:-/usr/local/sybase/OCS-16_0}"',
    },
    {
      oldLine: 17,
      type: 'del',
      content: 'export INTERFACES_FILE="/opt/custody/sybase/interfaces"',
    },
    {
      newLine: 17,
      type: 'add',
      content: 'export INTERFACES_FILE="/run/config/sybase.interfaces"',
    },
    {
      oldLine: 18,
      type: 'del',
      content: 'export ARTIFACT_HOST="artifactory-old.corp.internal"',
    },
    {
      newLine: 18,
      type: 'add',
      content: 'export ARTIFACT_HOST="artifactory.aws.corp.internal"',
    },
    { oldLine: 19, newLine: 19, type: 'context', content: 'export LOG_DIR="/var/log/custody"' },
    {
      oldLine: 20,
      type: 'del',
      content: 'ARCHIVE_MOUNT="/mnt/nas-solaris04/custody_eod"',
    },
    {
      newLine: 20,
      type: 'add',
      content: 'ARCHIVE_MOUNT="${ECS_EFS_ARCHIVE_MOUNT:-/mnt/efs/custody_eod}"',
    },
  ];
}

export const INITIAL_BATCH_RECIPES: BatchRecipe[] = [
  {
    id: 'harness-pipeline-yaml',
    name: 'harness-pipeline-yaml',
    summary: 'Inject standard Harness CI/CD pipeline, ECS template ref & Vault mount',
    targetFile: '.harness/pipeline.yaml',
    agentKitVersion: '2.4.1',
    wpRef: 'WP-03 · CI/CD Standard',
    repos: [
      {
        appId: 'APP-012',
        repoName: 'nav-valuation-batch',
        ghePath: 'custody-core/nav-valuation-batch',
        wave: 'W1',
        additions: 11,
        deletions: 3,
        status: 'ready',
        branchName: 'factory/harness-pipeline-yaml',
        diffLines: buildHarnessDiff('APP-012', 'nav-valuation-batch', 'app-012'),
      },
      {
        appId: 'APP-014',
        repoName: 'custody-recon-engine',
        ghePath: 'custody-core/custody-recon-engine',
        wave: 'W1',
        additions: 11,
        deletions: 3,
        status: 'ready',
        branchName: 'factory/harness-pipeline-yaml',
        diffLines: buildHarnessDiff('APP-014', 'custody-recon-engine', 'app-014'),
      },
      {
        appId: 'APP-019',
        repoName: 'fx-settlement-feed',
        ghePath: 'custody-core/fx-settlement-feed',
        wave: 'W1',
        additions: 11,
        deletions: 3,
        status: 'ready',
        branchName: 'factory/harness-pipeline-yaml',
        diffLines: buildHarnessDiff('APP-019', 'fx-settlement-feed', 'app-019'),
      },
      {
        appId: 'APP-022',
        repoName: 'reg-reporting-eod',
        ghePath: 'custody-reg/reg-reporting-eod',
        wave: 'W1',
        additions: 11,
        deletions: 3,
        status: 'ready',
        branchName: 'factory/harness-pipeline-yaml',
        diffLines: buildHarnessDiff('APP-022', 'reg-reporting-eod', 'app-022'),
      },
      {
        appId: 'APP-004',
        repoName: 'custody-ledger-api',
        ghePath: 'custody-core/custody-ledger-api',
        wave: 'W0',
        additions: 11,
        deletions: 3,
        status: 'merged',
        prNumber: 398,
        branchName: 'factory/harness-pipeline-yaml',
        diffLines: buildHarnessDiff('APP-004', 'custody-ledger-api', 'app-004'),
      },
    ],
  },
  {
    id: 'standard-ecs-dockerfile',
    name: 'standard-ecs-dockerfile',
    summary: 'Replace CentOS 7 base with hardened Chainguard image, non-root user & healthcheck',
    targetFile: 'Dockerfile',
    agentKitVersion: '2.4.1',
    wpRef: 'WP-02 · Container Baseline',
    repos: [
      {
        appId: 'APP-012',
        repoName: 'nav-valuation-batch',
        ghePath: 'custody-core/nav-valuation-batch',
        wave: 'W1',
        additions: 8,
        deletions: 2,
        status: 'ready',
        branchName: 'factory/standard-ecs-dockerfile',
        diffLines: buildDockerfileDiff('APP-012', 'nav-valuation-batch', 8080),
      },
      {
        appId: 'APP-019',
        repoName: 'fx-settlement-feed',
        ghePath: 'custody-core/fx-settlement-feed',
        wave: 'W1',
        additions: 8,
        deletions: 2,
        status: 'ready',
        branchName: 'factory/standard-ecs-dockerfile',
        diffLines: buildDockerfileDiff('APP-019', 'fx-settlement-feed', 8082),
      },
      {
        appId: 'APP-031',
        repoName: 'pricing-curve-loader',
        ghePath: 'custody-market/pricing-curve-loader',
        wave: 'W2',
        additions: 8,
        deletions: 2,
        status: 'ready',
        branchName: 'factory/standard-ecs-dockerfile',
        diffLines: buildDockerfileDiff('APP-031', 'pricing-curve-loader', 8090),
      },
      {
        appId: 'APP-014',
        repoName: 'custody-recon-engine',
        ghePath: 'custody-core/custody-recon-engine',
        wave: 'W1',
        additions: 8,
        deletions: 2,
        status: 'pr-open',
        prNumber: 407,
        branchName: 'factory/standard-ecs-dockerfile',
        diffLines: buildDockerfileDiff('APP-014', 'custody-recon-engine', 8081),
      },
    ],
  },
  {
    id: 'vault-secret-injection',
    name: 'vault-secret-injection',
    summary: 'Switch legacy AppRole files to AWS ECS IAM auth & standardized Vault templates',
    targetFile: 'config/vault-agent.hcl',
    agentKitVersion: '2.4.1',
    wpRef: 'WP-03 · Secrets Hygiene',
    repos: [
      {
        appId: 'APP-012',
        repoName: 'nav-valuation-batch',
        ghePath: 'custody-core/nav-valuation-batch',
        wave: 'W1',
        additions: 10,
        deletions: 2,
        status: 'ready',
        branchName: 'factory/vault-secret-injection',
        diffLines: buildVaultDiff('APP-012', 'app-012', 'custody-nav-val-ecs'),
      },
      {
        appId: 'APP-022',
        repoName: 'reg-reporting-eod',
        ghePath: 'custody-reg/reg-reporting-eod',
        wave: 'W1',
        additions: 10,
        deletions: 2,
        status: 'ready',
        branchName: 'factory/vault-secret-injection',
        diffLines: buildVaultDiff('APP-022', 'app-022', 'custody-reg-eod-ecs'),
      },
      {
        appId: 'APP-045',
        repoName: 'client-statement-portal',
        ghePath: 'custody-web/client-statement-portal',
        wave: 'W2',
        additions: 10,
        deletions: 2,
        status: 'ready',
        branchName: 'factory/vault-secret-injection',
        diffLines: buildVaultDiff('APP-045', 'app-045', 'custody-stmt-ui-ecs'),
      },
    ],
  },
  {
    id: 'legacy-path-rewrite',
    name: 'legacy-path-rewrite',
    summary: 'Rewrite hardcoded /opt/custody/* paths, NAS mounts & old Artifactory hostnames',
    targetFile: 'bin/run_nav.ksh',
    agentKitVersion: '2.4.1',
    wpRef: 'WP-04 · Legacy Path Rewrite',
    repos: [
      {
        appId: 'APP-012',
        repoName: 'nav-valuation-batch',
        ghePath: 'custody-core/nav-valuation-batch',
        wave: 'W1',
        additions: 4,
        deletions: 4,
        status: 'ready',
        branchName: 'factory/legacy-path-rewrite',
        diffLines: buildLegacyPathDiff('APP-012', 'run_nav.ksh'),
      },
      {
        appId: 'APP-014',
        repoName: 'custody-recon-engine',
        ghePath: 'custody-core/custody-recon-engine',
        wave: 'W1',
        additions: 4,
        deletions: 4,
        status: 'ready',
        branchName: 'factory/legacy-path-rewrite',
        diffLines: buildLegacyPathDiff('APP-014', 'run_recon.ksh'),
      },
      {
        appId: 'APP-022',
        repoName: 'reg-reporting-eod',
        ghePath: 'custody-reg/reg-reporting-eod',
        wave: 'W1',
        additions: 4,
        deletions: 4,
        status: 'ready',
        branchName: 'factory/legacy-path-rewrite',
        diffLines: buildLegacyPathDiff('APP-022', 'run_eod_reg.ksh'),
      },
      {
        appId: 'APP-031',
        repoName: 'pricing-curve-loader',
        ghePath: 'custody-market/pricing-curve-loader',
        wave: 'W2',
        additions: 4,
        deletions: 4,
        status: 'ready',
        branchName: 'factory/legacy-path-rewrite',
        diffLines: buildLegacyPathDiff('APP-031', 'run_pricing.ksh'),
      },
    ],
  },
];

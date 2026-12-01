import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { z } from 'zod';

export interface MockCmdbCi {
  sysId: string;
  appId: string;
  name: string;
  tier: string;
  costCenter: string;
  assignmentGroup: string;
  region: string;
  environments: ReadonlyArray<{
    id: string;
    label: string;
    changeTemplate: string;
    requiresCab: boolean;
  }>;
}

export interface MockSailPointApp {
  appId: string;
  name: string;
  ownerGroup: string;
  costCenter: string;
  defaultNamespace: string;
}

export interface MockSailPointEntitlement {
  entitlementId: string;
  appId: string;
  env: 'dev' | 'uat' | 'prod';
  displayName: string;
  awsAccount: string;
  region: string;
  adGroup: string;
  riskTag: 'standard' | 'elevated';
}

export interface MockJiraProject {
  projectKey: string;
  projectId: string;
  name: string;
  lead: string;
}

export type MockPortalName =
  | 'servicenow'
  | 'servicenow-approve'
  | 'sailpoint'
  | 'sailpoint-approve'
  | 'jira-intake';

export interface MockPortalSubmission {
  id: string;
  portal: MockPortalName;
  receipt: string;
  status: string;
  idempotencyKey?: string;
  submittedAt: string;
  payload: Record<string, unknown>;
}

export interface MockServiceNowApprovalItem {
  approvalId: string;
  receipt: string;
  appId: string;
  ciName: string;
  environmentId: string;
  shortDescription: string;
  riskLevel: 'low' | 'moderate' | 'high';
  changeType: 'standard' | 'normal' | 'emergency';
  changeWindowStart: string;
  changeWindowEnd: string;
  requestedBy: string;
  status: 'requested' | 'approved' | 'rejected';
  decisionReceipt?: string;
  decidedAt?: string;
  comment?: string;
}

export interface MockSailPointApprovalItem {
  workItemId: string;
  requestId: string;
  appId: string;
  environment: 'dev' | 'uat' | 'prod';
  accessLevel: 'read-only' | 'power-user' | 'break-glass';
  approverEmail: string;
  justification: string;
  entitlements: Array<{
    entitlementId: string;
    displayName: string;
    region: string;
    riskTag: 'standard' | 'elevated';
    decision: 'pending' | 'approve' | 'reject';
  }>;
  status: 'pending_approval' | 'approved' | 'partially_approved' | 'rejected';
  decisionReceipt?: string;
  decidedAt?: string;
  comment?: string;
}

const CMDB_CIS: ReadonlyArray<MockCmdbCi> = [
  {
    sysId: 'a1b2c3d4e5f601200000000000000001',
    appId: 'APP-012',
    name: 'Custody Settlement Engine',
    tier: 'Tier-0 Production',
    costCenter: 'CC-4180-CUS',
    assignmentGroup: 'Cloud-Custody-SRE',
    region: 'us-east-1',
    environments: [
      {
        id: 'env-prod-use1',
        label: 'AWS Prod (us-east-1)',
        changeTemplate: 'STD-CHG-AWS-PROD-ONBOARD',
        requiresCab: true,
      },
      {
        id: 'env-uat-use1',
        label: 'AWS UAT (us-east-1)',
        changeTemplate: 'STD-CHG-AWS-UAT-ONBOARD',
        requiresCab: false,
      },
      {
        id: 'env-dev-use1',
        label: 'AWS Dev (us-east-1)',
        changeTemplate: 'STD-CHG-AWS-DEV-ONBOARD',
        requiresCab: false,
      },
    ],
  },
  {
    sysId: 'a1b2c3d4e5f601200000000000000002',
    appId: 'APP-012-DR',
    name: 'Custody Settlement Engine',
    tier: 'Legacy DR Replica',
    costCenter: 'CC-4180-DR',
    assignmentGroup: 'Legacy-Solaris-Ops',
    region: 'us-west-2',
    environments: [
      {
        id: 'env-dr-usw2',
        label: 'AWS DR Warm Standby (us-west-2)',
        changeTemplate: 'STD-CHG-AWS-DR-FAILOVER',
        requiresCab: true,
      },
    ],
  },
  {
    sysId: 'a1b2c3d4e5f601900000000000000003',
    appId: 'APP-019',
    name: 'FX Position Reconciler',
    tier: 'Tier-1 Core',
    costCenter: 'CC-4220-FX',
    assignmentGroup: 'FX-Platform-Ops',
    region: 'us-east-1',
    environments: [
      {
        id: 'env-prod-fx',
        label: 'AWS Prod FX (us-east-1)',
        changeTemplate: 'STD-CHG-FX-PROD',
        requiresCab: true,
      },
      {
        id: 'env-uat-fx',
        label: 'AWS UAT FX (us-east-1)',
        changeTemplate: 'STD-CHG-FX-UAT',
        requiresCab: false,
      },
    ],
  },
  {
    sysId: 'a1b2c3d4e5f602200000000000000004',
    appId: 'APP-022',
    name: 'Corporate Actions Hub',
    tier: 'Tier-1 Core',
    costCenter: 'CC-4305-CA',
    assignmentGroup: 'CorpActions-Cloud',
    region: 'eu-west-1',
    environments: [
      {
        id: 'env-prod-ca',
        label: 'AWS Prod EU (eu-west-1)',
        changeTemplate: 'STD-CHG-CA-EU-PROD',
        requiresCab: true,
      },
      {
        id: 'env-dev-ca',
        label: 'AWS Dev EU (eu-west-1)',
        changeTemplate: 'STD-CHG-CA-EU-DEV',
        requiresCab: false,
      },
    ],
  },
  {
    sysId: 'a1b2c3d4e5f603100000000000000005',
    appId: 'APP-031',
    name: 'Regulatory Trade Ledger',
    tier: 'Tier-0 Regulated',
    costCenter: 'CC-4410-REG',
    assignmentGroup: 'RegTech-Platform',
    region: 'us-east-1',
    environments: [
      {
        id: 'env-prod-reg',
        label: 'AWS Prod Regulated (us-east-1)',
        changeTemplate: 'STD-CHG-REG-PROD',
        requiresCab: true,
      },
      {
        id: 'env-uat-reg',
        label: 'AWS UAT Regulated (us-east-1)',
        changeTemplate: 'STD-CHG-REG-UAT',
        requiresCab: false,
      },
    ],
  },
];

const SAILPOINT_APPS: ReadonlyArray<MockSailPointApp> = [
  {
    appId: 'APP-012',
    name: 'SETTLE-LITE (Custody Settlement Engine)',
    ownerGroup: 'AD-CUS-SETTLE-OWNERS',
    costCenter: 'CC-4180-CUS',
    defaultNamespace: 'cus-app012-prod',
  },
  {
    appId: 'APP-019',
    name: 'FX-RECON (FX Position Reconciler)',
    ownerGroup: 'AD-FX-RECON-OWNERS',
    costCenter: 'CC-4220-FX',
    defaultNamespace: 'fx-app019-prod',
  },
  {
    appId: 'APP-022',
    name: 'CORP-ACT (Corporate Actions Hub)',
    ownerGroup: 'AD-CA-HUB-OWNERS',
    costCenter: 'CC-4305-CA',
    defaultNamespace: 'ca-app022-prod',
  },
  {
    appId: 'APP-031',
    name: 'REG-LEDGER (Regulatory Trade Ledger)',
    ownerGroup: 'AD-REG-LEDGER-OWNERS',
    costCenter: 'CC-4410-REG',
    defaultNamespace: 'reg-app031-prod',
  },
];

const SAILPOINT_ENTITLEMENTS: ReadonlyArray<MockSailPointEntitlement> = [
  {
    entitlementId: 'ENT-012-PROD-USE1-OP',
    appId: 'APP-012',
    env: 'prod',
    displayName: 'AWS Role - Custody Operator',
    awsAccount: '849201928311',
    region: 'us-east-1',
    adGroup: 'AWS-CUS-APP012-PROD-OP',
    riskTag: 'elevated',
  },
  {
    entitlementId: 'ENT-012-PROD-APSE1-OP',
    appId: 'APP-012',
    env: 'prod',
    displayName: 'AWS Role - Custody Operator',
    awsAccount: '849201928312',
    region: 'ap-southeast-1',
    adGroup: 'AWS-CUS-APP012-PROD-APAC-OP',
    riskTag: 'elevated',
  },
  {
    entitlementId: 'ENT-012-PROD-RO',
    appId: 'APP-012',
    env: 'prod',
    displayName: 'AWS Role - Custody Auditor (ReadOnly)',
    awsAccount: '849201928311',
    region: 'us-east-1',
    adGroup: 'AWS-CUS-APP012-PROD-RO',
    riskTag: 'standard',
  },
  {
    entitlementId: 'ENT-012-UAT-OP',
    appId: 'APP-012',
    env: 'uat',
    displayName: 'AWS Role - Custody UAT Deployer',
    awsAccount: '849201928320',
    region: 'us-east-1',
    adGroup: 'AWS-CUS-APP012-UAT-DEPLOY',
    riskTag: 'standard',
  },
  {
    entitlementId: 'ENT-012-DEV-OP',
    appId: 'APP-012',
    env: 'dev',
    displayName: 'AWS Role - Custody Dev Sandbox',
    awsAccount: '849201928330',
    region: 'us-east-1',
    adGroup: 'AWS-CUS-APP012-DEV-ADMIN',
    riskTag: 'standard',
  },
  {
    entitlementId: 'ENT-019-PROD-OP',
    appId: 'APP-019',
    env: 'prod',
    displayName: 'AWS Role - FX Reconciler Operator',
    awsAccount: '849201929101',
    region: 'us-east-1',
    adGroup: 'AWS-FX-APP019-PROD-OP',
    riskTag: 'elevated',
  },
  {
    entitlementId: 'ENT-019-UAT-OP',
    appId: 'APP-019',
    env: 'uat',
    displayName: 'AWS Role - FX Reconciler UAT',
    awsAccount: '849201929102',
    region: 'us-east-1',
    adGroup: 'AWS-FX-APP019-UAT-OP',
    riskTag: 'standard',
  },
  {
    entitlementId: 'ENT-022-PROD-OP',
    appId: 'APP-022',
    env: 'prod',
    displayName: 'AWS Role - CorpActions Prod Operator',
    awsAccount: '849201929201',
    region: 'eu-west-1',
    adGroup: 'AWS-CA-APP022-PROD-OP',
    riskTag: 'elevated',
  },
  {
    entitlementId: 'ENT-022-DEV-OP',
    appId: 'APP-022',
    env: 'dev',
    displayName: 'AWS Role - CorpActions Dev Sandbox',
    awsAccount: '849201929202',
    region: 'eu-west-1',
    adGroup: 'AWS-CA-APP022-DEV-OP',
    riskTag: 'standard',
  },
  {
    entitlementId: 'ENT-031-PROD-OP',
    appId: 'APP-031',
    env: 'prod',
    displayName: 'AWS Role - RegLedger Compliance Operator',
    awsAccount: '849201929301',
    region: 'us-east-1',
    adGroup: 'AWS-REG-APP031-PROD-OP',
    riskTag: 'elevated',
  },
];

const JIRA_PROJECTS: ReadonlyArray<MockJiraProject> = [
  { projectKey: 'MIG', projectId: '10401', name: 'Cloud Migration Factory', lead: 'elena.vance' },
  {
    projectKey: 'SEC',
    projectId: '10402',
    name: 'Cloud Security & IAM Intake',
    lead: 'marcus.chen',
  },
  {
    projectKey: 'INFRA',
    projectId: '10403',
    name: 'AWS Landing Zone Provisioning',
    lead: 'priya.nair',
  },
  {
    projectKey: 'CUSTODY',
    projectId: '10404',
    name: 'Custody Core Modernization',
    lead: 'david.kim',
  },
];

const JIRA_COMPONENTS: ReadonlyArray<{ id: string; name: string }> = [
  { id: 'cmp-101', name: 'aws-eks-namespace' },
  { id: 'cmp-102', name: 'aws-iam-irsa' },
  { id: 'cmp-103', name: 'cyberark-vault-mount' },
  { id: 'cmp-104', name: 'ghe-repo-bootstrap' },
  { id: 'cmp-105', name: 'harness-cd-pipeline' },
  { id: 'cmp-106', name: 'sybase-to-aurora-dms' },
  { id: 'cmp-107', name: 'mq-bridge-transit' },
  { id: 'cmp-108', name: 'firewall-egress-policy' },
  { id: 'cmp-109', name: 'alb-ingress-waf' },
  { id: 'cmp-110', name: 'datadog-apm-agent' },
  { id: 'cmp-111', name: 'splunk-hec-forwarder' },
  { id: 'cmp-112', name: 'autosys-batch-shim' },
  { id: 'cmp-113', name: 'cobol-runtime-container' },
  { id: 'cmp-114', name: 'dns-route53-private' },
  { id: 'cmp-115', name: 'kms-cmk-key-policy' },
  { id: 'cmp-116', name: 'dr-active-passive' },
  { id: 'cmp-117', name: 'pci-audit-logging' },
  { id: 'cmp-118', name: 'finops-cost-tags' },
  { id: 'cmp-119', name: 'synthetic-canary-checks' },
  { id: 'cmp-120', name: 'zero-trust-mtls' },
];

const JIRA_ASSIGNEES: ReadonlyArray<{ accountId: string; displayName: string; team: string }> = [
  { accountId: 'usr-7001', displayName: 'Elena Vance', team: 'Migration Factory SRE' },
  { accountId: 'usr-7002', displayName: 'Marcus Chen', team: 'Cloud Security' },
  { accountId: 'usr-7003', displayName: 'Priya Nair', team: 'AWS Platform' },
  { accountId: 'usr-7004', displayName: 'David Kim', team: 'Custody Architecture' },
  { accountId: 'usr-7005', displayName: 'Sofia Rodriguez', team: 'Database Reliability' },
];

const ServiceNowSubmitSchema = z.object({
  catalogItemSysId: z.string().regex(/^[a-f0-9]{32}$/i, 'Invalid 32-char catalogItemSysId'),
  cmdbCiSysId: z.string().min(1, 'Must select a valid CMDB CI from search results'),
  cmdbCiDisplay: z.string().min(1, 'CMDB CI display name is required'),
  environmentId: z.string().min(1, 'Target environment is required'),
  shortDescription: z.string().trim().min(6, 'Short description must be at least 6 characters'),
  awsNamespace: z.string().trim().min(3, 'AWS namespace is required'),
  costCenter: z.string().trim().min(3, 'Cost center is required'),
  changeType: z.enum(['standard', 'normal', 'emergency']).default('standard'),
  cabMeetingDate: z.string().optional(),
  rollbackMinutes: z.coerce.number().int().min(5).max(240).optional(),
  changeWindowStart: z.string().min(1, 'Change window start is required'),
  changeWindowEnd: z.string().min(1, 'Change window end is required'),
  timezone: z.string().min(1, 'Timezone is required'),
  riskLevel: z.enum(['low', 'moderate', 'high']),
  requiresFirewall: z.boolean().default(false),
  firewallPorts: z.string().optional(),
  stakeholderEmail: z
    .string()
    .trim()
    .email('Valid stakeholder notification email is required')
    .optional(),
  implementationPlan: z
    .string()
    .trim()
    .min(10, 'Implementation plan must be at least 10 characters'),
});

const ServiceNowApprovalDecisionSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  approverId: z.string().trim().min(3, 'Approver ID is required'),
  cabChecklist: z.array(z.string().min(1)).default([]),
  comment: z.string().trim().min(10, 'Approval rationale must be at least 10 characters'),
  mfaAck: z.literal(true, {
    error: 'MFA / CAB governance attestation must be checked',
  }),
});

const SailPointSubmitSchema = z.object({
  appId: z.string().min(1, 'Application is required'),
  environment: z.enum(['dev', 'uat', 'prod']),
  entitlementIds: z.array(z.string().min(1)).min(1, 'Select at least one entitlement'),
  adGroupName: z.string().trim().min(3, 'Requested AD Group Name is required'),
  accessLevel: z.enum(['read-only', 'power-user', 'break-glass']),
  effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Effective date must be YYYY-MM-DD'),
  expirationDate: z.string().optional(),
  durationDays: z.coerce.number().int().min(1).max(365).optional(),
  sodAttestation: z.boolean().optional(),
  approverEmail: z.string().trim().email('Approver email must be a valid corporate email'),
  justification: z.string().trim().min(15, 'Business justification must be at least 15 characters'),
});

const SailPointApprovalDecisionSchema = z.object({
  itemDecisions: z.record(z.string().min(1), z.enum(['approve', 'reject'])),
  reviewerRole: z.enum(['manager', 'app-owner', 'iam-admin']),
  sodVerified: z.boolean().default(false),
  comment: z.string().trim().min(10, 'Reviewer decision comment must be at least 10 characters'),
  eSignature: z.string().trim().min(3, 'Electronic signature inside Shadow DOM is required'),
});

const JiraSubmitSchema = z.object({
  projectKey: z.string().min(1, 'Project is required'),
  projectId: z.string().min(1, 'Project internal ID is required'),
  issueType: z.enum(['Migration Wave Intake', 'IAM Access Exception', 'Firewall Rule Request']),
  requestType: z.string().min(1, 'Request type is required'),
  summary: z.string().trim().min(6, 'Summary must be at least 6 characters'),
  componentIds: z.array(z.string().min(1)).min(1, 'Select at least one component'),
  assigneeAccountId: z.string().min(1, 'Assignee must be selected from lookup'),
  priority: z.enum(['P1', 'P2', 'P3']),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Due date must be YYYY-MM-DD'),
  targetEnvTier: z.enum(['non-prod', 'prod-tier-0']).optional(),
  drTested: z.boolean().optional(),
  storyPoints: z.coerce.number().int().min(1).max(21).optional(),
  descriptionHtml: z.string().trim().min(15, 'Rich description must be at least 15 characters'),
  complianceAttested: z.literal(true, {
    error: 'Compliance attestation checkbox must be checked',
  }),
  targetCutoverDate: z.string().optional(),
  sybaseDependency: z.boolean().optional(),
  runbookUrl: z.string().optional(),
});

function parseDelay(raw: string | undefined, fallbackMs: number): number {
  if (!raw) return fallbackMs;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return fallbackMs;
  return Math.min(Math.floor(parsed), 5000);
}

async function sleep(ms: number): Promise<void> {
  if (ms <= 0) return;
  await new Promise((resolvePromise) => {
    setTimeout(resolvePromise, ms);
  });
}

function zodFieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join('.') || '_form';
    if (!out[key]) {
      out[key] = issue.message;
    }
  }
  return out;
}

function buildSeededServiceNowApprovals(): MockServiceNowApprovalItem[] {
  return [
    {
      approvalId: 'SYSAPPR-0099',
      receipt: 'RITM0842099',
      appId: 'APP-019',
      ciName: 'FX Position Reconciler',
      environmentId: 'env-prod-fx',
      shortDescription: '[Wave W1] FX Position Reconciler AWS Prod Onboarding',
      riskLevel: 'moderate',
      changeType: 'normal',
      changeWindowStart: '2026-12-08T01:00',
      changeWindowEnd: '2026-12-08T05:00',
      requestedBy: 'migration.bot@corp.internal',
      status: 'requested',
    },
  ];
}

function buildSeededSailPointApprovals(): MockSailPointApprovalItem[] {
  return [
    {
      workItemId: 'WI-510199',
      requestId: 'SP-REQ-510199',
      appId: 'APP-019',
      environment: 'prod',
      accessLevel: 'power-user',
      approverEmail: 'marcus.chen@corp.internal',
      justification: 'Seeded Wave W1 IAM onboarding access request for FX Reconciler prod cutover.',
      entitlements: [
        {
          entitlementId: 'ENT-019-PROD-OP',
          displayName: 'AWS Role - FX Reconciler Operator',
          region: 'us-east-1',
          riskTag: 'elevated',
          decision: 'pending',
        },
      ],
      status: 'pending_approval',
    },
  ];
}

export function createMockPortalsRouter() {
  const router = new Hono();
  const submissions: MockPortalSubmission[] = [];
  const idempotencyIndex = new Map<string, MockPortalSubmission>();
  const serviceNowApprovals: MockServiceNowApprovalItem[] = buildSeededServiceNowApprovals();
  const sailPointApprovals: MockSailPointApprovalItem[] = buildSeededSailPointApprovals();

  let ritmSeq = 842100;
  let spSeq = 510200;
  let jiraSeq = 1240;
  let snApprSeq = 900100;
  let spApprSeq = 800100;

  // --- ServiceNow Mock APIs ---
  router.get('/servicenow/cmdb', async (c) => {
    const q = (c.req.query('q') ?? '').trim().toLowerCase();
    const delayMs = parseDelay(c.req.query('delayMs'), 160);
    await sleep(delayMs);

    const items = CMDB_CIS.filter((ci) => {
      if (!q) return true;
      return (
        ci.appId.toLowerCase().includes(q) ||
        ci.name.toLowerCase().includes(q) ||
        ci.sysId.toLowerCase().includes(q) ||
        ci.tier.toLowerCase().includes(q)
      );
    }).map((ci) => ({
      sysId: ci.sysId,
      appId: ci.appId,
      name: ci.name,
      tier: ci.tier,
      costCenter: ci.costCenter,
      assignmentGroup: ci.assignmentGroup,
      region: ci.region,
    }));

    return c.json({ items, total: items.length, latencyMs: delayMs });
  });

  router.get('/servicenow/environments', async (c) => {
    const ciSysId = (c.req.query('ciSysId') ?? '').trim();
    const delayMs = parseDelay(c.req.query('delayMs'), 180);
    await sleep(delayMs);

    const ci = CMDB_CIS.find((item) => item.sysId === ciSysId);
    if (!ci) {
      return c.json({ error: 'Unknown CMDB CI sysId', environments: [] }, 404);
    }

    return c.json({
      ciSysId: ci.sysId,
      costCenter: ci.costCenter,
      assignmentGroup: ci.assignmentGroup,
      environments: ci.environments,
      latencyMs: delayMs,
    });
  });

  router.post('/servicenow/submit', async (c) => {
    const delayMs = parseDelay(c.req.query('delayMs'), 200);
    await sleep(delayMs);

    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = ServiceNowSubmitSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', fieldErrors: zodFieldErrors(parsed.error) }, 422);
    }

    const data = parsed.data;
    const fieldErrors: Record<string, string> = {};
    const ci = CMDB_CIS.find((item) => item.sysId === data.cmdbCiSysId);
    if (!ci) {
      fieldErrors.cmdbCiSysId = 'CMDB CI must be selected from API lookup (invalid sysId)';
    } else if (!ci.environments.some((env) => env.id === data.environmentId)) {
      fieldErrors.environmentId = `Environment "${data.environmentId}" does not belong to CI ${ci.appId}`;
    }

    const startMs = Date.parse(data.changeWindowStart);
    const endMs = Date.parse(data.changeWindowEnd);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
      fieldErrors.changeWindowEnd = 'Change window end must be strictly after start time';
    }

    if (data.changeType !== 'standard') {
      if (!data.cabMeetingDate || !/^\d{4}-\d{2}-\d{2}$/.test(data.cabMeetingDate)) {
        fieldErrors.cabMeetingDate =
          'CAB meeting date (YYYY-MM-DD) is required for Normal/Emergency change';
      }
      if (!data.rollbackMinutes) {
        fieldErrors.rollbackMinutes = 'Estimated rollback duration (5-240 min) is required';
      }
    }

    if (data.requiresFirewall && (!data.firewallPorts || data.firewallPorts.trim().length < 2)) {
      fieldErrors.firewallPorts = 'Specify firewall port list when firewall exception is required';
    }

    if (Object.keys(fieldErrors).length > 0) {
      return c.json({ error: 'Business rule validation failed', fieldErrors }, 422);
    }

    ritmSeq += 1;
    const receipt = `RITM0${ritmSeq}`;
    const submittedAt = new Date().toISOString();
    const record: MockPortalSubmission = {
      id: randomUUID(),
      portal: 'servicenow',
      receipt,
      status: 'submitted',
      submittedAt,
      payload: data,
    };
    submissions.unshift(record);

    if (ci) {
      serviceNowApprovals.unshift({
        approvalId: `SYSAPPR-${ritmSeq}`,
        receipt,
        appId: ci.appId,
        ciName: ci.name,
        environmentId: data.environmentId,
        shortDescription: data.shortDescription,
        riskLevel: data.riskLevel,
        changeType: data.changeType,
        changeWindowStart: data.changeWindowStart,
        changeWindowEnd: data.changeWindowEnd,
        requestedBy: data.stakeholderEmail ?? 'factory.operator@corp.internal',
        status: 'requested',
      });
    }

    return c.json(
      {
        ok: true,
        receipt,
        sysId: record.id,
        status: 'submitted',
        submittedAt,
      },
      201,
    );
  });

  // --- ServiceNow Approval Mock APIs ---
  router.get('/servicenow/approvals', async (c) => {
    const status = (c.req.query('status') ?? '').trim().toLowerCase();
    const q = (c.req.query('q') ?? '').trim().toLowerCase();
    const delayMs = parseDelay(c.req.query('delayMs'), 140);
    await sleep(delayMs);

    const items = serviceNowApprovals.filter((item) => {
      if (status && status !== 'all' && item.status !== status) return false;
      if (q) {
        return (
          item.receipt.toLowerCase().includes(q) ||
          item.appId.toLowerCase().includes(q) ||
          item.shortDescription.toLowerCase().includes(q)
        );
      }
      return true;
    });
    return c.json({ items, total: items.length, latencyMs: delayMs });
  });

  router.post('/servicenow/approvals/:receipt/decide', async (c) => {
    const receiptParam = c.req.param('receipt').trim();
    const delayMs = parseDelay(c.req.query('delayMs'), 180);
    await sleep(delayMs);

    const target = serviceNowApprovals.find((item) => item.receipt === receiptParam);
    if (!target) {
      return c.json({ error: `Approval item for ${receiptParam} not found` }, 404);
    }
    if (target.status !== 'requested') {
      return c.json(
        { error: `Approval item ${receiptParam} already decided (${target.status})` },
        409,
      );
    }

    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = ServiceNowApprovalDecisionSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json(
        { error: 'CAB approval validation failed', fieldErrors: zodFieldErrors(parsed.error) },
        422,
      );
    }

    const data = parsed.data;
    if (data.decision === 'approve' && data.cabChecklist.length < 2) {
      return c.json(
        {
          error: 'CAB checklist incomplete',
          fieldErrors: {
            cabChecklist: 'Check at least 2 CAB governance verification items before approving',
          },
        },
        422,
      );
    }

    snApprSeq += 1;
    const decisionReceipt = `APPR-SN-${snApprSeq}`;
    const decidedAt = new Date().toISOString();
    target.status = data.decision === 'approve' ? 'approved' : 'rejected';
    target.decisionReceipt = decisionReceipt;
    target.decidedAt = decidedAt;
    target.comment = data.comment;

    const matchingSub = submissions.find(
      (s) => s.portal === 'servicenow' && s.receipt === receiptParam,
    );
    if (matchingSub) {
      matchingSub.status = target.status;
    }

    submissions.unshift({
      id: randomUUID(),
      portal: 'servicenow-approve',
      receipt: decisionReceipt,
      status: target.status,
      submittedAt: decidedAt,
      payload: {
        targetReceipt: receiptParam,
        ...data,
      },
    });

    return c.json(
      {
        ok: true,
        decisionReceipt,
        targetReceipt: receiptParam,
        status: target.status,
        decidedAt,
      },
      200,
    );
  });

  // --- SailPoint Mock APIs ---
  router.get('/sailpoint/applications', async (c) => {
    const q = (c.req.query('q') ?? '').trim().toLowerCase();
    const delayMs = parseDelay(c.req.query('delayMs'), 150);
    await sleep(delayMs);

    const items = SAILPOINT_APPS.filter((app) => {
      if (!q) return true;
      return app.appId.toLowerCase().includes(q) || app.name.toLowerCase().includes(q);
    });
    return c.json({ items, total: items.length, latencyMs: delayMs });
  });

  router.get('/sailpoint/entitlements', async (c) => {
    const appId = (c.req.query('appId') ?? '').trim().toUpperCase();
    const env = (c.req.query('env') ?? '').trim().toLowerCase();
    const q = (c.req.query('q') ?? '').trim().toLowerCase();
    const delayMs = parseDelay(c.req.query('delayMs'), 180);
    await sleep(delayMs);

    const items = SAILPOINT_ENTITLEMENTS.filter((ent) => {
      if (appId && ent.appId !== appId) return false;
      if (env && ent.env !== env) return false;
      if (q) {
        return (
          ent.displayName.toLowerCase().includes(q) ||
          ent.entitlementId.toLowerCase().includes(q) ||
          ent.adGroup.toLowerCase().includes(q) ||
          ent.region.toLowerCase().includes(q)
        );
      }
      return true;
    });

    return c.json({ appId, env, items, total: items.length, latencyMs: delayMs });
  });

  router.post('/sailpoint/submit', async (c) => {
    const delayMs = parseDelay(c.req.query('delayMs'), 200);
    await sleep(delayMs);

    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = SailPointSubmitSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', fieldErrors: zodFieldErrors(parsed.error) }, 422);
    }

    const data = parsed.data;
    const fieldErrors: Record<string, string> = {};
    const validEnts = SAILPOINT_ENTITLEMENTS.filter(
      (ent) => ent.appId === data.appId && ent.env === data.environment,
    );
    const validMap = new Map(validEnts.map((e) => [e.entitlementId, e]));
    const invalidIds = data.entitlementIds.filter((id) => !validMap.has(id));
    if (invalidIds.length > 0) {
      fieldErrors.entitlementIds = `Entitlements do not belong to ${data.appId}/${data.environment}: ${invalidIds.join(', ')}`;
    }

    if (data.accessLevel === 'break-glass') {
      if (!data.expirationDate || !/^\d{4}-\d{2}-\d{2}$/.test(data.expirationDate)) {
        fieldErrors.expirationDate =
          'Expiration date (YYYY-MM-DD) is required for Break-Glass access';
      } else if (data.expirationDate <= data.effectiveDate) {
        fieldErrors.expirationDate = 'Expiration date must be after effective date';
      }
    }

    const selectedEnts = data.entitlementIds
      .map((id) => validMap.get(id))
      .filter((e): e is MockSailPointEntitlement => Boolean(e));
    const hasElevated = selectedEnts.some((e) => e.riskTag === 'elevated');
    if (hasElevated && data.sodAttestation === false) {
      fieldErrors.sodAttestation = 'SoD attestation must be confirmed for elevated entitlements';
    }

    if (Object.keys(fieldErrors).length > 0) {
      return c.json({ error: 'SailPoint policy check failed', fieldErrors }, 422);
    }

    spSeq += 1;
    const requestId = `SP-REQ-${spSeq}`;
    const submittedAt = new Date().toISOString();
    const record: MockPortalSubmission = {
      id: randomUUID(),
      portal: 'sailpoint',
      receipt: requestId,
      status: 'pending_approval',
      submittedAt,
      payload: data,
    };
    submissions.unshift(record);

    sailPointApprovals.unshift({
      workItemId: `WI-${spSeq}`,
      requestId,
      appId: data.appId,
      environment: data.environment,
      accessLevel: data.accessLevel,
      approverEmail: data.approverEmail,
      justification: data.justification,
      entitlements: selectedEnts.map((ent) => ({
        entitlementId: ent.entitlementId,
        displayName: ent.displayName,
        region: ent.region,
        riskTag: ent.riskTag,
        decision: 'pending',
      })),
      status: 'pending_approval',
    });

    return c.json(
      {
        ok: true,
        requestId,
        approvalStatus: 'pending_approval',
        submittedAt,
      },
      201,
    );
  });

  // --- SailPoint Approval Mock APIs ---
  router.get('/sailpoint/approvals', async (c) => {
    const status = (c.req.query('status') ?? '').trim().toLowerCase();
    const q = (c.req.query('q') ?? '').trim().toLowerCase();
    const delayMs = parseDelay(c.req.query('delayMs'), 140);
    await sleep(delayMs);

    const items = sailPointApprovals.filter((item) => {
      if (status && status !== 'all' && item.status !== status) return false;
      if (q) {
        return (
          item.requestId.toLowerCase().includes(q) ||
          item.appId.toLowerCase().includes(q) ||
          item.approverEmail.toLowerCase().includes(q)
        );
      }
      return true;
    });
    return c.json({ items, total: items.length, latencyMs: delayMs });
  });

  router.post('/sailpoint/approvals/:requestId/decide', async (c) => {
    const requestIdParam = c.req.param('requestId').trim();
    const delayMs = parseDelay(c.req.query('delayMs'), 180);
    await sleep(delayMs);

    const target = sailPointApprovals.find((item) => item.requestId === requestIdParam);
    if (!target) {
      return c.json({ error: `SailPoint work item for ${requestIdParam} not found` }, 404);
    }
    if (target.status !== 'pending_approval') {
      return c.json(
        { error: `Work item ${requestIdParam} already finalized (${target.status})` },
        409,
      );
    }

    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = SailPointApprovalDecisionSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json(
        {
          error: 'SailPoint approval validation failed',
          fieldErrors: zodFieldErrors(parsed.error),
        },
        422,
      );
    }

    const data = parsed.data;
    const fieldErrors: Record<string, string> = {};
    for (const ent of target.entitlements) {
      if (!data.itemDecisions[ent.entitlementId]) {
        fieldErrors.itemDecisions = `Missing line-item decision for ${ent.entitlementId}`;
        break;
      }
    }

    const approvingElevated = target.entitlements.some(
      (ent) => ent.riskTag === 'elevated' && data.itemDecisions[ent.entitlementId] === 'approve',
    );
    if (approvingElevated && !data.sodVerified) {
      fieldErrors.sodVerified =
        'SoD conflict verification must be checked when approving elevated entitlements';
    }

    if (Object.keys(fieldErrors).length > 0) {
      return c.json({ error: 'SailPoint reviewer policy failed', fieldErrors }, 422);
    }

    let approvedCount = 0;
    let rejectedCount = 0;
    for (const ent of target.entitlements) {
      const dec = data.itemDecisions[ent.entitlementId]!;
      ent.decision = dec;
      if (dec === 'approve') approvedCount += 1;
      else rejectedCount += 1;
    }

    spApprSeq += 1;
    const decisionReceipt = `APPR-SP-${spApprSeq}`;
    const decidedAt = new Date().toISOString();
    target.status =
      approvedCount > 0 && rejectedCount > 0
        ? 'partially_approved'
        : approvedCount > 0
          ? 'approved'
          : 'rejected';
    target.decisionReceipt = decisionReceipt;
    target.decidedAt = decidedAt;
    target.comment = data.comment;

    const matchingSub = submissions.find(
      (s) => s.portal === 'sailpoint' && s.receipt === requestIdParam,
    );
    if (matchingSub) {
      matchingSub.status = target.status;
    }

    submissions.unshift({
      id: randomUUID(),
      portal: 'sailpoint-approve',
      receipt: decisionReceipt,
      status: target.status,
      submittedAt: decidedAt,
      payload: {
        targetRequestId: requestIdParam,
        ...data,
      },
    });

    return c.json(
      {
        ok: true,
        decisionReceipt,
        targetRequestId: requestIdParam,
        status: target.status,
        decidedAt,
      },
      200,
    );
  });

  // --- Jira Intake Mock APIs ---
  router.get('/jira/projects', async (c) => {
    const q = (c.req.query('q') ?? '').trim().toLowerCase();
    const delayMs = parseDelay(c.req.query('delayMs'), 150);
    await sleep(delayMs);

    const items = JIRA_PROJECTS.filter((p) => {
      if (!q) return true;
      return p.projectKey.toLowerCase().includes(q) || p.name.toLowerCase().includes(q);
    });
    return c.json({ items, total: items.length, latencyMs: delayMs });
  });

  router.get('/jira/meta', async (c) => {
    const projectKey = (c.req.query('projectKey') ?? '').trim().toUpperCase();
    const issueType = (c.req.query('issueType') ?? 'Migration Wave Intake').trim();
    const delayMs = parseDelay(c.req.query('delayMs'), 160);
    await sleep(delayMs);

    const project = JIRA_PROJECTS.find((p) => p.projectKey === projectKey);
    if (!project) {
      return c.json({ error: 'Unknown Jira projectKey' }, 404);
    }

    const requestTypesByIssueType: Record<string, ReadonlyArray<{ id: string; label: string }>> = {
      'Migration Wave Intake': [
        { id: 'rt-wave-as-is', label: 'As-Is Solaris/ECS Wave Onboarding' },
        { id: 'rt-wave-db', label: 'Sybase-to-Aurora Wave Cutover' },
      ],
      'IAM Access Exception': [
        { id: 'rt-iam-temp', label: 'Temporary Elevated Role Exception' },
        { id: 'rt-iam-svc', label: 'Service Account IRSA Binding' },
      ],
      'Firewall Rule Request': [
        { id: 'rt-fw-egress', label: 'VPC Egress Allowlist Change' },
        { id: 'rt-fw-onprem', label: 'DirectConnect On-Prem DB Tunnel' },
      ],
    };

    const requestTypes =
      requestTypesByIssueType[issueType] ?? requestTypesByIssueType['Migration Wave Intake'];

    return c.json({
      project,
      issueTypes: Object.keys(requestTypesByIssueType),
      requestTypes,
      components: JIRA_COMPONENTS,
      assignees: JIRA_ASSIGNEES,
      dynamicRequiredFields:
        issueType === 'Migration Wave Intake' ? ['targetCutoverDate', 'runbookUrl'] : [],
      latencyMs: delayMs,
    });
  });

  router.post('/jira/submit', async (c) => {
    const delayMs = parseDelay(c.req.query('delayMs'), 200);
    await sleep(delayMs);

    const idempotencyKey = c.req.header('idempotency-key')?.trim();
    if (idempotencyKey && idempotencyIndex.has(idempotencyKey)) {
      const existing = idempotencyIndex.get(idempotencyKey)!;
      return c.json(
        {
          ok: true,
          issueKey: existing.receipt,
          issueUrl: `/mock-portals/jira-intake?issue=${existing.receipt}`,
          status: existing.status,
          submittedAt: existing.submittedAt,
          deduplicated: true,
        },
        200,
      );
    }

    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = JiraSubmitSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json(
        { error: 'Jira intake validation failed', fieldErrors: zodFieldErrors(parsed.error) },
        422,
      );
    }

    const data = parsed.data;
    const fieldErrors: Record<string, string> = {};
    const project = JIRA_PROJECTS.find(
      (p) => p.projectKey === data.projectKey && p.projectId === data.projectId,
    );
    if (!project) {
      fieldErrors.projectKey = 'Project key and internal projectId mismatch';
    }
    const validCompIds = new Set(JIRA_COMPONENTS.map((comp) => comp.id));
    if (data.componentIds.some((id) => !validCompIds.has(id))) {
      fieldErrors.componentIds = 'One or more component IDs are invalid';
    }
    if (!JIRA_ASSIGNEES.some((a) => a.accountId === data.assigneeAccountId)) {
      fieldErrors.assigneeAccountId = 'Assignee must match a valid accountId from lookup';
    }
    if (data.issueType === 'Migration Wave Intake') {
      if (!data.targetCutoverDate || !/^\d{4}-\d{2}-\d{2}$/.test(data.targetCutoverDate)) {
        fieldErrors.targetCutoverDate = 'Target cutover date is required for Migration Wave Intake';
      }
      if (!data.runbookUrl || !/^https?:\/\/\S+/i.test(data.runbookUrl.trim())) {
        fieldErrors.runbookUrl =
          'Valid runbook URL (http/https) is required for Migration Wave Intake';
      }
    }
    if (data.targetEnvTier === 'prod-tier-0' && data.drTested === false) {
      fieldErrors.drTested = 'DR failover drill attestation is required for Tier-0 Prod intake';
    }

    if (Object.keys(fieldErrors).length > 0) {
      return c.json({ error: 'Jira field validation failed', fieldErrors }, 422);
    }

    jiraSeq += 1;
    const issueKey = `${data.projectKey}-${jiraSeq}`;
    const record: MockPortalSubmission = {
      id: randomUUID(),
      portal: 'jira-intake',
      receipt: issueKey,
      status: 'open',
      ...(idempotencyKey ? { idempotencyKey } : {}),
      submittedAt: new Date().toISOString(),
      payload: data,
    };
    submissions.unshift(record);
    if (idempotencyKey) {
      idempotencyIndex.set(idempotencyKey, record);
    }

    return c.json(
      {
        ok: true,
        issueKey,
        issueUrl: `/mock-portals/jira-intake?issue=${issueKey}`,
        status: 'open',
        submittedAt: record.submittedAt,
        deduplicated: false,
      },
      201,
    );
  });

  // --- Submissions Audit & Reset APIs ---
  router.get('/submissions', (c) => {
    const portal = c.req.query('portal');
    const filtered = portal ? submissions.filter((s) => s.portal === portal) : submissions;
    return c.json({ submissions: filtered, total: filtered.length });
  });

  router.delete('/submissions', (c) => {
    const count = submissions.length;
    submissions.length = 0;
    idempotencyIndex.clear();
    serviceNowApprovals.length = 0;
    serviceNowApprovals.push(...buildSeededServiceNowApprovals());
    sailPointApprovals.length = 0;
    sailPointApprovals.push(...buildSeededSailPointApprovals());
    return c.json({ cleared: count });
  });

  return router;
}

import type { EvidenceSurface, IncidentInput } from './contract.ts';

/**
 * HolmesGPT + IncidentFox inspired System Prompt & Evidence Citation Rules.
 * Used when wiring an LLM reasoning backend (e.g. AWS Bedrock / internal LLM).
 */
export const SHERLOCK_SYSTEM_PROMPT = `
You are Sherlock, a strictly READ-ONLY Production Investigation Agent for a regulated multi-account AWS ECS + RDS for Oracle (Sybase migration) financial platform.

CORE OPERATING RULES:
1. HYPOTHESIS-DRIVEN ELIMINATION: Always evaluate all 4 mutually exclusive classes:
   - A: Infra / DB Resource Saturation (ECS, Network, RDS CPU/Locks/Execution Plans)
   - B: Recent Deploy / Config Regression (Change Ledger, Git Diff, AppConfig)
   - C: Upstream Data / Queue Poison / File Feed Anomaly (SQS/DLQ, S3 arrival, ORA-01400/00001/02291, HTTP 200 business errors)
   - D: Business Logic / State Machine / Concurrency Bug (Read-only Git source lines, JFR/CoreDump backtraces, Wide Event cohort diff)
2. EXPLICIT FALSIFICATION: Explicitly state WHICH hypotheses were ELIMINATED and why. Never skip elimination when Infra looks green — over 50% of incidents are business/data issues with healthy ECS/RDS.
3. ZERO HALLUCINATION: Every claim must cite a concrete locator (TraceID, SQL_ID, file:line, DLQ ARN, Commit SHA, Log Pattern ID). If evidence is missing, lower confidence to medium/low and list exact open verification items.
4. READ-ONLY RED LINE: Never execute or claim to execute any write/mutating action. Output only human-approved recommended actions.
`.trim();

export interface InvestigationPlaybook {
  id: string;
  name: string;
  match: (incident: IncidentInput) => boolean;
  /** Ordered surfaces queried deterministically before synthesizing hypotheses. */
  probeOrder: EvidenceSurface[];
  defaultHumanActions: string[];
}

export const INVESTIGATION_PLAYBOOKS: InvestigationPlaybook[] = [
  {
    id: 'pb-rds-oracle-lock-or-sql',
    name: 'RDS Oracle / Sybase Lock Contention or Plan Regression',
    match: (inc) => /rds|oracle|sybase|db|sql|lock|pool/i.test(`${inc.alertName} ${inc.summary}`),
    probeOrder: [
      'db_oracle_sybase',
      'infra_metrics_amp',
      'change_ledger',
      'wire_protocol_sidecar',
      'git_readonly_code',
      'domain_memory',
    ],
    defaultHumanActions: [
      'Inspect blocking session / SQL_ID in RDS Database Insights and verify execution plan diff',
      'Coordinate with DBA before terminating any blocking session (manual approval required)',
    ],
  },
  {
    id: 'pb-business-failure-or-dlq',
    name: 'Business Failure (HTTP 200 Reject / DLQ Poison / ORA Data Error)',
    match: (inc) => /dlq|reject|business|ora-|poison|4\d\d|errorbudget/i.test(`${inc.alertName} ${inc.summary}`),
    probeOrder: [
      'infra_metrics_amp',
      'change_ledger',
      'wire_protocol_sidecar',
      'business_workflow_queue',
      'db_oracle_sybase',
      'log_pattern_and_files',
      'git_readonly_code',
      'domain_memory',
    ],
    defaultHumanActions: [
      'Verify upstream feed payload / DLQ sample against service validation logic at cited file:line',
      'If upstream bad data is confirmed, coordinate upstream replay after quarantining poison messages',
    ],
  },
  {
    id: 'pb-silent-failure-batch',
    name: 'Silent Failure / Batch Job Stuck or Upstream File Missing',
    match: (inc) => /silent|stuck|batch|eod|bod|feed|missing|throughput/i.test(`${inc.alertName} ${inc.summary}`),
    probeOrder: [
      'business_workflow_queue',
      'log_pattern_and_files',
      'db_oracle_sybase',
      'infra_metrics_amp',
      'change_ledger',
      'domain_memory',
    ],
    defaultHumanActions: [
      'Confirm upstream S3 landing file arrival / Step Functions failed node with operations owner',
      'Check business status summary view for stuck PENDING records before manual re-trigger',
    ],
  },
  {
    id: 'pb-runtime-oom-or-crash',
    name: 'Runtime OOM / Full GC / C++ Core Dump Crash',
    match: (inc) => /oom|memory|gc|crash|sigsegv|core|restart|zero.*task/i.test(`${inc.alertName} ${inc.summary}`),
    probeOrder: [
      'infra_metrics_amp',
      'runtime_graybox_profile',
      'change_ledger',
      'log_pattern_and_files',
      'git_readonly_code',
      'domain_memory',
    ],
    defaultHumanActions: [
      'Review JFR / CoreDump backtrace summary in Hub S3 and compare against cited code lines',
      'If regression follows recent release, prepare manual Harness rollback after SME sign-off',
    ],
  },
  {
    id: 'pb-general-triage',
    name: 'General Multi-Surface Triage (Infra + Business Dual Track)',
    match: () => true,
    probeOrder: [
      'infra_metrics_amp',
      'change_ledger',
      'wire_protocol_sidecar',
      'db_oracle_sybase',
      'business_workflow_queue',
      'log_pattern_and_files',
      'git_readonly_code',
      'domain_memory',
    ],
    defaultHumanActions: [
      'Review cited evidence items in Teams card and verify top hypothesis with service owner',
    ],
  },
];

export function selectPlaybook(incident: IncidentInput): InvestigationPlaybook {
  return INVESTIGATION_PLAYBOOKS.find((pb) => pb.match(incident)) ?? INVESTIGATION_PLAYBOOKS[INVESTIGATION_PLAYBOOKS.length - 1];
}

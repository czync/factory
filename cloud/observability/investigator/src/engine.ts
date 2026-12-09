import {
  incidentInputSchema,
  investigationReportSchema,
  type ConfidenceLevel,
  type EvidenceItem,
  type HypothesisEvaluation,
  type IncidentInput,
  type InvestigationReport,
} from './contract.ts';
import type { DomainMemoryStore, ProbeFinding } from './memory.ts';
import { selectPlaybook } from './runbooks.ts';
import type { ReadOnlyToolRegistry } from './tools.ts';

export interface SherlockEngineDeps {
  tools: ReadOnlyToolRegistry;
  memory: DomainMemoryStore;
}

function hasSignal(findings: ProbeFinding[], pattern: RegExp): ProbeFinding[] {
  return findings.filter((f) => !f.healthy && f.signals.some((s) => pattern.test(s)));
}

function idsOf(findings: ProbeFinding[]): string[] {
  return findings.flatMap((f) => f.evidence.map((e) => e.id));
}

/**
 * Deterministic Hypothesis-Driven Elimination Engine.
 * Evaluates all 4 mutually exclusive hypothesis classes (Infra/DB, Deploy/Config, Upstream/Data/Queue, Business Logic/State)
 * and enforces strict anti-hallucination evidence validation via Zod before emitting any report.
 */
export async function investigateIncident(
  rawInput: IncidentInput,
  deps: SherlockEngineDeps,
): Promise<InvestigationReport> {
  const incident = incidentInputSchema.parse(rawInput);
  const playbook = selectPlaybook(incident);

  const findings: ProbeFinding[] = [];
  const allEvidence: EvidenceItem[] = [];

  // 1. Execute read-only probes in playbook order
  for (const surface of playbook.probeOrder) {
    if (surface === 'domain_memory') continue;
    const tool = deps.tools.get(surface);
    if (!tool) continue;
    const finding = await tool.run(incident);
    findings.push(finding);
    allEvidence.push(...finding.evidence);
  }

  // 2. Query Domain Memory for matching historical postmortems
  const matchedCases = await deps.memory.searchSimilarCases(incident);
  for (const c of matchedCases) {
    allEvidence.push({
      id: `mem-${c.id}`,
      surface: 'domain_memory',
      locator: `postmortem:${c.id}`,
      summary: `Matched past case (${c.confirmedAt}): ${c.rootCauseSummary}`,
      observedAt: c.confirmedAt,
    });
  }

  // 3. Evaluate all 4 hypotheses with explicit ELIMINATION vs CONFIRMATION
  const infraHits = hasSignal(findings, /^(ecs_oom|ecs_zero_tasks|rds_cpu_high|rds_lock_wait|jvm_gc_spike|pool_saturated)$/i);
  const infraHealthy = findings.filter((f) => f.surface === 'infra_metrics_amp' && f.healthy);

  const deployHits = hasSignal(findings, /^(recent_deploy|config_changed|schema_changed)$/i);
  const deployHealthy = findings.filter((f) => f.surface === 'change_ledger' && f.healthy);

  const upstreamDataHits = hasSignal(
    findings,
    /^(dlq_spike|ora_data_error|http200_business_reject|s3_feed_missing|s3_feed_empty|cohort_isolated)$/i,
  );

  const logicStateHits = hasSignal(
    findings,
    /^(code_boundary_bug|cpp_sigsegv_backtrace|stuck_business_state|new_info_log_pattern|circuit_breaker_open)$/i,
  );

  const hypotheses: HypothesisEvaluation[] = [
    {
      category: 'infra_or_db_saturation',
      statement: 'ECS compute, network, JVM saturation, or RDS Oracle/Sybase lock/CPU bottleneck',
      status: infraHits.length > 0 ? 'confirmed' : infraHealthy.length > 0 ? 'eliminated' : 'inconclusive',
      rationale:
        infraHits.length > 0
          ? `Detected infra/DB saturation signals: ${infraHits.flatMap((f) => f.signals).join(', ')}`
          : infraHealthy.length > 0
            ? 'ECS CPU/Memory, JVM GC, and RDS saturation metrics are within normal baseline.'
            : 'Insufficient infra metrics collected to rule out saturation.',
      evidenceIds: idsOf(infraHits.length > 0 ? infraHits : infraHealthy),
    },
    {
      category: 'deploy_or_config_regression',
      statement: 'Recent code release, Harness deployment, or business configuration change regression',
      status: deployHits.length > 0 ? 'confirmed' : deployHealthy.length > 0 ? 'eliminated' : 'inconclusive',
      rationale:
        deployHits.length > 0
          ? `Detected recent change correlation: ${deployHits.flatMap((f) => f.signals).join(', ')}`
          : deployHealthy.length > 0
            ? 'No recent deployments or configuration changes recorded in Change Ledger window.'
            : 'Change Ledger unavailable for this service.',
      evidenceIds: idsOf(deployHits.length > 0 ? deployHits : deployHealthy),
    },
    {
      category: 'upstream_data_or_queue_poison',
      statement: 'Upstream feed anomaly, DLQ poison messages, HTTP 200 business rejects, or ORA data constraint violation',
      status: upstreamDataHits.length > 0 ? 'confirmed' : 'eliminated',
      rationale:
        upstreamDataHits.length > 0
          ? `Detected business data / upstream signals: ${upstreamDataHits.flatMap((f) => f.signals).join(', ')}`
          : 'No DLQ spike, missing S3 feed, HTTP 200 reject surge, or ORA data constraint errors observed.',
      evidenceIds: idsOf(upstreamDataHits),
    },
    {
      category: 'business_logic_or_state_bug',
      statement: 'Application business logic edge case, state-machine stall, or unhandled code exception',
      status: logicStateHits.length > 0 ? 'confirmed' : 'eliminated',
      rationale:
        logicStateHits.length > 0
          ? `Detected application logic / state signals: ${logicStateHits.flatMap((f) => f.signals).join(', ')}`
          : 'No unhandled code boundary bug, crash backtrace, or stuck state-machine evidence found.',
      evidenceIds: idsOf(logicStateHits),
    },
  ];

  // 4. Synthesize probable root cause & confidence (strictly evidence-gated)
  const confirmed = hypotheses.filter((h) => h.status === 'confirmed' && h.evidenceIds.length > 0);
  let confidence: ConfidenceLevel = 'low';
  let probableRootCause = `Inconclusive triage for ${incident.serviceName}: no strong anomaly signals confirmed across queried surfaces.`;
  const openVerificationItems: string[] = [];

  if (confirmed.length > 0 && allEvidence.length > 0) {
    confidence = allEvidence.length >= 2 ? 'high' : 'medium';
    probableRootCause = confirmed.map((h) => `${h.category}: ${h.rationale}`).join(' | ');
  } else {
    openVerificationItems.push('Check Splunk full logs for service_name and verify with service owner.');
  }

  const suggestedHumanActions = [
    ...playbook.defaultHumanActions,
    ...matchedCases.map((c) => `Past postmortem (${c.id}) runbook: ${c.resolutionRunbook}`),
  ].slice(0, 5);

  // 5. Enforce anti-hallucination schema before returning
  return investigationReportSchema.parse({
    incidentId: incident.incidentId,
    serviceName: incident.serviceName,
    env: incident.env,
    playbookId: playbook.id,
    probableRootCause,
    confidence,
    hypotheses,
    evidence: allEvidence,
    matchedPostmortemIds: matchedCases.map((c) => c.id),
    suggestedHumanActions,
    openVerificationItems,
    readOnlyAttestation: 'READ_ONLY_VERIFIED_NO_MUTATIONS',
    generatedAt: new Date().toISOString(),
  });
}

/**
 * Formats a KeepHQ-compatible callback payload so KeepHQ Workflow 02 routes to MS Teams & ServiceNow.
 */
export function formatKeepCallbackPayload(incident: IncidentInput, report: InvestigationReport) {
  const eliminated = report.hypotheses
    .filter((h) => h.status === 'eliminated')
    .map((h) => `${h.category} (${h.rationale})`)
    .join('; ');

  const evidenceSummary = report.evidence
    .map((e) => `[${e.surface}] ${e.locator}: ${e.summary}`)
    .join(' | ');

  return {
    source: 'sherlock-investigator',
    fingerprint: incident.incidentId,
    service: report.serviceName,
    name: incident.alertName,
    severity: incident.severity,
    description: report.probableRootCause,
    labels: {
      env: report.env,
      tier: incident.tier,
      confidence: report.confidence,
      route_servicenow: String(incident.routeServiceNow),
      eliminated_summary: eliminated || 'None eliminated',
      evidence_summary: evidenceSummary || 'No evidence collected',
      suggested_actions: report.suggestedHumanActions.join(' ; '),
    },
  };
}

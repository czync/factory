import { z } from 'zod';

/**
 * Canonical input received from KeepHQ webhook (or Factory CLI manual trigger).
 */
export const incidentInputSchema = z.strictObject({
  incidentId: z.string().min(1).max(128),
  serviceName: z.string().regex(/^[a-z][a-z0-9-]{2,48}$/),
  domain: z.string().min(1).max(64),
  env: z.enum(['dev', 'qa', 'uat', 'prod']),
  tier: z.enum(['p0', 'p1', 'p2']),
  severity: z.enum(['critical', 'warning', 'info']),
  accountId: z.string().min(4).max(32),
  rdsInstanceId: z.string().max(128).optional(),
  alertName: z.string().min(1).max(160),
  summary: z.string().min(1).max(1000),
  source: z.enum(['prometheus', 'cloudwatch', 'eventbridge', 'manual']),
  firedAt: z.string().min(1),
  routeServiceNow: z.boolean().default(false),
});
export type IncidentInput = z.infer<typeof incidentInputSchema>;

/**
 * Every claim in a Sherlock RCA report MUST cite concrete, read-only evidence.
 */
export const evidenceSurfaceSchema = z.enum([
  'infra_metrics_amp',
  'wire_protocol_sidecar',
  'db_oracle_sybase',
  'runtime_graybox_profile',
  'log_pattern_and_files',
  'business_workflow_queue',
  'app_diag_contract_b2',
  'git_readonly_code',
  'change_ledger',
  'domain_memory',
]);
export type EvidenceSurface = z.infer<typeof evidenceSurfaceSchema>;

export const evidenceItemSchema = z.strictObject({
  id: z.string().min(1).max(64),
  surface: evidenceSurfaceSchema,
  locator: z.string().min(1).max(256), // e.g. TraceID, SQL_ID, file:line, DLQ ARN, Commit SHA
  summary: z.string().min(1).max(500),
  observedAt: z.string().min(1),
});
export type EvidenceItem = z.infer<typeof evidenceItemSchema>;

/**
 * Four mutually exclusive hypothesis classes for Sherlock elimination reasoning.
 */
export const hypothesisCategorySchema = z.enum([
  'infra_or_db_saturation',
  'deploy_or_config_regression',
  'upstream_data_or_queue_poison',
  'business_logic_or_state_bug',
]);
export type HypothesisCategory = z.infer<typeof hypothesisCategorySchema>;

export const hypothesisStatusSchema = z.enum(['confirmed', 'eliminated', 'inconclusive']);
export type HypothesisStatus = z.infer<typeof hypothesisStatusSchema>;

export const hypothesisEvaluationSchema = z.strictObject({
  category: hypothesisCategorySchema,
  statement: z.string().min(1).max(300),
  status: hypothesisStatusSchema,
  rationale: z.string().min(1).max(500),
  evidenceIds: z.array(z.string().min(1)).max(20),
});
export type HypothesisEvaluation = z.infer<typeof hypothesisEvaluationSchema>;

export const confidenceLevelSchema = z.enum(['high', 'medium', 'low']);
export type ConfidenceLevel = z.infer<typeof confidenceLevelSchema>;

/**
 * Final evidence-backed RCA Report with structural anti-hallucination enforcement:
 * - High confidence REQUIRES at least 1 cited evidence item and 1 confirmed hypothesis.
 * - Suggested actions are strictly human-executed recommendations (never auto-run).
 */
export const investigationReportSchema = z
  .strictObject({
    incidentId: z.string().min(1),
    serviceName: z.string().min(1),
    env: z.enum(['dev', 'qa', 'uat', 'prod']),
    playbookId: z.string().min(1),
    probableRootCause: z.string().min(1).max(600),
    confidence: confidenceLevelSchema,
    hypotheses: z.array(hypothesisEvaluationSchema).min(4).max(4),
    evidence: z.array(evidenceItemSchema),
    matchedPostmortemIds: z.array(z.string()),
    suggestedHumanActions: z.array(z.string().min(1).max(300)).min(1).max(5),
    openVerificationItems: z.array(z.string().min(1).max(300)).max(5),
    readOnlyAttestation: z.literal('READ_ONLY_VERIFIED_NO_MUTATIONS'),
    generatedAt: z.string().min(1),
  })
  .superRefine((report, ctx) => {
    const evidenceIdSet = new Set(report.evidence.map((e) => e.id));
    for (const h of report.hypotheses) {
      for (const eid of h.evidenceIds) {
        if (!evidenceIdSet.has(eid)) {
          ctx.addIssue({
            code: 'custom',
            message: `Hypothesis ${h.category} cites unknown evidenceId: ${eid}`,
          });
        }
      }
    }
    if (report.confidence === 'high') {
      if (report.evidence.length === 0) {
        ctx.addIssue({
          code: 'custom',
          message: 'Anti-hallucination guard: high confidence requires at least one concrete evidence item.',
        });
      }
      const hasConfirmed = report.hypotheses.some((h) => h.status === 'confirmed' && h.evidenceIds.length > 0);
      if (!hasConfirmed) {
        ctx.addIssue({
          code: 'custom',
          message: 'Anti-hallucination guard: high confidence requires a confirmed hypothesis backed by evidence.',
        });
      }
    }
  });

export type InvestigationReport = z.infer<typeof investigationReportSchema>;

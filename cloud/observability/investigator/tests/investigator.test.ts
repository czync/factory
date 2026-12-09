import assert from 'node:assert/strict';
import test from 'node:test';
import { investigationReportSchema, type IncidentInput } from '../src/contract.ts';
import { formatKeepCallbackPayload, investigateIncident } from '../src/engine.ts';
import { InMemoryDomainMemory } from '../src/memory.ts';
import { ReadOnlyToolRegistry } from '../src/tools.ts';

const baseBusinessIncident: IncidentInput = {
  incidentId: 'inc-biz-20261209-01',
  serviceName: 'custody-bond-settlement',
  domain: 'settlement',
  env: 'prod',
  tier: 'p0',
  severity: 'critical',
  accountId: '111122223333',
  rdsInstanceId: 'rds-oracle-settlement-prod',
  alertName: 'CustodyBondSettlementHighErrorBudgetBurn',
  summary: 'HTTP 200 business reject rate spiked and DLQ messages accumulating',
  source: 'prometheus',
  firedAt: '2026-12-09T01:30:00Z',
  routeServiceNow: true,
};

test('solves business-layer incident when ECS and RDS infra are completely green', async () => {
  const registry = new ReadOnlyToolRegistry();

  // Infra & Change Ledger are healthy (should be explicitly ELIMINATED)
  registry.register({
    id: 'read-amp-infra-metrics',
    surface: 'infra_metrics_amp',
    accessMode: 'read-only',
    description: 'Reads AMP ECS/JVM/RDS saturation baseline',
    run: async () => ({
      surface: 'infra_metrics_amp',
      healthy: true,
      signals: [],
      evidence: [
        {
          id: 'ev-infra-1',
          surface: 'infra_metrics_amp',
          locator: 'amp:custody-bond-settlement:15m',
          summary: 'ECS CPU 18%, Memory 42%, JVM GC <10ms, RDS CPU 14% (all green)',
          observedAt: '2026-12-09T01:31:00Z',
        },
      ],
    }),
  });

  registry.register({
    id: 'read-change-ledger',
    surface: 'change_ledger',
    accessMode: 'read-only',
    description: 'Reads DynamoDB deployment history',
    run: async () => ({
      surface: 'change_ledger',
      healthy: true,
      signals: [],
      evidence: [
        {
          id: 'ev-chg-1',
          surface: 'change_ledger',
          locator: 'dynamodb:change-ledger:custody-bond-settlement',
          summary: 'No deployments or config changes in last 14 days',
          observedAt: '2026-12-09T01:31:02Z',
        },
      ],
    }),
  });

  // External Surface 1 (Sidecar) + Surface 2 (Oracle ORA-01400) + Read-Only Git catch the business bug!
  registry.register({
    id: 'read-sidecar-wire-errors',
    surface: 'wire_protocol_sidecar',
    accessMode: 'read-only',
    description: 'Reads masked HTTP 200 business reject cohort diff',
    run: async () => ({
      surface: 'wire_protocol_sidecar',
      healthy: false,
      signals: ['http200_business_reject', 'cohort_isolated'],
      evidence: [
        {
          id: 'ev-wire-1',
          surface: 'wire_protocol_sidecar',
          locator: 'trace:9f84b2c1e001',
          summary: '100% of HTTP 200 business rejects (E4021) isolated to x-upstream-source=FEED_B',
          observedAt: '2026-12-09T01:31:05Z',
        },
      ],
    }),
  });

  registry.register({
    id: 'read-oracle-db-insights',
    surface: 'db_oracle_sybase',
    accessMode: 'read-only',
    description: 'Reads Oracle error stack and read-only business status view',
    run: async () => ({
      surface: 'db_oracle_sybase',
      healthy: false,
      signals: ['ora_data_error'],
      evidence: [
        {
          id: 'ev-db-1',
          surface: 'db_oracle_sybase',
          locator: 'oracle:SQL_ID=7g8h9j0k1m',
          summary: 'ORA-01400: cannot insert NULL into SETTLEMENT_DATE (412 occurrences from FEED_B)',
          observedAt: '2026-12-09T01:31:08Z',
        },
      ],
    }),
  });

  registry.register({
    id: 'read-git-source-code',
    surface: 'git_readonly_code',
    accessMode: 'read-only',
    description: 'Reads exact Java/C++ source lines from Git',
    run: async () => ({
      surface: 'git_readonly_code',
      healthy: false,
      signals: ['code_boundary_bug'],
      evidence: [
        {
          id: 'ev-git-1',
          surface: 'git_readonly_code',
          locator: 'SettlementMapper.java:184@commit:abc1234',
          summary: 'Unchecked null mapping on settlementDate when upstream omits optional holiday field',
          observedAt: '2026-12-09T01:31:12Z',
        },
      ],
    }),
  });

  const memory = new InMemoryDomainMemory([
    {
      id: 'PM-2026-014',
      serviceName: 'custody-bond-settlement',
      symptomKeywords: ['dlq', 'reject', 'ora-01400'],
      rootCauseSummary: 'FEED_B holiday calendar omits settlementDate causing ORA-01400',
      resolutionRunbook: 'Quarantine FEED_B DLQ batch and notify market-data ops for corrected feed',
      confirmedAt: '2026-10-15T09:00:00Z',
    },
  ]);

  const report = await investigateIncident(baseBusinessIncident, { tools: registry, memory });

  assert.equal(report.confidence, 'high');
  assert.equal(report.readOnlyAttestation, 'READ_ONLY_VERIFIED_NO_MUTATIONS');
  assert.equal(report.hypotheses.find((h) => h.category === 'infra_or_db_saturation')?.status, 'eliminated');
  assert.equal(report.hypotheses.find((h) => h.category === 'deploy_or_config_regression')?.status, 'eliminated');
  assert.equal(report.hypotheses.find((h) => h.category === 'upstream_data_or_queue_poison')?.status, 'confirmed');
  assert.equal(report.hypotheses.find((h) => h.category === 'business_logic_or_state_bug')?.status, 'confirmed');
  assert.deepEqual(report.matchedPostmortemIds, ['PM-2026-014']);

  const keepPayload = formatKeepCallbackPayload(baseBusinessIncident, report);
  assert.equal(keepPayload.source, 'sherlock-investigator');
  assert.equal(keepPayload.labels.route_servicenow, 'true');
  assert.match(keepPayload.labels.eliminated_summary, /infra_or_db_saturation/);
  assert.match(keepPayload.labels.evidence_summary, /SettlementMapper\.java:184/);
});

test('read-only guardrail rejects registering any write/mutating tool', () => {
  const registry = new ReadOnlyToolRegistry();
  assert.throws(() => {
    registry.register({
      id: 'rollback-ecs-deployment',
      surface: 'infra_metrics_amp',
      accessMode: 'read-only',
      description: 'Should be blocked by forbidden write pattern',
      run: async () => ({ surface: 'infra_metrics_amp', healthy: true, signals: [], evidence: [] }),
    });
  }, /Security guardrail violation/);
});

test('anti-hallucination schema rejects high-confidence report with zero evidence', () => {
  assert.throws(() => {
    investigationReportSchema.parse({
      incidentId: 'inc-fake',
      serviceName: 'custody-bond-settlement',
      env: 'prod',
      playbookId: 'pb-general-triage',
      probableRootCause: 'Probably a network blip',
      confidence: 'high',
      hypotheses: [
        { category: 'infra_or_db_saturation', statement: 'A', status: 'confirmed', rationale: 'guess', evidenceIds: [] },
        { category: 'deploy_or_config_regression', statement: 'B', status: 'eliminated', rationale: 'x', evidenceIds: [] },
        { category: 'upstream_data_or_queue_poison', statement: 'C', status: 'eliminated', rationale: 'x', evidenceIds: [] },
        { category: 'business_logic_or_state_bug', statement: 'D', status: 'eliminated', rationale: 'x', evidenceIds: [] },
      ],
      evidence: [],
      matchedPostmortemIds: [],
      suggestedHumanActions: ['Check logs'],
      openVerificationItems: [],
      readOnlyAttestation: 'READ_ONLY_VERIFIED_NO_MUTATIONS',
      generatedAt: '2026-12-09T01:35:00Z',
    });
  }, /Anti-hallucination guard/);
});

import { z } from 'zod';

export const workerModes = z.enum(['pr-reviewer', 'kb-builder']);
export const reviewRiskTiers = z.enum(['quick', 'standard', 'deep']);
export type ReviewRiskTier = z.infer<typeof reviewRiskTiers>;
export const reviewSourceTools = z.enum(['copilot-squad', 'blitzy', 'human', 'unknown']);
export type ReviewSourceTool = z.infer<typeof reviewSourceTools>;
export const findingDispositionStatus = z.enum([
  'open',
  'fixed',
  'dismissed_fp',
  'intentional',
  'ignored',
  'pre_existing',
]);
export type FindingDispositionStatus = z.infer<typeof findingDispositionStatus>;

export const priorFindingSchema = z.strictObject({
  fingerprint: z.string().min(1).max(128),
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
  category: z.string().min(1).max(64),
  file: z.string().max(512).optional(),
  line: z.number().int().positive().optional(),
  message: z.string().min(1).max(512),
  status: findingDispositionStatus.optional(),
});
export type PriorFinding = z.infer<typeof priorFindingSchema>;

const commit = z.string().regex(/^[0-9a-f]{40}$/);
const common = {
  jobId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/),
  appId: z.string().regex(/^[A-Z0-9][A-Z0-9_-]{1,31}$/i),
  repo: z
    .string()
    .max(201)
    .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*$/),
  initiatorUser: z.string().trim().min(1).max(256),
};
export const invocationSchema = z.discriminatedUnion('workerMode', [
  z.strictObject({
    ...common,
    workerMode: z.literal('pr-reviewer'),
    prNumber: z.number().int().positive(),
    baseSha: commit,
    headSha: commit,
    prTitle: z.string().trim().min(1).max(256).optional(),
    prBody: z.string().max(4000).optional(),
    sourceTool: reviewSourceTools.optional(),
    reviewRound: z.number().int().min(1).max(20).optional(),
    previousReviewedHeadSha: commit.optional(),
    priorFindings: z.array(priorFindingSchema).max(50).optional(),
    riskTierOverride: reviewRiskTiers.optional(),
  }),
  z.strictObject({
    ...common,
    workerMode: z.literal('kb-builder'),
    commitSha: commit,
    previousCommitSha: commit.optional(),
    expectedSnapshotId: z.string().min(1).max(256).nullable().optional(),
    mode: z.enum(['incremental', 'full']),
  }),
]);
export type Invocation = z.infer<typeof invocationSchema>;
export type ReviewJob = Extract<Invocation, { workerMode: 'pr-reviewer' }>;
export type KnowledgeJob = Extract<Invocation, { workerMode: 'kb-builder' }>;

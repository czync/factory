import { z } from 'zod';

export const workerModes = z.enum(['pr-reviewer', 'kb-builder']);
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

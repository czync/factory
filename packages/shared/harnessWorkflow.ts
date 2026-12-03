import type { GitPipeline, HarnessAdapter, PlatformPipeline } from './harnessAdapter.ts';
import {
  deriveAppConnectors,
  hasPlaintextSecret,
  type HarnessConnectorInput,
} from './harnessConnectors.ts';
import {
  extractHarnessEvidence,
  type HarnessExtractionConfig,
} from './harnessEvidence.ts';
import { planPipelineRun, type RunPreset } from './harnessRunPlanner.ts';
import { deriveAppParams } from './onboardingParams.ts';

export type WorkflowTemplateName = 'full-onboard' | 'connectors-and-infra' | 'import-and-run';

export interface WorkflowCreateConnectorsStep {
  id: string;
  kind: 'create-connectors';
  appId: string;
  projectId: string;
  connectors: HarnessConnectorInput[];
  upsert?: boolean;
  skipIfExists?: boolean;
  testAfterCreate?: boolean;
}

export interface WorkflowRunPipelineStep {
  id: string;
  kind: 'run-pipeline';
  appId: string;
  projectId: string;
  pipelineId: string;
  preset?: RunPreset;
  platform?: PlatformPipeline;
  branch?: string;
  stageIdentifiers?: string[];
  inputSetReferences?: string[];
  overrides?: Record<string, string>;
  notes?: string;
  watch?: boolean;
  pollIntervalMs?: number;
  maxPolls?: number;
}

export interface WorkflowImportGitStep {
  id: string;
  kind: 'import-git';
  appId: string;
  projectId: string;
  pipeline: GitPipeline;
  skipIfExists?: boolean;
}

export interface WorkflowInspectEvidenceStep {
  id: string;
  kind: 'inspect-evidence';
  appId: string;
  projectId: string;
  executionId: string;
}

export type HarnessWorkflowStep =
  | WorkflowCreateConnectorsStep
  | WorkflowRunPipelineStep
  | WorkflowImportGitStep
  | WorkflowInspectEvidenceStep;

export interface HarnessWorkflowPlan {
  version: '1.0';
  name: string;
  accountId: string;
  orgId: string;
  continueOnError?: boolean;
  steps: HarnessWorkflowStep[];
}

export interface WorkflowStepResult {
  stepId: string;
  kind: HarnessWorkflowStep['kind'];
  appId: string;
  projectId: string;
  status: 'success' | 'skipped' | 'failed';
  detail?: unknown;
  error?: string;
  executionId?: string;
}

export interface HarnessWorkflowReport {
  planName: string;
  ok: boolean;
  aborted: boolean;
  completed: number;
  skipped: number;
  failed: number;
  results: WorkflowStepResult[];
}

export interface BuildWorkflowInput {
  accountId: string;
  orgId: string;
  template: WorkflowTemplateName;
  apps: Array<{
    appId: string;
    projectId: string;
    pipeline: GitPipeline;
    platform?: PlatformPipeline;
    branch?: string;
    stageIdentifiers?: string[];
    inputSetReferences?: string[];
    runPreset?: RunPreset;
  }>;
  continueOnError?: boolean;
  watch?: boolean;
  pollIntervalMs?: number;
  maxPolls?: number;
}

export function buildHarnessWorkflowPlan(input: BuildWorkflowInput): HarnessWorkflowPlan {
  const steps: HarnessWorkflowStep[] = [];
  const shouldWatch = input.watch ?? true;
  for (const app of input.apps) {
    const platform = app.platform ?? {
      projectId: 'platform_self_service',
      pipelineId: 'ss_onboard_app_infra',
    };
    if (input.template === 'full-onboard' || input.template === 'connectors-and-infra') {
      steps.push({
        id: `${app.appId.toLowerCase()}-connectors`,
        kind: 'create-connectors',
        appId: app.appId,
        projectId: app.projectId,
        connectors: deriveAppConnectors(app.appId, {
          projectId: app.projectId,
          orgId: input.orgId,
          repoName: app.pipeline.gitDetails.repoName,
        }),
        skipIfExists: true,
        testAfterCreate: true,
      });
      steps.push({
        id: `${app.appId.toLowerCase()}-provision-infra`,
        kind: 'run-pipeline',
        appId: app.appId,
        projectId: app.projectId,
        pipelineId: platform.pipelineId,
        preset: 'self-service',
        platform,
        watch: shouldWatch,
        pollIntervalMs: input.pollIntervalMs,
        maxPolls: input.maxPolls,
      });
    }
    if (input.template === 'full-onboard' || input.template === 'import-and-run') {
      steps.push({
        id: `${app.appId.toLowerCase()}-import-git`,
        kind: 'import-git',
        appId: app.appId,
        projectId: app.projectId,
        pipeline: app.pipeline,
        skipIfExists: true,
      });
      steps.push({
        id: `${app.appId.toLowerCase()}-run-cicd`,
        kind: 'run-pipeline',
        appId: app.appId,
        projectId: app.projectId,
        pipelineId: app.pipeline.identifier,
        preset: app.runPreset ?? 'dev-ci',
        platform,
        branch: app.branch,
        stageIdentifiers: app.stageIdentifiers,
        inputSetReferences: app.inputSetReferences,
        watch: shouldWatch,
        pollIntervalMs: input.pollIntervalMs,
        maxPolls: input.maxPolls,
      });
      steps.push({
        id: `${app.appId.toLowerCase()}-inspect-evidence`,
        kind: 'inspect-evidence',
        appId: app.appId,
        projectId: app.projectId,
        executionId: '$lastExecutionId',
      });
    }
  }
  return {
    version: '1.0',
    name: `${input.template} (${input.apps.map((a) => a.appId).join(', ')})`,
    accountId: input.accountId,
    orgId: input.orgId,
    continueOnError: input.continueOnError ?? false,
    steps,
  };
}

export function validateWorkflowPlanSecrets(plan: HarnessWorkflowPlan): void {
  for (const step of plan.steps) {
    if (step.kind === 'create-connectors') {
      for (const connector of step.connectors) {
        if (hasPlaintextSecret(connector.spec)) {
          throw new Error(
            `PLAINTEXT_SECRET_REJECTED in step "${step.id}" connector "${connector.identifier}"`,
          );
        }
      }
    }
  }
}

export async function runHarnessWorkflow(
  plan: HarnessWorkflowPlan,
  adapterForProject: (projectId: string) => HarnessAdapter,
  options: {
    signal?: AbortSignal;
    extractionConfig?: HarnessExtractionConfig;
    onStepUpdate?: (
      index: number,
      total: number,
      step: HarnessWorkflowStep,
      result?: WorkflowStepResult,
    ) => void;
    resolveAppParams?: (appId: string) => ReturnType<typeof deriveAppParams>;
  } = {},
): Promise<HarnessWorkflowReport> {
  validateWorkflowPlanSecrets(plan);
  const results: WorkflowStepResult[] = [];
  const lastExecutionByApp = new Map<string, { executionId: string; projectId: string }>();
  let aborted = false;

  for (let i = 0; i < plan.steps.length; i++) {
    const step = plan.steps[i]!;
    if (options.signal?.aborted) {
      aborted = true;
      break;
    }
    options.onStepUpdate?.(i, plan.steps.length, step);

    try {
      if (step.kind === 'create-connectors') {
        const adapter = adapterForProject(step.projectId);
        const outcomes: Array<{ identifier: string; status: string; tested?: string }> = [];
        for (const connector of step.connectors) {
          let stateLabel = 'created';
          try {
            await adapter.createConnector(connector);
          } catch (err) {
            const isDup = err instanceof Error && 'status' in err && err.status === 409;
            if (!isDup) throw err;
            if (step.upsert) {
              await adapter.updateConnector(connector);
              stateLabel = 'updated';
            } else if (step.skipIfExists) {
              stateLabel = 'skipped-exists';
            } else {
              throw err;
            }
          }
          let tested: string | undefined;
          if (step.testAfterCreate) {
            const testRes = await adapter.testConnector(connector.identifier);
            tested = testRes.status;
            if (testRes.status !== 'SUCCESS') {
              throw new Error(`Connector "${connector.identifier}" test failed: ${testRes.status}`);
            }
          }
          outcomes.push({ identifier: connector.identifier, status: stateLabel, tested });
        }
        const allSkipped = outcomes.length > 0 && outcomes.every((o) => o.status === 'skipped-exists');
        const res: WorkflowStepResult = {
          stepId: step.id,
          kind: step.kind,
          appId: step.appId,
          projectId: step.projectId,
          status: allSkipped ? 'skipped' : 'success',
          detail: outcomes,
        };
        results.push(res);
        options.onStepUpdate?.(i, plan.steps.length, step, res);
      } else if (step.kind === 'import-git') {
        const adapter = adapterForProject(step.projectId);
        let status: WorkflowStepResult['status'] = 'success';
        let detail: unknown;
        try {
          detail = await adapter.importPipelineFromGit(step.pipeline);
        } catch (err) {
          const isDup = err instanceof Error && 'status' in err && err.status === 409;
          if (isDup && step.skipIfExists) {
            status = 'skipped';
            detail = { identifier: step.pipeline.identifier, reason: 'already-imported' };
          } else {
            throw err;
          }
        }
        const res: WorkflowStepResult = {
          stepId: step.id,
          kind: step.kind,
          appId: step.appId,
          projectId: step.projectId,
          status,
          detail,
        };
        results.push(res);
        options.onStepUpdate?.(i, plan.steps.length, step, res);
      } else if (step.kind === 'run-pipeline') {
        const appParams = options.resolveAppParams
          ? options.resolveAppParams(step.appId)
          : deriveAppParams(step.appId);
        const target = planPipelineRun(
          {
            appId: step.appId,
            projectId: step.projectId,
            pipelineId: step.pipelineId,
            preset: step.preset,
            platform: step.platform,
            branch: step.branch,
            stageIdentifiers: step.stageIdentifiers,
            inputSetReferences: step.inputSetReferences,
            overrides: step.overrides,
            notes: step.notes,
            templateYaml: '',
          },
          appParams,
        );
        const adapter = adapterForProject(target.projectId);
        const schema = await adapter.getInputSetTemplate(target.pipelineId, target.stageIdentifiers);
        const merged = await adapter.mergeInputSets(target.pipelineId, target.inputSetReferences);
        const resolved = planPipelineRun(
          {
            appId: step.appId,
            projectId: step.projectId,
            pipelineId: step.pipelineId,
            preset: step.preset,
            platform: step.platform,
            branch: step.branch,
            stageIdentifiers: step.stageIdentifiers,
            inputSetReferences: step.inputSetReferences,
            overrides: step.overrides,
            notes: step.notes,
            templateYaml: schema.inputSetTemplateYaml,
            mergedInputSetYaml: merged.mergedInputSetYaml,
          },
          appParams,
        );
        if (!resolved.readyToExecute) {
          throw new Error(
            [
              ...resolved.unresolvedFields.map((f) => `Unresolved <+input>: ${f}`),
              ...resolved.validationErrors,
            ].join('; '),
          );
        }
        const pureInputSets =
          resolved.inputSetReferences.length > 0 &&
          !Object.keys(step.overrides ?? {}).length &&
          step.preset !== 'self-service';
        const execResult = await adapter.executePipeline(target.pipelineId, {
          branch: resolved.branch,
          inputSetReferences: resolved.inputSetReferences,
          stageIdentifiers: resolved.stageIdentifiers,
          notes: resolved.notes,
          ...(!pureInputSets && { runtimeInputYaml: resolved.runtimeInputYaml }),
          ...(step.preset === 'self-service' && { runtimeInputs: resolved.resolvedVars }),
        });
        const execId = execResult.planExecution.uuid;
        lastExecutionByApp.set(step.appId, { executionId: execId, projectId: target.projectId });

        let watchSummary: unknown;
        let finalFailed = false;
        if (step.watch) {
          const watched = await adapter.watchExecution(execId, {
            pollIntervalMs: step.pollIntervalMs ?? 50,
            maxPolls: step.maxPolls ?? 30,
            signal: options.signal,
          });
          watchSummary = {
            status: watched.status,
            polls: watched.polls,
            timedOut: watched.timedOut,
            stageStatuses: watched.stageStatuses,
            failedStages: watched.failedStages,
          };
          if (
            watched.timedOut ||
            ['Failed', 'Aborted', 'Rejected', 'Expired'].includes(watched.status)
          ) {
            finalFailed = true;
            const forensics =
              watched.status === 'Failed'
                ? await extractHarnessEvidence(adapter, execId, options.extractionConfig)
                : undefined;
            const failRes: WorkflowStepResult = {
              stepId: step.id,
              kind: step.kind,
              appId: step.appId,
              projectId: target.projectId,
              status: 'failed',
              executionId: execId,
              error: `Execution ended with status ${watched.status}`,
              detail: { watch: watchSummary, forensics },
            };
            results.push(failRes);
            options.onStepUpdate?.(i, plan.steps.length, step, failRes);
            if (!plan.continueOnError) break;
          }
        }
        if (!finalFailed) {
          const res: WorkflowStepResult = {
            stepId: step.id,
            kind: step.kind,
            appId: step.appId,
            projectId: target.projectId,
            status: 'success',
            executionId: execId,
            detail: { pipelineId: target.pipelineId, watch: watchSummary ?? execResult.planExecution },
          };
          results.push(res);
          options.onStepUpdate?.(i, plan.steps.length, step, res);
        }
      } else if (step.kind === 'inspect-evidence') {
        const ref =
          step.executionId === '$lastExecutionId'
            ? lastExecutionByApp.get(step.appId)
            : { executionId: step.executionId, projectId: step.projectId };
        if (!ref) {
          throw new Error(`No previous execution found for app "${step.appId}"`);
        }
        const adapter = adapterForProject(ref.projectId);
        const evidence = await extractHarnessEvidence(
          adapter,
          ref.executionId,
          options.extractionConfig,
        );
        const res: WorkflowStepResult = {
          stepId: step.id,
          kind: step.kind,
          appId: step.appId,
          projectId: ref.projectId,
          status: 'success',
          executionId: ref.executionId,
          detail: evidence,
        };
        results.push(res);
        options.onStepUpdate?.(i, plan.steps.length, step, res);
      }
    } catch (err) {
      const res: WorkflowStepResult = {
        stepId: step.id,
        kind: step.kind,
        appId: step.appId,
        projectId: step.projectId,
        status: 'failed',
        error: err instanceof Error ? err.message : String(err),
      };
      results.push(res);
      options.onStepUpdate?.(i, plan.steps.length, step, res);
      if (!plan.continueOnError) break;
    }
  }

  const completed = results.filter((r) => r.status === 'success').length;
  const skipped = results.filter((r) => r.status === 'skipped').length;
  const failed = results.filter((r) => r.status === 'failed').length;
  return {
    planName: plan.name,
    ok: !aborted && failed === 0,
    aborted,
    completed,
    skipped,
    failed,
    results,
  };
}

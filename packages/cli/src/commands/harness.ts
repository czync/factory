import {
  connectorTypes,
  deriveAppConnectors,
  deriveConnectorByType,
  hasPlaintextSecret,
  type ConnectorType,
} from '../../../shared/harnessConnectors.ts';
import { Command, InvalidArgumentError, Option } from 'commander';
import { readFile, writeFile } from 'node:fs/promises';
import {
  buildHarnessWorkflowPlan,
  runHarnessWorkflow,
  validateWorkflowPlanSecrets,
  type HarnessWorkflowPlan,
  type WorkflowTemplateName,
} from '../../../shared/harnessWorkflow.ts';
import {
  planPipelineRun,
  parseRuntimeInputTemplate,
  type RunPreset,
} from '../../../shared/harnessRunPlanner.ts';
import {
  CookieSessionHarnessAdapter,
  RestTokenHarnessAdapter,
  type HarnessAdapter,
  type InterruptType,
} from '../../../shared/harnessAdapter.ts';
import {
  extractHarnessCookieCredential,
  type HarnessCookieCredential,
} from '../../../shared/harnessCookieAuth.ts';
import { buildHarnessBookmarklet } from '../../../shared/harnessBookmarklet.ts';
import { extractHarnessEvidence } from '../../../shared/harnessEvidence.ts';
import { deriveAppParams } from '../../../shared/onboardingParams.ts';
import { parseHarnessUrl, projectToAppId } from '../../../shared/harnessUrl.ts';

interface Options {
  origin?: string;
  baseUrl?: string;
  account: string;
  org: string;
  project?: string;
  expectedSha256?: string;
  releaseEvidenceId?: string;
  dryRun?: boolean;
  repo?: string;
  branch?: string;
  pipeline?: string;
  inputSets?: string;
  stages?: string;
  preset?: RunPreset;
  var?: string[];
  runtimeYamlFile?: string;
  notes?: string;
  watch?: boolean;
  pollIntervalMs?: number;
  maxPolls?: number;
  allStages?: boolean;
  type?: InterruptType;
  filePath?: string;
  connector: string;
  platformProject: string;
  platformPipeline: string;
  flow?: WorkflowTemplateName;
  cookie?: string;
  cookieFile?: string;
  cookieName?: string;
  continueOnError?: boolean;
  fromPlan?: string;
  planOut?: string;
}
function appConfig(id: string, opts: Omit<Options, 'type'>) {
  const params = deriveAppParams(id);
  const names: Record<string, string> = {
    'APP-012': 'nav_valuation',
    'APP-014': 'custody_recon',
    'APP-019': 'fx_settlement',
  };
  const slug = names[params.appId] ?? params.appIdentifier;
  const projectId = opts.project?.trim() || params.appIdLower.replaceAll('-', '_') + '_' + slug;
  if (projectToAppId(projectId) !== params.appId)
    throw new Error('Project must belong to the requested app');
  const identifier = slug + '_cicd';
  return {
    projectId,
    appId: params.appId,
    origin: opts.origin ?? 'http://localhost:5173',
    expectedSha256: opts.expectedSha256,
    releaseEvidenceId: opts.releaseEvidenceId,
    platform: { projectId: opts.platformProject, pipelineId: opts.platformPipeline },
    runtimeInputs: {
      appId: params.appId,
      serviceIdentifier: params.harnessService,
      targetProjectIdentifier: projectId,
      deploymentType: 'ECS',
      environments: 'dev,uat,prod',
    },
    pipeline: {
      identifier,
      name: params.appId + ' Build & Release',
      gitDetails: {
        connectorRef: opts.connector,
        branchName: opts.branch ?? 'develop',
        filePath: opts.filePath ?? '.harness/' + identifier + '.yaml',
        fileStoreType: 'GIT' as const,
        repoName: opts.repo ?? 'custody-org/' + projectId.replaceAll('_', '-'),
      },
    },
  };
}
function transport(scope: { accountId: string; orgId: string; projectId: string }, origin: string) {
  return new RestTokenHarnessAdapter(
    scope,
    origin,
    process.env.HARNESS_API_KEY ?? process.env.HARNESS_API_TOKEN ?? '',
  );
}
async function resolvePlaybookAuth(opts: {
  cookie?: string;
  cookieFile?: string;
  cookieName?: string;
}): Promise<{
  credential?: HarnessCookieCredential;
  mode: 'cookie-session' | 'cookie-api-token' | 'api-key';
}> {
  const inline = opts.cookie?.trim();
  const fromFile = opts.cookieFile ? (await readFile(opts.cookieFile, 'utf8')).trim() : '';
  const raw = inline || fromFile || process.env.HARNESS_COOKIE?.trim() || '';
  if (raw) {
    const credential = extractHarnessCookieCredential(raw, opts.cookieName);
    return {
      credential,
      mode: credential.tokenKind === 'api-token' ? 'cookie-api-token' : 'cookie-session',
    };
  }
  if (!(process.env.HARNESS_API_KEY?.trim() || process.env.HARNESS_API_TOKEN?.trim())) {
    throw new Error('Set HARNESS_COOKIE or HARNESS_API_KEY before calling Harness.');
  }
  return { mode: 'api-key' };
}
const PIPELINE_PRESETS = new Set<RunPreset>(['dev-ci', 'uat-deploy', 'self-service']);

function splitPipelineFlag(value?: string): { preset?: RunPreset; pipelineId?: string } {
  if (!value) return {};
  if (PIPELINE_PRESETS.has(value as RunPreset)) return { preset: value as RunPreset };
  return { pipelineId: value };
}

async function openAdapter(
  scope: { accountId: string; orgId: string; projectId: string },
  origin: string,
  opts: { cookie?: string; cookieFile?: string; cookieName?: string },
) {
  const auth = await resolvePlaybookAuth(opts);
  const adapter = auth.credential
    ? adapterFromCookie(scope, origin, auth.credential)
    : transport(scope, origin);
  return { auth, adapter };
}

async function executeFlow(appIds: string[], opts: Options) {
  if (!opts.flow) throw new Error('Missing --flow');
  if (!appIds.length) {
    throw new Error('Pass the app id. Example: factory harness run APP-014 --flow full-onboard');
  }
  if (opts.project?.trim() && appIds.length > 1) {
    throw new Error('--project overrides one app. Omit it so each app id derives its own project.');
  }
  const apps = appIds.map((appId) => {
    const cfg = appConfig(appId, {
      ...opts,
      connector: opts.connector || 'org.github_enterprise_custody',
      platformProject: opts.platformProject || 'platform_self_service',
      platformPipeline: opts.platformPipeline || 'ss_onboard_app_infra',
    });
    return {
      appId: cfg.appId,
      projectId: cfg.projectId,
      pipeline: cfg.pipeline,
      platform: cfg.platform,
      branch: opts.branch,
      stageIdentifiers: csv(opts.stages),
      inputSetReferences: csv(opts.inputSets),
    };
  });
  const plan = buildHarnessWorkflowPlan({
    accountId: opts.account,
    orgId: opts.org,
    template: opts.flow,
    apps,
    continueOnError: opts.continueOnError,
    pollIntervalMs: opts.pollIntervalMs,
    maxPolls: opts.maxPolls,
  });
  applyRunOverrides(plan, opts);
  validateWorkflowPlanSecrets(plan);
  const steps = plan.steps.map((step) => ({
    id: step.id,
    kind: step.kind,
    appId: step.appId,
    projectId: step.projectId,
  }));
  if (opts.dryRun) {
    if (opts.planOut) await writeFile(opts.planOut, JSON.stringify(plan, null, 2) + '\n', 'utf8');
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          appId: apps.length === 1 ? apps[0]!.appId : undefined,
          flow: opts.flow,
          planName: plan.name,
          stepCount: plan.steps.length,
          ...(opts.planOut ? { written: opts.planOut } : {}),
          steps,
        },
        null,
        2,
      ),
    );
    return;
  }
  const auth = await resolvePlaybookAuth(opts);
  const open = (projectId: string) => {
    const scope = { accountId: plan.accountId, orgId: plan.orgId, projectId };
    return auth.credential
      ? adapterFromCookie(scope, opts.baseUrl!, auth.credential)
      : transport(scope, opts.baseUrl!);
  };
  const projects = await open(apps[0]!.projectId).listProjects();
  if (opts.planOut) await writeFile(opts.planOut, JSON.stringify(plan, null, 2) + '\n', 'utf8');
  const summary = {
    authenticated: true,
    mode: auth.mode,
    ...(auth.credential
      ? {
          tokenCookieName: auth.credential.tokenCookieName,
          tokenKind: auth.credential.tokenKind,
          tokenLength: auth.credential.tokenLength,
        }
      : {}),
    accessibleProjects: projects.length,
  };
  const report = await runHarnessWorkflow(plan, open);
  console.log(
    JSON.stringify(
      {
        appId: apps.length === 1 ? apps[0]!.appId : undefined,
        flow: opts.flow,
        auth: summary,
        report,
      },
      null,
      2,
    ),
  );
  if (!report.ok) process.exitCode = 1;
}

async function executePlanFile(planFile: string, opts: Options) {
  const plan = JSON.parse(await readFile(planFile, 'utf8')) as HarnessWorkflowPlan;
  validateWorkflowPlanSecrets(plan);
  applyRunOverrides(plan, opts);
  if (opts.dryRun) {
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          planName: plan.name,
          stepCount: plan.steps.length,
          steps: plan.steps.map((step) => ({
            id: step.id,
            kind: step.kind,
            appId: step.appId,
            projectId: step.projectId,
          })),
        },
        null,
        2,
      ),
    );
    return;
  }
  const auth = await resolvePlaybookAuth(opts);
  const report = await runHarnessWorkflow(plan, (projectId) => {
    const scope = { accountId: plan.accountId, orgId: plan.orgId, projectId };
    return auth.credential
      ? adapterFromCookie(scope, opts.baseUrl!, auth.credential)
      : transport(scope, opts.baseUrl!);
  });
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
}
function adapterFromCookie(
  scope: { accountId: string; orgId: string; projectId: string },
  origin: string,
  credential: HarnessCookieCredential,
): HarnessAdapter {
  if (credential.apiToken) return new RestTokenHarnessAdapter(scope, origin, credential.apiToken);
  return new CookieSessionHarnessAdapter(scope, origin, credential.cookieHeader);
}
function applyRunOverrides(
  plan: HarnessWorkflowPlan,
  opts: { continueOnError?: boolean; pollIntervalMs?: number; maxPolls?: number },
) {
  if (opts.continueOnError) plan.continueOnError = true;
  for (const step of plan.steps) {
    if (step.kind !== 'run-pipeline') continue;
    if (opts.pollIntervalMs !== undefined) step.pollIntervalMs = opts.pollIntervalMs;
    if (opts.maxPolls !== undefined) step.maxPolls = opts.maxPolls;
  }
}
function csv(value?: string) {
  return value
    ?.split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}
function presets() {
  return new Option('--preset <name>').choices(['dev-ci', 'uat-deploy', 'self-service']);
}
function polling(cmd: Command) {
  const integer = (min: number) => (text: string) => {
    const n = Number(text);
    if (!Number.isSafeInteger(n) || n < min)
      throw new InvalidArgumentError('Expected integer >= ' + min);
    return n;
  };
  return cmd
    .option('--poll-interval-ms <ms>', 'Delay between polls', integer(0), 200)
    .option('--max-polls <count>', 'Maximum graph polls', integer(1), 30);
}
async function watch(adapter: HarnessAdapter, id: string, opts: Options) {
  const state = await adapter.watchExecution(id, {
    pollIntervalMs: opts.pollIntervalMs,
    maxPolls: opts.maxPolls,
    onUpdate: ({ status, stageStatuses, polls, timedOut }) =>
      console.log(JSON.stringify({ planExecutionId: id, status, stageStatuses, polls, timedOut })),
  });
  if (state.status === 'Failed')
    console.log(JSON.stringify(await extractHarnessEvidence(adapter, id), null, 2));
  if (state.timedOut || ['Failed', 'Aborted', 'Rejected', 'Expired'].includes(state.status))
    process.exitCode = 1;
}
async function executeOnePipeline(appId: string, opts: Options) {
  const { preset, pipelineId } = splitPipelineFlag(opts.pipeline);
  const cfg = appConfig(appId, opts);
  const overrides: Record<string, string> = Object.create(null);
  for (const item of opts.var ?? []) {
    const match = /^([\w.-]+)=(.*)$/.exec(item);
    if (!match) throw new Error('Expected --var key=value');
    overrides[match[1]!] = match[2]!;
  }
  const input = {
    appId: cfg.appId,
    projectId: cfg.projectId,
    pipelineId: pipelineId ?? cfg.pipeline.identifier,
    platform: cfg.platform,
    preset,
    branch: opts.branch,
    stageIdentifiers: csv(opts.stages),
    inputSetReferences: csv(opts.inputSets),
    notes: opts.notes,
    overrides,
    templateYaml: '',
  };
  const target = planPipelineRun(input);
  if (preset === 'self-service' && opts.dryRun) {
    const offline = planPipelineRun({
      ...input,
      templateYaml: Object.keys(cfg.runtimeInputs)
        .map((key) => key + ': <+input>')
        .join('\n'),
    });
    console.log(
      JSON.stringify(
        {
          action: 'self-service',
          scope: { accountId: opts.account, orgId: opts.org, projectId: cfg.projectId },
          platform: cfg.platform,
          runtimeInputs: offline.resolvedVars,
        },
        null,
        2,
      ),
    );
    return;
  }
  const { adapter } = await openAdapter(
    { accountId: opts.account, orgId: opts.org, projectId: target.projectId },
    opts.baseUrl!,
    opts,
  );
  const schema = await adapter.getInputSetTemplate(target.pipelineId, target.stageIdentifiers);
  const merged = await adapter.mergeInputSets(target.pipelineId, target.inputSetReferences);
  const runtimeInputYaml = opts.runtimeYamlFile
    ? await readFile(opts.runtimeYamlFile, 'utf8')
    : undefined;
  const plan = planPipelineRun({
    ...input,
    templateYaml: schema.inputSetTemplateYaml,
    mergedInputSetYaml: merged.mergedInputSetYaml,
    runtimeInputYaml,
  });
  const fields = parseRuntimeInputTemplate(schema.inputSetTemplateYaml).fields;
  for (const stage of plan.stageIdentifiers)
    if (!schema.availableStages.includes(stage))
      plan.validationErrors.push('Unknown stage: ' + stage);
  for (const key of Object.keys(overrides))
    if (!fields.some((field) => field.key === key))
      plan.validationErrors.push('Unknown runtime field: ' + key);
  plan.readyToExecute &&= !plan.validationErrors.length;
  const pure =
    plan.inputSetReferences.length > 0 &&
    !opts.runtimeYamlFile &&
    !Object.keys(overrides).length &&
    preset !== 'self-service';
  const inputs = {
    branch: plan.branch,
    inputSetReferences: plan.inputSetReferences,
    stageIdentifiers: plan.stageIdentifiers,
    notes: plan.notes,
    ...(!pure && { runtimeInputYaml: plan.runtimeInputYaml }),
    ...(preset === 'self-service' && { runtimeInputs: plan.resolvedVars }),
  };
  if (opts.dryRun || !plan.readyToExecute)
    console.log(JSON.stringify({ ...plan, fields, inputs }, null, 2));
  if (!plan.readyToExecute) {
    process.exitCode = 1;
    return;
  }
  if (opts.dryRun) return;
  const result = await adapter.executePipeline(target.pipelineId, inputs);
  console.log(JSON.stringify(result));
  if (opts.watch) await watch(adapter, result.planExecution.uuid, opts);
}

function executionScope(opts: Options) {
  const projectId = opts.project?.trim() || process.env.HARNESS_PROJECT_ID?.trim();
  if (!projectId) {
    throw new Error(
      'Pass --project or set HARNESS_PROJECT_ID. Example: factory harness execution evidence <executionId> --project app_014_custody_recon',
    );
  }
  return { accountId: opts.account, orgId: opts.org, projectId };
}
function accountScope(opts: Options) {
  return {
    accountId: opts.account,
    orgId: opts.org,
    projectId: opts.project?.trim() || process.env.HARNESS_PROJECT_ID?.trim() || opts.account,
  };
}

export function registerHarnessCommands(program: Command) {
  const harness = program
    .command('harness')
    .description('Run Harness procedures and pipelines for one application')
    .helpGroup('Application delivery:');
  harness.addHelpText(
    'after',
    `
Examples:
  $ factory harness run APP-014 --flow full-onboard --dry-run
  $ factory harness run APP-014 --pipeline dev-ci --watch
  $ factory harness execution evidence <executionId> --project app_014_custody_recon
  $ factory harness import-git APP-014 --dry-run
`,
  );

  function scoped(parent: Command, name: string) {
    const projectHelp = /<appId>|^run /.test(name)
      ? 'Override the project derived from the app id'
      : /<executionId>/.test(name)
        ? 'Harness project. Required unless HARNESS_PROJECT_ID is set or the argument is a full Harness URL'
        : 'Harness project identifier';
    return parent
      .command(name)
      .option(
        '--base-url <origin>',
        'REST gateway origin',
        process.env.HARNESS_BASE_URL ?? 'http://127.0.0.1:4310',
      )
      .option(
        '--account <id>',
        'Account identifier',
        process.env.HARNESS_ACCOUNT_ID ?? 'custody_bank_prod',
      )
      .option('--org <id>', 'Organization identifier', process.env.HARNESS_ORG_ID ?? 'custody')
      .option('--project <id>', projectHelp);
  }
  function session(cmd: Command) {
    return cmd
      .option('--cookie <header>', 'Cookie header or bare session token. Overrides HARNESS_COOKIE.')
      .option('--cookie-file <path>', 'File containing the Cookie header copied once from DevTools')
      .option('--cookie-name <name>', 'Cookie name that holds the session token');
  }
  function connectorScope(id: string, opts: Omit<Options, 'type'>) {
    return { accountId: opts.account, orgId: opts.org, projectId: appConfig(id, opts).projectId };
  }

  polling(
    session(scoped(harness, 'run [appIds...]'))
      .description(
        'Run one app procedure or pipeline. Pass exactly one of --flow, --pipeline, or --from-plan.',
      )
      .addOption(
        new Option(
          '--flow <name>',
          'Procedure for each app. Mutually exclusive with --pipeline.',
        ).choices(['full-onboard', 'connectors-and-infra', 'import-and-run']),
      )
      .option(
        '--pipeline <preset-or-id>',
        'Preset dev-ci, uat-deploy, or self-service, or a pipeline identifier',
      )
      .option('--from-plan <file>', 'Execute a workflow plan JSON file')
      .option('--plan-out <file>', 'Write the --flow plan JSON to this file')
      .option('--branch <name>', 'Git branch')
      .option('--input-sets <ids>', 'Comma-separated input set identifiers')
      .option('--stages <ids>', 'Comma-separated stage identifiers')
      .option(
        '--var <assignments...>',
        'Runtime input overrides, key=value',
        (value: string, prev: string[]) => [...prev, value],
        [],
      )
      .option('--platform-project <id>', 'Self-service project', 'platform_self_service')
      .option('--platform-pipeline <id>', 'Self-service pipeline', 'ss_onboard_app_infra')
      .option('--runtime-yaml-file <path>', 'Runtime input YAML file')
      .option('--notes <text>', 'Execution notes')
      .option('--watch', 'Poll until the execution finishes')
      .option('--dry-run', 'Preview the operation without executing it')
      .option('--connector <ref>', 'Git connector reference', 'org.github_enterprise_custody')
      .option('--continue-on-error', 'Continue the remaining procedure steps if one fails', false),
  ).action(async (appIds: string[], opts: Options) => {
    if (opts.planOut && !opts.flow) {
      throw new Error(
        '--plan-out writes the plan for --flow. Example: factory harness run APP-014 --flow full-onboard --dry-run --plan-out plan.json',
      );
    }
    if (opts.fromPlan && (opts.flow || opts.pipeline)) {
      throw new Error('Pass only one of --from-plan, --flow, or --pipeline.');
    }
    if (opts.flow && opts.pipeline) {
      throw new Error(
        'Pass either --flow or --pipeline. --flow runs the whole procedure. --pipeline runs one pipeline.',
      );
    }
    if (!opts.fromPlan && !opts.flow && !opts.pipeline) {
      throw new Error(
        'Pass one of --flow, --pipeline, or --from-plan. Example: factory harness run APP-014 --flow full-onboard --dry-run',
      );
    }
    if (opts.fromPlan) {
      if (appIds.length) {
        throw new Error(
          '--from-plan reads app ids from the plan file. Example: factory harness run --from-plan plan.json',
        );
      }
      await executePlanFile(opts.fromPlan, opts);
      return;
    }
    if (opts.flow) {
      await executeFlow(appIds, opts);
      return;
    }
    if (appIds.length !== 1) {
      throw new Error('Pass one app id. Example: factory harness run APP-014 --pipeline dev-ci');
    }
    await executeOnePipeline(appIds[0]!, opts);
  });

  session(
    scoped(harness, 'import-git <appId>')
      .description('Import this application pipeline from Git')
      .option('--repo <name>', 'GitHub repository')
      .option('--branch <branch>', 'Git branch')
      .option('--file-path <path>', 'Pipeline YAML path')
      .option('--connector <ref>', 'Git connector', 'org.github_enterprise_custody')
      .option('--platform-project <id>', 'Self-service project', 'platform_self_service')
      .option('--platform-pipeline <id>', 'Self-service pipeline', 'ss_onboard_app_infra')
      .option('--dry-run', 'Print the proposed import without connecting'),
  ).action(async (id: string, opts: Options) => {
    const cfg = appConfig(id, opts);
    const scope = { accountId: opts.account, orgId: opts.org, projectId: cfg.projectId };
    if (opts.dryRun) {
      console.log(JSON.stringify({ action: 'import-git', scope, pipeline: cfg.pipeline }, null, 2));
      return;
    }
    const { adapter } = await openAdapter(scope, opts.baseUrl!, opts);
    console.log(JSON.stringify(await adapter.importPipelineFromGit(cfg.pipeline), null, 2));
  });

  const connector = harness
    .command('connector')
    .description('List, create, or test Harness connectors');
  type ConnectorFlags = Omit<Options, 'type'> & {
    type: ConnectorType | 'all';
    specFile?: string;
    id?: string;
    test?: boolean;
    upsert?: boolean;
  };
  session(scoped(connector, 'list <appId>'))
    .description('List connectors in the application project')
    .addOption(new Option('--type <type>').choices([...connectorTypes]))
    .action(async (id: string, opts: ConnectorFlags) => {
      const { adapter } = await openAdapter(connectorScope(id, opts), opts.baseUrl!, opts);
      console.log(
        JSON.stringify(
          await adapter.listConnectors(opts.type && opts.type !== 'all' ? [opts.type] : []),
          null,
          2,
        ),
      );
    });
  session(scoped(connector, 'create <appId>'))
    .description('Create connectors from the application template')
    .addOption(
      new Option('--type <type>').choices([...connectorTypes, 'all']).makeOptionMandatory(),
    )
    .option('--id <id>', 'Identifier when creating one connector')
    .option('--spec-file <path>', 'JSON spec object, or an array of specs for --type all')
    .option('--test', 'Test each connector after creating it')
    .option('--dry-run', 'Print the connector specs without calling Harness')
    .option('--upsert', 'Update the connector when it already exists')
    .action(async (id: string, opts: ConnectorFlags) => {
      const scope = connectorScope(id, opts);
      const options = { projectId: scope.projectId, orgId: scope.orgId };
      const batch =
        opts.type === 'all'
          ? deriveAppConnectors(id, options)
          : [deriveConnectorByType(id, opts.type, options)];
      if (opts.id) {
        if (batch.length !== 1 || !/^[A-Za-z_][A-Za-z0-9_]{1,127}$/.test(opts.id))
          throw new Error('Expected a valid identifier for one connector');
        batch[0]!.identifier = opts.id;
      }
      if (opts.specFile) {
        const input = JSON.parse(await readFile(opts.specFile, 'utf8'));
        const specs = opts.type === 'all' ? input : [input];
        if (
          !Array.isArray(specs) ||
          specs.length !== batch.length ||
          specs.some((spec) => !spec || Array.isArray(spec) || typeof spec !== 'object')
        )
          throw new Error('Expected one spec object per connector');
        if (hasPlaintextSecret(specs))
          throw new Error('PLAINTEXT_SECRET_REJECTED: use Harness secret references');
        batch.forEach((item, index) => {
          item.spec = specs[index];
        });
      }
      if (opts.dryRun) {
        console.log(JSON.stringify(batch, null, 2));
        return;
      }
      const { adapter } = await openAdapter(scope, opts.baseUrl!, opts);
      for (const item of batch) {
        let result;
        try {
          result = await adapter.createConnector(item);
        } catch (err) {
          if (!opts.upsert || !(err instanceof Error && 'status' in err && err.status === 409))
            throw err;
          result = await adapter.updateConnector(item);
        }
        console.log(JSON.stringify(result));
        if (opts.test) {
          const test = await adapter.testConnector(item.identifier);
          console.log(JSON.stringify(test));
          if (test.status !== 'SUCCESS') process.exitCode = 1;
        }
      }
    });
  session(scoped(connector, 'test <appId> <identifier>'))
    .description('Test one connector connection')
    .action(async (id: string, identifier: string, opts: Options) => {
      const { adapter } = await openAdapter(connectorScope(id, opts), opts.baseUrl!, opts);
      const result = await adapter.testConnector(identifier);
      console.log(JSON.stringify(result));
      if (result.status !== 'SUCCESS') process.exitCode = 1;
    });

  const execution = harness
    .command('execution')
    .description('Watch, retry, abort, or collect evidence for one execution');
  polling(
    session(scoped(execution, 'watch <executionId>')).description(
      'Poll an execution until it finishes',
    ),
  ).action(async (id: string, opts: Options) => {
    const { adapter } = await openAdapter(executionScope(opts), opts.baseUrl!, opts);
    await watch(adapter, id, opts);
  });
  polling(
    session(scoped(execution, 'retry <executionId>'))
      .description('Retry the failed stages of an execution')
      .option('--dry-run', 'Print the retry without calling Harness')
      .option('--pipeline <id>', 'Expected pipeline identifier')
      .option('--stages <ids>', 'Comma-separated stage identifiers to retry')
      .option('--all-stages', 'Retry every stage')
      .option('--watch', 'Poll the retried execution until it finishes'),
  ).action(async (id: string, opts: Options) => {
    const { adapter } = await openAdapter(executionScope(opts), opts.baseUrl!, opts);
    const graph = await adapter.getExecutionGraph(id);
    const pipeline = graph.pipelineExecutionSummary.pipelineIdentifier;
    if (opts.pipeline && pipeline !== opts.pipeline) throw new Error('Unexpected pipeline');
    const stages =
      csv(opts.stages) ??
      Object.values(graph.executionGraph.nodeMap)
        .filter((node) => node.stepType === 'Stage' && ['Failed', 'Aborted'].includes(node.status))
        .map((node) => node.identifier);
    if (!opts.allStages && !stages.length) throw new Error('No failed stages');
    const retry = { retryStages: stages, runAllStages: opts.allStages ?? false };
    if (opts.dryRun) {
      console.log(JSON.stringify({ executionId: id, pipeline, ...retry }));
      return;
    }
    const result = await adapter.retryExecution(pipeline, id, retry);
    console.log(JSON.stringify(result));
    if (opts.watch) await watch(adapter, result.planExecution.uuid, opts);
  });
  session(scoped(execution, 'abort <executionId>'))
    .description('Abort, pause, or resume an execution')
    .option('--dry-run', 'Print the interrupt without calling Harness')
    .addOption(
      new Option('--type <type>', 'Interrupt type')
        .choices(['AbortAll', 'Abort', 'Pause', 'Resume'])
        .default('AbortAll'),
    )
    .action(async (id: string, opts: Options) => {
      const { adapter } = await openAdapter(executionScope(opts), opts.baseUrl!, opts);
      console.log(
        JSON.stringify(
          opts.dryRun
            ? { executionId: id, interruptType: opts.type }
            : await adapter.interruptExecution(id, opts.type),
        ),
      );
    });
  session(scoped(execution, 'evidence <executionId>'))
    .description(
      'Collect logs, scan issues, and the artifact digest for an execution or Harness URL',
    )
    .action(async (id: string, opts: Options) => {
      const origin = opts.baseUrl!;
      const route = /^https?:\/\//.test(id) ? parseHarnessUrl(id, origin) : undefined;
      const executionId = route?.executionId ?? id;
      const scope = route ?? executionScope(opts);
      const { adapter } = await openAdapter(scope, origin, opts);
      const evidence = await extractHarnessEvidence(adapter, executionId);
      if (route && evidence.pipelineId !== route.pipelineId) throw new Error('Unexpected pipeline');
      console.log(JSON.stringify(evidence, null, 2));
    });

  const auth = session(scoped(harness, 'auth'))
    .description('Check the Harness credential without printing it')
    .action(async (opts: Options) => {
      const { auth: sessionAuth, adapter } = await openAdapter(
        accountScope(opts),
        opts.baseUrl!,
        opts,
      );
      const projects = await adapter.listProjects();
      console.log(
        JSON.stringify(
          {
            authenticated: true,
            mode: sessionAuth.mode,
            accountId: opts.account,
            baseUrl: opts.baseUrl,
            ...(sessionAuth.credential
              ? {
                  tokenCookieName: sessionAuth.credential.tokenCookieName,
                  tokenKind: sessionAuth.credential.tokenKind,
                  tokenLength: sessionAuth.credential.tokenLength,
                }
              : {}),
            accessibleProjects: projects.length,
          },
          null,
          2,
        ),
      );
    });
  session(scoped(auth, 'mint'))
    .description('Mint a bounded-TTL service account token via the Harness API')
    .requiredOption('--service-account <id>', 'Harness service account identifier')
    .requiredOption('--api-key-id <id>', 'API key identifier under the service account')
    .requiredOption('--token-id <id>', 'Token identifier to create')
    .option('--ttl-days <days>', 'Token validity in days (1-90)', '30')
    .option('--print-once', 'Print the minted token once. The default output masks it.', false)
    .option('--dry-run', 'Preview the API key and token payloads without calling Harness')
    .action(
      async (
        opts: Options & {
          serviceAccount: string;
          apiKeyId: string;
          tokenId: string;
          ttlDays: string;
          printOnce?: boolean;
        },
      ) => {
        const ttlDays = Number(opts.ttlDays);
        if (!Number.isInteger(ttlDays) || ttlDays < 1 || ttlDays > 90) {
          throw new Error('--ttl-days must be an integer between 1 and 90');
        }
        const validFrom = Date.now();
        const validTo = validFrom + ttlDays * 24 * 60 * 60 * 1000;
        const apiKeyPayload = {
          identifier: opts.apiKeyId,
          name: opts.apiKeyId,
          parentId: opts.serviceAccount,
          orgIdentifier: opts.org,
          projectIdentifier: opts.project,
        };
        const tokenPayload = {
          identifier: opts.tokenId,
          name: opts.tokenId,
          apikeyId: opts.apiKeyId,
          parentId: opts.serviceAccount,
          validFrom,
          validTo,
          orgIdentifier: opts.org,
          projectIdentifier: opts.project,
        };
        if (opts.dryRun) {
          console.log(JSON.stringify({ dryRun: true, apiKeyPayload, tokenPayload }, null, 2));
          return;
        }
        const { adapter } = await openAdapter(accountScope(opts), opts.baseUrl!, opts);
        await adapter.createApiKey(apiKeyPayload);
        const token = await adapter.createServiceAccountToken(tokenPayload);
        console.log(
          JSON.stringify(
            {
              serviceAccount: opts.serviceAccount,
              apiKeyId: opts.apiKeyId,
              tokenId: opts.tokenId,
              validTo: new Date(validTo).toISOString(),
              token: opts.printOnce ? token : `${token.slice(0, 8)}...[MASKED — pass --print-once]`,
            },
            null,
            2,
          ),
        );
      },
    );

  scoped(harness, 'bookmarklet <appId>')
    .description(
      'Generate the Harness page overlay. Portal autofill is factory portal bookmarklet.',
    )
    .option('--repo <name>', 'GitHub repository')
    .option('--branch <branch>', 'Git branch')
    .option('--file-path <path>', 'Pipeline YAML path')
    .option('--connector <ref>', 'Git connector', 'org.github_enterprise_custody')
    .option('--platform-project <id>', 'Self-service project', 'platform_self_service')
    .option('--platform-pipeline <id>', 'Self-service pipeline', 'ss_onboard_app_infra')
    .option('--origin <origin>', 'Allowed Harness tab origin')
    .option('--stages <ids>', 'Comma-separated stage identifiers')
    .option('--input-sets <ids>', 'Comma-separated input set identifiers')
    .addOption(presets())
    .option('--expected-sha256 <digest>', 'Expected artifact digest shown in the overlay')
    .option('--release-evidence-id <id>', 'Release evidence identifier shown in the overlay')
    .action(async (id: string, opts: Options) => {
      const cfg = appConfig(id, opts);
      console.log(
        buildHarnessBookmarklet({
          ...cfg,
          preset: opts.preset,
          branch: opts.branch,
          stageIdentifiers: csv(opts.stages),
          inputSetReferences: csv(opts.inputSets),
        }),
      );
    });
}

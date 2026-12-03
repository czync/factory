import {
  deriveAppConnectors,
  hasPlaintextSecret,
  type HarnessConnectorInput,
} from './harnessConnectors.ts';
import {
  HarnessGateway,
  BrowserSameOriginHarnessAdapter,
  gatewayUrl,
  type GitPipeline,
  type PlatformPipeline,
  type WritePreview,
} from './harnessAdapter.ts';
import {
  DEFAULT_HARNESS_EXTRACTION_CONFIG,
  extractHarnessEvidence,
  type HarnessExtractionConfig,
} from './harnessEvidence.ts';
import {
  harnessScalars,
  parseRuntimeInputTemplate,
  planPipelineRun,
  type RunPreset,
} from './harnessRunPlanner.ts';
import {
  buildHarnessWorkflowPlan,
  runHarnessWorkflow,
  validateWorkflowPlanSecrets,
  type HarnessWorkflowPlan,
  type WorkflowTemplateName,
} from './harnessWorkflow.ts';
import { parseHarnessUrl, projectToAppId } from './harnessUrl.ts';
import { deriveAppParams, type DerivedAppParams } from './onboardingParams.ts';
import { serializeForInlineJs } from './zeroCdpFormRuntime.ts';

export interface HarnessBookmarkletConfig {
  appId: string;
  origin: string;
  pipeline: GitPipeline;
  runtimeInputs: Record<string, string>;
  platform: PlatformPipeline;
  preset?: RunPreset;
  branch?: string;
  stageIdentifiers?: string[];
  inputSetReferences?: string[];
  expectedSha256?: string;
  releaseEvidenceId?: string;
  extractionConfig?: HarnessExtractionConfig;
}

function mountHarnessOverlay(
  cfg: HarnessBookmarkletConfig & {
    app: DerivedAppParams;
    connectors: HarnessConnectorInput[];
    workflowPlans: Record<WorkflowTemplateName, HarnessWorkflowPlan>;
  },
) {
  const route = parseHarnessUrl(location.href, cfg.origin);
  const platformRoute =
    route.projectId === cfg.platform.projectId && route.pipelineId === cfg.platform.pipelineId;
  if (!platformRoute && projectToAppId(route.projectId) !== cfg.appId)
    throw new Error('Unexpected application project');
  const targetProject = platformRoute
    ? (cfg.runtimeInputs.targetProjectIdentifier ?? '')
    : route.projectId;
  if (!targetProject || projectToAppId(targetProject) !== cfg.appId)
    throw new Error('Unexpected target project');
  const initial = location.href;
  document.getElementById('factory-harness-overlay')?.remove();
  const panel = document.createElement('aside');
  panel.id = 'factory-harness-overlay';
  panel.style.cssText =
    'position:fixed;right:1rem;bottom:1rem;z-index:2147483646;background:white;color:#202124;padding:1rem;border:1px solid gray;border-radius:8px;max-width:min(34rem,90vw);max-height:65vh;overflow:auto;font:14px system-ui';
  document.body.append(panel);
  const title = document.createElement('strong');
  title.textContent = cfg.appId + ' · Run Pipeline';
  const actions = document.createElement('div');
  const output = document.createElement('pre');
  output.style.whiteSpace = 'pre-wrap';
  panel.append(title, actions, output);
  function current() {
    if (!panel.isConnected || location.href !== initial)
      throw new Error('Harness route changed. Reopen the overlay.');
  }
  function button(label: string, action: () => unknown, parent: HTMLElement = actions) {
    const b = document.createElement('button');
    b.type = 'button';
    b.style.cssText = 'margin:.2rem .25rem .2rem 0;padding:.35rem .6rem;cursor:pointer';
    b.textContent = label;
    b.onclick = async () => {
      b.disabled = true;
      try {
        current();
        await action();
      } catch (err) {
        output.textContent = err instanceof Error ? err.message : 'Harness action failed';
      } finally {
        b.disabled = false;
        if (parent === monitor) updateMonitorButtons();
      }
    };
    parent.append(b);
    return b;
  }
  const pendingDialogs = new Set<HTMLDialogElement>();
  function preview(write: WritePreview) {
    current();
    const dialog = document.createElement('dialog');
    const heading = document.createElement('h3');
    heading.textContent = 'Preview Harness request';
    const body = document.createElement('pre');
    body.textContent = write.method + ' ' + write.path + '\n' + JSON.stringify(write.body, null, 2);
    dialog.append(heading, body);
    panel.append(dialog);
    return new Promise<boolean>((resolve) => {
      pendingDialogs.add(dialog);
      dialog.onclose = () => {
        pendingDialogs.delete(dialog);
        dialog.remove();
        resolve(dialog.returnValue === 'confirm' && panel.isConnected && location.href === initial);
      };
      button('Cancel', () => dialog.close(), dialog);
      button('Confirm', () => dialog.close('confirm'), dialog);
      dialog.showModal();
    });
  }
  const app = new BrowserSameOriginHarnessAdapter({ ...route, projectId: targetProject }, preview);
  const platform = new BrowserSameOriginHarnessAdapter(
    { ...route, projectId: cfg.platform.projectId },
    preview,
  );
  const form = document.createElement('fieldset');
  const monitor = document.createElement('section');
  actions.append(form, monitor);
  function control<T extends keyof HTMLElementTagNameMap>(label: string, tag: T) {
    const wrapper = document.createElement(tag === 'span' ? 'div' : 'label');
    wrapper.style.display = 'block';
    wrapper.textContent = label + ' ';
    const element = document.createElement(tag);
    wrapper.append(element);
    form.append(wrapper);
    return element;
  }
  const pipeline = control('Pipeline', 'select');
  const branch = control('Branch', 'input');
  const sets = control('GitHub Input Sets', 'span');
  const stages = control('Selective stages', 'span');
  const yaml = control('Runtime Input YAML', 'textarea');
  yaml.rows = 7;
  yaml.style.width = '100%';
  let preset = cfg.preset;
  let selectionReady = false;
  let requestedStages: string[] = [];
  let requestedRefs: string[] = [];
  let template = '';
  let merged = '';
  let discovered = false;
  let generation = 0;
  const client = () => (pipeline.value === cfg.platform.pipelineId ? platform : app);
  const selected = (group: HTMLElement) =>
    Array.from(group.querySelectorAll('input:checked'), (e) => (e as HTMLInputElement).value);
  function choices(group: HTMLElement, ids: string[], checked: string[]) {
    group.replaceChildren();
    for (const id of ids) {
      const item = document.createElement('label');
      item.style.cssText =
        'display:inline-flex;align-items:center;gap:.25rem;margin:.15rem .5rem .15rem 0';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.value = id;
      box.checked = checked.includes(id);
      box.onchange = () => {
        requestedStages = selected(stages);
        requestedRefs = selected(sets);
        invalidate();
      };
      item.append(box, id);
      group.append(item);
    }
  }
  function invalidate() {
    discovered = false;
    yaml.value = '';
    yaml.disabled = true;
    output.textContent = '';
    generation++;
  }
  branch.oninput = invalidate;
  function plan(edited?: string) {
    return planPipelineRun(
      {
        appId: cfg.appId,
        projectId: targetProject,
        pipelineId: pipeline.value,
        preset,
        platform: cfg.platform,
        stageIdentifiers: selected(stages),
        inputSetReferences: selected(sets),
        templateYaml: template,
        mergedInputSetYaml: merged,
        branch: branch.value,
        runtimeInputYaml: edited,
      },
      cfg.app,
    );
  }
  function warnings(result: ReturnType<typeof plan>) {
    return [
      ...result.unresolvedFields.map((key) => 'Required input: ' + key),
      ...result.validationErrors,
    ].join('\n');
  }
  async function load(stageIds: string[] = [], refs: string[] = []) {
    invalidate();
    selectionReady = false;
    requestedStages = stageIds;
    requestedRefs = refs;
    const rev = generation;
    template = merged = '';
    choices(stages, [], []);
    choices(sets, [], []);
    const id = pipeline.value;
    if (!id) return;
    const adapter = client();
    const inputs = await adapter.listInputSets(id);
    current();
    if (rev !== generation) return;
    choices(
      sets,
      inputs.map((row) => String(row.identifier)),
      refs,
    );
    const schema = await adapter.getInputSetTemplate(id);
    current();
    if (rev !== generation) return;
    choices(stages, schema.availableStages, stageIds);
    const missing = [
      ...stageIds.filter((id) => !schema.availableStages.includes(id)),
      ...refs.filter((id) => !inputs.some((row) => row.identifier === id)),
    ];
    if (missing.length) throw new Error('Unavailable selections: ' + missing.join(', '));
    selectionReady = true;
    return schema;
  }
  function option(id: string, name: string) {
    const item = document.createElement('option');
    item.value = id;
    item.textContent = name;
    pipeline.append(item);
  }
  async function pipelines(preferred?: string) {
    const rows = await app.listPipelines();
    current();
    pipeline.replaceChildren();
    for (const row of rows) option(String(row.identifier), String(row.name));
    if (!rows.some((row) => row.identifier === cfg.platform.pipelineId))
      option(cfg.platform.pipelineId, 'Self-Service Infra');
    pipeline.value = preferred ?? String(rows[0]?.identifier ?? '');
  }
  async function discover(loaded?: Awaited<ReturnType<typeof load>>) {
    const id = pipeline.value;
    if (!id) throw new Error('Select a pipeline');
    if (!selectionReady) await load(requestedStages, requestedRefs);
    const rev = generation;
    const adapter = client();
    const schema = loaded ?? (await adapter.getInputSetTemplate(id, selected(stages)));
    current();
    if (rev !== generation) throw new Error('Run parameters changed');
    const inputs = await adapter.mergeInputSets(id, selected(sets));
    current();
    if (rev !== generation) throw new Error('Run parameters changed');
    template = schema.inputSetTemplateYaml;
    merged = inputs.mergedInputSetYaml;
    const result = plan();
    yaml.value = result.runtimeInputYaml;
    yaml.disabled = false;
    discovered = true;
    output.textContent = warnings(result) || 'Runtime inputs ready';
  }
  const storageKey = ['factory.harness', route.accountId, route.orgId, targetProject].join('/');
  function composer(label: string, fn: () => unknown) {
    return button(
      label,
      async () => {
        form.disabled = true;
        try {
          await fn();
        } finally {
          form.disabled = false;
        }
      },
      form,
    );
  }
  function background(work: Promise<unknown>) {
    void work.catch((err) => {
      if (panel.isConnected) output.textContent = String(err.message);
    });
  }
  function presetDefaults() {
    return planPipelineRun(
      {
        appId: cfg.appId,
        projectId: targetProject,
        pipelineId: pipeline.value,
        templateYaml: '',
        preset,
        platform: cfg.platform,
      },
      cfg.app,
    );
  }
  pipeline.onchange = () => {
    preset = undefined;
    form.disabled = true;
    background(
      load().finally(() => {
        form.disabled = false;
      }),
    );
  };
  for (const [label, value] of [
    ['DEV CI', 'dev-ci'],
    ['UAT Deploy', 'uat-deploy'],
    ['Self-Service Infra', 'self-service'],
  ] as const) {
    composer(label, async () => {
      preset = value;
      if (value === 'self-service') pipeline.value = cfg.platform.pipelineId;
      else if (client() === platform) await pipelines(platformRoute ? undefined : route.pipelineId);
      const defaults = presetDefaults();
      branch.value = defaults.branch ?? '';
      const schema = await load(defaults.stageIdentifiers);
      if (value === 'self-service') await discover(schema);
    });
  }
  composer('Import From Git', async () => {
    await app.importPipelineFromGit(cfg.pipeline);
    await pipelines(cfg.pipeline.identifier);
    preset = undefined;
    await load();
  });
  composer('Discover <+input> & Auto-Fill', discover);
  const runButton = composer('Run Pipeline', async () => {
    if (!discovered) await discover();
    const result = plan(yaml.value);
    if (!result.readyToExecute) throw new Error(warnings(result));
    const adapter = client();
    const id = pipeline.value;
    const run = await adapter.executePipeline(id, {
      runtimeInputYaml: result.runtimeInputYaml,
      ...(adapter === platform && { runtimeInputs: result.resolvedVars }),
      branch: result.branch,
      inputSetReferences: result.inputSetReferences,
      stageIdentifiers: result.stageIdentifiers,
    });
    current();
    background(watch(adapter, id, run.planExecution.uuid));
  });
  runButton.style.cssText =
    'display:block;width:100%;padding:.65rem;margin:.5rem 0;background:#163d67;color:white;border:0;border-radius:4px;font-weight:700;cursor:pointer';
  composer('Save Last Run', () => {
    sessionStorage.setItem(
      storageKey,
      JSON.stringify({
        pipelineId: pipeline.value,
        branch: branch.value,
        inputSetReferences: selected(sets),
        stageIdentifiers: selected(stages),
      }),
    );
    output.textContent = 'Run parameters saved';
  });
  composer('Restore Last Run', async () => {
    const saved = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null');
    if (!saved) throw new Error('No saved run');
    pipeline.value = saved.pipelineId;
    if (!pipeline.value) throw new Error('Saved pipeline unavailable');
    preset = undefined;
    branch.value = saved.branch;
    await load(saved.stageIdentifiers, saved.inputSetReferences);
  });
  const status = document.createElement('strong');
  const chips = document.createElement('div');
  monitor.append(status, chips);
  let controller: AbortController | undefined;
  let active: { adapter: typeof app; pipelineId: string; id: string; failed: string[] } | undefined;
  let report = '';
  let canAbort = false;
  function updateMonitorButtons() {
    retry.disabled = !active?.failed.length;
    abort.disabled = !canAbort;
  }
  async function inspect() {
    const run = active;
    if (!run) return;
    const evidence = await extractHarnessEvidence(run.adapter, run.id, cfg.extractionConfig);
    current();
    if (run !== active) return;
    if (evidence.pipelineId !== run.pipelineId) throw new Error('Unexpected pipeline');
    report = JSON.stringify(evidence, null, 2);
    output.textContent = report;
  }
  async function watch(adapter: typeof app, pipelineId: string, id: string) {
    current();
    controller?.abort();
    controller = new AbortController();
    const signal = controller.signal;
    const run = { adapter, pipelineId, id, failed: [] as string[] };
    active = run;
    monitor.hidden = false;
    status.textContent = id + ' · Watching';
    report = '';
    output.textContent = '';
    chips.replaceChildren();
    canAbort = false;
    updateMonitorButtons();
    try {
      const state = await adapter.watchExecution(id, {
        signal,
        onUpdate: (state) => {
          current();
          if (state.graph.pipelineExecutionSummary.pipelineIdentifier !== pipelineId)
            throw new Error('Unexpected pipeline');
          status.textContent =
            id + ' · ' + state.status + (state.timedOut ? ' (watch timed out)' : '');
          chips.replaceChildren();
          for (const [stage, stageStatus] of Object.entries(state.stageStatuses)) {
            const chip = document.createElement('span');
            chip.textContent = stage + ' · ' + stageStatus;
            chip.style.cssText =
              'display:inline-block;background:#eef2f6;border-radius:1em;padding:.2em .6em;margin:.2em';
            chips.append(chip);
          }
          run.failed = state.failedStages;
          canAbort = state.status === 'Running' || state.status === 'Paused';
          updateMonitorButtons();
        },
      });
      if (state.status === 'Failed' && active === run) await inspect();
    } catch (err) {
      if (!signal.aborted) throw err;
    }
  }
  const abort = button(
    'Abort',
    async () => {
      const run = active!;
      await run.adapter.interruptExecution(run.id, 'AbortAll');
      if (active === run) await watch(run.adapter, run.pipelineId, run.id);
    },
    monitor,
  );
  const retry = button(
    'Retry Failed Stage',
    async () => {
      const run = active!;
      if (!run.failed.length) throw new Error('No failed stages');
      const result = await run.adapter.retryExecution(run.pipelineId, run.id, {
        retryStages: run.failed,
      });
      if (active === run) await watch(run.adapter, run.pipelineId, result.planExecution.uuid);
    },
    monitor,
  );
  button('Inspect #5 Evidence', inspect, monitor);
  button(
    'Copy JSON',
    async () => {
      if (!report) await inspect();
      if (report) await navigator.clipboard.writeText(report);
    },
    monitor,
  );
  button(
    'Export JSON',
    async () => {
      if (!report) await inspect();
      if (!report) return;
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([report], { type: 'application/json' }));
      link.download = active!.id + '.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    },
    monitor,
  );
  monitor.hidden = !route.executionId;
  if (route.executionId)
    background(watch(platformRoute ? platform : app, route.pipelineId!, route.executionId));
  background(
    (async () => {
      form.disabled = true;
      try {
        await pipelines(preset === 'self-service' ? cfg.platform.pipelineId : route.pipelineId);
        const defaults = presetDefaults();
        branch.value = cfg.branch ?? defaults.branch ?? '';
        const schema = await load(
          cfg.stageIdentifiers ?? defaults.stageIdentifiers,
          cfg.inputSetReferences,
        );
        if (preset === 'self-service')
          await discover(cfg.stageIdentifiers?.length ? undefined : schema);
      } finally {
        form.disabled = false;
      }
    })(),
  );

  const connectors = document.createElement('fieldset');
  const legend = document.createElement('legend');
  legend.textContent = 'Connectors';
  const list = document.createElement('div');
  const picker = document.createElement('select');
  const editor = document.createElement('textarea');
  editor.rows = 8;
  editor.style.width = '100%';
  for (const name of [...cfg.connectors.map((c) => c.type), 'All 4 Standard']) {
    const option = document.createElement('option');
    option.value = option.textContent = name;
    picker.append(option);
  }
  picker.value = 'Github';
  function templates() {
    return cfg.connectors.filter(
      (c) => picker.value === 'All 4 Standard' || c.type === picker.value,
    );
  }
  function fillConnectorSpec() {
    const selected = templates();
    editor.value = JSON.stringify(
      selected.length === 1 ? selected[0]!.spec : selected.map((c) => c.spec),
      null,
      2,
    );
  }
  picker.onchange = fillConnectorSpec;
  const presetLabel = document.createElement('label');
  presetLabel.append('Connector preset ', picker);
  const specLabel = document.createElement('label');
  specLabel.append('Connector spec JSON ', editor);
  connectors.append(legend, list, presetLabel, specLabel);
  actions.append(connectors);
  fillConnectorSpec();
  async function refreshConnectors() {
    const rows = await app.listConnectors();
    current();
    list.replaceChildren();
    if (!rows.length) list.textContent = 'No project connectors';
    for (const row of rows) {
      const line = document.createElement('div');
      const summary = document.createElement('span');
      summary.textContent = [row.identifier, row.type, row.connectivityStatus].join(' · ');
      line.append(summary);
      button(
        'Test Connection',
        async () => {
          const result = await app.testConnector(row.identifier);
          current();
          summary.textContent = [row.identifier, row.type, result.status].join(' · ');
        },
        line,
      );
      list.append(line);
    }
  }
  button(
    'Create Connector',
    async () => {
      const selected = templates();
      const parsed = JSON.parse(editor.value);
      const specs = selected.length === 1 ? [parsed] : parsed;
      if (
        !Array.isArray(specs) ||
        specs.length !== selected.length ||
        specs.some((s) => !s || typeof s !== 'object' || Array.isArray(s))
      )
        throw new Error('Provide one spec object per selected connector');
      if (hasPlaintextSecret(specs))
        throw new Error('PLAINTEXT_SECRET_REJECTED: use Harness secret references');
      for (const [index, template] of selected.entries()) {
        await app.createConnector({ ...template, spec: specs[index] });
        await refreshConnectors();
      }
    },
    connectors,
  );
  background(refreshConnectors());

  /* Composable Batch Workflow Runner (single batch Preview + Confirm inside SSO tab) */
  const batchBox = document.createElement('fieldset');
  const batchLegend = document.createElement('legend');
  batchLegend.textContent = 'Batch Workflow (Compose Actions)';
  const batchTemplate = document.createElement('select');
  for (const name of ['full-onboard', 'connectors-and-infra', 'import-and-run'] as const) {
    const opt = document.createElement('option');
    opt.value = opt.textContent = name;
    batchTemplate.append(opt);
  }
  batchTemplate.value = 'full-onboard';
  const batchEditor = document.createElement('textarea');
  batchEditor.rows = 7;
  batchEditor.style.width = '100%';
  const batchStatus = document.createElement('div');
  const batchTemplateLabel = document.createElement('label');
  batchTemplateLabel.append('Workflow template ', batchTemplate);
  const batchPlanLabel = document.createElement('label');
  batchPlanLabel.append('Workflow Plan JSON (paste multi-app plan or load template) ', batchEditor);
  batchBox.append(batchLegend, batchTemplateLabel, batchPlanLabel, batchStatus);
  actions.append(batchBox);

  function loadBatchTemplate() {
    const tpl = batchTemplate.value as WorkflowTemplateName;
    const basePlan = cfg.workflowPlans[tpl];
    if (!basePlan) return;
    const scopedPlan: HarnessWorkflowPlan = {
      ...basePlan,
      accountId: route.accountId,
      orgId: route.orgId,
      steps: basePlan.steps.map((s) =>
        s.appId === cfg.appId ? { ...s, projectId: targetProject } : s,
      ),
    };
    batchEditor.value = JSON.stringify(scopedPlan, null, 2);
  }
  batchTemplate.onchange = loadBatchTemplate;
  loadBatchTemplate();

  let batchController: AbortController | undefined;
  let lastBatchReport = '';
  function deriveFallbackAppParams(rawId: string): DerivedAppParams {
    if (rawId.toUpperCase() === cfg.app.appId) return cfg.app;
    const appId = rawId.trim().toUpperCase();
    const appIdLower = appId.toLowerCase();
    const appSlug = 'custody-' + appIdLower.replace(/[^a-z0-9-]/g, '-');
    const appIdentifier = appSlug.replace(/[^a-zA-Z0-9_]/g, '_');
    return {
      appId,
      appIdLower,
      appSlug,
      appIdentifier,
      namespace: 'custody-' + appIdLower.replace(/[^a-z0-9-]/g, '-') + '-dev',
      costCenter: 'CC-4400',
      iamRole: 'custody-' + appIdLower.replace(/[^a-z0-9-]/g, '-') + '-ecs-role',
      vaultSafe: 'SAFE-CUS-' + appId.replace(/^APP-/i, ''),
      harnessService: 'svc_' + appIdLower.replace(/[^a-z0-9_]/g, '_'),
      changeSummary: '[Migration Factory] Standard AWS onboarding for ' + appId,
    };
  }
  const stopBatchBtn = button(
    'Stop Batch',
    () => {
      batchController?.abort();
      batchStatus.textContent = 'Stopping after current step...';
    },
    batchBox,
  );
  stopBatchBtn.disabled = true;

  button(
    'Run Batch Workflow',
    async () => {
      const parsedPlan = JSON.parse(batchEditor.value) as HarnessWorkflowPlan;
      if (!parsedPlan || !Array.isArray(parsedPlan.steps) || !parsedPlan.steps.length) {
        throw new Error('Workflow plan must contain at least one step');
      }
      validateWorkflowPlanSecrets(parsedPlan);
      const summaryPreview = {
        planName: parsedPlan.name,
        stepCount: parsedPlan.steps.length,
        steps: parsedPlan.steps.map((s) => ({
          id: s.id,
          kind: s.kind,
          appId: s.appId,
          projectId: s.projectId,
        })),
      };
      const approved = await preview({
        method: 'POST',
        path: '/gateway/batch-workflow (' + parsedPlan.steps.length + ' steps)',
        body: summaryPreview,
      });
      if (!approved) throw new Error('Cancelled');
      batchController?.abort();
      batchController = new AbortController();
      stopBatchBtn.disabled = false;
      batchStatus.textContent = 'Running 0/' + parsedPlan.steps.length + '...';
      try {
        const batchReport = await runHarnessWorkflow(
          parsedPlan,
          (projId) =>
            new BrowserSameOriginHarnessAdapter(
              { accountId: route.accountId, orgId: route.orgId, projectId: projId },
              async () => {
                current();
                return true;
              },
            ),
          {
            signal: batchController.signal,
            extractionConfig: cfg.extractionConfig,
            resolveAppParams: deriveFallbackAppParams,
            onStepUpdate: (idx, total, step, res) => {
              current();
              batchStatus.textContent = res
                ? '[' + (idx + 1) + '/' + total + '] ' + step.id + ' -> ' + res.status
                : '[' + (idx + 1) + '/' + total + '] Running ' + step.id + ' (' + step.kind + ')...';
            },
          },
        );
        lastBatchReport = JSON.stringify(batchReport, null, 2);
        output.textContent = lastBatchReport;
        batchStatus.textContent =
          'Done · ok=' +
          batchReport.ok +
          ' completed=' +
          batchReport.completed +
          ' skipped=' +
          batchReport.skipped +
          ' failed=' +
          batchReport.failed;
        background(refreshConnectors());
        background(pipelines(pipeline.value || undefined));
      } finally {
        stopBatchBtn.disabled = true;
      }
    },
    batchBox,
  );
  button(
    'Copy Batch Report',
    async () => {
      if (lastBatchReport) await navigator.clipboard.writeText(lastBatchReport);
    },
    batchBox,
  );

  const routeWatch = setInterval(() => {
    if (!panel.isConnected || location.href !== initial) {
      controller?.abort();
      batchController?.abort();
      for (const dialog of pendingDialogs) dialog.close();
      panel.remove();
      clearInterval(routeWatch);
    }
  }, 250);
  button('Close', () => panel.remove());
}

export function buildHarnessBookmarklet(config: HarnessBookmarkletConfig) {
  const source = [
    parseHarnessUrl,
    projectToAppId,
    gatewayUrl,
    hasPlaintextSecret,
    HarnessGateway,
    BrowserSameOriginHarnessAdapter,
    extractHarnessEvidence,
    harnessScalars,
    parseRuntimeInputTemplate,
    planPipelineRun,
    validateWorkflowPlanSecrets,
    runHarnessWorkflow,
    mountHarnessOverlay,
  ]
    .map((fn) => fn.toString().replace(/\s*\n\s*/g, ' '))
    .join(' ');
  const app = deriveAppParams(config.appId);
  const projectId =
    config.runtimeInputs.targetProjectIdentifier ??
    app.appIdLower.replaceAll('-', '_') + '_' + app.appIdentifier;
  const makePlan = (template: WorkflowTemplateName) =>
    buildHarnessWorkflowPlan({
      accountId: 'custody_bank_prod',
      orgId: 'custody',
      template,
      apps: [
        {
          appId: config.appId,
          projectId,
          pipeline: config.pipeline,
          platform: config.platform,
          branch: config.branch,
          stageIdentifiers: config.stageIdentifiers,
          inputSetReferences: config.inputSetReferences,
          runPreset: config.preset && config.preset !== 'self-service' ? config.preset : 'dev-ci',
        },
      ],
    });
  const payload = serializeForInlineJs({
    ...config,
    app,
    connectors: deriveAppConnectors(config.appId, {
      repoName: config.pipeline.gitDetails.repoName,
    }),
    workflowPlans: {
      'full-onboard': makePlan('full-onboard'),
      'connectors-and-infra': makePlan('connectors-and-infra'),
      'import-and-run': makePlan('import-and-run'),
    },
    extractionConfig: config.extractionConfig ?? DEFAULT_HARNESS_EXTRACTION_CONFIG,
  });
  return (
    'javascript:void (()=>{' +
    source +
    ' try { mountHarnessOverlay(' +
    payload.replaceAll('%', '\\u0025') +
    ') } catch (err) { alert(err.message) } })()'
  );
}

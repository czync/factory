import { deriveAppParams } from './onboardingParams.ts';

export type RunPreset = 'dev-ci' | 'uat-deploy' | 'self-service';
export interface RunInput {
  appId: string;
  projectId: string;
  pipelineId: string;
  templateYaml: string;
  mergedInputSetYaml?: string;
  preset?: RunPreset;
  platform?: { projectId: string; pipelineId: string };
  branch?: string;
  stageIdentifiers?: string[];
  inputSetReferences?: string[];
  overrides?: Record<string, string>;
  notes?: string;
  runtimeInputYaml?: string;
}

// Read Harness scalar lines and correlate variable values with the enclosing list item.
export function harnessScalars(yaml: string) {
  let variable: { name: string; indent: number } | undefined;
  function decode(raw: string) {
    if (raw.startsWith('"') && raw.endsWith('"')) {
      try {
        return String(JSON.parse(raw));
      } catch {
        return raw.slice(1, -1);
      }
    }
    return raw.startsWith("'") && raw.endsWith("'") ? raw.slice(1, -1).replaceAll("''", "'") : raw;
  }
  return yaml.split(/\r?\n/).flatMap((line, index) => {
    if (!line.trim() || line.trimStart().startsWith('#')) return [];
    const match = /^( *)(- +)?([\w.-]+):(?: +(.*)| *)$/.exec(line);
    const indent = line.length - line.trimStart().length;
    if (variable && indent < variable.indent) variable = undefined;
    if (!match) return [];
    const [, spaces = '', dash = '', key = '', tail = ''] = match;
    const raw = (
      /^("(?:\\.|[^"\\])*"|'(?:''|[^'])*'|.*?)(?:\s+#.*)?\s*$/.exec(tail)?.[1] ?? tail
    ).trim();
    const value = decode(raw);
    if (key === 'name') variable = { name: value, indent: spaces.length + dash.length };
    return [
      {
        key: key === 'value' && variable?.indent === indent ? variable.name : key,
        value,
        index,
        prefix: line.slice(0, line.indexOf(':') + 1),
      },
    ];
  });
}

export function parseRuntimeInputTemplate(templateYaml: string) {
  const fields = harnessScalars(templateYaml)
    .filter((s) => s.value.startsWith('<+input>'))
    .map(({ key, value }) => {
      const defaultValue = /\.default\(([^)]*)\)/.exec(value)?.[1];
      const allowedValues = /\.allowedValues\(([^)]*)\)/
        .exec(value)?.[1]
        ?.split(',')
        .map((v) => v.trim());
      return { key, defaultValue, allowedValues, required: !defaultValue };
    });
  return { fields };
}

export function planPipelineRun(input: RunInput, app = deriveAppParams(input.appId)) {
  const { preset, projectId, templateYaml } = input;
  const serviceIdentifier = app.harnessService;
  const self = preset === 'self-service';
  const stageIdentifiers =
    input.stageIdentifiers ??
    (preset === 'dev-ci'
      ? ['build_and_scan']
      : preset === 'uat-deploy'
        ? ['build_and_scan', 'deploy_uat']
        : []);
  const branch =
    input.branch ||
    (preset === 'dev-ci' ? 'develop' : preset === 'uat-deploy' ? 'release/2.4.1' : undefined);
  const scalarMap = (yaml: string) =>
    Object.fromEntries(harnessScalars(yaml).map((s) => [s.key, s.value]));
  const values: Record<string, string> = Object.assign(
    Object.create(null),
    {
      ...app,
      targetProjectIdentifier: projectId,
      serviceRef: serviceIdentifier,
      serviceIdentifier,
      ...(self && { deploymentType: 'ECS', environments: 'dev,uat,prod' }),
    },
    scalarMap(input.mergedInputSetYaml ?? ''),
    branch && { branch },
    input.overrides,
  );
  const edited = input.runtimeInputYaml;
  const actual = edited === undefined ? undefined : harnessScalars(edited);
  const occurrences = new Map<string, number>();
  const lines = (edited ?? templateYaml).split(/\r?\n/);
  const resolvedVars: Record<string, string> = Object.create(null);
  const unresolvedFields = new Set<string>();
  const validationErrors: string[] = [];
  const fields = parseRuntimeInputTemplate(templateYaml).fields;
  const slots = harnessScalars(templateYaml).filter((s) => s.value.startsWith('<+input>'));
  fields.forEach((field, i) => {
    const { key, defaultValue, allowedValues } = field;
    const occurrence = occurrences.get(key) ?? 0;
    occurrences.set(key, occurrence + 1);
    const slot = actual ? actual.filter((s) => s.key === key)[occurrence] : slots[i];
    if (!slot && field.required) {
      unresolvedFields.add(key);
      return;
    }
    const override =
      input.overrides && Object.hasOwn(input.overrides, key) ? input.overrides[key] : undefined;
    const value = actual
      ? (override ?? slot?.value ?? defaultValue)
      : (values[key] ?? defaultValue);
    if (!value?.trim() || value.includes('<+input>')) {
      unresolvedFields.add(key);
      return;
    }
    resolvedVars[key] = value;
    if (allowedValues && !allowedValues.includes(value))
      validationErrors.push(key + ' must be one of ' + allowedValues.join(', '));
    if (slot && (!actual || override !== undefined))
      lines[slot.index] = slot.prefix + ' ' + JSON.stringify(value);
    if (!slot && override !== undefined)
      validationErrors.push('Missing YAML field for override: ' + key);
  });
  const runtimeInputYaml = lines.join('\n');
  if (runtimeInputYaml.includes('<+input>') && !unresolvedFields.size)
    validationErrors.push('Runtime YAML contains unresolved <+input>');
  return {
    pipelineId: self ? (input.platform?.pipelineId ?? 'ss_onboard_app_infra') : input.pipelineId,
    projectId: self ? (input.platform?.projectId ?? 'platform_self_service') : projectId,
    runtimeInputYaml,
    branch: input.branch || resolvedVars.branch || branch,
    stageIdentifiers,
    inputSetReferences: input.inputSetReferences ?? [],
    notes: input.notes,
    resolvedVars,
    unresolvedFields: [...unresolvedFields],
    validationErrors,
    readyToExecute: !unresolvedFields.size && !validationErrors.length,
  };
}

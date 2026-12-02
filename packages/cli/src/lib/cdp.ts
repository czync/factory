import { matchesPathnameBoundary } from '../../../shared/portalPath.ts';
export { matchesPathnameBoundary } from '../../../shared/portalPath.ts';
import { serviceNowTarget } from '../../../shared/serviceNow.ts';
import { lstatSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import { AGENT_KIT_DIR, validatePortalSlug, type DerivedAppParams } from './derive.ts';
import { ZERO_CDP_FORM_RUNTIME } from '../../../shared/zeroCdpFormRuntime.ts';

const PARAM_KEY_VALUES = [
  'appId',
  'appIdLower',
  'appSlug',
  'appIdentifier',
  'namespace',
  'costCenter',
  'iamRole',
  'vaultSafe',
  'harnessService',
  'changeSummary',
] as const satisfies ReadonlyArray<keyof DerivedAppParams>;

export interface PortalField {
  name: string;
  label?: string;
  selector: string;
  inputType?: string;
  required?: boolean;
  source?: keyof DerivedAppParams;
  template?: string;
  staticValue?: string;
  checked?: boolean;
}

export interface PortalRecipe {
  label: string;
  urlPattern: string;
  submitPolicy: string;
  fields: PortalField[];
}

export interface PortalRecipesFile {
  version: string;
  portals: Record<string, PortalRecipe>;
}

export interface CdpTarget {
  id: string;
  title: string;
  url: string;
  type: string;
  webSocketDebuggerUrl?: string;
}

export interface PortalFieldOutcome {
  name: string;
  required: boolean;
  status:
    | 'verified'
    | 'missing_selector'
    | 'ambiguous_selector'
    | 'not_editable'
    | 'invalid_option'
    | 'readback_mismatch';
  verified: boolean;
}

export interface PortalAutofillResult {
  ok: boolean;
  portal: string;
  label: string;
  mode: 'live' | 'dry-run';
  fieldsPopulated: number;
  fieldResults?: PortalFieldOutcome[];
  receipt: string;
  note: string;
}

export const PortalFieldSchema = z
  .object({
    name: z.string().min(1).max(128),
    label: z.string().max(256).optional(),
    selector: z.string().min(1).max(512),
    inputType: z.string().max(64).optional(),
    required: z.boolean().optional(),
    source: z.enum(PARAM_KEY_VALUES).optional(),
    template: z.string().max(512).optional(),
    staticValue: z.string().max(512).optional(),
    checked: z.boolean().optional(),
  })
  .refine(
    (f) =>
      f.source !== undefined ||
      f.template !== undefined ||
      f.staticValue !== undefined ||
      f.checked !== undefined,
    { message: 'Field must define one of source, template, staticValue, or checked' },
  );

export const StandaloneRecordedRecipeSchema = z.object({
  version: z.string().min(1),
  portal: z.string().min(1).max(64),
  label: z.string().max(256).optional(),
  urlPattern: z.string().url(),
  submitPolicy: z.string().min(1),
  fields: z.array(PortalFieldSchema).min(1).max(100),
});

const OPAQUE_PATH_SEGMENT_REGEX =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{16,}|\d{5,}|eyJ[A-Za-z0-9_-]{8,}|[A-Za-z0-9_-]{24,})$/i;

export function formatSafeUrlForLog(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return '<invalid-url>';
  }
  const safeSegments = parsed.pathname
    .split('/')
    .map((seg) => {
      if (!seg) return '';
      if (OPAQUE_PATH_SEGMENT_REGEX.test(seg)) return '<redacted>';
      return seg;
    })
    .join('/');
  return `${parsed.origin}${safeSegments || '/'}`;
}

export function loadPortalRecipes(): PortalRecipesFile {
  const path = resolve(AGENT_KIT_DIR, 'recipes/portal-autofill.json');
  return JSON.parse(readFileSync(path, 'utf8')) as PortalRecipesFile;
}

export function loadPortalRecipe(
  portalKey: string,
  recipeFilePath?: string,
  target?: { sysId?: string },
): { key: string; recipe: PortalRecipe } {
  if (recipeFilePath) {
    const absPath = resolve(recipeFilePath);
    const stat = lstatSync(absPath);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024) {
      throw new Error(`Invalid or oversized recipe file: "${absPath}"`);
    }
    const parsed = StandaloneRecordedRecipeSchema.parse(JSON.parse(readFileSync(absPath, 'utf8')));
    const key = validatePortalSlug(parsed.portal);
    return {
      key,
      recipe: {
        label: parsed.label ?? `${key} Recorded Recipe`,
        urlPattern: parsed.urlPattern,
        submitPolicy: parsed.submitPolicy,
        fields: parsed.fields,
      },
    };
  }

  const safePortal = validatePortalSlug(portalKey);
  const recipes = loadPortalRecipes();
  const recipe = recipes.portals[safePortal];
  if (!recipe) {
    throw new Error(
      `Unknown portal "${portalKey}". Available: ${Object.keys(recipes.portals).join(', ')}`,
    );
  }
  if (safePortal === 'servicenow' && target) {
    const url = serviceNowTarget(
      process.env.SERVICENOW_BASE_URL ?? new URL(recipe.urlPattern).origin,
      target.sysId ?? process.env.SERVICENOW_CAT_ITEM_SYS_ID,
    );
    return { key: safePortal, recipe: { ...recipe, urlPattern: url.href } };
  }
  return { key: safePortal, recipe };
}

export function resolvePortalFieldValue(
  field: PortalField,
  params: DerivedAppParams,
): string | null {
  if (field.checked !== undefined) {
    return String(field.checked);
  }
  if (field.source) {
    return String(params[field.source]);
  }
  if (field.template) {
    let rendered = field.template;
    for (const key of PARAM_KEY_VALUES) {
      rendered = rendered.replaceAll(`{{${key}}}`, params[key]);
    }
    if (rendered.includes('<REDACTED')) return null;
    return rendered;
  }
  if (field.staticValue !== undefined) {
    if (field.staticValue.startsWith('<REDACTED')) {
      return null;
    }
    return field.staticValue;
  }
  return null;
}

export interface UrlConstraint {
  origin: string;
  pathnamePrefix: string;
  requiredQuery: Array<[string, string]>;
}

export function parseRecipeUrlConstraint(urlPattern: string): UrlConstraint {
  let parsed: URL;
  try {
    parsed = new URL(urlPattern);
  } catch {
    throw new Error(`Invalid recipe urlPattern "${urlPattern}": must be a valid URL.`);
  }
  const isLoopback =
    parsed.hostname === '127.0.0.1' ||
    parsed.hostname === 'localhost' ||
    parsed.hostname === '[::1]';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLoopback)) {
    throw new Error(
      `Insecure recipe urlPattern "${urlPattern}": HTTPS is required for non-loopback portals.`,
    );
  }
  return {
    origin: parsed.origin,
    pathnamePrefix: parsed.pathname === '/' ? '/' : parsed.pathname.replace(/\/+$/, '') || '/',
    requiredQuery: [...parsed.searchParams.entries()],
  };
}

export function matchesUrlConstraint(rawUrl: string, constraint: UrlConstraint): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.origin !== constraint.origin) return false;
  if (!matchesPathnameBoundary(parsed.pathname, constraint.pathnamePrefix)) return false;
  for (const [k, v] of constraint.requiredQuery) {
    if (parsed.searchParams.get(k) !== v) return false;
  }
  return true;
}

export async function listCdpTargets(cdpPort: number): Promise<CdpTarget[] | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${cdpPort}/json/list`, {
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as unknown;
    return Array.isArray(data) ? (data as CdpTarget[]) : null;
  } catch {
    return null;
  }
}

export function selectStrictCdpTarget(
  targets: CdpTarget[],
  constraint: UrlConstraint,
  explicitTargetId?: string,
): CdpTarget {
  const pageTargets = targets.filter((t) => t.type === 'page' && Boolean(t.webSocketDebuggerUrl));

  if (explicitTargetId) {
    const exact = pageTargets.find((t) => t.id === explicitTargetId);
    if (!exact) {
      throw new Error(`CDP target "${explicitTargetId}" not found among open browser tabs.`);
    }
    if (!matchesUrlConstraint(exact.url, constraint)) {
      throw new Error(
        `CDP target "${explicitTargetId}" (${formatSafeUrlForLog(exact.url)}) does not match expected portal ${constraint.origin}${constraint.pathnamePrefix}.`,
      );
    }
    return exact;
  }

  const matched = pageTargets.filter((t) => matchesUrlConstraint(t.url, constraint));
  if (matched.length === 0) {
    throw new Error(
      `No open Chrome tab matched ${constraint.origin}${constraint.pathnamePrefix}. Refusing to touch unrelated tabs.`,
    );
  }
  if (matched.length > 1) {
    const ids = matched.map((t) => `${t.id} (${formatSafeUrlForLog(t.url)})`).join(', ');
    throw new Error(
      `Multiple Chrome tabs matched ${constraint.origin}${constraint.pathnamePrefix}: ${ids}. Specify --target-id <id>.`,
    );
  }
  return matched[0]!;
}

interface CdpEvaluateMessage {
  id?: number;
  error?: { code?: number; message?: string };
  result?: {
    result?: { type?: string; subtype?: string; value?: unknown; description?: string };
    exceptionDetails?: {
      text?: string;
      exception?: { description?: string; value?: unknown };
    };
  };
}

export async function evaluateInCdpTarget(
  wsUrl: string,
  expression: string,
  timeoutMs = 5000,
): Promise<unknown> {
  return new Promise((resolvePromise, rejectPromise) => {
    let settled = false;
    const ws = new WebSocket(wsUrl);

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      try {
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close();
        }
      } catch {
        // ignore close error
      }
      fn();
    };

    const timeout = setTimeout(() => {
      finish(() => rejectPromise(new Error(`CDP evaluation timed out after ${timeoutMs}ms`)));
    }, timeoutMs);

    ws.addEventListener('open', () => {
      try {
        ws.send(
          JSON.stringify({
            id: 1,
            method: 'Runtime.evaluate',
            params: { expression, returnByValue: true, awaitPromise: true },
          }),
        );
      } catch (err) {
        finish(() =>
          rejectPromise(
            new Error(
              `Failed to send CDP command: ${err instanceof Error ? err.message : String(err)}`,
            ),
          ),
        );
      }
    });

    ws.addEventListener('message', (event) => {
      let msg: CdpEvaluateMessage;
      try {
        msg = JSON.parse(String(event.data)) as CdpEvaluateMessage;
      } catch (err) {
        finish(() =>
          rejectPromise(
            new Error(
              `Malformed CDP JSON message: ${err instanceof Error ? err.message : String(err)}`,
            ),
          ),
        );
        return;
      }

      if (msg.id !== 1) return;

      if (msg.error) {
        finish(() =>
          rejectPromise(
            new Error(
              `CDP protocol error (${msg.error?.code ?? -1}): ${msg.error?.message ?? 'Unknown'}`,
            ),
          ),
        );
        return;
      }

      if (msg.result?.exceptionDetails) {
        const detail =
          msg.result.exceptionDetails.exception?.description ??
          msg.result.exceptionDetails.text ??
          'Uncaught page exception';
        finish(() => rejectPromise(new Error(`CDP runtime exception: ${detail}`)));
        return;
      }

      finish(() => resolvePromise(msg.result?.result?.value));
    });

    ws.addEventListener('close', (ev) => {
      finish(() =>
        rejectPromise(new Error(`CDP WebSocket closed before response (code ${ev.code})`)),
      );
    });

    ws.addEventListener('error', () => {
      finish(() => rejectPromise(new Error('CDP WebSocket connection error')));
    });
  });
}

export async function runPortalAutofill(
  portalKey: string,
  params: DerivedAppParams,
  options: {
    cdpPort: number;
    dryRun: boolean;
    recipeFile?: string;
    sysId?: string;
    targetId?: string;
  },
): Promise<PortalAutofillResult> {
  const { key, recipe } = loadPortalRecipe(
    portalKey,
    options.recipeFile,
    options.dryRun && options.sysId === undefined ? undefined : options,
  );
  const constraint = parseRecipeUrlConstraint(recipe.urlPattern);

  const fieldEntries: Array<{
    selector: string;
    name: string;
    value: string;
    required: boolean;
    inputType?: string;
    checked?: boolean;
  }> = [];
  for (const field of recipe.fields) {
    const resolved = resolvePortalFieldValue(field, params);
    if (resolved !== null) {
      fieldEntries.push({
        selector: field.selector,
        name: field.name,
        value: resolved,
        required: field.required !== false,
        inputType: field.inputType,
        checked: field.checked,
      });
    } else if (field.required !== false) {
      throw new Error(
        `Portal recipe "${key}" required field "${field.name}" resolved to redacted/empty placeholder; replace <REDACTED_*> before autofill.`,
      );
    }
  }

  if (fieldEntries.length === 0) {
    throw new Error(
      `Portal recipe "${key}" has 0 resolved fields (replace <REDACTED_UNMATCHED> placeholders before autofill).`,
    );
  }

  if (options.dryRun) {
    return {
      ok: true,
      portal: key,
      label: recipe.label,
      mode: 'dry-run',
      fieldsPopulated: fieldEntries.length,
      receipt: `dry-run:${key}:${params.appId}`,
      note: `Dry-run preview prepared ${fieldEntries.length} field(s) for ${constraint.origin}${constraint.pathnamePrefix}.`,
    };
  }

  const targets = await listCdpTargets(options.cdpPort);
  if (!targets) {
    return {
      ok: false,
      portal: key,
      label: recipe.label,
      mode: 'dry-run',
      fieldsPopulated: 0,
      receipt: `cdp-offline:${key}`,
      note: `Chrome CDP :${options.cdpPort} is unreachable. Start Chrome with --remote-debugging-port=${options.cdpPort} or pass --dry-run.`,
    };
  }

  let pageTarget: CdpTarget;
  try {
    pageTarget = selectStrictCdpTarget(targets, constraint, options.targetId);
  } catch (err) {
    return {
      ok: false,
      portal: key,
      label: recipe.label,
      mode: 'dry-run',
      fieldsPopulated: 0,
      receipt: `cdp-target-mismatch:${key}`,
      note: err instanceof Error ? err.message : String(err),
    };
  }

  const payload = JSON.stringify({
    origin: constraint.origin,
    pathnamePrefix: constraint.pathnamePrefix,
    requiredQuery: constraint.requiredQuery,
    entries: fieldEntries.map((field) => ({
      s: field.selector,
      n: field.name,
      v: field.value,
      r: field.required,
      t: field.inputType,
      checked: field.checked,
    })),
  });

  const script = `(async (cfg) => {
    const matchesPath = ${matchesPathnameBoundary};
    const routeState = () => {
      if (location.origin !== cfg.origin || !matchesPath(location.pathname || '/', cfg.pathnamePrefix)) {
        return 'origin_or_path_mismatch';
      }
      const currentParams = new URLSearchParams(location.search);
      for (const [k, v] of cfg.requiredQuery) {
        if (currentParams.get(k) !== v) return 'query_mismatch';
      }
      return null;
    };
    const initialReason = routeState();
    const initialUrl = location.origin + location.pathname;
    if (initialReason) {
      return { aborted: true, reason: initialReason, safeUrl: initialUrl, filled: 0, fieldResults: [] };
    }
    // ServiceNow and similar portals populate GlideForm controls after the
    // initial document load. Retry only unresolved selectors so already
    // verified fields do not receive duplicate input/change events.
    const deadline = Date.now() + 2500;
    const pending = cfg.entries.map((entry, index) => ({ ...entry, __index: index }));
    const fieldResults = new Array(cfg.entries.length);
    do {
      const reason = routeState();
      if (reason) {
        return { aborted: true, reason, safeUrl: location.origin + location.pathname, filled: 0, fieldResults: [] };
      }
      const result = ${ZERO_CDP_FORM_RUNTIME}({ entries: pending });
      const retryable = [];
      result.fieldResults.forEach((field, index) => {
        const entry = pending[index];
        if (!entry) return;
        fieldResults[entry.__index] = field;
        if (field.required && (field.status === 'missing_selector' || field.status === 'ambiguous_selector')) {
          retryable.push(entry);
        }
      });
      if (retryable.length === 0 || Date.now() >= deadline) break;
      pending.splice(0, pending.length, ...retryable);
      await new Promise((resolve) => setTimeout(resolve, 100));
    } while (pending.length > 0);
    const verifiedCount = fieldResults.filter((field) => field && field.verified).length;
    return {
      aborted: false,
      safeUrl: location.origin + location.pathname,
      filled: verifiedCount,
      total: cfg.entries.length,
      fieldResults,
    };
  })(${payload})`;
  try {
    const evalRes = (await evaluateInCdpTarget(pageTarget.webSocketDebuggerUrl!, script)) as
      | {
          aborted?: boolean;
          reason?: string;
          filled?: number;
          safeUrl?: string;
          fieldResults?: PortalFieldOutcome[];
        }
      | undefined;

    const safeTargetDisplay = formatSafeUrlForLog(evalRes?.safeUrl ?? pageTarget.url);

    if (!evalRes || evalRes.aborted || typeof evalRes.filled !== 'number') {
      return {
        ok: false,
        portal: key,
        label: recipe.label,
        mode: 'dry-run',
        fieldsPopulated: 0,
        receipt: `cdp-aborted:${key}`,
        note: `Aborted autofill because tab navigated away from ${constraint.origin}${constraint.pathnamePrefix} (${evalRes?.reason ?? 'invalid_result'}).`,
      };
    }

    const fieldResults = Array.isArray(evalRes.fieldResults) ? evalRes.fieldResults : [];
    const failedRequired = fieldResults.filter((r) => r.required && !r.verified);

    if (evalRes.filled === 0) {
      return {
        ok: false,
        portal: key,
        label: recipe.label,
        mode: 'dry-run',
        fieldsPopulated: 0,
        fieldResults,
        receipt: `cdp-zero-fields:${key}`,
        note: `Matched tab ${safeTargetDisplay}, but 0/${fieldEntries.length} selectors verified form inputs.`,
      };
    }

    if (failedRequired.length > 0) {
      const failedSummary = failedRequired.map((f) => `${f.name}:${f.status}`).join(', ');
      return {
        ok: false,
        portal: key,
        label: recipe.label,
        mode: 'dry-run',
        fieldsPopulated: evalRes.filled,
        fieldResults,
        receipt: `cdp-partial:${key}:${params.appId}:${evalRes.filled}of${fieldEntries.length}`,
        note: `Partial autofill on ${safeTargetDisplay} (${evalRes.filled}/${fieldEntries.length} verified); required field(s) failed readback: ${failedSummary}. Refusing to record live receipt.`,
      };
    }

    return {
      ok: true,
      portal: key,
      label: recipe.label,
      mode: 'live',
      fieldsPopulated: evalRes.filled,
      fieldResults,
      receipt: `cdp-autofill:${key}:${params.appId}:${evalRes.filled}of${fieldEntries.length}`,
      note: `Verified ${evalRes.filled}/${fieldEntries.length} field(s) on ${safeTargetDisplay}. Review values and click Submit manually.`,
    };
  } catch (err) {
    return {
      ok: false,
      portal: key,
      label: recipe.label,
      mode: 'dry-run',
      fieldsPopulated: 0,
      receipt: `cdp-error:${key}`,
      note: `CDP evaluation failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

import { recordedControlSelector } from '../../../shared/recordedControl.ts';
import { matchesPathnameBoundary, redactPortalPath } from '../../../shared/portalPath.ts';
import { closeSync, lstatSync, mkdirSync, openSync, readSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import {
  StandaloneRecordedRecipeSchema,
  evaluateInCdpTarget,
  formatSafeUrlForLog,
  listCdpTargets,
  loadPortalRecipes,
  parseRecipeUrlConstraint,
  selectStrictCdpTarget,
  type CdpTarget,
  type UrlConstraint,
} from './cdp.ts';
import {
  deriveAppParams,
  validatePortalSlug,
  writeFileSafeAtPath,
  writeFileSafeContained,
  type DerivedAppParams,
} from './derive.ts';

const MAX_HAR_BYTES = 10 * 1024 * 1024; // 10 MiB
const MAX_HAR_ENTRIES = 500;
const MAX_BODY_BYTES = 64 * 1024; // 64 KiB per request body
const MAX_OBJECT_DEPTH = 12;
const MAX_KEYS_PER_OBJECT = 200;

const SENSITIVE_KEY_REGEX =
  /passw|secret|token|otp|totp|cvv|ssn|api[-_]?key|private[-_]?key|authorization|cookie|credential|session[-_]?id|bearer|pin/i;

export const SENSITIVE_VALUE_REGEX =
  /(?:passw(?:or)?d|passwd|pwd|passphrase|secret|token|otp|totp|cvv|ssn|api[-_]?key|private[-_]?key|access[-_]?key|client[-_]?secret|authorization|bearer|cookie|session[-_]?id|credential|pin)\s*[:=\s]|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|\b(?:AKIA|ASIA)[0-9A-Z]{16}\b|\b(?:gh[pousr]_[A-Za-z0-9_]{16,}|github_pat_[A-Za-z0-9_]{16,}|xox[baprs]-[A-Za-z0-9-]{10,}|hvs\.[A-Za-z0-9_-]{16,}|sk-[A-Za-z0-9_-]{16,})\b|-----BEGIN [A-Z0-9 ]+-----|:\/\/[^/\s:@]+:[^/\s@]+@/i;

const SAFE_ROUTE_QUERY_KEY_REGEX =
  /^(?:id|page|view|tab|form|portal|module|type|action|sysparm_id|sysparm_category)$/i;
const SAFE_ROUTE_QUERY_VAL_REGEX = /^[a-zA-Z0-9_.:-]{1,64}$/;
const SAFE_STATIC_PATH_SEGMENT_REGEX = /^[a-zA-Z][a-zA-Z0-9_.-]{0,31}$/;
const OPAQUE_SEGMENT_REGEX =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{16,}|\d+|eyJ[A-Za-z0-9_-]{8,}|[A-Za-z0-9_-]{24,})$/i;
const SAFE_NUMERIC_KEY_REGEX =
  /^(?:version|page|limit|offset|size|count|index|port|timeout|retries|status)$/i;

const FORBIDDEN_PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export interface RecordedField {
  name: string;
  label: string;
  selector: string;
  inputType: string;
  required?: boolean;
  source?: keyof DerivedAppParams;
  template?: string;
  staticValue?: string;
  checked?: boolean;
}

export interface RecordedPortalRecipe {
  version: string;
  generatedAt: string;
  reviewStatus: 'unreviewed_private_draft';
  sourceMode: 'cdp-live-record' | 'dry-run-sample';
  portal: string;
  urlPattern: string;
  submitPolicy: 'human-click-required';
  fields: RecordedField[];
}

export interface InspectedFormControl {
  label: string;
  name: string;
  id: string;
  type: string;
  selector: string;
  required: boolean;
  options?: string[];
  checked?: boolean;
}

export interface HarPayloadRecipe {
  version: string;
  generatedAt: string;
  appIdReference: string;
  skippedEntries: number;
  requests: Array<{
    method: string;
    urlTemplate: string;
    contentType: string;
    bodyTemplate: unknown;
  }>;
}

const PARAM_KEYS: Array<keyof DerivedAppParams> = [
  'changeSummary',
  'iamRole',
  'namespace',
  'vaultSafe',
  'harnessService',
  'appSlug',
  'appIdentifier',
  'costCenter',
  'appId',
  'appIdLower',
];

function escapeRegexLiteral(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isSafeStructuralRemainder(templated: string): boolean {
  const withoutArnPrefix = templated.replace(
    /^(?:arn:[a-z0-9-]+:[a-z0-9-]+:[a-z0-9-]*:\d*:|urn:[a-z0-9-]+:)/i,
    '',
  );
  const stripped = withoutArnPrefix.replace(/\{\{[a-zA-Z0-9_]+\}\}/g, '');
  return /^[a-zA-Z0-9_./-]*$/.test(stripped);
}

export function encodeTemplatePreservingPlaceholders(templated: string): string {
  return templated
    .split(/(\{\{[a-zA-Z0-9_]+\}\})/g)
    .map((segment) =>
      /^\{\{[a-zA-Z0-9_]+\}\}$/.test(segment) ? segment : encodeURIComponent(segment),
    )
    .join('');
}

export function parameterizeString(
  rawValue: string,
  params: DerivedAppParams,
  opts?: { allowRawStatic?: boolean },
): { source?: keyof DerivedAppParams; template?: string; staticValue?: string } {
  const trimmed = rawValue.trim();
  if (SENSITIVE_VALUE_REGEX.test(trimmed)) {
    return { staticValue: '<REDACTED_SECRET>' };
  }

  for (const key of PARAM_KEYS) {
    if (trimmed === params[key]) {
      return { source: key };
    }
  }

  let templated = trimmed;
  let replaced = false;
  for (const key of PARAM_KEYS) {
    const val = params[key];
    if (val.length >= 4) {
      const tokenRegex = new RegExp(
        `(?<![A-Za-z0-9])${escapeRegexLiteral(val)}(?![A-Za-z0-9])`,
        'g',
      );
      if (tokenRegex.test(templated)) {
        templated = templated.replace(tokenRegex, `{{${key}}}`);
        replaced = true;
      }
    }
  }

  if (replaced) {
    if (opts?.allowRawStatic || isSafeStructuralRemainder(templated)) {
      return { template: templated };
    }
    return { staticValue: '<REDACTED_UNMATCHED>' };
  }
  return {
    staticValue: opts?.allowRawStatic ? trimmed : '<REDACTED_UNMATCHED>',
  };
}

export function parameterizeUnknown(
  value: unknown,
  params: DerivedAppParams,
  depth = 0,
  parentKey = '',
): unknown {
  if (depth > MAX_OBJECT_DEPTH) {
    throw new Error(`Payload exceeds maximum nesting depth of ${MAX_OBJECT_DEPTH}.`);
  }
  if (typeof value === 'string') {
    const res = parameterizeString(value, params, { allowRawStatic: false });
    if (res.source) return `{{${res.source}}}`;
    if (res.template) return res.template;
    if (res.staticValue === '<REDACTED_SECRET>') return '<REDACTED_SECRET>';
    return '<REDACTED_UNMATCHED>';
  }
  if (Array.isArray(value)) {
    if (value.length > MAX_KEYS_PER_OBJECT) {
      throw new Error(`Payload array exceeds maximum length of ${MAX_KEYS_PER_OBJECT}.`);
    }
    return value.map((item) => parameterizeUnknown(item, params, depth + 1, parentKey));
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value);
    if (entries.length > MAX_KEYS_PER_OBJECT) {
      throw new Error(`Payload object exceeds maximum key count of ${MAX_KEYS_PER_OBJECT}.`);
    }
    const out: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const [k, v] of entries) {
      if (FORBIDDEN_PROTO_KEYS.has(k)) {
        continue;
      }
      if (SENSITIVE_KEY_REGEX.test(k)) {
        out[k] = '<REDACTED_SECRET>';
        continue;
      }
      out[k] = parameterizeUnknown(v, params, depth + 1, k);
    }
    return out;
  }
  if (typeof value === 'boolean' || value === null) {
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    if (
      SAFE_NUMERIC_KEY_REGEX.test(parentKey) &&
      Number.isInteger(value) &&
      value >= 0 &&
      value <= 65535
    ) {
      return value;
    }
    return '<REDACTED_NUMBER>';
  }
  return null;
}

function sanitizePathSegmentForHar(segment: string, params: DerivedAppParams): string {
  if (!segment) return '';
  let decoded = segment;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    // Keep raw segment when percent-encoding is malformed
  }
  if (SENSITIVE_VALUE_REGEX.test(decoded)) {
    return '<REDACTED_SECRET>';
  }
  const paramRes = parameterizeString(decoded, params, { allowRawStatic: false });
  if (paramRes.staticValue === '<REDACTED_SECRET>') return '<REDACTED_SECRET>';
  if (paramRes.source) return `{{${paramRes.source}}}`;
  if (paramRes.template) return encodeTemplatePreservingPlaceholders(paramRes.template);
  if (OPAQUE_SEGMENT_REGEX.test(decoded)) {
    return '<REDACTED_SEGMENT>';
  }
  if (SAFE_STATIC_PATH_SEGMENT_REGEX.test(decoded)) {
    return segment;
  }
  return '<REDACTED_SEGMENT>';
}

function sanitizeAndParameterizeUrl(rawUrl: string, params: DerivedAppParams): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid request URL in HAR: "${rawUrl}"`);
  }
  parsed.username = '';
  parsed.password = '';
  parsed.hash = '';

  const templatedPath = parsed.pathname
    .split('/')
    .map((seg) => sanitizePathSegmentForHar(seg, params))
    .join('/');

  const sanitizedPairs: string[] = [];
  for (const [k, v] of parsed.searchParams.entries()) {
    const safeKey = encodeURIComponent(k);
    if (SENSITIVE_KEY_REGEX.test(k)) {
      sanitizedPairs.push(`${safeKey}=<REDACTED_SECRET>`);
      continue;
    }
    if (
      SAFE_ROUTE_QUERY_KEY_REGEX.test(k) &&
      SAFE_ROUTE_QUERY_VAL_REGEX.test(v) &&
      !SENSITIVE_VALUE_REGEX.test(v) &&
      !OPAQUE_SEGMENT_REGEX.test(v)
    ) {
      sanitizedPairs.push(`${safeKey}=${encodeURIComponent(v)}`);
      continue;
    }
    const valParam = parameterizeString(v, params, { allowRawStatic: false });
    if (valParam.staticValue === '<REDACTED_SECRET>') {
      sanitizedPairs.push(`${safeKey}=<REDACTED_SECRET>`);
    } else if (valParam.source) {
      sanitizedPairs.push(`${safeKey}={{${valParam.source}}}`);
    } else if (valParam.template) {
      sanitizedPairs.push(`${safeKey}=${encodeTemplatePreservingPlaceholders(valParam.template)}`);
    } else {
      sanitizedPairs.push(`${safeKey}=<REDACTED_QUERY>`);
    }
  }

  const querySuffix = sanitizedPairs.length > 0 ? `?${sanitizedPairs.join('&')}` : '';
  return `${parsed.origin}${templatedPath || '/'}${querySuffix}`;
}

function selectTargetForRecording(
  targets: CdpTarget[],
  portal: string,
  opts: { targetId?: string; urlPrefix?: string },
): { target: CdpTarget; constraint: UrlConstraint } {
  if (opts.urlPrefix) {
    const constraint = parseRecipeUrlConstraint(opts.urlPrefix);
    return { target: selectStrictCdpTarget(targets, constraint, opts.targetId), constraint };
  }

  const knownPortals = loadPortalRecipes().portals;
  const knownRecipe = knownPortals[portal];
  if (knownRecipe) {
    const constraint = parseRecipeUrlConstraint(knownRecipe.urlPattern);
    return { target: selectStrictCdpTarget(targets, constraint, opts.targetId), constraint };
  }

  if (opts.targetId) {
    const pageTargets = targets.filter((t) => t.type === 'page' && Boolean(t.webSocketDebuggerUrl));
    const exact = pageTargets.find((t) => t.id === opts.targetId);
    if (!exact) {
      throw new Error(`CDP target "${opts.targetId}" not found among open browser tabs.`);
    }
    const sanitized = sanitizeRecordedUrlPattern(exact.url);
    return { target: exact, constraint: parseRecipeUrlConstraint(sanitized) };
  }

  throw new Error(
    `New portal "${portal}" has no configured urlPattern. Pass --url-prefix <https://...> or --target-id <id> to avoid attaching to an unrelated tab.`,
  );
}

export function sanitizeRecordedUrlPattern(
  rawUrl: string,
  requiredQuery: Array<[string, string]> = [],
): string {
  const parsed = new URL(rawUrl);
  parsed.username = '';
  parsed.password = '';
  parsed.hash = '';

  const safePath = redactPortalPath(parsed.pathname, SENSITIVE_VALUE_REGEX);

  const preserved = new URLSearchParams();
  const requiredMap = new Map(requiredQuery);

  for (const [k, v] of parsed.searchParams.entries()) {
    if (SENSITIVE_KEY_REGEX.test(k) || SENSITIVE_VALUE_REGEX.test(v)) continue;
    const isExplicitRequired = requiredMap.has(k) && requiredMap.get(k) === v;
    const isSafeRouteParam =
      SAFE_ROUTE_QUERY_KEY_REGEX.test(k) &&
      SAFE_ROUTE_QUERY_VAL_REGEX.test(v) &&
      !OPAQUE_SEGMENT_REGEX.test(v);
    const isCatalogItem =
      k === 'sys_id' &&
      parsed.searchParams.get('id') === 'sc_cat_item' &&
      /^[a-f0-9]{32}$/i.test(v);
    if (isExplicitRequired || isSafeRouteParam || isCatalogItem) {
      preserved.set(k, v);
    }
  }

  for (const [k, v] of requiredQuery) {
    if (!SENSITIVE_KEY_REGEX.test(k) && !SENSITIVE_VALUE_REGEX.test(v)) {
      preserved.set(k, v);
    }
  }

  const queryStr = preserved.toString();
  return `${parsed.origin}${safePath}${queryStr ? `?${queryStr}` : ''}`;
}

interface BrowserRecordStopResult {
  ok: boolean;
  status: 'stopped' | 'timed_out' | 'navigated_away' | 'disconnected';
  skippedSelectors: number;
  skippedFrames: number;
  events: Array<{
    name: string;
    label: string;
    selector: string;
    inputType: string;
    value: string;
    checked?: boolean;
  }>;
  error?: string;
}

export async function runRecordPortalCommand(
  portal: string,
  opts: {
    app: string;
    attachCdp: string;
    out?: string;
    dryRun: boolean;
    targetId?: string;
    urlPrefix?: string;
    includeStatic?: boolean;
  },
): Promise<void> {
  const safePortal = validatePortalSlug(portal);
  const params = deriveAppParams(opts.app);
  const cdpPort = Number(opts.attachCdp || 9222);
  const defaultPrivateDir = resolve(homedir(), '.factory', 'recordings');

  let rawEvents: Array<{
    name: string;
    label: string;
    selector: string;
    inputType: string;
    value: string;
    checked?: boolean;
  }> = [];
  let urlPattern = `https://${safePortal}.corp.internal/request`;
  let sourceMode: 'cdp-live-record' | 'dry-run-sample' = 'dry-run-sample';

  if (!opts.dryRun) {
    const targets = await listCdpTargets(cdpPort);
    if (!targets) {
      console.error(
        `\n[error] Chrome CDP :${cdpPort} is unreachable. Start Chrome with --remote-debugging-port=${cdpPort} or pass --dry-run explicitly.\n`,
      );
      process.exitCode = 1;
      return;
    }

    let selected: { target: CdpTarget; constraint: UrlConstraint };
    try {
      selected = selectTargetForRecording(targets, safePortal, {
        targetId: opts.targetId,
        urlPrefix: opts.urlPrefix,
      });
    } catch (err) {
      console.error(`\n[error] ${err instanceof Error ? err.message : String(err)}\n`);
      process.exitCode = 1;
      return;
    }

    const { target, constraint } = selected;
    sourceMode = 'cdp-live-record';
    urlPattern = sanitizeRecordedUrlPattern(target.url, constraint.requiredQuery);
    const activeConstraint = parseRecipeUrlConstraint(urlPattern);

    const injectPayload = JSON.stringify({
      expectedOrigin: activeConstraint.origin,
      expectedPathPrefix: activeConstraint.pathnamePrefix,
      requiredQuery: activeConstraint.requiredQuery,
    });

    const injectScript = `((cfg) => {
      const matchesPath = ${matchesPathnameBoundary};
      const isWithinRoute = () => {
        if (location.origin !== cfg.expectedOrigin) return false;
        if (!matchesPath(location.pathname || '/', cfg.expectedPathPrefix)) return false;
        const sp = new URLSearchParams(location.search);
        for (const [k, v] of cfg.requiredQuery) {
          if (sp.get(k) !== v) return false;
        }
        return true;
      };
      if (!isWithinRoute()) {
        throw new Error('Tab navigated away from expected route before recording started');
      }
      if (typeof window.__factoryCollectRecord === 'function') {
        try { window.__factoryCollectRecord(); } catch {}
      }
      const records = new Map();
      const listenerDocuments = [];
      let skippedFrames = 0;
      const collectDocuments = (root) => {
        if (!root || listenerDocuments.includes(root)) return;
        listenerDocuments.push(root);
        let hosts;
        try { hosts = root.querySelectorAll('*'); } catch { return; }
        for (const host of hosts) {
          if (host.shadowRoot) collectDocuments(host.shadowRoot);
          if (host.tagName === 'IFRAME' || host.tagName === 'FRAME') {
            try {
              if (host.contentDocument) collectDocuments(host.contentDocument);
              else skippedFrames++;
            } catch {
              skippedFrames++;
            }
          }
        }
      };
      collectDocuments(document);
      const sensRegex = /passw|secret|token|otp|totp|cvv|ssn|api[-_]?key|private[-_]?key|credential|pin/i;
      const isSensitive = (el) => {
        const type = String(el.type || '').toLowerCase();
        const ac = String(el.getAttribute('autocomplete') || '').toLowerCase();
        if (type === 'password' || type === 'hidden' || ac.includes('password') || ac === 'one-time-code' || ac.startsWith('cc-')) {
          return true;
        }
        const meta = [el.name || '', el.id || '', el.getAttribute('aria-label') || ''].join(' ');
        return sensRegex.test(meta);
      };
      const isContentEditable = (el) => Boolean(el && (el.isContentEditable || el.getAttribute('contenteditable') === 'true' || el.getAttribute('contenteditable') === ''));
      const readValue = (el) => isContentEditable(el) ? String(el.innerText ?? el.textContent ?? '') : String(el.value ?? '');
      const eventElement = (event) => {
        const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
        for (const candidate of path) {
          if (candidate && candidate.nodeType === 1 && ('value' in candidate || isContentEditable(candidate))) return candidate;
        }
        return event.target;
      };
      const getSelector = ${recordedControlSelector};
      const getLabel = (el) => {
        const ownerDocument = el.ownerDocument || document;
        if (el.id) {
          const lbl = ownerDocument.querySelector('label[for=' + JSON.stringify(el.id) + ']');
          if (lbl && lbl.textContent) return lbl.textContent.trim();
        }
        return el.getAttribute('aria-label') || el.name || el.id || 'field';
      };

      let skippedSelectors = 0;
      let finalized = null;
      const finalize = (status) => {
        if (finalized) return finalized;
        clearTimeout(maxTimer);
        for (const ownerDocument of listenerDocuments) {
          ownerDocument.removeEventListener('input', handler, true);
          ownerDocument.removeEventListener('change', handler, true);
        }
        finalized = { status, skippedSelectors, skippedFrames, events: Array.from(records.values()) };
        window.__factoryRecordSession = finalized;
        return finalized;
      };

      const handler = (e) => {
        if (!isWithinRoute()) {
          finalize('navigated_away');
          return;
        }
        const el = eventElement(e);
        if (!el || (!('value' in el) && !isContentEditable(el)) || isSensitive(el)) return;
        const lbl = getLabel(el);
        if (sensRegex.test(lbl)) return;
        const selector = getSelector(el, ${SENSITIVE_VALUE_REGEX});
        if (!selector) {
          skippedSelectors++;
          return;
        }
        const inputType = String(el.type || (isContentEditable(el) ? 'contenteditable' : el.tagName.toLowerCase()));
        const checked = inputType === 'checkbox' || inputType === 'radio' ? Boolean(el.checked) : undefined;
        if (inputType === 'radio' && el.name && checked) {
          records.forEach((old) => {
            if (old.inputType === 'radio' && old.radioName === el.name) old.checked = false;
          });
        }
        records.set(selector, {
          name: el.name || el.id || selector,
          label: lbl,
          selector,
          inputType,
          value: readValue(el),
          ...(checked === undefined ? {} : { checked }),
          ...(inputType === 'radio' && el.name && checked ? { radioName: el.name } : {}),
        });
      };

      for (const ownerDocument of listenerDocuments) {
        ownerDocument.addEventListener('input', handler, true);
        ownerDocument.addEventListener('change', handler, true);
      }
      const maxTimer = setTimeout(() => {
        finalize('timed_out');
      }, 300000);

      window.__factoryCollectRecord = () => {
        const result = finalized || finalize('stopped');
        delete window.__factoryCollectRecord;
        delete window.__factoryRecordSession;
        return result;
      };

      return { attached: true, safeUrl: location.origin + location.pathname };
    })(${injectPayload})`;

    await evaluateInCdpTarget(target.webSocketDebuggerUrl!, injectScript);
    console.log(
      `\n[recording] Attached to Chrome CDP :${cdpPort} (${formatSafeUrlForLog(target.url)})`,
    );
    console.log(
      `Fill out the ${safePortal} form for ${params.appId} in your browser (passwords/tokens are excluded), then press ENTER here to finish...`,
    );

    const stopInBrowser = async (): Promise<BrowserRecordStopResult> => {
      try {
        const raw = (await evaluateInCdpTarget(
          target.webSocketDebuggerUrl!,
          'typeof window.__factoryCollectRecord === "function" ? window.__factoryCollectRecord() : (window.__factoryRecordSession || null)',
        )) as {
          status?: string;
          skippedSelectors?: number;
          skippedFrames?: number;
          events?: unknown;
        } | null;

        if (!raw || typeof raw !== 'object' || !Array.isArray(raw.events)) {
          return {
            ok: false,
            status: 'disconnected',
            skippedSelectors: 0,
            skippedFrames: 0,
            events: [],
            error: 'Browser recorder session was missing (page reloaded or closed).',
          };
        }
        const status =
          raw.status === 'timed_out' || raw.status === 'navigated_away' ? raw.status : 'stopped';
        return {
          ok: true,
          status,
          skippedSelectors:
            typeof raw.skippedSelectors === 'number' && raw.skippedSelectors >= 0
              ? raw.skippedSelectors
              : 0,
          skippedFrames:
            typeof raw.skippedFrames === 'number' && raw.skippedFrames >= 0 ? raw.skippedFrames : 0,
          events: raw.events as BrowserRecordStopResult['events'],
        };
      } catch (err) {
        return {
          ok: false,
          status: 'disconnected',
          skippedSelectors: 0,
          skippedFrames: 0,
          events: [],
          error: err instanceof Error ? err.message : String(err),
        };
      }
    };

    const onSignal = () => {
      void stopInBrowser().finally(() => {
        process.exit(130);
      });
    };
    process.once('SIGINT', onSignal);
    process.once('SIGTERM', onSignal);

    const rl = createInterface({ input: process.stdin, output: process.stdout });
    let collected: BrowserRecordStopResult;
    try {
      await rl.question('');
    } finally {
      rl.close();
      process.removeListener('SIGINT', onSignal);
      process.removeListener('SIGTERM', onSignal);
      collected = await stopInBrowser();
    }

    if (!collected.ok) {
      console.error(
        `\n[error] Recording ended without valid capture (${collected.status}: ${collected.error ?? 'disconnected'}). Existing recipe file (if any) was NOT overwritten.\n`,
      );
      process.exitCode = 1;
      return;
    }

    if (collected.status === 'timed_out') {
      console.warn(
        `\n[warn] Recording hit 5-minute timeout; recovered ${collected.events.length} stashed field event(s).`,
      );
    } else if (collected.status === 'navigated_away') {
      console.warn(
        `\n[warn] Browser navigated away from ${urlPattern}; stopped capture and recovered ${collected.events.length} stashed field event(s).`,
      );
    }

    if (collected.skippedSelectors > 0) {
      console.warn(
        `[warn] Skipped ${collected.skippedSelectors} field event(s) because no unique safe selector was available; review the recipe before use.`,
      );
    }
    if (collected.skippedFrames > 0) {
      console.warn(
        `[warn] ${collected.skippedFrames} cross-origin iframe(s) could not be recorded. Open the portal form directly in that frame or use a same-origin tab before recording again.`,
      );
    }

    rawEvents = collected.events;
  } else {
    if (opts.out) {
      console.log(
        `\n[dry-run] Generating parameterized sample recipe from ${params.appId} demonstration...`,
      );
    }
    rawEvents = [
      {
        name: 'application_id',
        label: 'Application ID',
        selector: "input[name='application_id']",
        inputType: 'text',
        value: params.appId,
      },
      {
        name: 'entitlement_name',
        label: 'AWS Role Entitlement',
        selector: "input[name='entitlement_name']",
        inputType: 'text',
        value: params.iamRole,
      },
      {
        name: 'cost_center',
        label: 'Cost Center',
        selector: "input[name='cost_center']",
        inputType: 'text',
        value: params.costCenter,
      },
      {
        name: 'target_region',
        label: 'AWS Region',
        selector: "select[name='target_region']",
        inputType: 'select-one',
        value: 'us-east-1',
      },
    ];
  }

  const fields: RecordedField[] = rawEvents
    .filter((ev) => !SENSITIVE_KEY_REGEX.test(`${ev.name} ${ev.label}`))
    .map((ev) => {
      if (ev.checked !== undefined) {
        return {
          name: ev.name,
          label: ev.label,
          selector: ev.selector,
          inputType: ev.inputType,
          required: true,
          checked: ev.checked,
        };
      }
      const param = parameterizeString(ev.value, params, {
        allowRawStatic: Boolean(opts.includeStatic || opts.dryRun),
      });
      return {
        name: ev.name,
        label: ev.label,
        selector: ev.selector,
        inputType: ev.inputType,
        required: true,
        ...param,
      };
    });

  if (fields.length === 0) {
    console.error(
      '\n[error] 0 non-sensitive form fields were recorded; refusing to write an unusable empty recipe or overwrite existing files.\n',
    );
    process.exitCode = 1;
    return;
  }

  const recipe: RecordedPortalRecipe = {
    version: '2.4.1',
    generatedAt: new Date().toISOString(),
    reviewStatus: 'unreviewed_private_draft',
    sourceMode,
    portal: safePortal,
    urlPattern,
    submitPolicy: 'human-click-required',
    fields,
  };

  // Validate against consumer schema BEFORE touching disk so existing recipes are never clobbered.
  const validated = StandaloneRecordedRecipeSchema.safeParse(recipe);
  if (!validated.success) {
    console.error(
      `\n[error] Recorded recipe failed consumer schema validation (${validated.error.issues[0]?.message ?? 'invalid schema'}); existing file was NOT overwritten.\n`,
    );
    process.exitCode = 1;
    return;
  }

  const serialized = `${JSON.stringify(recipe, null, 2)}\n`;
  if (opts.dryRun && !opts.out) {
    process.stdout.write(serialized);
    return;
  }

  let outPath: string;
  if (opts.out) {
    outPath = writeFileSafeAtPath(opts.out, serialized, 0o600);
  } else {
    mkdirSync(defaultPrivateDir, { recursive: true, mode: 0o700 });
    outPath = writeFileSafeContained(
      defaultPrivateDir,
      `${safePortal}.recorded.json`,
      serialized,
      0o600,
    );
  }

  console.log(`\n[ok] Wrote sanitized recipe draft (${fields.length} fields) → ${outPath}`);
  for (const field of fields) {
    const binding = field.source
      ? `{{${field.source}}}`
      : (field.template ?? '<static-placeholder>');
    console.log(`  • ${field.name} (${field.selector})  →  ${binding}`);
  }
  console.log('');
}

export async function runInspectFormCommand(opts: {
  attachCdp: string;
  out?: string;
  targetId?: string;
  urlPrefix?: string;
}): Promise<void> {
  const cdpPort = Number(opts.attachCdp || 9222);
  const targets = await listCdpTargets(cdpPort);

  if (!targets) {
    console.error(
      `\n[offline] Chrome CDP :${cdpPort} not detected. Start Chrome with --remote-debugging-port=${cdpPort} and open the target portal form.\n`,
    );
    process.exitCode = 1;
    return;
  }

  let target: CdpTarget;
  try {
    if (opts.urlPrefix) {
      target = selectStrictCdpTarget(
        targets,
        parseRecipeUrlConstraint(opts.urlPrefix),
        opts.targetId,
      );
    } else if (opts.targetId) {
      const pages = targets.filter((t) => t.type === 'page' && Boolean(t.webSocketDebuggerUrl));
      const exact = pages.find((t) => t.id === opts.targetId);
      if (!exact) {
        throw new Error(`CDP target "${opts.targetId}" not found.`);
      }
      parseRecipeUrlConstraint(exact.url);
      target = exact;
    } else {
      const pages = targets.filter((t) => t.type === 'page' && Boolean(t.webSocketDebuggerUrl));
      if (pages.length === 0) {
        throw new Error('No inspectable page tabs found in Chrome CDP.');
      }
      if (pages.length > 1) {
        const list = pages.map((p) => `${p.id} (${formatSafeUrlForLog(p.url)})`).join(', ');
        throw new Error(
          `Multiple tabs open (${list}). Pass --url-prefix <https://...> or --target-id <id>.`,
        );
      }
      parseRecipeUrlConstraint(pages[0]!.url);
      target = pages[0]!;
    }
  } catch (err) {
    console.error(`\n[error] ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
    return;
  }

  const pageUrl = sanitizeRecordedUrlPattern(target.url);
  const script = `(() => {
    const sensRegex = /passw|secret|token|otp|totp|cvv|ssn|api[-_]?key|private[-_]?key|credential|pin/i;
    const nodes = [];
    const collect = (root) => {
      nodes.push(...root.querySelectorAll('input, select, textarea, [contenteditable]:not([contenteditable="false"])'));
      for (const host of root.querySelectorAll('*')) {
        if (host.shadowRoot) collect(host.shadowRoot);
      }
    };
    collect(document);
    const selectorFor = ${recordedControlSelector};
    return nodes
      .filter((el) => {
        const t = String(el.type || '').toLowerCase();
        if (t === 'hidden' || t === 'password' || el.offsetParent === null) return false;
        const meta = [el.name || '', el.id || '', el.getAttribute('aria-label') || ''].join(' ');
        return !sensRegex.test(meta);
      })
      .map((el) => {
        const lbl = el.id ? document.querySelector('label[for=' + JSON.stringify(el.id) + ']') : null;
        const selector = selectorFor(el, ${SENSITIVE_VALUE_REGEX});
        if (!selector) return null;
        return {
          label: (lbl && lbl.textContent ? lbl.textContent.trim() : el.getAttribute('aria-label') || el.name || el.id || 'unnamed'),
          name: el.name || '',
          id: el.id || '',
          type: el.type || (el.isContentEditable ? "contenteditable" : el.tagName.toLowerCase()),
          checked: el.type === "radio" || el.type === "checkbox" ? el.checked : undefined,
          selector,
          required: Boolean(el.required),
          options: el.tagName === 'SELECT' ? Array.from(el.options).slice(0, 50).map((o) => o.value) : undefined,
        };
      }).filter(Boolean);
  })()`;

  const result = await evaluateInCdpTarget(target.webSocketDebuggerUrl!, script);
  const controls = Array.isArray(result) ? (result as InspectedFormControl[]) : [];

  const output = {
    inspectedAt: new Date().toISOString(),
    url: pageUrl,
    controlCount: controls.length,
    controls,
  };

  if (opts.out) {
    const outPath = writeFileSafeAtPath(opts.out, `${JSON.stringify(output, null, 2)}\n`, 0o600);
    console.log(`\n[ok] Exported ${controls.length} form controls → ${outPath}\n`);
  } else {
    console.log(JSON.stringify(output, null, 2));
  }
}

function readBoundedRegularFile(filePath: string, maxBytes: number): string {
  const stat = lstatSync(filePath);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error(`Refusing to read non-regular or symlinked HAR file: "${filePath}"`);
  }
  if (stat.size > maxBytes) {
    throw new Error(
      `HAR file "${filePath}" is ${stat.size} bytes, exceeding the ${maxBytes}-byte safety limit.`,
    );
  }

  const fd = openSync(filePath, 'r');
  try {
    const buffer = Buffer.allocUnsafe(Math.min(stat.size + 1, maxBytes + 1));
    let total = 0;
    while (total < buffer.length) {
      const bytesRead = readSync(fd, buffer, total, buffer.length - total, total);
      if (bytesRead === 0) break;
      total += bytesRead;
      if (total > maxBytes) {
        throw new Error(`HAR file "${filePath}" exceeded ${maxBytes} bytes while reading.`);
      }
    }
    return buffer.subarray(0, total).toString('utf8');
  } finally {
    closeSync(fd);
  }
}

export async function runFromHarCommand(
  harFilePath: string,
  opts: { app: string; out?: string },
): Promise<void> {
  const params = deriveAppParams(opts.app);
  const fullPath = resolve(harFilePath);
  const rawHarText = readBoundedRegularFile(fullPath, MAX_HAR_BYTES);

  let parsedHar: unknown;
  try {
    parsedHar = JSON.parse(rawHarText);
  } catch (err) {
    throw new Error(
      `Invalid HAR JSON in "${fullPath}": ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!parsedHar || typeof parsedHar !== 'object') {
    throw new Error(`Invalid HAR structure in "${fullPath}": expected root object.`);
  }
  const logObj = (parsedHar as { log?: unknown }).log;
  if (!logObj || typeof logObj !== 'object') {
    throw new Error(`Invalid HAR structure in "${fullPath}": missing "log" object.`);
  }
  const entriesRaw = (logObj as { entries?: unknown }).entries;
  if (!Array.isArray(entriesRaw)) {
    throw new Error(`Invalid HAR structure in "${fullPath}": "log.entries" must be an array.`);
  }
  if (entriesRaw.length > MAX_HAR_ENTRIES) {
    throw new Error(
      `HAR file contains ${entriesRaw.length} entries, exceeding the ${MAX_HAR_ENTRIES}-entry limit.`,
    );
  }

  const requests: HarPayloadRecipe['requests'] = [];
  let skippedEntries = 0;

  for (let idx = 0; idx < entriesRaw.length; idx++) {
    const entry = entriesRaw[idx];
    if (!entry || typeof entry !== 'object') {
      throw new Error(`Malformed HAR entry at index ${idx}: expected object.`);
    }
    const req = (entry as { request?: unknown }).request;
    if (!req || typeof req !== 'object') {
      skippedEntries++;
      continue;
    }
    const methodRaw = (req as { method?: unknown }).method;
    const urlRaw = (req as { url?: unknown }).url;
    if (typeof methodRaw !== 'string' || typeof urlRaw !== 'string') {
      throw new Error(
        `Malformed HAR entry at index ${idx}: request.method and request.url must be strings.`,
      );
    }

    const method = methodRaw.toUpperCase();
    if (!['POST', 'PUT', 'PATCH'].includes(method)) continue;

    const postData = (req as { postData?: unknown }).postData;
    let mime = '';
    let rawText = '';
    if (postData !== undefined && postData !== null) {
      if (typeof postData !== 'object') {
        throw new Error(`Malformed HAR entry at index ${idx}: request.postData must be an object.`);
      }
      const mimeVal = (postData as { mimeType?: unknown }).mimeType;
      const textVal = (postData as { text?: unknown }).text;
      mime = typeof mimeVal === 'string' ? mimeVal : '';
      rawText = typeof textVal === 'string' ? textVal : '';
    }

    if (Buffer.byteLength(rawText, 'utf8') > MAX_BODY_BYTES) {
      throw new Error(
        `HAR entry at index ${idx} has request body exceeding ${MAX_BODY_BYTES} bytes.`,
      );
    }

    let parsedBody: unknown = rawText;
    if (mime.includes('json') && rawText) {
      try {
        parsedBody = JSON.parse(rawText);
      } catch {
        parsedBody = rawText;
      }
    } else if (mime.includes('x-www-form-urlencoded') && rawText) {
      const formObj: Record<string, string> = Object.create(null) as Record<string, string>;
      for (const [k, v] of new URLSearchParams(rawText).entries()) {
        if (!FORBIDDEN_PROTO_KEYS.has(k)) {
          formObj[k] = v;
        }
      }
      parsedBody = formObj;
    }

    const urlTemplate = sanitizeAndParameterizeUrl(urlRaw, params);
    const bodyTemplate = parameterizeUnknown(parsedBody, params, 0);

    requests.push({
      method,
      urlTemplate,
      contentType: mime || 'application/json',
      bodyTemplate,
    });
  }

  const recipe: HarPayloadRecipe = {
    version: '2.4.1',
    generatedAt: new Date().toISOString(),
    appIdReference: params.appId,
    skippedEntries,
    requests,
  };

  const serialized = `${JSON.stringify(recipe, null, 2)}\n`;
  if (opts.out) {
    const outPath = writeFileSafeAtPath(opts.out, serialized, 0o600);
    console.log(
      `\n[ok] Extracted ${requests.length} sanitized mutating request(s) from HAR → ${outPath}\n`,
    );
  } else {
    const defaultDir = resolve(homedir(), '.factory', 'recordings');
    mkdirSync(defaultDir, { recursive: true, mode: 0o700 });
    const outPath = writeFileSafeContained(
      defaultDir,
      `${params.appIdLower}.har-payload.json`,
      serialized,
      0o600,
    );
    console.log(
      `\n[ok] Extracted ${requests.length} sanitized mutating request(s) from HAR → ${outPath}\n`,
    );
  }
}

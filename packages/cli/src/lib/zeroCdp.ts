import { loadPortalRecipe, parseRecipeUrlConstraint, resolvePortalFieldValue } from './cdp.ts';
import { deriveAppParams, writeFileSafeAtPath } from './derive.ts';
import { buildRecordedBookmarklet } from '../../../shared/recordedBookmarklet.ts';
import { serviceNowPrefill } from '../../../shared/serviceNow.ts';
import { autofillBookmarkletHref } from '../../../shared/zeroCdpFormRuntime.ts';

export interface ServiceNowUrlOptions {
  baseUrl?: string;
  sysId?: string;
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function buildServiceNowPrefillUrl(
  appId: string,
  opts: ServiceNowUrlOptions = {},
): { appId: string; url: string; variables: Record<string, string> } {
  const params = deriveAppParams(appId);
  const rawBaseUrl =
    opts.baseUrl ?? process.env.SERVICENOW_BASE_URL ?? 'https://servicenow.corp.internal';
  return serviceNowPrefill(
    rawBaseUrl,
    opts.sysId ?? process.env.SERVICENOW_CAT_ITEM_SYS_ID,
    params,
  );
}

export function buildAutofillBookmarklet(
  appId: string,
  portalKey: string,
  opts?: { recipeFile?: string; sysId?: string },
): { appId: string; portal: string; label: string; bookmarklet: string; fieldCount: number } {
  const params = deriveAppParams(appId);
  const { key, recipe } = loadPortalRecipe(portalKey, opts?.recipeFile, { sysId: opts?.sysId });
  const constraint = parseRecipeUrlConstraint(recipe.urlPattern);

  const entries: Array<{
    s: string;
    n: string;
    v: string;
    r: boolean;
    t?: string;
    checked?: boolean;
  }> = [];
  for (const field of recipe.fields) {
    const val = resolvePortalFieldValue(field, params);
    if (val !== null) {
      entries.push({
        s: field.selector,
        n: field.name,
        v: val,
        r: field.required !== false,
        t: field.inputType,
        checked: field.checked,
      });
    } else if (field.required !== false) {
      throw new Error(
        `Portal recipe "${key}" required field "${field.name}" resolved to redacted/empty placeholder.`,
      );
    }
  }

  if (entries.length === 0) {
    throw new Error(`Portal recipe "${key}" produced 0 fillable fields.`);
  }

  const bookmarklet = autofillBookmarkletHref({
    appId: params.appId,
    origin: constraint.origin,
    pathPrefix: constraint.pathnamePrefix,
    query: constraint.requiredQuery,
    entries,
  });

  return {
    appId: params.appId,
    portal: key,
    label: recipe.label,
    bookmarklet,
    fieldCount: entries.length,
  };
}

export function buildRecorderBookmarklet(appId: string): { appId: string; bookmarklet: string } {
  const params = deriveAppParams(appId);
  const paramMap = {
    changeSummary: params.changeSummary,
    iamRole: params.iamRole,
    namespace: params.namespace,
    vaultSafe: params.vaultSafe,
    harnessService: params.harnessService,
    appSlug: params.appSlug,
    appIdentifier: params.appIdentifier,
    costCenter: params.costCenter,
    appId: params.appId,
    appIdLower: params.appIdLower,
  };
  return {
    appId: params.appId,
    bookmarklet: buildRecordedBookmarklet({
      appId: params.appId,
      portal: 'recorded',
      paramMap,
    }),
  };
}

export function runPrefillUrlCommand(appId: string, opts: ServiceNowUrlOptions): void {
  const { appId: validAppId, url, variables } = buildServiceNowPrefillUrl(appId, opts);
  console.log(`\nfactory portal prefill · ${validAppId} (ServiceNow sysparm_variable_values)\n`);
  console.log('Variables:');
  for (const [k, v] of Object.entries(variables)) {
    console.log(`  ${k}: ${v}`);
  }
  console.log(`\nPrefill URL:\n${url}\n`);
}

export function runBookmarkletCommand(
  appId: string,
  opts: { portal: string; html?: string; recipeFile?: string; sysId?: string },
): void {
  const res = buildAutofillBookmarklet(appId, opts.portal, opts);
  if (opts.html) {
    const safeHref = escapeHtml(res.bookmarklet);
    const safeLabel = escapeHtml(res.label);
    const safeAppId = escapeHtml(res.appId);
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Factory Bookmarklet - ${safeAppId}</title></head><body style="font-family:system-ui;padding:24px;background:rgb(9,10,12);color:rgb(236,238,242)">
<h3>Drag this link to your Chrome/Edge Bookmarks Bar</h3>
<p><a href="${safeHref}" style="display:inline-block;padding:10px 14px;background:rgb(94,106,210);color:rgb(255,255,255);border-radius:6px;text-decoration:none">Fill ${safeLabel} (${safeAppId})</a></p>
</body></html>\n`;
    const outPath = writeFileSafeAtPath(opts.html, html, 0o600);
    console.log(
      `\n[ok] Wrote draggable bookmarklet page (${res.fieldCount} fields) → ${outPath}\n`,
    );
    return;
  }

  console.log(
    `\nfactory portal bookmarklet · ${res.appId} (${res.label} · ${res.fieldCount} fields)\n`,
  );
  console.log(res.bookmarklet);
  console.log(
    '\nPaste as a browser bookmark URL, open the matching portal form, and click once to autofill.\n',
  );
}

export function runBookmarkletRecorderCommand(opts: { app: string }): void {
  const res = buildRecorderBookmarklet(opts.app);
  console.log(
    `\nfactory portal recorder · reference=${res.appId} (Zero-CDP in-browser recorder)\n`,
  );
  console.log(res.bookmarklet);
  console.log(
    '\nSave as a bookmark: 1st click starts recording (excluding passwords/secrets); 2nd click stops & copies sanitized recipe JSON.\n',
  );
}

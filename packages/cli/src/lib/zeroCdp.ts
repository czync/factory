import { recordedControlSelector } from '../../../shared/recordedControl.ts';
import { redactPortalPath } from '../../../shared/portalPath.ts';
import { loadPortalRecipe, parseRecipeUrlConstraint, resolvePortalFieldValue } from './cdp.ts';
import { deriveAppParams, writeFileSafeAtPath } from './derive.ts';

import { serviceNowPrefill } from '../../../shared/serviceNow.ts';
import {
  autofillBookmarkletHref,
  serializeForInlineJs,
} from '../../../shared/zeroCdpFormRuntime.ts';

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
  const payload = serializeForInlineJs({
    appId: params.appId,
    paramMap: {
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
    },
  });

  // Static IIFE: excludes password/token/secret/OTP fields, enforces route scope, redacts opaque path segments, and stashes events on timeout.
  const staticFn =
    '(function(cfg){' +
    'if(window.__fRecStop){window.__fRecStop();return;}' +
    'var m=new Map(),pm=cfg.paramMap,stashed=null;' +
    'var sens=/passw|secret|token|otp|totp|cvv|ssn|api[-_]?key|private[-_]?key|credential|pin/i;' +
    'var sensVal=/(?:passw(?:or)?d|passwd|pwd|passphrase|secret|token|otp|totp|cvv|ssn|api[-_]?key|private[-_]?key|access[-_]?key|client[-_]?secret|authorization|bearer|cookie|session[-_]?id|credential|pin)\\s*[:=\\s]|\\beyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}|\\b(?:AKIA|ASIA)[0-9A-Z]{16}\\b|-----BEGIN [A-Z0-9 ]+-----|:[/][/][^/\\s:@]+:[^/\\s@]+@/i;' +
    'var opaque=/^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{16,}|\\d+|eyJ[A-Za-z0-9_-]{8,}|[A-Za-z0-9_-]{24,})$/i;' +
    'var safeQKey=/^(?:id|page|view|tab|form|portal|module|type|action|sysparm_id|sysparm_category)$/i;' +
    'var safeQVal=/^[a-zA-Z0-9_.:-]{1,64}$/;' +
    'var startOrigin=location.origin,startPath=location.pathname||"/";' +
    'function buildSafeUrl(){' +
    `var sp=(${redactPortalPath})(startPath,sensVal);` +
    'var qs=new URLSearchParams(),cur=new URLSearchParams(location.search);' +
    'cur.forEach(function(v,k){if(!sens.test(k)&&!sensVal.test(v)&&safeQKey.test(k)&&safeQVal.test(v)&&!opaque.test(v))qs.set(k,v);});' +
    'if(cur.get("id")==="sc_cat_item"&&/^[a-f0-9]{32}$/i.test(cur.get("sys_id")||""))qs.set("sys_id",cur.get("sys_id"));' +
    'var q=qs.toString();return startOrigin+sp+(q?"?"+q:"");' +
    '}' +
    'var capturedUrl=buildSafeUrl(),startSearch=location.search;' +
    'function escRx(s){return s.replace(/[.*+?^${}()|[\\]\\\\]/g,"\\\\$&");}' +
    'function isSensitive(el){' +
    "var t=(el.type||'').toLowerCase(),ac=(el.getAttribute('autocomplete')||'').toLowerCase();" +
    "if(t==='password'||t==='hidden'||ac.indexOf('password')!==-1||ac==='one-time-code'||ac.indexOf('cc-')===0)return true;" +
    'var lbl=el.id?document.querySelector("label[for="+JSON.stringify(el.id)+"]"):null;' +
    "var meta=[el.name||'',el.id||'',el.getAttribute('aria-label')||'',lbl&&lbl.textContent?lbl.textContent:''].join(' ');" +
    'return sens.test(meta);' +
    '}' +
    'function editable(el){return Boolean(el&&(el.isContentEditable||el.getAttribute("contenteditable")==="true"||el.getAttribute("contenteditable")===""));}' +
    'function readValue(el){return editable(el)?String(el.innerText==null?el.textContent||"":el.innerText):String(el.value==null?"":el.value);}' +
    'function eventEl(e){var p=typeof e.composedPath==="function"?e.composedPath():[];for(var j=0;j<p.length;j++){var c=p[j];if(c&&c.nodeType===1&&(typeof c.value!=="undefined"||editable(c)))return c;}return e.target;}' +
    `var sel=${recordedControlSelector};` +
    'function stash(reason){' +
    'if(stashed)return;' +
    'clearTimeout(timer);' +
    "document.removeEventListener('input',h,true);" +
    "document.removeEventListener('change',h,true);" +
    'stashed=Array.from(m.values());' +
    "b.textContent='● factory recording '+reason+' ('+stashed.length+' fields) — click bookmarklet to copy';" +
    '}' +
    'function h(e){' +
    'if(location.origin!==startOrigin||(location.pathname||"/")!==startPath||location.search!==startSearch){stash("paused on navigation");return;}' +
    'var el=eventEl(e);' +
    "if(!el||(!('value'in el)&&!editable(el))||isSensitive(el))return;" +
    'var s=sel(el,sensVal);if(!s)return;var ty=String(el.type||"").toLowerCase(),inputType=ty||(editable(el)?"contenteditable":el.tagName.toLowerCase()),item={name:el.name||el.id||"field",selector:s,inputType:inputType,value:readValue(el)};' +
    'if(ty==="checkbox"||ty==="radio")item.checked=Boolean(el.checked);' +
    'if(ty==="radio"&&el.name&&el.checked){m.forEach(function(old){if(old.inputType==="radio"&&old.radioName===el.name)old.checked=false;});item.radioName=el.name;}' +
    'm.set(s,item);' +
    '}' +
    "document.addEventListener('input',h,true);" +
    "document.addEventListener('change',h,true);" +
    "var b=document.createElement('div');" +
    "b.textContent='● factory recording ('+cfg.appId+') — click bookmarklet again to export';" +
    "b.style.cssText='position:fixed;top:12px;right:12px;z-index:2147483647;background:rgb(18,20,24);color:rgb(248,113,113);border:1px solid rgb(248,113,113);padding:8px 12px;border-radius:8px;font:12px ui-monospace,monospace';" +
    'document.body.appendChild(b);' +
    'var timer=setTimeout(function(){stash("timed out");},300000);' +
    'window.__fRecStop=function(){' +
    'clearTimeout(timer);' +
    "document.removeEventListener('input',h,true);" +
    "document.removeEventListener('change',h,true);" +
    'b.remove();delete window.__fRecStop;' +
    'var rawList=stashed||Array.from(m.values());' +
    'var fields=rawList.map(function(r){' +
    'if(r.checked!==undefined)return{name:r.name,selector:r.selector,inputType:r.inputType,required:true,checked:r.checked};' +
    'var v=r.value.trim();' +
    "if(sensVal.test(v))return{name:r.name,selector:r.selector,inputType:r.inputType,required:true,staticValue:'<REDACTED_SECRET>'};" +
    'for(var k in pm){if(Object.prototype.hasOwnProperty.call(pm,k)&&v===pm[k])return{name:r.name,selector:r.selector,inputType:r.inputType,required:true,source:k};}' +
    'var tmpl=v,hit=false;' +
    'for(var tk in pm){if(Object.prototype.hasOwnProperty.call(pm,tk)&&pm[tk].length>=4){var rx=new RegExp("(?<![A-Za-z0-9])"+escRx(pm[tk])+"(?![A-Za-z0-9])","g");if(rx.test(tmpl)){tmpl=tmpl.replace(rx,"{{"+tk+"}}");hit=true;}}}' +
    'if(hit){var rem=tmpl.replace(/^(?:arn:[a-z0-9-]+:[a-z0-9-]+:[a-z0-9-]*:\\d*:|urn:[a-z0-9-]+:)/i,"").replace(/\\{\\{[a-zA-Z0-9_]+\\}\\}/g,"");if(/^[a-zA-Z0-9_./-]*$/.test(rem))return{name:r.name,selector:r.selector,inputType:r.inputType,required:true,template:tmpl};}' +
    "return{name:r.name,selector:r.selector,inputType:r.inputType,required:true,staticValue:'<REDACTED_UNMATCHED>'};" +
    '});' +
    "var out=JSON.stringify({version:'2.4.1',portal:'recorded',urlPattern:capturedUrl,submitPolicy:'human-click-required',fields:fields},null,2);" +
    "navigator.clipboard.writeText(out).then(function(){alert('Copied sanitized parameterized recipe ('+fields.length+' fields) to clipboard!');}).catch(function(){prompt('Copy recipe JSON:',out);});" +
    '};' +
    '})';

  const fnBody = `${staticFn}(${payload});`;

  return {
    appId: params.appId,
    bookmarklet: `javascript:${encodeURIComponent(fnBody)}`,
  };
}

export function runPrefillUrlCommand(appId: string, opts: ServiceNowUrlOptions): void {
  const { appId: validAppId, url, variables } = buildServiceNowPrefillUrl(appId, opts);
  console.log(`\nfactory prefill-url · ${validAppId} (ServiceNow sysparm_variable_values)\n`);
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

  console.log(`\nfactory bookmarklet · ${res.appId} (${res.label} · ${res.fieldCount} fields)\n`);
  console.log(res.bookmarklet);
  console.log(
    '\nPaste as a browser bookmark URL, open the matching portal form, and click once to autofill.\n',
  );
}

export function runBookmarkletRecorderCommand(opts: { app: string }): void {
  const res = buildRecorderBookmarklet(opts.app);
  console.log(
    `\nfactory bookmarklet-recorder · reference=${res.appId} (Zero-CDP in-browser recorder)\n`,
  );
  console.log(res.bookmarklet);
  console.log(
    '\nSave as a bookmark: 1st click starts recording (excluding passwords/secrets); 2nd click stops & copies sanitized recipe JSON.\n',
  );
}

export { serializeForInlineJs } from '../../../shared/zeroCdpFormRuntime.ts';

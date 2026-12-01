import { recordedControlSelector } from '../../packages/shared/recordedControl.ts';
import { matchesPathnameBoundary, redactPortalPath } from '../../packages/shared/portalPath.ts';
import {
  SERVICE_NOW_PATH,
  SERVICE_NOW_QUERY,
  serviceNowTarget,
} from '../../packages/shared/serviceNow.ts';
import { deriveAppParams, type DerivedAppParams } from '../../packages/shared/onboardingParams.ts';
import {
  autofillBookmarkletHref,
  serializeForInlineJs,
} from '../../packages/shared/zeroCdpFormRuntime.ts';
import type { OnboardingApp } from '@/data/executionData';

export type PortalKey = 'sailpoint' | 'cyberark' | 'servicenow';

export type BookmarkletParamKey = keyof DerivedAppParams;
export type BookmarkletParams = DerivedAppParams;

export interface PortalSelectorSpec {
  shortName: string;
  label: string;
  origin: string;
  pathPrefix: string;
  query: ReadonlyArray<readonly [string, string]>;
  fields: ReadonlyArray<{
    selector: string;
    key: BookmarkletParamKey;
  }>;
}

export const PORTAL_SELECTORS: Record<PortalKey, PortalSelectorSpec> = {
  sailpoint: {
    shortName: 'SailPoint',
    label: 'SailPoint AWS Role Group',
    origin: 'https://sailpoint.corp.internal',
    pathPrefix: '/identityiq/request',
    query: [],
    fields: [
      { selector: "input[name='application_id']", key: 'appId' },
      { selector: "input[name='entitlement_name']", key: 'iamRole' },
      { selector: "input[name='cost_center']", key: 'costCenter' },
      { selector: "input[name='aws_namespace']", key: 'namespace' },
    ],
  },
  cyberark: {
    shortName: 'CyberArk',
    label: 'CyberArk Safe & Vault Mount',
    origin: 'https://cyberark.corp.internal',
    pathPrefix: '/PasswordVault/v10/safes/new',
    query: [],
    fields: [
      { selector: "input[name='safeName']", key: 'vaultSafe' },
      { selector: "input[name='ownerGroup']", key: 'iamRole' },
      { selector: "input[name='costCenter']", key: 'costCenter' },
    ],
  },
  servicenow: {
    shortName: 'ServiceNow',
    label: 'ServiceNow Standard Change',
    origin: 'https://servicenow.corp.internal',
    pathPrefix: SERVICE_NOW_PATH,
    query: SERVICE_NOW_QUERY,
    fields: [
      { selector: "input[name='short_description']", key: 'changeSummary' },
      { selector: "input[name='cmdb_ci']", key: 'appId' },
      { selector: "input[name='cost_center']", key: 'costCenter' },
    ],
  },
};

function targetSpec(portal: PortalKey, sysId?: string): PortalSelectorSpec {
  const spec = PORTAL_SELECTORS[portal];
  if (portal !== 'servicenow') return spec;
  const url = serviceNowTarget(spec.origin, sysId);
  return { ...spec, pathPrefix: url.pathname, query: [...url.searchParams] };
}

export function deriveBookmarkletParams(app: OnboardingApp): BookmarkletParams {
  return deriveAppParams(app.id);
}

export function buildAutofillBookmarkletHref(
  app: OnboardingApp,
  portal: PortalKey,
  sysId?: string,
): string {
  const params = deriveBookmarkletParams(app);
  const spec = targetSpec(portal, sysId);
  const entries = spec.fields.map((field) => ({
    s: field.selector,
    n: field.selector,
    v: params[field.key],
    r: true,
  }));

  return autofillBookmarkletHref({
    appId: params.appId,
    origin: spec.origin,
    pathPrefix: spec.pathPrefix,
    query: spec.query,
    entries,
  });
}

export function buildRecorderBookmarkletHref(
  app: OnboardingApp,
  portal: PortalKey,
  sysId?: string,
): string {
  const params = deriveBookmarkletParams(app);
  const spec = targetSpec(portal, sysId);
  const payload = serializeForInlineJs({
    appId: params.appId,
    portal,
    label: `${spec.shortName} Recorded Recipe`,
    origin: spec.origin,
    pathPrefix: spec.pathPrefix,
    query: spec.query,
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

  // Zero template interpolation inside the static IIFE; excludes sensitive inputs and never exports raw unmatched values.
  const staticFn =
    '(function(cfg){' +
    'if(window.__fRecStop){window.__fRecStop();return;}' +
    'var m=new Map(),pm=cfg.paramMap;' +
    'var sens=/passw|pwd|secret|token|otp|totp|cvv|ssn|api[-_]?key|private[-_]?key|credential|bearer|pin/i;' +
    'var valSens=/(?:passw(?:or)?d|pwd|secret|token|api[-_]?key|authorization|bearer|client_secret)\\s*[:=\\s]|eyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}|(?:AKIA|ASIA)[0-9A-Z]{16}|-----BEGIN |:\\/\\/[^/\\s:@]+:[^/\\s@]+@/i;' +
    `var matchesPath=${matchesPathnameBoundary};` +
    'function inRoute(){if(location.origin!==cfg.origin||!matchesPath(location.pathname||"/",cfg.pathPrefix))return false;var qp=new URLSearchParams(location.search);for(var qi=0;qi<cfg.query.length;qi++){if(qp.get(cfg.query[qi][0])!==cfg.query[qi][1])return false;}return true;}' +
    'function toast(msg,ok){' +
    "var t=document.createElement('div');" +
    't.textContent=msg;' +
    "t.style.cssText='position:fixed;bottom:16px;right:16px;z-index:2147483647;background:rgb(18,20,24);color:rgb(236,238,242);border:1px solid '+(ok?'rgb(52,211,153)':'rgb(248,113,113)')+';padding:10px 14px;border-radius:8px;font:12px/1.4 ui-monospace,monospace;box-shadow:0 8px 24px rgba(0,0,0,.4)';" +
    'document.body.appendChild(t);' +
    'setTimeout(function(){t.remove();},4500);' +
    '}' +
    'if(!inRoute()){toast("factory ("+cfg.appId+"): refused — expected portal route",false);return;}' +
    `var safePath=(${redactPortalPath})(location.pathname,valSens);` +
    'var q=new URLSearchParams(cfg.query),u=location.origin+safePath+(q.size?"?"+q:"");' +
    'function labelText(el){' +
    "var txt='';" +
    'if(el.labels&&el.labels.length){for(var i=0;i<el.labels.length;i++){txt+=" "+(el.labels[i].textContent||"");}}' +
    "else if(el.id){var lf=document.querySelector('label[for='+JSON.stringify(el.id)+']');if(lf)txt+=' '+(lf.textContent||'');}" +
    "var cl=el.closest?el.closest('label'):null;if(cl)txt+=' '+(cl.textContent||'');" +
    'return txt;' +
    '}' +
    'function isSensitive(el){' +
    "var t=(el.type||'').toLowerCase(),ac=(el.getAttribute('autocomplete')||'').toLowerCase();" +
    "if(t==='password'||t==='hidden'||ac.indexOf('password')!==-1||ac==='one-time-code'||ac.indexOf('cc-')===0)return true;" +
    "var meta=[el.name||'',el.id||'',el.getAttribute('aria-label')||'',el.getAttribute('placeholder')||'',labelText(el)].join(' ');" +
    'return sens.test(meta);' +
    '}' +
    'function editable(el){return Boolean(el&&(el.isContentEditable||el.getAttribute("contenteditable")==="true"||el.getAttribute("contenteditable")===""));}' +
    'function readValue(el){return editable(el)?String(el.innerText==null?el.textContent||"":el.innerText):String(el.value==null?"":el.value);}' +
    'function eventEl(e){var p=typeof e.composedPath==="function"?e.composedPath():[];for(var j=0;j<p.length;j++){var c=p[j];if(c&&c.nodeType===1&&(typeof c.value!=="undefined"||editable(c)))return c;}return e.target;}' +
    `var sel=${recordedControlSelector};` +
    'function h(e){' +
    'var el=eventEl(e);' +
    "if(!el||(!('value'in el)&&!editable(el))||isSensitive(el)||!inRoute())return;" +
    'var s=sel(el,valSens);if(!s)return;var ty=String(el.type||"").toLowerCase(),inputType=ty||(editable(el)?"contenteditable":el.tagName.toLowerCase()),item={name:String(el.name||el.id||"field").slice(0,128),selector:s,inputType:inputType.slice(0,64),value:readValue(el)};' +
    'if(ty==="checkbox"||ty==="radio")item.checked=Boolean(el.checked);' +
    'if(ty==="radio"&&el.name&&el.checked){m.forEach(function(old){if(old.inputType==="radio"&&old.radioName===el.name)old.checked=false;});item.radioName=el.name;}' +
    'm.set(s,item);' +
    '}' +
    "document.addEventListener('input',h,true);" +
    "document.addEventListener('change',h,true);" +
    "var b=document.createElement('div');" +
    "b.textContent='● factory recording ('+cfg.appId+') — fill non-secret fields, then click bookmarklet again';" +
    "b.style.cssText='position:fixed;top:12px;right:12px;z-index:2147483647;background:rgb(18,20,24);color:rgb(248,113,113);border:1px solid rgb(248,113,113);padding:8px 12px;border-radius:8px;font:12px ui-monospace,monospace;box-shadow:0 8px 24px rgba(0,0,0,.4)';" +
    'document.body.appendChild(b);' +
    'var timer=setTimeout(function(){if(window.__fRecStop)window.__fRecStop();},300000);' +
    'window.__fRecStop=function(){' +
    'clearTimeout(timer);' +
    "document.removeEventListener('input',h,true);" +
    "document.removeEventListener('change',h,true);" +
    'b.remove();delete window.__fRecStop;' +
    'var fields=Array.from(m.values()).map(function(r){' +
    'if(r.checked!==undefined)return{name:r.name,selector:r.selector,inputType:r.inputType,required:true,checked:r.checked};' +
    'var v=r.value.trim();' +
    "if(valSens.test(v))return{name:r.name,selector:r.selector,inputType:r.inputType,staticValue:'<REDACTED_SECRET>'};" +
    'for(var k in pm){if(Object.prototype.hasOwnProperty.call(pm,k)&&v===pm[k])return{name:r.name,selector:r.selector,inputType:r.inputType,source:k};}' +
    "return{name:r.name,selector:r.selector,inputType:r.inputType,staticValue:'<REDACTED_UNMATCHED>'};" +
    '});' +
    'if(fields.length===0){toast("factory ("+cfg.appId+"): no non-sensitive fields recorded",false);return;}' +
    "var out=JSON.stringify({version:'2.4.1',portal:cfg.portal,label:cfg.label,urlPattern:u,submitPolicy:'human-click-required',fields:fields},null,2);" +
    'if(typeof navigator!=="undefined"&&navigator.clipboard&&navigator.clipboard.writeText){' +
    "navigator.clipboard.writeText(out).then(function(){toast('factory ('+cfg.appId+'): copied sanitized recipe ('+fields.length+' fields) to clipboard',true);}).catch(function(){prompt('Copy sanitized recipe JSON:',out);});" +
    "}else{prompt('Copy sanitized recipe JSON:',out);}" +
    '};' +
    '})';

  return `javascript:${encodeURIComponent(`${staticFn}(${payload});`)}`;
}

export { serializeForInlineJs } from '../../packages/shared/zeroCdpFormRuntime.ts';

import { matchesPathnameBoundary, redactPortalPath } from './portalPath.ts';
import { recordedControlSelector } from './recordedControl.ts';
import { serializeForInlineJs } from './zeroCdpFormRuntime.ts';

export interface RecordedBookmarkletConfig {
  appId: string;
  portal: string;
  label?: string;
  origin?: string;
  pathPrefix?: string;
  query?: ReadonlyArray<readonly [string, string]>;
  paramMap: Readonly<Record<string, string>>;
}

/**
 * Build the browser-side recorder used by both the CLI and the web fallback.
 * Keep the generated IIFE self-contained: it is pasted into an arbitrary portal tab.
 */
export function buildRecordedBookmarklet(config: RecordedBookmarkletConfig): string {
  const payload = serializeForInlineJs({
    appId: config.appId,
    portal: config.portal,
    label: config.label ?? `${config.portal} Recorded Recipe`,
    origin: config.origin ?? null,
    pathPrefix: config.pathPrefix ?? null,
    query: config.query ?? [],
    paramMap: config.paramMap,
  });
  const staticFn =
    '(function(cfg){' +
    'if(window.__fRecStop){window.__fRecStop();return;}' +
    'var m=new Map(),pm=cfg.paramMap,routeScoped=Boolean(cfg.origin&&cfg.pathPrefix),skippedSelectors=0,skippedFrames=0,listenerDocuments=[];' +
    'var sens=/passw|pwd|secret|token|otp|totp|cvv|ssn|api[-_]?key|private[-_]?key|credential|bearer|pin/i;' +
    'var valSens=/(?:passw(?:or)?d|pwd|passphrase|secret|token|otp|totp|cvv|ssn|api[-_]?key|private[-_]?key|access[-_]?key|client[-_]?secret|authorization|bearer|cookie|session[-_]?id|credential|pin)\\s*[:=\\s]|\\beyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}|\\b(?:AKIA|ASIA)[0-9A-Z]{16}\\b|-----BEGIN [A-Z0-9 ]+-----|\\x3a\\x2f\\x2f[^\\x2f\\s:@]+:[^\\x2f\\s@]+@/i;' +
    'var opaque=/^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{16,}|\\d+|eyJ[A-Za-z0-9_-]{8,}|[A-Za-z0-9_-]{24,})$/i;' +
    'var safeQKey=/^(?:id|page|view|tab|form|portal|module|type|action|sysparm_id|sysparm_category)$/i;' +
    'var safeQVal=/^[a-zA-Z0-9_.:-]{1,64}$/;' +
    'function inRoute(){' +
    'if(!routeScoped)return true;' +
    `if(location.origin!==cfg.origin||!(${matchesPathnameBoundary})(location.pathname||"/",cfg.pathPrefix))return false;` +
    'var qp=new URLSearchParams(location.search);' +
    'for(var qi=0;qi<cfg.query.length;qi++){if(qp.get(cfg.query[qi][0])!==cfg.query[qi][1])return false;}' +
    'return true;' +
    '}' +
    'function collectDocuments(root){' +
    'if(!root||listenerDocuments.indexOf(root)!==-1)return;listenerDocuments.push(root);' +
    'var hosts;try{hosts=root.querySelectorAll("*");}catch(e){return;}' +
    'for(var hi=0;hi<hosts.length;hi++){var host=hosts[hi];' +
    'if(host.shadowRoot)collectDocuments(host.shadowRoot);' +
    'if(host.tagName==="IFRAME"||host.tagName==="FRAME"){try{if(host.contentDocument)collectDocuments(host.contentDocument);else skippedFrames++;}catch(e){skippedFrames++;}}' +
    '}' +
    '}' +
    'function toast(msg,ok){' +
    "var t=document.createElement('div');" +
    't.textContent=msg;' +
    "t.style.cssText='position:fixed;bottom:16px;right:16px;z-index:2147483647;background:rgb(18,20,24);color:rgb(236,238,242);border:1px solid '+(ok?'rgb(52,211,153)':'rgb(248,113,113)')+';padding:10px 14px;border-radius:8px;font:12px/1.4 ui-monospace,monospace;box-shadow:0 8px 24px rgba(0,0,0,.4)';" +
    'document.body.appendChild(t);' +
    'setTimeout(function(){t.remove();},4500);' +
    '}' +
    'if(!inRoute()){toast("factory ("+cfg.appId+"): refused — expected portal route",false);return;}' +
    'var startOrigin=location.origin,startPath=location.pathname||"/",startSearch=location.search;' +
    'collectDocuments(document);' +
    'function buildSafeUrl(){' +
    `var safePath=(${redactPortalPath})(location.pathname,valSens);` +
    'var q=new URLSearchParams(),cur=new URLSearchParams(location.search);' +
    'if(routeScoped){q=new URLSearchParams(cfg.query);}' +
    'else{cur.forEach(function(v,k){if(!sens.test(k)&&!valSens.test(v)&&safeQKey.test(k)&&safeQVal.test(v)&&!opaque.test(v))q.set(k,v);});}' +
    'if(cur.get("id")==="sc_cat_item"&&/^[a-f0-9]{32}$/i.test(cur.get("sys_id")||""))q.set("sys_id",cur.get("sys_id"));' +
    'var query=q.toString();return startOrigin+safePath+(query?"?"+query:"");' +
    '}' +
    'var capturedUrl=buildSafeUrl();' +
    'function labelText(el){' +
    "var txt='';" +
    'if(el.labels&&el.labels.length){for(var i=0;i<el.labels.length;i++){txt+=" "+(el.labels[i].textContent||"");}}' +
    "else if(el.id){var ownerDoc=el.ownerDocument||document,lf=ownerDoc.querySelector('label[for='+JSON.stringify(el.id)+']');if(lf)txt+=' '+(lf.textContent||'');}" +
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
    'function handle(e){' +
    'if(!inRoute()||(location.origin!==startOrigin||location.pathname!==startPath||location.search!==startSearch)){return;}' +
    'var el=eventEl(e);' +
    "if(!el||(!('value'in el)&&!editable(el))||isSensitive(el))return;" +
    'var s=sel(el,valSens);if(!s){skippedSelectors++;return;}' +
    'var ty=String(el.type||"").toLowerCase(),inputType=ty||(editable(el)?"contenteditable":el.tagName.toLowerCase()),item={name:String(el.name||el.id||"field").slice(0,128),selector:s,inputType:inputType.slice(0,64),value:readValue(el)};' +
    'if(ty==="checkbox"||ty==="radio")item.checked=Boolean(el.checked);' +
    'if(ty==="radio"&&el.name&&el.checked){m.forEach(function(old){if(old.inputType==="radio"&&old.radioName===el.name)old.checked=false;});item.radioName=el.name;}' +
    'm.set(s,item);' +
    '}' +
    'for(var di=0;di<listenerDocuments.length;di++){listenerDocuments[di].addEventListener("input",handle,true);listenerDocuments[di].addEventListener("change",handle,true);}' +
    'var b=document.createElement("div");' +
    'b.textContent="● factory recording ("+cfg.appId+") — fill non-secret fields, then click bookmarklet again";' +
    "b.style.cssText='position:fixed;top:12px;right:12px;z-index:2147483647;background:rgb(18,20,24);color:rgb(248,113,113);border:1px solid rgb(248,113,113);padding:8px 12px;border-radius:8px;font:12px ui-monospace,monospace;box-shadow:0 8px 24px rgba(0,0,0,.4)';" +
    'document.body.appendChild(b);' +
    'var timer=setTimeout(function(){if(window.__fRecStop)window.__fRecStop();},300000);' +
    'window.__fRecStop=function(){' +
    'clearTimeout(timer);' +
    'for(var di=0;di<listenerDocuments.length;di++){listenerDocuments[di].removeEventListener("input",handle,true);listenerDocuments[di].removeEventListener("change",handle,true);}' +
    'b.remove();delete window.__fRecStop;' +
    'var fields=Array.from(m.values()).map(function(r){' +
    'if(r.checked!==undefined)return{name:r.name,selector:r.selector,inputType:r.inputType,required:true,checked:r.checked};' +
    'var v=r.value.trim();' +
    "if(valSens.test(v))return{name:r.name,selector:r.selector,inputType:r.inputType,required:true,staticValue:'<REDACTED_SECRET>'};" +
    'for(var k in pm){if(Object.prototype.hasOwnProperty.call(pm,k)&&v===pm[k])return{name:r.name,selector:r.selector,inputType:r.inputType,required:true,source:k};}' +
    'var tmpl=v,hit=false;' +
    'for(var tk in pm){if(Object.prototype.hasOwnProperty.call(pm,tk)&&pm[tk].length>=4){var rx=new RegExp("(?<![A-Za-z0-9])"+pm[tk].replace(/[.*+?^${}()|[\\]\\\\]/g,"\\\\$&")+"(?![A-Za-z0-9])","g");if(rx.test(tmpl)){tmpl=tmpl.replace(rx,"{{"+tk+"}}");hit=true;}}}' +
    'if(hit){var rem=tmpl.replace(/^(?:arn:[a-z0-9-]+:[a-z0-9-]+:[a-z0-9-]*:\\d*:|urn:[a-z0-9-]+:)/i,"").replace(/\\{\\{[a-zA-Z0-9_]+\\}\\}/g,"");if(/^[a-zA-Z0-9_./-]*$/.test(rem))return{name:r.name,selector:r.selector,inputType:r.inputType,required:true,template:tmpl};}' +
    "return{name:r.name,selector:r.selector,inputType:r.inputType,required:true,staticValue:'<REDACTED_UNMATCHED>'};" +
    '});' +
    'if(fields.length===0){toast("factory ("+cfg.appId+"): no non-sensitive fields recorded",false);return;}' +
    "var out=JSON.stringify({version:'2.4.1',portal:cfg.portal,label:cfg.label,urlPattern:capturedUrl,submitPolicy:'human-click-required',fields:fields},null,2);" +
    'var skipNote=skippedSelectors?"; "+skippedSelectors+" field(s) skipped: no unique safe selector":"";' +
    'if(skippedFrames)skipNote+=(skipNote?"; ":"; ")+skippedFrames+" inaccessible iframe(s) not recorded";' +
    'if(typeof navigator!=="undefined"&&navigator.clipboard&&navigator.clipboard.writeText){' +
    "navigator.clipboard.writeText(out).then(function(){toast('factory ('+cfg.appId+'): copied sanitized recipe ('+fields.length+' fields) to clipboard'+skipNote,true);}).catch(function(){prompt('Copy sanitized recipe JSON'+skipNote+':',out);});" +
    '}else{prompt("Copy sanitized recipe JSON"+skipNote+":",out);}' +
    '};' +
    '})';

  return `javascript:${encodeURIComponent(`${staticFn}(${payload});`)}`;
}

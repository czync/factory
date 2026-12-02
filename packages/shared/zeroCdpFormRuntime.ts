import { matchesPathnameBoundary } from './portalPath.ts';

/**
 * Browser-side form runtime shared by CDP evaluation and both bookmarklet
 * generators. Keep this source self-contained because it is serialized into
 * a page expression at build time.
 */
export const ZERO_CDP_FORM_RUNTIME = String.raw`((cfg) => {
  const deepQueryAll = (selector, root = document, out = [], visited = new Set()) => {
    if (!root || visited.has(root)) return out;
    visited.add(root);
    let matches;
    try {
      matches = root.querySelectorAll(selector);
    } catch {
      return out;
    }
    for (const el of matches) {
      if (!out.includes(el)) out.push(el);
    }
    let hosts;
    try {
      hosts = root.querySelectorAll('*');
    } catch {
      return out;
    }
    for (const host of hosts) {
      if (host.shadowRoot) deepQueryAll(selector, host.shadowRoot, out, visited);
      // Enterprise portals often render the actual form in a same-origin iframe.
      // Access to cross-origin frames throws and is intentionally ignored.
      if (host.tagName === 'IFRAME' || host.tagName === 'FRAME') {
        try {
          if (host.contentDocument) deepQueryAll(selector, host.contentDocument, out, visited);
        } catch {
          // Cross-origin frame. The parent document remains usable.
        }
      }
    }
    return out;
  };
  const prototypeSetter = (el, property) => {
    let proto = Object.getPrototypeOf(el);
    while (proto) {
      const descriptor = Object.getOwnPropertyDescriptor(proto, property);
      if (descriptor) return descriptor.set;
      proto = Object.getPrototypeOf(proto);
    }
    return undefined;
  };
  const isReadOnly = (el) => Boolean(
    (el.matches && el.matches(':disabled')) || el.disabled || el.readOnly || el.getAttribute('aria-readonly') === 'true',
  );
  const emit = (el) => {
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
  };
  const setValue = (el, value) => {
    const setter = prototypeSetter(el, 'value');
    if (setter) setter.call(el, value);
    else el.value = value;
    emit(el);
    return Boolean(el.isConnected) && String(el.value) === value;
  };
  const setContent = (el, value) => {
    if (isReadOnly(el) || el.isContentEditable === false) return false;
    el.textContent = value;
    emit(el);
    return Boolean(el.isConnected) && String(el.textContent || '') === value;
  };
  const parseChecked = (entry, el) => {
    if (typeof entry.checked === 'boolean') return entry.checked;
    if (/^(?:false|0|no|off|unchecked)$/i.test(entry.v)) return false;
    if (/^(?:true|1|yes|on|checked)$/i.test(entry.v) || String(el.value) === entry.v) return true;
    return null;
  };
  const fieldResults = [];
  let filled = 0;

  for (const entry of cfg.entries) {
    const elements = deepQueryAll(entry.s);
    if (elements.length === 0) {
      fieldResults.push({ name: entry.n, required: entry.r, status: 'missing_selector', verified: false });
      continue;
    }
    const isRadioValueLookup =
      entry.checked === undefined &&
      elements.length > 1 &&
      elements.every((el) => String(el.type || '').toLowerCase() === 'radio');
    if (elements.length > 1 && !isRadioValueLookup) {
      fieldResults.push({ name: entry.n, required: entry.r, status: 'ambiguous_selector', verified: false });
      continue;
    }
    const requestedType = String(entry.t || '').toLowerCase();
    const first = elements[0];
    if (requestedType && requestedType !== String(first.type || (first.isContentEditable ? 'contenteditable' : first.tagName)).toLowerCase()) {
      fieldResults.push({ name: entry.n, required: entry.r, status: 'not_editable', verified: false });
      continue;
    }
    const inputType = String(first.type || '').toLowerCase();

    if (inputType === 'radio' || inputType === 'checkbox') {
      let target = first;
      let desired;
      if (inputType === 'radio' && entry.checked === undefined) {
        const options = elements.filter((el) => el.type === 'radio' && String(el.value) === entry.v);
        target = options.length === 1 ? options[0] : undefined;
        desired = true;
      } else {
        target = elements.length === 1 ? first : undefined;
        desired = target ? parseChecked(entry, target) : null;
      }
      if (!target || desired === null) {
        fieldResults.push({ name: entry.n, required: entry.r, status: 'invalid_option', verified: false });
        continue;
      }
      if (isReadOnly(target)) {
        fieldResults.push({ name: entry.n, required: entry.r, status: 'not_editable', verified: false });
        continue;
      }
      if (Boolean(target.checked) !== desired) {
        if (inputType === 'radio' && !desired) {
          target.checked = false;
          emit(target);
        } else {
          target.click();
        }
      }
      const verified = target.isConnected && target.checked === desired;
      if (verified) filled++;
      fieldResults.push({
        name: entry.n, required: entry.r, status: verified ? 'verified' : 'readback_mismatch', verified,
      });
      continue;
    }

    if (entry.checked !== undefined || ['password', 'hidden', 'file', 'submit', 'button', 'reset', 'image'].includes(inputType) || isReadOnly(first)) {
      fieldResults.push({ name: entry.n, required: entry.r, status: 'not_editable', verified: false });
      continue;
    }
    let verified = false;
    if (first.isContentEditable || first.getAttribute('contenteditable') === 'true') {
      verified = setContent(first, entry.v);
    } else if ('value' in first) {
      if (String(first.tagName || '').toUpperCase() === 'SELECT') {
        const hasOption = Array.from(first.options || []).some(
          (option) => option.value === entry.v && !option.disabled,
        );
        if (!hasOption) {
          fieldResults.push({ name: entry.n, required: entry.r, status: 'invalid_option', verified: false });
          continue;
        }
      }
      verified = setValue(first, entry.v);
    }
    if (verified) filled++;
    fieldResults.push({
      name: entry.n,
      required: entry.r,
      status: verified ? 'verified' : 'readback_mismatch',
      verified,
    });
  }

  return { filled, total: cfg.entries.length, fieldResults };
})`;

export function serializeForInlineJs(data: unknown): string {
  return JSON.stringify(data)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

export interface AutofillBookmarkletConfig {
  appId: string;
  origin: string;
  pathPrefix: string;
  query: ReadonlyArray<readonly [string, string]>;
  entries: ReadonlyArray<{
    s: string;
    n: string;
    v: string;
    r: boolean;
    t?: string;
    checked?: boolean;
  }>;
}

export function autofillConsoleScript(config: AutofillBookmarkletConfig): string {
  const staticFn =
    '(function(cfg){' +
    'function toast(msg,ok){' +
    "var t=document.createElement('div');" +
    't.textContent=msg;' +
    "t.style.cssText='position:fixed;bottom:16px;right:16px;z-index:2147483647;background:rgb(18,20,24);color:rgb(236,238,242);border:1px solid '+(ok?'rgb(94,106,210)':'rgb(248,113,113)')+';padding:10px 14px;border-radius:8px;font:12px/1.4 ui-monospace,monospace;box-shadow:0 8px 24px rgba(0,0,0,.4)';" +
    'document.body.appendChild(t);' +
    'setTimeout(function(){t.remove();},4500);' +
    '}' +
    `var matchPath=${matchesPathnameBoundary};` +
    'if(location.origin!==cfg.origin||!matchPath(location.pathname||"/",cfg.pathPrefix)){' +
    "toast('factory ('+cfg.appId+') refused: expected '+cfg.origin+cfg.pathPrefix,false);return;" +
    '}' +
    'var sp=new URLSearchParams(location.search);' +
    'for(var q=0;q<cfg.query.length;q++){if(sp.get(cfg.query[q][0])!==cfg.query[q][1]){toast("factory ("+cfg.appId+") refused: page query mismatch",false);return;}}' +
    'var result=' +
    ZERO_CDP_FORM_RUNTIME +
    '(cfg);' +
    'var reqFail=result.fieldResults.filter(function(f){return f.required&&!f.verified;}).length;' +
    "toast('factory ('+cfg.appId+'): '+result.filled+'/'+result.total+' verified'+(reqFail?' ('+reqFail+' required failed)':' — review & click Submit'),result.filled>0&&reqFail===0);" +
    '})';

  return `${staticFn}(${serializeForInlineJs(config)});`;
}

export function autofillBookmarkletHref(config: AutofillBookmarkletConfig): string {
  return `javascript:${encodeURIComponent(autofillConsoleScript(config))}`;
}

/**
 * ServiceNow Comprehensive Read-Only Browser Probe
 * Covers: Session/SSO, g_ck / X-UserToken A/B, User Roles, Service Catalog (REQ/RITM/SCTASK),
 *         Change Management (CHG/Models/Standard Templates/CTASK), Approvals, CMDB,
 *         DOM/Form Fingerprint, Observed APIs, and Optional Sanitized Fetch/XHR Spy.
 *
 * Usage:
 *   1. Open any logged-in ServiceNow page (Service Portal /sp, Employee Center /esc,
 *      Next Experience /now/nav, or Classic UI — ideally a Catalog Item, RITM, or CHG page).
 *   2. DevTools -> Console -> paste this entire script -> Enter.
 *   3. Copy sanitized JSON report:
 *      `copy(JSON.stringify(window.__snProbeReport, null, 2))`
 *
 * Optional Read-Only Helpers (after script finishes):
 *   - Inspect a known RITM / REQ / CHG (schema + linked approvals/tasks, no PII):
 *       `await window.__probeSnRecord('sc_req_item', 'RITM0010001')`
 *       `await window.__probeSnRecord('change_request', 'CHG0030001')`
 *   - Inspect all variables of a Catalog Item (name, type, mandatory, reference table):
 *       `await window.__probeSnCatalogItem('<catalog_item_sys_id>')`
 *   - Capture real network calls while you click around (headers names only, ZERO secrets):
 *       `window.__startNetworkCapture()`  // do your click/navigation
 *       `copy(JSON.stringify(window.__stopNetworkCapture(), null, 2))`
 *
 * Safety guarantees:
 *   - 100% read-only GET & OPTIONS requests. Never creates, updates, or approves anything.
 *   - Never prints, stores, or exports Cookie values, g_ck values, Authorization values, or raw PII.
 */
(async () => {
  const qp = new URLSearchParams(location.search);
  const fullPath = `${location.pathname}${location.search}${location.hash}`;

  // 1. Discover g_ck across main window, NOW namespace, top window, and same-origin iframes
  let gCkValue = null;
  let gCkSource = 'none';
  const tryReadGck = (win, label) => {
    if (gCkValue || !win) return;
    try {
      if (typeof win.g_ck === 'string' && win.g_ck.trim()) {
        gCkValue = win.g_ck.trim();
        gCkSource = `${label}.g_ck`;
      } else if (win.NOW && typeof win.NOW.g_ck === 'string' && win.NOW.g_ck.trim()) {
        gCkValue = win.NOW.g_ck.trim();
        gCkSource = `${label}.NOW.g_ck`;
      }
    } catch {
      // cross-origin
    }
  };
  tryReadGck(window, 'window');
  if (window.top && window.top !== window) tryReadGck(window.top, 'window.top');
  const iframeSummary = [];
  for (const f of Array.from(document.querySelectorAll('iframe')).slice(0, 15)) {
    let sameOrigin = false;
    let srcPath = '';
    try {
      if (f.src) {
        const u = new URL(f.src, location.origin);
        srcPath = u.pathname;
        sameOrigin = u.origin === location.origin;
      }
    } catch {
      // ignore
    }
    try {
      const fw = f.contentWindow;
      if (fw && fw.location && fw.location.origin === location.origin) {
        sameOrigin = true;
        tryReadGck(fw, `iframe#${f.id || f.name || 'anon'}`);
      }
    } catch {
      sameOrigin = false;
    }
    iframeSummary.push({ id: f.id || '', name: f.name || '', sameOrigin, srcPath });
  }

  // 2. Cookie & Storage KEYS only (never values)
  const visibleCookieNames = document.cookie
    ? document.cookie
        .split(';')
        .map((c) => c.split('=')[0].trim())
        .filter(Boolean)
    : [];
  const safeStorageKeys = (store) => {
    try {
      return Object.keys(store || {}).slice(0, 40);
    } catch {
      return ['<blocked>'];
    }
  };

  // 3. UI / DOM / Form Fingerprint (for Mock UI & Automation parity)
  const detectUiType = () => {
    if (/^\/sp\b/i.test(location.pathname)) return 'Service Portal (/sp)';
    if (/^\/esc\b/i.test(location.pathname)) return 'Employee Center (/esc)';
    if (/^\/now\//i.test(location.pathname)) return 'Next Experience (/now)';
    if (/\.do\b/i.test(location.pathname)) return 'Classic UI (.do)';
    return 'Unknown';
  };

  const shadowHostTags = new Set();
  let shadowRootCount = 0;
  const walkShadow = (root, depth = 0) => {
    if (!root || depth > 4) return;
    const els = root.querySelectorAll ? root.querySelectorAll('*') : [];
    for (const el of els) {
      if (el.shadowRoot) {
        shadowRootCount += 1;
        shadowHostTags.add(el.tagName.toLowerCase());
        walkShadow(el.shadowRoot, depth + 1);
      }
    }
  };
  walkShadow(document);

  // Check g_user role booleans if available (never exports user name/email)
  const gUserRoles = {};
  if (window.g_user && typeof window.g_user.hasRole === 'function') {
    for (const role of [
      'snc_internal',
      'itil',
      'approver_user',
      'catalog_admin',
      'change_manager',
      'sn_change_read',
      'sn_change_write',
      'rest_api_explorer',
      'admin',
    ]) {
      try {
        gUserRoles[role] = Boolean(window.g_user.hasRole(role));
      } catch {
        // ignore
      }
    }
  }

  // Check g_form field names if available (names only, no values)
  let gFormFieldNames = [];
  try {
    if (window.g_form && typeof window.g_form.getEditableFields === 'function') {
      gFormFieldNames = window.g_form.getEditableFields().slice(0, 40);
    }
  } catch {
    // ignore
  }

  const domFingerprint = {
    uiType: detectUiType(),
    hasAngular: typeof window.angular !== 'undefined',
    hasGlideUser: typeof window.g_user !== 'undefined',
    hasGlideForm: typeof window.g_form !== 'undefined',
    gUserRoles,
    gFormFieldNames,
    inputs: document.querySelectorAll('input:not([type="hidden"])').length,
    selects: document.querySelectorAll('select').length,
    textareas: document.querySelectorAll('textarea').length,
    select2Count: document.querySelectorAll('.select2-container, [class*="select2"]').length,
    comboboxCount: document.querySelectorAll('[role="combobox"], [role="listbox"]').length,
    shadowRootCount,
    shadowHostTags: Array.from(shadowHostTags).slice(0, 25),
    iframes: iframeSummary,
    visibleButtonLabels: Array.from(
      new Set(
        Array.from(document.querySelectorAll('button, input[type="submit"], [role="button"]'))
          .map((b) => (b.innerText || b.value || b.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' '))
          .filter((t) => t && t.length <= 45),
      ),
    ).slice(0, 25),
    cspMeta: Array.from(document.querySelectorAll('meta[http-equiv="Content-Security-Policy"]'))
      .map((m) => m.getAttribute('content') || '')
      .filter(Boolean),
  };

  const sysIdFromUrl =
    qp.get('sys_id') ||
    (fullPath.match(/sys_id=([a-f0-9]{32})/i) || [])[1] ||
    (fullPath.match(/\/([a-f0-9]{32})(?:[/?#]|$)/i) || [])[1] ||
    null;

  const envInfo = {
    host: location.host,
    pathname: location.pathname,
    portalPageId: qp.get('id') || null,
    tableParam: qp.get('table') || null,
    hasSysIdInUrl: Boolean(sysIdFromUrl),
    gCkFound: Boolean(gCkValue),
    gCkSource,
    gCkLength: gCkValue ? gCkValue.length : 0,
    visibleCookieNames,
    localStorageKeys: safeStorageKeys(window.localStorage),
    sessionStorageKeys: safeStorageKeys(window.sessionStorage),
  };

  // 4. Observed API paths already called by this page (paths & query keys only)
  const observedApiPaths = Array.from(
    new Set(
      performance
        .getEntriesByType('resource')
        .map((e) => {
          try {
            const u = new URL(e.name, location.origin);
            if (u.origin !== location.origin) return null;
            if (!/^\/(api|xmlhttp\.do|angular\.do|sp_|now\/)/i.test(u.pathname)) return null;
            if (/\.(js|css|png|svg|woff2?|ico|map)$/i.test(u.pathname)) return null;
            const cleanPath = u.pathname.replace(/[a-f0-9]{32}/gi, '{sys_id}');
            const keys = Array.from(u.searchParams.keys());
            return keys.length ? `${cleanPath}?keys=[${keys.join(',')}]` : cleanPath;
          } catch {
            return null;
          }
        })
        .filter(Boolean),
    ),
  ).slice(0, 50);

  const redactError = (str) =>
    String(str || '')
      .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED_JWT]')
      .replace(/[a-f0-9]{32,64}/gi, '[ID]')
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[EMAIL]')
      .slice(0, 200);

  const safeReq = async (label, path, { method = 'GET', useUserToken = false } = {}) => {
    const headers = { Accept: 'application/json' };
    if (useUserToken && gCkValue) {
      headers['X-UserToken'] = gCkValue;
    }
    const url = `${location.origin}${path}`;
    try {
      const res = await fetch(url, {
        method,
        credentials: 'include',
        headers,
      });
      const ct = res.headers.get('content-type') || '';
      const allow = res.headers.get('allow') || res.headers.get('access-control-allow-methods') || '';
      const wwwAuth = res.headers.get('www-authenticate') || '';
      const isLoggedInHdr = res.headers.get('x-is-logged-in') || '';
      const text = await res.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {
        // non-JSON
      }
      const isHtmlLogin =
        !json && (/text\/html/i.test(ct) || /<!doctype html|<html|saml|login|sso/i.test(text.slice(0, 400)));

      let recordCount = null;
      let sampleFieldNames = [];
      let errorDetail = null;

      if (json && typeof json === 'object') {
        if (Array.isArray(json.result)) {
          recordCount = json.result.length;
          if (json.result[0] && typeof json.result[0] === 'object') {
            sampleFieldNames = Object.keys(json.result[0]).slice(0, 20);
          }
        } else if (json.result && typeof json.result === 'object') {
          recordCount = 1;
          sampleFieldNames = Object.keys(json.result).slice(0, 20);
        }
        if (json.error) {
          errorDetail = redactError(
            typeof json.error === 'string'
              ? json.error
              : `${json.error.message || ''} ${json.error.detail || ''}`,
          );
        }
      } else if (!res.ok) {
        errorDetail = redactError(text);
      }

      return {
        label,
        method,
        path: path.split('?')[0],
        withXUserToken: Boolean(useUserToken && gCkValue),
        status: res.status,
        ok: method === 'OPTIONS' ? res.status < 400 : res.ok && Boolean(json) && !isHtmlLogin,
        redirected: res.redirected,
        contentType: ct.split(';')[0],
        allow: allow || undefined,
        wwwAuth: wwwAuth ? redactError(wwwAuth) : undefined,
        xIsLoggedIn: isLoggedInHdr || undefined,
        isJson: Boolean(json),
        isHtmlLogin,
        recordCount,
        sampleFieldNames,
        errorDetail,
      };
    } catch (err) {
      return {
        label,
        method,
        path: path.split('?')[0],
        withXUserToken: Boolean(useUserToken && gCkValue),
        status: 0,
        ok: false,
        redirected: false,
        contentType: '',
        isJson: false,
        isHtmlLogin: false,
        recordCount: null,
        sampleFieldNames: [],
        errorDetail: `NETWORK_OR_CORS: ${redactError(err?.message || err)}`,
      };
    }
  };

  // 5. Full Read-Only Probe Matrix
  const probePlan = [
    // Identity & Roles
    ['current_user (UI API)', '/api/now/ui/user/current_user', { useUserToken: false }],
    ['current_user (UI API)', '/api/now/ui/user/current_user', { useUserToken: true }],
    ['sys_user (Table API)', '/api/now/table/sys_user?sysparm_limit=1&sysparm_fields=sys_id,active', { useUserToken: false }],
    ['sys_user (Table API)', '/api/now/table/sys_user?sysparm_limit=1&sysparm_fields=sys_id,active', { useUserToken: true }],
    ['sys_user_has_role', '/api/now/table/sys_user_has_role?sysparm_limit=5&sysparm_fields=sys_id,role', { useUserToken: true }],
    // Service Catalog (Onboarding)
    ['Service Catalogs (sn_sc)', '/api/sn_sc/servicecatalog/catalogs', { useUserToken: false }],
    ['Service Catalogs (sn_sc)', '/api/sn_sc/servicecatalog/catalogs', { useUserToken: true }],
    ['Catalog Items Search (sn_sc)', '/api/sn_sc/servicecatalog/items?sysparm_limit=2', { useUserToken: true }],
    ['Catalog Cart (sn_sc)', '/api/sn_sc/servicecatalog/cart', { useUserToken: true }],
    ['sc_request (REQ)', '/api/now/table/sc_request?sysparm_limit=2&sysparm_fields=sys_id,number,request_state,stage,opened_at', { useUserToken: false }],
    ['sc_request (REQ)', '/api/now/table/sc_request?sysparm_limit=2&sysparm_fields=sys_id,number,request_state,stage,opened_at', { useUserToken: true }],
    ['sc_req_item (RITM)', '/api/now/table/sc_req_item?sysparm_limit=2&sysparm_fields=sys_id,number,state,stage,cat_item,request,opened_at', { useUserToken: false }],
    ['sc_req_item (RITM)', '/api/now/table/sc_req_item?sysparm_limit=2&sysparm_fields=sys_id,number,state,stage,cat_item,request,opened_at', { useUserToken: true }],
    ['sc_task (SCTASK)', '/api/now/table/sc_task?sysparm_limit=2&sysparm_fields=sys_id,number,state,request_item', { useUserToken: true }],
    ['sc_item_option_mtom (RITM vars)', '/api/now/table/sc_item_option_mtom?sysparm_limit=2&sysparm_fields=sys_id,request_item,sc_item_option', { useUserToken: true }],
    // Change Management (Prod Cutover)
    ['change_request (CHG)', '/api/now/table/change_request?sysparm_limit=2&sysparm_fields=sys_id,number,type,state,approval,chg_model,start_date,end_date,cmdb_ci', { useUserToken: false }],
    ['change_request (CHG)', '/api/now/table/change_request?sysparm_limit=2&sysparm_fields=sys_id,number,type,state,approval,chg_model,start_date,end_date,cmdb_ci', { useUserToken: true }],
    ['chg_model (Change Models)', '/api/now/table/chg_model?sysparm_limit=10&sysparm_fields=sys_id,name,active', { useUserToken: true }],
    ['change_task (CTASK)', '/api/now/table/change_task?sysparm_limit=2&sysparm_fields=sys_id,number,state,change_request', { useUserToken: true }],
    ['Standard Change Templates (sn_chg_rest)', '/api/sn_chg_rest/change/standard/template?sysparm_limit=3', { useUserToken: true }],
    // Approvals & Journal
    ['sysapproval_approver', '/api/now/table/sysapproval_approver?sysparm_limit=3&sysparm_fields=sys_id,state,source_table,sys_updated_on', { useUserToken: false }],
    ['sysapproval_approver', '/api/now/table/sysapproval_approver?sysparm_limit=3&sysparm_fields=sys_id,state,source_table,sys_updated_on', { useUserToken: true }],
    ['sysapproval_group', '/api/now/table/sysapproval_group?sysparm_limit=2&sysparm_fields=sys_id,approval,assignment_group', { useUserToken: true }],
    ['sys_journal_field (Comments/Notes)', '/api/now/table/sys_journal_field?sysparm_limit=1&sysparm_fields=element,name,sys_created_on', { useUserToken: true }],
    // CMDB & Groups
    ['cmdb_ci', '/api/now/table/cmdb_ci?sysparm_limit=2&sysparm_fields=sys_id,name,sys_class_name', { useUserToken: true }],
    ['cmdb_ci_appl', '/api/now/table/cmdb_ci_appl?sysparm_limit=2&sysparm_fields=sys_id,name,operational_status', { useUserToken: true }],
    ['sys_user_group', '/api/now/table/sys_user_group?sysparm_limit=2&sysparm_fields=sys_id,name', { useUserToken: true }],
    // Preflight OPTIONS (100% read-only method discovery)
    ['OPTIONS change_request', '/api/now/table/change_request', { method: 'OPTIONS', useUserToken: true }],
    ['OPTIONS sn_chg_rest/change/normal', '/api/sn_chg_rest/change/normal', { method: 'OPTIONS', useUserToken: true }],
    ['OPTIONS oauth_token.do', '/oauth_token.do', { method: 'OPTIONS', useUserToken: false }],
  ];

  const results = [];
  for (const [label, path, opts] of probePlan) {
    if (opts.useUserToken && !gCkValue && probePlan.some(([l, p, o]) => l === label && p === path && !o.useUserToken)) {
      continue;
    }
    results.push(await safeReq(label, path, opts));
  }

  // 6. Inspect current Catalog Item variables if on sc_cat_item page
  const inspectCatalogItem = async (catSysId) => {
    const headers = { Accept: 'application/json' };
    if (gCkValue) headers['X-UserToken'] = gCkValue;
    try {
      const res = await fetch(`${location.origin}/api/sn_sc/servicecatalog/items/${encodeURIComponent(catSysId)}`, {
        method: 'GET',
        credentials: 'include',
        headers,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.result) {
        return { ok: false, status: res.status };
      }
      const item = json.result;
      const vars = Array.isArray(item.variables)
        ? item.variables.map((v) => ({
            name: v.name,
            label: v.label,
            type: v.friendly_type || v.type,
            mandatory: Boolean(v.mandatory),
            readOnly: Boolean(v.read_only),
            reference: v.reference || null,
            choicesCount: Array.isArray(v.choices) ? v.choices.length : 0,
          }))
        : [];
      return {
        ok: true,
        status: res.status,
        itemClass: item.sys_class_name || null,
        variableCount: vars.length,
        variables: vars,
      };
    } catch (err) {
      return { ok: false, status: 0, error: redactError(err?.message || err) };
    }
  };

  let currentCatalogItemSchema = null;
  if (sysIdFromUrl && (qp.get('id') === 'sc_cat_item' || /sc_cat_item/i.test(fullPath))) {
    currentCatalogItemSchema = await inspectCatalogItem(sysIdFromUrl);
  }

  // 7. Interactive Read-Only Helpers
  window.__probeSnCatalogItem = async (catSysId) => {
    const out = await inspectCatalogItem(catSysId);
    console.log('[ServiceNow Catalog Item Schema]', out);
    if (out.variables) console.table(out.variables);
    return out;
  };

  window.__probeSnRecord = async (table, numberOrSysId) => {
    const isSysId = /^[a-f0-9]{32}$/i.test(String(numberOrSysId || '').trim());
    const q = isSysId
      ? `sys_id=${encodeURIComponent(numberOrSysId)}`
      : `number=${encodeURIComponent(numberOrSysId)}`;
    const main = await safeReq(
      `record:${table}`,
      `/api/now/table/${encodeURIComponent(table)}?sysparm_query=${q}&sysparm_limit=1&sysparm_display_value=all`,
      { useUserToken: Boolean(gCkValue) },
    );
    const approvals = await safeReq(
      `approvals:${table}`,
      `/api/now/table/sysapproval_approver?sysparm_query=sysapproval.number=${encodeURIComponent(numberOrSysId)}&sysparm_limit=5&sysparm_fields=sys_id,state,source_table,sys_updated_on`,
      { useUserToken: Boolean(gCkValue) },
    );
    const out = { main, approvals };
    console.log('[ServiceNow Record Probe]', out);
    return out;
  };

  // 8. Optional Sanitized Fetch/XHR Network Spy (records header NAMES only, NEVER values)
  let captureActive = false;
  let capturedEvents = [];
  let origFetch = null;
  let origXhrOpen = null;
  let origXhrSetHeader = null;
  let origXhrSend = null;

  window.__startNetworkCapture = () => {
    if (captureActive) return 'Already capturing';
    captureActive = true;
    capturedEvents = [];
    origFetch = window.fetch;
    window.fetch = async (input, init = {}) => {
      const urlStr = typeof input === 'string' ? input : input?.url || '';
      const method = (init.method || (typeof input === 'object' && input?.method) || 'GET').toUpperCase();
      const hdrNames = [];
      try {
        new Headers(init.headers || (typeof input === 'object' ? input?.headers : undefined)).forEach((_, k) =>
          hdrNames.push(k),
        );
      } catch {
        // ignore
      }
      const res = await origFetch.call(window, input, init);
      try {
        const u = new URL(urlStr, location.origin);
        capturedEvents.push({
          transport: 'fetch',
          method,
          sameOrigin: u.origin === location.origin,
          path: u.pathname.replace(/[a-f0-9]{32}/gi, '{sys_id}'),
          queryKeys: Array.from(u.searchParams.keys()),
          requestHeaderNames: hdrNames,
          status: res.status,
          contentType: (res.headers.get('content-type') || '').split(';')[0],
        });
      } catch {
        // ignore
      }
      return res;
    };

    origXhrOpen = XMLHttpRequest.prototype.open;
    origXhrSetHeader = XMLHttpRequest.prototype.setRequestHeader;
    origXhrSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (method, url, ...rest) {
      this.__probeMeta = { method: String(method).toUpperCase(), url: String(url), hdrNames: [] };
      return origXhrOpen.call(this, method, url, ...rest);
    };
    XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
      if (this.__probeMeta) this.__probeMeta.hdrNames.push(String(name));
      return origXhrSetHeader.call(this, name, value);
    };
    XMLHttpRequest.prototype.send = function (...args) {
      this.addEventListener('loadend', () => {
        try {
          const u = new URL(this.__probeMeta?.url || '', location.origin);
          capturedEvents.push({
            transport: 'xhr',
            method: this.__probeMeta?.method || 'GET',
            sameOrigin: u.origin === location.origin,
            path: u.pathname.replace(/[a-f0-9]{32}/gi, '{sys_id}'),
            queryKeys: Array.from(u.searchParams.keys()),
            requestHeaderNames: this.__probeMeta?.hdrNames || [],
            status: this.status,
            contentType: (this.getResponseHeader('content-type') || '').split(';')[0],
          });
        } catch {
          // ignore
        }
      });
      return origXhrSend.apply(this, args);
    };
    console.log('%c[Network Capture STARTED] Interact with the page, then call window.__stopNetworkCapture()', 'color:#0f766e;font-weight:bold;');
    return true;
  };

  window.__stopNetworkCapture = () => {
    if (!captureActive) return capturedEvents;
    if (origFetch) window.fetch = origFetch;
    if (origXhrOpen) XMLHttpRequest.prototype.open = origXhrOpen;
    if (origXhrSetHeader) XMLHttpRequest.prototype.setRequestHeader = origXhrSetHeader;
    if (origXhrSend) XMLHttpRequest.prototype.send = origXhrSend;
    captureActive = false;
    console.table(capturedEvents);
    return capturedEvents;
  };

  const report = {
    portal: 'servicenow',
    probedAt: new Date().toISOString(),
    env: envInfo,
    domFingerprint,
    observedApiPaths,
    currentCatalogItemSchema,
    results,
    summary: {
      gCkFound: envInfo.gCkFound,
      anyGetSucceededWithoutToken: results.some((r) => r.method === 'GET' && !r.withXUserToken && r.ok),
      anyGetSucceededWithToken: results.some((r) => r.method === 'GET' && r.withXUserToken && r.ok),
      passedEndpoints: results.filter((r) => r.ok).map((r) => `${r.method} ${r.label} (token=${r.withXUserToken})`),
      blockedEndpoints: results
        .filter((r) => !r.ok)
        .map((r) => `${r.method} ${r.label} (token=${r.withXUserToken}) -> HTTP ${r.status} ${r.isHtmlLogin ? '[HTML_LOGIN]' : r.errorDetail || ''}`),
    },
  };

  window.__snProbeReport = report;

  console.group('[ServiceNow Probe] Environment & DOM Fingerprint');
  console.log(envInfo);
  console.log(domFingerprint);
  console.log('Observed same-origin API paths:', observedApiPaths);
  console.groupEnd();

  console.group('[ServiceNow Probe] Endpoint Matrix');
  console.table(
    results.map((r) => ({
      method: r.method,
      endpoint: r.label,
      withToken: r.withXUserToken,
      status: r.status,
      ok: r.ok,
      htmlLogin: r.isHtmlLogin,
      records: r.recordCount,
      allow: r.allow || '',
      error: r.errorDetail || '',
    })),
  );
  console.groupEnd();

  console.log(
    '%c[ServiceNow Probe Done] Run `copy(JSON.stringify(window.__snProbeReport, null, 2))` to copy sanitized report.',
    'color: #0f766e; font-weight: bold;',
  );
})();

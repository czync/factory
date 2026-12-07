/**
 * SailPoint IdentityIQ (IIQ) Comprehensive Read-Only Browser Probe
 * Covers: Context Path & Version Clues, Session/XSRF A/B, UI Internal REST
 *         (Access Requests / Work Items / Manage Access / Managed Attributes / Roles / Apps / QuickLinks),
 *         Legacy REST, SCIM v2 Cookie Boundary, OAuth2 Presence,
 *         QuickLinks/DOM/Shadow DOM Fingerprint, Observed APIs, and Optional Sanitized Network Spy.
 *
 * Usage:
 *   1. Open any logged-in SailPoint IdentityIQ page in Chrome/Edge
 *      (Home, Manage User Access, Track My Access Requests, Approvals/Work Items, or Account Groups).
 *   2. DevTools -> Console -> paste this entire script -> Enter.
 *   3. Copy sanitized JSON report:
 *      `copy(JSON.stringify(window.__sailPointProbeReport, null, 2))`
 *
 * Optional Read-Only Helpers (after script finishes):
 *   - Probe any discovered UI/REST path on demand:
 *       `await window.__probeSailPointPath('/identityiq/ui/rest/...')`
 *   - Capture real network calls while clicking Manage Access / Track Requests / Approvals:
 *       `window.__startNetworkCapture()`  // click around
 *       `copy(JSON.stringify(window.__stopNetworkCapture(), null, 2))`
 *
 * Safety guarantees:
 *   - 100% read-only GET & OPTIONS requests. Never submits access requests or approves work items.
 *   - Never prints, stores, or exports Cookie values, XSRF values, Bearer tokens, or raw PII.
 */
(async () => {
  const host = location.host;
  const pathname = location.pathname;

  // 1. Detect IdentityIQ context path (e.g. /identityiq, /iiq, /sailpoint, or root)
  const iiqMatch = pathname.match(/^(\/(?:identityiq|iiq|sailpoint))\b/i);
  const iiqContextPath = iiqMatch ? iiqMatch[1] : '/identityiq';

  // 2. Parse non-HttpOnly cookies (names only in report; XSRF value held in memory only for header test)
  const cookiePairs = document.cookie
    ? document.cookie
        .split(';')
        .map((chunk) => {
          const idx = chunk.indexOf('=');
          if (idx <= 0) return null;
          return { name: chunk.slice(0, idx).trim(), value: chunk.slice(idx + 1).trim() };
        })
        .filter(Boolean)
    : [];

  const visibleCookieNames = cookiePairs.map((c) => c.name);
  const xsrfCookie = cookiePairs.find((c) => /^(?:XSRF-TOKEN|CSRF-TOKEN|_csrf|X-XSRF-TOKEN)$/i.test(c.name));
  const xsrfMeta =
    document.querySelector('meta[name="_csrf"], meta[name="csrf-token"], meta[name="X-XSRF-TOKEN"]')
      ?.getAttribute('content') || null;
  const xsrfInput =
    document.querySelector('input[name*="csrf" i], input[name*="xsrf" i]')?.value || null;
  const xsrfValue = xsrfCookie?.value || xsrfMeta || xsrfInput || null;
  const xsrfSource = xsrfCookie
    ? `cookie:${xsrfCookie.name}`
    : xsrfMeta
      ? 'meta'
      : xsrfInput
        ? 'hidden-input'
        : 'none';

  const safeStorageKeys = (store) => {
    try {
      return Object.keys(store || {}).slice(0, 40);
    } catch {
      return ['<blocked>'];
    }
  };

  // 3. DOM / Framework / Shadow DOM / QuickLinks Fingerprint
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

  const navMenuLabels = Array.from(
    new Set(
      Array.from(document.querySelectorAll('a[href], [role="menuitem"], .quicklink, [class*="quicklink" i]'))
        .map((el) => {
          const text = (el.innerText || el.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ');
          const href = el.getAttribute('href') || '';
          if (!text || text.length > 50) return null;
          if (!/access|request|approv|work\s*item|group|role|entitlement|identity|track|manage|account/i.test(`${text} ${href}`)) {
            return null;
          }
          const cleanHref = href.startsWith('http')
            ? (() => {
                try {
                  return new URL(href).pathname;
                } catch {
                  return '';
                }
              })()
            : href.split('?')[0];
          return cleanHref ? `${text} -> ${cleanHref}` : text;
        })
        .filter(Boolean),
    ),
  ).slice(0, 30);

  // 4. Discover real API paths called by this IdentityIQ UI
  const observedResources = Array.from(
    new Set(
      performance
        .getEntriesByType('resource')
        .map((e) => {
          try {
            const u = new URL(e.name, location.origin);
            if (u.origin !== location.origin) return null;
            if (/\.(js|css|png|svg|woff2?|ico|map|gif|jpg|jpeg)$/i.test(u.pathname)) return null;
            if (!/rest|api|scim|workitem|access|request|identity|oauth|quicklink|group|entitlement|jsf/i.test(u.pathname)) {
              return null;
            }
            const cleanPath = u.pathname.replace(/[a-f0-9]{24,36}/gi, '{id}');
            const keys = Array.from(u.searchParams.keys());
            return keys.length ? `${cleanPath}?keys=[${keys.join(',')}]` : cleanPath;
          } catch {
            return null;
          }
        })
        .filter(Boolean),
    ),
  ).slice(0, 60);

  const envInfo = {
    host,
    pathname,
    product: 'IdentityIQ (IIQ)',
    iiqContextPath,
    visibleCookieNames,
    xsrfFound: Boolean(xsrfValue),
    xsrfSource,
    xsrfLength: xsrfValue ? xsrfValue.length : 0,
    localStorageKeys: safeStorageKeys(window.localStorage),
    sessionStorageKeys: safeStorageKeys(window.sessionStorage),
  };

  const domFingerprint = {
    hasSailPointGlobal: typeof window.SailPoint !== 'undefined',
    sailPointContextPath: window.SailPoint?.CONTEXT_PATH || null,
    hasExtJs: typeof window.Ext !== 'undefined',
    hasAngular: typeof window.angular !== 'undefined',
    inputs: document.querySelectorAll('input:not([type="hidden"])').length,
    selects: document.querySelectorAll('select').length,
    comboboxCount: document.querySelectorAll('[role="combobox"], [role="listbox"]').length,
    iframeCount: document.querySelectorAll('iframe').length,
    shadowRootCount,
    shadowHostTags: Array.from(shadowHostTags).slice(0, 25),
    navMenuLabels,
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

  const redactError = (str) =>
    String(str || '')
      .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED_JWT]')
      .replace(/[a-f0-9]{32,64}/gi, '[ID]')
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[EMAIL]')
      .slice(0, 200);

  const safeReq = async (label, path, { method = 'GET', useXsrf = false } = {}) => {
    const headers = { Accept: 'application/json' };
    if (useXsrf && xsrfValue) {
      headers['X-XSRF-TOKEN'] = decodeURIComponent(xsrfValue);
    }
    const url = path.startsWith('http') ? path : `${location.origin}${path}`;
    try {
      const res = await fetch(url, {
        method,
        credentials: 'include',
        headers,
      });
      const ct = res.headers.get('content-type') || '';
      const allow = res.headers.get('allow') || res.headers.get('access-control-allow-methods') || '';
      const wwwAuth = res.headers.get('www-authenticate') || '';
      const text = await res.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {
        // non-JSON
      }
      const isHtmlLogin =
        !json && (/text\/html/i.test(ct) || /<!doctype html|<html|login|saml|sso/i.test(text.slice(0, 400)));

      let topLevelKeys = [];
      let sampleItemKeys = [];
      let itemCount = null;
      if (json && typeof json === 'object') {
        if (Array.isArray(json)) {
          itemCount = json.length;
          sampleItemKeys = json[0] && typeof json[0] === 'object' ? Object.keys(json[0]).slice(0, 16) : [];
        } else {
          topLevelKeys = Object.keys(json).slice(0, 16);
          const list = json.objects || json.Resources || json.items || json.data;
          if (Array.isArray(list)) {
            itemCount = list.length;
            if (list[0] && typeof list[0] === 'object') {
              sampleItemKeys = Object.keys(list[0]).slice(0, 16);
            }
          } else if (typeof json.count === 'number') {
            itemCount = json.count;
          } else if (typeof json.totalResults === 'number') {
            itemCount = json.totalResults;
          }
        }
      }

      return {
        label,
        method,
        path: path.split('?')[0],
        withXsrf: Boolean(useXsrf && xsrfValue),
        status: res.status,
        ok: method === 'OPTIONS' ? res.status < 400 : res.ok && Boolean(json) && !isHtmlLogin,
        redirected: res.redirected,
        contentType: ct.split(';')[0],
        allow: allow || undefined,
        wwwAuth: wwwAuth ? redactError(wwwAuth) : undefined,
        isJson: Boolean(json),
        isHtmlLogin,
        itemCount,
        topLevelKeys,
        sampleItemKeys,
        errorDetail: !res.ok || isHtmlLogin ? redactError(isHtmlLogin ? 'HTML_LOGIN_OR_PAGE' : text) : null,
      };
    } catch (err) {
      return {
        label,
        method,
        path: path.split('?')[0],
        withXsrf: Boolean(useXsrf && xsrfValue),
        status: 0,
        ok: false,
        redirected: false,
        contentType: '',
        isJson: false,
        isHtmlLogin: false,
        itemCount: null,
        topLevelKeys: [],
        sampleItemKeys: [],
        errorDetail: `NETWORK_OR_CORS: ${redactError(err?.message || err)}`,
      };
    }
  };

  // 5. Full IdentityIQ Read-Only Probe Matrix
  const ctx = window.SailPoint?.CONTEXT_PATH || iiqContextPath;
  const probePlan = [
    // UI Internal REST (Cookie + optional X-XSRF-TOKEN)
    ['IIQ UI: accessRequests (no XSRF)', `${ctx}/ui/rest/accessRequests?limit=3`, { useXsrf: false }],
    ['IIQ UI: accessRequests (with XSRF)', `${ctx}/ui/rest/accessRequests?limit=3`, { useXsrf: true }],
    ['IIQ UI: workItems (no XSRF)', `${ctx}/ui/rest/workItems?limit=3`, { useXsrf: false }],
    ['IIQ UI: workItems (with XSRF)', `${ctx}/ui/rest/workItems?limit=3`, { useXsrf: true }],
    ['IIQ UI: requestAccess items', `${ctx}/ui/rest/requestAccess/accessItems?limit=2`, { useXsrf: true }],
    ['IIQ UI: requestAccess identities', `${ctx}/ui/rest/requestAccess/identities?limit=2`, { useXsrf: true }],
    ['IIQ UI: identities', `${ctx}/ui/rest/identities?limit=2`, { useXsrf: true }],
    ['IIQ UI: applications', `${ctx}/ui/rest/applications?limit=2`, { useXsrf: true }],
    ['IIQ UI: managedAttributes (Groups/Entitlements)', `${ctx}/ui/rest/managedAttributes?limit=2`, { useXsrf: true }],
    ['IIQ UI: roles', `${ctx}/ui/rest/roles?limit=2`, { useXsrf: true }],
    ['IIQ UI: quickLinks', `${ctx}/ui/rest/quickLinks`, { useXsrf: true }],
    // Legacy IIQ REST
    ['IIQ Legacy REST: ping', `${ctx}/rest/ping`, { useXsrf: false }],
    ['IIQ Legacy REST: identities', `${ctx}/rest/identities`, { useXsrf: false }],
    ['IIQ Legacy REST: workflows', `${ctx}/rest/workflows`, { useXsrf: false }],
    // SCIM v2 Cookie Boundary Tests (verify whether Cookie is rejected with 401)
    ['IIQ SCIM v2: ServiceProviderConfig', `${ctx}/scim/v2/ServiceProviderConfig`, { useXsrf: false }],
    ['IIQ SCIM v2: ResourceTypes', `${ctx}/scim/v2/ResourceTypes`, { useXsrf: false }],
    ['IIQ SCIM v2: Users (Cookie boundary)', `${ctx}/scim/v2/Users?count=1`, { useXsrf: false }],
    ['IIQ SCIM v2: Entitlements (Cookie boundary)', `${ctx}/scim/v2/Entitlements?count=1`, { useXsrf: false }],
    ['IIQ SCIM v2: Roles (Cookie boundary)', `${ctx}/scim/v2/Roles?count=1`, { useXsrf: false }],
    ['IIQ SCIM v2: LaunchedWorkflows (Cookie boundary)', `${ctx}/scim/v2/LaunchedWorkflows?count=1`, { useXsrf: false }],
    // OAuth2 Token Endpoint Presence
    ['IIQ OAuth2: GET /oauth2/token', `${ctx}/oauth2/token`, { useXsrf: false }],
    ['IIQ OAuth2: OPTIONS /oauth2/token', `${ctx}/oauth2/token`, { method: 'OPTIONS', useXsrf: false }],
  ];

  const results = [];
  for (const [label, path, opts] of probePlan) {
    if (opts.useXsrf && !xsrfValue && label.includes('(with XSRF)')) continue;
    results.push(await safeReq(label, path, opts));
  }

  // 6. Interactive Read-Only Helpers
  window.__probeSailPointPath = async (customPath) => {
    const r = await safeReq('custom', customPath, { useXsrf: Boolean(xsrfValue) });
    console.log('[SailPoint IIQ Custom Path Probe]', r);
    return r;
  };

  // 7. Optional Sanitized Fetch/XHR Network Spy (records header NAMES only, NEVER values)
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
          path: u.pathname.replace(/[a-f0-9]{24,36}/gi, '{id}'),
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
            path: u.pathname.replace(/[a-f0-9]{24,36}/gi, '{id}'),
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
    console.log('%c[Network Capture STARTED] Click Manage Access / Track Requests / Approvals, then call window.__stopNetworkCapture()', 'color:#0369a1;font-weight:bold;');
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
    portal: 'sailpoint-iiq',
    probedAt: new Date().toISOString(),
    env: envInfo,
    domFingerprint,
    observedResources,
    results,
    summary: {
      iiqContextPath: ctx,
      xsrfFound: envInfo.xsrfFound,
      uiRestSucceeded: results.some((r) => /IIQ UI/i.test(r.label) && r.ok),
      legacyRestSucceeded: results.some((r) => /Legacy REST/i.test(r.label) && r.ok),
      scimAcceptedCookie: results.some((r) => /SCIM/i.test(r.label) && r.ok),
      passedEndpoints: results.filter((r) => r.ok).map((r) => `${r.method} ${r.label}`),
      blockedEndpoints: results
        .filter((r) => !r.ok)
        .map((r) => `${r.method} ${r.label} -> HTTP ${r.status} ${r.isHtmlLogin ? '[HTML_LOGIN]' : r.errorDetail || ''}`),
    },
  };

  window.__sailPointProbeReport = report;

  console.group('[SailPoint IIQ Probe] Environment & DOM Fingerprint');
  console.log(envInfo);
  console.log(domFingerprint);
  console.log('Observed API/REST resources called by page:', observedResources);
  console.groupEnd();

  console.group('[SailPoint IIQ Probe] Endpoint & Cookie Boundary Matrix');
  console.table(
    results.map((r) => ({
      method: r.method,
      endpoint: r.label,
      withXsrf: r.withXsrf,
      status: r.status,
      ok: r.ok,
      htmlLogin: r.isHtmlLogin,
      items: r.itemCount,
      error: r.errorDetail || '',
    })),
  );
  console.groupEnd();

  console.log(
    '%c[SailPoint IIQ Probe Done] Run `copy(JSON.stringify(window.__sailPointProbeReport, null, 2))` to copy sanitized report.',
    'color: #0369a1; font-weight: bold;',
  );
})();

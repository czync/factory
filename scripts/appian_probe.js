/**
 * Appian Comprehensive Read-Only Browser Probe
 * Covers: Surface Detection (Sites / Designer / Tempo / Admin), __appianCsrfToken A/B,
 *         Internal REST (Users / Sites / Tasks / Applications / Deployments),
 *         Deployment REST API v2 Cookie Boundary, Web API & OAuth Preflight,
 *         SAIL DOM Fingerprint, Observed APIs, and Optional Sanitized Fetch/XHR Spy.
 *
 * Usage:
 *   1. Open any logged-in Appian page in Chrome/Edge (Sites /suite/sites/...,
 *      Tempo /suite/tempo, or Designer /suite/design / Deployments view).
 *   2. DevTools -> Console -> paste this entire script -> Enter.
 *   3. Copy sanitized JSON report:
 *      `copy(JSON.stringify(window.__appianProbeReport, null, 2))`
 *
 * Optional Read-Only Helpers (after script finishes):
 *   - Test a known Deployment UUID (verifies browser Cookie GET + deployment log):
 *       `await window.__probeAppianDeployment('<deployment-uuid>')`
 *   - Test a known Appian Web API endpoint (verifies Cookie + CSRF + mTLS + OPTIONS):
 *       `await window.__probeAppianWebApi('<webapi-endpoint>')`
 *   - Test any custom path discovered in `observedResources`:
 *       `await window.__probeAppianPath('/suite/rest/a/...')`
 *   - Capture real network calls while opening a Record Action, Task, or Compare & Deploy:
 *       `window.__startNetworkCapture()`  // click around
 *       `copy(JSON.stringify(window.__stopNetworkCapture(), null, 2))`
 *
 * Safety guarantees:
 *   - 100% read-only GET & OPTIONS requests. Never starts processes, approves tasks, or deploys.
 *   - Never prints, stores, or exports Cookie values, CSRF values, API keys, or raw PII.
 */
(async () => {
  const host = location.host;
  const pathname = location.pathname;
  const fullUrl = `${location.pathname}${location.search}${location.hash}`;

  const suitePrefix = /^\/suite\b/i.test(pathname) ? '/suite' : '';

  const detectSurface = () => {
    if (/\/sites\b/i.test(pathname)) return 'Appian Sites';
    if (/\/design\b/i.test(pathname)) return 'Appian Designer';
    if (/\/tempo\b/i.test(pathname)) return 'Appian Tempo';
    if (/\/admin\b/i.test(pathname)) return 'Appian Admin Console';
    return 'Unknown Appian Surface';
  };

  const siteMatch = pathname.match(/\/sites\/([^/?#]+)(?:\/page\/([^/?#]+))?/i);
  const uuidMatch = fullUrl.match(/\b([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\b/i);

  // 1. Parse non-HttpOnly cookies (names only in report; CSRF value held in memory only for header test)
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
  const csrfCookie =
    cookiePairs.find((c) => /^__appianCsrfToken$/i.test(c.name)) ||
    cookiePairs.find((c) => /csrf/i.test(c.name));
  const csrfValue = csrfCookie?.value || null;

  const safeStorageKeys = (store) => {
    try {
      return Object.keys(store || {}).slice(0, 40);
    } catch {
      return ['<blocked>'];
    }
  };

  // 2. DOM / SAIL Fingerprint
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

  // 3. Discover real same-origin Appian endpoints already called by this page (strip IDs & query values)
  const observedResources = Array.from(
    new Set(
      performance
        .getEntriesByType('resource')
        .map((e) => {
          try {
            const u = new URL(e.name, location.origin);
            if (u.origin !== location.origin) return null;
            if (/\.(js|css|png|svg|woff2?|ico|map|gif|jpg|jpeg)$/i.test(u.pathname)) return null;
            if (!/\/(rest|webapi|deployment-management|sail|sites|design|tempo|admin)\b/i.test(u.pathname)) {
              return null;
            }
            const cleanPath = u.pathname
              .replace(/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/gi, '{uuid}')
              .replace(/\/[a-z0-9_-]{20,}(?=\/|$)/gi, '/{id}');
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
    suitePrefix: suitePrefix || '(root)',
    surface: detectSurface(),
    siteSlug: siteMatch ? siteMatch[1] : null,
    pageSlug: siteMatch ? siteMatch[2] || null : null,
    hasUuidInUrl: Boolean(uuidMatch),
    visibleCookieNames,
    csrfCookieFound: Boolean(csrfValue),
    csrfCookieName: csrfCookie?.name || null,
    csrfLength: csrfValue ? csrfValue.length : 0,
    localStorageKeys: safeStorageKeys(window.localStorage),
    sessionStorageKeys: safeStorageKeys(window.sessionStorage),
  };

  const domFingerprint = {
    sailFieldCount: document.querySelectorAll('[class*="FieldLayout"], [class*="Sail"], [class*="DropdownWidget"]').length,
    inputs: document.querySelectorAll('input:not([type="hidden"])').length,
    selects: document.querySelectorAll('select').length,
    comboboxCount: document.querySelectorAll('[role="combobox"], [role="listbox"]').length,
    gridCount: document.querySelectorAll('[role="grid"], table').length,
    iframeCount: document.querySelectorAll('iframe').length,
    shadowRootCount,
    shadowHostTags: Array.from(shadowHostTags).slice(0, 25),
    visibleButtonLabels: Array.from(
      new Set(
        Array.from(document.querySelectorAll('button, [role="button"]'))
          .map((b) => (b.innerText || b.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' '))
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
      .replace(/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/gi, '[UUID]')
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[EMAIL]')
      .slice(0, 200);

  const safeReq = async (label, path, { method = 'GET', useCsrf = false } = {}) => {
    const headers = { Accept: 'application/json' };
    if (useCsrf && csrfValue) {
      headers['X-APPIAN-CSRF-TOKEN'] = decodeURIComponent(csrfValue);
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
          const list = json.data || json.items || json.applications || json.deployments;
          if (Array.isArray(list)) {
            itemCount = list.length;
            if (list[0] && typeof list[0] === 'object') {
              sampleItemKeys = Object.keys(list[0]).slice(0, 16);
            }
          }
        }
      }

      return {
        label,
        method,
        path: path.split('?')[0],
        withCsrfHeader: Boolean(useCsrf && csrfValue),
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
        withCsrfHeader: Boolean(useCsrf && csrfValue),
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

  // 4. Full Read-Only Probe Matrix
  const probePlan = [
    // Session / User / Sites
    ['Internal: current user (no CSRF)', `${suitePrefix}/rest/a/users/latest/current`, { useCsrf: false }],
    ['Internal: current user (with CSRF)', `${suitePrefix}/rest/a/users/latest/current`, { useCsrf: true }],
    ['Internal: sites metadata', `${suitePrefix}/rest/a/sites/latest`, { useCsrf: true }],
    // Business Tasks & Designer Applications
    ['Internal: tasks feed', `${suitePrefix}/rest/a/task/latest/tasks?limit=3`, { useCsrf: true }],
    ['Designer: applications list (no CSRF)', `${suitePrefix}/rest/a/applications/latest/app/all`, { useCsrf: false }],
    ['Designer: applications list (with CSRF)', `${suitePrefix}/rest/a/applications/latest/app/all`, { useCsrf: true }],
    ['Designer: internal deployments list', `${suitePrefix}/rest/a/deployments/latest/deployments`, { useCsrf: true }],
    // Official Deployment REST API v2 Boundary Tests
    ['Deployment API v2: GET /deployments (no CSRF)', `${suitePrefix}/deployment-management/v2/deployments`, { useCsrf: false }],
    ['Deployment API v2: GET /deployments (with CSRF)', `${suitePrefix}/deployment-management/v2/deployments`, { useCsrf: true }],
    ['Deployment API v2: OPTIONS /deployments', `${suitePrefix}/deployment-management/v2/deployments`, { method: 'OPTIONS', useCsrf: false }],
    // Web API & OAuth Presence
    ['Web API base: OPTIONS /webapi/', `${suitePrefix}/webapi/`, { method: 'OPTIONS', useCsrf: false }],
    ['OAuth2: OPTIONS /oauth/token', `${suitePrefix}/oauth/token`, { method: 'OPTIONS', useCsrf: false }],
  ];

  // If URL already contains a Deployment UUID, directly test official GET results + log URLs
  if (uuidMatch) {
    const uuid = encodeURIComponent(uuidMatch[1]);
    probePlan.push(
      ['Deployment API v2: GET current UUID (no CSRF)', `${suitePrefix}/deployment-management/v2/deployments/${uuid}`, { useCsrf: false }],
      ['Deployment API v2: GET current UUID (with CSRF)', `${suitePrefix}/deployment-management/v2/deployments/${uuid}`, { useCsrf: true }],
      ['Deployment API v2: GET current UUID log', `${suitePrefix}/deployment-management/v2/deployments/${uuid}/log`, { useCsrf: true }],
    );
  }

  const results = [];
  for (const [label, path, opts] of probePlan) {
    if (opts.useCsrf && !csrfValue && label.includes('(with CSRF)')) continue;
    results.push(await safeReq(label, path, opts));
  }

  // 5. Interactive Read-Only Helpers
  window.__probeAppianDeployment = async (uuid) => {
    if (!uuid) {
      console.error('Pass a deployment UUID, e.g. await window.__probeAppianDeployment("...")');
      return null;
    }
    const enc = encodeURIComponent(uuid);
    const noCsrf = await safeReq('Deployment GET (no CSRF)', `${suitePrefix}/deployment-management/v2/deployments/${enc}`, { useCsrf: false });
    const withCsrf = csrfValue
      ? await safeReq('Deployment GET (with CSRF)', `${suitePrefix}/deployment-management/v2/deployments/${enc}`, { useCsrf: true })
      : null;
    const logRes = await safeReq('Deployment Log GET', `${suitePrefix}/deployment-management/v2/deployments/${enc}/log`, { useCsrf: Boolean(csrfValue) });
    const rows = [noCsrf, ...(withCsrf ? [withCsrf] : []), logRes];
    console.table(rows);
    return rows;
  };

  window.__probeAppianWebApi = async (endpoint) => {
    if (!endpoint) {
      console.error('Pass a Web API endpoint name, e.g. await window.__probeAppianWebApi("my-status-api")');
      return null;
    }
    const clean = String(endpoint).replace(/^\/+/, '');
    const noCsrf = await safeReq(`WebAPI:${clean} (no CSRF)`, `${suitePrefix}/webapi/${clean}`, { useCsrf: false });
    const withCsrf = csrfValue
      ? await safeReq(`WebAPI:${clean} (with CSRF)`, `${suitePrefix}/webapi/${clean}`, { useCsrf: true })
      : null;
    const optsRes = await safeReq(`WebAPI:${clean} (OPTIONS)`, `${suitePrefix}/webapi/${clean}`, { method: 'OPTIONS', useCsrf: false });
    const rows = [noCsrf, ...(withCsrf ? [withCsrf] : []), optsRes];
    console.table(rows);
    return rows;
  };

  window.__probeAppianPath = async (customPath) => {
    const r = await safeReq('custom', customPath, { useCsrf: Boolean(csrfValue) });
    console.log('[Appian Custom Path Probe]', r);
    return r;
  };

  // 6. Optional Sanitized Fetch/XHR Network Spy (records header NAMES only, NEVER values)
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
          path: u.pathname
            .replace(/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/gi, '{uuid}')
            .replace(/\/[a-z0-9_-]{20,}(?=\/|$)/gi, '/{id}'),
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
            path: u.pathname
              .replace(/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/gi, '{uuid}')
              .replace(/\/[a-z0-9_-]{20,}(?=\/|$)/gi, '/{id}'),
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
    console.log('%c[Network Capture STARTED] Click a Record Action / Task / Compare & Deploy, then call window.__stopNetworkCapture()', 'color:#6d28d9;font-weight:bold;');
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
    portal: 'appian',
    probedAt: new Date().toISOString(),
    env: envInfo,
    domFingerprint,
    observedResources,
    results,
    summary: {
      surface: envInfo.surface,
      csrfCookieFound: envInfo.csrfCookieFound,
      passedEndpoints: results.filter((r) => r.ok).map((r) => `${r.method} ${r.label}`),
      blockedEndpoints: results
        .filter((r) => !r.ok)
        .map((r) => `${r.method} ${r.label} -> HTTP ${r.status} ${r.isHtmlLogin ? '[HTML_LOGIN]' : r.errorDetail || ''}`),
    },
  };

  window.__appianProbeReport = report;

  console.group('[Appian Probe] Environment & DOM Fingerprint');
  console.log(envInfo);
  console.log(domFingerprint);
  console.log('Observed Appian REST/WebAPI resources called by page:', observedResources);
  console.groupEnd();

  console.group('[Appian Probe] Endpoint & Session Matrix');
  console.table(
    results.map((r) => ({
      method: r.method,
      endpoint: r.label,
      withCsrf: r.withCsrfHeader,
      status: r.status,
      ok: r.ok,
      htmlLogin: r.isHtmlLogin,
      items: r.itemCount,
      allow: r.allow || '',
      error: r.errorDetail || '',
    })),
  );
  console.groupEnd();

  console.log(
    '%c[Appian Probe Done] Run `copy(JSON.stringify(window.__appianProbeReport, null, 2))` to copy sanitized report.',
    'color: #6d28d9; font-weight: bold;',
  );
})();

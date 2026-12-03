/**
 * Harness NextGen Execution Evidence Probe (Read-Only, Same-Origin Cookie Auth)
 *
 * Usage:
 *   1. Open any completed (or failed) Harness Pipeline Execution page in Chrome/Edge.
 *   2. Open DevTools -> Console, paste this entire script, and press Enter.
 *   3. Review the printed tables + `window.__harnessProbeReport`.
 *   4. Optional: call `await window.__probeHarnessLog()` to verify log-service retrieval
 *      for the first discovered `logBaseKey`.
 *
 * Safety guarantees:
 *   - 100% read-only GET requests (optional log download helper only runs when explicitly called).
 *   - Uses same-origin browser cookies (`credentials: 'include'`). Never reads or exports cookies/tokens.
 *   - Redacts sensitive-looking keys (password/token/secret/apiKey/auth/credential) from matched snippets.
 */
(async () => {
  const fullUrl = `${location.pathname}${location.search}${location.hash}`;
  const matchSeg = (re) => {
    const m = fullUrl.match(re);
    return m ? decodeURIComponent(m[1]) : null;
  };
  const qp = new URLSearchParams(location.search);

  const ctx = {
    origin: location.origin,
    accountId: matchSeg(/\/account\/([^/?#]+)/) || qp.get('accountIdentifier'),
    orgId: matchSeg(/\/orgs\/([^/?#]+)/) || qp.get('orgIdentifier'),
    projectId: matchSeg(/\/projects\/([^/?#]+)/) || qp.get('projectIdentifier'),
    pipelineId: matchSeg(/\/pipelines\/([^/?#]+)/) || qp.get('pipelineIdentifier'),
    executionId: matchSeg(/\/executions\/([^/?#]+)/) || qp.get('planExecutionId'),
  };

  console.group('[Harness Evidence Probe] Parsed URL Context');
  console.log(ctx);
  if (!ctx.accountId || !ctx.orgId || !ctx.projectId || !ctx.executionId) {
    console.error(
      'Missing required IDs from URL. Please run this on a Harness Execution details page (URL containing /account/.../orgs/.../projects/.../executions/...).',
    );
    console.groupEnd();
    return;
  }
  console.groupEnd();

  const baseQuery = new URLSearchParams({
    accountIdentifier: ctx.accountId,
    orgIdentifier: ctx.orgId,
    projectIdentifier: ctx.projectId,
  });

  const safeGetJson = async (url) => {
    const res = await fetch(url, {
      method: 'GET',
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // Non-JSON response preserved as snippet for diagnostics
    }
    return { ok: res.ok, status: res.status, url, json, textSnippet: text.slice(0, 300) };
  };

  // 1. Fetch root execution graph (try v2 first, then v1 fallback)
  const v2Url = `${ctx.origin}/gateway/pipeline/api/pipelines/execution/v2/${encodeURIComponent(ctx.executionId)}?${baseQuery}&renderFullBottomGraph=true`;
  let rootResp = await safeGetJson(v2Url);
  if (!rootResp.ok) {
    const v1Url = `${ctx.origin}/gateway/pipeline/api/pipelines/execution/${encodeURIComponent(ctx.executionId)}?${baseQuery}&renderFullBottomGraph=true`;
    rootResp = await safeGetJson(v1Url);
  }

  if (!rootResp.ok || !rootResp.json) {
    console.error('[Harness Evidence Probe] Failed to fetch execution graph:', rootResp);
    return;
  }

  const rootData = rootResp.json.data || rootResp.json;
  const mergedNodeMap = {};
  const ingestGraph = (graphObj) => {
    const nm = graphObj?.executionGraph?.nodeMap || graphObj?.nodeMap || {};
    for (const [k, v] of Object.entries(nm)) {
      mergedNodeMap[k] = v;
    }
  };
  ingestGraph(rootData);

  // 2. Discover Stage nodes and expand each stage subgraph (Harness often loads step nodes lazily per stage)
  const layoutNodes = Object.values(rootData?.pipelineExecutionSummary?.layoutNodeMap || {});
  const stageNodeIds = new Set();
  for (const ln of layoutNodes) {
    if (ln?.nodeUuid && (ln.nodeType === 'Stage' || /stage/i.test(ln.nodeGroup || ''))) {
      stageNodeIds.add(ln.nodeUuid);
    }
  }
  for (const [id, node] of Object.entries(mergedNodeMap)) {
    if (node?.stepType === 'Stage' || /stage/i.test(node?.nodeGroup || '') || node?.baseFqn?.startsWith('pipeline.stages.')) {
      if ((node?.baseFqn || '').split('.').length <= 3) {
        stageNodeIds.add(node.uuid || id);
      }
    }
  }

  const stageExpandResults = [];
  for (const stageNodeId of Array.from(stageNodeIds).slice(0, 12)) {
    const stageUrl = `${ctx.origin}/gateway/pipeline/api/pipelines/execution/v2/${encodeURIComponent(ctx.executionId)}?${baseQuery}&stageNodeId=${encodeURIComponent(stageNodeId)}&renderFullBottomGraph=true`;
    const r = await safeGetJson(stageUrl);
    stageExpandResults.push({ stageNodeId, ok: r.ok, status: r.status });
    if (r.ok && r.json) {
      ingestGraph(r.json.data || r.json);
    }
  }

  // 3. Recursive scanner with secret redaction
  const SECRET_KEY_RE = /passw|pwd|secret|token|api[-_]?key|private[-_]?key|credential|auth|bearer|cookie|session/i;
  const ARTIFACT_RE = /artifactory|artifact|sha256|sha-256|digest|image|docker|ecr|registry|checksum|buildnumber|build_number|tag/i;
  const SECURITY_RE = /veracode|black\s*duck|blackduck|black[-_]duck|sto|sast|sca|scan|vuln|critical|high|severity|sonar|trivy|prisma|twistlock|security/i;
  const LOG_KEY_RE = /logbasekey|logkey|logkeys|log_key|log_base_key/i;
  const SHA256_VAL_RE = /\b(?:sha256:)?[a-f0-9]{64}\b/i;

  const sanitizeVal = (key, val) => {
    if (SECRET_KEY_RE.test(String(key))) return '[REDACTED]';
    if (typeof val === 'string') {
      if (/^eyJ[A-Za-z0-9_-]{10,}\./.test(val) || /-----BEGIN/.test(val)) return '[REDACTED]';
      return val.length > 240 ? `${val.slice(0, 240)}...` : val;
    }
    return val;
  };

  const scanObject = (obj, nodeMeta, buckets, path = '', depth = 0) => {
    if (obj == null || depth > 8) return;
    if (Array.isArray(obj)) {
      obj.forEach((item, idx) => scanObject(item, nodeMeta, buckets, `${path}[${idx}]`, depth + 1));
      return;
    }
    if (typeof obj === 'object') {
      for (const [k, v] of Object.entries(obj)) {
        const nextPath = path ? `${path}.${k}` : k;
        if (SECRET_KEY_RE.test(k)) continue;

        if (LOG_KEY_RE.test(k) && v) {
          const vals = Array.isArray(v) ? v : [v];
          for (const lk of vals) {
            if (typeof lk === 'string' && lk.trim()) {
              buckets.logKeys.push({ node: nodeMeta.name, stepType: nodeMeta.stepType, status: nodeMeta.status, path: nextPath, logKey: lk });
            }
          }
        }

        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
          const sv = String(v);
          const safeV = sanitizeVal(k, sv);
          if (SHA256_VAL_RE.test(sv) || ARTIFACT_RE.test(k) || ARTIFACT_RE.test(sv)) {
            buckets.artifactHits.push({
              node: nodeMeta.name,
              stepType: nodeMeta.stepType,
              status: nodeMeta.status,
              path: nextPath,
              value: safeV,
              hasSha256: SHA256_VAL_RE.test(sv),
            });
          }
          if (SECURITY_RE.test(k) || SECURITY_RE.test(sv) || SECURITY_RE.test(nodeMeta.name) || SECURITY_RE.test(nodeMeta.stepType)) {
            if (SECURITY_RE.test(k) || SECURITY_RE.test(sv)) {
              buckets.securityHits.push({
                node: nodeMeta.name,
                stepType: nodeMeta.stepType,
                status: nodeMeta.status,
                path: nextPath,
                value: safeV,
              });
            }
          }
        } else {
          scanObject(v, nodeMeta, buckets, nextPath, depth + 1);
        }
      }
    }
  };

  const buckets = {
    steps: [],
    logKeys: [],
    artifactHits: [],
    securityHits: [],
    approvalNodes: [],
    failureNodes: [],
  };

  for (const [uuid, node] of Object.entries(mergedNodeMap)) {
    const meta = {
      uuid,
      identifier: node?.identifier || '',
      name: node?.name || node?.identifier || uuid,
      stepType: node?.stepType || '',
      status: node?.status || '',
      baseFqn: node?.baseFqn || '',
    };

    const outcomeKeys = node?.outcomes ? Object.keys(node.outcomes) : [];
    const nodeLogKeysBefore = buckets.logKeys.length;
    scanObject(node, meta, buckets);
    const foundLogsOnNode = buckets.logKeys.length - nodeLogKeysBefore;

    const failureMsg =
      node?.failureInfo?.message ||
      node?.failureInfo?.responseMessages?.[0]?.message ||
      '';

    buckets.steps.push({
      name: meta.name,
      identifier: meta.identifier,
      stepType: meta.stepType,
      status: meta.status,
      logKeyCount: foundLogsOnNode,
      outcomeKeys: outcomeKeys.join(', '),
      hasFailure: Boolean(failureMsg),
    });

    if (failureMsg || /FAILED|ERROR/i.test(meta.status)) {
      buckets.failureNodes.push({
        name: meta.name,
        stepType: meta.stepType,
        status: meta.status,
        failureMessage: String(failureMsg).slice(0, 300),
      });
    }

    if (/approval/i.test(meta.stepType) || /approval/i.test(meta.name)) {
      buckets.approvalNodes.push({
        uuid: meta.uuid,
        name: meta.name,
        stepType: meta.stepType,
        status: meta.status,
        outcomes: node?.outcomes || null,
      });
    }
  }

  // Deduplicate log keys
  const uniqueLogKeys = [];
  const seenLk = new Set();
  for (const item of buckets.logKeys) {
    if (!seenLk.has(item.logKey)) {
      seenLk.add(item.logKey);
      uniqueLogKeys.push(item);
    }
  }

  // 4. Optional STO endpoint check (read-only GET; harmless 404/403 if STO module not enabled)
  const stoUrl = `${ctx.origin}/gateway/sto/api/v2/issues?accountId=${encodeURIComponent(ctx.accountId)}&orgId=${encodeURIComponent(ctx.orgId)}&projectId=${encodeURIComponent(ctx.projectId)}&pipelineExecutionId=${encodeURIComponent(ctx.executionId)}&page=0&pageSize=5`;
  const stoResp = await safeGetJson(stoUrl);

  const report = {
    context: ctx,
    summaryMetadata: {
      pipelineName: rootData?.pipelineExecutionSummary?.name,
      status: rootData?.pipelineExecutionSummary?.status,
      runSequence: rootData?.pipelineExecutionSummary?.runSequence,
      moduleInfoKeys: Object.keys(rootData?.pipelineExecutionSummary?.moduleInfo || {}),
    },
    stageExpandResults,
    totals: {
      totalNodes: Object.keys(mergedNodeMap).length,
      uniqueLogKeys: uniqueLogKeys.length,
      artifactHits: buckets.artifactHits.length,
      sha256Hits: buckets.artifactHits.filter((x) => x.hasSha256).length,
      securityHits: buckets.securityHits.length,
      approvalNodes: buckets.approvalNodes.length,
      failureNodes: buckets.failureNodes.length,
      stoEndpointStatus: stoResp.status,
    },
    steps: buckets.steps,
    logKeys: uniqueLogKeys,
    artifactHits: buckets.artifactHits.slice(0, 50),
    securityHits: buckets.securityHits.slice(0, 50),
    approvalNodes: buckets.approvalNodes,
    failureNodes: buckets.failureNodes,
    stoProbe: { ok: stoResp.ok, status: stoResp.status, sample: stoResp.json || stoResp.textSnippet },
  };

  window.__harnessProbeReport = report;

  // 5. Attach on-demand single-step log fetcher helper
  window.__probeHarnessLog = async (targetLogKey = uniqueLogKeys[0]?.logKey) => {
    if (!targetLogKey) {
      console.warn('No logKey discovered in graph. Pass one manually: window.__probeHarnessLog("...")');
      return null;
    }
    const candidates = [
      {
        name: 'blob-get',
        url: `${ctx.origin}/gateway/log-service/blob?accountID=${encodeURIComponent(ctx.accountId)}&key=${encodeURIComponent(targetLogKey)}`,
        method: 'GET',
      },
      {
        name: 'blob-download-post',
        url: `${ctx.origin}/gateway/log-service/blob/download?accountID=${encodeURIComponent(ctx.accountId)}&prefix=${encodeURIComponent(targetLogKey)}`,
        method: 'POST',
      },
    ];
    const results = [];
    for (const c of candidates) {
      const res = await fetch(c.url, {
        method: c.method,
        credentials: 'include',
        headers: c.method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
      });
      const text = await res.text();
      results.push({
        endpoint: c.name,
        status: res.status,
        ok: res.ok,
        contentType: res.headers.get('content-type'),
        preview: text.slice(0, 400),
      });
    }
    console.table(results.map(({ endpoint, status, ok, contentType }) => ({ endpoint, status, ok, contentType })));
    console.log('Full log probe previews:', results);
    return results;
  };

  console.group('[Harness Evidence Probe] Summary Totals');
  console.table([report.totals]);
  console.groupEnd();

  console.group('[Harness Evidence Probe] Nodes / Steps');
  console.table(report.steps);
  console.groupEnd();

  if (uniqueLogKeys.length) {
    console.group('[Harness Evidence Probe] Discovered Log Keys (first 10)');
    console.table(uniqueLogKeys.slice(0, 10));
    console.groupEnd();
  }
  if (buckets.artifactHits.length) {
    console.group('[Harness Evidence Probe] Artifact / Artifactory / SHA256 Hits (first 20)');
    console.table(buckets.artifactHits.slice(0, 20));
    console.groupEnd();
  }
  if (buckets.securityHits.length) {
    console.group('[Harness Evidence Probe] Security Scan Hits (first 20)');
    console.table(buckets.securityHits.slice(0, 20));
    console.groupEnd();
  }
  if (buckets.approvalNodes.length) {
    console.group('[Harness Evidence Probe] Approval Nodes');
    console.table(buckets.approvalNodes.map(({ name, stepType, status }) => ({ name, stepType, status })));
    console.groupEnd();
  }

  console.log(
    'Done! Inspect `window.__harnessProbeReport` (or run `copy(window.__harnessProbeReport)` to copy sanitized JSON). To test log retrieval for a step, run: `await window.__probeHarnessLog()`',
  );
})();

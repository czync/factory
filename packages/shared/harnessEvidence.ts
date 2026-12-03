import type { Approval, HarnessAdapter } from './harnessAdapter.ts';

export interface HarnessExtractionConfig {
  sha256Paths: string[];
  artifactUrlPaths: string[];
  versionPaths: string[];
  approvalSha256Paths: string[];
  failureMessagePaths: string[];
  logKeyPaths: string[];
  scannerPaths: Record<string, string[]>;
  logSha256Pattern?: string;
  snippetLength: number;
}
export const DEFAULT_HARNESS_EXTRACTION_CONFIG: HarnessExtractionConfig = {
  sha256Paths: [
    'outcomes.output.outputVariables.ARTIFACT_SHA256',
    'outcomes.artifacts.primary.digest',
    'outcomes.output.outputVariables.DEPLOYED_ARTIFACT_SHA256',
    'stepParameters.candidateArtifactSha256',
  ],
  artifactUrlPaths: [
    'outcomes.output.outputVariables.ARTIFACT_URL',
    'stepParameters.candidateArtifactUrl',
    'outcomes.artifacts.primary.registry',
  ],
  versionPaths: [
    'outcomes.output.outputVariables.ARTIFACT_VERSION',
    'outcomes.artifacts.primary.tag',
  ],
  failureMessagePaths: ['failureInfo.message'],
  logKeyPaths: ['logBaseKey', 'logKey'],
  approvalSha256Paths: [
    'stepParameters.candidateArtifactSha256',
    'outcomes.approval.candidateArtifactSha256',
  ],
  scannerPaths: {
    Veracode: ['outcomes.output.outputVariables.VERACODE_POLICY_STATUS'],
    BlackDuck: ['outcomes.output.outputVariables.BLACKDUCK_POLICY_STATUS'],
  },
  logSha256Pattern: '\\bsha256:[a-f0-9]{64}\\b',
  snippetLength: 1200,
};

export function verifyPromotionCandidate(
  candidate?: string,
  expected?: string,
): 'MATCH' | 'MISMATCH' | 'MISSING' {
  const normalize = (v?: string) =>
    /^(?:sha256:)?([a-f0-9]{64})$/i.exec(typeof v === 'string' ? v.trim() : '')?.[1]?.toLowerCase();
  const a = normalize(candidate),
    b = normalize(expected);
  return !a || !b ? 'MISSING' : a === b ? 'MATCH' : 'MISMATCH';
}

export function pendingProdCandidate(
  approvals: Approval[],
  executionId: string,
  projectId: string,
  pipelineId?: string,
) {
  const pending = approvals.filter(
    (a) =>
      a.planExecutionId === executionId &&
      a.projectIdentifier === projectId &&
      (!pipelineId || a.pipelineIdentifier === pipelineId) &&
      a.environment === 'prod' &&
      a.status === 'Pending',
  );
  return pending.length === 1 ? pending[0]?.artifactSha256 : undefined;
}

// Export only selected scalar fields. Drop entire credential-bearing lines before truncation.
export async function extractHarnessEvidence(
  adapter: HarnessAdapter,
  executionId: string,
  config: HarnessExtractionConfig = DEFAULT_HARNESS_EXTRACTION_CONFIG,
) {
  function clean(value: string) {
    return value
      .replace(
        /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/g,
        '[REDACTED]',
      )
      .split(/\r?\n/)
      .map((line) =>
        /\b(?:bearer|basic\s+\S+|[\w-]*(?:authorization|cookie|password|passwd|pwd|token|secret|api[_-]?key|access[_-]?key|credential|session[_-]?id)[\w-]*)\b|\b(?:AKIA|ASIA)[A-Z0-9]{16}|\beyJ[\w-]+\.[\w-]+|:\/\/[^/\s]+@|[?&]\w+=|\b(?:gh[pousr]_|github_pat_)/i.test(
          line,
        )
          ? '[REDACTED]'
          : line,
      )
      .join('\n');
  }
  function field(node: unknown, paths: string[]) {
    for (const path of paths) {
      let value = node;
      for (const part of path.split('.')) {
        value =
          value && typeof value === 'object' && Object.hasOwn(value, part)
            ? (value as Record<string, unknown>)[part]
            : undefined;
      }
      if (typeof value === 'string' && value.trim()) return clean(value).slice(0, 2048);
    }
    return undefined;
  }
  const [graph, issues] = await Promise.all([
    adapter.getExecutionGraph(executionId),
    adapter.getStoIssues(executionId),
  ]);
  const failures = [],
    logs = [],
    scans = [],
    approvalCandidates = [];
  let sha256: string | undefined,
    url: string | undefined,
    version: string | undefined,
    logDigest: string | undefined;
  const pattern = config.logSha256Pattern ? new RegExp(config.logSha256Pattern, 'i') : null;
  for (const node of Object.values(graph.executionGraph.nodeMap)) {
    if (node.stepType === 'Stage') continue;
    const step = clean(node.identifier);
    sha256 ??= field(node, config.sha256Paths);
    url ??= field(node, config.artifactUrlPaths);
    version ??= field(node, config.versionPaths);
    if (
      node.stepType === 'HarnessApproval' &&
      node.stepParameters?.targetEnvironment === 'prod' &&
      node.status === 'Paused'
    )
      approvalCandidates.push(field(node, config.approvalSha256Paths));
    for (const [scanner, paths] of Object.entries(config.scannerPaths)) {
      const status = field(node, paths);
      if (status) scans.push({ step, scanner, status });
    }
    const logBaseKey = field(node, config.logKeyPaths);
    let snippet: string | undefined;
    if (logBaseKey && logBaseKey !== '[REDACTED]') {
      try {
        const raw = await adapter.getStepLog(logBaseKey);
        const lines = raw.split(/\r?\n/).map((line) => {
          try {
            const record = JSON.parse(line);
            if (typeof record?.out === 'string') return record.out.trimEnd();
          } catch {
            /* plain text */
          }
          return line;
        });
        const sanitized = clean(lines.join('\n'));
        const hit = pattern?.exec(sanitized);
        logDigest ??= hit?.[1] ?? hit?.[0];
        snippet = sanitized.slice(0, Math.min(4096, Math.max(0, config.snippetLength)));
      } catch {
        snippet = '[log unavailable]';
      }
      logs.push({ step, logBaseKey, snippet });
    }
    if (node.status === 'Failed')
      failures.push({
        step,
        message: field(node, config.failureMessagePaths),
        logBaseKey,
        snippet,
      });
  }
  return {
    executionId: clean(executionId),
    pipelineId: clean(graph.pipelineExecutionSummary.pipelineIdentifier),
    artifact: { url, version, sha256: sha256 ?? logDigest },
    candidateSha256: approvalCandidates.length === 1 ? approvalCandidates[0] : undefined,
    scans,
    issues: issues.map((issue) =>
      Object.fromEntries(
        ['scanner', 'severity', 'title', 'target', 'cve', 'status'].flatMap((k) =>
          typeof issue[k] === 'string' ? [[k, clean(issue[k])]] : [],
        ),
      ),
    ),
    failures,
    logs,
  };
}

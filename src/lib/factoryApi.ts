export interface HealthResponse {
  status: 'ok';
  service: string;
  version: string;
  agentKitVersion: string;
  mcpEndpoint: string;
  mcpTools: number;
}

export type ServerGraphNodeKind =
  | 'app'
  | 'sybase_table'
  | 'target_infra'
  | 'scheduler'
  | 'program'
  | 'procedure'
  | 'view'
  | 'trigger';

export interface ServerGraphNode {
  id: string;
  label: string;
  subtitle: string;
  kind: ServerGraphNodeKind;
  wave: string;
  runtimeReadsPerDay?: number;
}

export interface ServerGraphEdge {
  from: string;
  to: string;
  kind: 'extracted' | 'runtime_audit' | 'blast_radius';
  label: string;
  ops?: string[];
  statementCount?: number;
  evidenceCount?: number;
  evidenceIds?: string[];
  condition?: string;
  resolutionStatus?: 'resolved' | 'candidate' | 'unknown' | 'unverifiable';
}

export interface GraphResponse {
  snapshotId?: string;
  publishedAt?: string;
  source?: 'published_snapshot' | 'reference_fixture';
  nodes: ServerGraphNode[];
  edges: ServerGraphEdge[];
}

export interface ServerFactEvidence {
  id: string;
  from: string;
  to: string;
  op: string;
  filePath: string;
  lineStart: number;
  lineEnd: number;
  byteStart?: number;
  byteEnd?: number;
  sha256?: string;
  copyChain?: Array<{ member: string; filePath?: string; line?: number }>;
  sourceKind: 'build_evidence' | 'static_analysis' | 'runtime_observation' | 'human_review';
  detail?: string;
}

export interface FactEvidenceResponse {
  snapshotId: string;
  publishedAt: string;
  source: 'published_snapshot' | 'reference_fixture';
  total: number;
  items: ServerFactEvidence[];
}

export interface ServerGroundedClaim {
  id: string;
  appId: string;
  summary: string;
  filePath: string;
  line: number;
  sha256?: string;
  sha256Short: string;
  status: 'fresh' | 'stale' | 'fixture' | 'unverified';
  verified?: boolean;
  evidenceSource?: 'local_repo_sha256' | 'reference_fixture' | 'scan_bundle_sha256';
}

export interface WikiIndexResponse {
  publishedWiki?: { markdown: string; commitSha: string; publishedAt: string };
  snapshotId?: string;
  publishedAt?: string;
  source?: 'published_snapshot' | 'reference_fixture';
  appId: string;
  okfVersion: string;
  indexPath: string;
  claimCount: number;
  evidenceMode: 'verified' | 'published_snapshot' | 'reference_fixture';
  claims: ServerGroundedClaim[];
}

export type OnboardingReceiptChannel = 'GHE API' | 'Harness API' | 'Portal Autofill';

export interface ServerOnboardingReceipt {
  id: string;
  appId: string;
  step: string;
  channel: OnboardingReceiptChannel;
  receipt: string;
  mode: 'live' | 'dry-run';
  recordedAt: string;
  clientOperationId?: string;
}

export interface OnboardingReceiptsResponse {
  receipts: ServerOnboardingReceipt[];
}

export interface CreateOnboardingReceiptInput {
  appId: string;
  step: string;
  channel: OnboardingReceiptChannel;
  receipt: string;
  mode?: 'live' | 'dry-run';
}

export interface ServerBatchPrRun {
  id: string;
  recipeId: string;
  repos: string[];
  mode: 'live' | 'dry-run';
  prUrls: string[];
  commitShas?: Record<string, string>;
  createdAt: string;
  clientOperationId?: string;
}

export interface BatchPrRunsResponse {
  runs: ServerBatchPrRun[];
}

export interface CreateBatchPrRunInput {
  recipeId: string;
  repos: string[];
  mode?: 'live' | 'dry-run';
  prUrls?: string[];
}

export const factoryQueryKeys = {
  health: ['health'] as const,
  graph: ['factory', 'graph'] as const,
  wiki: (appId: string) => ['factory', 'wiki', appId] as const,
  evidence: (node: string, snapshotId: string) =>
    ['factory', 'evidence', node, snapshotId] as const,
  onboardingReceipts: (appId?: string) =>
    appId
      ? (['factory', 'onboarding', 'receipts', appId] as const)
      : (['factory', 'onboarding', 'receipts'] as const),
  batchPrRuns: ['factory', 'batch-prs', 'runs'] as const,
};

const REQUEST_TIMEOUT_MS = 2500;

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      ...init,
      headers: {
        Accept: 'application/json',
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...init?.headers,
      },
      signal: init?.signal ?? controller.signal,
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`);
    }

    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.includes('application/json')) {
      throw new Error('Unexpected non-JSON response from factory-server');
    }

    return (await response.json()) as T;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export function fetchHealth(): Promise<HealthResponse> {
  return fetchJson<HealthResponse>('/health');
}

export function fetchGraph(): Promise<GraphResponse> {
  return fetchJson<GraphResponse>('/api/graph');
}

export function fetchGraphImpact(nodeId: string) {
  return fetchJson<{ snapshotId: string; sharedTables: string[]; blastRadiusApps: string[] }>(
    `/api/graph/impact/${encodeURIComponent(nodeId)}`,
  );
}

export function fetchWiki(appId: string): Promise<WikiIndexResponse> {
  return fetchJson<WikiIndexResponse>(`/api/wiki/${encodeURIComponent(appId)}`);
}

export function fetchFactEvidence(params: {
  node?: string;
  offset?: number;
  from?: string;
  to?: string;
  limit?: number;
}): Promise<FactEvidenceResponse> {
  const sp = new URLSearchParams();
  if (params.node) sp.set('node', params.node);
  if (params.offset) sp.set('offset', String(params.offset));
  if (params.from) sp.set('from', params.from);
  if (params.to) sp.set('to', params.to);
  if (params.limit) sp.set('limit', String(params.limit));
  const query = sp.toString() ? `?${sp.toString()}` : '';
  return fetchJson<FactEvidenceResponse>(`/api/facts/evidence${query}`);
}

export function fetchOnboardingReceipts(appId?: string): Promise<OnboardingReceiptsResponse> {
  const query = appId ? `?appId=${encodeURIComponent(appId)}` : '';
  return fetchJson<OnboardingReceiptsResponse>(`/api/onboarding/receipts${query}`);
}

export function postOnboardingReceipt(
  input: CreateOnboardingReceiptInput,
): Promise<ServerOnboardingReceipt> {
  return fetchJson<ServerOnboardingReceipt>('/api/onboarding/receipts', {
    method: 'POST',
    body: JSON.stringify({
      appId: input.appId,
      step: input.step,
      channel: input.channel,
      receipt: input.receipt,
      mode: input.mode ?? 'dry-run',
    }),
  });
}

export function fetchBatchPrRuns(): Promise<BatchPrRunsResponse> {
  return fetchJson<BatchPrRunsResponse>('/api/batch-prs/runs');
}

export function postBatchPrRun(input: CreateBatchPrRunInput): Promise<ServerBatchPrRun> {
  return fetchJson<ServerBatchPrRun>('/api/batch-prs/runs', {
    method: 'POST',
    body: JSON.stringify({
      recipeId: input.recipeId,
      repos: input.repos,
      mode: input.mode ?? 'dry-run',
      prUrls: input.prUrls ?? [],
    }),
  });
}

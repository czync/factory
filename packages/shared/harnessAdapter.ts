import {
  hasPlaintextSecret,
  type HarnessConnectorInput,
  type ConnectorType,
} from './harnessConnectors.ts';
export type { HarnessConnectorInput, ConnectorType } from './harnessConnectors.ts';
import { cookieHeaderHasControlChar } from './harnessCookieAuth.ts';
import type { HarnessScope } from './harnessUrl.ts';

export interface GitPipeline {
  identifier: string;
  name: string;
  gitDetails: {
    repoName: string;
    branchName: string;
    filePath: string;
    connectorRef: string;
    fileStoreType: 'GIT';
  };
}
export interface PipelineInputs {
  branch?: string;
  stageIdentifiers?: string[];
  withMergedPipelineYaml?: boolean;
  notes?: string;
  simulatePollsBeforeComplete?: number;
  simulateFinalStatus?: 'Success' | 'Failed';
  inputSetReferences?: string[];
  runtimeInputs?: Record<string, string>;
  runtimeInputYaml?: string;
}
export interface PlatformPipeline {
  projectId: string;
  pipelineId: string;
}
export interface GraphNode {
  identifier: string;
  stepType: string;
  status: string;
  parentStageUuid?: string;
  failureInfo?: { message?: string };
  logBaseKey?: string;
  outcomes?: Record<string, unknown>;
  stepParameters?: Record<string, unknown>;
}
export interface ExecutionGraph {
  pipelineExecutionSummary: {
    status: string;
    planExecutionId: string;
    projectIdentifier: string;
    orgIdentifier: string;
    pipelineIdentifier: string;
    layoutNodeMap?: Record<string, { nodeType: string; nodeUuid: string }>;
  };
  executionGraph: { nodeMap: Record<string, GraphNode> };
}
export interface Approval {
  planExecutionId: string;
  pipelineIdentifier: string;
  projectIdentifier: string;
  environment: string;
  status: string;
  artifactSha256: string;
}
export interface WritePreview {
  method: 'POST' | 'PUT' | 'GET';
  path: string;
  body: unknown;
}
type Row = Record<string, unknown>;
export interface TemplateResult {
  inputSetTemplateYaml: string;
  availableStages: string[];
  selectedStages: string[];
}
export interface WatchState {
  planExecutionId: string;
  status: string;
  polls: number;
  timedOut: boolean;
  failedStages: string[];
  stageStatuses: Record<string, string>;
  graph: ExecutionGraph;
}
export interface WatchOptions {
  pollIntervalMs?: number;
  maxPolls?: number;
  onUpdate?: (state: WatchState) => void;
  signal?: AbortSignal;
}
export type InterruptType = 'AbortAll' | 'Abort' | 'Pause' | 'Resume';
export interface RetryOptions {
  retryStages?: string[];
  runAllStages?: boolean;
}
export interface ExecutionResult {
  planExecution: { uuid: string; status: string };
}
export interface HarnessConnector extends HarnessConnectorInput {
  connectivityStatus: string;
}
interface ConnectionTest {
  status: string;
}
export interface HarnessAdapter {
  listProjects(): Promise<Row[]>;
  createApiKey(input: {
    identifier: string;
    name: string;
    parentId: string;
    orgIdentifier?: string;
    projectIdentifier?: string;
  }): Promise<Row>;
  createServiceAccountToken(input: {
    identifier: string;
    name: string;
    apikeyId: string;
    parentId: string;
    validFrom: number;
    validTo: number;
    orgIdentifier?: string;
    projectIdentifier?: string;
  }): Promise<string>;
  listConnectors(filterTypes?: ConnectorType[]): Promise<HarnessConnector[]>;
  createConnector(connector: HarnessConnectorInput): Promise<{ connector: HarnessConnector }>;
  updateConnector(connector: HarnessConnectorInput): Promise<{ connector: HarnessConnector }>;
  testConnector(identifier: string): Promise<ConnectionTest>;
  listInputSets(id?: string): Promise<Row[]>;
  getInputSetTemplate(id: string, stageIdentifiers?: string[]): Promise<TemplateResult>;
  mergeInputSets(
    id: string,
    refs: string[],
  ): Promise<{ mergedInputSetYaml: string; inputSetReferences: string[] }>;
  retryExecution(id: string, executionId: string, options?: RetryOptions): Promise<ExecutionResult>;
  interruptExecution(id: string, interruptType?: InterruptType): Promise<Row>;
  watchExecution(id: string, options?: WatchOptions): Promise<WatchState>;
  listPipelines(): Promise<Row[]>;
  importPipelineFromGit(pipeline: GitPipeline): Promise<Row>;
  triggerSelfServiceOnboarding(
    inputs: Record<string, string>,
    platform?: PlatformPipeline,
  ): Promise<ExecutionResult>;
  executePipeline(id: string, inputs: PipelineInputs): Promise<ExecutionResult>;
  getExecutionGraph(id: string): Promise<ExecutionGraph>;
  getStepLog(key: string): Promise<string>;
  getStoIssues(id: string): Promise<Row[]>;
  listApprovals(): Promise<Approval[]>;
}

export type GatewayFetch = (path: string, init: RequestInit) => Promise<Response>;

// Shared by the browser and short-term REST transports.
export class HarnessGateway implements HarnessAdapter {
  private readonly scope: HarnessScope;
  private readonly request: GatewayFetch;
  private readonly confirm?: (preview: WritePreview) => Promise<boolean>;

  constructor(
    scope: HarnessScope,
    request: GatewayFetch,
    confirm?: (preview: WritePreview) => Promise<boolean>,
  ) {
    this.scope = scope;
    this.request = request;
    this.confirm = confirm;
  }

  private path(route: string, params = {}) {
    const { accountId, orgId, projectId } = this.scope;
    return (
      '/gateway/' +
      route +
      '?' +
      new URLSearchParams({
        accountIdentifier: accountId,
        orgIdentifier: orgId,
        projectIdentifier: projectId,
        ...params,
      })
    );
  }
  private checked(response: Response) {
    if (!response.ok)
      throw Object.assign(
        new Error(
          'Harness HTTP ' +
            response.status +
            (response.status === 409 ? ': resource already exists' : ''),
        ),
        { status: response.status },
      );
    return response;
  }
  private async data<T>(url: string, init: RequestInit = {}) {
    return (await this.checked(await this.request(url, init)).json()).data as T;
  }
  private async write<T = Row>(url: string, body: unknown, method: 'POST' | 'PUT' = 'POST') {
    const payload = JSON.stringify(body);
    if (this.confirm && !(await this.confirm({ method, path: url, body: JSON.parse(payload) })))
      throw new Error('Cancelled');
    return this.data<T>(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: payload,
    });
  }
  private execute(id: string, inputs: PipelineInputs, projectIdentifier: string) {
    if (!/^[\w-]+$/.test(id)) throw new Error('Invalid pipeline identifier');
    const useList =
      inputs.inputSetReferences?.length &&
      inputs.runtimeInputYaml === undefined &&
      inputs.runtimeInputs === undefined;
    return this.write<ExecutionResult>(
      this.path('pipeline/api/pipeline/execute/' + id + (useList ? '/inputSetList' : ''), {
        projectIdentifier,
        ...(inputs.branch && { branch: inputs.branch }),
      }),
      inputs,
    );
  }
  async listConnectors(filterTypes: ConnectorType[] = []) {
    type Page = {
      content: { connector: HarnessConnector; status?: { status: string } }[];
      totalPages?: number;
    };
    const rows: HarnessConnector[] = [];
    let legacy = false;
    for (let page = 0; ; page++) {
      let result: Page | undefined;
      if (!legacy) {
        try {
          result = await this.data<Page>(
            this.path('ng/api/connectors/listV2', { pageIndex: page }),
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ filterTypes }),
            },
          );
        } catch (err) {
          if (
            !(err instanceof Error && 'status' in err && (err.status === 404 || err.status === 405))
          )
            throw err;
          legacy = true;
        }
      }
      result ??= await this.data<Page>(this.path('ng/api/connectors', { pageIndex: page }));
      for (const { connector, status } of result.content) {
        if (!filterTypes.length || filterTypes.includes(connector.type))
          rows.push({
            ...connector,
            connectivityStatus: status?.status ?? connector.connectivityStatus,
          });
      }
      if (page + 1 >= (result.totalPages ?? 1)) return rows;
    }
  }
  private async saveConnector(connector: HarnessConnectorInput, method: 'POST' | 'PUT') {
    const input: HarnessConnectorInput = JSON.parse(JSON.stringify(connector));
    if (!input.spec || Array.isArray(input.spec) || typeof input.spec !== 'object')
      throw new Error('Expected a connector spec object');
    if (hasPlaintextSecret(input.spec))
      throw new Error('PLAINTEXT_SECRET_REJECTED: use Harness secret references');
    if (
      (input.projectIdentifier && input.projectIdentifier !== this.scope.projectId) ||
      (input.orgIdentifier && input.orgIdentifier !== this.scope.orgId)
    )
      throw new Error('Unexpected connector scope');
    return this.write<{ connector: HarnessConnector }>(
      this.path('ng/api/connectors'),
      { connector: input },
      method,
    );
  }
  createConnector(connector: HarnessConnectorInput) {
    return this.saveConnector(connector, 'POST');
  }
  updateConnector(connector: HarnessConnectorInput) {
    return this.saveConnector(connector, 'PUT');
  }
  async testConnector(identifier: string) {
    if (!/^[A-Za-z_][A-Za-z0-9_]{1,127}$/.test(identifier))
      throw new Error('Invalid connector identifier');
    try {
      return await this.write<ConnectionTest>(
        this.path('ng/api/connectors/testConnection/' + identifier),
        {},
      );
    } catch (err) {
      if (!(err instanceof Error && 'status' in err && (err.status === 404 || err.status === 405)))
        throw err;
    }
    const path = this.path('ng/api/connectors/' + identifier + '/test-connection');
    if (this.confirm && !(await this.confirm({ method: 'GET', path, body: null })))
      throw new Error('Cancelled');
    return this.data<ConnectionTest>(path);
  }
  async listInputSets(id?: string) {
    return (
      await this.data<{ content: Row[] }>(
        this.path('pipeline/api/inputSets', id ? { pipelineIdentifier: id } : {}),
      )
    ).content;
  }
  getInputSetTemplate(id: string, stageIdentifiers?: string[]) {
    return this.write<TemplateResult>(
      this.path('pipeline/api/inputSets/template', { pipelineIdentifier: id }),
      { stageIdentifiers },
    );
  }
  mergeInputSets(id: string, inputSetIdentifiers: string[]) {
    return this.write<{ mergedInputSetYaml: string; inputSetReferences: string[] }>(
      this.path('pipeline/api/inputSets/merge', { pipelineIdentifier: id }),
      { inputSetIdentifiers },
    );
  }
  retryExecution(id: string, planExecutionId: string, options: RetryOptions = {}) {
    if (!/^[\w-]+$/.test(id)) throw new Error('Invalid pipeline identifier');
    return this.write<ExecutionResult>(
      this.path('pipeline/api/pipeline/execute/retry/' + id, {
        planExecutionId,
        runAllStages: String(options.runAllStages ?? false),
        retryStages: options.retryStages?.join(',') ?? '',
      }),
      {},
    );
  }
  interruptExecution(id: string, interruptType: InterruptType = 'AbortAll') {
    if (!/^[\w-]+$/.test(id)) throw new Error('Invalid execution identifier');
    return this.write(
      this.path('pipeline/api/pipeline/execute/interrupt/' + id, { interruptType }),
      {},
      'PUT',
    );
  }
  async watchExecution(id: string, options: WatchOptions = {}): Promise<WatchState> {
    const { pollIntervalMs = 1000, maxPolls = 300, onUpdate, signal } = options;
    if (
      !Number.isSafeInteger(maxPolls) ||
      maxPolls < 1 ||
      !Number.isSafeInteger(pollIntervalMs) ||
      pollIntervalMs < 0
    )
      throw new Error('Invalid polling limits');
    for (let polls = 1; ; polls++) {
      signal?.throwIfAborted();
      const graph = await this.getExecutionGraph(id);
      signal?.throwIfAborted();
      const status = graph.pipelineExecutionSummary.status;
      const stages = Object.values(graph.executionGraph.nodeMap).filter(
        (n) => n.stepType === 'Stage',
      );
      const done = ['Success', 'Failed', 'Aborted', 'Paused', 'Rejected', 'Expired'].includes(
        status,
      );
      const state = {
        planExecutionId: id,
        status,
        polls,
        timedOut: !done && polls === maxPolls,
        graph,
        failedStages: stages.filter((n) => n.status === 'Failed').map((n) => n.identifier),
        stageStatuses: Object.fromEntries(stages.map((n) => [n.identifier, n.status])),
      };
      onUpdate?.(state);
      if (done || state.timedOut) return state;
      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    }
  }
  async listProjects() {
    const query = new URLSearchParams({ accountIdentifier: this.scope.accountId });
    return (await this.data<{ content: Row[] }>('/gateway/ng/api/projects?' + query)).content;
  }
  createApiKey(input: {
    identifier: string;
    name: string;
    parentId: string;
    orgIdentifier?: string;
    projectIdentifier?: string;
  }) {
    const query = new URLSearchParams({ accountIdentifier: this.scope.accountId });
    return this.write('/gateway/ng/api/apikey?' + query, {
      ...input,
      apikeyType: 'SERVICE_ACCOUNT',
      accountIdentifier: this.scope.accountId,
    });
  }
  async createServiceAccountToken(input: {
    identifier: string;
    name: string;
    apikeyId: string;
    parentId: string;
    validFrom: number;
    validTo: number;
    orgIdentifier?: string;
    projectIdentifier?: string;
  }) {
    const query = new URLSearchParams({ accountIdentifier: this.scope.accountId });
    const data = await this.write('/gateway/ng/api/token?' + query, {
      ...input,
      apikeyType: 'SERVICE_ACCOUNT',
      accountIdentifier: this.scope.accountId,
    });
    return typeof data === 'string' ? data : String(data);
  }
  async listPipelines() {
    return (await this.data<{ content: Row[] }>(this.path('pipeline/api/pipelines/list'))).content;
  }
  importPipelineFromGit(pipeline: GitPipeline) {
    return this.write(this.path('pipeline/api/pipelines/import'), { pipeline });
  }
  triggerSelfServiceOnboarding(
    inputs: Record<string, string>,
    platform = { projectId: 'platform_self_service', pipelineId: 'ss_onboard_app_infra' },
  ) {
    return this.execute(
      platform.pipelineId,
      { runtimeInputs: { ...inputs, targetProjectIdentifier: this.scope.projectId } },
      platform.projectId,
    );
  }
  executePipeline(id: string, inputs: PipelineInputs) {
    return this.execute(id, inputs, this.scope.projectId);
  }
  async getExecutionGraph(id: string) {
    if (!/^[\w-]+$/.test(id)) throw new Error('Invalid execution identifier');
    const route = 'pipeline/api/pipelines/execution/v2/' + id;
    const full = await this.request(this.path(route, { renderFullBottomGraph: 'true' }), {});
    const graph: ExecutionGraph = [400, 422].includes(full.status)
      ? await this.data(this.path(route))
      : (await this.checked(full).json()).data;
    const summary = graph.pipelineExecutionSummary;
    if (
      summary.planExecutionId !== id ||
      summary.projectIdentifier !== this.scope.projectId ||
      summary.orgIdentifier !== this.scope.orgId
    )
      throw new Error('Execution outside requested scope');
    const nodes = graph.executionGraph.nodeMap;
    const stages = new Set(
      Object.entries(nodes)
        .filter(([, n]) => n.stepType === 'Stage')
        .map(([id]) => id),
    );
    for (const stage of Object.values(summary.layoutNodeMap ?? {}))
      if (stage.nodeType === 'Stage') stages.add(stage.nodeUuid);
    const expanded = new Set(Object.values(nodes).map((n) => n.parentStageUuid));
    for (const stageNodeId of stages) {
      if (expanded.has(stageNodeId)) continue;
      const sub = await this.data<ExecutionGraph>(this.path(route, { stageNodeId }));
      Object.assign(nodes, sub.executionGraph.nodeMap);
    }
    return graph;
  }
  async getStepLog(key: string) {
    const raw = await this.request(
      this.path('log-service/blob', { accountID: this.scope.accountId, key }),
      {},
    );
    if (raw.ok) return raw.text();
    if ([401, 403].includes(raw.status)) this.checked(raw);
    const path = this.path('log-service/blob/download', {
      accountID: this.scope.accountId,
      prefix: key,
    });
    if (this.confirm && !(await this.confirm({ path, method: 'POST', body: null })))
      throw new Error('Cancelled');
    const res = this.checked(await this.request(path, { method: 'POST' }));
    const { link } = await res.json();
    if (typeof link !== 'string') throw new Error('Missing log download link');
    return this.checked(await this.request(link, {})).text();
  }
  async getStoIssues(id: string) {
    const res = await this.request(
      this.path('sto/api/v2/issues', {
        accountId: this.scope.accountId,
        orgId: this.scope.orgId,
        projectId: this.scope.projectId,
        pipelineExecutionId: id,
      }),
      {},
    );
    if ([403, 404].includes(res.status)) return [];
    return (await this.checked(res).json()).data.content;
  }
  async listApprovals() {
    return (await this.data<{ content: Approval[] }>(this.path('ng/api/approvals'))).content;
  }
}

export function gatewayUrl(path: string, origin: string) {
  const url = new URL(path, origin);
  if (
    !/^https?:$/.test(url.protocol) ||
    url.origin !== origin ||
    url.username ||
    url.password ||
    !url.pathname.startsWith('/gateway/')
  )
    throw new Error('Refused unsafe Harness gateway URL');
  return url.href;
}

// The preview callback is mandatory for browser writes, including direct adapter use.
export class BrowserSameOriginHarnessAdapter extends HarnessGateway {
  constructor(
    scope: HarnessScope,
    confirm: (preview: WritePreview) => Promise<boolean>,
    origin = location.origin,
    fetcher = fetch,
  ) {
    if (typeof location !== 'undefined' && origin !== location.origin)
      throw new Error('Unexpected Harness origin');
    super(
      scope,
      (path, init) =>
        fetcher(gatewayUrl(path, origin), {
          ...init,
          mode: 'same-origin',
          credentials: 'include',
          redirect: 'error',
        }),
      async (preview) => confirm(preview),
    );
  }
}

// Optional short-term CLI transport. The long-term browser workflow uses ambient SSO.
export class RestTokenHarnessAdapter extends HarnessGateway {
  constructor(scope: HarnessScope, origin: string, token: string, fetcher = fetch) {
    if (!token) throw new Error('Optional REST mode requires HARNESS_API_KEY');
    super(scope, (path, init) => {
      const headers = new Headers(init.headers);
      headers.set('x-api-key', token);
      return fetcher(gatewayUrl(path, origin), {
        ...init,
        headers,
        credentials: 'omit',
        redirect: 'error',
      });
    });
  }
}

// CLI transport for a session token copied once from the browser Cookie header.
// The secret is attached only to this gateway origin and is never logged here.
export class CookieSessionHarnessAdapter extends HarnessGateway {
  constructor(scope: HarnessScope, origin: string, cookieHeader: string, fetcher = fetch) {
    if (!cookieHeader || cookieHeaderHasControlChar(cookieHeader)) {
      throw new Error('Invalid Harness session cookie');
    }
    super(scope, (path, init) => {
      const headers = new Headers(init.headers);
      headers.set('cookie', cookieHeader);
      return fetcher(gatewayUrl(path, origin), {
        ...init,
        headers,
        credentials: 'omit',
        redirect: 'error',
      });
    });
  }
}

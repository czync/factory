import { useEffect, useState } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import {
  ArrowsClockwise,
  CheckCircle,
  Code,
  GitBranch,
  Play,
  ShieldCheck,
  TerminalWindow,
  WarningCircle,
  X,
  XCircle,
} from '@phosphor-icons/react';

export interface HarnessRouteProps {
  accountId: string;
  orgId: string;
  projectId: string;
  pipelineId?: string;
  executionId?: string;
}

interface ProjectItem {
  identifier: string;
  name: string;
  orgIdentifier: string;
  appId: string;
  repoName: string;
  description: string;
}

interface PipelineSummary {
  identifier: string;
  name: string;
  orgIdentifier: string;
  projectIdentifier: string;
  storeType: 'REMOTE' | 'INLINE';
  gitDetails?: {
    connectorRef: string;
    repoName: string;
    branchName: string;
    filePath: string;
  };
  tags?: Record<string, string>;
}

interface InputSetItem {
  identifier: string;
  name: string;
  pipelineIdentifier: string;
  storeType: string;
  gitDetails?: {
    repoName: string;
    branchName: string;
    filePath: string;
  };
  yaml: string;
}

interface ConnectorItem {
  identifier: string;
  name: string;
  type: string;
  connectivityStatus: string;
  description?: string;
}

interface ServiceItem {
  identifier: string;
  name: string;
  storeType: string;
  createdBy: string;
  artifactRegistry: string;
}

interface EnvironmentItem {
  identifier: string;
  name: string;
  type: string;
  storeType: string;
  createdBy: string;
}

interface InfraItem {
  identifier: string;
  name: string;
  environmentRef: string;
  deploymentType: string;
  clusterOrHost: string;
  createdBy: string;
}

interface ExecutionSummaryRow {
  planExecutionId: string;
  pipelineIdentifier: string;
  name: string;
  projectIdentifier: string;
  runSequence: number;
  status: string;
  branch: string;
  startedBy: string;
  startTs: number;
}

interface ExecutionNode {
  uuid: string;
  identifier: string;
  name: string;
  stepType: string;
  nodeGroup?: string;
  status: string;
  baseFqn: string;
  parentStageUuid?: string;
  logBaseKey?: string;
  failureInfo?: { message: string };
  stepParameters?: Record<string, unknown>;
  outcomes?: Record<string, unknown>;
}

interface StoIssueItem {
  id: string;
  scanner: string;
  severity: string;
  title: string;
  target: string;
  cve?: string;
  status: string;
}

interface ApprovalItem {
  approvalId: string;
  planExecutionId: string;
  stageName: string;
  environment: string;
  artifactUrl: string;
  artifactVersion: string;
  artifactSha256: string;
  uatVerifiedSha256: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  approver?: string;
  comment?: string;
  releaseEvidenceId?: string;
  decidedAt?: string;
}

type HarnessSectionTab = 'pipelines' | 'studio' | 'executions' | 'entities';

function statusBadgeStyle(status: string): { bg: string; color: string; border: string } {
  if (/success|approved|pass/i.test(status)) {
    return {
      bg: 'color-mix(in srgb, var(--emerald) 14%, transparent)',
      color: 'var(--emerald)',
      border: 'color-mix(in srgb, var(--emerald) 35%, transparent)',
    };
  }
  if (/fail|reject|error|high|critical/i.test(status)) {
    return {
      bg: 'color-mix(in srgb, var(--rose) 14%, transparent)',
      color: 'var(--rose)',
      border: 'color-mix(in srgb, var(--rose) 35%, transparent)',
    };
  }
  if (/paused|pending|wait|medium/i.test(status)) {
    return {
      bg: 'color-mix(in srgb, var(--amber) 14%, transparent)',
      color: 'var(--amber)',
      border: 'color-mix(in srgb, var(--amber) 35%, transparent)',
    };
  }
  return {
    bg: 'var(--bg-subtle)',
    color: 'var(--text-secondary)',
    border: 'var(--border-hairline)',
  };
}

export function HarnessMockPortal({
  accountId,
  orgId,
  projectId,
  pipelineId,
  executionId,
}: HarnessRouteProps) {
  const navigate = useNavigate();

  const [ssoReady, setSsoReady] = useState(false);
  const [ssoActor, setSsoActor] = useState<string>('');
  const routeKey = `${projectId}:${pipelineId ?? ''}:${executionId ?? ''}`;
  const [tabOverride, setTabOverride] = useState<{
    key: string;
    tab: HarnessSectionTab;
  } | null>(null);
  const defaultTab: HarnessSectionTab = executionId
    ? 'executions'
    : pipelineId
      ? 'studio'
      : 'pipelines';
  const activeTab: HarnessSectionTab =
    tabOverride && tabOverride.key === routeKey ? tabOverride.tab : defaultTab;
  const setActiveTab = (tab: HarnessSectionTab) => setTabOverride({ key: routeKey, tab });

  // Data state
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [pipelines, setPipelines] = useState<PipelineSummary[]>([]);
  const [pipelineDetail, setPipelineDetail] = useState<{
    pipelineId: string;
    yaml: string;
    meta: PipelineSummary | null;
    inputSets: InputSetItem[];
  } | null>(null);
  const [editedYamlOverride, setEditedYamlOverride] = useState<{
    pipelineId: string;
    yaml: string;
  } | null>(null);
  const [connectors, setConnectors] = useState<ConnectorItem[]>([]);
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [environments, setEnvironments] = useState<EnvironmentItem[]>([]);
  const [infrastructures, setInfrastructures] = useState<InfraItem[]>([]);
  const [executions, setExecutions] = useState<ExecutionSummaryRow[]>([]);
  const [executionDetail, setExecutionDetail] = useState<{
    executionId: string;
    status: string;
    nodes: ExecutionNode[];
    stoIssues: StoIssueItem[];
  } | null>(null);
  const [approvals, setApprovals] = useState<ApprovalItem[]>([]);

  const selectedPipelineMeta =
    pipelineId && pipelineDetail?.pipelineId === pipelineId ? pipelineDetail.meta : null;
  const inputSets =
    pipelineId && pipelineDetail?.pipelineId === pipelineId ? pipelineDetail.inputSets : [];
  const selectedPipelineYaml =
    pipelineId && editedYamlOverride?.pipelineId === pipelineId
      ? editedYamlOverride.yaml
      : pipelineId && pipelineDetail?.pipelineId === pipelineId
        ? pipelineDetail.yaml
        : '';
  const executionNodes =
    executionId && executionDetail?.executionId === executionId ? executionDetail.nodes : [];
  const executionStatus =
    executionId && executionDetail?.executionId === executionId ? executionDetail.status : '';
  const stoIssues =
    executionId && executionDetail?.executionId === executionId ? executionDetail.stoIssues : [];

  // Studio Visual / YAML view toggle
  const [editorMode, setEditorMode] = useState<'visual' | 'yaml'>('yaml');

  // Import From Git modal state
  const [importOpen, setImportOpen] = useState(false);
  const [importIdentifier, setImportIdentifier] = useState('custody_recon_cicd');
  const [importName, setImportName] = useState('Custody Recon Build & Release');
  const [importConnector, setImportConnector] = useState('org.github_enterprise_custody');
  const [importRepo, setImportRepo] = useState('custody-org/app-014-custody-recon');
  const [importBranch, setImportBranch] = useState('develop');
  const [importPath, setImportPath] = useState('.harness/custody_recon_cicd.yaml');
  const [importMessage, setImportMessage] = useState<{ ok: boolean; text: string } | null>(null);

  // Run Pipeline modal state
  const [runTarget, setRunTarget] = useState<PipelineSummary | null>(null);
  const [runInputMode, setRunInputMode] = useState<'visual' | 'yaml'>('yaml');
  const [runBranch, setRunBranch] = useState('develop');
  const [runRuntimeYaml, setRunRuntimeYaml] = useState('');
  const [runResult, setRunResult] = useState<{ ok: boolean; text: string; execId?: string } | null>(
    null,
  );

  // Step Log viewer
  const [activeLogKey, setActiveLogKey] = useState<string | null>(null);
  const [activeLogBody, setActiveLogBody] = useState<string>('');

  // Approval decision form
  const [approvalComment, setApprovalComment] = useState('');
  const [approvalEvidenceId, setApprovalEvidenceId] = useState('');
  const [approvalBanner, setApprovalBanner] = useState<{ ok: boolean; text: string } | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  // Mirror real Harness browser quirk: window.monaco exists with empty getModels()
  useEffect(() => {
    const win = window as unknown as {
      monaco?: { editor?: { getModels?: () => unknown[] } };
    };
    if (!win.monaco) {
      win.monaco = { editor: { getModels: () => [] } };
    }
  }, []);

  // Step 1: Bootstrap HttpOnly SSO Cookie automatically on visit
  useEffect(() => {
    let active = true;
    void fetch('/gateway/auth/login', { method: 'POST', credentials: 'include' })
      .then((r) => r.json())
      .then((res: { data?: { actor?: string } }) => {
        if (!active) return;
        setSsoActor(res.data?.actor ?? 'alex.chen@corp.internal');
        setSsoReady(true);
      })
      .catch(() => {
        if (active) setSsoReady(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const baseQuery = `accountIdentifier=${encodeURIComponent(accountId)}&orgIdentifier=${encodeURIComponent(orgId)}&projectIdentifier=${encodeURIComponent(projectId)}`;

  // Step 2: Load project catalog, pipelines, entities, summaries, approvals
  useEffect(() => {
    if (!ssoReady) return;
    let active = true;
    void Promise.all([
      fetch(`/gateway/ng/api/projects?accountIdentifier=${encodeURIComponent(accountId)}`, {
        credentials: 'include',
      }),
      fetch(`/gateway/pipeline/api/pipelines/list?${baseQuery}`, { credentials: 'include' }),
      fetch(`/gateway/ng/api/connectors?${baseQuery}`, { credentials: 'include' }),
      fetch(`/gateway/ng/api/services?${baseQuery}`, { credentials: 'include' }),
      fetch(`/gateway/ng/api/environments?${baseQuery}`, { credentials: 'include' }),
      fetch(`/gateway/ng/api/infrastructures?${baseQuery}`, { credentials: 'include' }),
      fetch(`/gateway/pipeline/api/pipelines/execution/summary?${baseQuery}`, {
        method: 'POST',
        credentials: 'include',
      }),
      fetch(`/gateway/ng/api/approvals?${baseQuery}`, { credentials: 'include' }),
    ]).then(async ([projRes, pipeRes, connRes, svcRes, envRes, infraRes, sumRes, apprRes]) => {
      if (!active) return;
      if (projRes.ok) {
        const d = (await projRes.json()) as { data?: { content?: Array<{ project: ProjectItem }> } };
        if (active) setProjects((d.data?.content ?? []).map((x) => x.project));
      }
      if (pipeRes.ok) {
        const d = (await pipeRes.json()) as { data?: { content?: PipelineSummary[] } };
        if (active) setPipelines(d.data?.content ?? []);
      }
      if (connRes.ok) {
        const d = (await connRes.json()) as {
          data?: { content?: Array<{ connector: ConnectorItem }> };
        };
        if (active) setConnectors((d.data?.content ?? []).map((x) => x.connector));
      }
      if (svcRes.ok) {
        const d = (await svcRes.json()) as { data?: { content?: Array<{ service: ServiceItem }> } };
        if (active) setServices((d.data?.content ?? []).map((x) => x.service));
      }
      if (envRes.ok) {
        const d = (await envRes.json()) as {
          data?: { content?: Array<{ environment: EnvironmentItem }> };
        };
        if (active) setEnvironments((d.data?.content ?? []).map((x) => x.environment));
      }
      if (infraRes.ok) {
        const d = (await infraRes.json()) as {
          data?: { content?: Array<{ infrastructure: InfraItem }> };
        };
        if (active) setInfrastructures((d.data?.content ?? []).map((x) => x.infrastructure));
      }
      if (sumRes.ok) {
        const d = (await sumRes.json()) as { data?: { content?: ExecutionSummaryRow[] } };
        if (active) setExecutions(d.data?.content ?? []);
      }
      if (apprRes.ok) {
        const d = (await apprRes.json()) as { data?: { content?: ApprovalItem[] } };
        if (active) setApprovals(d.data?.content ?? []);
      }
    });
    return () => {
      active = false;
    };
  }, [ssoReady, accountId, baseQuery, refreshTick]);

  // Step 3: Load selected pipeline YAML + GitHub Input Sets
  useEffect(() => {
    if (!ssoReady || !pipelineId) return;
    let active = true;
    void Promise.all([
      fetch(
        `/gateway/pipeline/api/pipelines/${encodeURIComponent(pipelineId)}?${baseQuery}`,
        { credentials: 'include' },
      ),
      fetch(
        `/gateway/pipeline/api/inputSets?${baseQuery}&pipelineIdentifier=${encodeURIComponent(pipelineId)}`,
        { credentials: 'include' },
      ),
    ]).then(async ([pRes, isRes]) => {
      if (!active) return;
      let yaml = '';
      let meta: PipelineSummary | null = null;
      let loadedInputSets: InputSetItem[] = [];
      if (pRes.ok) {
        const d = (await pRes.json()) as {
          data?: { yamlPipeline?: string; pipelineData?: PipelineSummary };
        };
        yaml = d.data?.yamlPipeline ?? '';
        meta = d.data?.pipelineData ?? null;
      }
      if (isRes.ok) {
        const d = (await isRes.json()) as { data?: { content?: InputSetItem[] } };
        loadedInputSets = d.data?.content ?? [];
      }
      if (active) {
        setPipelineDetail({ pipelineId, yaml, meta, inputSets: loadedInputSets });
      }
    });
    return () => {
      active = false;
    };
  }, [ssoReady, pipelineId, baseQuery, refreshTick]);

  // Step 4: Load L2 Execution Graph + L3 STO issues when an executionId is in URL
  useEffect(() => {
    if (!ssoReady || !executionId) return;
    let active = true;
    void Promise.all([
      fetch(
        `/gateway/pipeline/api/pipelines/execution/v2/${encodeURIComponent(executionId)}?${baseQuery}&renderFullBottomGraph=true`,
        { credentials: 'include' },
      ),
      fetch(
        `/gateway/sto/api/v2/issues?accountId=${encodeURIComponent(accountId)}&orgId=${encodeURIComponent(orgId)}&projectId=${encodeURIComponent(projectId)}&pipelineExecutionId=${encodeURIComponent(executionId)}`,
        { credentials: 'include' },
      ),
    ]).then(async ([exRes, stoRes]) => {
      if (!active) return;
      let status = '';
      let nodes: ExecutionNode[] = [];
      let issues: StoIssueItem[] = [];
      if (exRes.ok) {
        const d = (await exRes.json()) as {
          data?: {
            pipelineExecutionSummary?: { status?: string };
            executionGraph?: { nodeMap?: Record<string, ExecutionNode> };
          };
        };
        status = d.data?.pipelineExecutionSummary?.status ?? '';
        nodes = Object.values(d.data?.executionGraph?.nodeMap ?? {});
      }
      if (stoRes.ok) {
        const d = (await stoRes.json()) as { data?: { content?: StoIssueItem[] } };
        issues = d.data?.content ?? [];
      }
      if (active) {
        setExecutionDetail({ executionId, status, nodes, stoIssues: issues });
      }
    });
    return () => {
      active = false;
    };
  }, [ssoReady, executionId, accountId, orgId, projectId, baseQuery, refreshTick]);

  const handleProjectSwitch = (nextProjectId: string) => {
    setActiveLogKey(null);
    setActiveLogBody('');
    setApprovalBanner(null);
    void navigate({
      to: '/ng/account/$accountId/module/cd/orgs/$orgId/projects/$projectId/pipelines',
      params: { accountId, orgId, projectId: nextProjectId },
    });
  };

  const openRunModal = (pipe: PipelineSummary) => {
    setRunTarget(pipe);
    setRunResult(null);
    setRunInputMode('yaml');
    if (pipe.identifier === 'ss_onboard_app_infra') {
      setRunBranch('main');
      setRunRuntimeYaml(
        [
          'targetProjectIdentifier: app_014_custody_recon',
          'appId: APP-014',
          'serviceIdentifier: svc_app_014',
          'deploymentType: ECS',
          'environments: dev,uat,prod',
        ].join('\n'),
      );
    } else {
      setRunBranch(pipe.gitDetails?.branchName || 'develop');
      setRunRuntimeYaml(
        [
          `branch: ${pipe.gitDetails?.branchName || 'develop'}`,
          `pipelineIdentifier: ${pipe.identifier}`,
          `releaseEvidenceId: EVID-${projectId.toUpperCase()}-001`,
        ].join('\n'),
      );
    }
  };

  const handleImportFromGit = async (e: React.FormEvent) => {
    e.preventDefault();
    setImportMessage(null);
    const res = await fetch(`/gateway/pipeline/api/pipelines/import?${baseQuery}`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pipeline: {
          identifier: importIdentifier,
          name: importName,
          orgIdentifier: orgId,
          projectIdentifier: projectId,
          gitDetails: {
            connectorRef: importConnector,
            repoName: importRepo,
            branchName: importBranch,
            filePath: importPath,
            fileStoreType: 'GIT',
          },
        },
      }),
    });
    const data = (await res.json()) as { status?: string; message?: string; data?: { identifier?: string } };
    if (!res.ok) {
      setImportMessage({ ok: false, text: data.message ?? `HTTP ${res.status}` });
      return;
    }
    setImportMessage({
      ok: true,
      text: `Imported remote Git pipeline "${data.data?.identifier ?? importIdentifier}" into ${projectId}.`,
    });
    setRefreshTick((t) => t + 1);
  };

  const handleExecutePipeline = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!runTarget) return;
    setRunResult(null);
    const targetQuery = `accountIdentifier=${encodeURIComponent(accountId)}&orgIdentifier=${encodeURIComponent(orgId)}&projectIdentifier=${encodeURIComponent(runTarget.projectIdentifier)}`;
    const res = await fetch(
      `/gateway/pipeline/api/pipeline/execute/${encodeURIComponent(runTarget.identifier)}?${targetQuery}`,
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          branch: runBranch,
          runtimeInputYaml: runRuntimeYaml,
        }),
      },
    );
    const data = (await res.json()) as {
      message?: string;
      data?: { planExecution?: { uuid?: string } };
    };
    if (!res.ok) {
      setRunResult({ ok: false, text: data.message ?? `HTTP ${res.status}` });
      return;
    }
    const execId = data.data?.planExecution?.uuid;
    setRunResult({
      ok: true,
      text: `Pipeline triggered successfully. planExecutionId=${execId ?? 'unknown'}`,
      execId,
    });
    setRefreshTick((t) => t + 1);
  };

  const handleViewStepLog = async (logBaseKey: string) => {
    setActiveLogKey(logBaseKey);
    setActiveLogBody('Loading log blob...');
    const res = await fetch(
      `/gateway/log-service/blob?accountID=${encodeURIComponent(accountId)}&key=${encodeURIComponent(logBaseKey)}`,
      { credentials: 'include' },
    );
    const text = await res.text();
    setActiveLogBody(res.ok ? text : `HTTP ${res.status}: ${text}`);
  };

  const handleApprovalDecision = async (approval: ApprovalItem, action: 'Approve' | 'Reject') => {
    setApprovalBanner(null);
    const res = await fetch(
      `/gateway/ng/api/approvals/approval-instance/${encodeURIComponent(approval.approvalId)}?${baseQuery}`,
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          comments: approvalComment,
          releaseEvidenceId: approvalEvidenceId || undefined,
        }),
      },
    );
    const data = (await res.json()) as { message?: string; data?: { status?: string } };
    if (!res.ok) {
      setApprovalBanner({ ok: false, text: data.message ?? `HTTP ${res.status}` });
      return;
    }
    setApprovalBanner({
      ok: true,
      text: `Approval ${approval.approvalId} marked as ${data.data?.status ?? action}.`,
    });
    setRefreshTick((t) => t + 1);
  };

  const handleResetMock = async () => {
    await fetch('/gateway/mock-admin/reset', { method: 'POST', credentials: 'include' });
    setActiveLogKey(null);
    setActiveLogBody('');
    setApprovalBanner(null);
    setImportMessage(null);
    setRunResult(null);
    setRefreshTick((t) => t + 1);
  };

  const currentProject = projects.find((p) => p.identifier === projectId);
  const activeExecutionApproval = approvals.find((a) => a.planExecutionId === executionId);

  return (
    <div
      className="min-h-screen flex flex-col"
      style={{ background: 'var(--bg-canvas)', color: 'var(--text-primary)' }}
      data-testid="mock-harness-portal"
    >
      {/* Top Harness NextGen Navigation Bar */}
      <header
        className="flex flex-wrap items-center justify-between gap-3 px-5 py-3"
        style={{
          background: 'var(--bg-surface)',
          borderBottom: '1px solid var(--border-hairline)',
        }}
      >
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <span
              className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] font-mono text-[13px] font-bold"
              style={{ background: 'var(--accent)', color: 'var(--bg-surface)' }}
            >
              H
            </span>
            <span className="text-[14px] font-bold tracking-tight">Harness NextGen Sandbox</span>
          </div>

          <span className="text-[12px] font-mono" style={{ color: 'var(--text-tertiary)' }}>
            / {accountId} / {orgId} /
          </span>

          <label className="flex items-center gap-1.5 text-[12px]">
            <span style={{ color: 'var(--text-secondary)' }}>Project:</span>
            <select
              aria-label="Harness Project Selector"
              data-testid="harness-project-select"
              value={projectId}
              onChange={(e) => handleProjectSwitch(e.target.value)}
              className="rounded-[6px] px-2 py-1 text-[12px] font-mono"
              style={{
                background: 'var(--bg-subtle)',
                border: '1px solid var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            >
              {(projects.length > 0
                ? projects
                : [{ identifier: projectId, name: projectId, orgIdentifier: orgId, appId: projectId, repoName: '', description: '' }]
              ).map((p) => (
                <option key={p.identifier} value={p.identifier}>
                  {p.name} ({p.identifier})
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          <span
            data-testid="harness-sso-status"
            className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-mono"
            style={{
              background: ssoReady
                ? 'color-mix(in srgb, var(--emerald) 14%, transparent)'
                : 'var(--bg-subtle)',
              color: ssoReady ? 'var(--emerald)' : 'var(--text-secondary)',
              border: '1px solid var(--border-hairline)',
            }}
          >
            <ShieldCheck size={14} />
            {ssoReady ? `SSO Cookie · ${ssoActor}` : 'Initializing SSO...'}
          </span>

          <button
            type="button"
            onClick={() => void handleResetMock()}
            data-testid="harness-reset-btn"
            className="btn-secondary h-7 px-2.5 text-[12px]"
          >
            <ArrowsClockwise size={13} />
            <span>Reset State</span>
          </button>

          <Link
            to="/mock-portals/servicenow"
            className="btn-secondary h-7 px-2.5 text-[12px] no-underline"
          >
            Other Mock Portals
          </Link>
        </div>
      </header>

      {/* Module Sub-Navigation */}
      <div
        className="flex flex-wrap items-center justify-between gap-3 px-5"
        style={{
          background: 'var(--bg-surface)',
          borderBottom: '1px solid var(--border-hairline)',
        }}
      >
        <nav className="flex items-center gap-5" aria-label="Harness module tabs">
          {(
            [
              { id: 'pipelines', label: `Pipelines (${pipelines.length})` },
              { id: 'studio', label: 'Pipeline Studio (Visual / YAML)' },
              { id: 'executions', label: `Executions (${executions.length})` },
              {
                id: 'entities',
                label: `Connectors / Services / Envs / Infra (${connectors.length}/${services.length}/${environments.length}/${infrastructures.length})`,
              },
            ] as const
          ).map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                data-testid={`harness-tab-${tab.id}`}
                onClick={() => setActiveTab(tab.id)}
                className="py-2.5 text-[13px] font-medium border-b-2 transition-colors"
                style={{
                  borderColor: active ? 'var(--accent)' : 'transparent',
                  color: active ? 'var(--accent)' : 'var(--text-secondary)',
                  background: 'transparent',
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-2 py-2">
          <button
            type="button"
            data-testid="harness-open-self-service-btn"
            onClick={() => handleProjectSwitch('platform_self_service')}
            className="btn-secondary h-7 px-2.5 text-[12px]"
          >
            <Play size={13} />
            <span>Self-Service Onboarding Pipeline</span>
          </button>
          <button
            type="button"
            data-testid="harness-import-from-git-btn"
            onClick={() => {
              setImportMessage(null);
              if (currentProject?.repoName) {
                setImportRepo(currentProject.repoName);
              }
              setImportOpen(true);
            }}
            className="btn-primary h-7 px-3 text-[12px]"
          >
            <GitBranch size={13} />
            <span>Import From Git</span>
          </button>
        </div>
      </div>

      {/* Main Content */}
      <main className="flex-1 max-w-[1280px] w-full mx-auto p-5 flex flex-col gap-4">
        {/* Route & Gateway Diagnostics Strip */}
        <div
          className="rounded-[10px] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[12px] font-mono"
          style={{
            background: 'var(--bg-surface)',
            border: '1px solid var(--border-hairline)',
            color: 'var(--text-secondary)',
          }}
        >
          <span>
            Gateway: <strong>/gateway/pipeline/api/</strong> · Auth: Same-Origin HttpOnly Cookie (no
            extra headers)
          </span>
          <span>
            App: <strong>{currentProject?.appId ?? projectId}</strong> · Git Repo:{' '}
            <strong>{currentProject?.repoName ?? 'n/a'}</strong>
          </span>
        </div>

        {/* TAB 1: PIPELINES LIST */}
        {activeTab === 'pipelines' && (
          <section
            className="rounded-[12px] p-5 flex flex-col gap-4"
            style={{
              background: 'var(--bg-surface)',
              border: '1px solid var(--border-hairline)',
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-[16px] font-bold m-0">Pipelines in {projectId}</h2>
                <p className="text-[12.5px] mt-1 mb-0" style={{ color: 'var(--text-secondary)' }}>
                  Templates, Pipeline YAML, and Input Sets live in GitHub (Git Experience). New
                  pipelines require one-time <strong>Import From Git</strong>.
                </p>
              </div>
            </div>

            {pipelines.length === 0 ? (
              <div
                className="rounded-[8px] p-6 text-center text-[13px]"
                style={{
                  background: 'var(--bg-subtle)',
                  border: '1px dashed var(--border-strong)',
                  color: 'var(--text-secondary)',
                }}
              >
                No pipelines imported yet in <code>{projectId}</code>. Click{' '}
                <strong>Import From Git</strong> above (or call{' '}
                <code>POST /gateway/pipeline/api/pipelines/import</code>) to register a GitHub YAML
                pipeline.
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {pipelines.map((pipe) => (
                  <div
                    key={pipe.identifier}
                    data-testid={`harness-pipeline-row-${pipe.identifier}`}
                    className="rounded-[10px] p-4 flex flex-wrap items-center justify-between gap-3"
                    style={{
                      background: 'var(--bg-subtle)',
                      border: '1px solid var(--border-hairline)',
                    }}
                  >
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center gap-2">
                        <span className="text-[14px] font-semibold">{pipe.name}</span>
                        <span
                          className="rounded px-1.5 py-0.5 text-[11px] font-mono"
                          style={{
                            background: 'var(--accent-soft)',
                            color: 'var(--accent)',
                          }}
                        >
                          {pipe.storeType}
                        </span>
                      </div>
                      <div className="text-[12px] font-mono" style={{ color: 'var(--text-secondary)' }}>
                        id: {pipe.identifier}
                        {pipe.gitDetails
                          ? ` · ${pipe.gitDetails.repoName} @ ${pipe.gitDetails.branchName} (${pipe.gitDetails.filePath})`
                          : ''}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        data-testid={`open-studio-${pipe.identifier}`}
                        onClick={() => {
                          setActiveTab('studio');
                          void navigate({
                            to: '/ng/account/$accountId/module/cd/orgs/$orgId/projects/$projectId/pipelines/$pipelineId',
                            params: { accountId, orgId, projectId, pipelineId: pipe.identifier },
                          });
                        }}
                        className="btn-secondary h-8 px-3 text-[12px]"
                      >
                        <Code size={14} />
                        <span>Studio (Visual / YAML)</span>
                      </button>

                      <button
                        type="button"
                        data-testid={`run-pipeline-${pipe.identifier}`}
                        onClick={() => openRunModal(pipe)}
                        className="btn-primary h-8 px-3 text-[12px]"
                      >
                        <Play size={14} />
                        <span>Run</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* TAB 2: PIPELINE STUDIO (Visual / YAML Toggle + 2 Monaco Editor DOM nodes) */}
        {activeTab === 'studio' && (
          <section
            className="rounded-[12px] p-5 flex flex-col gap-4"
            style={{
              background: 'var(--bg-surface)',
              border: '1px solid var(--border-hairline)',
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-[16px] font-bold m-0">
                  Pipeline Studio: {selectedPipelineMeta?.name ?? pipelineId ?? 'Select a pipeline'}
                </h2>
                <p className="text-[12px] font-mono mt-1 mb-0" style={{ color: 'var(--text-secondary)' }}>
                  {selectedPipelineMeta?.gitDetails
                    ? `GitHub Source: ${selectedPipelineMeta.gitDetails.repoName}/${selectedPipelineMeta.gitDetails.filePath} (${selectedPipelineMeta.gitDetails.branchName})`
                    : 'Open a pipeline from the Pipelines tab to inspect its YAML & Input Sets.'}
                </p>
              </div>

              <div className="flex items-center gap-2">
                <div
                  className="inline-flex rounded-[8px] p-0.5"
                  style={{
                    background: 'var(--bg-subtle)',
                    border: '1px solid var(--border-hairline)',
                  }}
                >
                  <button
                    type="button"
                    data-testid="harness-mode-visual"
                    onClick={() => setEditorMode('visual')}
                    className="px-3 py-1 text-[12px] font-medium rounded-[6px]"
                    style={{
                      background: editorMode === 'visual' ? 'var(--bg-surface)' : 'transparent',
                      color: editorMode === 'visual' ? 'var(--accent)' : 'var(--text-secondary)',
                    }}
                  >
                    Visual
                  </button>
                  <button
                    type="button"
                    data-testid="harness-mode-yaml"
                    onClick={() => setEditorMode('yaml')}
                    className="px-3 py-1 text-[12px] font-medium rounded-[6px]"
                    style={{
                      background: editorMode === 'yaml' ? 'var(--bg-surface)' : 'transparent',
                      color: editorMode === 'yaml' ? 'var(--accent)' : 'var(--text-secondary)',
                    }}
                  >
                    YAML
                  </button>
                </div>

                {selectedPipelineMeta && (
                  <button
                    type="button"
                    onClick={() => openRunModal(selectedPipelineMeta)}
                    className="btn-primary h-8 px-3 text-[12px]"
                  >
                    <Play size={14} />
                    <span>Run Pipeline</span>
                  </button>
                )}
              </div>
            </div>

            {editorMode === 'visual' ? (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {[
                  {
                    stage: 'Stage 1 · CI',
                    title: 'Build, Artifactory & Security Scan',
                    steps: ['artifactory_publish', 'veracode_sast', 'blackduck_sca'],
                  },
                  {
                    stage: 'Stage 2 · CD',
                    title: 'Deploy UAT & WP-00 Dual-Run',
                    steps: ['ecs_rolling_deploy', 'wp00_diff_verify'],
                  },
                  {
                    stage: 'Stage 3 · Approval',
                    title: 'PROD Manual Approval Gate',
                    steps: ['cab_prod_approval (HarnessApproval)'],
                  },
                ].map((st) => (
                  <div
                    key={st.stage}
                    className="rounded-[10px] p-4 flex flex-col gap-2"
                    style={{
                      background: 'var(--bg-subtle)',
                      border: '1px solid var(--border-hairline)',
                    }}
                  >
                    <span className="text-[11px] font-mono" style={{ color: 'var(--accent)' }}>
                      {st.stage}
                    </span>
                    <strong className="text-[13.5px]">{st.title}</strong>
                    <ul className="m-0 pl-4 text-[12px] font-mono" style={{ color: 'var(--text-secondary)' }}>
                      {st.steps.map((s) => (
                        <li key={s}>{s}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                {/* Primary Monaco-like DOM container (.monaco-editor #1) */}
                <div className="lg:col-span-2 flex flex-col gap-1.5">
                  <span className="text-[12px] font-semibold">
                    Pipeline YAML (`.monaco-editor` — bundled, `window.monaco.editor.getModels()` is
                    empty)
                  </span>
                  <div
                    className="monaco-editor rounded-[8px] overflow-hidden"
                    data-testid="harness-monaco-primary"
                    style={{
                      background: 'var(--bg-subtle)',
                      border: '1px solid var(--border-strong)',
                    }}
                  >
                    <textarea
                      aria-label="Harness Pipeline YAML Editor"
                      className="inputarea w-full min-h-[340px] p-3 font-mono text-[12px] leading-relaxed resize-y"
                      style={{
                        background: 'transparent',
                        color: 'var(--text-primary)',
                        border: 'none',
                        outline: 'none',
                      }}
                      value={selectedPipelineYaml}
                      onChange={(e) => {
                        if (pipelineId) {
                          setEditedYamlOverride({ pipelineId, yaml: e.target.value });
                        }
                      }}
                    />
                  </div>
                </div>

                {/* Secondary Monaco-like DOM container (.monaco-editor #2: Input Set preview) */}
                <div className="flex flex-col gap-1.5">
                  <span className="text-[12px] font-semibold">
                    GitHub Input Sets ({inputSets.length})
                  </span>
                  <div
                    className="monaco-editor rounded-[8px] overflow-hidden"
                    data-testid="harness-monaco-inputset"
                    style={{
                      background: 'var(--bg-subtle)',
                      border: '1px solid var(--border-hairline)',
                    }}
                  >
                    <textarea
                      aria-label="Harness Input Set YAML Preview"
                      readOnly
                      className="inputarea w-full min-h-[340px] p-3 font-mono text-[11.5px] leading-relaxed"
                      style={{
                        background: 'transparent',
                        color: 'var(--text-secondary)',
                        border: 'none',
                        outline: 'none',
                      }}
                      value={
                        inputSets.length > 0
                          ? inputSets
                              .map((is) => `# ${is.name} (${is.gitDetails?.filePath ?? ''})\n${is.yaml}`)
                              .join('\n---\n')
                          : '# No GitHub Input Sets registered for this pipeline.'
                      }
                    />
                  </div>
                </div>
              </div>
            )}
          </section>
        )}

        {/* TAB 3: EXECUTIONS (L1 Summary + L2 Graph + L3 Log Blob + STO + Approval) */}
        {activeTab === 'executions' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Left column: L1 Summary List */}
            <section
              className="lg:col-span-4 rounded-[12px] p-4 flex flex-col gap-3"
              style={{
                background: 'var(--bg-surface)',
                border: '1px solid var(--border-hairline)',
              }}
            >
              <div>
                <h2 className="text-[14.5px] font-bold m-0">Execution History (L1 Summary)</h2>
                <p className="text-[11.5px] mt-1 mb-0" style={{ color: 'var(--text-secondary)' }}>
                  <code>/pipelines/execution/summary</code> omits Artifactory SHA256,{' '}
                  <code>logBaseKey</code>, and scan details. Click a run to load L2 Graph.
                </p>
              </div>

              {executions.length === 0 ? (
                <div className="text-[12.5px] py-3" style={{ color: 'var(--text-tertiary)' }}>
                  No executions in {projectId} yet.
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {executions.map((ex) => {
                    const selected = ex.planExecutionId === executionId;
                    const badge = statusBadgeStyle(ex.status);
                    return (
                      <button
                        key={ex.planExecutionId}
                        type="button"
                        data-testid={`harness-exec-row-${ex.planExecutionId}`}
                        onClick={() => {
                          setActiveLogKey(null);
                          setActiveLogBody('');
                          setApprovalBanner(null);
                          void navigate({
                            to: '/ng/account/$accountId/module/cd/orgs/$orgId/projects/$projectId/pipelines/$pipelineId/executions/$executionId',
                            params: {
                              accountId,
                              orgId,
                              projectId,
                              pipelineId: ex.pipelineIdentifier,
                              executionId: ex.planExecutionId,
                            },
                          });
                        }}
                        className="text-left rounded-[8px] p-3 flex flex-col gap-1 transition-colors"
                        style={{
                          background: selected ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                          border: `1px solid ${selected ? 'var(--accent)' : 'var(--border-hairline)'}`,
                        }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[12.5px] font-semibold font-mono">
                            #{ex.runSequence} · {ex.planExecutionId}
                          </span>
                          <span
                            className="rounded px-1.5 py-0.5 text-[11px] font-mono"
                            style={{
                              background: badge.bg,
                              color: badge.color,
                              border: `1px solid ${badge.border}`,
                            }}
                          >
                            {ex.status}
                          </span>
                        </div>
                        <div className="text-[11.5px] font-mono" style={{ color: 'var(--text-secondary)' }}>
                          branch: {ex.branch} · by {ex.startedBy}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Right column: L2 Execution Graph + Approval + Logs + STO */}
            <section
              className="lg:col-span-8 rounded-[12px] p-4 flex flex-col gap-4"
              style={{
                background: 'var(--bg-surface)',
                border: '1px solid var(--border-hairline)',
              }}
            >
              {!executionId ? (
                <div className="text-[13px] py-8 text-center" style={{ color: 'var(--text-secondary)' }}>
                  Select an execution on the left to inspect its L2 Execution Graph, step{' '}
                  <code>logBaseKey</code>, Artifactory SHA256 outputs, STO issues, and PROD Approval
                  gate.
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-[15px] font-bold m-0 font-mono">{executionId}</h2>
                      <p className="text-[12px] mt-0.5 mb-0" style={{ color: 'var(--text-secondary)' }}>
                        L2 Graph loaded via{' '}
                        <code>
                          GET /gateway/pipeline/api/pipelines/execution/v2/{executionId}
                          ?renderFullBottomGraph=true
                        </code>
                      </p>
                    </div>
                    <span
                      data-testid="harness-execution-status"
                      className="rounded-full px-2.5 py-1 text-[12px] font-mono font-semibold"
                      style={{
                        background: statusBadgeStyle(executionStatus).bg,
                        color: statusBadgeStyle(executionStatus).color,
                        border: `1px solid ${statusBadgeStyle(executionStatus).border}`,
                      }}
                    >
                      {executionStatus || 'Loading'}
                    </span>
                  </div>

                  {/* Native Approval Gate Panel (when execution has an approval instance) */}
                  {activeExecutionApproval && (
                    <div
                      data-testid="harness-approval-panel"
                      className="rounded-[10px] p-4 flex flex-col gap-3"
                      style={{
                        background: 'var(--bg-subtle)',
                        border: '1px solid var(--border-strong)',
                      }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <ShieldCheck size={18} style={{ color: 'var(--accent)' }} />
                          <strong className="text-[14px]">
                            HarnessApproval · {activeExecutionApproval.stageName} (
                            {activeExecutionApproval.approvalId})
                          </strong>
                        </div>
                        <span
                          data-testid="harness-approval-status"
                          className="rounded px-2 py-0.5 text-[11.5px] font-mono"
                          style={{
                            background: statusBadgeStyle(activeExecutionApproval.status).bg,
                            color: statusBadgeStyle(activeExecutionApproval.status).color,
                          }}
                        >
                          {activeExecutionApproval.status}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[12px] font-mono">
                        <div>
                          <span style={{ color: 'var(--text-tertiary)' }}>Candidate Artifact: </span>
                          <span data-testid="harness-approval-artifact-url">
                            {activeExecutionApproval.artifactUrl}
                          </span>
                        </div>
                        <div>
                          <span style={{ color: 'var(--text-tertiary)' }}>Candidate SHA256: </span>
                          <span data-testid="harness-approval-artifact-sha256">
                            {activeExecutionApproval.artifactSha256}
                          </span>
                        </div>
                        <div className="md:col-span-2">
                          <span style={{ color: 'var(--text-tertiary)' }}>
                            Factory UAT Verified SHA256 (Baseline):{' '}
                          </span>
                          <span data-testid="harness-approval-uat-sha256">
                            {activeExecutionApproval.uatVerifiedSha256}
                          </span>
                        </div>
                      </div>

                      {approvalBanner && (
                        <div
                          className="rounded-[6px] px-3 py-2 text-[12px] flex items-center gap-2"
                          style={{
                            background: approvalBanner.ok
                              ? 'color-mix(in srgb, var(--emerald) 14%, transparent)'
                              : 'color-mix(in srgb, var(--rose) 14%, transparent)',
                            color: approvalBanner.ok ? 'var(--emerald)' : 'var(--rose)',
                          }}
                        >
                          {approvalBanner.ok ? <CheckCircle size={15} /> : <WarningCircle size={15} />}
                          <span>{approvalBanner.text}</span>
                        </div>
                      )}

                      {activeExecutionApproval.status === 'Pending' ? (
                        <div className="flex flex-col gap-2.5">
                          <label className="flex flex-col gap-1 text-[12px]">
                            <span>Factory Release Evidence ID</span>
                            <input
                              type="text"
                              name="releaseEvidenceId"
                              data-testid="harness-approval-evidence-input"
                              placeholder="e.g. REL-EVID-APP012-2.4.1"
                              value={approvalEvidenceId}
                              onChange={(e) => setApprovalEvidenceId(e.target.value)}
                              className="rounded-[6px] px-2.5 py-1.5 font-mono text-[12px]"
                              style={{
                                background: 'var(--bg-surface)',
                                border: '1px solid var(--border-strong)',
                                color: 'var(--text-primary)',
                              }}
                            />
                          </label>

                          <label className="flex flex-col gap-1 text-[12px]">
                            <span>Approval Comments</span>
                            <textarea
                              name="approvalComments"
                              data-testid="harness-approval-comment-input"
                              rows={2}
                              placeholder="Verified UAT SHA256 match and WP-00 dual-run baseline equivalence..."
                              value={approvalComment}
                              onChange={(e) => setApprovalComment(e.target.value)}
                              className="rounded-[6px] px-2.5 py-1.5 font-mono text-[12px]"
                              style={{
                                background: 'var(--bg-surface)',
                                border: '1px solid var(--border-strong)',
                                color: 'var(--text-primary)',
                              }}
                            />
                          </label>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              data-testid="harness-approve-btn"
                              onClick={() => void handleApprovalDecision(activeExecutionApproval, 'Approve')}
                              className="btn-primary h-8 px-3 text-[12px]"
                            >
                              <CheckCircle size={14} />
                              <span>Approve Promotion</span>
                            </button>
                            <button
                              type="button"
                              data-testid="harness-reject-btn"
                              onClick={() => void handleApprovalDecision(activeExecutionApproval, 'Reject')}
                              className="btn-secondary h-8 px-3 text-[12px]"
                            >
                              <XCircle size={14} />
                              <span>Reject</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="text-[12px] font-mono" style={{ color: 'var(--text-secondary)' }}>
                          Decided by {activeExecutionApproval.approver} at{' '}
                          {activeExecutionApproval.decidedAt} · evidenceId:{' '}
                          {activeExecutionApproval.releaseEvidenceId ?? 'none'} · comment:{' '}
                          {activeExecutionApproval.comment || '(empty)'}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Step Nodes Table */}
                  <div className="flex flex-col gap-2">
                    <h3 className="text-[13.5px] font-bold m-0">
                      Execution Graph Nodes ({executionNodes.length})
                    </h3>
                    <div className="flex flex-col gap-2">
                      {executionNodes.map((node) => {
                        const badge = statusBadgeStyle(node.status);
                        const outputVars = (
                          node.outcomes?.output as
                            | { outputVariables?: Record<string, string> }
                            | undefined
                        )?.outputVariables;
                        return (
                          <div
                            key={node.uuid}
                            data-testid={`harness-node-${node.identifier}`}
                            className="rounded-[8px] p-3 flex flex-col gap-1.5"
                            style={{
                              background: 'var(--bg-subtle)',
                              border: '1px solid var(--border-hairline)',
                            }}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="text-[12.5px] font-semibold">{node.name}</span>
                                <span
                                  className="text-[11px] font-mono px-1.5 py-0.5 rounded"
                                  style={{
                                    background: 'var(--bg-surface)',
                                    color: 'var(--text-secondary)',
                                  }}
                                >
                                  {node.stepType}
                                </span>
                              </div>
                              <div className="flex items-center gap-2">
                                {node.logBaseKey && (
                                  <button
                                    type="button"
                                    data-testid={`view-log-${node.identifier}`}
                                    onClick={() => void handleViewStepLog(node.logBaseKey!)}
                                    className="btn-secondary h-6 px-2 text-[11px]"
                                  >
                                    <TerminalWindow size={12} />
                                    <span>View Log</span>
                                  </button>
                                )}
                                <span
                                  className="rounded px-1.5 py-0.5 text-[11px] font-mono"
                                  style={{ background: badge.bg, color: badge.color }}
                                >
                                  {node.status}
                                </span>
                              </div>
                            </div>

                            {node.failureInfo?.message && (
                              <div
                                className="text-[12px] font-mono rounded px-2 py-1"
                                style={{
                                  background: 'color-mix(in srgb, var(--rose) 12%, transparent)',
                                  color: 'var(--rose)',
                                }}
                              >
                                Failure: {node.failureInfo.message}
                              </div>
                            )}

                            {outputVars && (
                              <pre
                                className="m-0 rounded p-2 text-[11px] font-mono overflow-x-auto"
                                style={{
                                  background: 'var(--bg-surface)',
                                  color: 'var(--text-secondary)',
                                }}
                              >
                                {JSON.stringify(outputVars, null, 2)}
                              </pre>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Step Log Blob Drawer */}
                  {activeLogKey && (
                    <div
                      data-testid="harness-log-viewer"
                      className="rounded-[10px] p-3 flex flex-col gap-2"
                      style={{
                        background: 'var(--bg-subtle)',
                        border: '1px solid var(--border-strong)',
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11.5px] font-mono truncate">
                          logBaseKey: {activeLogKey}
                        </span>
                        <button
                          type="button"
                          onClick={() => setActiveLogKey(null)}
                          className="btn-secondary h-6 px-2 text-[11px]"
                        >
                          <X size={12} />
                        </button>
                      </div>
                      <pre
                        className="m-0 rounded p-3 text-[11.5px] font-mono overflow-x-auto whitespace-pre-wrap"
                        style={{
                          background: 'var(--bg-surface)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        {activeLogBody}
                      </pre>
                    </div>
                  )}

                  {/* STO Security Issues */}
                  <div className="flex flex-col gap-2">
                    <h3 className="text-[13.5px] font-bold m-0">
                      STO Security Findings ({stoIssues.length})
                    </h3>
                    {stoIssues.length === 0 ? (
                      <div className="text-[12px]" style={{ color: 'var(--text-tertiary)' }}>
                        No STO findings recorded for this execution.
                      </div>
                    ) : (
                      <div className="flex flex-col gap-1.5">
                        {stoIssues.map((iss) => {
                          const badge = statusBadgeStyle(iss.severity);
                          return (
                            <div
                              key={iss.id}
                              className="rounded-[8px] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[12px]"
                              style={{
                                background: 'var(--bg-subtle)',
                                border: '1px solid var(--border-hairline)',
                              }}
                            >
                              <div>
                                <strong>[{iss.scanner}]</strong> {iss.title}{' '}
                                {iss.cve ? <code className="font-mono">({iss.cve})</code> : null}
                              </div>
                              <span
                                className="rounded px-1.5 py-0.5 text-[11px] font-mono"
                                style={{ background: badge.bg, color: badge.color }}
                              >
                                {iss.severity} · {iss.status}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </>
              )}
            </section>
          </div>
        )}

        {/* TAB 4: SERVICES / ENVIRONMENTS / INFRASTRUCTURES (Provisioned by Self-Service Pipeline) */}
        {activeTab === 'entities' && (
          <section
            className="rounded-[12px] p-5 flex flex-col gap-4"
            style={{
              background: 'var(--bg-surface)',
              border: '1px solid var(--border-hairline)',
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[16px] font-bold m-0">
                  Services, Environments &amp; Infrastructures ({projectId})
                </h2>
                <p className="text-[12.5px] mt-1 mb-0" style={{ color: 'var(--text-secondary)' }}>
                  Stored Inline in Harness (not in GitHub) and provisioned by running the platform{' '}
                  <code>ss_onboard_app_infra</code> Self-Service Pipeline.
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleProjectSwitch('platform_self_service')}
                className="btn-primary h-8 px-3 text-[12px]"
              >
                <Play size={13} />
                <span>Run Self-Service Pipeline</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              <div
                className="rounded-[10px] p-3.5 flex flex-col gap-2"
                data-testid="harness-connectors-card"
                style={{
                  background: 'var(--bg-subtle)',
                  border: '1px solid var(--border-hairline)',
                }}
              >
                <h3 className="text-[13px] font-bold m-0">Connectors ({connectors.length})</h3>
                {connectors.length === 0 ? (
                  <span className="text-[12px]" style={{ color: 'var(--text-tertiary)' }}>
                    None created yet. Use POST /gateway/ng/api/connectors.
                  </span>
                ) : (
                  connectors.map((conn) => {
                    const badge = statusBadgeStyle(conn.connectivityStatus);
                    return (
                      <div
                        key={conn.identifier}
                        data-testid={`harness-connector-${conn.identifier}`}
                        className="flex flex-col gap-1 text-[12px] font-mono pb-1.5"
                        style={{ borderBottom: '1px solid var(--border-hairline)' }}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <strong>{conn.identifier}</strong>
                          <span
                            className="rounded px-1.5 py-0.5 text-[10px]"
                            style={{ background: badge.bg, color: badge.color }}
                          >
                            {conn.connectivityStatus}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-1">
                          <span style={{ color: 'var(--text-secondary)' }}>{conn.type}</span>
                          <button
                            type="button"
                            onClick={() => {
                              void fetch(
                                `/gateway/ng/api/connectors/testConnection/${encodeURIComponent(conn.identifier)}?${baseQuery}`,
                                { method: 'POST', credentials: 'include' },
                              ).then(() => setRefreshTick((t) => t + 1));
                            }}
                            className="btn-secondary h-5 px-1.5 text-[10px]"
                          >
                            Test
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <div
                className="rounded-[10px] p-3.5 flex flex-col gap-2"
                style={{
                  background: 'var(--bg-subtle)',
                  border: '1px solid var(--border-hairline)',
                }}
              >
                <h3 className="text-[13px] font-bold m-0">Services ({services.length})</h3>
                {services.length === 0 ? (
                  <span className="text-[12px]" style={{ color: 'var(--text-tertiary)' }}>
                    None provisioned yet.
                  </span>
                ) : (
                  services.map((s) => (
                    <div key={s.identifier} className="text-[12px] font-mono">
                      <strong>{s.identifier}</strong> ({s.createdBy})
                    </div>
                  ))
                )}
              </div>

              <div
                className="rounded-[10px] p-3.5 flex flex-col gap-2"
                style={{
                  background: 'var(--bg-subtle)',
                  border: '1px solid var(--border-hairline)',
                }}
              >
                <h3 className="text-[13px] font-bold m-0">Environments ({environments.length})</h3>
                {environments.length === 0 ? (
                  <span className="text-[12px]" style={{ color: 'var(--text-tertiary)' }}>
                    None provisioned yet.
                  </span>
                ) : (
                  environments.map((e) => (
                    <div key={e.identifier} className="text-[12px] font-mono">
                      <strong>{e.identifier}</strong> · {e.type} ({e.createdBy})
                    </div>
                  ))
                )}
              </div>

              <div
                className="rounded-[10px] p-3.5 flex flex-col gap-2"
                style={{
                  background: 'var(--bg-subtle)',
                  border: '1px solid var(--border-hairline)',
                }}
              >
                <h3 className="text-[13px] font-bold m-0">
                  Infrastructures ({infrastructures.length})
                </h3>
                {infrastructures.length === 0 ? (
                  <span className="text-[12px]" style={{ color: 'var(--text-tertiary)' }}>
                    None provisioned yet.
                  </span>
                ) : (
                  infrastructures.map((i) => (
                    <div key={i.identifier} className="text-[12px] font-mono">
                      <strong>{i.identifier}</strong> → {i.environmentRef} ({i.deploymentType})
                    </div>
                  ))
                )}
              </div>
            </div>
          </section>
        )}
      </main>

      {/* Modal: Import From Git */}
      {importOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: 'rgba(14, 19, 24, 0.55)' }}
          data-testid="harness-import-modal"
        >
          <form
            onSubmit={(e) => void handleImportFromGit(e)}
            className="w-full max-w-lg rounded-[12px] p-5 flex flex-col gap-3"
            style={{
              background: 'var(--bg-surface)',
              border: '1px solid var(--border-strong)',
            }}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[15px] font-bold m-0">Import Pipeline From Git ({projectId})</h3>
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="btn-secondary h-7 px-2"
              >
                <X size={14} />
              </button>
            </div>

            {importMessage && (
              <div
                className="rounded-[6px] px-3 py-2 text-[12px]"
                style={{
                  background: importMessage.ok
                    ? 'color-mix(in srgb, var(--emerald) 14%, transparent)'
                    : 'color-mix(in srgb, var(--rose) 14%, transparent)',
                  color: importMessage.ok ? 'var(--emerald)' : 'var(--rose)',
                }}
              >
                {importMessage.text}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[12px]">
              <label className="flex flex-col gap-1">
                <span>Pipeline Identifier</span>
                <input
                  name="pipelineIdentifier"
                  value={importIdentifier}
                  onChange={(e) => setImportIdentifier(e.target.value)}
                  className="rounded-[6px] px-2.5 py-1.5 font-mono"
                  style={{
                    background: 'var(--bg-subtle)',
                    border: '1px solid var(--border-strong)',
                    color: 'var(--text-primary)',
                  }}
                  required
                />
              </label>
              <label className="flex flex-col gap-1">
                <span>Pipeline Name</span>
                <input
                  name="pipelineName"
                  value={importName}
                  onChange={(e) => setImportName(e.target.value)}
                  className="rounded-[6px] px-2.5 py-1.5"
                  style={{
                    background: 'var(--bg-subtle)',
                    border: '1px solid var(--border-strong)',
                    color: 'var(--text-primary)',
                  }}
                  required
                />
              </label>
              <label className="flex flex-col gap-1">
                <span>Git Connector Ref</span>
                <input
                  name="connectorRef"
                  value={importConnector}
                  onChange={(e) => setImportConnector(e.target.value)}
                  className="rounded-[6px] px-2.5 py-1.5 font-mono"
                  style={{
                    background: 'var(--bg-subtle)',
                    border: '1px solid var(--border-strong)',
                    color: 'var(--text-primary)',
                  }}
                  required
                />
              </label>
              <label className="flex flex-col gap-1">
                <span>GitHub Repository</span>
                <input
                  name="repoName"
                  value={importRepo}
                  onChange={(e) => setImportRepo(e.target.value)}
                  className="rounded-[6px] px-2.5 py-1.5 font-mono"
                  style={{
                    background: 'var(--bg-subtle)',
                    border: '1px solid var(--border-strong)',
                    color: 'var(--text-primary)',
                  }}
                  required
                />
              </label>
              <label className="flex flex-col gap-1">
                <span>Git Branch</span>
                <input
                  name="branchName"
                  value={importBranch}
                  onChange={(e) => setImportBranch(e.target.value)}
                  className="rounded-[6px] px-2.5 py-1.5 font-mono"
                  style={{
                    background: 'var(--bg-subtle)',
                    border: '1px solid var(--border-strong)',
                    color: 'var(--text-primary)',
                  }}
                  required
                />
              </label>
              <label className="flex flex-col gap-1">
                <span>YAML File Path</span>
                <input
                  name="filePath"
                  value={importPath}
                  onChange={(e) => setImportPath(e.target.value)}
                  className="rounded-[6px] px-2.5 py-1.5 font-mono"
                  style={{
                    background: 'var(--bg-subtle)',
                    border: '1px solid var(--border-strong)',
                    color: 'var(--text-primary)',
                  }}
                  required
                />
              </label>
            </div>

            <div className="flex justify-end gap-2 mt-2">
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="btn-secondary h-8 px-3 text-[12px]"
              >
                Close
              </button>
              <button
                type="submit"
                data-testid="harness-import-submit-btn"
                className="btn-primary h-8 px-3 text-[12px]"
              >
                Import Pipeline
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Run Pipeline (Visual / YAML Runtime Inputs) */}
      {runTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: 'rgba(14, 19, 24, 0.55)' }}
          data-testid="harness-run-pipeline-modal"
        >
          <form
            onSubmit={(e) => void handleExecutePipeline(e)}
            className="w-full max-w-xl rounded-[12px] p-5 flex flex-col gap-3"
            style={{
              background: 'var(--bg-surface)',
              border: '1px solid var(--border-strong)',
            }}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[15px] font-bold m-0">Run Pipeline: {runTarget.name}</h3>
              <button
                type="button"
                onClick={() => setRunTarget(null)}
                className="btn-secondary h-7 px-2"
              >
                <X size={14} />
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 text-[12px]">
              <span className="font-mono" style={{ color: 'var(--text-secondary)' }}>
                POST /gateway/pipeline/api/pipeline/execute/{runTarget.identifier}
              </span>
              <div
                className="inline-flex rounded-[6px] p-0.5"
                style={{
                  background: 'var(--bg-subtle)',
                  border: '1px solid var(--border-hairline)',
                }}
              >
                <button
                  type="button"
                  onClick={() => setRunInputMode('visual')}
                  className="px-2.5 py-0.5 text-[11.5px] rounded-[4px]"
                  style={{
                    background: runInputMode === 'visual' ? 'var(--bg-surface)' : 'transparent',
                    color: runInputMode === 'visual' ? 'var(--accent)' : 'var(--text-secondary)',
                  }}
                >
                  Visual
                </button>
                <button
                  type="button"
                  onClick={() => setRunInputMode('yaml')}
                  className="px-2.5 py-0.5 text-[11.5px] rounded-[4px]"
                  style={{
                    background: runInputMode === 'yaml' ? 'var(--bg-surface)' : 'transparent',
                    color: runInputMode === 'yaml' ? 'var(--accent)' : 'var(--text-secondary)',
                  }}
                >
                  YAML
                </button>
              </div>
            </div>

            {runInputMode === 'visual' ? (
              <label className="flex flex-col gap-1 text-[12px]">
                <span>Git Branch</span>
                <input
                  name="runBranch"
                  value={runBranch}
                  onChange={(e) => setRunBranch(e.target.value)}
                  className="rounded-[6px] px-2.5 py-1.5 font-mono"
                  style={{
                    background: 'var(--bg-subtle)',
                    border: '1px solid var(--border-strong)',
                    color: 'var(--text-primary)',
                  }}
                />
              </label>
            ) : (
              <div
                className="monaco-editor rounded-[8px] overflow-hidden"
                data-testid="harness-run-monaco"
                style={{
                  background: 'var(--bg-subtle)',
                  border: '1px solid var(--border-strong)',
                }}
              >
                <textarea
                  aria-label="Runtime Input YAML"
                  rows={8}
                  value={runRuntimeYaml}
                  onChange={(e) => setRunRuntimeYaml(e.target.value)}
                  className="inputarea w-full p-3 font-mono text-[12px]"
                  style={{
                    background: 'transparent',
                    color: 'var(--text-primary)',
                    border: 'none',
                    outline: 'none',
                  }}
                />
              </div>
            )}

            {runResult && (
              <div
                className="rounded-[6px] px-3 py-2 text-[12px] font-mono"
                style={{
                  background: runResult.ok
                    ? 'color-mix(in srgb, var(--emerald) 14%, transparent)'
                    : 'color-mix(in srgb, var(--rose) 14%, transparent)',
                  color: runResult.ok ? 'var(--emerald)' : 'var(--rose)',
                }}
              >
                {runResult.text}
              </div>
            )}

            <div className="flex justify-end gap-2 mt-1">
              <button
                type="button"
                onClick={() => setRunTarget(null)}
                className="btn-secondary h-8 px-3 text-[12px]"
              >
                Close
              </button>
              <button
                type="submit"
                data-testid="harness-run-submit-btn"
                className="btn-primary h-8 px-3 text-[12px]"
              >
                Run Pipeline
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

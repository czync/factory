import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import {
  ArrowLeft,
  ArrowUpRight,
  ArrowsClockwise,
  BookmarkSimple,
  CheckCircle,
  Clock,
  GitPullRequest,
  Lock,
  Warning,
} from '@phosphor-icons/react';
import type { BatchRecipe, OnboardingApp } from '@/data/executionData';
import { useFactory } from '@/data/store';
import {
  STAGE_ORDER,
  type AgentCorePrReview,
  type DecisionQueueItem,
  type DependencyFact,
  type InspectorTab,
  type MigrationUnit,
  type OnboardingStep,
  type SmeRuleGroup,
  type TracePrItem,
} from '@/data/types';
import { shortHash } from '@/lib/crypto';
import { factoryQueryKeys, fetchWiki } from '@/lib/factoryApi';
import { AppIcon } from '@/components/ui/Icon';
import {
  Badge,
  Button,
  CopyCommandBar,
  EmptyState,
  HairlineTabs,
  StatusDot,
  type SignalTone,
} from '@/components/ui/Primitives';
import { AgentTrail, type TrailStep } from '@/components/uipros/agent-trail-clean';
import { HoldToConfirm } from '@/components/uipros/hold-to-confirm';
import { ProgressTracker, type ProgressStep } from '@/components/uipros/progress-tracker-clean';
import { ShimmerText } from '@/components/uipros/shimmer-loader';
import { Loading, Skeleton } from '@/components/uipros/skeleton-clean';
import { TraceWaterfall, type TraceSpan } from '@/components/uipros/trace-waterfall-clean';

function getReviewTone(state: TracePrItem['reviewState']): { tone: SignalTone; label: string } {
  switch (state) {
    case 'APPROVED':
      return { tone: 'ok', label: 'Approved' };
    case 'MERGED':
      return { tone: 'ok', label: 'Merged' };
    case 'CHANGES_REQUESTED':
      return { tone: 'danger', label: 'Changes Requested' };
    case 'PENDING':
      return { tone: 'warn', label: 'Pending' };
  }
}

function getWp00Tone(status: MigrationUnit['wp00']['status']): { tone: SignalTone; label: string } {
  switch (status) {
    case 'PARITY_VERIFIED':
      return { tone: 'ok', label: 'Parity Verified' };
    case 'SEALED':
      return { tone: 'ok', label: 'Sealed' };
    case 'DUAL_RUN_DIFF':
      return { tone: 'danger', label: 'Dual-Run Diff' };
    case 'CAPTURING':
      return { tone: 'warn', label: 'Capturing' };
    case 'NOT_STARTED':
      return { tone: 'neutral', label: 'Not Started' };
  }
}

function getDepSourceMeta(dep: DependencyFact): { label: string; tone: SignalTone } {
  switch (dep.source) {
    case 'CODE_STATIC':
      return { label: 'STATIC', tone: 'neutral' };
    case 'DB_RUNTIME_LOG':
      return { label: 'RUNTIME', tone: dep.unregisteredImplicit ? 'danger' : 'warn' };
    case 'BOTH':
      return { label: 'BOTH', tone: 'accent' };
    case 'HUMAN_CONFIRMED':
      return { label: 'CONFIRMED', tone: 'ok' };
  }
}

function getOnboardingStepIcon(status: OnboardingStep['status']) {
  switch (status) {
    case 'DONE':
      return <CheckCircle size={16} weight="duotone" color="var(--emerald-text)" />;
    case 'BLOCKED':
      return <Lock size={16} weight="duotone" color="var(--rose-text)" />;
    case 'WAITING_APPROVAL':
      return <Clock size={16} weight="duotone" color="var(--amber-text)" />;
    case 'READY':
      return <BookmarkSimple size={16} weight="duotone" color="var(--accent-text)" />;
  }
}

function buildAutoReviewTrace(
  pr: TracePrItem,
  autoReview: AgentCorePrReview,
  isRerunning: boolean,
): { root: TraceSpan; now: number } {
  const totalMs = Math.max(4000, autoReview.durationSec * 1000);
  const liveMs = Math.round(totalMs * 0.68);

  const toolSpans: TraceSpan[] = autoReview.gatewayToolsUsed.map((toolName, idx) => {
    const start = Math.round(totalMs * (0.04 + idx * 0.045));
    const spanDur = Math.round(totalMs * (0.16 + ((idx * 5 + toolName.length) % 4) * 0.03));
    const end = Math.min(Math.round(totalMs * 0.38), start + spanDur);
    return {
      id: `${pr.prNumber}-mcp-${toolName}-${idx}`,
      name: toolName,
      kind: 'tool',
      status: 'done',
      start,
      end,
    };
  });

  const reviewerSpans: TraceSpan[] = autoReview.findings.map((finding, idx) => {
    const start = Math.round(totalMs * (0.32 + idx * 0.06));
    const weight = finding.reviewer === 'Migration-Semantics' ? 0.44 : 0.32;
    const plannedEnd = Math.min(Math.round(totalMs * 0.86), start + Math.round(totalMs * weight));
    const running = isRerunning && (idx > 0 || autoReview.findings.length === 1);
    const seedWeight = finding.reviewer.length * 130 + finding.summary.length * 14 + idx * 420;
    const tokensIn = 1800 + (seedWeight % 2400);
    const tokensOut = 320 + (seedWeight % 540);
    const cost = Number(((tokensIn * 3 + tokensOut * 15) / 1_000_000).toFixed(4));
    return {
      id: `${pr.prNumber}-rev-${finding.reviewer}`,
      name: finding.reviewer,
      kind: 'llm',
      status: running ? 'running' : finding.severity === 'BLOCK' ? 'failed' : 'done',
      start,
      end: running ? undefined : plannedEnd,
      model: autoReview.bedrockModel,
      tokensIn,
      tokensOut,
      cost,
      output: running ? undefined : finding.summary,
    };
  });

  const root: TraceSpan = {
    id: `${pr.prNumber}-${autoReview.sessionId}`,
    name: autoReview.bedrockModel,
    kind: 'agent',
    status: isRerunning
      ? 'running'
      : autoReview.verdict === 'CHANGES_REQUESTED'
        ? 'failed'
        : 'done',
    start: 0,
    end: isRerunning ? undefined : totalMs,
    model: autoReview.bedrockModel,
    children: [...toolSpans, ...reviewerSpans],
  };

  return { root, now: isRerunning ? liveMs : totalMs };
}

function withCrispChecks(steps: TrailStep[]): TrailStep[] {
  return steps.map((step) => {
    if (step.state !== 'done') return step;
    return {
      ...step,
      status: undefined,
      substeps: step.substeps?.map((sub) => ({ ...sub, state: 'done' as const })),
    };
  });
}

function buildUnitAgentTrail(unit: MigrationUnit): TrailStep[] {
  const stageIdx = STAGE_ORDER.indexOf(unit.observedStage);
  const freshClaims = Math.max(
    0,
    unit.knowledge.totalClaimsCount - unit.knowledge.staleClaimsCount,
  );
  return withCrispChecks([
    {
      id: `${unit.id}-ast`,
      title: 'AST & Sybase Dependency Scan',
      state: 'done',
      duration: '14s',
      substeps: [
        {
          id: `${unit.id}-ast-1`,
          title: 'Indexed CodeGraph nodes & edges',
          state: 'done',
          detail: `${unit.knowledge.graphNodes} nodes`,
        },
        {
          id: `${unit.id}-ast-2`,
          title: 'Verified OpenWiki evidence freshness',
          state: 'done',
          detail: `${freshClaims}/${unit.knowledge.totalClaimsCount} fresh`,
        },
      ],
    },
    {
      id: `${unit.id}-parity`,
      title: 'WP-00 Golden Baseline & Dual-Run Parity',
      state: stageIdx >= 3 ? 'done' : stageIdx === 2 ? 'running' : 'pending',
      duration: stageIdx >= 3 ? '1m 18s' : undefined,
      status: stageIdx === 2 ? 'Diffing shadow outputs' : undefined,
      substeps: [
        {
          id: `${unit.id}-par-1`,
          title: 'Captured COBOL / Sybase golden fixtures',
          state: stageIdx >= 2 ? 'done' : 'pending',
          detail: `${unit.wave}`,
        },
        {
          id: `${unit.id}-par-2`,
          title: 'Replayed target cloud container batch',
          state: stageIdx >= 3 ? 'done' : stageIdx === 2 ? 'running' : 'pending',
          detail: unit.activePrs[0]?.prNumber ?? 'pending PR',
        },
      ],
    },
    {
      id: `${unit.id}-gate`,
      title: 'Governance & SME Sign-Off Gate',
      state: stageIdx >= 4 ? 'done' : unit.blockerSummary ? 'waiting' : 'pending',
      gate: true,
      ask: unit.blockerSummary ?? 'Confirm dual-run parity & Sybase lock isolation before cutover.',
    },
  ]);
}

type HubTone = 'ok' | 'warn' | 'danger' | 'neutral' | 'accent';

function hubInk(tone: HubTone) {
  switch (tone) {
    case 'ok':
      return 'var(--emerald-text)';
    case 'warn':
      return 'var(--amber-text)';
    case 'danger':
      return 'var(--rose-text)';
    case 'accent':
      return 'var(--accent-text)';
    default:
      return 'var(--text-secondary)';
  }
}

function codeGraphHub(unit: MigrationUnit, locked: boolean): { status: string; tone: HubTone } {
  if (locked) return { status: 'Locked', tone: 'danger' };
  if (unit.knowledge.graphifyStatus === 'INDEXED') return { status: 'Indexed', tone: 'ok' };
  if (unit.knowledge.graphifyStatus === 'PARTIAL_LEGACY') return { status: 'Partial', tone: 'warn' };
  return { status: 'Missing', tone: 'danger' };
}

function onboardingHub(
  unit: MigrationUnit,
  apps: readonly OnboardingApp[],
): { status: string; tone: HubTone } {
  const live = apps.find((app) => app.id === unit.id || app.id === unit.code);
  if (live && live.steps.length > 0) {
    const done = live.steps.filter((step) => step.status === 'completed').length;
    const total = live.steps.length;
    if (done >= total) return { status: 'Complete', tone: 'ok' };
    if (live.steps.some((step) => step.status === 'blocked')) return { status: 'Blocked', tone: 'danger' };
    if (live.steps.some((step) => step.status === 'ready')) {
      return { status: `${done}/${total} queued`, tone: 'warn' };
    }
    return { status: `${done}/${total}`, tone: 'accent' };
  }
  const steps = unit.onboardingSteps;
  const done = steps.filter((step) => step.status === 'DONE').length;
  const total = steps.length;
  if (total > 0 && done >= total) return { status: 'Complete', tone: 'ok' };
  if (steps.some((step) => step.status === 'BLOCKED')) return { status: 'Blocked', tone: 'danger' };
  if (steps.some((step) => step.status === 'WAITING_APPROVAL')) {
    return { status: 'Needs sign-off', tone: 'warn' };
  }
  if (steps.some((step) => step.status === 'READY')) return { status: `${done}/${total} queued`, tone: 'warn' };
  return { status: total > 0 ? `${done}/${total}` : 'Not started', tone: 'neutral' };
}

function batchHub(
  unit: MigrationUnit,
  recipes: readonly BatchRecipe[],
): { status: string; tone: HubTone } {
  const repos = recipes.flatMap((recipe) =>
    recipe.repos.filter((repo) => repo.appId === unit.id || repo.appId === unit.code),
  );
  const ready = repos.filter((repo) => repo.status === 'ready').length;
  const open = repos.filter((repo) => repo.status === 'pr-open').length;
  const merged = repos.filter((repo) => repo.status === 'merged').length;
  if (repos.length > 0) {
    if (ready > 0) return { status: `${ready} queued`, tone: 'warn' };
    if (open > 0) return { status: `${open} in review`, tone: 'accent' };
    if (merged > 0 && merged === repos.length) return { status: 'Merged', tone: 'ok' };
    if (merged > 0) return { status: `${merged} merged`, tone: 'ok' };
  }
  if (unit.activePrs.length === 0) return { status: 'None', tone: 'neutral' };
  if (unit.activePrs.some((pr) => pr.reviewState === 'CHANGES_REQUESTED')) {
    return { status: 'Changes', tone: 'danger' };
  }
  if (unit.activePrs.every((pr) => pr.reviewState === 'MERGED' || pr.reviewState === 'APPROVED')) {
    return { status: 'Approved', tone: 'ok' };
  }
  return { status: `${unit.activePrs.length} open`, tone: 'accent' };
}

function signoffHub(
  unit: MigrationUnit,
  decisions: readonly DecisionQueueItem[],
  groups: readonly SmeRuleGroup[],
): { status: string; tone: HubTone } {
  const pendingDecisions = decisions.filter(
    (item) => (item.unitId === unit.id || item.unitCode === unit.code) && item.status === 'PENDING',
  ).length;
  const pendingRules = groups
    .filter((group) => group.unitId === unit.id || group.unitId === unit.code)
    .flatMap((group) => group.rules)
    .filter((rule) => rule.status === 'PENDING').length;
  const pending = pendingDecisions + pendingRules;
  if (pending > 0) return { status: `${pending} awaiting`, tone: 'warn' };
  if (unit.blockerSummary) return { status: 'Blocked', tone: 'danger' };
  return { status: 'Clear', tone: 'ok' };
}

export function AppDetailPage() {
  const { appId } = useParams({ from: '/apps/$appId' });
  const search = useSearch({ from: '/apps/$appId' });
  const navigate = useNavigate({ from: '/apps/$appId' });
  const {
    units,
    dependencies,
    onboardingApps,
    batchRecipes,
    decisionQueue,
    smeGroups,
    setSelectedCodeGraphNodeId,
    setSelectedOnboardingAppId,
    setActiveBatchRecipeId,
    setPreviewBatchAppByRecipe,
    setActiveSignoffTab,
    confirmDependencyFact,
    triggerAgentCorePrReview,
    evaluateCutoverDbLock,
    notifyCopied,
  } = useFactory();

  const [reviewingPr, setReviewingPr] = useState<string | null>(null);
  const [confirmingDepId, setConfirmingDepId] = useState<string | null>(null);
  const [isRefreshingWiki, setIsRefreshingWiki] = useState(false);

  const unit = units.find((u) => u.id === appId || u.code === appId) ?? null;
  const activeTab: InspectorTab = search.tab ?? 'trace';

  const wikiQuery = useQuery({
    queryKey: factoryQueryKeys.wiki(unit?.code ?? ''),
    queryFn: () => fetchWiki(unit?.code ?? ''),
    enabled: Boolean(unit) && activeTab === 'knowledge',
    retry: false,
  });

  if (!unit) {
    return (
      <section className="field-page p-8" aria-label="Application not found">
        <div className="max-w-lg space-y-4">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-[12.5px] font-medium no-underline hover:underline"
            style={{ color: 'var(--text-secondary)' }}
          >
            <ArrowLeft size={13} />
            <span>Back to Roadmap</span>
          </Link>
          <EmptyState
            title={`Application "${appId}" not found`}
            description="No migration unit matches this identifier in the active portfolio."
          />
        </div>
      </section>
    );
  }

  const unitDeps = dependencies.filter((d) => d.unitId === unit.id);
  const unconfirmedDepsCount = unitDeps.filter(
    (d) => !d.confirmed || d.unregisteredImplicit,
  ).length;
  const dbLock = evaluateCutoverDbLock(unit.id);
  const showAlert = Boolean(dbLock.locked || unconfirmedDepsCount > 0 || unit.blockerSummary);
  const alertDanger = Boolean(dbLock.locked || unit.riskLevel === 'HIGH');
  const wiki = wikiQuery.data;

  const setTab = (nextTab: InspectorTab) => {
    void navigate({
      search: (prev) => ({ ...prev, tab: nextTab === 'trace' ? undefined : nextTab }),
      replace: true,
    });
  };

  const openCodeGraph = (nodeId: string) => {
    setSelectedCodeGraphNodeId(nodeId);
    void navigate({ to: '/codegraph', search: { node: nodeId } });
  };
  const openOnboarding = () => {
    setSelectedOnboardingAppId(unit.code);
    void navigate({ to: '/onboarding', search: { app: unit.code } });
  };
  const openBatch = () => {
    const match = batchRecipes.find((recipe) =>
      recipe.repos.some((repo) => repo.appId === unit.code || repo.appId === unit.id),
    );
    if (match) {
      setActiveBatchRecipeId(match.id);
      setPreviewBatchAppByRecipe((current) => ({ ...current, [match.id]: unit.code }));
      void navigate({ to: '/batch-prs', search: { recipe: match.id, repo: unit.code } });
      return;
    }
    void navigate({ to: '/batch-prs' });
  };
  const openSignOff = () => {
    setActiveSignoffTab('signoff');
    void navigate({ to: '/signoff', search: { tab: 'signoff' } });
  };

  const lifecycle = [
    {
      id: 'codegraph',
      label: 'CodeGraph',
      ...codeGraphHub(unit, dbLock.locked),
      onOpen: () => openCodeGraph(unit.code),
    },
    {
      id: 'onboarding',
      label: 'Onboarding',
      ...onboardingHub(unit, onboardingApps),
      onOpen: openOnboarding,
    },
    {
      id: 'batch',
      label: 'Batch PRs',
      ...batchHub(unit, batchRecipes),
      onOpen: openBatch,
    },
    {
      id: 'signoff',
      label: 'Sign-Off',
      ...signoffHub(unit, decisionQueue, smeGroups),
      onOpen: openSignOff,
    },
  ];

  const handleRerunAutoReview = async (prNumber: string) => {
    if (reviewingPr) return;
    setReviewingPr(prNumber);
    try {
      await triggerAgentCorePrReview(unit.id, prNumber);
    } finally {
      setReviewingPr(null);
    }
  };

  const handleConfirmDep = async (depId: string) => {
    setConfirmingDepId(depId);
    try {
      await confirmDependencyFact(depId);
    } finally {
      setConfirmingDepId(null);
    }
  };

  return (
    <section className="field-page" aria-label={`${unit.code} Application Workbench`}>
      {/* Page Header Band */}
      <header className="field-header-band">
        <div className="min-w-0 space-y-1.5">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-[12px] font-medium no-underline hover:underline"
            style={{ color: 'var(--text-secondary)' }}
          >
            <ArrowLeft size={12} weight="bold" />
            <span>Roadmap</span>
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="field-h1">
              <span className="font-mono-tabular">{unit.code}</span>
              <span className="field-h1-sub">{unit.name}</span>
            </h1>
            <Badge mono>{unit.wave}</Badge>
            <Badge tone={unit.disposition === 'Modernize' ? 'accent' : 'neutral'}>
              {unit.disposition}
            </Badge>
          </div>
          <p className="field-lead">
            {unit.slug ? `${unit.slug} · ` : ''}
            agent-kit {unit.agentKitVersion} · WP-00 {getWp00Tone(unit.wp00.status).label}
          </p>
        </div>

        <div className="field-actions">
          <Button variant="secondary" size="sm" onClick={() => openCodeGraph(unit.code)}>
            <span>CodeGraph</span>
            <ArrowUpRight size={13} />
          </Button>
          <Button variant="secondary" size="sm" onClick={openOnboarding}>
            <span>Onboarding</span>
            <ArrowUpRight size={13} />
          </Button>
          <Button variant="secondary" size="sm" onClick={openBatch}>
            <span>Batch PRs</span>
            <ArrowUpRight size={13} />
          </Button>
          <Button variant="primary" size="sm" onClick={openSignOff}>
            <span>Sign-Off</span>
            <ArrowUpRight size={13} />
          </Button>
        </div>
      </header>

      {/* Top Cutover Status / Blocker Banner */}
      {showAlert && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-4 px-7 py-3 max-md:px-4"
          style={{
            backgroundColor: alertDanger ? 'var(--rose-soft)' : 'var(--amber-soft)',
            borderBottom: alertDanger
              ? '1px solid var(--signal-danger-line)'
              : '1px solid var(--signal-warn-line)',
            color: alertDanger ? 'var(--rose-text)' : 'var(--amber-text)',
          }}
        >
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]">
            {dbLock.locked && (
              <span className="inline-flex items-center gap-1.5 font-semibold">
                <Lock size={14} weight="bold" />
                Cutover locked
                {dbLock.blockingTables.length > 0
                  ? ` · ${dbLock.blockingTables.map((t) => t.name).join(', ')}`
                  : ''}
              </span>
            )}
            {unconfirmedDepsCount > 0 && (
              <span className="font-medium">
                {unconfirmedDepsCount} unconfirmed{' '}
                {unconfirmedDepsCount === 1 ? 'dependency' : 'dependencies'}
              </span>
            )}
            {unit.blockerSummary && (
              <span className="inline-flex items-center gap-1.5">
                <Warning size={14} weight="bold" />
                {unit.blockerSummary}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {dbLock.locked && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => openCodeGraph(dbLock.blockingTables[0]?.name ?? unit.code)}
              >
                View Lock in CodeGraph →
              </Button>
            )}
            {(unconfirmedDepsCount > 0 || Boolean(unit.blockerSummary)) && (
              <Button variant="secondary" size="sm" onClick={openSignOff}>
                Resolve in Sign-Off →
              </Button>
            )}
          </div>
        </div>
      )}

      {/* 4-Stage Cross-Workspace Lifecycle Strip */}
      <nav
        aria-label="Application lifecycle"
        className="grid grid-cols-2 lg:grid-cols-4 border-b"
        style={{
          borderColor: 'var(--border-hairline)',
          background: 'var(--bg-paper)',
        }}
      >
        {lifecycle.map((stage, index) => (
          <button
            key={stage.id}
            type="button"
            onClick={stage.onOpen}
            className="flex items-center justify-between gap-3 px-7 py-3.5 text-left cursor-pointer transition-colors hover:bg-[var(--bg-hover)] max-md:px-4"
            style={{
              borderRight: index === lifecycle.length - 1 ? 'none' : '1px solid var(--border-hairline)',
              borderBottom: 'none',
            }}
          >
            <div className="min-w-0">
              <span
                className="block text-[10.5px] font-medium tracking-[0.06em] uppercase"
                style={{ color: 'var(--text-tertiary)' }}
              >
                0{index + 1} · {stage.label}
              </span>
              <span
                className="mt-1 block truncate text-[14px] font-semibold"
                style={{ color: hubInk(stage.tone) }}
              >
                {stage.status}
              </span>
            </div>
            <ArrowUpRight size={14} style={{ color: 'var(--text-tertiary)' }} />
          </button>
        ))}
      </nav>

      {/* Primary Section Tabs */}
      <div className="field-subbar">
        <HairlineTabs<InspectorTab>
          ariaLabel="Application detail sections"
          size="md"
          value={activeTab}
          onChange={setTab}
          options={[
            { value: 'trace', label: 'Trace & PRs', count: unit.activePrs.length },
            { value: 'knowledge', label: 'OpenWiki Knowledge', count: unit.knowledge.totalClaimsCount },
            { value: 'deps', label: 'Dependencies & Onboarding', count: unitDeps.length },
            { value: 'commands', label: 'CLI Commands' },
          ]}
        />
      </div>

      {/* Spacious Full-Width Workspace Body */}
      <div className="flex-1 p-7 max-md:p-4">
        {activeTab === 'trace' && (
          <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] gap-7 items-start">
            {/* Left: Wide Pull Requests + AgentCore TraceWaterfall */}
            <section className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <h2
                  className="text-[14px] font-semibold tracking-[-0.015em]"
                  style={{ color: 'var(--text-primary)' }}
                >
                  Active Pull Requests &amp; AgentCore MicroVM Trace
                </h2>
                <span className="font-mono-tabular text-[12px]" style={{ color: 'var(--text-tertiary)' }}>
                  {unit.activePrs.length} {unit.activePrs.length === 1 ? 'PR' : 'PRs'}
                </span>
              </div>

              {unit.activePrs.length === 0 ? (
                <EmptyState
                  icon={<AppIcon icon={GitPullRequest} />}
                  title="No active pull requests"
                />
              ) : (
                <div className="space-y-4">
                  {unit.activePrs.map((pr) => {
                    const review = getReviewTone(pr.reviewState);
                    const isRerunning = reviewingPr === pr.prNumber;
                    const traceData = pr.autoReview
                      ? buildAutoReviewTrace(pr, pr.autoReview, isRerunning)
                      : null;

                    return (
                      <article
                        key={pr.prNumber}
                        className="rounded-[3px] p-5 space-y-4"
                        style={{
                          background: 'var(--bg-surface)',
                          border: '1px solid var(--border-hairline)',
                        }}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span
                              className="font-mono-tabular text-[13.5px] font-semibold"
                              style={{ color: 'var(--text-primary)' }}
                            >
                              {pr.prNumber}
                            </span>
                            <Badge mono>{pr.wpCode}</Badge>
                            <Badge mono>{pr.jiraKey}</Badge>
                          </div>
                          <StatusDot tone={review.tone} label={review.label} />
                        </div>

                        <p className="text-[13.5px] font-medium" style={{ color: 'var(--text-primary)' }}>
                          {pr.title}
                        </p>

                        {pr.autoReview && traceData && (
                          <div className="space-y-3">
                            <div className="flex items-center justify-between gap-2">
                              <StatusDot
                                tone={pr.autoReview.verdict === 'PASS' ? 'ok' : 'danger'}
                                pulse={isRerunning}
                                label={
                                  pr.autoReview.verdict === 'PASS'
                                    ? 'AgentCore Passed'
                                    : 'AgentCore Blocked'
                                }
                              />
                              <Button
                                variant="secondary"
                                size="xs"
                                disabled={isRerunning}
                                onClick={() => void handleRerunAutoReview(pr.prNumber)}
                              >
                                <AppIcon icon={ArrowsClockwise} />
                                <span>
                                  {isRerunning ? (
                                    <ShimmerText duration={1.4}>Running…</ShimmerText>
                                  ) : (
                                    'Re-run Review'
                                  )}
                                </span>
                              </Button>
                            </div>
                            {isRerunning ? (
                              <Loading
                                immediate
                                label="Re-running AgentCore MicroVM trace"
                                className="rounded-[2px] border p-3.5 space-y-2.5"
                                style={{
                                  borderColor: 'var(--border-hairline)',
                                  background: 'var(--bg-paper)',
                                }}
                              >
                                <Skeleton width={180} height={10} radius={2} />
                                <Skeleton width="88%" height={14} radius={2} />
                                <Skeleton width="72%" height={14} radius={2} />
                                <Skeleton width="64%" height={14} radius={2} />
                              </Loading>
                            ) : (
                              <TraceWaterfall
                                key={pr.prNumber}
                                title="AgentCore MicroVM"
                                root={traceData.root}
                                now={traceData.now}
                              />
                            )}
                          </div>
                        )}

                        <div
                          className="flex items-center justify-between pt-3 text-[12px] font-mono-tabular"
                          style={{ borderTop: '1px solid var(--line-subtle)' }}
                        >
                          <span style={{ color: 'var(--text-secondary)' }}>{pr.branch}</span>
                          <a
                            href={pr.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 no-underline hover:underline"
                            style={{ color: 'var(--accent-text)' }}
                          >
                            <span>Open GHE PR</span>
                            <ArrowUpRight size={13} />
                          </a>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Right: AgentTrail + WP-00 Golden Baseline */}
            <aside className="space-y-6">
              <section className="space-y-3">
                <h2
                  className="text-[14px] font-semibold tracking-[-0.015em]"
                  style={{ color: 'var(--text-primary)' }}
                >
                  Execution Trail
                </h2>
                <AgentTrail
                  title={`${unit.code} Execution Trail`}
                  agent={{ name: `agent-kit ${unit.agentKitVersion}` }}
                  steps={buildUnitAgentTrail(unit)}
                />
              </section>

              <section
                className="rounded-[3px] p-5 space-y-3"
                style={{
                  background: 'var(--bg-paper)',
                  border: '1px solid var(--border-hairline)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <h2
                    className="text-[14px] font-semibold tracking-[-0.015em]"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    WP-00 Golden Baseline
                  </h2>
                  <StatusDot
                    tone={getWp00Tone(unit.wp00.status).tone}
                    label={getWp00Tone(unit.wp00.status).label}
                  />
                </div>
                <dl className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-[12.5px] pt-1">
                  <div>
                    <dt className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                      Mode
                    </dt>
                    <dd className="mt-1 font-medium" style={{ color: 'var(--text-primary)' }}>
                      {unit.wp00.mode}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                      Build Time
                    </dt>
                    <dd
                      className="mt-1 font-mono-tabular font-medium"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {unit.wp00.legacyBuildMinutes}m
                      {unit.wp00.harnessBuildMinutes !== undefined
                        ? ` → ${unit.wp00.harnessBuildMinutes}m`
                        : ''}
                    </dd>
                  </div>
                  {unit.wp00.sha256 && (
                    <div>
                      <dt className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                        SHA-256
                      </dt>
                      <dd
                        className="mt-1 font-mono-tabular"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {shortHash(unit.wp00.sha256, 12)}
                      </dd>
                    </div>
                  )}
                </dl>
              </section>
            </aside>
          </div>
        )}

        {activeTab === 'knowledge' && (
          <div className="max-w-4xl space-y-5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2
                  className="text-[14px] font-semibold tracking-[-0.015em]"
                  style={{ color: 'var(--text-primary)' }}
                >
                  OpenWiki · Graphify Grounded Claims
                </h2>
                <p className="mt-0.5 text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
                  {unit.knowledge.graphNodes} graph nodes ·{' '}
                  {Math.max(0, unit.knowledge.totalClaimsCount - unit.knowledge.staleClaimsCount)}/
                  {unit.knowledge.totalClaimsCount} fresh claims
                </p>
              </div>
              <Button
                variant="primary"
                size="sm"
                disabled={wikiQuery.isFetching || isRefreshingWiki}
                onClick={async () => {
                  setIsRefreshingWiki(true);
                  try {
                    await Promise.all([
                      wikiQuery.refetch(),
                      new Promise<void>((resolve) => {
                        window.setTimeout(resolve, 420);
                      }),
                    ]);
                  } finally {
                    setIsRefreshingWiki(false);
                  }
                }}
              >
                <AppIcon
                  icon={ArrowsClockwise}
                  className={wikiQuery.isFetching || isRefreshingWiki ? 'animate-spin' : undefined}
                />
                <span>
                  {wikiQuery.isFetching || isRefreshingWiki ? 'Loading…' : 'Refresh index'}
                </span>
              </Button>
            </div>

            {wikiQuery.isFetching || isRefreshingWiki ? (
              <Loading immediate label="Loading OpenWiki grounded claims" className="space-y-3">
                <Skeleton width={240} height={12} radius={2} />
                {[90, 82, 76, 86].map((w, i) => (
                  <div
                    key={i}
                    className="flex items-center justify-between gap-4 py-3"
                    style={{ borderBottom: '1px solid var(--border-hairline)' }}
                  >
                    <Skeleton line width={`${w}%`} height={12} radius={2} />
                    <Skeleton width={110} height={12} radius={2} />
                  </div>
                ))}
              </Loading>
            ) : wikiQuery.isError ? (
              <p role="status" className="text-[13px]" style={{ color: 'var(--text-secondary)' }}>
                OpenWiki server is offline. Showing local metadata ({unit.knowledge.totalClaimsCount}{' '}
                claims indexed). Start `factory-server` and refresh to inspect full markdown.
              </p>
            ) : (
              wiki && (
                <div className="space-y-4">
                  <p className="text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
                    {wiki.source === 'published_snapshot'
                      ? 'Published snapshot'
                      : 'Reference fixture'}
                    {' · '}
                    {wiki.claimCount} claims · {wiki.claims.filter((c) => c.verified).length}{' '}
                    verified
                  </p>
                  {wiki.publishedWiki && (
                    <pre className="mcp-well whitespace-pre-wrap p-4 text-[12px]">
                      {wiki.publishedWiki.markdown}
                    </pre>
                  )}
                  {wiki.claimCount === 0 ? (
                    <EmptyState title={`No grounded claims recorded for ${unit.code}`} />
                  ) : (
                    <ul
                      className="divide-y rounded-[3px] border"
                      style={{
                        borderColor: 'var(--border-hairline)',
                        background: 'var(--bg-surface)',
                      }}
                    >
                      {wiki.claims.map((claim) => (
                        <li
                          key={claim.id}
                          className="flex flex-wrap items-baseline justify-between gap-3 px-4 py-3 text-[13px]"
                          style={{ borderColor: 'var(--border-hairline)' }}
                        >
                          <span style={{ color: 'var(--text-primary)' }}>{claim.summary}</span>
                          <code
                            className="font-mono-tabular text-[11.5px]"
                            style={{ color: 'var(--accent-text)' }}
                          >
                            {claim.filePath}:L{claim.line}
                          </code>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )
            )}
          </div>
        )}

        {activeTab === 'deps' && (
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] gap-7 items-start">
            <section className="space-y-3">
              <h2
                className="text-[14px] font-semibold tracking-[-0.015em]"
                style={{ color: 'var(--text-primary)' }}
              >
                Sybase &amp; Runtime Dependencies
              </h2>
              {unitDeps.length === 0 ? (
                <EmptyState title="No cross-app dependencies" />
              ) : (
                <div
                  className="rounded-[3px] border"
                  style={{
                    borderColor: 'var(--border-hairline)',
                    background: 'var(--bg-surface)',
                  }}
                >
                  {unitDeps.map((dep, idx) => {
                    const meta = getDepSourceMeta(dep);
                    const needsConfirm = dep.unregisteredImplicit && !dep.confirmed;
                    return (
                      <div
                        key={dep.id}
                        className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                        style={{
                          borderBottom:
                            idx === unitDeps.length - 1
                              ? 'none'
                              : '1px solid var(--border-hairline)',
                        }}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className="font-mono-tabular text-[13px] font-medium truncate"
                            style={{ color: 'var(--text-primary)' }}
                          >
                            {dep.targetName}
                          </span>
                          <Badge tone={meta.tone}>{meta.label}</Badge>
                        </div>
                        {needsConfirm ? (
                          <HoldToConfirm
                            variant="secondary"
                            label="Hold to Confirm"
                            holdingLabel="Confirming…"
                            durationSec={0.85}
                            disabled={confirmingDepId === dep.id}
                            onConfirm={() => handleConfirmDep(dep.id)}
                          />
                        ) : (
                          <StatusDot tone="ok" label="Registered" />
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="space-y-3">
              <h2
                className="text-[14px] font-semibold tracking-[-0.015em]"
                style={{ color: 'var(--text-primary)' }}
              >
                Cloud Onboarding Tickets
              </h2>
              <ProgressTracker
                key={unit.id}
                title="Cloud Onboarding"
                steps={unit.onboardingSteps.map((s): ProgressStep => ({
                  id: s.id,
                  label: s.ticketId
                    ? `${s.system} · ${s.title} (${s.ticketId})`
                    : `${s.system} · ${s.title}`,
                  done: s.status === 'DONE',
                  icon: getOnboardingStepIcon(s.status),
                }))}
              />
            </section>
          </div>
        )}

        {activeTab === 'commands' && (
          <div className="max-w-3xl space-y-3">
            <h2
              className="text-[14px] font-semibold tracking-[-0.015em]"
              style={{ color: 'var(--text-primary)' }}
            >
              Local CLI Commands · {unit.code}
            </h2>
            <CopyCommandBar
              command={unit.localCommands.verify}
              onCopy={() => notifyCopied('verify command')}
            />
            <CopyCommandBar
              command={`factory kit wiki . --app ${unit.code}`}
              onCopy={() => notifyCopied('wiki sync command')}
            />
            <CopyCommandBar
              command={`factory scan . --app-id ${unit.code} && factory graph export > .factory/graph.json`}
              onCopy={() => notifyCopied('graph extract command')}
            />
            {unit.localCommands.kitUpgrade && (
              <CopyCommandBar
                command={unit.localCommands.kitUpgrade}
                onCopy={() => notifyCopied('kit upgrade command')}
              />
            )}
          </div>
        )}
      </div>
    </section>
  );
}

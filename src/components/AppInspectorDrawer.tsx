import { useQuery } from '@tanstack/react-query';
import { fetchWiki, factoryQueryKeys } from '@/lib/factoryApi';
import { useId, useState } from 'react';
import {
  ArrowUpRight,
  ArrowsClockwise,
  BookmarkSimple,
  Check,
  CheckCircle,
  Clock,
  GitPullRequest,
  Lock,
  TerminalWindow,
  Warning,
} from '@phosphor-icons/react';
import { useFactory } from '@/data/store';
import {
  STAGE_LABELS,
  STAGE_ORDER,
  type AgentCorePrReview,
  type DependencyFact,
  type InspectorTab,
  type MigrationUnit,
  type OnboardingStep,
  type TracePrItem,
} from '@/data/types';
import { shortHash } from '@/lib/crypto';
import { AppIcon } from './ui/Icon';
import {
  Badge,
  Button,
  CopyCommandBar,
  EmptyState,
  HairlineTabs,
  StatusDot,
  type SignalTone,
} from './ui/Primitives';
import { SlideDrawer } from './ui/SlideDrawer';
import { AgentTrail, type TrailStep } from './uipros/agent-trail-clean';
import { BlurCrossfade } from './uipros/blur-crossfade';
import { ProgressTracker, type ProgressStep } from './uipros/progress-tracker-clean';
import { ShimmerText } from './uipros/shimmer-loader';
import { TraceWaterfall, type TraceSpan } from './uipros/trace-waterfall-clean';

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
      return <AppIcon icon={CheckCircle} weight="duotone" />;
    case 'BLOCKED':
      return <AppIcon icon={Lock} weight="duotone" />;
    case 'WAITING_APPROVAL':
      return <AppIcon icon={Clock} weight="duotone" />;
    case 'READY':
      return <AppIcon icon={BookmarkSimple} weight="duotone" />;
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

function buildUnitAgentTrail(unit: MigrationUnit): TrailStep[] {
  const stageIdx = STAGE_ORDER.indexOf(unit.observedStage);
  const freshClaims = Math.max(
    0,
    unit.knowledge.totalClaimsCount - unit.knowledge.staleClaimsCount,
  );
  return [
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
  ];
}

export function AppInspectorDrawer() {
  const {
    units,
    dependencies,
    inspectorUnitId,
    inspectorTab,
    openInspector,
    closeInspector,
    confirmDependencyFact,
    triggerAgentCorePrReview,
    evaluateCutoverDbLock,
    notifyCopied,
  } = useFactory();

  const tabPrefix = useId();
  const [reviewingPr, setReviewingPr] = useState<string | null>(null);
  const [confirmingDepId, setConfirmingDepId] = useState<string | null>(null);
  const [lastUnitId, setLastUnitId] = useState<string | null>(inspectorUnitId);

  if (inspectorUnitId !== null && inspectorUnitId !== lastUnitId) {
    setLastUnitId(inspectorUnitId);
  }

  const activeUnitId = inspectorUnitId ?? lastUnitId;
  const unit = activeUnitId ? (units.find((u) => u.id === activeUnitId) ?? null) : null;
  const isDrawerOpen = Boolean(inspectorUnitId && unit);

  const unitDeps = unit ? dependencies.filter((d) => d.unitId === unit.id) : [];
  const unconfirmedDepsCount = unitDeps.filter(
    (d) => !d.confirmed || d.unregisteredImplicit,
  ).length;
  const dbLock = unit ? evaluateCutoverDbLock(unit.id) : { locked: false, blockingTables: [] };

  const plannedIdx = unit ? STAGE_ORDER.indexOf(unit.plannedStage) : 0;
  const observedIdx = unit ? STAGE_ORDER.indexOf(unit.observedStage) : 0;
  const controlledIdx = unit ? STAGE_ORDER.indexOf(unit.controlledStage) : 0;

  const observedLag = observedIdx < plannedIdx;
  const controlledLag = controlledIdx < plannedIdx;

  const wikiQuery = useQuery({
    queryKey: factoryQueryKeys.wiki(unit?.code ?? ''),
    queryFn: () => fetchWiki(unit?.code ?? ''),
    enabled: isDrawerOpen && inspectorTab === 'knowledge',
    retry: false,
  });
  const wiki = wikiQuery.data;

  const handleRerunAutoReview = async (prNumber: string) => {
    if (!unit || reviewingPr) return;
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

  const tabOptions = unit
    ? [
        {
          id: `${tabPrefix}-tab-trace`,
          value: 'trace' as const,
          label: 'Trace',
          count: unit.activePrs.length,
        },
        { id: `${tabPrefix}-tab-knowledge`, value: 'knowledge' as const, label: 'Knowledge' },
        {
          id: `${tabPrefix}-tab-deps`,
          value: 'deps' as const,
          label: 'Dependencies',
          count: unitDeps.length,
        },
        { id: `${tabPrefix}-tab-commands`, value: 'commands' as const, label: 'CLI' },
      ]
    : [];

  return (
    <SlideDrawer
      open={isDrawerOpen}
      onClose={closeInspector}
      width="lg"
      title={unit ? `${unit.code} ${unit.name}` : 'Application'}
      badge={
        unit ? (
          <div className="flex items-center gap-2">
            <Badge mono>{unit.wave}</Badge>
            <Badge tone={unit.disposition === 'Modernize' ? 'accent' : 'neutral'}>
              {unit.disposition}
            </Badge>
          </div>
        ) : undefined
      }
      tabs={
        unit ? (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-3">
              <div>
                <div className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                  Planned
                </div>
                <div
                  className="mt-0.5 text-[12.5px] font-semibold"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {STAGE_LABELS[unit.plannedStage]}
                </div>
              </div>
              <div>
                <div className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                  Observed
                </div>
                <div
                  className="mt-0.5 text-[12.5px] font-semibold"
                  style={{ color: observedLag ? 'var(--rose-text)' : 'var(--text-primary)' }}
                >
                  {STAGE_LABELS[unit.observedStage]}
                </div>
              </div>
              <div>
                <div className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                  Controlled
                </div>
                <div
                  className="mt-0.5 text-[12.5px] font-semibold"
                  style={{ color: controlledLag ? 'var(--rose-text)' : 'var(--text-primary)' }}
                >
                  {STAGE_LABELS[unit.controlledStage]}
                </div>
              </div>
            </div>

            <HairlineTabs<InspectorTab>
              ariaLabel="Application inspector tabs"
              size="sm"
              value={inspectorTab}
              onChange={(nextTab) => openInspector(unit.id, nextTab)}
              options={tabOptions}
            />
          </div>
        ) : undefined
      }
      footer={
        unit ? (
          <>
            <span
              className="font-mono-tabular text-[11.5px]"
              style={{ color: 'var(--text-secondary)' }}
            >
              {unit.jiraKey} · {unit.agentKitVersion}
            </span>
            <div className="flex items-center gap-2">
              {inspectorTab !== 'commands' && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => openInspector(unit.id, 'commands')}
                >
                  <AppIcon icon={TerminalWindow} />
                  <span>CLI</span>
                </Button>
              )}
              <Button variant="ghost" size="sm" onClick={closeInspector}>
                Close
              </Button>
            </div>
          </>
        ) : undefined
      }
    >
      {unit && (
        <div className="space-y-4">
          {unit.blockerSummary && (
            <div
              className="flex items-center gap-2.5 rounded-[7px] px-3 py-2 text-[12px]"
              style={{
                backgroundColor:
                  unit.riskLevel === 'HIGH'
                    ? 'var(--signal-danger-soft)'
                    : 'var(--signal-warn-soft)',
                border:
                  unit.riskLevel === 'HIGH'
                    ? '1px solid var(--signal-danger-line)'
                    : '1px solid var(--signal-warn-line)',
                color: unit.riskLevel === 'HIGH' ? 'var(--rose-text)' : 'var(--amber-text)',
              }}
            >
              <AppIcon
                icon={Warning}
                weight="duotone"
                style={{
                  color: unit.riskLevel === 'HIGH' ? 'var(--rose-text)' : 'var(--amber-text)',
                }}
              />
              <span className="font-medium">{unit.blockerSummary}</span>
            </div>
          )}

          <BlurCrossfade id={`${unit.id}:${inspectorTab}`} duration={160} blur={2} morph="none">
            {inspectorTab === 'trace' && (
              <div className="space-y-4">
                <section className="space-y-2.5">
                  <AgentTrail
                    title={`${unit.code} Execution Trail`}
                    agent={{ name: `agent-kit ${unit.agentKitVersion}` }}
                    steps={buildUnitAgentTrail(unit)}
                  />
                </section>

                <section className="space-y-2.5">
                  <h3
                    className="text-[12.5px] font-semibold tracking-[-0.015em]"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    Active Pull Requests
                  </h3>
                  {unit.activePrs.length === 0 ? (
                    <EmptyState
                      icon={<AppIcon icon={GitPullRequest} />}
                      title="No active pull requests"
                    />
                  ) : (
                    <div className="space-y-3">
                      {unit.activePrs.map((pr) => {
                        const review = getReviewTone(pr.reviewState);
                        const isRerunning = reviewingPr === pr.prNumber;
                        const traceData = pr.autoReview
                          ? buildAutoReviewTrace(pr, pr.autoReview, isRerunning)
                          : null;

                        return (
                          <article
                            key={pr.prNumber}
                            className="rounded-[7px] p-3.5 space-y-3"
                            style={{
                              background: 'var(--bg-surface)',
                              border: '1px solid var(--border-hairline)',
                            }}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className="font-mono-tabular text-[13px] font-semibold"
                                  style={{ color: 'var(--text-primary)' }}
                                >
                                  {pr.prNumber}
                                </span>
                                <Badge mono>{pr.wpCode}</Badge>
                                <Badge mono>{pr.jiraKey}</Badge>
                              </div>
                              <StatusDot tone={review.tone} label={review.label} />
                            </div>

                            <p
                              className="text-[12.5px] font-medium"
                              style={{ color: 'var(--text-primary)' }}
                            >
                              {pr.title}
                            </p>

                            {pr.autoReview && traceData && (
                              <div className="space-y-2.5">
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
                                    variant="ghost"
                                    size="xs"
                                    disabled={isRerunning}
                                    onClick={() => void handleRerunAutoReview(pr.prNumber)}
                                  >
                                    <AppIcon icon={ArrowsClockwise} />
                                    <span>
                                      {isRerunning ? (
                                        <ShimmerText duration={1.4}>Running…</ShimmerText>
                                      ) : (
                                        'Re-run'
                                      )}
                                    </span>
                                  </Button>
                                </div>
                                <TraceWaterfall
                                  key={pr.prNumber}
                                  title="AgentCore MicroVM"
                                  root={traceData.root}
                                  now={traceData.now}
                                />
                              </div>
                            )}

                            <div className="flex items-center justify-between text-[11.5px] font-mono-tabular">
                              <span style={{ color: 'var(--text-secondary)' }}>{pr.branch}</span>
                              <a
                                href={pr.url}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 no-underline hover:underline"
                                style={{ color: 'var(--accent-text)' }}
                              >
                                <span>GHE PR</span>
                                <AppIcon
                                  icon={ArrowUpRight}
                                  style={{ color: 'var(--accent-text)' }}
                                />
                              </a>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </section>

                <section
                  className="space-y-2.5 pt-3"
                  style={{ borderTop: '1px solid var(--border-hairline)' }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3
                      className="text-[12.5px] font-semibold tracking-[-0.015em]"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      WP-00 Baseline
                    </h3>
                    <StatusDot
                      tone={getWp00Tone(unit.wp00.status).tone}
                      label={getWp00Tone(unit.wp00.status).label}
                    />
                  </div>
                  <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-[12px]">
                    <div>
                      <dt className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                        Mode
                      </dt>
                      <dd className="mt-0.5 font-medium" style={{ color: 'var(--text-primary)' }}>
                        {unit.wp00.mode}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                        Build Time
                      </dt>
                      <dd
                        className="mt-0.5 font-mono-tabular font-medium"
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
                          className="mt-0.5 font-mono-tabular"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          {shortHash(unit.wp00.sha256, 12)}
                        </dd>
                      </div>
                    )}
                  </dl>
                </section>
              </div>
            )}

            {inspectorTab === 'knowledge' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <h3
                    className="text-[12.5px] font-semibold tracking-[-0.015em]"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    OpenWiki · Graphify
                  </h3>
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={wikiQuery.isFetching}
                    onClick={() => void wikiQuery.refetch()}
                  >
                    <AppIcon icon={ArrowsClockwise} />
                    <span>{wikiQuery.isFetching ? 'Loading…' : 'Refresh index'}</span>
                  </Button>
                </div>
                {wikiQuery.isError && <p role="status">OpenWiki is unavailable. Check the Factory server and refresh the index.</p>}
                {wiki && (
                  <>
                    <p className="text-[12px]">
                      {wiki.source === 'published_snapshot' ? 'Published snapshot' : 'Reference fixture'}
                      {' · '}{wiki.claimCount} claims · {wiki.claims.filter((c) => c.verified).length} verified
                    </p>
                    {wiki.publishedWiki && (
                      <pre className="mcp-well whitespace-pre-wrap p-3.5 text-[11.5px]">
                        {wiki.publishedWiki.markdown}
                      </pre>
                    )}
                    {wiki.claimCount === 0 && <p>No grounded claims recorded for {unit.code}.</p>}
                    <ul className="space-y-1 text-[12px]">
                      {wiki.claims.slice(0, 5).map((claim) =>
                        <li key={claim.id}>{claim.summary} · <code>{claim.filePath}:L{claim.line}</code></li>
                      )}
                    </ul>
                    {wiki.claimCount > 5 && <p>Showing the first 5 of {wiki.claimCount} claims.</p>}
                  </>
                )}
              </div>
            )}

            {inspectorTab === 'deps' && (
              <div className="space-y-4">
                {dbLock.locked && (
                  <div
                    className="flex items-center gap-2.5 rounded-[7px] px-3 py-2 text-[12px]"
                    style={{
                      backgroundColor: 'var(--signal-danger-soft)',
                      border: '1px solid var(--signal-danger-line)',
                      color: 'var(--rose-text)',
                    }}
                  >
                    <AppIcon icon={Lock} weight="duotone" style={{ color: 'var(--rose-text)' }} />
                    <span>
                      Cutover locked: {dbLock.blockingTables.map((t) => t.name).join(', ')}
                    </span>
                  </div>
                )}

                <section className="space-y-2.5">
                  <h3
                    className="text-[12.5px] font-semibold tracking-[-0.015em]"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    Dependencies
                  </h3>
                  {unitDeps.length === 0 ? (
                    <EmptyState title="No cross-app dependencies" />
                  ) : (
                    <div className="space-y-1">
                      {unitDeps.map((dep) => {
                        const meta = getDepSourceMeta(dep);
                        const needsConfirm = dep.unregisteredImplicit && !dep.confirmed;
                        return (
                          <div
                            key={dep.id}
                            className="flex items-center justify-between gap-3 py-2"
                            style={{ borderBottom: '1px solid var(--border-hairline)' }}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className="font-mono-tabular text-[12px] font-medium truncate"
                                style={{ color: 'var(--text-primary)' }}
                              >
                                {dep.targetName}
                              </span>
                              <Badge tone={meta.tone}>{meta.label}</Badge>
                            </div>
                            {needsConfirm ? (
                              <Button
                                variant="primary"
                                size="xs"
                                disabled={confirmingDepId === dep.id}
                                onClick={() => void handleConfirmDep(dep.id)}
                              >
                                <AppIcon icon={Check} weight="bold" />
                                <span>Confirm</span>
                              </Button>
                            ) : (
                              <StatusDot tone="ok" label="Registered" />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                <section className="space-y-2.5">
                  <h3
                    className="text-[12.5px] font-semibold tracking-[-0.015em]"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    Onboarding Tickets
                  </h3>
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

            {inspectorTab === 'commands' && (
              <div className="space-y-3">
                <CopyCommandBar
                  command={unit.localCommands.verify}
                  onCopy={() => notifyCopied('verify command')}
                />
                <CopyCommandBar
                  command={`factory kit wiki . --app ${unit.code}`}
                  onCopy={() => notifyCopied('wiki sync command')}
                />
                <CopyCommandBar
                  command={`factory scan . --app-id ${unit.code} && factory graph-export > .factory/graph.json`}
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
          </BlurCrossfade>

          {unconfirmedDepsCount > 0 && inspectorTab !== 'deps' && (
            <div className="pt-1">
              <Button variant="secondary" size="sm" onClick={() => openInspector(unit.id, 'deps')}>
                Review {unconfirmedDepsCount} implicit dependencies
              </Button>
            </div>
          )}
        </div>
      )}
    </SlideDrawer>
  );
}

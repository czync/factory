import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowUpRight,
  ArrowsOutLineVertical,
  CaretRight,
  ChartBar,
  ChartLineUp,
  CheckCircle,
  Clock,
  Database,
  GitPullRequest,
  LockSimple,
  SquaresFour,
  WarningCircle,
} from '@phosphor-icons/react';
import {
  CURRENT_MIGRATION_MONTH,
  MIGRATION_WAVES,
  PORTFOLIO_TOTALS,
  ROADMAP_TIMELINE_MONTHS,
  TARGET_CUTOVER_MONTH,
  type MigrationWave,
  type RoadmapFilter,
  type WaveAppItem,
  type WaveTone,
} from '@/data/factoryWorkspaceData';
import { useFactory } from '@/data/store';
import { EASE_CALM } from '@/lib/motion';
import { AgentProgressRing } from '@/components/uipros/agent-progress-ring';
import { BlurCrossfade } from '@/components/uipros/blur-crossfade';
import { CompactBreakdown } from '@/components/uipros/compact-breakdown-clean';
import { NumberTicker } from '@/components/uipros/number-ticker';
import { PlanVsActual, type PlanStep } from '@/components/uipros/plan-vs-actual-clean';
import { SegmentedControl, type SegmentOption } from '@/components/uipros/segmented-control-clean';
import { TrendChart, type TrendSeries } from '@/components/uipros/trend-chart-clean';

const TIMELINE_MIN_MONTH = 2;
const TIMELINE_MAX_MONTH = 24;
const TIMELINE_SPAN = TIMELINE_MAX_MONTH - TIMELINE_MIN_MONTH;
const PLANNED_CUTOVER_BASELINE_MONTH = 22;

type RoadmapViewMode = 'timeline' | 'variance' | 'tile';
type BreakdownPeriodId = 'status' | 'track';

const BURNUP_TOOLTIP_LABELS = [
  'Month 2 · Discovery',
  'Month 4 · Current (Now)',
  'Month 6 · W1 Lift',
  'Month 8 · W1 Cutover',
  'Month 10 · W2 Sybase Gate',
  'Month 12 · W2 Cutover',
  'Month 15 · W3 Modernize',
  'Month 18 · Core Cutover',
  'Month 22 · Planned Baseline',
  'Month 24 · Projected Target',
];
const BURNUP_LABELS = ['M2', 'M4', 'M6', 'M8', 'M10', 'M12', 'M15', 'M18', 'M22', 'M24'];
const BURNUP_SERIES: TrendSeries[] = [
  {
    label: 'Planned Baseline',
    values: [4, 14, 24, 34, 44, 52, 62, 70, 78, 78],
    previous: true,
  },
  {
    label: 'Actual / Projected',
    values: [4, 10, 19, 29, 38, 47, 57, 66, 73, 78],
    color: 'var(--accent)',
  },
];

const MONTH_MS = 60_000;
const WAVE_PLAN_STEPS: PlanStep[] = [
  {
    id: 'W0',
    title: 'W0 · Foundation & Sybase Discovery',
    plan: 2 * MONTH_MS,
    start: 0,
    end: 4 * MONTH_MS,
  },
  {
    id: 'W1',
    title: 'W1 · As-Is Lift Batch',
    plan: 5 * MONTH_MS,
    deps: ['W0'],
    start: 3.5 * MONTH_MS,
  },
  {
    id: 'W2',
    title: 'W2 · Sybase Co-Located',
    plan: 6 * MONTH_MS,
    deps: ['W1'],
  },
  {
    id: 'W3',
    title: 'W3 · Modernize Track',
    plan: 5 * MONTH_MS,
    deps: ['W2'],
  },
  {
    id: 'W4',
    title: 'W4 · Core Cutover & Retire',
    plan: 4 * MONTH_MS,
    deps: ['W3'],
  },
];

export function monthToPercent(month: number): number {
  const clamped = Math.max(TIMELINE_MIN_MONTH, Math.min(TIMELINE_MAX_MONTH, month));
  return ((clamped - TIMELINE_MIN_MONTH) / TIMELINE_SPAN) * 100;
}

function getToneDotColor(tone: WaveTone): string {
  switch (tone) {
    case 'emerald':
      return 'var(--emerald)';
    case 'accent':
      return 'var(--accent)';
    case 'amber':
      return 'var(--amber)';
    case 'muted':
      return 'var(--text-tertiary)';
  }
}

function getToneTextColor(tone: WaveTone): string {
  switch (tone) {
    case 'emerald':
      return 'var(--emerald-text)';
    case 'accent':
      return 'var(--accent-text)';
    case 'amber':
      return 'var(--amber-text)';
    case 'muted':
      return 'var(--text-secondary)';
  }
}

function getBarStyle(tone: WaveTone): {
  background: string;
  borderColor: string;
  color: string;
  railColor: string;
} {
  switch (tone) {
    case 'emerald':
      return {
        background: 'var(--emerald-soft)',
        borderColor: 'var(--signal-ok-line)',
        color: 'var(--emerald-text)',
        railColor: 'var(--emerald)',
      };
    case 'accent':
      return {
        background: 'var(--accent-soft)',
        borderColor: 'var(--accent-border)',
        color: 'var(--accent-text)',
        railColor: 'var(--accent)',
      };
    case 'amber':
      return {
        background: 'var(--amber-soft)',
        borderColor: 'var(--signal-warn-line)',
        color: 'var(--amber-text)',
        railColor: 'var(--amber)',
      };
    case 'muted':
      return {
        background: 'var(--bg-subtle)',
        borderColor: 'var(--border-strong)',
        color: 'var(--text-primary)',
        railColor: 'var(--text-tertiary)',
      };
  }
}

function getWp00BadgeStyle(status: WaveAppItem['wp00Status']): {
  color: string;
  background: string;
} {
  switch (status) {
    case 'Verified':
      return { color: 'var(--emerald-text)', background: 'var(--emerald-soft)' };
    case 'In Progress':
    case 'Spec Review':
      return { color: 'var(--accent-text)', background: 'var(--accent-soft)' };
    case 'Blocked (DB)':
      return { color: 'var(--amber-text)', background: 'var(--amber-soft)' };
    default:
      return { color: 'var(--text-secondary)', background: 'var(--bg-subtle)' };
  }
}

function matchesFilter(wave: MigrationWave, filter: RoadmapFilter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'as-is':
      return wave.appCounts.asIs > 0;
    case 'modernize':
      return wave.appCounts.modernize > 0;
    case 'db-locked':
      return wave.dbLocked;
  }
}

function filterWaveApps(apps: WaveAppItem[], filter: RoadmapFilter): WaveAppItem[] {
  switch (filter) {
    case 'all':
      return apps;
    case 'as-is':
      return apps.filter((app) => app.strategy === 'as-is');
    case 'modernize':
      return apps.filter((app) => app.strategy === 'modernize');
    case 'db-locked':
      return apps.filter((app) => app.dbLockTable !== null);
  }
}

const FILTER_LABELS: Record<RoadmapFilter, string> = {
  all: 'All Waves',
  'as-is': 'As-Is',
  modernize: 'Modernize',
  'db-locked': 'DB Locked',
};

const STRATEGY_LABELS: Record<WaveAppItem['strategy'], string> = {
  'as-is': 'As-Is',
  modernize: 'Modernize',
  retire: 'Retire',
};

function TimelineGrid() {
  return (
    <>
      {ROADMAP_TIMELINE_MONTHS.map((tick) => {
        if (tick.month === TIMELINE_MIN_MONTH) return null;
        return (
          <div
            key={tick.month}
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 w-px"
            style={{
              left: `${monthToPercent(tick.month)}%`,
              background: 'var(--line-subtle)',
            }}
          />
        );
      })}
    </>
  );
}

export function RoadmapPage() {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const navigate = useNavigate();
  const {
    units,
    onboardingApps,
    batchRecipes,
    decisionQueue,
    focusedRoadmapWaveId,
    openInspector,
    setSelectedOnboardingAppId,
    pushToast,
  } = useFactory();

  const [activeFilter, setActiveFilter] = useState<RoadmapFilter>('all');
  const [viewMode, setViewMode] = useState<RoadmapViewMode>('timeline');
  const [breakdownPeriod, setBreakdownPeriod] = useState<BreakdownPeriodId>('status');
  const [expandedWaves, setExpandedWaves] = useState<Record<string, boolean>>({
    W1: true,
  });
  const [appliedFocusWave, setAppliedFocusWave] = useState<string | null>(null);
  const waveRowRefs = useRef<Record<string, HTMLDivElement | null>>({});

  if (focusedRoadmapWaveId && focusedRoadmapWaveId !== appliedFocusWave) {
    setAppliedFocusWave(focusedRoadmapWaveId);
    if (viewMode !== 'timeline') setViewMode('timeline');
    if (activeFilter !== 'all') setActiveFilter('all');
    if (!expandedWaves[focusedRoadmapWaveId]) {
      setExpandedWaves((prev) => ({ ...prev, [focusedRoadmapWaveId]: true }));
    }
  } else if (focusedRoadmapWaveId === null && appliedFocusWave !== null) {
    setAppliedFocusWave(null);
  }

  useEffect(() => {
    if (!focusedRoadmapWaveId) return;
    const el = waveRowRefs.current[focusedRoadmapWaveId];
    if (el) {
      el.scrollIntoView({
        behavior: prefersReducedMotion ? 'auto' : 'smooth',
        block: 'nearest',
      });
    }
  }, [focusedRoadmapWaveId, prefersReducedMotion]);

  const visibleWaves = useMemo(
    () => MIGRATION_WAVES.filter((wave) => matchesFilter(wave, activeFilter)),
    [activeFilter],
  );

  const allExpanded = useMemo(
    () => visibleWaves.length > 0 && visibleWaves.every((w) => expandedWaves[w.id]),
    [expandedWaves, visibleWaves],
  );

  const toggleAllWaves = () => {
    const next: Record<string, boolean> = {};
    for (const w of visibleWaves) {
      next[w.id] = !allExpanded;
    }
    setExpandedWaves((prev) => ({ ...prev, ...next }));
  };

  const toggleWave = (waveId: string) => {
    setExpandedWaves((prev) => ({
      ...prev,
      [waveId]: !prev[waveId],
    }));
  };

  const handleOpenApp = (app: WaveAppItem, waveId: string) => {
    const matchedUnit = units.find((u) => u.id === app.id || u.code === app.id);
    if (matchedUnit) {
      openInspector(matchedUnit.id, 'trace');
      return;
    }
    const matchedOnboarding = onboardingApps.find((o) => o.id === app.id);
    if (matchedOnboarding) {
      setSelectedOnboardingAppId(matchedOnboarding.id);
      void navigate({ to: '/onboarding' });
      pushToast('info', `Opened ${app.id} in Onboarding`, `${app.name} · ${app.harnessStage}`);
      return;
    }
    pushToast(
      'info',
      `${app.id} · ${app.name}`,
      `${waveId} evidence ledger · ${app.prMerged}/${app.prTotal} PRs · ${app.harnessStage}`,
    );
  };

  const nowLeftPercent = monthToPercent(CURRENT_MIGRATION_MONTH);
  const planBaselinePercent = monthToPercent(PLANNED_CUTOVER_BASELINE_MONTH);

  const filterTabs: ReadonlyArray<{ id: RoadmapFilter; label: string; count: number }> = [
    { id: 'all', label: 'All Waves', count: PORTFOLIO_TOTALS.total },
    { id: 'as-is', label: 'As-Is Lift', count: PORTFOLIO_TOTALS.asIs },
    { id: 'modernize', label: 'Modernize', count: PORTFOLIO_TOTALS.modernize },
    { id: 'db-locked', label: 'Sybase Locked', count: PORTFOLIO_TOTALS.dbLockedWaves },
  ];

  const portfolioStats = useMemo(() => {
    const allWaveApps = MIGRATION_WAVES.flatMap((w) => w.apps);
    const verifiedApps = allWaveApps.filter((a) => a.wp00Status === 'Verified').length;
    const blockedApps = allWaveApps.filter((a) => a.wp00Status === 'Blocked (DB)').length;
    const inProgressApps = allWaveApps.length - verifiedApps - blockedApps;

    const avgWaveProgress = Math.round(
      MIGRATION_WAVES.reduce((sum, w) => sum + w.progress, 0) / MIGRATION_WAVES.length,
    );

    const openPrs = batchRecipes.reduce(
      (s, r) => s + r.repos.filter((repo) => repo.status === 'pr-open').length,
      0,
    );
    const mergedPrs = batchRecipes.reduce(
      (s, r) => s + r.repos.filter((repo) => repo.status === 'merged').length,
      0,
    );
    const readyPrs = batchRecipes.reduce(
      (s, r) => s + r.repos.filter((repo) => repo.status === 'ready').length,
      0,
    );

    const completedOnboard = onboardingApps.filter((a) =>
      a.steps.every((st) => st.status === 'completed'),
    ).length;
    const activeOnboard = onboardingApps.length - completedOnboard;

    const openGates = decisionQueue.filter((d) => d.status === 'PENDING').length;
    const resolvedGates = decisionQueue.length - openGates;

    return {
      avgWaveProgress,
      verifiedApps,
      blockedApps,
      inProgressApps,
      trackedApps: allWaveApps.length,
      openPrs,
      mergedPrs,
      readyPrs,
      completedOnboard,
      activeOnboard,
      openGates,
      resolvedGates,
    };
  }, [batchRecipes, decisionQueue, onboardingApps]);

  const priorityUnit = units[0];
  const scheduleSlipMonths = TARGET_CUTOVER_MONTH - PLANNED_CUTOVER_BASELINE_MONTH;
  const isOnTrack = scheduleSlipMonths <= 0 && PORTFOLIO_TOTALS.dbLockedWaves === 0;
  const onTrackWavesCount = MIGRATION_WAVES.filter((w) => !w.dbLocked).length;

  const breakdownItems = useMemo(
    () =>
      breakdownPeriod === 'status'
        ? [
            { id: 'verified', label: 'Migrated / Verified', value: 29, color: 'var(--emerald)' },
            { id: 'active', label: 'In Progress', value: 24, color: 'var(--accent)' },
            { id: 'gated', label: 'Sybase DB-Gated', value: 14, color: 'var(--amber)' },
            { id: 'queued', label: 'Scheduled (W3–W4)', value: 11, color: 'var(--border-strong)' },
          ]
        : [
            {
              id: 'as-is',
              label: 'As-Is Lift & Shift',
              value: PORTFOLIO_TOTALS.asIs,
              color: 'var(--accent)',
            },
            {
              id: 'modernize',
              label: 'Cloud Modernize',
              value: PORTFOLIO_TOTALS.modernize,
              color: 'var(--emerald)',
            },
            {
              id: 'retire',
              label: 'Decommission / Retire',
              value: PORTFOLIO_TOTALS.retire,
              color: 'var(--amber)',
            },
          ],
    [breakdownPeriod],
  );

  return (
    <section className="marlow-page" aria-label="Migration Roadmap">
      {/* Marlow Breadcrumbs */}
      <div className="marlow-crumbs">
        <Link to="/">Workspace</Link>
        <span className="marlow-crumbs-sep">›</span>
        <span>Roadmap</span>
        <span className="marlow-crumbs-sep">›</span>
        <span className="marlow-crumbs-cur">Executive Dashboard</span>
      </div>

      {/* Marlow Title + Primary Actions Row */}
      <div className="marlow-title-row">
        <h1 className="marlow-h1">
          <span>Migration Roadmap:</span>
          <span className="marlow-h1-scope">Custody &amp; Core Cutover</span>
        </h1>

        <div className="marlow-actions">
          {viewMode === 'timeline' && (
            <button type="button" className="btn-secondary" onClick={toggleAllWaves}>
              <ArrowsOutLineVertical size={15} />
              <span>{allExpanded ? 'Collapse Waves' : 'Expand Waves'}</span>
            </button>
          )}
          {priorityUnit && (
            <button
              type="button"
              className="btn-primary"
              onClick={() => openInspector(priorityUnit.id, 'trace')}
            >
              <span>Inspect {priorityUnit.code}</span>
              <ArrowUpRight size={15} weight="bold" />
            </button>
          )}
        </div>
      </div>

      {/* Executive Status KPI Strip — Immediately answers "Are we on track?" */}
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <article className="marlow-card flex flex-col justify-between p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>
              Schedule Status
            </span>
            <span
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold"
              style={{
                background: isOnTrack ? 'var(--emerald-soft)' : 'var(--amber-soft)',
                color: isOnTrack ? 'var(--emerald-text)' : 'var(--amber-text)',
                border: isOnTrack
                  ? '1px solid var(--signal-ok-line)'
                  : '1px solid var(--signal-warn-line)',
              }}
            >
              {isOnTrack ? (
                <CheckCircle size={12} weight="fill" />
              ) : (
                <WarningCircle size={12} weight="fill" />
              )}
              <span>{isOnTrack ? 'On Track' : `At Risk · +${scheduleSlipMonths} mo`}</span>
            </span>
          </div>
          <div
            className="mt-2 flex items-baseline gap-2 font-mono text-[22px] font-bold tracking-tight tabular-nums"
            style={{ color: 'var(--text-primary)' }}
          >
            <span>M{CURRENT_MIGRATION_MONTH}</span>
            <span className="text-[13px] font-normal" style={{ color: 'var(--text-tertiary)' }}>
              / M{TARGET_CUTOVER_MONTH} target
            </span>
          </div>
          <p className="mt-1 text-[12px]" style={{ color: 'var(--text-secondary)' }}>
            Baseline M{PLANNED_CUTOVER_BASELINE_MONTH} → +{scheduleSlipMonths} mo from Sybase locks
          </p>
        </article>

        <article className="marlow-card flex flex-col justify-between p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>
              Portfolio Migrated
            </span>
            <AgentProgressRing completed={29} total={PORTFOLIO_TOTALS.total} busy size={18} />
          </div>
          <div
            className="mt-2 flex items-baseline gap-1.5 font-mono text-[22px] font-bold tracking-tight tabular-nums"
            style={{ color: 'var(--text-primary)' }}
          >
            <NumberTicker value={29} duration={320} />
            <span className="text-[13px] font-normal" style={{ color: 'var(--text-tertiary)' }}>
              / {PORTFOLIO_TOTALS.total} apps (37%)
            </span>
          </div>
          <p className="mt-1 text-[12px]" style={{ color: 'var(--text-secondary)' }}>
            Plan at M{CURRENT_MIGRATION_MONTH}: 33 apps (−4 variance)
          </p>
        </article>

        <article className="marlow-card flex flex-col justify-between p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>
              Wave Health
            </span>
            <span
              className="font-mono text-[11.5px] font-semibold tabular-nums"
              style={{ color: 'var(--emerald-text)' }}
            >
              {onTrackWavesCount}/{MIGRATION_WAVES.length} On Track
            </span>
          </div>
          <div
            className="mt-2 flex items-baseline gap-2 font-mono text-[22px] font-bold tracking-tight tabular-nums"
            style={{ color: 'var(--text-primary)' }}
          >
            <NumberTicker value={portfolioStats.avgWaveProgress} duration={320} />%
            <span className="text-[13px] font-normal" style={{ color: 'var(--text-tertiary)' }}>
              avg velocity
            </span>
          </div>
          <p className="mt-1 text-[12px]" style={{ color: 'var(--amber-text)' }}>
            {PORTFOLIO_TOTALS.dbLockedWaves} waves gated by shared Sybase tables
          </p>
        </article>

        <article className="marlow-card flex flex-col justify-between p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>
              Execution &amp; Gates
            </span>
            <Link
              to="/signoff"
              className="text-[11.5px] font-medium no-underline hover:underline"
              style={{ color: 'var(--accent-text)' }}
            >
              Review gates →
            </Link>
          </div>
          <div
            className="mt-2 flex items-baseline gap-2 font-mono text-[22px] font-bold tracking-tight tabular-nums"
            style={{ color: 'var(--text-primary)' }}
          >
            <NumberTicker value={portfolioStats.openGates} duration={280} />
            <span className="text-[13px] font-normal" style={{ color: 'var(--text-tertiary)' }}>
              open gates
            </span>
          </div>
          <p className="mt-1 text-[12px]" style={{ color: 'var(--text-secondary)' }}>
            {portfolioStats.openPrs} open PRs · {portfolioStats.mergedPrs} merged ·{' '}
            {portfolioStats.activeOnboard} onboarding
          </p>
        </article>
      </div>

      {/* Executive Interactive Charts Row: Burn-Up Trend + Portfolio Breakdown */}
      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] xl:items-stretch">
        <article className="marlow-card flex h-[396px] flex-col justify-between p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[14.5px] font-bold" style={{ color: 'var(--text-primary)' }}>
                Cutover Burn-Up · Actual vs Planned Baseline
              </h2>
              <p className="mt-0.5 text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
                Cumulative applications migrated across M2–M24 (dashed = M22 baseline)
              </p>
            </div>
            <div className="flex items-center gap-3 text-[12px]">
              <span
                className="inline-flex items-center gap-1.5"
                style={{ color: 'var(--text-secondary)' }}
              >
                <span
                  className="inline-block h-[2px] w-3.5 border-t-2 border-dashed"
                  style={{ borderColor: 'var(--text-tertiary)' }}
                />
                Planned
              </span>
              <span
                className="inline-flex items-center gap-1.5 font-medium"
                style={{ color: 'var(--accent-text)' }}
              >
                <span
                  className="inline-block h-[2.5px] w-3.5 rounded-full"
                  style={{ background: 'var(--accent)' }}
                />
                Actual / Projected
              </span>
            </div>
          </div>

          <TrendChart
            labels={BURNUP_LABELS}
            tooltipLabels={BURNUP_TOOLTIP_LABELS}
            series={BURNUP_SERIES}
            variant="area"
            height={186}
            defaultIndex={1}
            format={(n) => `${Math.round(n)} apps`}
            axisFormat={(n) => `${Math.round(n)}`}
            label="Cumulative migration burn-up chart comparing actual migrated applications against planned baseline"
          />
        </article>

        <div className="h-[396px] min-w-0">
          <CompactBreakdown
            title="Portfolio Breakdown"
            items={breakdownItems}
            periods={[
              { id: 'status', label: 'By Status' },
              { id: 'track', label: 'By Track' },
            ]}
            period={breakdownPeriod}
            onPeriodChange={(id) => setBreakdownPeriod(id as BreakdownPeriodId)}
            delta={-5.1}
            format={(v) => `${Math.round(v)} apps`}
            totalLabel="Total portfolio applications"
            className="roadmap-breakdown-card"
          />
        </div>
      </div>

      {/* Marlow Underline Filter Tabs (gliding spring indicator) */}
      <div className="mt-5">
        <SegmentedControl<RoadmapFilter>
          variant="underline"
          kind="tabs"
          size="md"
          value={activeFilter}
          onChange={setActiveFilter}
          aria-label="Filter migration waves"
          options={filterTabs.map(
            (tab): SegmentOption<RoadmapFilter> => ({
              value: tab.id,
              label: tab.label,
              count: tab.count,
            }),
          )}
        />
      </div>

      {/* Marlow View Toggle: Timeline | Plan vs Actual | Statistics */}
      <div className="my-4 inline-flex">
        <SegmentedControl<RoadmapViewMode>
          variant="tray"
          size="sm"
          value={viewMode}
          onChange={setViewMode}
          aria-label="Roadmap view mode"
          options={[
            { value: 'timeline', label: 'Timeline', icon: <ChartBar size={14} /> },
            { value: 'variance', label: 'Plan vs Actual', icon: <ChartLineUp size={14} /> },
            { value: 'tile', label: 'Statistics', icon: <SquaresFour size={14} /> },
          ]}
        />
      </div>

      <BlurCrossfade id={viewMode} duration={160} blur={3} morph="none">
      {viewMode === 'variance' ? (
        <div className="w-full">
          <PlanVsActual
            title="Wave Plan vs Actual Schedule Variance"
            task="Custody & Core Cutover (M2–M24)"
            steps={WAVE_PLAN_STEPS}
            now={CURRENT_MIGRATION_MONTH * MONTH_MS}
            formatTime={(ms) => `M${Math.round(ms / MONTH_MS)}`}
            className="!w-full !max-w-none"
          />
        </div>
      ) : viewMode === 'tile' ? (
        /* Marlow 3-Column Audit Statistics Grid */
        <div className="marlow-grid">
          <article className="marlow-tile">
            <h3>Portfolio Disposition Mix</h3>
            <div className="marlow-tile-big">
              <NumberTicker value={PORTFOLIO_TOTALS.total} duration={360} />
            </div>
            <div className="marlow-tile-cap">applications scheduled across W0–W4 waves</div>
            <dl className="marlow-tile-dl">
              <div className="marlow-tile-stat">
                <span>As-Is Lift &amp; Shift:</span>
                <b>{PORTFOLIO_TOTALS.asIs} apps</b>
              </div>
              <div className="marlow-tile-stat">
                <span>Cloud Modernize:</span>
                <b>{PORTFOLIO_TOTALS.modernize} apps</b>
              </div>
              <div className="marlow-tile-stat">
                <span>Decommission / Retire:</span>
                <b>{PORTFOLIO_TOTALS.retire} apps</b>
              </div>
            </dl>
          </article>

          <article className="marlow-tile">
            <h3>Wave Execution Velocity</h3>
            <div className="marlow-tile-big">
              <NumberTicker value={portfolioStats.avgWaveProgress} duration={360} />%
            </div>
            <div className="marlow-tile-cap">average completion across {MIGRATION_WAVES.length} program waves</div>
            <dl className="marlow-tile-dl">
              {MIGRATION_WAVES.map((w) => (
                <div key={w.id} className="marlow-tile-stat">
                  <span>
                    {w.id} · {w.title}:
                  </span>
                  <b className={w.dbLocked ? 'mid' : undefined}>{w.progress}%</b>
                </div>
              ))}
            </dl>
          </article>

          <article className="marlow-tile">
            <h3>WP-00 Golden Baseline</h3>
            <div className="marlow-tile-big">
              <NumberTicker value={portfolioStats.verifiedApps} duration={360} />
            </div>
            <div className="marlow-tile-cap">
              featured wave units with dual-run parity verified
            </div>
            <dl className="marlow-tile-dl">
              <div className="marlow-tile-stat">
                <span>Parity Verified:</span>
                <b>{portfolioStats.verifiedApps}</b>
              </div>
              <div className="marlow-tile-stat">
                <span>In Progress / Spec Review:</span>
                <b>{portfolioStats.inProgressApps}</b>
              </div>
              <div className="marlow-tile-stat">
                <span>Blocked by Shared DB:</span>
                <b className="mid">{portfolioStats.blockedApps}</b>
              </div>
            </dl>
          </article>

          <article className="marlow-tile">
            <h3>Sybase Shared Table Locks</h3>
            <div className="marlow-tile-big">
              <NumberTicker value={PORTFOLIO_TOTALS.dbLockedWaves} duration={360} />
            </div>
            <div className="marlow-tile-cap">waves gated by cross-app Sybase write locks</div>
            <dl className="marlow-tile-dl">
              <div className="marlow-tile-stat">
                <span>dbo.position_lot_lock:</span>
                <b className="mid">Shared write lock</b>
              </div>
              <div className="marlow-tile-stat">
                <span>dbo.nav_daily_snapshot:</span>
                <b className="mid">Batch read/write</b>
              </div>
              <div className="marlow-tile-stat">
                <span>Isolated RDS Targets:</span>
                <b>Ready</b>
              </div>
            </dl>
          </article>

          <article className="marlow-tile">
            <h3>Deterministic Batch PRs</h3>
            <div className="marlow-tile-big">
              <NumberTicker value={portfolioStats.openPrs + portfolioStats.mergedPrs} duration={360} />
            </div>
            <div className="marlow-tile-cap">automated recipe pull requests opened or merged</div>
            <dl className="marlow-tile-dl">
              <div className="marlow-tile-stat">
                <span>Merged to target branch:</span>
                <b>{portfolioStats.mergedPrs}</b>
              </div>
              <div className="marlow-tile-stat">
                <span>Open PRs awaiting review:</span>
                <b className="mid">{portfolioStats.openPrs}</b>
              </div>
              <div className="marlow-tile-stat">
                <span>Ready for dry-run batch:</span>
                <b>{portfolioStats.readyPrs}</b>
              </div>
            </dl>
          </article>

          <article className="marlow-tile">
            <h3>Onboarding &amp; Sign-Off Gates</h3>
            <div className="marlow-tile-big">
              <NumberTicker value={portfolioStats.openGates} duration={360} />
            </div>
            <div className="marlow-tile-cap">human governance gates awaiting SME approval</div>
            <dl className="marlow-tile-dl">
              <div className="marlow-tile-stat">
                <span>Active onboarding queues:</span>
                <b className="mid">{portfolioStats.activeOnboard}</b>
              </div>
              <div className="marlow-tile-stat">
                <span>Simulated complete:</span>
                <b>{portfolioStats.completedOnboard}</b>
              </div>
              <div className="marlow-tile-stat">
                <span>Resolved approval gates:</span>
                <b>{portfolioStats.resolvedGates}</b>
              </div>
            </dl>
          </article>
        </div>
      ) : (
        /* Marlow Crisp White Card Wrapping Synchronized Wave Gantt */
        <div className="marlow-card flex flex-col">
          <div className="overflow-x-auto">
            {visibleWaves.length === 0 ? (
              <div className="flex min-h-[240px] flex-col items-center justify-center gap-3 px-6 py-12 text-center">
                <p className="text-[14px]" style={{ color: 'var(--text-secondary)' }}>
                  No waves match{' '}
                  <strong style={{ color: 'var(--text-primary)' }}>
                    {FILTER_LABELS[activeFilter]}
                  </strong>
                  .
                </p>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setActiveFilter('all')}
                >
                  Show all waves
                </button>
              </div>
            ) : (
              <div className="relative flex min-w-[1020px] flex-col">
                {/* Gantt Header Row */}
                <div
                  className="grid shrink-0 border-b"
                  style={{
                    gridTemplateColumns: '328px 1fr',
                    borderColor: 'var(--border-hairline)',
                    background: 'var(--bg-subtle)',
                  }}
                >
                  <div
                    className="sticky left-0 z-20 flex h-10 items-center justify-between border-r px-5 text-[12px] font-semibold"
                    style={{
                      borderColor: 'var(--border-hairline)',
                      background: 'var(--bg-subtle)',
                      color: 'var(--text-tertiary)',
                    }}
                  >
                    <span>Wave / Application Scope</span>
                    <span>Progress</span>
                  </div>

                  <div className="relative h-10 select-none">
                    <TimelineGrid />
                    {ROADMAP_TIMELINE_MONTHS.map((tick) => {
                      const leftPct = monthToPercent(tick.month);
                      const isEndEdge = tick.month === TIMELINE_MAX_MONTH;
                      const isPlanMarker = tick.month === PLANNED_CUTOVER_BASELINE_MONTH;
                      return (
                        <div
                          key={tick.month}
                          className="pointer-events-none absolute inset-y-0 flex items-center font-mono text-[11.5px] whitespace-nowrap tabular-nums"
                          style={{
                            left: `${leftPct}%`,
                            transform: isEndEdge
                              ? 'translateX(calc(-100% - 6px))'
                              : isPlanMarker
                                ? 'translateX(-50%)'
                                : 'translateX(6px)',
                            color: tick.isNow
                              ? 'var(--accent-text)'
                              : isPlanMarker
                                ? 'var(--amber-text)'
                                : 'var(--text-tertiary)',
                            fontWeight: tick.isNow || isPlanMarker ? 600 : 400,
                          }}
                        >
                          {tick.label}
                        </div>
                      );
                    })}
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute bottom-0 h-[5px] w-[5px] -translate-x-1/2 translate-y-1/2 rounded-full"
                      style={{
                        left: `${nowLeftPercent}%`,
                        background: 'var(--accent)',
                      }}
                    />
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute bottom-0 h-[5px] w-[5px] -translate-x-1/2 translate-y-1/2 rounded-full"
                      style={{
                        left: `${planBaselinePercent}%`,
                        background: 'var(--amber)',
                      }}
                    />
                  </div>
                </div>

                {/* Gantt Body Rows */}
                <div className="relative flex flex-col">
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 z-[2] grid"
                    style={{ gridTemplateColumns: '328px 1fr' }}
                  >
                    <div />
                    <div className="relative">
                      <div
                        className="absolute inset-y-0 w-px"
                        style={{
                          left: `${nowLeftPercent}%`,
                          background: 'var(--accent)',
                          opacity: 0.45,
                        }}
                      />
                      <div
                        className="absolute inset-y-0 w-0 border-l border-dashed"
                        style={{
                          left: `${planBaselinePercent}%`,
                          borderColor: 'var(--amber)',
                          opacity: 0.5,
                        }}
                      />
                    </div>
                  </div>

                  <AnimatePresence initial={false}>
                    {visibleWaves.map((wave, waveIdx) => {
                      const isExpanded = Boolean(expandedWaves[wave.id]);
                      const barLeft = monthToPercent(wave.startMonth);
                      const barWidth = Math.max(8, monthToPercent(wave.endMonth) - barLeft);
                      const barStyle = getBarStyle(wave.tone);
                      const visibleApps = filterWaveApps(wave.apps, activeFilter);
                      const hiddenCount = Math.max(0, wave.appCounts.total - wave.apps.length);
                      const plannedEndMonth =
                        wave.status === 'blocked'
                          ? Math.max(wave.startMonth + 4, wave.endMonth - 1.5)
                          : null;
                      const plannedEndPct = plannedEndMonth
                        ? monthToPercent(plannedEndMonth)
                        : null;

                      return (
                        <motion.div
                          key={wave.id}
                          ref={(el: HTMLDivElement | null) => {
                            waveRowRefs.current[wave.id] = el;
                          }}
                          layout="position"
                          initial={prefersReducedMotion ? false : { opacity: 0 }}
                          animate={{ opacity: 1 }}
                          exit={{ opacity: 0 }}
                          transition={
                            prefersReducedMotion
                              ? { duration: 0 }
                              : { duration: 0.12, ease: EASE_CALM }
                          }
                        >
                          {/* Wave Summary Row */}
                          <div
                            className="group grid border-b"
                            style={{
                              gridTemplateColumns: '328px 1fr',
                              borderColor: 'var(--border-hairline)',
                            }}
                          >
                            <button
                              type="button"
                              onClick={() => toggleWave(wave.id)}
                              aria-expanded={isExpanded}
                              data-expanded={isExpanded || undefined}
                              className="row-item-surface sticky left-0 z-10 flex h-[56px] w-full cursor-pointer items-center justify-between border-r px-5 text-left"
                              style={{ borderColor: 'var(--border-hairline)' }}
                            >
                              <div className="flex min-w-0 items-center gap-2.5">
                                <motion.span
                                  animate={{ rotate: isExpanded ? 90 : 0 }}
                                  transition={
                                    prefersReducedMotion
                                      ? { duration: 0 }
                                      : { duration: 0.12, ease: EASE_CALM }
                                  }
                                  className="flex h-4 w-4 shrink-0 items-center justify-center"
                                  style={{ color: 'var(--text-tertiary)' }}
                                >
                                  <CaretRight size={13} weight="bold" />
                                </motion.span>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2 text-[13.5px] font-semibold">
                                    <span
                                      className="h-[7px] w-[7px] shrink-0 rounded-full"
                                      style={{ background: getToneDotColor(wave.tone) }}
                                    />
                                    <span
                                      className="truncate"
                                      style={{ color: 'var(--text-primary)' }}
                                    >
                                      <span className="font-mono">{wave.id}</span> · {wave.title}
                                    </span>
                                    {wave.dbLocked && (
                                      <span
                                        className="inline-flex shrink-0 items-center gap-1 rounded-[5px] px-1.5 py-0.5 text-[11px] font-medium"
                                        style={{
                                          color: 'var(--amber-text)',
                                          background: 'var(--amber-soft)',
                                        }}
                                        title={wave.dbLockTables.join(', ')}
                                      >
                                        <LockSimple size={10} weight="bold" />
                                        DB Lock
                                      </span>
                                    )}
                                  </div>
                                  <div
                                    className="truncate text-[12px]"
                                    style={{ color: 'var(--text-secondary)' }}
                                  >
                                    {wave.evidenceSummary}
                                  </div>
                                </div>
                              </div>

                              <span className="ml-2 inline-flex shrink-0 items-center gap-1.5">
                                <AgentProgressRing
                                  completed={wave.progress}
                                  total={100}
                                  busy={wave.progress > 0 && wave.progress < 100 && !wave.dbLocked}
                                  size={16}
                                />
                                <span
                                  className="font-mono text-[12px] font-semibold tabular-nums"
                                  style={{ color: getToneTextColor(wave.tone) }}
                                >
                                  {wave.progress}%
                                </span>
                              </span>
                            </button>

                            {/* Right Gantt Track */}
                            <div
                              className="relative h-[56px]"
                              style={{
                                background: isExpanded ? 'var(--bg-subtle)' : 'var(--bg-surface)',
                              }}
                            >
                              <TimelineGrid />

                              {plannedEndPct !== null && (
                                <span
                                  aria-hidden="true"
                                  title={`Original baseline target: M${plannedEndMonth}`}
                                  className="pointer-events-none absolute top-[8px] bottom-[8px] z-[4] w-0 border-l border-dashed"
                                  style={{
                                    left: `${plannedEndPct}%`,
                                    borderColor: 'var(--amber)',
                                    opacity: 0.75,
                                  }}
                                />
                              )}

                              <button
                                type="button"
                                tabIndex={-1}
                                aria-hidden="true"
                                onClick={() => toggleWave(wave.id)}
                                className="absolute top-[12px] z-[3] flex h-[32px] cursor-pointer items-center justify-between overflow-hidden rounded-[6px] border px-2 text-[12px] font-medium whitespace-nowrap transition-opacity hover:opacity-90"
                                style={{
                                  left: `${barLeft}%`,
                                  width: `${barWidth}%`,
                                  background: barStyle.background,
                                  borderColor: barStyle.borderColor,
                                  color: barStyle.color,
                                }}
                              >
                                <span className="relative truncate">{wave.barLabel}</span>
                                <span className="relative ml-1.5 shrink-0 font-mono text-[11px] tabular-nums">
                                  {wave.barMetric}
                                </span>
                                {wave.progress > 0 && (
                                  <motion.span
                                    key={`${activeFilter}-${wave.id}-prog`}
                                    initial={
                                      prefersReducedMotion
                                        ? { scaleX: wave.progress / 100 }
                                        : { scaleX: 0 }
                                    }
                                    animate={{ scaleX: wave.progress / 100 }}
                                    transition={
                                      prefersReducedMotion
                                        ? { duration: 0 }
                                        : {
                                            duration: 0.24,
                                            delay: waveIdx * 0.025,
                                            ease: EASE_CALM,
                                          }
                                    }
                                    className="pointer-events-none absolute inset-x-0 bottom-0 h-[2.5px] origin-left"
                                    style={{
                                      background: barStyle.railColor,
                                      opacity: 0.9,
                                    }}
                                  />
                                )}
                              </button>
                            </div>
                          </div>

                          {/* Expanded App Rows */}
                          <AnimatePresence initial={false}>
                            {isExpanded && (
                              <motion.div
                                key={`${wave.id}-apps`}
                                initial={
                                  prefersReducedMotion ? { opacity: 1 } : { height: 0, opacity: 0 }
                                }
                                animate={{ height: 'auto', opacity: 1 }}
                                exit={
                                  prefersReducedMotion ? { opacity: 0 } : { height: 0, opacity: 0 }
                                }
                                transition={
                                  prefersReducedMotion
                                    ? { duration: 0 }
                                    : { duration: 0.18, ease: EASE_CALM }
                                }
                                style={{ overflow: 'clip' }}
                              >
                                {visibleApps.map((app, appIdx) => {
                                  const appLeft = monthToPercent(app.startMonth);
                                  const appWidth = Math.max(
                                    10,
                                    monthToPercent(app.endMonth) - appLeft,
                                  );
                                  const wp00Style = getWp00BadgeStyle(app.wp00Status);

                                  return (
                                    <motion.div
                                      key={app.id}
                                      initial={prefersReducedMotion ? false : { opacity: 0, y: -2 }}
                                      animate={{ opacity: 1, y: 0 }}
                                      transition={
                                        prefersReducedMotion
                                          ? { duration: 0 }
                                          : {
                                              duration: 0.14,
                                              delay: Math.min(appIdx, 6) * 0.018,
                                              ease: EASE_CALM,
                                            }
                                      }
                                      className="intent-group grid border-b"
                                      style={{
                                        gridTemplateColumns: '328px 1fr',
                                        borderColor: 'var(--line-subtle)',
                                        background: 'var(--bg-subtle)',
                                      }}
                                    >
                                      <button
                                        type="button"
                                        onClick={() => handleOpenApp(app, wave.id)}
                                        aria-label={`Inspect ${app.id} ${app.name}`}
                                        className="row-item sticky left-0 z-10 flex h-[46px] w-full cursor-pointer items-center justify-between border-r pr-4 pl-11 text-left"
                                        style={{
                                          borderColor: 'var(--border-hairline)',
                                          background: 'var(--bg-subtle)',
                                        }}
                                      >
                                        <div className="min-w-0">
                                          <div className="flex items-center gap-1.5 text-[12.5px]">
                                            <span
                                              className="font-mono text-[12px] font-semibold tabular-nums shrink-0"
                                              style={{ color: 'var(--text-primary)' }}
                                            >
                                              {app.id}
                                            </span>
                                            <span
                                              className="truncate"
                                              style={{ color: 'var(--text-secondary)' }}
                                            >
                                              {app.name}
                                            </span>
                                          </div>
                                          <div className="mt-0.5 flex items-center gap-2 text-[11.5px]">
                                            <span
                                              className="font-medium"
                                              style={{ color: 'var(--text-tertiary)' }}
                                            >
                                              {STRATEGY_LABELS[app.strategy]}
                                            </span>
                                            {app.dbLockTable && (
                                              <span
                                                className="inline-flex items-center gap-1 rounded-[5px] px-1.5 py-px font-mono text-[11px]"
                                                style={{
                                                  color: 'var(--amber-text)',
                                                  background: 'var(--amber-soft)',
                                                }}
                                              >
                                                <Database size={10} />
                                                {app.dbLockTable}
                                              </span>
                                            )}
                                          </div>
                                        </div>

                                        <div className="ml-2 flex shrink-0 items-center gap-1.5">
                                          <span
                                            className="font-mono text-[11.5px] tabular-nums"
                                            style={{ color: 'var(--text-secondary)' }}
                                          >
                                            {app.progress}%
                                          </span>
                                          <span
                                            className="intent-reveal inline-flex"
                                            style={{ color: 'var(--accent-text)' }}
                                            aria-hidden="true"
                                          >
                                            <ArrowUpRight size={13} />
                                          </span>
                                        </div>
                                      </button>

                                      <div className="relative h-[46px]">
                                        <TimelineGrid />

                                        <button
                                          type="button"
                                          tabIndex={-1}
                                          aria-hidden="true"
                                          onClick={() => handleOpenApp(app, wave.id)}
                                          className="absolute top-[9px] z-[3] flex h-[28px] cursor-pointer items-center justify-between gap-2 overflow-hidden rounded-[5px] border px-2.5 text-[12px] transition-colors hover:border-[var(--border-strong)]"
                                          style={{
                                            left: `${appLeft}%`,
                                            width: `${appWidth}%`,
                                            background: 'var(--bg-surface)',
                                            borderColor: 'var(--border-hairline)',
                                            color: 'var(--text-secondary)',
                                          }}
                                        >
                                          <span className="relative flex min-w-0 items-center gap-2 truncate">
                                            <span
                                              className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] tabular-nums"
                                              style={{ color: 'var(--text-primary)' }}
                                            >
                                              <GitPullRequest size={11} />
                                              {app.prMerged}/{app.prTotal}
                                            </span>
                                            <span className="truncate">{app.harnessStage}</span>
                                          </span>

                                          <span
                                            className="relative inline-flex shrink-0 items-center gap-1 rounded-[5px] px-1.5 py-0.5 text-[11px] font-medium"
                                            style={{
                                              color: wp00Style.color,
                                              background: wp00Style.background,
                                            }}
                                          >
                                            {app.wp00Status === 'Verified' ? (
                                              <CheckCircle size={10} weight="fill" />
                                            ) : app.wp00Status === 'Blocked (DB)' ? (
                                              <WarningCircle size={10} weight="fill" />
                                            ) : (
                                              <Clock size={10} />
                                            )}
                                            {app.wp00Status}
                                          </span>

                                          {app.progress > 0 && (
                                            <motion.span
                                              key={`${activeFilter}-${app.id}-prog`}
                                              initial={
                                                prefersReducedMotion
                                                  ? { scaleX: app.progress / 100 }
                                                  : { scaleX: 0 }
                                              }
                                              animate={{ scaleX: app.progress / 100 }}
                                              transition={
                                                prefersReducedMotion
                                                  ? { duration: 0 }
                                                  : {
                                                      duration: 0.22,
                                                      delay: Math.min(appIdx, 6) * 0.02,
                                                      ease: EASE_CALM,
                                                    }
                                              }
                                              className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] origin-left"
                                              style={{
                                                background:
                                                  app.wp00Status === 'Blocked (DB)'
                                                    ? 'var(--amber)'
                                                    : app.wp00Status === 'Verified'
                                                      ? 'var(--emerald)'
                                                      : 'var(--accent)',
                                                opacity: 0.9,
                                              }}
                                            />
                                          )}
                                        </button>
                                      </div>
                                    </motion.div>
                                  );
                                })}

                                {hiddenCount > 0 && activeFilter === 'all' && (
                                  <div
                                    className="grid border-b"
                                    style={{
                                      gridTemplateColumns: '328px 1fr',
                                      borderColor: 'var(--border-hairline)',
                                      background: 'var(--bg-subtle)',
                                    }}
                                  >
                                    <div
                                      className="sticky left-0 z-10 flex h-8 items-center border-r pl-11 text-[11.5px]"
                                      style={{
                                        borderColor: 'var(--border-hairline)',
                                        background: 'var(--bg-subtle)',
                                        color: 'var(--text-tertiary)',
                                      }}
                                    >
                                      +{hiddenCount} additional apps tracked in {wave.id} evidence
                                      ledger
                                    </div>
                                    <div className="relative h-8">
                                      <TimelineGrid />
                                    </div>
                                  </div>
                                )}
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </motion.div>
                      );
                    })}
                  </AnimatePresence>
                </div>

                {/* Card Footer Summary */}
                <footer
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-2.5 text-[12px]"
                  style={{
                    background: 'var(--bg-subtle)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="font-mono font-semibold" style={{ color: 'var(--text-primary)' }}>
                      {PORTFOLIO_TOTALS.total}
                    </span>
                    <span>portfolio apps</span>
                    <span style={{ color: 'var(--text-tertiary)' }}>·</span>
                    <span>
                      <strong
                        className="font-mono font-semibold"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {PORTFOLIO_TOTALS.asIs}
                      </strong>{' '}
                      As-Is
                    </span>
                    <span style={{ color: 'var(--text-tertiary)' }}>·</span>
                    <span>
                      <strong
                        className="font-mono font-semibold"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {PORTFOLIO_TOTALS.modernize}
                      </strong>{' '}
                      Modernize
                    </span>
                    <span style={{ color: 'var(--text-tertiary)' }}>·</span>
                    <span>
                      <strong
                        className="font-mono font-semibold"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {PORTFOLIO_TOTALS.retire}
                      </strong>{' '}
                      Retire
                    </span>
                  </div>
                  <span className="text-[12px]" style={{ color: 'var(--text-tertiary)' }}>
                    Click any expanded application row to inspect PRs, OpenWiki claims &amp; Sybase
                    locks
                  </span>
                </footer>
              </div>
            )}
          </div>
        </div>
      )}
      </BlurCrossfade>
    </section>
  );
}

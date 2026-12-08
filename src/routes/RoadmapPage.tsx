import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowRight,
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
import type { DecisionQueueItem, InspectorTab } from '@/data/types';
import { EASE_CALM } from '@/lib/motion';
import { BlurCrossfade } from '@/components/uipros/blur-crossfade';
import { PlanVsActual, type PlanStep } from '@/components/uipros/plan-vs-actual-clean';
import { ClassicSegmentedControl } from '@/components/uipros/segmented-control';
import { SegmentedControl, type SegmentOption } from '@/components/uipros/segmented-control-clean';

const TIMELINE_MIN_MONTH = 2;
const TIMELINE_MAX_MONTH = 24;
const TIMELINE_SPAN = TIMELINE_MAX_MONTH - TIMELINE_MIN_MONTH;
const PLANNED_CUTOVER_BASELINE_MONTH = 22;

type RoadmapViewMode = 'timeline' | 'variance' | 'tile';
type BreakdownPeriodId = 'status' | 'track';

interface BurnupPoint {
  month: number;
  label: string;
  milestone: string;
  planned: number;
  actual: number;
}

const BURNUP_POINTS: readonly BurnupPoint[] = [
  { month: 2, label: 'M2', milestone: 'Discovery baseline', planned: 20, actual: 18 },
  { month: 4, label: 'M4', milestone: 'Current (Now)', planned: 33, actual: 29 },
  { month: 6, label: 'M6', milestone: 'W1 lift', planned: 41, actual: 37 },
  { month: 8, label: 'M8', milestone: 'W1 cutover', planned: 49, actual: 45 },
  { month: 10, label: 'M10', milestone: 'W2 Sybase gate', planned: 56, actual: 52 },
  { month: 12, label: 'M12', milestone: 'W2 cutover', planned: 62, actual: 58 },
  { month: 15, label: 'M15', milestone: 'W3 modernize', planned: 69, actual: 65 },
  { month: 18, label: 'M18', milestone: 'Core cutover', planned: 74, actual: 70 },
  { month: 22, label: 'M22', milestone: 'Planned ceiling', planned: 78, actual: 74 },
  { month: 24, label: 'M24', milestone: 'Projected close', planned: 78, actual: 78 },
];

const MONTH_MS = 60_000;
const INSPECTOR_TABS: readonly InspectorTab[] = ['trace', 'knowledge', 'deps', 'commands'];

/** One program month on the Plan vs Actual axis. Durations stay in months, never m:ss. */
const formatPlanMonth = (ms: number) => `M${Math.round(ms / MONTH_MS)}`;

const formatPlanDuration = (ms: number) => {
  const m = Math.round((ms / MONTH_MS) * 10) / 10;
  return Number.isInteger(m) ? `${m} mo` : `${m.toFixed(1)} mo`;
};

const formatPlanDelta = (ms: number) => {
  const sign = ms >= 0 ? '+' : '−';
  const m = Math.round((Math.abs(ms) / MONTH_MS) * 10) / 10;
  return `${sign}${Number.isInteger(m) ? m : m.toFixed(1)} mo`;
};

/** Sequential cutover phase increments summing to the M22 baseline and M24 ETA (+2 mo). */
const WAVE_PLAN_INCREMENT_MONTHS: Record<string, number> = {
  W0: 2,
  W1: 5,
  W2: 5,
  W3: 5,
  W4: 5,
};

const WAVE_PLAN_STEPS: PlanStep[] = MIGRATION_WAVES.map((wave, index) => {
  const planMonths = WAVE_PLAN_INCREMENT_MONTHS[wave.id] ?? 4;
  const previous = index > 0 ? MIGRATION_WAVES[index - 1] : undefined;
  return {
    id: wave.id,
    title: `${wave.id} · ${wave.title}`,
    plan: planMonths * MONTH_MS,
    ...(previous ? { deps: [previous.id] } : {}),
    ...(wave.id === 'W0'
      ? { start: 0, end: CURRENT_MIGRATION_MONTH * MONTH_MS }
      : wave.id === 'W1'
        ? { start: CURRENT_MIGRATION_MONTH * MONTH_MS }
        : {}),
  };
});

const SYBASE_LOCKED_APP_COUNT = MIGRATION_WAVES.reduce(
  (sum, wave) => (wave.dbLocked ? sum + wave.appCounts.total : sum),
  0,
);

interface SybaseLockRow {
  table: string;
  waves: string;
}

const SYBASE_LOCK_ROWS: readonly SybaseLockRow[] = (() => {
  const order: string[] = [];
  const wavesByTable = new Map<string, string[]>();
  for (const wave of MIGRATION_WAVES) {
    if (!wave.dbLocked) continue;
    for (const table of wave.dbLockTables) {
      const waves = wavesByTable.get(table);
      if (waves) waves.push(wave.id);
      else {
        wavesByTable.set(table, [wave.id]);
        order.push(table);
      }
    }
  }
  return order.map((table) => ({
    table,
    waves: (wavesByTable.get(table) ?? []).join(' · '),
  }));
})();

function parseInspectorTab(tab: string | undefined): InspectorTab {
  return INSPECTOR_TABS.find((item) => item === tab) ?? 'trace';
}

function caliperFilterFor(id: string): RoadmapFilter | null {
  switch (id) {
    case 'gated':
      return 'db-locked';
    case 'as-is':
      return 'as-is';
    case 'modernize':
      return 'modernize';
    default:
      return null;
  }
}

type HeroAction =
  | { kind: 'signoff'; label: string; itemId: string }
  | { kind: 'inspect'; label: string; unitId: string };

function pickRoadmapHero(
  decisions: readonly DecisionQueueItem[],
  units: readonly { id: string; code: string }[],
): HeroAction | null {
  const waveApps = MIGRATION_WAVES.flatMap((wave) => wave.apps);
  const pending = decisions.filter((item) => item.status === 'PENDING');
  const score = (item: DecisionQueueItem) => {
    const app = waveApps.find((candidate) => candidate.id === item.unitId || candidate.id === item.unitCode);
    const locked = Boolean(app && (app.dbLockTable !== null || app.wp00Status === 'Blocked (DB)'));
    return (item.severity === 'HIGH' ? 4 : 0) + (locked ? 2 : 0) + (item.relatedTableName ? 1 : 0);
  };
  const ranked = [...pending].sort((a, b) => score(b) - score(a));
  const top = ranked[0];
  if (top && score(top) > 0) {
    const app = waveApps.find((candidate) => candidate.id === top.unitId || candidate.id === top.unitCode);
    const isLock = Boolean(app?.dbLockTable || top.relatedTableName);
    return {
      kind: 'signoff',
      itemId: top.id,
      label: isLock ? `Resolve ${top.unitCode} Lock` : `Review Top Blocker · ${top.unitCode}`,
    };
  }
  const blocked = waveApps.find((app) => app.dbLockTable !== null || app.wp00Status === 'Blocked (DB)');
  if (!blocked) return null;
  const unit = units.find((candidate) => candidate.id === blocked.id || candidate.code === blocked.id);
  if (!unit) return null;
  return { kind: 'inspect', label: `Review Top Blocker · ${blocked.id}`, unitId: unit.id };
}

function burnupIndexFromClientX(clientX: number, rect: DOMRect): number {
  const ratio = rect.width <= 0 ? 0 : Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  const month = TIMELINE_MIN_MONTH + ratio * TIMELINE_SPAN;
  let best = 0;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let index = 0; index < BURNUP_POINTS.length; index += 1) {
    const point = BURNUP_POINTS[index];
    if (!point) continue;
    const dist = Math.abs(point.month - month);
    if (dist < bestDist) {
      bestDist = dist;
      best = index;
    }
  }
  return best;
}

function isWaveAppBlocked(app: WaveAppItem): boolean {
  return app.dbLockTable !== null || app.wp00Status === 'Blocked (DB)';
}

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
      return 'var(--vermilion)';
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
      return 'var(--rose-text)';
    case 'muted':
      return 'var(--text-secondary)';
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
      return { color: 'var(--rose-text)', background: 'var(--rose-soft)' };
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

function ArchitecturalBurnupChart() {
  const [pointerIdx, setPointerIdx] = useState<number | null>(null);
  const [committedIdx, setCommittedIdx] = useState(1);
  const [scrubFocused, setScrubFocused] = useState(false);
  const activeIdx = pointerIdx ?? committedIdx;
  const activePoint = BURNUP_POINTS[activeIdx] ?? BURNUP_POINTS[1]!;
  const pointIsForecast = activePoint.month > CURRENT_MIGRATION_MONTH;

  const width = 640;
  const height = 148;
  const padY = 8;
  const plotH = height - padY * 2;

  const xPctOf = (month: number) => ((month - TIMELINE_MIN_MONTH) / TIMELINE_SPAN) * 100;
  const xOf = (month: number) => ((month - TIMELINE_MIN_MONTH) / TIMELINE_SPAN) * width;
  const yOf = (val: number) => padY + plotH - (val / PORTFOLIO_TOTALS.total) * plotH;

  const linePath = (points: readonly BurnupPoint[], key: 'planned' | 'actual') =>
    points
      .map((point, index) => {
        const value = key === 'planned' ? point.planned : point.actual;
        return `${index === 0 ? 'M' : 'L'} ${xOf(point.month).toFixed(1)} ${yOf(value).toFixed(1)}`;
      })
      .join(' ');

  const plannedPath = linePath(BURNUP_POINTS, 'planned');
  const actualHistory = BURNUP_POINTS.filter((point) => point.month <= CURRENT_MIGRATION_MONTH);
  const actualForecast = BURNUP_POINTS.filter((point) => point.month >= CURRENT_MIGRATION_MONTH);
  const historyPath = linePath(actualHistory, 'actual');
  const forecastPath = linePath(actualForecast, 'actual');

  const nowX = xOf(CURRENT_MIGRATION_MONTH);
  const planX = xOf(PLANNED_CUTOVER_BASELINE_MONTH);
  const activeX = xOf(activePoint.month);
  const activeY = yOf(activePoint.actual);
  const delta = activePoint.actual - activePoint.planned;

  return (
    <div className="flex h-full flex-col justify-between gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <h2 className="text-[14px] font-semibold tracking-[-0.015em]" style={{ color: 'var(--text-primary)' }}>
            Cutover Burn-Up
          </h2>
          <p className="mt-0.5 text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
            Solid stroke is migrated through M4. Dashed accent is the forecast out to M24, against the M22 plan.
          </p>
        </div>

        <div
          className="flex flex-wrap items-center gap-3 font-mono-tabular text-[12px]"
          style={{ color: 'var(--text-secondary)' }}
        >
          <span style={{ color: 'var(--text-primary)', fontWeight: 600 }}>
            {activePoint.label} · {activePoint.milestone}
          </span>
          <span className="inline-flex items-center gap-1.5" style={{ color: 'var(--accent-text)', fontWeight: 600 }}>
            <span
              className="inline-block h-[2px] w-3"
              style={{
                background: pointIsForecast ? 'transparent' : 'var(--accent)',
                borderTop: pointIsForecast ? '2px dashed var(--accent)' : undefined,
                opacity: pointIsForecast ? 0.7 : 1,
              }}
              aria-hidden="true"
            />
            {activePoint.actual} {pointIsForecast ? 'forecast' : 'actual'}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="inline-block h-0 w-3 border-t border-dashed"
              style={{ borderColor: 'var(--text-tertiary)' }}
              aria-hidden="true"
            />
            {activePoint.planned} plan
          </span>
          <span
            style={{
              color: delta < 0 ? 'var(--rose-text)' : 'var(--emerald-text)',
              fontWeight: 600,
            }}
          >
            {delta > 0 ? `+${delta}` : delta === 0 ? 'on plan' : `${delta}`}
          </span>
        </div>
      </div>

      {/* Responsive Hybrid Plot: Crisp HTML/CSS 11px Axes + Vector Curves */}
      <div
        className="grid grid-cols-[26px_minmax(0,1fr)] gap-x-2.5 gap-y-2 select-none"
      >
        {/* Y-Axis Real Text Ticks (never shrunk on mobile) */}
        <div
          className="flex h-[156px] flex-col justify-between py-1 text-right font-mono-tabular text-[11px] leading-none"
          style={{ color: 'var(--text-tertiary)' }}
          aria-hidden="true"
        >
          <span>78</span>
          <span>39</span>
          <span>0</span>
        </div>

        {/* Plot Frame */}
        <div className="relative h-[156px] w-full">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            preserveAspectRatio="none"
            role="img"
            aria-label="Cumulative migration burn-up. Solid accent is migrated through M4. Dashed accent is the forecast through M24. Gray dashes are the plan."
            className="h-full w-full overflow-visible"
          >
            {[0, 39, 78].map((tick) => {
              const y = yOf(tick);
              return (
                <line
                  key={tick}
                  x1={0}
                  y1={y}
                  x2={width}
                  y2={y}
                  stroke={tick === 0 ? 'var(--border-ink)' : 'var(--line-subtle)'}
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
              );
            })}

            {/* M22 Planned Baseline Vertical Rule */}
            <line
              x1={planX}
              y1={padY}
              x2={planX}
              y2={padY + plotH}
              stroke="var(--border-strong)"
              strokeDasharray="3 3"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />

            {/* M04 NOW Vermilion Anchor Rule */}
            <line
              x1={nowX}
              y1={padY}
              x2={nowX}
              y2={padY + plotH}
              stroke="var(--vermilion)"
              strokeWidth={1.25}
              strokeOpacity={0.85}
              vectorEffect="non-scaling-stroke"
            />

            {/* Hover / Focus Scrubber Hairline */}
            {(pointerIdx !== null || scrubFocused) && (
              <line
                x1={activeX}
                y1={padY}
                x2={activeX}
                y2={padY + plotH}
                stroke="var(--text-primary)"
                strokeWidth={1}
                strokeOpacity={0.35}
                vectorEffect="non-scaling-stroke"
              />
            )}

            {/* Planned Baseline Dashed Curve */}
            <path
              d={plannedPath}
              fill="none"
              stroke="var(--text-tertiary)"
              strokeWidth={1.5}
              strokeDasharray="4 4"
              vectorEffect="non-scaling-stroke"
            />

            {/* Historical actuals M2–M4, solid. Forecast M4–M24 stays dashed so 78 is not read as migrated. */}
            <path
              d={historyPath}
              fill="none"
              stroke="var(--accent)"
              strokeWidth={2.2}
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
            <path
              d={forecastPath}
              fill="none"
              stroke="var(--accent)"
              strokeWidth={1.75}
              strokeDasharray="5 4"
              strokeOpacity={0.55}
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </svg>

          {/* HTML-Anchored Active Node Markers (un-stretched circles at every aspect ratio) */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute h-[7px] w-[7px] -translate-x-1/2 -translate-y-1/2 rounded-full border-[1.5px]"
            style={{
              left: `${xPctOf(activePoint.month)}%`,
              top: `${(yOf(activePoint.planned) / height) * 100}%`,
              background: 'var(--bg-surface)',
              borderColor: 'var(--text-tertiary)',
            }}
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute h-[9px] w-[9px] -translate-x-1/2 -translate-y-1/2 rounded-full border-2"
            style={{
              left: `${xPctOf(activePoint.month)}%`,
              top: `${(activeY / height) * 100}%`,
              background: 'var(--bg-surface)',
              borderColor:
                activeIdx === 1 && pointerIdx === null && !scrubFocused ? 'var(--vermilion)' : 'var(--accent)',
              opacity: pointIsForecast ? 0.7 : 1,
            }}
          />

          {/* M22 PLAN crisp HTML annotation */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute bottom-3 -translate-x-full pr-1.5 font-mono-tabular text-[10.5px] leading-none whitespace-nowrap"
            style={{
              left: `${xPctOf(PLANNED_CUTOVER_BASELINE_MONTH)}%`,
              color: 'var(--text-tertiary)',
            }}
          >
            M22 PLAN
          </span>

          {/* One roving scrubber. Arrow keys step M2–M24 milestones. Pointer hover previews; tap commits. */}
          <div
            role="slider"
            tabIndex={0}
            aria-orientation="horizontal"
            aria-valuemin={TIMELINE_MIN_MONTH}
            aria-valuemax={TIMELINE_MAX_MONTH}
            aria-valuenow={activePoint.month}
            aria-valuetext={`${activePoint.label} ${activePoint.milestone}: ${activePoint.actual} ${pointIsForecast ? 'forecast' : 'actual'}, ${activePoint.planned} plan`}
            aria-label="Cutover burn-up scrubber"
            className="absolute inset-0 cursor-crosshair"
            onFocus={() => setScrubFocused(true)}
            onBlur={() => setScrubFocused(false)}
            onPointerLeave={() => setPointerIdx(null)}
            onPointerMove={(event) => {
              setPointerIdx(burnupIndexFromClientX(event.clientX, event.currentTarget.getBoundingClientRect()));
            }}
            onPointerDown={(event) => {
              const next = burnupIndexFromClientX(event.clientX, event.currentTarget.getBoundingClientRect());
              setPointerIdx(next);
              setCommittedIdx(next);
            }}
            onKeyDown={(event) => {
              const stepTo = (next: number) => {
                event.preventDefault();
                setPointerIdx(null);
                setCommittedIdx(Math.max(0, Math.min(BURNUP_POINTS.length - 1, next)));
              };
              if (event.key === 'ArrowRight') stepTo(activeIdx + 1);
              else if (event.key === 'ArrowLeft') stepTo(activeIdx - 1);
              else if (event.key === 'Home') stepTo(0);
              else if (event.key === 'End') stepTo(BURNUP_POINTS.length - 1);
            }}
          />
        </div>

        {/* Empty bottom-left axis corner */}
        <div />

        {/* X-Axis Real Text Labels (legible 11px on both desktop and mobile) */}
        <div className="relative h-4 font-mono-tabular text-[11px] leading-none">
          {BURNUP_POINTS.map((p, idx) => {
            const showLabel =
              idx === 0 || idx === 1 || idx === 4 || idx === 7 || idx === 8 || idx === 9;
            if (!showLabel) return null;
            const pct = xPctOf(p.month);
            const transform =
              idx === 0 ? 'none' : idx === BURNUP_POINTS.length - 1 ? 'translateX(-100%)' : 'translateX(-50%)';
            return (
              <span
                key={p.label}
                className={`absolute top-0 whitespace-nowrap ${p.month === PLANNED_CUTOVER_BASELINE_MONTH ? 'hidden sm:inline' : ''}`}
                style={{
                  left: `${pct}%`,
                  transform,
                  fontWeight: p.month === CURRENT_MIGRATION_MONTH ? 600 : 400,
                  color: p.month === CURRENT_MIGRATION_MONTH ? 'var(--vermilion)' : 'var(--text-tertiary)',
                }}
              >
                {p.label}
              </span>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function RoadmapPage() {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const search = useSearch({ from: '/' });
  const navigate = useNavigate({ from: '/' });
  const hatchId = useId().replace(/:/g, '');
  const {
    units,
    onboardingApps,
    batchRecipes,
    decisionQueue,
    smeGroups,
    focusedRoadmapWaveId,
    inspectorUnitId,
    inspectorTab,
    openInspector,
    closeInspector,
    setSelectedOnboardingAppId,
  } = useFactory();

  const viewMode: RoadmapViewMode = search.view ?? 'timeline';
  const [activeFilter, setActiveFilter] = useState<RoadmapFilter>('all');
  const [breakdownPeriod, setBreakdownPeriod] = useState<BreakdownPeriodId>('status');
  const [hoveredBreakdownId, setHoveredBreakdownId] = useState<string | null>(null);
  const [expandedWaves, setExpandedWaves] = useState<Record<string, boolean>>({
    W1: true,
  });
  const [appliedFocusWave, setAppliedFocusWave] = useState<string | null>(null);
  const [appliedSearchWave, setAppliedSearchWave] = useState<string | null>(null);
  const waveRowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const lowerToolbarRef = useRef<HTMLDivElement | null>(null);
  const pendingScrollRestoreRef = useRef<{ scroller: HTMLElement; top: number } | null>(null);
  const appliedInspectRef = useRef<string | null>(null);
  const inspectorWriteRef = useRef<{ primed: boolean; key: string }>({ primed: false, key: '' });
  const waveDeepLinkRef = useRef<string | null>(null);

  const searchWave =
    search.wave && MIGRATION_WAVES.some((wave) => wave.id === search.wave) ? search.wave : null;

  const handleViewModeChange = (nextMode: RoadmapViewMode) => {
    if (nextMode === viewMode) return;
    const toolbar = lowerToolbarRef.current;
    const scroller = toolbar?.closest<HTMLElement>('.field-main') ?? null;
    if (toolbar && scroller) {
      pendingScrollRestoreRef.current = {
        scroller,
        top: scroller.scrollTop,
      };
    }
    void navigate({
      search: (prev) => ({
        ...prev,
        view: nextMode === 'timeline' ? undefined : nextMode,
      }),
      replace: true,
    });
  };

  useLayoutEffect(() => {
    const pending = pendingScrollRestoreRef.current;
    if (!pending) return;
    pendingScrollRestoreRef.current = null;
    pending.scroller.scrollTop = pending.top;
  }, [viewMode]);

  if (focusedRoadmapWaveId && focusedRoadmapWaveId !== appliedFocusWave) {
    setAppliedFocusWave(focusedRoadmapWaveId);
    if (activeFilter !== 'all') setActiveFilter('all');
    if (!expandedWaves[focusedRoadmapWaveId]) {
      setExpandedWaves((prev) => ({ ...prev, [focusedRoadmapWaveId]: true }));
    }
  } else if (focusedRoadmapWaveId === null && appliedFocusWave !== null) {
    setAppliedFocusWave(null);
  }

  if (searchWave && searchWave !== appliedSearchWave) {
    setAppliedSearchWave(searchWave);
    if (activeFilter !== 'all') setActiveFilter('all');
    if (!expandedWaves[searchWave]) {
      setExpandedWaves((prev) => ({ ...prev, [searchWave]: true }));
    }
  } else if (!searchWave && appliedSearchWave !== null) {
    setAppliedSearchWave(null);
  }

  useEffect(() => {
    if (!focusedRoadmapWaveId) return;
    if (search.wave === focusedRoadmapWaveId && viewMode === 'timeline') return;
    void navigate({
      search: (prev) => ({
        ...prev,
        wave: focusedRoadmapWaveId,
        view: undefined,
      }),
      replace: true,
    });
  }, [focusedRoadmapWaveId, search.wave, viewMode, navigate]);

  useEffect(() => {
    if (!searchWave) return;
    if (waveDeepLinkRef.current === searchWave) return;
    waveDeepLinkRef.current = searchWave;
    if (viewMode === 'timeline') return;
    void navigate({
      search: (prev) => ({ ...prev, view: undefined }),
      replace: true,
    });
  }, [searchWave, viewMode, navigate]);

  useEffect(() => {
    const waveId = focusedRoadmapWaveId ?? searchWave;
    if (!waveId || viewMode !== 'timeline') return;
    const el = waveRowRefs.current[waveId];
    if (!el) return;
    el.scrollIntoView({
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
      block: 'nearest',
    });
  }, [focusedRoadmapWaveId, searchWave, viewMode, prefersReducedMotion]);

  useEffect(() => {
    const tab = parseInspectorTab(search.tab);
    const key = search.inspect ? `${search.inspect}:${tab}` : '';
    if (appliedInspectRef.current === key) return;
    const previous = appliedInspectRef.current;
    appliedInspectRef.current = key;
    if (!search.inspect) {
      if (previous !== null && inspectorUnitId) closeInspector();
      return;
    }
    const unit = units.find((candidate) => candidate.id === search.inspect || candidate.code === search.inspect);
    if (!unit) return;
    if (inspectorUnitId !== unit.id || inspectorTab !== tab) openInspector(unit.id, tab);
  }, [search.inspect, search.tab, units, inspectorUnitId, inspectorTab, openInspector, closeInspector]);

  useEffect(() => {
    const key = inspectorUnitId ? `${inspectorUnitId}:${inspectorTab}` : '';
    const write = inspectorWriteRef.current;
    if (!write.primed) {
      write.primed = true;
      write.key = key;
      if (key && !search.inspect) {
        void navigate({
          search: (prev) => ({ ...prev, inspect: inspectorUnitId ?? undefined, tab: inspectorTab }),
          replace: true,
        });
      }
      return;
    }
    if (write.key === key) return;
    write.key = key;
    void navigate({
      search: (prev) => ({
        ...prev,
        inspect: inspectorUnitId ?? undefined,
        tab: inspectorUnitId ? inspectorTab : undefined,
      }),
      replace: true,
    });
  }, [inspectorUnitId, inspectorTab, search.inspect, navigate]);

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

  const handleOpenApp = (app: WaveAppItem) => {
    const matchedUnit = units.find((unit) => unit.id === app.id || unit.code === app.id);
    if (!matchedUnit) return;
    openInspector(matchedUnit.id, isWaveAppBlocked(app) ? 'deps' : 'trace');
  };

  const toggleCaliper = (id: string) => {
    const next = caliperFilterFor(id);
    setActiveFilter((current) => {
      if (!next) return current === 'all' ? current : 'all';
      return current === next ? 'all' : next;
    });
    if (viewMode !== 'timeline') handleViewModeChange('timeline');
  };

  const nowLeftPercent = monthToPercent(CURRENT_MIGRATION_MONTH);
  const planBaselinePercent = monthToPercent(PLANNED_CUTOVER_BASELINE_MONTH);

  const filterTabs: ReadonlyArray<{ id: RoadmapFilter; label: string; count: number }> = [
    { id: 'all', label: 'All Waves', count: PORTFOLIO_TOTALS.total },
    { id: 'as-is', label: 'As-Is Lift', count: PORTFOLIO_TOTALS.asIs },
    { id: 'modernize', label: 'Modernize', count: PORTFOLIO_TOTALS.modernize },
    { id: 'db-locked', label: 'Sybase Locked', count: SYBASE_LOCKED_APP_COUNT },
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
    const pendingSmeRules = smeGroups.reduce(
      (sum, group) => sum + group.rules.filter((rule) => rule.status === 'PENDING').length,
      0,
    );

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
      pendingSmeRules,
      awaitingSignoff: openGates + pendingSmeRules,
    };
  }, [batchRecipes, decisionQueue, onboardingApps, smeGroups]);

  const heroAction = useMemo(() => pickRoadmapHero(decisionQueue, units), [decisionQueue, units]);
  const scheduleSlipMonths = TARGET_CUTOVER_MONTH - PLANNED_CUTOVER_BASELINE_MONTH;
  const isOnTrack = scheduleSlipMonths <= 0 && PORTFOLIO_TOTALS.dbLockedWaves === 0;
  const onTrackWavesCount = MIGRATION_WAVES.filter((w) => !w.dbLocked).length;

  const breakdownItems = useMemo(
    () =>
      breakdownPeriod === 'status'
        ? [
            { id: 'verified', label: 'Verified Parity', value: 29, color: 'var(--emerald)' },
            { id: 'active', label: 'Active Execution', value: 24, color: 'var(--accent)' },
            { id: 'gated', label: 'Sybase DB-Gated', value: 14, color: 'var(--vermilion)' },
            { id: 'queued', label: 'Scheduled W3–W4', value: 11, color: 'var(--caliper-queued)' },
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

  const breakdownTotal = breakdownItems.reduce((sum, item) => sum + item.value, 0);
  const activeBreakdown = breakdownItems.find((i) => i.id === hoveredBreakdownId) ?? null;

  return (
    <section className="field-page" aria-label="Migration Roadmap">
      {/* Architectural Page Header Band */}
      <header className="field-header-band">
        <div>
          <h1 className="field-h1">
            <span>Custody &amp; Core Cutover</span>
          </h1>
          <p className="field-lead">
            78 regulated applications across W0–W4 · M2–M24 horizon · Dual-source Sybase lock &amp;
            WP-00 parity
          </p>
        </div>

        <div className="field-actions">
          {heroAction?.kind === 'signoff' ? (
            <Link to="/signoff" search={{ item: heroAction.itemId }} className="btn-primary no-underline">
              <span>{heroAction.label}</span>
              <ArrowUpRight size={14} weight="bold" />
            </Link>
          ) : heroAction?.kind === 'inspect' ? (
            <button
              type="button"
              className="btn-primary"
              onClick={() => openInspector(heroAction.unitId, 'deps')}
            >
              <span>{heroAction.label}</span>
              <ArrowUpRight size={14} weight="bold" />
            </button>
          ) : null}
        </div>
      </header>

      {/* Hairline-Divided 4-Column Telemetry Ledger (Zero boxed KPI cards) */}
      <section className="field-ledger" aria-label="Program telemetry">
        <div className="field-ledger-cell">
          <div className="flex items-center justify-between gap-2 text-[12.5px]">
            <span className="inline-flex items-center gap-2" style={{ color: 'var(--text-secondary)' }}>
              <span
                className="h-[7px] w-[7px] rounded-full shrink-0"
                style={{ backgroundColor: isOnTrack ? 'var(--emerald)' : 'var(--vermilion)' }}
                aria-hidden="true"
              />
              Current month
            </span>
            <span
              className="font-mono-tabular text-[12px] font-semibold"
              style={{ color: isOnTrack ? 'var(--emerald-text)' : 'var(--rose-text)' }}
            >
              {isOnTrack ? 'On track' : `+${scheduleSlipMonths} mo vs M${PLANNED_CUTOVER_BASELINE_MONTH}`}
            </span>
          </div>
          <div className="mt-2.5 flex items-baseline">
            <span className="field-stat-num">
              M{String(CURRENT_MIGRATION_MONTH).padStart(2, '0')}
            </span>
            <span className="field-stat-unit">/ M{TARGET_CUTOVER_MONTH} target</span>
          </div>
          <p className="mt-2 text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
            Baseline M{PLANNED_CUTOVER_BASELINE_MONTH} extended by shared Sybase write locks
          </p>
        </div>

        <div className="field-ledger-cell">
          <div className="flex items-center justify-between gap-2 text-[12.5px]">
            <span className="inline-flex items-center gap-2" style={{ color: 'var(--text-secondary)' }}>
              <span
                className="h-[7px] w-[7px] rounded-full shrink-0"
                style={{ backgroundColor: 'var(--emerald)' }}
                aria-hidden="true"
              />
              Portfolio migrated
            </span>
            <span className="font-mono-tabular text-[12px] font-semibold" style={{ color: 'var(--emerald-text)' }}>
              37%
            </span>
          </div>
          <div className="mt-2.5 flex items-baseline">
            <span className="field-stat-num">29</span>
            <span className="field-stat-unit">/ {PORTFOLIO_TOTALS.total} apps</span>
          </div>
          <p className="mt-2 text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
            Plan at M{CURRENT_MIGRATION_MONTH}: 33 apps (−4 variance)
          </p>
        </div>

        <div className="field-ledger-cell">
          <div className="flex items-center justify-between gap-2 text-[12.5px]">
            <span className="inline-flex items-center gap-2" style={{ color: 'var(--text-secondary)' }}>
              <span
                className="h-[7px] w-[7px] rounded-full shrink-0"
                style={{ backgroundColor: 'var(--accent)' }}
                aria-hidden="true"
              />
              Wave velocity
            </span>
            <span className="font-mono-tabular text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>
              {onTrackWavesCount}/{MIGRATION_WAVES.length} clear
            </span>
          </div>
          <div className="mt-2.5 flex items-baseline">
            <span className="field-stat-num">{portfolioStats.avgWaveProgress}</span>
            <span className="field-stat-unit">% avg completion</span>
          </div>
          <p className="mt-2 text-[12.5px]" style={{ color: 'var(--rose-text)' }}>
            {PORTFOLIO_TOTALS.dbLockedWaves} waves gated by shared Sybase tables
          </p>
        </div>

        <div className="field-ledger-cell">
          <div className="flex items-center justify-between gap-2 text-[12.5px]">
            <span className="inline-flex items-center gap-2" style={{ color: 'var(--text-secondary)' }}>
              <span
                className="h-[7px] w-[7px] rounded-full shrink-0"
                style={{ backgroundColor: 'var(--amber)' }}
                aria-hidden="true"
              />
              Execution &amp; gates
            </span>
            <Link
              to="/signoff"
              className="inline-flex items-center gap-1 text-[12px] font-semibold no-underline hover:underline"
              style={{ color: 'var(--text-primary)' }}
            >
              <span>Review</span>
              <ArrowRight size={12} weight="bold" />
            </Link>
          </div>
          <div className="mt-2.5 flex items-baseline">
            <span className="field-stat-num">
              {String(portfolioStats.awaitingSignoff).padStart(2, '0')}
            </span>
            <span className="field-stat-unit">awaiting</span>
          </div>
          <p className="mt-2 text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
            {portfolioStats.openGates} gates · {portfolioStats.pendingSmeRules} SME rules ·{' '}
            {portfolioStats.openPrs} open {portfolioStats.openPrs === 1 ? 'PR' : 'PRs'} ·{' '}
            {portfolioStats.mergedPrs} merged across all recipes
          </p>
        </div>
      </section>

      {/* Two-Column Analytical Band: Cutover Burn-Up + Vernier Portfolio Caliper */}
      <section
        className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.56fr)_minmax(0,1fr)]"
        style={{ borderBottom: '1px solid var(--border-hairline)' }}
      >
        <div
          className="px-7 py-5 max-md:px-4"
          style={{
            background: 'var(--bg-surface)',
            borderRight: '1px solid var(--border-hairline)',
          }}
        >
          <ArchitecturalBurnupChart />
        </div>

        <div
          className="flex flex-col justify-between gap-4 px-7 py-5 max-md:px-4"
          style={{ background: 'var(--bg-paper)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-semibold tracking-[-0.015em]" style={{ color: 'var(--text-primary)' }}>
                Portfolio Caliper
              </h2>
              <p className="mt-0.5 font-mono-tabular text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                {activeBreakdown
                  ? `${activeBreakdown.label} · ${activeBreakdown.value} apps (${Math.round((activeBreakdown.value / breakdownTotal) * 100)}%)`
                  : `${breakdownTotal} total applications`}
              </p>
            </div>
            <ClassicSegmentedControl<BreakdownPeriodId>
              size="sm"
              value={breakdownPeriod}
              onChange={(id) => {
                setBreakdownPeriod(id);
                setHoveredBreakdownId(null);
              }}
              aria-label="Portfolio caliper grouping"
              options={[
                { value: 'status', label: 'Status' },
                { value: 'track', label: 'Track' },
              ]}
            />
          </div>

          {/* Calibrated Vernier Segmented Measuring Bar */}
          <div className="space-y-1.5">
            <div
              className="relative flex h-[24px] w-full overflow-hidden"
              style={{
                borderTop: '1px solid var(--border-ink)',
                borderBottom: '1px solid var(--border-strong)',
                background: 'var(--bg-surface)',
              }}
              onMouseLeave={() => setHoveredBreakdownId(null)}
            >
              {breakdownItems.map((item) => {
                const widthPct = (item.value / breakdownTotal) * 100;
                const mappedFilter = caliperFilterFor(item.id);
                const isActive = mappedFilter !== null && activeFilter === mappedFilter;
                const dimmed = hoveredBreakdownId !== null && hoveredBreakdownId !== item.id && !isActive;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-label={`${item.label}: ${item.value} apps${mappedFilter ? '. Filters the timeline.' : ''}`}
                    aria-pressed={mappedFilter ? isActive : undefined}
                    onMouseEnter={() => setHoveredBreakdownId(item.id)}
                    onFocus={() => setHoveredBreakdownId(item.id)}
                    onBlur={() => setHoveredBreakdownId(null)}
                    onClick={() => toggleCaliper(item.id)}
                    className="h-full cursor-pointer border-0 p-0 transition-opacity duration-150"
                    style={{
                      width: `${widthPct}%`,
                      background: item.color,
                      opacity: dimmed ? 0.25 : 1,
                      borderRight: '1px solid var(--bg-paper)',
                      boxShadow: isActive ? 'inset 0 -3px 0 var(--text-primary)' : undefined,
                    }}
                  />
                );
              })}
            </div>
            {/* Hairline Vernier Graduation Scale */}
            <div className="relative h-2 w-full" aria-hidden="true">
              {Array.from({ length: 21 }, (_, idx) => {
                const isMajor = idx % 5 === 0;
                return (
                  <span
                    key={idx}
                    className="absolute top-0 w-px"
                    style={{
                      left: `${(idx / 20) * 100}%`,
                      height: isMajor ? 7 : 4,
                      background: isMajor ? 'var(--border-strong)' : 'var(--border-hairline)',
                    }}
                  />
                );
              })}
            </div>
            <div
              className="flex justify-between font-mono-tabular text-[10.5px]"
              style={{ color: 'var(--text-tertiary)' }}
              aria-hidden="true"
            >
              <span>0</span>
              <span>25%</span>
              <span>50%</span>
              <span>75%</span>
              <span>100%</span>
            </div>
          </div>

          {/* Hairline-Ruled Breakdown Rows */}
          <div className="grid grid-cols-1 gap-x-6 gap-y-2.5 sm:grid-cols-2">
            {breakdownItems.map((item) => {
              const pct = Math.round((item.value / breakdownTotal) * 100);
              const mappedFilter = caliperFilterFor(item.id);
              const isActive = mappedFilter !== null && activeFilter === mappedFilter;
              const isHighlighted = hoveredBreakdownId === item.id || isActive;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={mappedFilter ? isActive : undefined}
                  onMouseEnter={() => setHoveredBreakdownId(item.id)}
                  onMouseLeave={() => setHoveredBreakdownId(null)}
                  onFocus={() => setHoveredBreakdownId(item.id)}
                  onBlur={() => setHoveredBreakdownId(null)}
                  onClick={() => toggleCaliper(item.id)}
                  className="flex items-baseline justify-between gap-2 border-0 border-b bg-transparent pb-2 text-left cursor-pointer transition-opacity"
                  style={{
                    borderColor: isHighlighted ? 'var(--border-ink)' : 'var(--border-hairline)',
                    opacity: hoveredBreakdownId && !isHighlighted ? 0.45 : 1,
                    fontWeight: isActive ? 600 : 400,
                  }}
                >
                  <span className="inline-flex items-center gap-2 text-[13px]" style={{ color: 'var(--text-secondary)' }}>
                    <span
                      className="h-[7px] w-[7px] shrink-0 rounded-[1px]"
                      style={{ backgroundColor: item.color }}
                      aria-hidden="true"
                    />
                    <span className="truncate">{item.label}</span>
                  </span>
                  <span className="font-mono-tabular text-[13px] font-semibold shrink-0" style={{ color: 'var(--text-primary)' }}>
                    {item.value}{' '}
                    <span className="font-normal text-[12px]" style={{ color: 'var(--text-tertiary)' }}>
                      {pct}%
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Lower Surface Toolbar: Wave Filters (left) + View Switcher & Expand (right) */}
      <div ref={lowerToolbarRef} className="field-subbar py-1.5">
        {viewMode === 'timeline' ? (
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
        ) : (
          <span className="text-[13.5px] font-semibold tracking-[-0.015em]" style={{ color: 'var(--text-primary)' }}>
            {viewMode === 'variance' ? 'Schedule Variance · Plan vs Actual' : 'Portfolio Wave Statistics'}
          </span>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          {viewMode === 'timeline' && (
            <button type="button" className="btn-secondary h-[34px] px-3 text-[12.5px]" onClick={toggleAllWaves}>
              <ArrowsOutLineVertical size={14} />
              <span>{allExpanded ? 'Collapse Waves' : 'Expand Waves'}</span>
            </button>
          )}

          <ClassicSegmentedControl<RoadmapViewMode>
            size="md"
            value={viewMode}
            onChange={handleViewModeChange}
            aria-label="Roadmap view mode"
            options={[
              { value: 'timeline', label: 'Timeline', icon: <ChartBar size={14} /> },
              { value: 'variance', label: 'Plan vs Actual', icon: <ChartLineUp size={14} /> },
              { value: 'tile', label: 'Statistics', icon: <SquaresFour size={14} /> },
            ]}
          />
        </div>
      </div>

      {/* Main Lower Work Surface (min-height preserves scroll position across view switches) */}
      <div className="min-h-[680px]">
      <BlurCrossfade id={viewMode} duration={prefersReducedMotion ? 0 : 150} blur={prefersReducedMotion ? 0 : 2} morph="none">
        {viewMode === 'variance' ? (
          <div className="p-7 max-md:p-4">
            <PlanVsActual
              title="Wave Plan vs Actual Schedule Variance"
              task="Custody & Core Cutover (M2–M24)"
              steps={WAVE_PLAN_STEPS}
              now={CURRENT_MIGRATION_MONTH * MONTH_MS}
              formatTime={formatPlanMonth}
              formatDuration={formatPlanDuration}
              formatDelta={formatPlanDelta}
              className="!w-full !max-w-none"
            />
          </div>
        ) : viewMode === 'tile' ? (
          /* Hairline-Divided 3-Column Audit Matrix (Zero floating rounded cards) */
          <div
            className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3"
            style={{ background: 'var(--bg-surface)' }}
          >
            {[
              {
                title: 'Portfolio Disposition Mix',
                big: PORTFOLIO_TOTALS.total,
                suffix: '',
                cap: 'applications scheduled across W0–W4 waves',
                rows: [
                  { k: 'As-Is Lift & Shift', v: `${PORTFOLIO_TOTALS.asIs} apps`, tone: 'ok' as const },
                  { k: 'Cloud Modernize', v: `${PORTFOLIO_TOTALS.modernize} apps`, tone: 'ok' as const },
                  { k: 'Decommission / Retire', v: `${PORTFOLIO_TOTALS.retire} apps`, tone: 'neutral' as const },
                ],
              },
              {
                title: 'Wave Execution Velocity',
                big: portfolioStats.avgWaveProgress,
                suffix: '%',
                cap: `average completion across ${MIGRATION_WAVES.length} program waves`,
                rows: MIGRATION_WAVES.map((w) => ({
                  k: `${w.id} · ${w.title}`,
                  v: `${w.progress}%`,
                  tone: w.dbLocked ? ('warn' as const) : ('ok' as const),
                })),
              },
              {
                title: 'WP-00 Golden Baseline',
                big: portfolioStats.verifiedApps,
                suffix: '',
                cap: 'featured wave units with dual-run parity verified',
                rows: [
                  { k: 'Parity Verified', v: String(portfolioStats.verifiedApps), tone: 'ok' as const },
                  { k: 'In Progress / Spec Review', v: String(portfolioStats.inProgressApps), tone: 'neutral' as const },
                  { k: 'Blocked by Shared DB', v: String(portfolioStats.blockedApps), tone: 'warn' as const },
                ],
              },
              {
                title: 'Sybase Shared Table Locks',
                big: SYBASE_LOCK_ROWS.length,
                suffix: '',
                cap: 'shared Sybase tables gating cutover waves',
                rows: SYBASE_LOCK_ROWS.map((row) => ({
                  k: row.table,
                  v: row.waves,
                  tone: 'warn' as const,
                  node: row.table,
                })),
              },
              {
                title: 'Deterministic Batch PRs',
                big: portfolioStats.openPrs + portfolioStats.mergedPrs,
                suffix: '',
                cap: 'automated recipe pull requests opened or merged',
                rows: [
                  { k: 'Merged to target branch', v: String(portfolioStats.mergedPrs), tone: 'ok' as const },
                  { k: 'Open PRs awaiting review', v: String(portfolioStats.openPrs), tone: 'warn' as const },
                  { k: 'Ready for dry-run batch', v: String(portfolioStats.readyPrs), tone: 'neutral' as const },
                ],
              },
              {
                title: 'Onboarding & Sign-Off Gates',
                big: portfolioStats.openGates,
                suffix: '',
                cap: 'human governance gates awaiting SME approval',
                rows: [
                  { k: 'Active onboarding queues', v: String(portfolioStats.activeOnboard), tone: 'warn' as const },
                  { k: 'Simulated complete', v: String(portfolioStats.completedOnboard), tone: 'ok' as const },
                  { k: 'Resolved approval gates', v: String(portfolioStats.resolvedGates), tone: 'ok' as const },
                ],
              },
            ].map((tile) => (
              <article
                key={tile.title}
                className="flex flex-col justify-between p-7 max-md:p-5"
                style={{
                  borderRight: '1px solid var(--border-hairline)',
                  borderBottom: '1px solid var(--border-hairline)',
                }}
              >
                <div>
                  <h3 className="text-[14px] font-semibold tracking-[-0.015em]" style={{ color: 'var(--text-primary)' }}>
                    {tile.title}
                  </h3>
                  <div className="mt-3 field-stat-num">
                    {tile.big}
                    {tile.suffix && <span className="field-stat-unit">{tile.suffix}</span>}
                  </div>
                  <p className="mt-1.5 text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
                    {tile.cap}
                  </p>
                </div>
                <dl className="mt-5 grid gap-2 pt-4" style={{ borderTop: '1px solid var(--line-subtle)' }}>
                  {tile.rows.map((r) => {
                    const lockNode = 'node' in r && typeof r.node === 'string' ? r.node : undefined;
                    return (
                    <div key={r.k} className="flex items-baseline justify-between gap-2 text-[13px]">
                      <dt style={{ color: 'var(--text-secondary)' }}>
                        {lockNode ? (
                          <Link
                            to="/codegraph"
                            search={{ node: lockNode }}
                            className="font-mono-tabular no-underline hover:underline"
                            style={{ color: 'inherit' }}
                          >
                            {r.k}
                          </Link>
                        ) : (
                          r.k
                        )}
                      </dt>
                      <dd
                        className="font-mono-tabular font-semibold"
                        style={{
                          color:
                            r.tone === 'warn'
                              ? 'var(--rose-text)'
                              : r.tone === 'ok'
                                ? 'var(--emerald-text)'
                                : 'var(--text-primary)',
                        }}
                      >
                        {r.v}
                      </dd>
                    </div>
                    );
                  })}
                </dl>
              </article>
            ))}
          </div>
        ) : (
          /* Full-Width Synchronized Wave Gantt */
          <div className="flex flex-col">
            <div className="flex flex-col overflow-x-auto">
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
              <div className="relative flex min-w-[780px] md:min-w-[1040px] flex-col">
                {/* Shared SVG Hatch Pattern for Sybase-Blocked Waves */}
                <svg width="0" height="0" className="absolute" aria-hidden="true">
                  <defs>
                    <pattern
                      id={`sybase-hatch-${hatchId}`}
                      width="8"
                      height="8"
                      patternUnits="userSpaceOnUse"
                      patternTransform="rotate(45)"
                    >
                      <line
                        x1="0"
                        y1="0"
                        x2="0"
                        y2="8"
                        stroke="var(--vermilion)"
                        strokeWidth="2.4"
                        strokeOpacity="0.45"
                      />
                    </pattern>
                  </defs>
                </svg>

                {/* Gantt Column Header */}
                <div
                  className="field-gantt-row shrink-0 border-b"
                  style={{
                    borderColor: 'var(--border-hairline)',
                    background: 'var(--bg-subtle)',
                  }}
                >
                  <div
                    className="sticky left-0 z-20 flex h-9 items-center justify-between gap-2 border-r px-3.5 md:px-7 text-[12px] font-medium"
                    style={{
                      borderColor: 'var(--border-hairline)',
                      background: 'var(--bg-subtle)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <span className="truncate">
                      <span className="md:hidden">Wave / Scope</span>
                      <span className="hidden md:inline">Wave / Application Scope</span>
                    </span>
                    <span className="shrink-0 font-mono-tabular">Done</span>
                  </div>

                  <div className="relative h-9 select-none">
                    <TimelineGrid />
                    {ROADMAP_TIMELINE_MONTHS.map((tick) => {
                      const leftPct = monthToPercent(tick.month);
                      const isEndEdge = tick.month === TIMELINE_MAX_MONTH;
                      const isPlanMarker = tick.month === PLANNED_CUTOVER_BASELINE_MONTH;
                      return (
                        <div
                          key={tick.month}
                          className="pointer-events-none absolute inset-y-0 flex items-center font-mono-tabular text-[11.5px] whitespace-nowrap"
                          style={{
                            left: `${leftPct}%`,
                            transform: isEndEdge
                              ? 'translateX(calc(-100% - 8px))'
                              : isPlanMarker
                                ? 'translateX(-50%)'
                                : 'translateX(6px)',
                            color: tick.isNow
                              ? 'var(--vermilion)'
                              : isPlanMarker
                                ? 'var(--text-primary)'
                                : 'var(--text-tertiary)',
                            fontWeight: tick.isNow || isPlanMarker ? 600 : 400,
                          }}
                        >
                          {tick.label}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Gantt Body Rows */}
                <div className="relative flex flex-col">
                  {/* Continuous NOW + M22 Plan Rules */}
                  <div
                    aria-hidden="true"
                    className="field-gantt-row pointer-events-none absolute inset-0 z-[1]"
                  >
                    <div />
                    <div className="relative">
                      <div
                        className="absolute inset-y-0 w-[1.5px]"
                        style={{
                          left: `${nowLeftPercent}%`,
                          background: 'var(--vermilion)',
                          opacity: 0.72,
                        }}
                      />
                      <div
                        className="absolute inset-y-0 w-0 border-l border-dashed"
                        style={{
                          left: `${planBaselinePercent}%`,
                          borderColor: 'var(--border-strong)',
                          opacity: 0.85,
                        }}
                      />
                    </div>
                  </div>

                  <AnimatePresence initial={false}>
                    {visibleWaves.map((wave, waveIdx) => {
                      const isExpanded = Boolean(expandedWaves[wave.id]);
                      const isReceded = wave.status === 'on_track' && wave.progress >= 80 && !isExpanded;
                      const isBlocked = wave.status === 'blocked';
                      const barLeft = monthToPercent(wave.startMonth);
                      const barWidth = Math.max(8, monthToPercent(wave.endMonth) - barLeft);
                      const visibleApps = filterWaveApps(wave.apps, activeFilter);
                      const hiddenCount = Math.max(0, wave.appCounts.total - wave.apps.length);
                      const barStyle =
                        wave.tone === 'emerald'
                          ? {
                              bg: 'var(--bar-emerald-bg)',
                              border: 'var(--bar-emerald-border)',
                              ink: 'var(--bar-emerald-ink)',
                            }
                          : wave.tone === 'accent'
                            ? {
                                bg: 'var(--bar-accent-bg)',
                                border: 'var(--bar-accent-border)',
                                ink: 'var(--bar-accent-ink)',
                              }
                            : {
                                bg: 'var(--bar-neutral-bg)',
                                border: 'var(--bar-neutral-border)',
                                ink: 'var(--bar-neutral-ink)',
                              };

                      return (
                        <motion.div
                          key={wave.id}
                          ref={(el: HTMLDivElement | null) => {
                            waveRowRefs.current[wave.id] = el;
                          }}
                          className="relative z-[2]"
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
                            className="group field-gantt-row border-b transition-opacity"
                            style={{
                              borderColor: 'var(--border-hairline)',
                              opacity: isReceded ? 0.86 : 1,
                            }}
                          >
                            <div
                              className="row-item-surface sticky left-0 z-10 flex min-h-[60px] flex-col justify-center gap-1 border-r px-3.5 py-1.5 md:px-7"
                              data-expanded={isExpanded || undefined}
                              style={{ borderColor: 'var(--border-hairline)' }}
                            >
                              <button
                                type="button"
                                onClick={() => toggleWave(wave.id)}
                                aria-expanded={isExpanded}
                                className="flex w-full cursor-pointer items-center justify-between bg-transparent text-left"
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
                                        className="h-[6px] w-[6px] shrink-0 rounded-full"
                                        style={{ background: getToneDotColor(wave.tone) }}
                                      />
                                      <span className="truncate" style={{ color: 'var(--text-primary)' }}>
                                        <span className="font-mono-tabular">{wave.id}</span> · {wave.title}
                                      </span>
                                    </div>
                                    <div
                                      className="mt-0.5 truncate text-[12px]"
                                      style={{
                                        color: isBlocked || wave.dbLocked ? 'var(--rose-text)' : 'var(--text-secondary)',
                                      }}
                                    >
                                      {wave.evidenceSummary}
                                    </div>
                                  </div>
                                </div>

                                <span
                                  className="ml-2 shrink-0 font-mono-tabular text-[13px] font-semibold"
                                  style={{ color: getToneTextColor(wave.tone) }}
                                >
                                  {wave.progress}%
                                </span>
                              </button>
                              {wave.dbLocked && (
                                <div className="flex flex-col gap-1 pl-[26px]">
                                  {wave.dbLockTables.map((table) => (
                                    <Link
                                      key={table}
                                      to="/codegraph"
                                      search={{ node: table }}
                                      aria-label={`Open ${table} on the code graph`}
                                      className="inline-flex w-fit max-w-full items-center gap-1 rounded-[2px] px-1.5 py-0.5 text-[11px] font-medium no-underline"
                                      style={{
                                        color: 'var(--rose-text)',
                                        background: 'var(--rose-soft)',
                                        border: '1px solid var(--signal-danger-line)',
                                      }}
                                    >
                                      <LockSimple size={10} weight="bold" className="shrink-0" />
                                      <span className="shrink-0">DB Lock</span>
                                      <span className="min-w-0 break-all font-mono-tabular">{table}</span>
                                    </Link>
                                  ))}
                                </div>
                              )}
                            </div>

                            {/* Right Gantt Track */}
                            <div
                              className="relative min-h-[60px]"
                              style={{
                                background: isExpanded ? 'var(--bg-paper)' : 'var(--bg-surface)',
                              }}
                            >
                              <TimelineGrid />

                              <button
                                type="button"
                                tabIndex={-1}
                                aria-hidden="true"
                                onClick={() => toggleWave(wave.id)}
                                className="absolute top-1/2 z-[3] flex h-[28px] -translate-y-1/2 cursor-pointer items-center justify-between overflow-hidden rounded-[2px] px-2.5 text-[12px] font-medium whitespace-nowrap transition-opacity hover:opacity-90"
                                style={{
                                  left: `${barLeft}%`,
                                  width: `${barWidth}%`,
                                  background: isBlocked ? 'var(--bg-surface)' : barStyle.bg,
                                  border: wave.dbLocked
                                    ? '1px solid var(--vermilion)'
                                    : `1px solid ${barStyle.border}`,
                                  color: isBlocked ? 'var(--text-primary)' : barStyle.ink,
                                }}
                              >
                                {wave.dbLocked && (
                                  <svg
                                    className="pointer-events-none absolute inset-0 h-full w-full"
                                    aria-hidden="true"
                                  >
                                    <rect
                                      width="100%"
                                      height="100%"
                                      fill={`url(#sybase-hatch-${hatchId})`}
                                      opacity={isBlocked ? 0.95 : 0.45}
                                    />
                                  </svg>
                                )}
                                {wave.dbLocked && (
                                  <LockSimple
                                    size={12}
                                    weight="bold"
                                    className="relative shrink-0"
                                    style={{ color: isBlocked ? 'var(--rose-text)' : barStyle.ink }}
                                  />
                                )}
                                <span
                                  className="relative truncate px-1"
                                  style={
                                    isBlocked
                                      ? {
                                          background: 'var(--bg-surface)',
                                          color: 'var(--rose-text)',
                                          fontWeight: 600,
                                        }
                                      : undefined
                                  }
                                >
                                  {wave.barLabel}
                                </span>
                                <span
                                  className="relative ml-2 shrink-0 font-mono-tabular text-[11px] px-1"
                                  style={
                                    isBlocked
                                      ? { background: 'var(--bg-surface)', color: 'var(--text-primary)' }
                                      : { opacity: 0.9 }
                                  }
                                >
                                  {wave.barMetric}
                                </span>
                                {!isBlocked && wave.progress > 0 && wave.progress < 100 && (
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
                                    className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] origin-left"
                                    style={{ background: 'rgba(255,255,255,0.65)' }}
                                  />
                                )}
                              </button>
                            </div>
                          </div>

                          {/* Expanded App Unit Rows */}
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
                                    : { duration: 0.16, ease: EASE_CALM }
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
                                  const matchedUnit = units.find(
                                    (unit) => unit.id === app.id || unit.code === app.id,
                                  );
                                  const onboardingOnly =
                                    !matchedUnit && onboardingApps.some((item) => item.id === app.id);
                                  const railClass =
                                    'row-item sticky left-0 z-10 flex h-[48px] w-full items-center justify-between border-r pr-3 pl-5 text-left no-underline md:pr-5 md:pl-12';
                                  const railStyle = {
                                    borderColor: 'var(--border-hairline)',
                                    background: 'var(--bg-paper)',
                                  };
                                  const railBody = (
                                    <>
                                      <div className="min-w-0">
                                        <div className="flex items-center gap-2 text-[12.5px]">
                                          <span
                                            className="shrink-0 font-mono-tabular text-[12px] font-semibold"
                                            style={{ color: 'var(--text-primary)' }}
                                          >
                                            {app.id}
                                          </span>
                                          <span className="truncate" style={{ color: 'var(--text-secondary)' }}>
                                            {app.name}
                                          </span>
                                        </div>
                                        <div className="mt-0.5 flex min-w-0 items-center gap-2 overflow-hidden text-[11.5px]">
                                          <span
                                            className="shrink-0 whitespace-nowrap"
                                            style={{ color: 'var(--text-tertiary)' }}
                                          >
                                            {STRATEGY_LABELS[app.strategy]}
                                          </span>
                                          {app.dbLockTable && (
                                            <span
                                              className="inline-flex min-w-0 items-center gap-1 truncate font-mono-tabular text-[11px]"
                                              style={{ color: 'var(--rose-text)' }}
                                            >
                                              <Database size={10} className="shrink-0" />
                                              <span className="truncate">{app.dbLockTable}</span>
                                            </span>
                                          )}
                                        </div>
                                      </div>
                                      <div className="ml-2 flex shrink-0 items-center gap-1.5">
                                        <span
                                          className="font-mono-tabular text-[12px]"
                                          style={{ color: 'var(--text-secondary)' }}
                                        >
                                          {app.progress}%
                                        </span>
                                        {matchedUnit ? (
                                          <span
                                            className="intent-reveal inline-flex"
                                            style={{ color: 'var(--text-primary)' }}
                                            aria-hidden="true"
                                          >
                                            <ArrowUpRight size={13} />
                                          </span>
                                        ) : onboardingOnly ? (
                                          <span
                                            className="text-[11px] font-semibold"
                                            style={{ color: 'var(--text-primary)' }}
                                          >
                                            Onboarding →
                                          </span>
                                        ) : null}
                                      </div>
                                    </>
                                  );
                                  const barClass =
                                    'absolute top-[10px] z-[3] flex h-[28px] items-center justify-between gap-2 overflow-hidden rounded-[2px] border px-2.5 text-[12px] no-underline transition-colors';
                                  const barStyle = {
                                    left: `${appLeft}%`,
                                    width: `${appWidth}%`,
                                    background: 'var(--bg-surface)',
                                    borderColor: 'var(--border-hairline)',
                                    color: 'var(--text-secondary)',
                                  };
                                  const stageText = app.harnessStage.replace(
                                    new RegExp(`^${app.prMerged}/${app.prTotal}\\s+`),
                                    '',
                                  );
                                  const barBody = (
                                    <>
                                      <span className="relative flex min-w-0 items-center gap-2 truncate">
                                        <span
                                          className="inline-flex shrink-0 items-center gap-1 font-mono-tabular text-[11px]"
                                          style={{ color: 'var(--text-primary)' }}
                                        >
                                          <GitPullRequest size={11} />
                                          {app.prMerged}/{app.prTotal}
                                        </span>
                                        <span className="truncate">{stageText}</span>
                                      </span>
                                      <span
                                        className="relative inline-flex shrink-0 items-center gap-1 rounded-[2px] px-1.5 py-0.5 text-[11px] font-medium"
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
                                    </>
                                  );

                                  return (
                                    <motion.div
                                      key={app.id}
                                      initial={prefersReducedMotion ? false : { opacity: 0, y: -2 }}
                                      animate={{ opacity: 1, y: 0 }}
                                      transition={
                                        prefersReducedMotion
                                          ? { duration: 0 }
                                          : {
                                              duration: 0.12,
                                              delay: Math.min(appIdx, 6) * 0.015,
                                              ease: EASE_CALM,
                                            }
                                      }
                                      className="intent-group field-gantt-row border-b"
                                      style={{
                                        borderColor: 'var(--line-subtle)',
                                        background: 'var(--bg-paper)',
                                      }}
                                    >
                                      {matchedUnit ? (
                                        <button
                                          type="button"
                                          onClick={() => handleOpenApp(app)}
                                          aria-label={`Inspect ${app.id} ${app.name}`}
                                          className={`${railClass} cursor-pointer`}
                                          style={railStyle}
                                        >
                                          {railBody}
                                        </button>
                                      ) : onboardingOnly ? (
                                        <Link
                                          to="/onboarding"
                                          search={{ app: app.id }}
                                          onClick={() => setSelectedOnboardingAppId(app.id)}
                                          aria-label={`Open ${app.id} ${app.name} in Onboarding`}
                                          className={`${railClass} cursor-pointer`}
                                          style={railStyle}
                                        >
                                          {railBody}
                                        </Link>
                                      ) : (
                                        <div className={`${railClass} cursor-default`} style={railStyle}>
                                          {railBody}
                                        </div>
                                      )}

                                      <div className="relative h-[48px]">
                                        <TimelineGrid />
                                        {matchedUnit ? (
                                          <button
                                            type="button"
                                            tabIndex={-1}
                                            aria-hidden="true"
                                            onClick={() => handleOpenApp(app)}
                                            className={`${barClass} cursor-pointer hover:border-[var(--border-ink)]`}
                                            style={barStyle}
                                          >
                                            {barBody}
                                          </button>
                                        ) : onboardingOnly ? (
                                          <Link
                                            to="/onboarding"
                                            search={{ app: app.id }}
                                            tabIndex={-1}
                                            aria-hidden="true"
                                            onClick={() => setSelectedOnboardingAppId(app.id)}
                                            className={`${barClass} cursor-pointer hover:border-[var(--border-ink)]`}
                                            style={barStyle}
                                          >
                                            {barBody}
                                          </Link>
                                        ) : (
                                          <div className={barClass} style={barStyle} aria-hidden="true">
                                            {barBody}
                                          </div>
                                        )}
                                      </div>
                                    </motion.div>
                                  );
                                })}

                                {hiddenCount > 0 && activeFilter === 'all' && (
                                  <div
                                    className="field-gantt-row border-b"
                                    style={{
                                      borderColor: 'var(--border-hairline)',
                                      background: 'var(--bg-paper)',
                                    }}
                                  >
                                    <div
                                      className="sticky left-0 z-10 flex h-8 items-center border-r pl-5 md:pl-12 text-[12px]"
                                      style={{
                                        borderColor: 'var(--border-hairline)',
                                        background: 'var(--bg-paper)',
                                        color: 'var(--text-tertiary)',
                                      }}
                                    >
                                      +{hiddenCount} additional units in {wave.id} ledger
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
              </div>
              )}
            </div>

            {/* Footer Ledger Summary (outside horizontal scroll container so mobile never clips) */}
            {visibleWaves.length > 0 && (
              <footer
                className="flex flex-wrap items-center justify-between gap-2 px-4 md:px-7 py-3 text-[12px]"
                style={{
                  background: 'var(--bg-paper)',
                  color: 'var(--text-secondary)',
                }}
              >
                <div className="flex flex-wrap items-center gap-2.5 md:gap-3 font-mono-tabular">
                  <span>
                    <strong style={{ color: 'var(--text-primary)' }}>{PORTFOLIO_TOTALS.total}</strong> total
                  </span>
                  <span style={{ color: 'var(--border-strong)' }}>·</span>
                  <span>
                    <strong style={{ color: 'var(--text-primary)' }}>{PORTFOLIO_TOTALS.asIs}</strong> As-Is
                  </span>
                  <span style={{ color: 'var(--border-strong)' }}>·</span>
                  <span>
                    <strong style={{ color: 'var(--text-primary)' }}>{PORTFOLIO_TOTALS.modernize}</strong> Modernize
                  </span>
                  <span style={{ color: 'var(--border-strong)' }}>·</span>
                  <span>
                    <strong style={{ color: 'var(--text-primary)' }}>{PORTFOLIO_TOTALS.retire}</strong> Retire
                  </span>
                </div>
                <span className="text-pretty" style={{ color: 'var(--text-tertiary)' }}>
                  Select any expanded unit row to inspect PR traces, OpenWiki claims &amp; Sybase locks
                </span>
              </footer>
            )}
          </div>
        )}
      </BlurCrossfade>
      </div>
    </section>
  );
}

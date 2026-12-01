import { useMemo, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowUpRight,
  CaretRight,
  CheckCircle,
  Clock,
  Database,
  GitPullRequest,
  LockSimple,
  WarningCircle,
} from '@phosphor-icons/react';
import { SegmentedControl, type SegmentOption } from '@/components/uipros/segmented-control-clean';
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

const TIMELINE_MIN_MONTH = 2;
const TIMELINE_MAX_MONTH = 24;
const TIMELINE_SPAN = TIMELINE_MAX_MONTH - TIMELINE_MIN_MONTH;
const PLANNED_CUTOVER_BASELINE_MONTH = 22;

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
        borderColor: 'color-mix(in srgb, var(--emerald) 34%, transparent)',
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
        borderColor: 'color-mix(in srgb, var(--amber) 36%, transparent)',
        color: 'var(--amber-text)',
        railColor: 'var(--amber)',
      };
    case 'muted':
      return {
        background: 'var(--bg-elevated)',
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

/**
 * Shared linear-scale vertical tick gridlines aligned identically across header,
 * wave tracks, app sub-rows, and ledger summary strips via monthToPercent().
 */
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
              background: 'var(--border-hairline)',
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
  const { units, onboardingApps, openInspector, setSelectedOnboardingAppId, pushToast } =
    useFactory();
  const [activeFilter, setActiveFilter] = useState<RoadmapFilter>('all');
  const [expandedWaves, setExpandedWaves] = useState<Record<string, boolean>>({
    W1: true,
  });

  const visibleWaves = useMemo(
    () => MIGRATION_WAVES.filter((wave) => matchesFilter(wave, activeFilter)),
    [activeFilter],
  );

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

  const filterOptions = useMemo<SegmentOption<RoadmapFilter>[]>(
    () => [
      { value: 'all', label: 'All Waves', count: PORTFOLIO_TOTALS.total },
      { value: 'as-is', label: 'As-Is', count: PORTFOLIO_TOTALS.asIs },
      { value: 'modernize', label: 'Modernize', count: PORTFOLIO_TOTALS.modernize },
      { value: 'db-locked', label: 'DB Locked', count: PORTFOLIO_TOTALS.dbLockedWaves },
    ],
    [],
  );

  return (
    <section className="flex flex-1 flex-col overflow-hidden" aria-label="Migration Roadmap">
      {/* Linear-style timeline toolbar */}
      <div
        className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-2 text-[12px]"
        style={{
          borderColor: 'var(--border-hairline)',
          background: 'var(--bg-subtle)',
        }}
      >
        <SegmentedControl<RoadmapFilter>
          aria-label="Wave filter"
          variant="tray"
          size="sm"
          kind="radio"
          value={activeFilter}
          onChange={setActiveFilter}
          options={filterOptions}
        />

        <div
          className="flex flex-wrap items-center gap-4 text-[12px]"
          style={{ color: 'var(--text-secondary)' }}
        >
          <span className="inline-flex items-center gap-1.5">
            <span
              className="inline-block h-2.5 w-0 border-l"
              style={{ borderColor: 'var(--accent)' }}
              aria-hidden="true"
            />
            Current:{' '}
            <strong
              className="font-mono font-medium tabular-nums"
              style={{ color: 'var(--text-primary)' }}
            >
              M{CURRENT_MIGRATION_MONTH}
            </strong>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="inline-block h-2.5 w-0 border-l border-dashed"
              style={{ borderColor: 'var(--amber)' }}
              aria-hidden="true"
            />
            Planned Baseline:{' '}
            <strong
              className="font-mono font-medium tabular-nums"
              style={{ color: 'var(--text-primary)' }}
            >
              M{PLANNED_CUTOVER_BASELINE_MONTH}
            </strong>
          </span>
          <span>
            Target Cutover:{' '}
            <strong
              className="font-mono font-medium tabular-nums"
              style={{ color: 'var(--text-primary)' }}
            >
              M{TARGET_CUTOVER_MONTH}
            </strong>
          </span>
        </div>
      </div>

      {/* Scrollable synchronized Gantt grid */}
      <div className="flex-1 overflow-auto">
        {visibleWaves.length === 0 ? (
          <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-3 px-6 text-center">
            <p className="text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
              No waves match{' '}
              <strong style={{ color: 'var(--text-primary)' }}>
                {FILTER_LABELS[activeFilter]}
              </strong>
              .
            </p>
            <button type="button" className="btn-ghost" onClick={() => setActiveFilter('all')}>
              Show all waves
            </button>
          </div>
        ) : (
          <div className="relative flex min-h-full min-w-[1060px] flex-col">
            {/* Header Row */}
            <div
              className="sticky top-0 z-20 grid shrink-0 border-b"
              style={{
                gridTemplateColumns: '320px 1fr',
                borderColor: 'var(--border-hairline)',
                background: 'var(--bg-surface)',
              }}
            >
              <div
                className="sticky left-0 z-30 flex h-9 items-center justify-between border-r px-5 text-[11px] font-medium"
                style={{
                  borderColor: 'var(--border-hairline)',
                  background: 'var(--bg-surface)',
                  color: 'var(--text-tertiary)',
                }}
              >
                <span>Wave / Scope</span>
                <span>Progress</span>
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
                      className="pointer-events-none absolute inset-y-0 flex items-center font-mono text-[11px] whitespace-nowrap tabular-nums"
                      style={{
                        left: `${leftPct}%`,
                        transform: isEndEdge ? 'translateX(calc(-100% - 6px))' : 'translateX(6px)',
                        color: tick.isNow
                          ? 'var(--accent-text)'
                          : isPlanMarker
                            ? 'var(--amber-text)'
                            : 'var(--text-tertiary)',
                        fontWeight: tick.isNow || isPlanMarker ? 500 : 400,
                      }}
                    >
                      {isPlanMarker ? `${tick.label} · Plan` : tick.label}
                    </div>
                  );
                })}
                {/* Now cap marker */}
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-0 h-[5px] w-[5px] -translate-x-1/2 translate-y-1/2 rounded-full"
                  style={{
                    left: `${nowLeftPercent}%`,
                    background: 'var(--accent)',
                  }}
                />
                {/* PlanVsActual dashed planned-cutover cap */}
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

            {/* Body Rows */}
            <div className="relative flex flex-1 flex-col">
              {/* Full-height M4 · Now solid hairline + PlanVsActual M22 dashed planned-cutover marker */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 z-[2] grid"
                style={{ gridTemplateColumns: '320px 1fr' }}
              >
                <div />
                <div className="relative">
                  <div
                    className="absolute inset-y-0 w-px"
                    style={{
                      left: `${nowLeftPercent}%`,
                      background: 'var(--accent)',
                      opacity: 0.55,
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
                  // Subtle PlanVsActual baseline planned marker on blocked/delayed waves
                  const plannedEndMonth =
                    wave.status === 'blocked'
                      ? Math.max(wave.startMonth + 4, wave.endMonth - 1.5)
                      : null;
                  const plannedEndPct = plannedEndMonth ? monthToPercent(plannedEndMonth) : null;

                  return (
                    <motion.div
                      key={wave.id}
                      layout="position"
                      initial={prefersReducedMotion ? false : { opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0 }}
                      transition={
                        prefersReducedMotion ? { duration: 0 } : { duration: 0.12, ease: EASE_CALM }
                      }
                    >
                      {/* Wave Summary Row */}
                      <div
                        className="group grid border-b"
                        style={{
                          gridTemplateColumns: '320px 1fr',
                          borderColor: 'var(--border-hairline)',
                        }}
                      >
                        {/* Left sticky wave cell */}
                        <button
                          type="button"
                          onClick={() => toggleWave(wave.id)}
                          aria-expanded={isExpanded}
                          data-expanded={isExpanded || undefined}
                          className="row-item-surface sticky left-0 z-10 flex h-[54px] w-full cursor-pointer items-center justify-between border-r px-5 text-left"
                          style={{
                            borderColor: 'var(--border-hairline)',
                          }}
                        >
                          <div className="flex min-w-0 items-center gap-2">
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
                              <CaretRight size={12} />
                            </motion.span>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 text-[13px] font-medium">
                                <span
                                  className="h-[7px] w-[7px] shrink-0 rounded-full"
                                  style={{ background: getToneDotColor(wave.tone) }}
                                />
                                <span className="truncate" style={{ color: 'var(--text-primary)' }}>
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
                                className="truncate text-[11.5px]"
                                style={{ color: 'var(--text-secondary)' }}
                              >
                                {wave.evidenceSummary}
                              </div>
                            </div>
                          </div>

                          <span
                            className="ml-2 shrink-0 font-mono text-[11.5px] font-medium tabular-nums"
                            style={{ color: getToneTextColor(wave.tone) }}
                          >
                            {wave.progress}%
                          </span>
                        </button>

                        {/* Right Gantt timeline track */}
                        <div
                          className="relative h-[54px]"
                          style={{
                            background: isExpanded ? 'var(--bg-subtle)' : 'transparent',
                          }}
                        >
                          <TimelineGrid />

                          {/* Subtle PlanVsActual dashed planned target tick for blocked wave */}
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

                          {/* Gantt wave bar — crisp 2px bottom progress rail never slices bar text */}
                          <button
                            type="button"
                            tabIndex={-1}
                            aria-hidden="true"
                            onClick={() => toggleWave(wave.id)}
                            className="absolute top-[11px] z-[3] flex h-[31px] cursor-pointer items-center justify-between overflow-hidden rounded-[5px] border px-2.5 text-[12px] font-medium whitespace-nowrap transition-opacity hover:opacity-90"
                            style={{
                              left: `${barLeft}%`,
                              width: `${barWidth}%`,
                              background: barStyle.background,
                              borderColor: barStyle.borderColor,
                              color: barStyle.color,
                              boxShadow: 'var(--inner-highlight)',
                            }}
                          >
                            <span className="relative truncate">{wave.barLabel}</span>
                            <span className="relative ml-2 shrink-0 font-mono text-[11px] tabular-nums">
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
                                className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] origin-left"
                                style={{
                                  background: barStyle.railColor,
                                  opacity: 0.85,
                                }}
                              />
                            )}
                          </button>
                        </div>
                      </div>

                      {/* Expanded App Rows — overflow: clip preserves sticky left-0 column */}
                      <AnimatePresence initial={false}>
                        {isExpanded && (
                          <motion.div
                            key={`${wave.id}-apps`}
                            initial={
                              prefersReducedMotion ? { opacity: 1 } : { height: 0, opacity: 0 }
                            }
                            animate={{ height: 'auto', opacity: 1 }}
                            exit={prefersReducedMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                            transition={
                              prefersReducedMotion
                                ? { duration: 0 }
                                : { duration: 0.18, ease: EASE_CALM }
                            }
                            style={{ overflow: 'clip' }}
                          >
                            {visibleApps.map((app, appIdx) => {
                              const appLeft = monthToPercent(app.startMonth);
                              const appWidth = Math.max(10, monthToPercent(app.endMonth) - appLeft);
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
                                    gridTemplateColumns: '320px 1fr',
                                    borderColor: 'var(--border-hairline)',
                                    background: 'var(--bg-canvas)',
                                  }}
                                >
                                  {/* Interactive Left Sticky App Button */}
                                  <button
                                    type="button"
                                    onClick={() => handleOpenApp(app, wave.id)}
                                    aria-label={`Inspect ${app.id} ${app.name}`}
                                    className="row-item sticky left-0 z-10 flex h-[44px] w-full cursor-pointer items-center justify-between border-r pr-4 pl-11 text-left"
                                    style={{
                                      borderColor: 'var(--border-hairline)',
                                      background: 'var(--bg-canvas)',
                                    }}
                                  >
                                    <div className="min-w-0">
                                      <div className="flex items-center gap-1.5 text-[12px]">
                                        <span
                                          className="font-mono text-[11.5px] font-medium tabular-nums shrink-0"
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
                                      <div className="mt-0.5 flex items-center gap-2 text-[11px]">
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
                                        className="font-mono text-[11px] tabular-nums"
                                        style={{ color: 'var(--text-secondary)' }}
                                      >
                                        {app.progress}%
                                      </span>
                                      <span
                                        className="intent-reveal inline-flex"
                                        style={{ color: 'var(--accent-text)' }}
                                        aria-hidden="true"
                                      >
                                        <ArrowUpRight size={12} />
                                      </span>
                                    </div>
                                  </button>

                                  {/* Right timeline evidence strip */}
                                  <div className="relative h-[44px]">
                                    <TimelineGrid />

                                    {/* Interactive Sub-row bar with crisp 2px bottom progress rail */}
                                    <button
                                      type="button"
                                      tabIndex={-1}
                                      aria-hidden="true"
                                      onClick={() => handleOpenApp(app, wave.id)}
                                      className="absolute top-[9px] z-[3] flex h-[26px] cursor-pointer items-center justify-between gap-2 overflow-hidden rounded-[5px] border px-2 text-[11.5px] transition-colors hover:border-[var(--border-strong)]"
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
                                            opacity: 0.85,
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
                                  gridTemplateColumns: '320px 1fr',
                                  borderColor: 'var(--border-hairline)',
                                  background: 'var(--bg-canvas)',
                                }}
                              >
                                <div
                                  className="sticky left-0 z-10 flex h-8 items-center border-r pl-11 text-[11px]"
                                  style={{
                                    borderColor: 'var(--border-hairline)',
                                    background: 'var(--bg-canvas)',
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

              {/* Subtle continuous timeline breathing canvas + quiet portfolio ledger footer */}
              <div
                className="grid flex-1 min-h-[72px]"
                style={{ gridTemplateColumns: '320px 1fr' }}
              >
                <div
                  className="sticky left-0 z-10 border-r"
                  style={{
                    borderColor: 'var(--border-hairline)',
                    background: 'var(--bg-surface)',
                  }}
                />
                <div className="relative">
                  <TimelineGrid />
                </div>
              </div>
            </div>

            {/* Quiet Portfolio Ledger Footer Strip */}
            <footer
              className="sticky bottom-0 z-20 flex flex-wrap items-center justify-between gap-3 border-t px-5 py-2 text-[11.5px]"
              style={{
                borderColor: 'var(--border-hairline)',
                background: 'var(--bg-subtle)',
                color: 'var(--text-secondary)',
              }}
            >
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="font-mono font-medium" style={{ color: 'var(--text-primary)' }}>
                  {PORTFOLIO_TOTALS.total}
                </span>
                <span>portfolio apps</span>
                <span style={{ color: 'var(--text-tertiary)' }}>·</span>
                <span>
                  <strong
                    className="font-mono font-medium"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {PORTFOLIO_TOTALS.asIs}
                  </strong>{' '}
                  As-Is
                </span>
                <span style={{ color: 'var(--text-tertiary)' }}>·</span>
                <span>
                  <strong
                    className="font-mono font-medium"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {PORTFOLIO_TOTALS.modernize}
                  </strong>{' '}
                  Modernize
                </span>
                <span style={{ color: 'var(--text-tertiary)' }}>·</span>
                <span>
                  <strong
                    className="font-mono font-medium"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {PORTFOLIO_TOTALS.retire}
                  </strong>{' '}
                  Retire
                </span>
              </div>
              <span className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                Click any expanded app row to open Inspector · {PORTFOLIO_TOTALS.dbLockedWaves}{' '}
                Sybase locks active
              </span>
            </footer>
          </div>
        )}
      </div>
    </section>
  );
}

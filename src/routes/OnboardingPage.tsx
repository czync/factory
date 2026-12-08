import { useNavigate, useSearch } from '@tanstack/react-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Browser,
  CheckCircle,
  LockSimple,
  Play,
  PlugsConnected,
  TerminalWindow,
} from '@phosphor-icons/react';
import { ZeroCdpFallbackPanel } from '../components/ZeroCdpFallbackPanel';
import { BlurCrossfade } from '../components/uipros/blur-crossfade';
import { CopyButton } from '../components/uipros/copy-button';
import { NumberTicker } from '../components/uipros/number-ticker';
import { ClassicSegmentedControl } from '../components/uipros/segmented-control';
import { SegmentedControl, type SegmentOption } from '../components/uipros/segmented-control-clean';
import { SegmentedProgressBar } from '../components/uipros/segmented-progress-bar';
import { ShimmerText } from '../components/uipros/shimmer-loader';
import { Skeleton } from '../components/uipros/skeleton-clean';
import {
  type OnboardingApp,
  type OnboardingStep,
  type OnboardingWave,
} from '../data/executionData';
import { deriveAppParams } from '../../packages/shared/onboardingParams.ts';
import { useFactory } from '../data/store';
import { factoryQueryKeys, postOnboardingReceipt } from '../lib/factoryApi';
import { EASE_CALM, SPRING_CHECK } from '../lib/motion';

type WaveFilter = 'ALL' | OnboardingWave;
type StatusFilter = 'ALL' | 'ACTIVE' | 'DONE';

interface BusyStepState {
  appId: string;
  stepId: string;
  ctaLabel: string;
  rowLabel: string;
}

const WAVE_FILTER_PILLS: readonly { value: WaveFilter; label: string }[] = [
  { value: 'ALL', label: 'All' },
  { value: 'W0', label: 'W0' },
  { value: 'W1', label: 'W1' },
  { value: 'W2', label: 'W2' },
];

const STATUS_FILTER_OPTIONS: readonly { value: StatusFilter; label: string }[] = [
  { value: 'ALL', label: 'All Applications' },
  { value: 'ACTIVE', label: 'Active Queue' },
  { value: 'DONE', label: 'Simulated Complete' },
];

function getAppProgress(app: OnboardingApp) {
  const done = app.steps.filter((s) => s.status === 'completed').length;
  const total = app.steps.length;
  const nextStep = app.steps.find((s) => s.status === 'ready');
  return { done, total, isComplete: done === total, nextStep };
}

export function OnboardingPage() {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const queryClient = useQueryClient();
  const {
    onboardingApps: apps,
    selectedOnboardingAppId: selectedAppId,
    setSelectedOnboardingAppId: setSelectedAppId,
    notifyCopied,
    simulateOnboardingStep,
    pushToast,
  } = useFactory();
  const search = useSearch({ from: '/onboarding' });
  const navigate = useNavigate({ from: '/onboarding' });
  const [waveFilter, setWaveFilter] = useState<WaveFilter>('ALL');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [busyStep, setBusyStep] = useState<BusyStepState | null>(null);

  const logContainerRef = useRef<HTMLDivElement | null>(null);
  const prevLogMetaRef = useRef<{ appId: string; count: number } | null>(null);
  const [syncByReceipt, setSyncByReceipt] = useState<
    Record<string, 'syncing' | 'synced' | 'local'>
  >({});
  const pendingSync = useRef<{ appId: string; stepId: string } | null>(null);
  const { mutate: syncReceipt } = useMutation({
    mutationFn: postOnboardingReceipt,
    onMutate: ({ receipt }) => setSyncByReceipt((prev) => ({ ...prev, [receipt]: 'syncing' })),
    onSuccess: (_, { receipt }) => {
      setSyncByReceipt((prev) => ({ ...prev, [receipt]: 'synced' }));
      void queryClient.invalidateQueries({ queryKey: factoryQueryKeys.onboardingReceipts() });
    },
    onError: (_, { receipt }) => {
      setSyncByReceipt((prev) => ({ ...prev, [receipt]: 'local' }));
      pushToast('info', 'Local dry-run', 'Receipt sync failed. Retry from the step row.');
    },
  });
  useEffect(() => {
    const pending = pendingSync.current;
    if (!pending) return;
    const step = apps
      .find((a) => a.id === pending.appId)
      ?.steps.find((s) => s.id === pending.stepId);
    if (!step?.receipt) return;
    pendingSync.current = null;
    syncReceipt({
      appId: pending.appId,
      step: step.title,
      channel: step.channel,
      receipt: step.receipt,
      mode: 'dry-run',
    });
  }, [apps, syncReceipt]);

  const filteredApps = useMemo(() => {
    return apps.filter((app) => {
      if (waveFilter !== 'ALL' && app.wave !== waveFilter) {
        return false;
      }
      const { isComplete } = getAppProgress(app);
      if (statusFilter === 'ACTIVE' && isComplete) return false;
      if (statusFilter === 'DONE' && !isComplete) return false;
      return true;
    });
  }, [apps, waveFilter, statusFilter]);

  const selectedApp =
    filteredApps.find((a) => a.id === (search.app ?? selectedAppId)) ?? filteredApps[0];
  const visibleId = selectedApp?.id;
  useEffect(() => {
    if (visibleId && visibleId !== selectedAppId) setSelectedAppId(visibleId);
    if (search.app !== visibleId)
      void navigate({ search: (prev) => ({ ...prev, app: visibleId }), replace: true });
  }, [visibleId, selectedAppId, setSelectedAppId, search.app, navigate]);

  const logCount = selectedApp?.initialLogs.length ?? 0;

  useEffect(() => {
    if (!selectedApp) return;
    const prev = prevLogMetaRef.current;
    prevLogMetaRef.current = { appId: selectedApp.id, count: logCount };
    if (!prev || prev.appId !== selectedApp.id || logCount <= prev.count) {
      return;
    }
    const el = logContainerRef.current;
    if (el) {
      el.scrollTo({
        top: el.scrollHeight,
        behavior: prefersReducedMotion ? 'auto' : 'smooth',
      });
    }
  }, [selectedApp, logCount, prefersReducedMotion]);

  const handleRunStep = (app: OnboardingApp, step: OnboardingStep) => {
    if (busyStep || app.id !== visibleId || step.status !== 'ready') return;
    pendingSync.current = { appId: app.id, stepId: step.id };
    setBusyStep({
      appId: app.id,
      stepId: step.id,
      ctaLabel: 'Simulating…',
      rowLabel: 'Simulating…',
    });
    void simulateOnboardingStep(app.id, step.id)
      .catch(() => {
        pendingSync.current = null;
        pushToast('warning', 'Simulation failed', 'Retry the step.');
      })
      .finally(() => setBusyStep(null));
  };
  const portalParams = selectedApp && deriveAppParams(selectedApp.id);
  const progress = selectedApp && getAppProgress(selectedApp);
  const nextStep = progress?.nextStep;
  const isSelectedAppBusy = !!selectedApp && busyStep?.appId === selectedApp.id;

  const cliCommand = !selectedApp
    ? ''
    : nextStep?.channel === 'Portal Autofill'
      ? `factory onboard ${selectedApp.id} --channel portal --portal ${(nextStep.portalName ?? 'sailpoint').toLowerCase()} --attach-cdp=${selectedApp.cdpPort} --dry-run`
      : nextStep
        ? `factory onboard ${selectedApp.id} --channel ${nextStep.channel === 'GHE API' ? 'ghe' : 'harness'} --dry-run`
        : `factory onboard ${selectedApp.id} --channel all --attach-cdp=${selectedApp.cdpPort} --dry-run`;

  const progressSegments = (selectedApp?.steps ?? []).map((s) => ({
    id: s.id,
    label: s.title,
    state:
      s.status === 'completed'
        ? ('done' as const)
        : isSelectedAppBusy && busyStep?.stepId === s.id
          ? ('busy' as const)
          : s.status === 'ready'
            ? ('active' as const)
            : ('pending' as const),
  }));

  return (
    <section className="field-page" aria-label="Application Onboarding Workbench">
      {/* Architectural Header Band */}
      <header className="field-header-band">
        <div>
          <h1 className="field-h1">
            <span>Onboarding</span>
            <span className="field-h1-sub font-mono-tabular">
              {selectedApp && `${selectedApp.id} · ${selectedApp.name}`}
            </span>
          </h1>
          <p className="field-lead">
            {selectedApp && `${selectedApp.wave} · ${selectedApp.track} · `}Local dry-run simulation
          </p>
        </div>

        {selectedApp && progress && (
          <div className="field-actions">
            <div className="field-oled">
              <span
                className="h-[6px] w-[6px] rounded-full"
                style={{
                  background: isSelectedAppBusy ? 'var(--amber)' : 'var(--emerald)',
                }}
                aria-hidden="true"
              />
              <span>{isSelectedAppBusy ? 'SIMULATING' : 'LOCAL DRY-RUN'}</span>
            </div>

            <CopyButton
              text={cliCommand}
              label="Copy CLI"
              copiedLabel="Copied CLI"
              variant="secondary"
              size="md"
              onCopied={() => notifyCopied(`${selectedApp.id} onboarding CLI`)}
            />

            {progress.isComplete ? (
              <span
                className="inline-flex items-center gap-1.5 h-[34px] px-3.5 rounded-[3px] text-[13px] font-medium"
                style={{
                  background: 'var(--emerald-soft)',
                  color: 'var(--emerald-text)',
                  border: '1px solid var(--signal-ok-line)',
                }}
              >
                <CheckCircle size={14} weight="fill" />
                <span>Simulation Complete</span>
              </span>
            ) : (
              <button
                type="button"
                disabled={!nextStep || !!busyStep}
                aria-busy={isSelectedAppBusy || undefined}
                onClick={() => nextStep && handleRunStep(selectedApp, nextStep)}
                className="btn-primary"
              >
                {isSelectedAppBusy && busyStep ? (
                  <ShimmerText duration={1}>{busyStep.ctaLabel}</ShimmerText>
                ) : (
                  <>
                    <Play size={13} weight="fill" />
                    <span>Simulate Next Step (Dry-Run)</span>
                  </>
                )}
              </button>
            )}
          </div>
        )}
      </header>

      {/* Queue Status & Wave Filter Sub-Bar */}
      <div className="field-subbar">
        <SegmentedControl<StatusFilter>
          variant="underline"
          kind="tabs"
          size="md"
          value={statusFilter}
          onChange={setStatusFilter}
          aria-label="Filter onboarding queue"
          options={STATUS_FILTER_OPTIONS.map((opt): SegmentOption<StatusFilter> => ({
            value: opt.value,
            label: opt.label,
          }))}
        />

        <div className="flex items-center gap-3 py-1.5">
          <span className="font-mono-tabular text-[12px]" style={{ color: 'var(--text-tertiary)' }}>
            Queue <NumberTicker value={filteredApps.length} duration={200} />/{apps.length}
          </span>
          <ClassicSegmentedControl<WaveFilter>
            aria-label="Filter queue by wave"
            size="sm"
            value={waveFilter}
            onChange={setWaveFilter}
            options={WAVE_FILTER_PILLS.map((opt) => ({
              value: opt.value,
              label: <span className="font-mono-tabular">{opt.label}</span>,
            }))}
          />
        </div>
      </div>

      {/* Edge-to-Edge Full-Width Two-Pane Execution Workbench */}
      <div className="grid flex-1 min-h-0 grid-cols-1 lg:grid-cols-[316px_minmax(0,1fr)]">
        {/* LEFT PANE: App Queue */}
        <aside
          className="flex flex-col min-h-0 overflow-hidden border-b lg:border-b-0 lg:border-r"
          style={{
            borderColor: 'var(--border-hairline)',
            background: 'var(--bg-paper)',
          }}
          aria-label="Onboarding application queue"
        >
          <div className="flex-1 overflow-y-auto max-h-[300px] lg:max-h-none">
            {filteredApps.length === 0 ? (
              <div
                className="px-6 py-10 text-center text-[13px]"
                style={{ color: 'var(--text-tertiary)' }}
              >
                No applications match current filters.
              </div>
            ) : (
              <AnimatePresence initial={false}>
                {filteredApps.map((app) => {
                  const isSelected = app.id === selectedApp?.id;
                  const stats = getAppProgress(app);
                  const dotColor = stats.isComplete
                    ? 'var(--emerald)'
                    : stats.nextStep?.channel === 'Portal Autofill'
                      ? 'var(--accent)'
                      : stats.nextStep
                        ? 'var(--amber)'
                        : 'var(--text-tertiary)';

                  const metaText = stats.isComplete
                    ? `${stats.done}/${stats.total} simulated · Live pending`
                    : stats.nextStep?.channel === 'Portal Autofill'
                      ? `${stats.done}/${stats.total} · ${stats.nextStep.portalName ?? 'Portal'} ready`
                      : `${stats.done}/${stats.total} · ${stats.nextStep?.channel ?? 'Pending'}`;

                  return (
                    <motion.button
                      key={app.id}
                      layout="position"
                      initial={prefersReducedMotion ? false : { opacity: 0 }}
                      animate={{ opacity: stats.isComplete && !isSelected ? 0.62 : 1 }}
                      exit={{ opacity: 0 }}
                      transition={
                        prefersReducedMotion ? { duration: 0 } : { duration: 0.12, ease: EASE_CALM }
                      }
                      type="button"
                      aria-current={isSelected ? 'true' : undefined}
                      data-selected={isSelected || undefined}
                      onClick={() =>
                        void navigate({
                          search: (prev) => ({ ...prev, app: app.id }),
                          replace: true,
                        })
                      }
                      className="row-item relative w-full text-left px-6 py-3.5 flex items-center justify-between gap-2 cursor-pointer"
                      style={{
                        borderBottom: '1px solid var(--border-hairline)',
                      }}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 mb-0.5">
                          <span
                            className="h-[6px] w-[6px] rounded-full shrink-0"
                            style={{ background: dotColor }}
                            aria-hidden="true"
                          />
                          <span
                            className="text-[13px] font-semibold truncate"
                            style={{ color: 'var(--text-primary)' }}
                          >
                            <span className="font-mono-tabular">{app.id}</span> · {app.name}
                          </span>
                        </div>
                        <div
                          className="pl-3 text-[12px] truncate tabular-nums"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          {metaText}
                        </div>
                      </div>
                      <span
                        className="shrink-0 font-mono-tabular text-[11.5px] font-semibold"
                        style={{
                          color: isSelected
                            ? 'var(--accent-text)'
                            : stats.isComplete
                              ? 'var(--emerald-text)'
                              : 'var(--text-tertiary)',
                        }}
                      >
                        {stats.done}/{stats.total}
                      </span>
                    </motion.button>
                  );
                })}
              </AnimatePresence>
            )}
          </div>
        </aside>

        {/* RIGHT PANE: Full-Width Execution Pipeline */}
        <div className="flex flex-1 min-w-0 flex-col">
          {!selectedApp || !progress || !portalParams ? (
            <div className="p-7 space-y-3">
              <h2>No applications match these filters</h2>
              <button
                className="btn-secondary"
                onClick={() => {
                  setWaveFilter('ALL');
                  setStatusFilter('ALL');
                }}
              >
                Clear filters
              </button>
            </div>
          ) : (
            <div className="flex flex-col">
              {/* Flush 5-Column Derived Parameters Ledger */}
              <dl
                className="grid grid-cols-2 lg:grid-cols-[1.15fr_0.65fr_1.2fr_1.45fr_1.15fr] border-b"
                style={{
                  borderColor: 'var(--border-hairline)',
                  background: 'var(--bg-paper)',
                }}
              >
                {[
                  { label: 'Namespace', value: portalParams.namespace },
                  { label: 'Cost Center', value: portalParams.costCenter },
                  { label: 'IAM Role', value: portalParams.iamRole },
                  { label: 'GHE Repository', value: selectedApp.derivedParams.gheRepo },
                  { label: 'Vault Mount', value: selectedApp.derivedParams.vaultPath },
                ].map((param, idx) => (
                  <div
                    key={param.label}
                    className="min-w-0 px-5 py-3.5"
                    style={{
                      borderRight: idx === 4 ? 'none' : '1px solid var(--border-hairline)',
                    }}
                  >
                    <dt className="text-[11.5px]" style={{ color: 'var(--text-tertiary)' }}>
                      {param.label}
                    </dt>
                    <dd
                      className="mt-1 truncate font-mono-tabular text-[12px] font-medium"
                      style={{ color: 'var(--text-primary)' }}
                      title={param.value}
                    >
                      {param.value}
                    </dd>
                  </div>
                ))}
              </dl>

              {/* Progress Rail Strip */}
              <div
                className="flex flex-wrap items-center justify-between gap-4 px-7 py-3.5 max-md:px-4 border-b"
                style={{ borderColor: 'var(--border-hairline)' }}
              >
                <div className="flex items-center gap-3">
                  <h2
                    className="font-mono-tabular text-[12.5px] font-semibold"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    PIPELINE {progress.done}/{progress.total}
                  </h2>
                  <span className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                    {selectedApp.id} · {selectedApp.wave}
                  </span>
                </div>
                <div className="flex-1 min-w-[200px] max-w-[460px]">
                  <SegmentedProgressBar
                    ariaLabel={`${selectedApp.id} onboarding progress`}
                    segments={progressSegments}
                  />
                </div>
                <span className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                  Zero-CDP fallback ready
                </span>
              </div>

              {/* Flush Hairline Execution Step Rows */}
              <div className="overflow-x-auto">
                <div className="min-w-[600px]">
                  <div
                    className="grid items-center gap-3 px-7 py-2.5 text-[11.5px] font-medium max-md:px-4"
                    style={{
                      gridTemplateColumns: '32px minmax(0, 1fr) 118px 140px 112px',
                      background: 'var(--bg-subtle)',
                      borderBottom: '1px solid var(--border-hairline)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <span className="font-mono-tabular">#</span>
                    <span>Step &amp; Prerequisite</span>
                    <span>Channel</span>
                    <span>Receipt / Ticket</span>
                    <span className="text-right">Action</span>
                  </div>

                  {selectedApp.steps.map((step, idx) => {
                    const isPortal = step.channel === 'Portal Autofill';
                    const isStepBusy = isSelectedAppBusy && busyStep?.stepId === step.id;
                    const flashBg =
                      step.status === 'ready'
                        ? 'color-mix(in srgb, var(--accent-soft) 55%, var(--bg-surface))'
                        : 'transparent';

                    const shortChannelLabel = isPortal ? 'Portal' : step.channel;

                    return (
                      <div
                        key={step.id}
                        className="grid items-center gap-3 px-7 py-3.5 text-[13px] max-md:px-4"
                        style={{
                          gridTemplateColumns: '32px minmax(0, 1fr) 118px 140px 112px',
                          borderBottom: '1px solid var(--border-hairline)',
                          backgroundColor: flashBg,
                          opacity: step.status === 'blocked' ? 0.62 : 1,
                          transition: 'background-color 220ms var(--ease-calm)',
                        }}
                      >
                        <div className="flex items-center">
                          <AnimatePresence mode="popLayout" initial={false}>
                            {step.status === 'completed' ? (
                              <motion.span
                                key="completed"
                                initial={
                                  prefersReducedMotion ? { opacity: 1 } : { scale: 0.7, opacity: 0 }
                                }
                                animate={{ scale: 1, opacity: 1 }}
                                exit={{ opacity: 0 }}
                                transition={prefersReducedMotion ? { duration: 0 } : SPRING_CHECK}
                                className="inline-flex h-6 w-6 items-center justify-center rounded-[2px] border"
                                style={{
                                  borderColor: 'var(--signal-ok-line)',
                                  color: 'var(--emerald-text)',
                                }}
                              >
                                <CheckCircle size={14} weight="fill" />
                              </motion.span>
                            ) : step.status === 'ready' ? (
                              <motion.span
                                key="ready"
                                initial={false}
                                animate={{ scale: 1, opacity: 1 }}
                                className="inline-flex h-6 w-6 items-center justify-center rounded-[2px] font-mono-tabular text-[11.5px] font-semibold"
                                style={{
                                  background: 'var(--accent)',
                                  color: 'var(--on-accent)',
                                }}
                              >
                                {idx + 1}
                              </motion.span>
                            ) : (
                              <motion.span
                                key="blocked"
                                initial={false}
                                animate={{ opacity: 1 }}
                                className="inline-flex h-6 w-6 items-center justify-center rounded-[2px] border font-mono-tabular text-[11.5px]"
                                style={{
                                  borderColor: 'var(--border-hairline)',
                                  color: 'var(--text-tertiary)',
                                }}
                              >
                                {idx + 1}
                              </motion.span>
                            )}
                          </AnimatePresence>
                        </div>

                        <div className="min-w-0">
                          <div
                            className="font-semibold truncate"
                            style={{ color: 'var(--text-primary)' }}
                          >
                            {step.title}
                          </div>
                          <div
                            className="mt-0.5 text-[12px] truncate"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            {step.status === 'blocked' && step.prerequisiteLabel
                              ? `Requires: ${step.prerequisiteLabel}`
                              : step.subtitle}
                          </div>
                        </div>

                        <div>
                          <span
                            title={step.channel}
                            className="inline-flex items-center gap-1.5 text-[11.5px] whitespace-nowrap"
                            style={{
                              color: 'var(--text-secondary)',
                            }}
                          >
                            {isPortal ? <Browser size={11} /> : <PlugsConnected size={11} />}
                            {shortChannelLabel}
                          </span>
                        </div>

                        <div
                          className="text-[12px] truncate"
                          style={{
                            fontFamily: step.receipt ? 'var(--font-mono)' : 'var(--font-sans)',
                            color: step.receipt
                              ? 'var(--text-primary)'
                              : step.status === 'ready'
                                ? 'var(--accent-text)'
                                : 'var(--text-tertiary)',
                          }}
                        >
                          {isStepBusy ? (
                            <Skeleton width={92} height={13} radius={2} />
                          ) : (
                            <BlurCrossfade
                              id={step.receipt ?? step.status}
                              as="span"
                              duration={160}
                              blur={2}
                              morph="none"
                            >
                              {step.receipt ?? (step.status === 'ready' ? 'Ready' : 'Waiting')}
                            </BlurCrossfade>
                          )}
                        </div>

                        <div className="text-right">
                          {step.status === 'completed' ? (
                            <span
                              className="text-[12px] font-medium"
                              style={{ color: 'var(--emerald-text)' }}
                            >
                              {step.receipt?.startsWith('dry-run-') ? (
                                syncByReceipt[step.receipt] === 'synced' ? (
                                  'Receipt synced'
                                ) : (
                                  <button
                                    type="button"
                                    className="btn-ghost text-xs"
                                    disabled={syncByReceipt[step.receipt] === 'syncing'}
                                    title="Sync this local dry-run receipt"
                                    onClick={() =>
                                      step.receipt &&
                                      syncReceipt({
                                        appId: selectedApp.id,
                                        step: step.title,
                                        channel: step.channel,
                                        receipt: step.receipt,
                                        mode: 'dry-run',
                                      })
                                    }
                                  >
                                    {syncByReceipt[step.receipt] === 'syncing'
                                      ? 'Syncing…'
                                      : 'Local dry-run · Sync'}
                                  </button>
                                )
                              ) : (
                                'Simulated'
                              )}
                            </span>
                          ) : step.status === 'ready' ? (
                            <button
                              type="button"
                              disabled={!!busyStep}
                              aria-busy={isStepBusy || undefined}
                              onClick={() => handleRunStep(selectedApp, step)}
                              className="btn-secondary h-7 px-3 text-[12px]"
                            >
                              {isStepBusy && busyStep ? (
                                <ShimmerText duration={1}>{busyStep.rowLabel}</ShimmerText>
                              ) : isPortal ? (
                                'Preview Form'
                              ) : (
                                'Simulate'
                              )}
                            </button>
                          ) : (
                            <span
                              className="inline-flex items-center gap-1 text-[12px]"
                              style={{ color: 'var(--text-tertiary)' }}
                            >
                              <LockSimple size={12} />
                              Blocked
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Zero-CDP Fallback Section */}
              <div className="px-7 pb-5 max-md:px-4">
                <ZeroCdpFallbackPanel key={selectedApp.id} app={selectedApp} />
              </div>

              {/* Recessed Obsidian Live Dry-Run Trace Console */}
              <div
                className="flex flex-col"
                style={{
                  borderTop: '1px solid var(--border-ink)',
                  background: 'var(--oled-bg)',
                  color: 'var(--oled-ink)',
                }}
              >
                <div
                  className="flex items-center justify-between px-7 py-2.5 text-[11.5px] max-md:px-4"
                  style={{
                    borderBottom: '1px solid var(--oled-border)',
                    color: 'var(--oled-muted)',
                  }}
                >
                  <div className="flex items-center gap-2 min-w-0 font-mono-tabular">
                    <TerminalWindow size={13} />
                    <span className="truncate">Local dry-run simulation · {selectedApp.id}</span>
                  </div>
                  <span className="shrink-0 font-mono-tabular">
                    Live Dry-Run Trace · {selectedApp.initialLogs.length} events
                  </span>
                </div>

                <div
                  ref={logContainerRef}
                  role="log"
                  aria-live="polite"
                  aria-label="Onboarding execution log"
                  className="px-7 py-3 max-md:px-4 max-h-[188px] overflow-y-auto font-mono-tabular text-[12px] leading-[1.68] space-y-0.5"
                >
                  {selectedApp.initialLogs.map((entry) => {
                    const color =
                      entry.level === 'ok'
                        ? 'var(--oled-emerald)'
                        : entry.level === 'warn'
                          ? '#dfa15c'
                          : entry.level === 'cmd'
                            ? '#f1efe9'
                            : '#b4bac6';

                    const prefix =
                      entry.level === 'cmd'
                        ? '$'
                        : entry.level === 'ok'
                          ? '[ok]'
                          : entry.level === 'warn'
                            ? '[warn]'
                            : '[info]';

                    return (
                      <motion.div
                        key={entry.id}
                        initial={false}
                        className="flex items-baseline gap-2.5"
                      >
                        <span className="shrink-0 select-none" style={{ color: '#707786' }}>
                          {entry.timestamp}
                        </span>
                        <span className="shrink-0" style={{ color }}>
                          {prefix}
                        </span>
                        <span style={{ color }}>{entry.message}</span>
                      </motion.div>
                    );
                  })}
                  {isSelectedAppBusy && (
                    <div className="flex items-center gap-2.5 pt-1" aria-hidden="true">
                      <Skeleton
                        width={56}
                        height={11}
                        radius={2}
                        style={{ background: 'rgba(255, 255, 255, 0.1)' }}
                      />
                      <Skeleton
                        width={220}
                        height={11}
                        radius={2}
                        style={{ background: 'rgba(255, 255, 255, 0.14)' }}
                      />
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

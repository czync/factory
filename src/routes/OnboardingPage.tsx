import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Browser,
  CheckCircle,
  LockSimple,
  Play,
  PlayCircle,
  PlugsConnected,
  TerminalWindow,
} from '@phosphor-icons/react';
import { ZeroCdpFallbackPanel } from '../components/ZeroCdpFallbackPanel';
import { AgentProgressRing } from '../components/uipros/agent-progress-ring';
import { BlurCrossfade } from '../components/uipros/blur-crossfade';
import { CopyButton } from '../components/uipros/copy-button';
import { MultiStateBadge, type BadgeExecutionState } from '../components/uipros/multi-state-badge';
import { NumberTicker } from '../components/uipros/number-ticker';
import { SegmentedControl, type SegmentOption } from '../components/uipros/segmented-control-clean';
import { SegmentedProgressBar } from '../components/uipros/segmented-progress-bar';
import { ShimmerText } from '../components/uipros/shimmer-loader';
import {
  type OnboardingApp,
  type OnboardingLogEntry,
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

interface RowFlashState {
  appId: string;
  completedStepId: string;
  unlockedStepIds: string[];
  newLogIds: string[];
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

function nowTimestamp(): string {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function generateReceipt(step: OnboardingStep, appId: string, seq: number): string {
  const channel =
    step.channel === 'Portal Autofill'
      ? `portal:${(step.portalName ?? 'portal').toLowerCase()}`
      : step.channel === 'GHE API'
        ? 'ghe'
        : 'harness';
  return `dry-run:${channel}:${appId.toLowerCase()}:${seq}`;
}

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
    setOnboardingApps: setApps,
    selectedOnboardingAppId: selectedAppId,
    setSelectedOnboardingAppId: setSelectedAppId,
    onboardingReceiptSeq: receiptCounter,
    setOnboardingReceiptSeq: setReceiptCounter,
    notifyCopied,
    pushToast,
  } = useFactory();
  const [waveFilter, setWaveFilter] = useState<WaveFilter>('ALL');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [busyStep, setBusyStep] = useState<BusyStepState | null>(null);
  const [rowFlash, setRowFlash] = useState<RowFlashState | null>(null);
  const [syncBadgeState, setSyncBadgeState] = useState<BadgeExecutionState>('idle');

  const logContainerRef = useRef<HTMLDivElement | null>(null);
  const prevLogMetaRef = useRef<{ appId: string; count: number } | null>(null);
  const stepTimerRef = useRef<number | null>(null);
  const flashTimerRef = useRef<number | null>(null);

  const syncReceiptMutation = useMutation({
    mutationFn: postOnboardingReceipt,
    onMutate: () => {
      setSyncBadgeState('processing');
    },
    onSuccess: (created) => {
      setSyncBadgeState('success');
      void queryClient.invalidateQueries({ queryKey: factoryQueryKeys.onboardingReceipts() });
      pushToast(
        'success',
        `Dry-run receipt synced · ${created.receipt}`,
        `${created.appId} preview persisted to factory-server`,
      );
    },
    onError: (_err, variables) => {
      setSyncBadgeState('error');
      pushToast(
        'info',
        `Dry-run receipt kept local · ${variables.receipt}`,
        `${variables.appId} preview cached (factory-server offline)`,
      );
    },
  });

  useEffect(() => {
    return () => {
      if (stepTimerRef.current !== null) window.clearTimeout(stepTimerRef.current);
      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
    };
  }, []);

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

  const selectedApp = useMemo(() => {
    return apps.find((a) => a.id === selectedAppId) ?? filteredApps[0] ?? apps[0];
  }, [apps, filteredApps, selectedAppId]);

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

  const commitStep = (appId: string, stepId: string, seq: number) => {
    const app = apps.find((candidate) => candidate.id === appId);
    const targetStep = app?.steps.find((candidate) => candidate.id === stepId);
    if (!app || !targetStep || targetStep.status !== 'ready') return;

    // Compute all values before enqueueing the state update. React may defer or
    // replay functional updaters, so they must remain free of external writes.
    const receipt = generateReceipt(targetStep, app.id, seq);
    const syncPayload: Parameters<typeof postOnboardingReceipt>[0] = {
      appId: app.id,
      step: targetStep.title,
      channel: targetStep.channel,
      receipt,
      mode: 'dry-run',
    };
    const ts = nowTimestamp();
    const unlockedTitles: string[] = [];
    const unlockedIds = app.steps.flatMap((step) => {
      if (step.status === 'blocked' && step.prerequisiteStepId === stepId) {
        unlockedTitles.push(step.title);
        return [step.id];
      }
      return [];
    });
    const updatedSteps: OnboardingStep[] = app.steps.map((step) => {
      if (step.id === stepId) return { ...step, status: 'completed', receipt };
      if (step.status === 'blocked' && step.prerequisiteStepId === stepId) {
        return { ...step, status: 'ready' };
      }
      return step;
    });

    const newLogs: OnboardingLogEntry[] = [];
    if (targetStep.channel === 'Portal Autofill') {
      const portalFlag = (targetStep.portalName ?? 'SailPoint').toLowerCase();
      newLogs.push(
        {
          id: `log-${app.id}-${stepId}-${seq}-1`,
          timestamp: ts,
          level: 'cmd',
          message: `factory onboard ${app.id} --channel portal --portal ${portalFlag} --attach-cdp=${app.cdpPort} --dry-run`,
        },
        {
          id: `log-${app.id}-${stepId}-${seq}-2`,
          timestamp: ts,
          level: 'info',
          message: `Dry-run prepared ${targetStep.fieldCount ?? 0} fields for ${targetStep.portalName ?? 'Portal'} via local recipe · browser submit not performed`,
        },
        {
          id: `log-${app.id}-${stepId}-${seq}-3`,
          timestamp: ts,
          level: 'info',
          message: `Dry-run receipt ${receipt} recorded locally · no human submission confirmed`,
        },
      );
    } else {
      const channelFlag = targetStep.channel === 'GHE API' ? 'ghe' : 'harness';
      newLogs.push(
        {
          id: `log-${app.id}-${stepId}-${seq}-1`,
          timestamp: ts,
          level: 'cmd',
          message: `factory onboard ${app.id} --channel ${channelFlag} --dry-run`,
        },
        {
          id: `log-${app.id}-${stepId}-${seq}-2`,
          timestamp: ts,
          level: 'info',
          message: `Dry-run prepared ${targetStep.channel} request · external API call not performed · local receipt ${receipt}`,
        },
      );
    }

    if (unlockedTitles.length > 0) {
      newLogs.push({
        id: `log-${app.id}-${stepId}-${seq}-4`,
        timestamp: ts,
        level: 'info',
        message: `Prerequisite satisfied -> unlocked "${unlockedTitles.join(', ')}"`,
      });
    } else if (updatedSteps.every((step) => step.status === 'completed')) {
      newLogs.push({
        id: `log-${app.id}-${stepId}-${seq}-4`,
        timestamp: ts,
        level: 'info',
        message: `All onboarding steps simulated for ${app.id}. Live browser/API submission remains required before WP-00 baseline.`,
      });
    }

    setApps((prev) =>
      prev.map((currentApp) => {
        if (currentApp.id !== appId) return currentApp;
        const currentStep = currentApp.steps.find((step) => step.id === stepId);
        if (!currentStep || currentStep.status !== 'ready') return currentApp;
        return {
          ...currentApp,
          steps: updatedSteps,
          initialLogs: [...currentApp.initialLogs, ...newLogs],
        };
      }),
    );

    syncReceiptMutation.mutate(syncPayload);

    setRowFlash({
      appId,
      completedStepId: stepId,
      unlockedStepIds: unlockedIds,
      newLogIds: newLogs.map((log) => log.id),
    });
    if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
    flashTimerRef.current = window.setTimeout(() => {
      setRowFlash((curr) =>
        curr && curr.appId === appId && curr.completedStepId === stepId ? null : curr,
      );
      flashTimerRef.current = null;
    }, 520);
  };

  const handleRunStep = (app: OnboardingApp, step: OnboardingStep) => {
    if (busyStep !== null || step.status !== 'ready') return;
    const seq = receiptCounter;
    setReceiptCounter((c) => c + 1);

    const isPortal = step.channel === 'Portal Autofill';
    const ctaLabel = isPortal
      ? `Previewing ${step.fieldCount ?? 0} fields on ${step.portalName ?? 'Portal'}…`
      : `Preparing ${step.channel} preview…`;
    const rowLabel = isPortal ? 'Previewing…' : 'Preparing…';

    if (prefersReducedMotion) {
      commitStep(app.id, step.id, seq);
      return;
    }

    setBusyStep({ appId: app.id, stepId: step.id, ctaLabel, rowLabel });
    if (stepTimerRef.current !== null) window.clearTimeout(stepTimerRef.current);
    stepTimerRef.current = window.setTimeout(() => {
      setBusyStep(null);
      stepTimerRef.current = null;
      commitStep(app.id, step.id, seq);
    }, 560);
  };

  if (!selectedApp) {
    return null;
  }

  const portalParams = deriveAppParams(selectedApp.id);
  const progress = getAppProgress(selectedApp);
  const nextStep = progress.nextStep;
  const isSelectedAppBusy = busyStep?.appId === selectedApp.id;
  const primaryCtaLabel = !nextStep
    ? 'Simulation Complete'
    : nextStep.channel === 'Portal Autofill'
      ? 'Preview Portal Autofill'
      : 'Preview Next Step';

  const cliCommand =
    nextStep?.channel === 'Portal Autofill'
      ? `factory onboard ${selectedApp.id} --channel portal --portal ${(nextStep.portalName ?? 'sailpoint').toLowerCase()} --attach-cdp=${selectedApp.cdpPort} --dry-run`
      : nextStep
        ? `factory onboard ${selectedApp.id} --channel ${nextStep.channel === 'GHE API' ? 'ghe' : 'harness'} --dry-run`
        : `factory onboard ${selectedApp.id} --channel all --attach-cdp=${selectedApp.cdpPort} --dry-run`;

  const progressSegments = selectedApp.steps.map((s) => ({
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
    <section className="marlow-page" aria-label="Application Onboarding Workbench">
      {/* Marlow Breadcrumbs */}
      <div className="marlow-crumbs">
        <Link to="/">Workspace</Link>
        <span className="marlow-crumbs-sep">›</span>
        <span>Onboarding</span>
        <span className="marlow-crumbs-sep">›</span>
        <span className="marlow-crumbs-cur">{selectedApp.id}</span>
      </div>

      {/* Marlow Title + Primary Actions Row (uniform 34px controls) */}
      <div className="marlow-title-row">
        <h1 className="marlow-h1">
          <span>Onboarding:</span>
          <span className="marlow-h1-scope">
            {selectedApp.id} · {selectedApp.name}
          </span>
        </h1>

        <div className="marlow-actions">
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
              className="inline-flex items-center gap-1.5 h-[34px] px-3.5 rounded-[6px] text-[13.5px] font-semibold"
              style={{
                background: 'var(--emerald-soft)',
                color: 'var(--emerald-text)',
                border: '1px solid var(--signal-ok-line)',
              }}
            >
              <CheckCircle size={15} weight="fill" />
              <span>Simulation Complete</span>
            </span>
          ) : (
            <button
              type="button"
              disabled={!nextStep || isSelectedAppBusy}
              aria-busy={isSelectedAppBusy || undefined}
              onClick={() => nextStep && handleRunStep(selectedApp, nextStep)}
              className="btn-primary"
            >
              {isSelectedAppBusy && busyStep ? (
                <ShimmerText duration={1}>{busyStep.ctaLabel}</ShimmerText>
              ) : (
                <>
                  <Play size={13} weight="fill" />
                  <span>{primaryCtaLabel}</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Marlow Metadata Strip */}
      <div className="marlow-meta">
        <span className="marlow-meta-strong">
          Wave {selectedApp.wave} · {selectedApp.track}
        </span>
        <span>
          Steps Simulated: <NumberTicker value={progress.done} duration={220} />/{progress.total}
        </span>
        <span>Playwright CDP: :{selectedApp.cdpPort}</span>
        <MultiStateBadge
          state={isSelectedAppBusy ? 'processing' : syncBadgeState}
          labels={{
            idle: 'Dry-run ready',
            processing: isSelectedAppBusy ? 'Previewing…' : 'Syncing…',
            success: 'Dry-run synced',
            error: 'Local dry-run',
          }}
        />
      </div>

      {/* Marlow Underline Tabs (gliding spring indicator) */}
      <div className="mt-4">
        <SegmentedControl<StatusFilter>
          variant="underline"
          kind="tabs"
          size="md"
          value={statusFilter}
          onChange={setStatusFilter}
          aria-label="Filter onboarding queue"
          options={STATUS_FILTER_OPTIONS.map(
            (opt): SegmentOption<StatusFilter> => ({
              value: opt.value,
              label: opt.label,
            }),
          )}
        />
      </div>

      {/* Crisp Marlow Card Hosting App Queue + Execution Workbench */}
      <div className="marlow-card mt-4 grid flex-1 grid-cols-1 xl:grid-cols-[300px_minmax(0,1fr)]">
        {/* LEFT PANE: App Queue */}
        <aside
          className="flex flex-col min-h-0 overflow-hidden border-b xl:border-b-0 xl:border-r"
          style={{
            borderColor: 'var(--border-hairline)',
            background: 'var(--bg-surface)',
          }}
        >
          {/* Queue Header + Wave Pills */}
          <div
            className="flex items-center justify-between gap-2 px-4 py-2.5 shrink-0"
            style={{
              borderBottom: '1px solid var(--border-hairline)',
              background: 'var(--bg-subtle)',
            }}
          >
            <span className="text-[12px] font-semibold" style={{ color: 'var(--text-tertiary)' }}>
              Queue (<NumberTicker value={filteredApps.length} duration={220} />/{apps.length})
            </span>

            <div
              role="radiogroup"
              aria-label="Filter queue by wave"
              className="flex items-center gap-1"
            >
              {WAVE_FILTER_PILLS.map((opt) => {
                const active = waveFilter === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    data-active={active || undefined}
                    onClick={() => setWaveFilter(opt.value)}
                    className="chip h-6 rounded-[5px] px-2 text-[11.5px] font-medium cursor-pointer"
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Scrollable App List */}
          <div className="flex-1 overflow-y-auto max-h-[300px] xl:max-h-none">
            {filteredApps.length === 0 ? (
              <div
                className="px-4 py-8 text-center text-[13px]"
                style={{ color: 'var(--text-tertiary)' }}
              >
                No applications match current filters.
              </div>
            ) : (
              <AnimatePresence initial={false}>
                {filteredApps.map((app) => {
                  const isSelected = app.id === selectedApp.id;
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
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={
                        prefersReducedMotion ? { duration: 0 } : { duration: 0.12, ease: EASE_CALM }
                      }
                      type="button"
                      aria-current={isSelected ? 'true' : undefined}
                      data-selected={isSelected || undefined}
                      onClick={() => setSelectedAppId(app.id)}
                      className="row-item w-full text-left px-4 py-3 flex items-center justify-between gap-2 cursor-pointer"
                      style={{
                        borderBottom: '1px solid var(--border-hairline)',
                      }}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 mb-0.5">
                          <span
                            className="text-[13px] font-semibold truncate"
                            style={{ color: 'var(--text-primary)' }}
                          >
                            <span className="tabular-nums font-mono">{app.id}</span> · {app.name}
                          </span>
                        </div>
                        <div
                          className="text-[12px] truncate tabular-nums"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          {metaText}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className="text-[11px] font-mono px-1.5 py-0.5 rounded-[5px] tabular-nums"
                          style={{
                            background: 'var(--bg-subtle)',
                            border: '1px solid var(--border-hairline)',
                            color: 'var(--text-secondary)',
                          }}
                        >
                          {app.wave}
                        </span>
                        <span
                          className="w-[7px] h-[7px] rounded-full shrink-0"
                          style={{ background: dotColor }}
                        />
                      </div>
                    </motion.button>
                  );
                })}
              </AnimatePresence>
            )}
          </div>
        </aside>

        {/* RIGHT PANE: Execution Workbench */}
        <div className="flex-1 min-w-0 p-6">
          <BlurCrossfade id={selectedApp.id} duration={140} blur={2} morph="none">
            <div className="flex flex-col gap-4">
              {/* Detail Progress Header */}
              <div
                className="flex flex-col gap-3 pb-3.5"
                style={{ borderBottom: '1px solid var(--border-hairline)' }}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <AgentProgressRing
                      completed={progress.done}
                      total={progress.total}
                      busy={isSelectedAppBusy}
                    />
                    <h2
                      className="text-[16.5px] font-bold tracking-[-0.02em]"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      Execution Pipeline · <span className="font-mono">{selectedApp.id}</span>
                    </h2>
                    <span
                      className="text-[12px] tabular-nums"
                      style={{
                        color: progress.isComplete
                          ? 'var(--emerald-text)'
                          : 'var(--text-secondary)',
                      }}
                    >
                      (<span className="font-mono">{progress.done}/{progress.total}</span> dry-run
                      steps)
                    </span>
                  </div>
                  <span className="text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
                    Preview-only dry-run · No upstream submission is performed
                  </span>
                </div>

                <SegmentedProgressBar
                  ariaLabel={`${selectedApp.id} onboarding progress`}
                  segments={progressSegments}
                />
              </div>

            {/* Unboxed Derived Parameters Metadata Strip (3-column layout so identifiers never clip) */}
            <dl
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-3 pb-3.5"
              style={{ borderBottom: '1px solid var(--border-hairline)' }}
            >
              <div className="min-w-0">
                <dt className="text-[11px] mb-0.5" style={{ color: 'var(--text-tertiary)' }}>
                  Namespace
                </dt>
                <dd
                  className="text-[12px] font-mono break-all tabular-nums"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {portalParams.namespace}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-[11px] mb-0.5" style={{ color: 'var(--text-tertiary)' }}>
                  Cost Center
                </dt>
                <dd
                  className="text-[12px] font-mono tabular-nums"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {portalParams.costCenter}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-[11px] mb-0.5" style={{ color: 'var(--text-tertiary)' }}>
                  IAM Role
                </dt>
                <dd
                  className="text-[12px] font-mono break-all tabular-nums"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {portalParams.iamRole}
                </dd>
              </div>
              <div className="min-w-0 sm:col-span-2">
                <dt className="text-[11px] mb-0.5" style={{ color: 'var(--text-tertiary)' }}>
                  GHE Repository
                </dt>
                <dd
                  className="text-[12px] font-mono break-all tabular-nums"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {selectedApp.derivedParams.gheRepo}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-[11px] mb-0.5" style={{ color: 'var(--text-tertiary)' }}>
                  Vault Mount
                </dt>
                <dd
                  className="text-[12px] font-mono break-all tabular-nums"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {selectedApp.derivedParams.vaultPath}
                </dd>
              </div>
            </dl>

            {/* Hairline Step Table (horizontally scrollable on narrow screens) */}
            <div
              className="rounded-[8px] overflow-x-auto"
              style={{
                border: '1px solid var(--border-hairline)',
                background: 'var(--bg-surface)',
              }}
            >
              <div className="min-w-[540px]">
              {/* Table Header */}
              <div
                className="grid items-center gap-3 px-3.5 py-2 text-[11px] font-medium"
                style={{
                  gridTemplateColumns: '24px minmax(0, 1fr) 110px 124px 96px',
                  background: 'var(--bg-subtle)',
                  borderBottom: '1px solid var(--border-hairline)',
                  color: 'var(--text-tertiary)',
                }}
              >
                <span />
                <span>Step &amp; Prerequisite</span>
                <span>Channel</span>
                <span>Receipt / Ticket</span>
                <span className="text-right">Action</span>
              </div>

              {/* Step Rows */}
              {selectedApp.steps.map((step, idx) => {
                const isLast = idx === selectedApp.steps.length - 1;
                const isPortal = step.channel === 'Portal Autofill';
                const isStepBusy = isSelectedAppBusy && busyStep?.stepId === step.id;
                const isJustCompleted =
                  rowFlash?.appId === selectedApp.id && rowFlash.completedStepId === step.id;
                const isJustUnlocked =
                  rowFlash?.appId === selectedApp.id && rowFlash.unlockedStepIds.includes(step.id);

                const flashBg = isJustCompleted
                  ? 'var(--emerald-soft)'
                  : isJustUnlocked
                    ? 'var(--accent-soft)'
                    : 'transparent';

                const shortChannelLabel = isPortal ? 'Portal' : step.channel;

                return (
                  <div
                    key={step.id}
                    className="grid items-center gap-3 px-3.5 py-3 text-[12.5px]"
                    style={{
                      gridTemplateColumns: '24px minmax(0, 1fr) 110px 124px 96px',
                      borderBottom: isLast ? 'none' : '1px solid var(--border-hairline)',
                      backgroundColor: flashBg,
                      transition: 'background-color 240ms var(--ease-calm)',
                    }}
                  >
                    {/* Status Icon */}
                    <div className="flex items-center justify-center">
                      <AnimatePresence mode="popLayout" initial={false}>
                        {step.status === 'completed' ? (
                          <motion.span
                            key="completed"
                            initial={
                              prefersReducedMotion ? { opacity: 1 } : { scale: 0.65, opacity: 0 }
                            }
                            animate={{ scale: 1, opacity: 1 }}
                            exit={
                              prefersReducedMotion ? { opacity: 0 } : { scale: 0.8, opacity: 0 }
                            }
                            transition={prefersReducedMotion ? { duration: 0 } : SPRING_CHECK}
                            className="inline-flex"
                          >
                            <CheckCircle size={16} weight="fill" color="var(--emerald)" />
                          </motion.span>
                        ) : step.status === 'ready' ? (
                          <motion.span
                            key="ready"
                            initial={
                              prefersReducedMotion ? { opacity: 1 } : { scale: 0.8, opacity: 0 }
                            }
                            animate={{ scale: 1, opacity: 1 }}
                            exit={
                              prefersReducedMotion ? { opacity: 0 } : { scale: 0.8, opacity: 0 }
                            }
                            transition={
                              prefersReducedMotion
                                ? { duration: 0 }
                                : { duration: 0.14, ease: EASE_CALM }
                            }
                            className="inline-flex"
                          >
                            <PlayCircle size={16} weight="duotone" color="var(--accent-text)" />
                          </motion.span>
                        ) : (
                          <motion.span
                            key="blocked"
                            initial={false}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            transition={{ duration: 0.12 }}
                            className="inline-flex"
                          >
                            <LockSimple size={15} color="var(--text-tertiary)" />
                          </motion.span>
                        )}
                      </AnimatePresence>
                    </div>

                    {/* Title & Subtitle / Prerequisite */}
                    <div className="min-w-0">
                      <div
                        className="font-medium truncate"
                        style={{
                          color:
                            step.status === 'blocked'
                              ? 'var(--text-secondary)'
                              : 'var(--text-primary)',
                        }}
                      >
                        {step.title}
                      </div>
                      <div
                        className="text-[11.5px] truncate"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        {step.status === 'blocked' && step.prerequisiteLabel
                          ? `Pre-req: ${step.prerequisiteLabel}`
                          : step.subtitle}
                      </div>
                    </div>

                    {/* Channel Tag (Geist Sans 11px — calm neutral styling so accent stays focal on primary CTA) */}
                    <div>
                      <span
                        title={step.channel}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] text-[11px] font-medium whitespace-nowrap"
                        style={{
                          color: 'var(--text-secondary)',
                          background: 'var(--bg-subtle)',
                          border: '1px solid var(--border-hairline)',
                        }}
                      >
                        {isPortal ? <Browser size={11} /> : <PlugsConnected size={11} />}
                        {shortChannelLabel}
                      </span>
                    </div>

                    {/* Receipt / Ticket */}
                    <div
                      className="text-[11.5px] truncate tabular-nums"
                      style={{
                        fontFamily: step.receipt ? 'var(--font-mono)' : 'var(--font-sans)',
                        color: step.receipt ? 'var(--text-primary)' : 'var(--text-tertiary)',
                      }}
                    >
                      <BlurCrossfade
                        id={step.receipt ?? step.status}
                        as="span"
                        duration={180}
                        blur={2}
                        morph="none"
                      >
                        {step.receipt ?? (step.status === 'ready' ? 'Pending' : 'Waiting')}
                      </BlurCrossfade>
                    </div>

                    {/* Action */}
                    <div className="text-right">
                      {step.status === 'completed' ? (
                        <span
                          className="text-[12px] font-medium"
                          style={{ color: 'var(--emerald-text)' }}
                        >
                          Simulated
                        </span>
                      ) : step.status === 'ready' ? (
                        <button
                          type="button"
                          disabled={isSelectedAppBusy}
                          aria-busy={isStepBusy || undefined}
                          onClick={() => handleRunStep(selectedApp, step)}
                          className="btn-secondary h-7 px-2.5 text-[12px]"
                        >
                          {isStepBusy && busyStep ? (
                            <ShimmerText duration={1}>{busyStep.rowLabel}</ShimmerText>
                          ) : isPortal ? (
                            'Preview Form'
                          ) : (
                            'Preview API'
                          )}
                        </button>
                      ) : (
                        <span className="text-[12px]" style={{ color: 'var(--text-tertiary)' }}>
                          Blocked
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
              </div>
            </div>

            {/* Zero-CDP Fallback Panel (de-boxed hairline section) */}
            <ZeroCdpFallbackPanel key={selectedApp.id} app={selectedApp} />

            {/* Bottom Structured Terminal Strip */}
            <div
              className="rounded-[7px] overflow-hidden flex flex-col"
              style={{
                border: '1px solid var(--border-hairline)',
                background: 'var(--bg-canvas)',
              }}
            >
              <div
                className="flex items-center justify-between px-3.5 py-2 text-[11px]"
                style={{
                  borderBottom: '1px solid var(--border-hairline)',
                  background: 'var(--bg-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <TerminalWindow size={13} color="var(--text-tertiary)" />
                  <span className="truncate font-mono">
                    $ factory onboard {selectedApp.id} --attach-cdp={selectedApp.cdpPort} --dry-run
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span
                    className="w-1.5 h-1.5 rounded-full"
                    style={{ background: 'var(--emerald)' }}
                  />
                  <span
                    className="tabular-nums font-mono"
                    style={{ color: 'var(--text-tertiary)' }}
                  >
                    Playwright CDP :{selectedApp.cdpPort}
                  </span>
                </div>
              </div>

              <div
                ref={logContainerRef}
                role="log"
                aria-live="polite"
                aria-label="Onboarding execution log"
                className="px-3.5 py-2.5 max-h-[176px] overflow-y-auto text-[11.5px] leading-[1.65] space-y-0.5 font-mono"
              >
                {selectedApp.initialLogs.map((entry) => {
                  const color =
                    entry.level === 'ok'
                      ? 'var(--emerald-text)'
                      : entry.level === 'warn'
                        ? 'var(--amber-text)'
                        : entry.level === 'cmd'
                          ? 'var(--text-primary)'
                          : 'var(--text-secondary)';

                  const prefix =
                    entry.level === 'cmd'
                      ? '$'
                      : entry.level === 'ok'
                        ? '[ok]'
                        : entry.level === 'warn'
                          ? '[warn]'
                          : '[ready]';

                  const newIdx =
                    rowFlash?.appId === selectedApp.id ? rowFlash.newLogIds.indexOf(entry.id) : -1;
                  const isNewLine = newIdx >= 0 && !prefersReducedMotion;

                  return (
                    <motion.div
                      key={entry.id}
                      initial={isNewLine ? { opacity: 0, y: 3 } : false}
                      animate={{ opacity: 1, y: 0 }}
                      transition={
                        isNewLine
                          ? { duration: 0.16, delay: newIdx * 0.04, ease: EASE_CALM }
                          : { duration: 0 }
                      }
                      className="flex items-baseline gap-2"
                    >
                      <span
                        className="shrink-0 tabular-nums select-none"
                        style={{ color: 'var(--text-tertiary)' }}
                      >
                        {entry.timestamp}
                      </span>
                      <span className="shrink-0" style={{ color }}>
                        {prefix}
                      </span>
                      <span style={{ color }}>{entry.message}</span>
                    </motion.div>
                  );
                })}
              </div>
            </div>
          </div>
          </BlurCrossfade>
        </div>
      </div>
    </section>
  );
}

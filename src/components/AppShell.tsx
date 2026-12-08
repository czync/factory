import React, { Suspense, lazy, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  List,
  MagnifyingGlass,
  Moon,
  Sun,
  X,
} from '@phosphor-icons/react';
import {
  useLiveBatchRecipes,
  useLiveDecisions,
  useLiveOnboardingApps,
  useLiveSmeGroups,
} from '@/data/factoryDb';
import { useFactory } from '@/data/store';
import { useFactoryUi } from '@/data/uiStore';
import { CURRENT_ENGINEER, type ThemeMode } from '@/data/types';
import { factoryQueryKeys, fetchHealth } from '@/lib/factoryApi';
import { SPRING_INDICATOR, TRANSITION_FAST, TRANSITION_OVERLAY } from '@/lib/motion';
import { CommandPalette } from './CommandPalette';
import { FactoryLogo } from './FactoryLogo';
import { Kbd, Tooltip, TooltipProvider } from './ui/Primitives';
import { SlideDrawer } from './ui/SlideDrawer';
import { RunningNow, type RunningTask } from './uipros/running-now-clean';
import { Loading, Skeleton } from './uipros/skeleton-clean';

const LazyAppInspectorDrawer = lazy(() =>
  import('./AppInspectorDrawer').then((m) => ({ default: m.AppInspectorDrawer })),
);

export type FactoryTheme = ThemeMode;

interface AppShellProps {
  children: React.ReactNode;
}

type WorkspaceNavId = 'roadmap' | 'codegraph' | 'onboarding' | 'batch-prs' | 'signoff';

interface WorkspaceNavItem {
  id: WorkspaceNavId;
  to: string;
  label: string;
  match: (pathname: string) => boolean;
}

const WORKSPACE_NAV_ITEMS: readonly WorkspaceNavItem[] = [
  {
    id: 'roadmap',
    to: '/',
    label: 'Roadmap',
    match: (p) => p === '/',
  },
  {
    id: 'codegraph',
    to: '/codegraph',
    label: 'CodeGraph',
    match: (p) => p.startsWith('/codegraph'),
  },
  {
    id: 'onboarding',
    to: '/onboarding',
    label: 'Onboarding',
    match: (p) => p.startsWith('/onboarding'),
  },
  {
    id: 'batch-prs',
    to: '/batch-prs',
    label: 'Batch PRs',
    match: (p) => p.startsWith('/batch-prs'),
  },
  {
    id: 'signoff',
    to: '/signoff',
    label: 'Sign-Off',
    match: (p) => p.startsWith('/signoff'),
  },
];

export function AppShell({ children }: AppShellProps) {
  const {
    theme,
    toggleTheme,
    setActiveSignoffTab,
    setSelectedOnboardingAppId,
    setActiveBatchRecipeId,
    onboardingApps: fallbackOnboardingApps,
    batchRecipes: fallbackBatchRecipes,
    decisionQueue: fallbackDecisionQueue,
    smeGroups: fallbackSmeGroups,
    setCmdPaletteOpen,
    dismissToast,
  } = useFactory();

  const inspectorUnitId = useFactoryUi((s) => s.inspectorUnitId);
  const toasts = useFactoryUi((s) => s.toasts);

  const { data: liveDecisions } = useLiveDecisions();
  const { data: liveSmeGroups } = useLiveSmeGroups();
  const { data: liveOnboardingApps } = useLiveOnboardingApps();
  const { data: liveBatchRecipes } = useLiveBatchRecipes();

  const decisionQueue = liveDecisions.length > 0 ? liveDecisions : fallbackDecisionQueue;
  const smeGroups = liveSmeGroups.length > 0 ? liveSmeGroups : fallbackSmeGroups;
  const onboardingApps = liveOnboardingApps.length > 0 ? liveOnboardingApps : fallbackOnboardingApps;
  const batchRecipes = liveBatchRecipes.length > 0 ? liveBatchRecipes : fallbackBatchRecipes;

  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [inspectorMounted, setInspectorMounted] = useState(false);

  if (inspectorUnitId !== null && !inspectorMounted) {
    setInspectorMounted(true);
  }

  const healthQuery = useQuery({
    queryKey: factoryQueryKeys.health,
    queryFn: fetchHealth,
    refetchInterval: 20_000,
    retry: false,
  });

  const isServerLive = healthQuery.isSuccess && healthQuery.data.status === 'ok';

  const pendingDecisionsCount = decisionQueue.filter((item) => item.status === 'PENDING').length;
  const ruleItems = smeGroups.flatMap((group) => group.rules);
  const pendingRulesCount = ruleItems.filter((rule) => rule.status === 'PENDING').length;
  const pendingReviewCount = pendingDecisionsCount + pendingRulesCount;

  const runningTasks = useMemo<RunningTask[]>(() => {
    const tasks: RunningTask[] = [];
    for (const item of decisionQueue) {
      if (item.status !== 'PENDING') continue;
      tasks.push({
        id: `signoff:decision:${item.id}`,
        title: `${item.unitCode} · ${item.title}`,
        step: item.subtitle,
        done: 0,
        total: 1,
        state: 'needs-you',
      });
    }
    for (const group of smeGroups) {
      const groupTotal = group.rules.length;
      const groupDone = group.rules.filter((rule) => rule.status !== 'PENDING').length;
      for (const rule of group.rules) {
        if (rule.status !== 'PENDING') continue;
        tasks.push({
          id: `signoff:sme:${group.id}:${rule.id}`,
          title: `${group.unitId} · ${rule.id}`,
          step: `${group.unitName} · SME rule sign-off`,
          done: groupDone,
          total: groupTotal,
          state: 'needs-you',
        });
      }
    }
    for (const app of onboardingApps) {
      const done = app.steps.filter((step) => step.status === 'completed').length;
      const total = app.steps.length;
      if (total === 0 || done >= total) continue;
      const nextReady = app.steps.find((step) => step.status === 'ready');
      const nextBlocked = app.steps.find((step) => step.status === 'blocked');
      const next = nextReady ?? nextBlocked;
      if (!next) continue;
      tasks.push({
        id: `onboard:${app.id}`,
        title: `${app.id} · ${app.name}`,
        step: next.title,
        done,
        total,
        state: 'paused',
      });
    }
    for (const recipe of batchRecipes) {
      const readyCount = recipe.repos.filter((repo) => repo.status === 'ready').length;
      if (readyCount === 0) continue;
      const done = recipe.repos.filter((repo) => repo.status !== 'ready').length;
      tasks.push({
        id: `batch:${recipe.id}`,
        title: `Batch PR · ${recipe.name}`,
        step: `${readyCount} ${readyCount === 1 ? 'repo' : 'repos'} ready`,
        done,
        total: recipe.repos.length,
        state: 'paused',
      });
    }
    return tasks;
  }, [batchRecipes, decisionQueue, onboardingApps, smeGroups]);

  const handleOpenRunningTask = (taskId: string) => {
    if (taskId.startsWith('onboard:')) {
      const appId = taskId.slice('onboard:'.length);
      setSelectedOnboardingAppId(appId);
      void navigate({ to: '/onboarding', search: { app: appId } });
      return;
    }
    if (taskId.startsWith('batch:')) {
      const recipeId = taskId.slice('batch:'.length);
      const recipe = batchRecipes.find((item) => item.id === recipeId);
      if (recipe) setActiveBatchRecipeId(recipe.id);
      void navigate({ to: '/batch-prs', search: { recipe: recipeId } });
      return;
    }
    if (taskId.startsWith('signoff:decision:')) {
      const decisionId = taskId.slice('signoff:decision:'.length);
      setActiveSignoffTab('signoff');
      void navigate({ to: '/signoff', search: { tab: 'signoff', item: `DECISION:${decisionId}` } });
      return;
    }
    if (taskId.startsWith('signoff:sme:')) {
      const groupId = taskId.slice('signoff:sme:'.length).split(':')[0];
      setActiveSignoffTab('signoff');
      void navigate({
        to: '/signoff',
        search: { tab: 'signoff', item: groupId ? `SME_GROUP:${groupId}` : undefined },
      });
      return;
    }
    if (taskId.startsWith('signoff:')) {
      setActiveSignoffTab('signoff');
      void navigate({ to: '/signoff', search: { tab: 'signoff' } });
    }
  };

  const engineerInitial = CURRENT_ENGINEER.name.charAt(0).toUpperCase();

  return (
    <MotionConfig reducedMotion="user">
      <TooltipProvider delay={240}>
        <div className="field-shell">
          {/* Airy 52px Single-Row Architectural Masthead — Zero External Sidebar */}
          <header className="field-masthead">
            <div className="field-brand-wrap">
              <button
                type="button"
                className="field-icon-btn min-[961px]:hidden"
                aria-label="Open navigation"
                aria-expanded={mobileNavOpen}
                onClick={() => setMobileNavOpen(true)}
              >
                <List size={16} />
              </button>

              <Link to="/" className="field-brand" aria-label="FACTORY Migration Control Plane Home">
                <FactoryLogo size={22} />
                <span>FACTORY</span>
              </Link>
            </div>

            {/* Center Quiet Workspace Navigation */}
            <nav className="field-nav" aria-label="Primary workspaces">
              {WORKSPACE_NAV_ITEMS.map((item) => {
                const active = item.match(pathname);
                return (
                  <Link
                    key={item.id}
                    to={item.to}
                    aria-current={active ? 'page' : undefined}
                    className="field-nav-link"
                  >
                    <span>{item.label}</span>
                    {item.id === 'signoff' && pendingReviewCount > 0 && (
                      <span className="field-nav-count" aria-label={`${pendingReviewCount} pending sign-offs`}>
                        {pendingReviewCount}
                      </span>
                    )}
                    {active && (
                      <motion.span
                        layoutId="field-nav-rule"
                        transition={SPRING_INDICATOR}
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-x-0 bottom-[-1px] h-[2px]"
                        style={{ backgroundColor: 'var(--text-primary)' }}
                      />
                    )}
                  </Link>
                );
              })}
            </nav>

            {/* Right Minimal Utility Cluster */}
            <div className="field-mast-right">
              <Tooltip content="Search or jump to any route, app, wave, or recipe">
                <button
                  type="button"
                  className="field-cmd-trigger"
                  onClick={() => setCmdPaletteOpen(true)}
                  aria-label="Search workspace or run command (Command+K)"
                >
                  <MagnifyingGlass size={14} weight="regular" />
                  <Kbd shortcut="mod+K" />
                </button>
              </Tooltip>

              <div className="hidden lg:inline-flex shrink-0 items-center">
                <RunningNow
                  tasks={runningTasks}
                  align="end"
                  onOpen={handleOpenRunningTask}
                  labels={{
                    title: isServerLive
                      ? 'Operator attention · MCP Live'
                      : 'Operator attention · Local snapshot',
                    paused: 'Queued',
                    pausedCount: 'queued',
                    needsYou: 'need sign-off',
                    needsYouOne: 'needs sign-off',
                    needsYouBadge: 'Needs sign-off',
                    idle: 'Nothing queued',
                    empty: 'Nothing waiting on you',
                  }}
                />
              </div>

              <Tooltip
                content={
                  isServerLive
                    ? 'Connected to factory-server /health'
                    : 'Local workspace snapshot (factory-server offline)'
                }
              >
                <span
                  className="inline-flex h-[30px] items-center gap-1.5 px-2 font-mono-tabular text-[11px]"
                  style={{
                    color: isServerLive ? 'var(--emerald-text)' : 'var(--text-secondary)',
                  }}
                  aria-label={isServerLive ? 'MCP Live' : 'Offline · Seed Data'}
                >
                  <span
                    className="h-[6px] w-[6px] rounded-full"
                    style={{
                      backgroundColor: isServerLive ? 'var(--emerald)' : 'var(--text-secondary)',
                    }}
                    aria-hidden="true"
                  />
                  {isServerLive ? (
                    <span>Live</span>
                  ) : (
                    <>
                      <span className="sm:hidden">Offline</span>
                      <span className="hidden sm:inline">Offline · Seed Data</span>
                    </>
                  )}
                </span>
              </Tooltip>

              <Tooltip
                content={theme === 'dark' ? 'Switch to Mineral Daylight' : 'Switch to Obsidian Dark'}
              >
                <button
                  type="button"
                  onClick={toggleTheme}
                  className="field-icon-btn"
                  aria-label={
                    theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'
                  }
                >
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.span
                      key={theme}
                      initial={{ opacity: 0, rotate: -25, scale: 0.85 }}
                      animate={{ opacity: 1, rotate: 0, scale: 1 }}
                      exit={{ opacity: 0, rotate: 25, scale: 0.85 }}
                      transition={TRANSITION_FAST}
                      className="inline-flex items-center justify-center"
                    >
                      {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
                    </motion.span>
                  </AnimatePresence>
                </button>
              </Tooltip>

              <span
                className="field-avatar"
                title={`${CURRENT_ENGINEER.name} · ${CURRENT_ENGINEER.role}`}
                aria-label={`Signed in as ${CURRENT_ENGINEER.name}`}
              >
                {engineerInitial}
              </span>
            </div>
          </header>

          {/* Mobile Navigation Drawer */}
          <SlideDrawer
            open={mobileNavOpen}
            onClose={() => setMobileNavOpen(false)}
            side="left"
            width="xs"
            title="Workspaces"
            backdropClassName="min-[961px]:hidden"
            popupClassName="min-[961px]:hidden"
          >
            <nav aria-label="Mobile workspaces" className="flex flex-col gap-1">
              {WORKSPACE_NAV_ITEMS.map((item) => {
                const active = item.match(pathname);
                return (
                  <Link
                    key={item.id}
                    to={item.to}
                    onClick={() => setMobileNavOpen(false)}
                    aria-current={active ? 'page' : undefined}
                    className="flex items-center justify-between rounded-[3px] px-3 py-2.5 text-[13.5px] no-underline transition-colors"
                    style={{
                      background: active ? 'var(--bg-subtle)' : 'transparent',
                      color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                      fontWeight: active ? 600 : 500,
                      border: active
                        ? '1px solid var(--border-strong)'
                        : '1px solid transparent',
                    }}
                  >
                    <span>{item.label}</span>
                    {item.id === 'signoff' && pendingReviewCount > 0 && (
                      <span className="font-mono-tabular text-[11.5px]" style={{ color: 'var(--amber-text)' }}>
                        {pendingReviewCount}
                      </span>
                    )}
                  </Link>
                );
              })}
              <Link
                to="/signoff"
                onClick={() => {
                  setActiveSignoffTab('signoff');
                  setMobileNavOpen(false);
                }}
                className="mt-2 flex items-center justify-between rounded-[3px] px-3 py-2.5 text-[13.5px] no-underline"
                style={{
                  color: 'var(--text-primary)',
                  fontWeight: 600,
                  border: '1px solid var(--border-hairline)',
                }}
              >
                <span>{pendingReviewCount} awaiting sign-off</span>
              </Link>
              <div
                className="mt-3 flex items-center gap-2 px-3 text-[12px]"
                style={{ color: 'var(--text-secondary)' }}
                aria-label={isServerLive ? 'MCP Live' : 'Offline · Seed Data'}
              >
                <span
                  className="h-[6px] w-[6px] rounded-full"
                  style={{
                    backgroundColor: isServerLive ? 'var(--emerald)' : 'var(--text-secondary)',
                  }}
                  aria-hidden="true"
                />
                <span>{isServerLive ? 'Live' : 'Offline · Seed Data'}</span>
              </div>
            </nav>
          </SlideDrawer>

          {/* Full-Width Continuous Architectural Canvas */}
          <main className="field-main">
            <motion.div
              key={pathname}
              initial={{ opacity: 0, y: 2 }}
              animate={{ opacity: 1, y: 0 }}
              transition={TRANSITION_FAST}
              className="flex flex-1 min-h-0 min-w-0 flex-col"
            >
              <Suspense
                fallback={
                  <Loading immediate label="Loading workspace" className="flex flex-col gap-3 px-7 py-6">
                    <Skeleton width={220} height={16} radius={2} />
                    <Skeleton width="100%" height={12} radius={2} />
                    <Skeleton width="88%" height={12} radius={2} />
                    <Skeleton width="70%" height={12} radius={2} />
                  </Loading>
                }
              >
                {children}
              </Suspense>
            </motion.div>
          </main>

          {/* Global Overlays */}
          {inspectorMounted && (
            <Suspense
              fallback={
                <Loading
                  immediate
                  label="Loading application inspector"
                  className="flex flex-col gap-3 px-5 py-4"
                >
                  <Skeleton width={180} height={14} radius={2} />
                  <Skeleton width="100%" height={12} radius={2} />
                  <Skeleton width="76%" height={12} radius={2} />
                </Loading>
              }
            >
              <LazyAppInspectorDrawer />
            </Suspense>
          )}
          <CommandPalette theme={theme} onToggleTheme={toggleTheme} />

          {/* Bottom-Right Non-Intrusive Toast Stack */}
          <div
            aria-live="polite"
            className="pointer-events-none fixed bottom-5 right-5 z-50 flex w-[min(360px,calc(100vw-24px))] flex-col gap-2"
          >
            <AnimatePresence initial={false}>
              {toasts.map((toast) => {
                const dotColor =
                  toast.tone === 'success'
                    ? 'var(--emerald)'
                    : toast.tone === 'danger'
                      ? 'var(--rose)'
                      : toast.tone === 'warning'
                        ? 'var(--amber)'
                        : 'var(--accent)';
                return (
                  <motion.div
                    key={toast.id}
                    layout
                    initial={{ opacity: 0, y: 8, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 6, scale: 0.98 }}
                    transition={TRANSITION_OVERLAY}
                    className="pointer-events-auto relative flex items-start justify-between gap-3 overflow-hidden rounded-[4px] px-3.5 py-2.5"
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      border: '1px solid var(--border-strong)',
                      boxShadow: 'var(--shadow-popover)',
                    }}
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span
                        className="mt-1.5 h-[6px] w-[6px] rounded-full shrink-0"
                        style={{ backgroundColor: dotColor }}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <div
                          className="truncate text-[13px] font-semibold"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          {toast.title}
                        </div>
                        {toast.detail && (
                          <div
                            className="mt-0.5 truncate text-[12px]"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            {toast.detail}
                          </div>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-label="Dismiss notification"
                      onClick={() => dismissToast(toast.id)}
                      className="btn-ghost h-6 w-6 p-0 shrink-0"
                    >
                      <X size={13} />
                    </button>
                  </motion.div>
                );
              })}
            </AnimatePresence>
          </div>
        </div>
      </TooltipProvider>
    </MotionConfig>
  );
}

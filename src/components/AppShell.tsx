import React, { Suspense, lazy, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  Browser,
  CaretDoubleLeft,
  GitPullRequest,
  Graph,
  Lightning,
  List,
  MagnifyingGlass,
  MapTrifold,
  Moon,
  ShieldCheck,
  Sun,
  X,
  type Icon as PhosphorIcon,
} from '@phosphor-icons/react';
import {
  CODEGRAPH_NODES,
  MIGRATION_WAVES,
} from '@/data/factoryWorkspaceData';
import {
  useLiveBatchRecipes,
  useLiveDecisions,
  useLiveOnboardingApps,
  useLiveSmeGroups,
  useLiveUnits,
} from '@/data/factoryDb';
import { useFactory } from '@/data/store';
import { useFactoryUi } from '@/data/uiStore';
import { CURRENT_ENGINEER, type ThemeMode } from '@/data/types';
import { factoryQueryKeys, fetchHealth } from '@/lib/factoryApi';
import { SPRING_INDICATOR, TRANSITION_FAST, TRANSITION_OVERLAY } from '@/lib/motion';
import { CommandPalette } from './CommandPalette';
import { FactoryLogo } from './FactoryLogo';
import { Kbd, TooltipProvider } from './ui/Primitives';
import { SlideDrawer } from './ui/SlideDrawer';
import { MultiStateBadge } from './uipros/multi-state-badge';
import { NumberTicker } from './uipros/number-ticker';
import { RunningNow, type RunningTask } from './uipros/running-now-clean';

const LazyAppInspectorDrawer = lazy(() =>
  import('./AppInspectorDrawer').then((m) => ({ default: m.AppInspectorDrawer })),
);

export type FactoryTheme = ThemeMode;

interface AppShellProps {
  children: React.ReactNode;
}

type ProductRailId = 'roadmap' | 'codegraph' | 'onboarding' | 'batch-prs' | 'signoff' | 'portals';

interface ProductRailItem {
  id: ProductRailId;
  to: string;
  label: string;
  sectionTitle: string;
  icon: PhosphorIcon;
  match: (pathname: string) => boolean;
}

interface SidebarActionLink {
  key: string;
  label: string;
  count?: React.ReactNode;
  active?: boolean;
  to?: string;
  onClick?: () => void;
}

interface SidebarGroup {
  heading?: string;
  items: SidebarActionLink[];
}

const SYBASE_TABLES = CODEGRAPH_NODES.filter((n) => n.kind === 'sybase_table');

const PRODUCT_RAIL_ITEMS: readonly ProductRailItem[] = [
  {
    id: 'roadmap',
    to: '/',
    label: 'Roadmap',
    sectionTitle: 'Roadmap',
    icon: MapTrifold,
    match: (p) => p === '/',
  },
  {
    id: 'codegraph',
    to: '/codegraph',
    label: 'CodeGraph',
    sectionTitle: 'CodeGraph',
    icon: Graph,
    match: (p) => p.startsWith('/codegraph'),
  },
  {
    id: 'onboarding',
    to: '/onboarding',
    label: 'Onboard',
    sectionTitle: 'Onboarding',
    icon: Lightning,
    match: (p) => p.startsWith('/onboarding'),
  },
  {
    id: 'batch-prs',
    to: '/batch-prs',
    label: 'Batch PRs',
    sectionTitle: 'Batch PRs',
    icon: GitPullRequest,
    match: (p) => p.startsWith('/batch-prs'),
  },
  {
    id: 'signoff',
    to: '/signoff',
    label: 'Sign-Off',
    sectionTitle: 'Governance',
    icon: ShieldCheck,
    match: (p) => p.startsWith('/signoff'),
  },
  {
    id: 'portals',
    to: '/mock-portals/servicenow',
    label: 'Portals',
    sectionTitle: 'Portals',
    icon: Browser,
    match: (p) => p.startsWith('/mock-portals'),
  },
];

export function AppShell({ children }: AppShellProps) {
  const {
    theme,
    toggleTheme,
    units: fallbackUnits,
    setFocusedRoadmapWaveId,
    setActiveSignoffTab,
    setSelectedCodeGraphNodeId,
    onboardingApps: fallbackOnboardingApps,
    batchRecipes: fallbackBatchRecipes,
    decisionQueue: fallbackDecisionQueue,
    smeGroups: fallbackSmeGroups,
    verificationRules,
    openInspector,
    setCmdPaletteOpen,
    dismissToast,
  } = useFactory();

  // Fine-grained UI subscriptions via @tanstack/react-store
  const focusedRoadmapWaveId = useFactoryUi((s) => s.focusedRoadmapWaveId);
  const activeSignoffTab = useFactoryUi((s) => s.activeSignoffTab);
  const selectedCodeGraphNodeId = useFactoryUi((s) => s.selectedCodeGraphNodeId);
  const inspectorUnitId = useFactoryUi((s) => s.inspectorUnitId);
  const toasts = useFactoryUi((s) => s.toasts);

  // Live incremental relational queries via @tanstack/react-db
  const { data: liveUnits } = useLiveUnits();
  const { data: liveDecisions } = useLiveDecisions();
  const { data: liveSmeGroups } = useLiveSmeGroups();
  const { data: liveOnboardingApps } = useLiveOnboardingApps();
  const { data: liveBatchRecipes } = useLiveBatchRecipes();

  const units = liveUnits.length > 0 ? liveUnits : fallbackUnits;
  const decisionQueue = liveDecisions.length > 0 ? liveDecisions : fallbackDecisionQueue;
  const smeGroups = liveSmeGroups.length > 0 ? liveSmeGroups : fallbackSmeGroups;
  const onboardingApps = liveOnboardingApps.length > 0 ? liveOnboardingApps : fallbackOnboardingApps;
  const batchRecipes = liveBatchRecipes.length > 0 ? liveBatchRecipes : fallbackBatchRecipes;

  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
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

  const activeOnboardingCount = useMemo(
    () =>
      onboardingApps.filter((app) => app.steps.some((step) => step.status !== 'completed')).length,
    [onboardingApps],
  );

  const openBatchPrsCount = useMemo(
    () =>
      batchRecipes.reduce(
        (sum, recipe) => sum + recipe.repos.filter((repo) => repo.status === 'pr-open').length,
        0,
      ),
    [batchRecipes],
  );

  const pendingReviewCount = useMemo(() => {
    const pendingDecisions = decisionQueue.filter((item) => item.status === 'PENDING').length;
    const pendingRules = smeGroups
      .flatMap((group) => group.rules)
      .filter((rule) => rule.status === 'PENDING').length;
    return pendingDecisions + pendingRules;
  }, [decisionQueue, smeGroups]);

  const [pausedTaskIds, setPausedTaskIds] = useState<Record<string, boolean>>({});

  const runningTasks = useMemo<RunningTask[]>(() => {
    const tasks: RunningTask[] = [];
    for (const app of onboardingApps.slice(0, 2)) {
      const done = app.steps.filter((s) => s.status === 'completed').length;
      const total = app.steps.length;
      const nextStep = app.steps.find((s) => s.status !== 'completed');
      const id = `onboard:${app.id}`;
      const isPaused = Boolean(pausedTaskIds[id]);
      tasks.push({
        id,
        title: `${app.id} · ${app.name}`,
        step: nextStep ? nextStep.title : 'All onboarding steps simulated',
        done,
        total,
        state: done >= total ? 'done' : isPaused ? 'paused' : 'running',
      });
    }
    const openRecipe = batchRecipes.find((r) => r.repos.some((repo) => repo.status === 'ready'));
    if (openRecipe) {
      const done = openRecipe.repos.filter((r) => r.status !== 'ready').length;
      const total = openRecipe.repos.length;
      const id = `batch:${openRecipe.id}`;
      const isPaused = Boolean(pausedTaskIds[id]);
      tasks.push({
        id,
        title: `Batch PR · ${openRecipe.name}`,
        step: `${total - done} repos ready for deterministic PRs`,
        done,
        total,
        state: done >= total ? 'done' : isPaused ? 'paused' : 'running',
      });
    }
    if (pendingReviewCount > 0) {
      tasks.push({
        id: 'signoff:gates',
        title: 'Governance Sign-Off Gates',
        step: `${pendingReviewCount} pending SME rules & approval gates`,
        done: Math.max(0, decisionQueue.length - pendingReviewCount),
        total: Math.max(decisionQueue.length, pendingReviewCount),
        state: 'needs-you',
      });
    }
    return tasks;
  }, [batchRecipes, decisionQueue.length, onboardingApps, pausedTaskIds, pendingReviewCount]);

  const handleOpenRunningTask = (taskId: string) => {
    if (taskId.startsWith('onboard:')) {
      void navigate({ to: '/onboarding' });
    } else if (taskId.startsWith('batch:')) {
      void navigate({ to: '/batch-prs' });
    } else if (taskId.startsWith('signoff:')) {
      setActiveSignoffTab('signoff');
      void navigate({ to: '/signoff' });
    }
  };

  const activeProduct =
    PRODUCT_RAIL_ITEMS.find((item) => item.match(pathname)) ?? PRODUCT_RAIL_ITEMS[0]!;

  const sidebarGroups = useMemo<SidebarGroup[]>(() => {
    switch (activeProduct.id) {
      case 'roadmap':
        return [
          {
            items: [
              {
                key: 'rm-overview',
                label: 'Portfolio Schedule',
                active: focusedRoadmapWaveId === null,
                onClick: () => setFocusedRoadmapWaveId(null),
              },
            ],
          },
          {
            heading: 'Migration Waves',
            items: MIGRATION_WAVES.map((w) => ({
              key: `rm-wave-${w.id}`,
              label: `${w.id} · ${w.title}`,
              count: `${w.progress}%`,
              active: focusedRoadmapWaveId === w.id,
              onClick: () => setFocusedRoadmapWaveId(w.id),
            })),
          },
          {
            heading: 'Priority Units',
            items: units.slice(0, 4).map((u) => ({
              key: `rm-unit-${u.id}`,
              label: `${u.code} · ${u.name}`,
              count: u.wave,
              active: inspectorUnitId === u.id,
              onClick: () => openInspector(u.id, 'trace'),
            })),
          },
        ];

      case 'codegraph':
        return [
          {
            items: [
              {
                key: 'cg-main',
                label: 'AST & Sybase Graph',
                active: !SYBASE_TABLES.some(
                  (tbl) =>
                    selectedCodeGraphNodeId.toUpperCase() === tbl.id.toUpperCase() ||
                    selectedCodeGraphNodeId.toUpperCase() === tbl.name.toUpperCase(),
                ),
                onClick: () => {
                  setSelectedCodeGraphNodeId('app-012');
                  if (!pathname.startsWith('/codegraph')) {
                    void navigate({ to: '/codegraph' });
                  }
                },
              },
            ],
          },
          {
            heading: 'Shared Sybase Locks',
            items: SYBASE_TABLES.map((tbl) => ({
              key: `cg-tbl-${tbl.id}`,
              label: tbl.name,
              count: tbl.wave,
              active:
                selectedCodeGraphNodeId.toUpperCase() === tbl.id.toUpperCase() ||
                selectedCodeGraphNodeId.toUpperCase() === tbl.name.toUpperCase(),
              onClick: () => {
                setSelectedCodeGraphNodeId(tbl.name);
                if (!pathname.startsWith('/codegraph')) {
                  void navigate({ to: '/codegraph' });
                }
              },
            })),
          },
          {
            heading: 'App Inspectors',
            items: units.slice(0, 4).map((u) => ({
              key: `cg-unit-${u.id}`,
              label: `${u.code}`,
              count: `${u.knowledge.graphNodes}n`,
              active: inspectorUnitId === u.id,
              onClick: () => openInspector(u.id, 'deps'),
            })),
          },
        ];

      case 'onboarding':
        return [
          {
            heading: 'Workbench',
            items: [
              {
                key: 'ob-workbench',
                label: 'Execution Queue',
                count: <NumberTicker value={activeOnboardingCount} duration={220} />,
                active: true,
                to: '/onboarding',
              },
            ],
          },
          {
            heading: 'Portal Testbeds',
            items: [
              { key: 'ob-sn', label: 'ServiceNow Portal', to: '/mock-portals/servicenow' },
              { key: 'ob-sp', label: 'SailPoint IdentityIQ', to: '/mock-portals/sailpoint' },
              { key: 'ob-jira', label: 'Jira Cloud Intake', to: '/mock-portals/jira-intake' },
              { key: 'ob-harness', label: 'Harness CI/CD Sandbox', to: '/mock-portals/harness' },
            ],
          },
        ];

      case 'batch-prs':
        return [
          {
            heading: 'Campaigns',
            items: [
              {
                key: 'bp-workbench',
                label: 'Recipe Workbench',
                count: batchRecipes.length,
                active: true,
                to: '/batch-prs',
              },
              {
                key: 'bp-open-count',
                label: 'Open Pull Requests',
                count: <NumberTicker value={openBatchPrsCount} duration={220} />,
                active: false,
                to: '/batch-prs',
              },
            ],
          },
        ];

      case 'signoff':
        return [
          {
            heading: 'Governance Views',
            items: [
              {
                key: 'so-human',
                label: 'Human Sign-Off',
                count: pendingReviewCount,
                active: activeSignoffTab === 'signoff',
                onClick: () => setActiveSignoffTab('signoff'),
              },
              {
                key: 'so-rules',
                label: 'Rules & Releases',
                count: verificationRules.length,
                active: activeSignoffTab === 'standards',
                onClick: () => setActiveSignoffTab('standards'),
              },
            ],
          },
        ];

      case 'portals':
        return [
          {
            heading: 'Request Portals',
            items: [
              {
                key: 'mp-sn',
                label: 'ServiceNow Request',
                active: pathname === '/mock-portals/servicenow',
                to: '/mock-portals/servicenow',
              },
              {
                key: 'mp-sp',
                label: 'SailPoint Request',
                active: pathname === '/mock-portals/sailpoint',
                to: '/mock-portals/sailpoint',
              },
              {
                key: 'mp-jira',
                label: 'Jira Intake',
                active: pathname === '/mock-portals/jira-intake',
                to: '/mock-portals/jira-intake',
              },
              {
                key: 'mp-harness',
                label: 'Harness CI/CD',
                active: pathname.startsWith('/ng/'),
                to: '/mock-portals/harness',
              },
            ],
          },
          {
            heading: 'Approval Portals',
            items: [
              {
                key: 'mp-sn-app',
                label: 'ServiceNow Approve',
                active: pathname === '/mock-portals/servicenow-approve',
                to: '/mock-portals/servicenow-approve',
              },
              {
                key: 'mp-sp-app',
                label: 'SailPoint Approve',
                active: pathname === '/mock-portals/sailpoint-approve',
                to: '/mock-portals/sailpoint-approve',
              },
            ],
          },
        ];
    }
  }, [
    activeOnboardingCount,
    activeProduct.id,
    activeSignoffTab,
    batchRecipes.length,
    focusedRoadmapWaveId,
    inspectorUnitId,
    navigate,
    openBatchPrsCount,
    openInspector,
    pathname,
    pendingReviewCount,
    selectedCodeGraphNodeId,
    setActiveSignoffTab,
    setFocusedRoadmapWaveId,
    setSelectedCodeGraphNodeId,
    units,
    verificationRules.length,
  ]);

  const renderSectionSidebar = (onNavigate?: () => void, fluid = false) => {
    const layoutGroupId = fluid ? 'mobile-side-active' : 'desktop-side-active';
    return (
      <div className={fluid ? 'marlow-side !w-auto flex-1 border-r-0' : 'marlow-side'}>
        <h2 className="marlow-side-title">{activeProduct.sectionTitle}</h2>
        <nav aria-label={`${activeProduct.sectionTitle} navigation`}>
          {sidebarGroups.map((group, idx) => (
            <div key={group.heading ?? `grp-${idx}`}>
              {group.heading && <div className="marlow-side-group">{group.heading}</div>}
              {group.items.map((item) => {
                const inner = (
                  <>
                    {item.active && (
                      <motion.span
                        layoutId={layoutGroupId}
                        transition={SPRING_INDICATOR}
                        className="pointer-events-none absolute inset-0 rounded-[7px]"
                        style={{
                          backgroundColor: 'var(--accent-soft)',
                          boxShadow: 'inset 0 0 0 1px var(--accent-border)',
                        }}
                        aria-hidden="true"
                      />
                    )}
                    <span className="relative z-[1] truncate">{item.label}</span>
                    {item.count !== undefined && (
                      <span className="marlow-side-count relative z-[1]">{item.count}</span>
                    )}
                  </>
                );
                if (item.to) {
                  return (
                    <Link
                      key={item.key}
                      to={item.to}
                      onClick={onNavigate}
                      aria-current={item.active ? 'page' : undefined}
                      className={`marlow-side-link relative${item.active ? ' is-active !bg-transparent' : ''}`}
                    >
                      {inner}
                    </Link>
                  );
                }
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => {
                      item.onClick?.();
                      onNavigate?.();
                    }}
                    className={`marlow-side-link relative${item.active ? ' is-active !bg-transparent' : ''}`}
                  >
                    {inner}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>
      </div>
    );
  };

  const engineerInitial = CURRENT_ENGINEER.name.charAt(0).toUpperCase();

  return (
    <MotionConfig reducedMotion="user">
      <TooltipProvider delay={240}>
        <div className="marlow-shell">
          {/* Top Full-Width Marlow Masthead */}
          <header className="marlow-masthead">
            <div className="marlow-logo-wrap">
              <button
                type="button"
                className="btn-ghost lg:hidden h-8 w-8 p-0"
                aria-label="Open navigation"
                aria-expanded={mobileNavOpen}
                onClick={() => setMobileNavOpen(true)}
              >
                <List size={17} />
              </button>

              <Link to="/" className="marlow-logo" aria-label="FACTORY Migration Suite Home">
                <FactoryLogo size={24} />
                <span>FACTORY</span>
              </Link>
            </div>

            {/* Center Split Search Trigger (button avoids focus-restore reopen loop) */}
            <button
              type="button"
              className="marlow-search p-0 text-left cursor-pointer"
              onClick={() => setCmdPaletteOpen(true)}
              aria-label="Search workspace or run command (Command+K)"
            >
              <span
                className="flex flex-1 min-w-0 items-center justify-between gap-2 px-3 h-[34px] text-[13.5px]"
                style={{ color: 'var(--text-tertiary)' }}
              >
                <span className="truncate">Search apps, waves, Sybase locks, or recipes…</span>
                <span className="hidden lg:inline-flex shrink-0">
                  <Kbd shortcut="mod+K" />
                </span>
              </span>
              <span className="marlow-search-btn" aria-hidden="true">
                <MagnifyingGlass size={16} weight="bold" />
              </span>
            </button>

            {/* Right Clean Utility Nav */}
            <nav className="marlow-mast-right" aria-label="Workspace utilities">
              <div className="hidden lg:inline-flex shrink-0">
                <RunningNow
                  tasks={runningTasks}
                  align="end"
                  onPause={(id) => setPausedTaskIds((prev) => ({ ...prev, [id]: true }))}
                  onResume={(id) =>
                    setPausedTaskIds((prev) => {
                      const next = { ...prev };
                      delete next[id];
                      return next;
                    })
                  }
                  onOpen={handleOpenRunningTask}
                  labels={{
                    title: 'Active Agent Tasks',
                  }}
                />
              </div>

              <div
                className="hidden md:inline-flex shrink-0"
                title={
                  isServerLive
                    ? 'Connected to factory-server /health'
                    : 'Running on local workspace snapshot'
                }
              >
                <MultiStateBadge
                  state={isServerLive ? 'success' : 'idle'}
                  labels={{
                    idle: 'Local Cache',
                    processing: 'Syncing',
                    success: 'MCP Live',
                    error: 'Offline',
                  }}
                />
              </div>

              <button
                type="button"
                onClick={toggleTheme}
                className="marlow-mast-link"
                aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
                title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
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
                    {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
                  </motion.span>
                </AnimatePresence>
                <span className="hidden sm:inline">{theme === 'dark' ? 'Light' : 'Dark'}</span>
              </button>

              <span
                className="marlow-avatar"
                title={`${CURRENT_ENGINEER.name} · ${CURRENT_ENGINEER.role}`}
                aria-label={`Signed in as ${CURRENT_ENGINEER.name}`}
              >
                {engineerInitial}
              </span>
            </nav>
          </header>

          {/* Marlow 3-Column Body: Product Rail + Collapsible Section Sidebar + Main Canvas */}
          <div className="marlow-app">
            {/* 72px Product Rail */}
            <nav className="marlow-rail" aria-label="Primary modules">
              {PRODUCT_RAIL_ITEMS.map((item) => {
                const active = item.match(pathname);
                const IconComponent = item.icon;
                return (
                  <Link
                    key={item.id}
                    to={item.to}
                    aria-current={active ? 'page' : undefined}
                    className="marlow-rail-item relative"
                  >
                    {active && (
                      <motion.span
                        layoutId="rail-active-indicator"
                        transition={SPRING_INDICATOR}
                        className="pointer-events-none absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full"
                        style={{ backgroundColor: 'var(--accent)' }}
                        aria-hidden="true"
                      />
                    )}
                    <span className="marlow-rail-icon inline-flex">
                      <IconComponent size={21} weight={active ? 'duotone' : 'regular'} />
                    </span>
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </nav>

            {/* Collapsible Aligned Section Sidebar (smooth spring slide + parallax fade) */}
            <aside className="marlow-side-shell" aria-label="Section sidebar">
              <motion.div
                initial={false}
                animate={{
                  width: sidebarCollapsed ? 0 : 224,
                  opacity: sidebarCollapsed ? 0 : 1,
                }}
                transition={{
                  duration: 0.24,
                  ease: [0.22, 1, 0.36, 1],
                }}
                style={{ overflow: 'hidden' }}
                className="flex h-full min-h-0 shrink-0"
                aria-hidden={sidebarCollapsed || undefined}
                inert={sidebarCollapsed || undefined}
              >
                <motion.div
                  initial={false}
                  animate={{ x: sidebarCollapsed ? -14 : 0 }}
                  transition={{
                    duration: 0.24,
                    ease: [0.22, 1, 0.36, 1],
                  }}
                  className="flex h-full min-h-0 w-[224px] shrink-0"
                >
                  {renderSectionSidebar()}
                </motion.div>
              </motion.div>

              <button
                type="button"
                className="marlow-collapse-btn"
                aria-label={
                  sidebarCollapsed ? 'Expand section sidebar' : 'Collapse section sidebar'
                }
                aria-expanded={!sidebarCollapsed}
                title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                onClick={() => setSidebarCollapsed((prev) => !prev)}
              >
                <motion.span
                  initial={false}
                  animate={{ rotate: sidebarCollapsed ? 180 : 0 }}
                  transition={SPRING_INDICATOR}
                  className="inline-flex items-center justify-center"
                >
                  <CaretDoubleLeft size={12} weight="bold" />
                </motion.span>
              </button>
            </aside>

            {/* Mobile Navigation Drawer */}
            <SlideDrawer
              open={mobileNavOpen}
              onClose={() => setMobileNavOpen(false)}
              side="left"
              width="sm"
              title="FACTORY"
              hideDefaultHeader
              backdropClassName="lg:hidden"
              popupClassName="lg:hidden"
            >
              <div className="flex h-full min-h-0">
                <nav
                  className="flex w-[68px] shrink-0 flex-col gap-1 border-r p-1.5"
                  style={{
                    background: 'var(--bg-surface)',
                    borderColor: 'var(--border-hairline)',
                  }}
                  aria-label="Mobile modules"
                >
                  {PRODUCT_RAIL_ITEMS.map((item) => {
                    const active = item.match(pathname);
                    const IconComponent = item.icon;
                    return (
                      <Link
                        key={item.id}
                        to={item.to}
                        onClick={() => setMobileNavOpen(false)}
                        aria-current={active ? 'page' : undefined}
                        className="marlow-rail-item"
                      >
                        <span className="marlow-rail-icon inline-flex">
                          <IconComponent size={20} weight={active ? 'duotone' : 'regular'} />
                        </span>
                        <span>{item.label}</span>
                      </Link>
                    );
                  })}
                </nav>
                <div className="flex flex-1 min-w-0 overflow-y-auto">
                  {renderSectionSidebar(() => setMobileNavOpen(false), true)}
                </div>
              </div>
            </SlideDrawer>

            {/* Main Content Canvas */}
            <main className="marlow-main">
              <motion.div
                key={pathname}
                initial={{ opacity: 0, y: 2 }}
                animate={{ opacity: 1, y: 0 }}
                transition={TRANSITION_FAST}
                className="flex flex-1 min-h-0 min-w-0 flex-col"
              >
                {children}
              </motion.div>
            </main>
          </div>

          {/* Global Overlays (keep Inspector mounted once opened so SlideDrawer plays exit spring) */}
          {inspectorMounted && (
            <Suspense fallback={null}>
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
                    className="pointer-events-auto relative flex items-start justify-between gap-3 overflow-hidden rounded-[8px] px-3.5 py-2.5"
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      border: '1px solid var(--border-strong)',
                      boxShadow: 'var(--shadow-popover)',
                    }}
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span
                        className="mt-1.5 h-[7px] w-[7px] rounded-full shrink-0"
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
                      className="btn-ghost h-6 w-6 p-0 border-0 shrink-0"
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

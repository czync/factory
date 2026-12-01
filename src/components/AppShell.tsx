import React, { Suspense, lazy, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useRouterState } from '@tanstack/react-router';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  Cube,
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
  CODEGRAPH_EDGES,
  PORTFOLIO_TOTALS,
  ROADMAP_TIMELINE_MONTHS,
  TARGET_CUTOVER_MONTH,
} from '@/data/factoryWorkspaceData';
import { useFactory } from '@/data/store';
import type { ThemeMode } from '@/data/types';
import { factoryQueryKeys, fetchHealth } from '@/lib/factoryApi';
import { SPRING_INDICATOR, TRANSITION_FAST, TRANSITION_OVERLAY } from '@/lib/motion';
import { CommandPalette } from './CommandPalette';
import { Kbd, TooltipProvider } from './ui/Primitives';
import { SlideDrawer } from './ui/SlideDrawer';
import { MultiStateBadge, type BadgeExecutionState } from './uipros/multi-state-badge';
import { NumberTicker } from './uipros/number-ticker';
import { SegmentedControl, type SegmentOption } from './uipros/segmented-control-clean';

const LazyAppInspectorDrawer = lazy(() =>
  import('./AppInspectorDrawer').then((m) => ({ default: m.AppInspectorDrawer })),
);

export type FactoryTheme = ThemeMode;

interface AppShellProps {
  children: React.ReactNode;
}

type WorkspaceRoutePath = '/' | '/codegraph' | '/onboarding' | '/batch-prs' | '/signoff';

interface WorkspaceNavItem {
  to: WorkspaceRoutePath;
  label: string;
  subtitle: string;
  countNode: React.ReactNode;
  icon: PhosphorIcon;
  match: (pathname: string) => boolean;
}

const TIMELINE_START_MONTH = ROADMAP_TIMELINE_MONTHS[0]?.month ?? 2;
const SYBASE_LOCK_EDGE_COUNT = CODEGRAPH_EDGES.filter((e) => e.sybaseLock).length;

export function AppShell({ children }: AppShellProps) {
  const {
    theme,
    setTheme,
    toggleTheme,
    onboardingApps,
    batchRecipes,
    decisionQueue,
    smeGroups,
    inspectorUnitId,
    setCmdPaletteOpen,
    toasts,
    dismissToast,
  } = useFactory();

  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const healthQuery = useQuery({
    queryKey: factoryQueryKeys.health,
    queryFn: fetchHealth,
    refetchInterval: 20_000,
    retry: false,
  });

  const isServerLive = healthQuery.isSuccess && healthQuery.data.status === 'ok';
  const serverBadgeState: BadgeExecutionState = healthQuery.isLoading
    ? 'processing'
    : isServerLive
      ? 'success'
      : 'idle';

  const agentKitVersion = healthQuery.data?.agentKitVersion ?? '2.4.1';
  const mcpToolCount = healthQuery.data?.mcpTools ?? 5;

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

  const themeOptions = useMemo<SegmentOption<FactoryTheme>[]>(
    () => [
      {
        value: 'dark',
        label: 'Dark',
        icon: <Moon size={12} weight={theme === 'dark' ? 'duotone' : 'regular'} />,
      },
      {
        value: 'light',
        label: 'Light',
        icon: <Sun size={12} weight={theme === 'light' ? 'duotone' : 'regular'} />,
      },
    ],
    [theme],
  );

  const navItems: readonly WorkspaceNavItem[] = useMemo(
    () => [
      {
        to: '/',
        label: 'Roadmap',
        subtitle: `M${TIMELINE_START_MONTH}–M${TARGET_CUTOVER_MONTH} Wave Schedule · Derived from GHE & Harness evidence`,
        countNode: `${PORTFOLIO_TOTALS.total}`,
        icon: MapTrifold,
        match: (p) => p === '/',
      },
      {
        to: '/codegraph',
        label: 'CodeGraph',
        subtitle: 'Cross-repo AST + Sybase MDA Audit · OpenWiki v0.2',
        countNode: `${SYBASE_LOCK_EDGE_COUNT} locks`,
        icon: Graph,
        match: (p) => p.startsWith('/codegraph'),
      },
      {
        to: '/onboarding',
        label: 'Onboarding',
        subtitle: 'Local Playwright CDP Portal Autofill + GHE / Harness API',
        countNode: (
          <span>
            <NumberTicker value={activeOnboardingCount} duration={240} /> active
          </span>
        ),
        icon: Lightning,
        match: (p) => p.startsWith('/onboarding'),
      },
      {
        to: '/batch-prs',
        label: 'Batch PRs',
        subtitle: 'Deterministic mechanical recipes · Never pushes directly to main',
        countNode: (
          <span>
            <NumberTicker value={openBatchPrsCount} duration={240} /> open
          </span>
        ),
        icon: GitPullRequest,
        match: (p) => p.startsWith('/batch-prs'),
      },
      {
        to: '/signoff',
        label: 'Sign-Off',
        subtitle: 'Standards & Human SME Approval Gates · Audit Ledger',
        countNode: (
          <span>
            <NumberTicker value={pendingReviewCount} duration={240} /> pending
          </span>
        ),
        icon: ShieldCheck,
        match: (p) => p.startsWith('/signoff'),
      },
    ],
    [activeOnboardingCount, openBatchPrsCount, pendingReviewCount],
  );

  const activeRoute = navItems.find((item) => item.match(pathname)) ?? navItems[0]!;

  const renderSidebarContent = (scope: 'desktop' | 'mobile', onNavigate?: () => void) => (
    <div className="sidebar">
      {/* Brand Header */}
      <div className="brand-row">
        <Link to="/" onClick={onNavigate} className="brand-mark">
          <span className="brand-cube" aria-hidden="true">
            <Cube size={12} weight="bold" />
          </span>
          <span>factory</span>
        </Link>
        <span className="env-pill">v0.4 · dev</span>
      </div>

      {/* Command Trigger */}
      <button
        type="button"
        className="cmd-trigger"
        onClick={() => {
          onNavigate?.();
          setCmdPaletteOpen(true);
        }}
        aria-label="Open command palette (Command+K)"
      >
        <span className="cmd-trigger-left">
          <MagnifyingGlass size={13} weight="regular" />
          <span>Run command...</span>
        </span>
        <Kbd shortcut="mod+K" />
      </button>

      {/* Workspace Navigation with gliding layoutId indicator */}
      <div className="nav-group-label">Workspace</div>
      <nav aria-label="Workspace navigation">
        {navItems.map((item) => {
          const active = item.match(pathname);
          const IconComponent = item.icon;
          return (
            <Link
              key={item.to}
              to={item.to}
              onClick={onNavigate}
              aria-current={active ? 'page' : undefined}
              className={`nav-item${active ? ' active' : ''}`}
            >
              {active && (
                <motion.span
                  layoutId={`nav-active-${scope}`}
                  transition={SPRING_INDICATOR}
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 rounded-[7px]"
                  style={{ background: 'var(--bg-active)' }}
                />
              )}
              <span className="nav-item-left">
                <IconComponent
                  size={15}
                  weight={active ? 'duotone' : 'regular'}
                  color={active ? 'var(--text-primary)' : 'var(--text-secondary)'}
                />
                <span>{item.label}</span>
              </span>
              <span className="nav-count">{item.countNode}</span>
            </Link>
          );
        })}
      </nav>

      {/* Shared Server Compact Status */}
      <div className="nav-group-label">Shared Server</div>
      <div
        className="flex flex-col gap-[6px] px-2 py-1 text-[12px]"
        style={{ color: 'var(--text-secondary)' }}
      >
        <div className="flex items-center justify-between">
          <span>agent-kit</span>
          <span className="mono" style={{ color: 'var(--text-primary)' }}>
            {agentKitVersion}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span>OpenWiki claims</span>
          <span className="mono" style={{ color: 'var(--emerald-text)' }}>
            1,284 fresh
          </span>
        </div>
      </div>

      {/* Footer: Live MCP Status + Segmented Theme Switch */}
      <div className="sidebar-footer">
        <div
          className="mcp-status"
          title={
            isServerLive ? 'Connected to factory-server /health' : 'Using local workspace cache'
          }
        >
          <span className="mcp-left min-w-0">
            <span className={isServerLive ? 'dot-live' : 'dot-offline'} aria-hidden="true" />
            <span className="truncate">
              {isServerLive ? 'MCP Server · live' : 'Offline · local cache'}
            </span>
          </span>
          <span className="mono text-[11px] shrink-0" style={{ color: 'var(--text-tertiary)' }}>
            {mcpToolCount} tools
          </span>
        </div>

        <SegmentedControl<FactoryTheme>
          aria-label="Color theme"
          variant="tray"
          size="sm"
          kind="radio"
          fullWidth
          value={theme}
          onChange={setTheme}
          options={themeOptions}
        />
      </div>
    </div>
  );

  return (
    <MotionConfig reducedMotion="user">
      <TooltipProvider delay={240}>
        <div className="app-shell">
          {/* Desktop 232px Sidebar */}
          <aside aria-label="Sidebar" className="hidden lg:block h-full min-h-0">
            {renderSidebarContent('desktop')}
          </aside>

          {/* Mobile Drawer */}
          <SlideDrawer
            open={mobileNavOpen}
            onClose={() => setMobileNavOpen(false)}
            side="left"
            width="xs"
            title="factory"
            hideDefaultHeader
            backdropClassName="lg:hidden"
            popupClassName="lg:hidden"
          >
            {renderSidebarContent('mobile', () => setMobileNavOpen(false))}
          </SlideDrawer>

          {/* Main Inset Workspace Sheet */}
          <div className="main-wrap">
            <main className="workspace-sheet">
              <header className="topbar">
                <div className="topbar-left">
                  <button
                    type="button"
                    className="btn-ghost lg:hidden px-2"
                    aria-label="Open navigation"
                    aria-expanded={mobileNavOpen}
                    onClick={() => setMobileNavOpen(true)}
                  >
                    <List size={15} />
                  </button>
                  <h1 className="topbar-title">{activeRoute.label}</h1>
                  <span className="topbar-sep hidden sm:inline" aria-hidden="true">
                    /
                  </span>
                  <span className="topbar-sub hidden sm:inline">{activeRoute.subtitle}</span>
                </div>

                <div className="topbar-actions">
                  <MultiStateBadge
                    state={serverBadgeState}
                    labels={{
                      processing: 'Connecting…',
                      success: 'MCP Server · live',
                      idle: 'Offline · local cache',
                    }}
                  />
                  <button
                    type="button"
                    className="btn-ghost lg:hidden px-2"
                    onClick={() => setCmdPaletteOpen(true)}
                    aria-label="Open command palette (Command+K)"
                    title="Open command palette"
                  >
                    <Kbd shortcut="mod+K" />
                  </button>
                </div>
              </header>

              <div className="workspace-body overflow-hidden">
                <motion.div
                  key={pathname}
                  initial={{ opacity: 0, y: 2 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={TRANSITION_FAST}
                  className="flex flex-1 min-h-0 min-w-0 flex-col overflow-auto"
                >
                  {children}
                </motion.div>
              </div>
            </main>
          </div>

          {/* Global Overlays */}
          {inspectorUnitId !== null && (
            <Suspense fallback={null}>
              <LazyAppInspectorDrawer />
            </Suspense>
          )}
          <CommandPalette theme={theme} onToggleTheme={toggleTheme} />

          {/* Top-Right Lightweight Toast Stack */}
          <div
            aria-live="polite"
            className="pointer-events-none fixed top-14 right-5 z-50 flex w-[min(350px,calc(100vw-24px))] flex-col gap-2"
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
                    initial={{ opacity: 0, y: -6, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -4, scale: 0.98 }}
                    transition={TRANSITION_OVERLAY}
                    className="pointer-events-auto relative flex items-start justify-between gap-3 overflow-hidden rounded-[7px] px-3 py-2.5"
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      border: '1px solid var(--border-strong)',
                      boxShadow: 'var(--shadow-popover)',
                    }}
                  >
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-0 left-0 w-[2px]"
                      style={{ backgroundColor: dotColor }}
                    />
                    <div className="flex items-start gap-2.5 min-w-0 pl-1">
                      <span
                        className="mt-1.5 h-[7px] w-[7px] rounded-full shrink-0"
                        style={{ backgroundColor: dotColor }}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <div
                          className="truncate text-[12.5px] font-medium"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          {toast.title}
                        </div>
                        {toast.detail && (
                          <div
                            className="mt-0.5 truncate text-[11.5px]"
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

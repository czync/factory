import { useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import {
  ArrowRight,
  ArrowUpRight,
  CheckCircle,
  Lock,
  Warning,
} from '@phosphor-icons/react';
import type { BatchRecipe, OnboardingApp } from '@/data/executionData';
import { useFactory } from '@/data/store';
import type {
  DecisionQueueItem,
  InspectorTab,
  MigrationUnit,
  SmeRuleGroup,
} from '@/data/types';
import { AppIcon } from './ui/Icon';
import { Badge, Button, CopyCommandBar, StatusDot, type SignalTone } from './ui/Primitives';
import { SlideDrawer } from './ui/SlideDrawer';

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

/**
 * Lightweight Quick-Peek Sheet (Scheme A).
 * Keeps Roadmap / CodeGraph context intact for 3-second triage; heavy trace,
 * wiki, dependency confirmation, and CLI views open in the full-width `/apps/$appId` workbench.
 */
export function AppInspectorDrawer() {
  const {
    units,
    dependencies,
    onboardingApps,
    batchRecipes,
    decisionQueue,
    smeGroups,
    inspectorUnitId,
    inspectorTab,
    closeInspector,
    setSelectedCodeGraphNodeId,
    setSelectedOnboardingAppId,
    setActiveBatchRecipeId,
    setPreviewBatchAppByRecipe,
    setActiveSignoffTab,
    evaluateCutoverDbLock,
    notifyCopied,
  } = useFactory();
  const navigate = useNavigate();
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

  const openFullWorkbench = (tab?: InspectorTab) => {
    if (!unit) return;
    const targetTab = tab ?? inspectorTab;
    closeInspector();
    void navigate({
      to: '/apps/$appId',
      params: { appId: unit.code },
      search: targetTab && targetTab !== 'trace' ? { tab: targetTab } : {},
    });
  };

  const openCodeGraph = (nodeId: string) => {
    setSelectedCodeGraphNodeId(nodeId);
    closeInspector();
    void navigate({ to: '/codegraph', search: { node: nodeId } });
  };
  const openOnboarding = () => {
    if (!unit) return;
    setSelectedOnboardingAppId(unit.code);
    closeInspector();
    void navigate({ to: '/onboarding', search: { app: unit.code } });
  };
  const openBatch = () => {
    if (!unit) return;
    const match = batchRecipes.find((recipe) =>
      recipe.repos.some((repo) => repo.appId === unit.code || repo.appId === unit.id),
    );
    if (match) {
      setActiveBatchRecipeId(match.id);
      setPreviewBatchAppByRecipe((current) => ({ ...current, [match.id]: unit.code }));
      closeInspector();
      void navigate({ to: '/batch-prs', search: { recipe: match.id, repo: unit.code } });
      return;
    }
    closeInspector();
    void navigate({ to: '/batch-prs' });
  };
  const openSignOff = () => {
    setActiveSignoffTab('signoff');
    closeInspector();
    void navigate({ to: '/signoff', search: { tab: 'signoff' } });
  };

  const lifecycle = unit
    ? [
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
      ]
    : [];

  const showAlert = Boolean(
    unit && (dbLock.locked || unconfirmedDepsCount > 0 || unit.blockerSummary),
  );
  const alertDanger = Boolean(unit && (dbLock.locked || unit.riskLevel === 'HIGH'));
  const wp00 = unit ? getWp00Tone(unit.wp00.status) : null;
  const freshClaims = unit
    ? Math.max(0, unit.knowledge.totalClaimsCount - unit.knowledge.staleClaimsCount)
    : 0;
  const doneOnboardingTickets = unit
    ? unit.onboardingSteps.filter((s) => s.status === 'DONE').length
    : 0;

  return (
    <SlideDrawer
      open={isDrawerOpen}
      onClose={closeInspector}
      width="md"
      title={unit ? `${unit.code} ${unit.name}` : 'Application'}
      badge={
        unit ? (
          <div className="flex items-center gap-1.5">
            <Badge mono>{unit.wave}</Badge>
            <Badge tone={unit.disposition === 'Modernize' ? 'accent' : 'neutral'}>
              {unit.disposition}
            </Badge>
          </div>
        ) : undefined
      }
      footer={
        unit ? (
          <>
            <Button variant="ghost" size="sm" onClick={closeInspector}>
              Close
            </Button>
            <Button variant="primary" size="sm" onClick={() => openFullWorkbench()}>
              <span>Open Full Workbench</span>
              <ArrowUpRight size={13} weight="bold" />
            </Button>
          </>
        ) : undefined
      }
    >
      {unit && (
        <div className="space-y-5">
          {/* 1. Go / No-Go Blocker Callout */}
          {showAlert ? (
            <div
              role="alert"
              className="rounded-[3px] p-3.5 space-y-2.5"
              style={{
                backgroundColor: alertDanger ? 'var(--rose-soft)' : 'var(--amber-soft)',
                border: alertDanger
                  ? '1px solid var(--signal-danger-line)'
                  : '1px solid var(--signal-warn-line)',
                color: alertDanger ? 'var(--rose-text)' : 'var(--amber-text)',
              }}
            >
              {dbLock.locked && (
                <div className="flex items-start gap-2 text-[12.5px] font-semibold">
                  <AppIcon icon={Lock} weight="duotone" style={{ color: 'var(--rose-text)' }} />
                  <span>
                    Cutover locked
                    {dbLock.blockingTables.length > 0
                      ? ` · ${dbLock.blockingTables.map((table) => table.name).join(', ')}`
                      : ''}
                  </span>
                </div>
              )}
              {unconfirmedDepsCount > 0 && (
                <p className="text-[12.5px] font-medium">
                  {unconfirmedDepsCount} unconfirmed{' '}
                  {unconfirmedDepsCount === 1 ? 'dependency' : 'dependencies'}
                </p>
              )}
              {unit.blockerSummary && (
                <p className="flex items-start gap-2 text-[12.5px]">
                  <AppIcon
                    icon={Warning}
                    weight="duotone"
                    style={{ color: alertDanger ? 'var(--rose-text)' : 'var(--amber-text)' }}
                  />
                  <span>{unit.blockerSummary}</span>
                </p>
              )}
              <div className="flex flex-wrap gap-2 pt-0.5">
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
          ) : (
            <div
              className="flex items-center justify-between gap-3 rounded-[3px] px-3.5 py-2.5 text-[12.5px]"
              style={{
                background: 'var(--emerald-soft)',
                border: '1px solid var(--signal-ok-line)',
                color: 'var(--emerald-text)',
              }}
            >
              <span className="inline-flex items-center gap-2 font-semibold">
                <CheckCircle size={15} weight="fill" />
                Clear of Sybase locks &amp; open sign-off blockers
              </span>
            </div>
          )}

          {/* 2. 4-Stage Cross-Workspace Lifecycle Grid */}
          <section className="space-y-2">
            <h3
              className="text-[11px] font-semibold tracking-[0.06em] uppercase"
              style={{ color: 'var(--text-tertiary)' }}
            >
              Workspace Lifecycle
            </h3>
            <nav aria-label="Application lifecycle" className="grid grid-cols-2 gap-2">
              {lifecycle.map((stage) => (
                <button
                  key={stage.id}
                  type="button"
                  onClick={stage.onOpen}
                  className="flex items-center justify-between gap-2 rounded-[3px] px-3 py-2.5 text-left cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
                  style={{
                    border: '1px solid var(--border-hairline)',
                    background: 'var(--bg-paper)',
                  }}
                >
                  <div className="min-w-0">
                    <span
                      className="block truncate text-[10.5px] font-medium tracking-[0.04em] uppercase"
                      style={{ color: 'var(--text-tertiary)' }}
                    >
                      {stage.label}
                    </span>
                    <span
                      className="mt-0.5 block truncate text-[13px] font-semibold"
                      style={{ color: hubInk(stage.tone) }}
                    >
                      {stage.status}
                    </span>
                  </div>
                  <ArrowUpRight size={13} style={{ color: 'var(--text-tertiary)' }} />
                </button>
              ))}
            </nav>
          </section>

          {/* 3. Deep-Dive Workbench Jump Ledger */}
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h3
                className="text-[11px] font-semibold tracking-[0.06em] uppercase"
                style={{ color: 'var(--text-tertiary)' }}
              >
                Full Workbench Sections
              </h3>
              {wp00 && <StatusDot tone={wp00.tone} label={`WP-00 ${wp00.label}`} />}
            </div>
            <div
              className="rounded-[3px] border divide-y"
              style={{
                borderColor: 'var(--border-hairline)',
                background: 'var(--bg-surface)',
              }}
            >
              {[
                {
                  tab: 'trace' as const,
                  title: 'Trace, PRs & AgentCore MicroVM',
                  meta: `${unit.activePrs.length} active ${unit.activePrs.length === 1 ? 'PR' : 'PRs'} · agent-kit ${unit.agentKitVersion}`,
                },
                {
                  tab: 'deps' as const,
                  title: 'Dependencies & Cloud Onboarding',
                  meta: `${unitDeps.length} deps (${unconfirmedDepsCount} unconfirmed) · ${doneOnboardingTickets}/${unit.onboardingSteps.length} tickets`,
                },
                {
                  tab: 'knowledge' as const,
                  title: 'OpenWiki Grounded Claims',
                  meta: `${freshClaims}/${unit.knowledge.totalClaimsCount} fresh claims · ${unit.knowledge.graphNodes} graph nodes`,
                },
                {
                  tab: 'commands' as const,
                  title: 'Local CLI Commands',
                  meta: 'verify, wiki sync, graph scan',
                },
              ].map((row) => (
                <button
                  key={row.tab}
                  type="button"
                  onClick={() => openFullWorkbench(row.tab)}
                  className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
                  style={{ borderColor: 'var(--border-hairline)' }}
                >
                  <div className="min-w-0">
                    <div
                      className="text-[13px] font-medium truncate"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {row.title}
                    </div>
                    <div
                      className="text-[11.5px] font-mono-tabular truncate"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {row.meta}
                    </div>
                  </div>
                  <ArrowRight size={13} className="shrink-0" style={{ color: 'var(--text-tertiary)' }} />
                </button>
              ))}
            </div>
          </section>

          {/* 4. Quick Verify Command */}
          <section className="space-y-1.5">
            <h3
              className="text-[11px] font-semibold tracking-[0.06em] uppercase"
              style={{ color: 'var(--text-tertiary)' }}
            >
              Quick Verify
            </h3>
            <CopyCommandBar
              command={unit.localCommands.verify}
              onCopy={() => notifyCopied('verify command')}
            />
          </section>
        </div>
      )}
    </SlideDrawer>
  );
}

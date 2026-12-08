import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { factoryQueryKeys, fetchHealth } from '@/lib/factoryApi';
import { Suspense, lazy, useEffect, useId, useMemo, useState } from 'react';
import { ArrowUpRight, FileCode, ShieldCheck, X } from '@phosphor-icons/react';
import { DataTable, type DataTableColumn } from '@/components/ui/DataTable';
import { CheckboxField, CollapsiblePanel } from '@/components/ui/Primitives';
import { CopyButton } from '@/components/uipros/copy-button';
import { HoldToConfirm } from '@/components/uipros/hold-to-confirm';
import { NumberTicker } from '@/components/uipros/number-ticker';
import {
  ClassicSegmentedControl,
  type ClassicSegmentOption,
} from '@/components/uipros/segmented-control';
import { SegmentedControl } from '@/components/uipros/segmented-control-clean';
import { SegmentedProgressBar } from '@/components/uipros/segmented-progress-bar';
import { useFactory } from '@/data/store';
import {
  PROGRAM_TOTALS,
  type AgentKitRelease,
  type DecisionQueueItem,
  type SmeRuleGroup,
  type SmeRuleItem,
  type VerificationRule,
} from '@/data/types';
import { renderInlineCode, renderSpecWithIdentifiers } from '@/lib/inlineCode';

const LazyAuditDrawerModal = lazy(() =>
  import('@/components/AuditDrawerModal').then((m) => ({ default: m.AuditDrawerModal })),
);

type RuleLayerFilter = 'ALL' | VerificationRule['layer'];
type SignoffFilter = 'PENDING' | 'ALL';

const LAYER_LABELS: Record<VerificationRule['layer'], string> = {
  LINT: 'Lint',
  TYPE_SCHEMA: 'Schema',
  LOCAL_VERIFY: 'Local',
  PR_CI: 'PR CI',
};

const DECISION_KIND_LABEL: Record<DecisionQueueItem['kind'], string> = {
  UNREGISTERED_DB: 'DB Lock',
  DIFF_SIGNOFF: 'WP-00 Diff',
  WAIVER: 'Waiver',
};

function getReleasePillStyle(status: AgentKitRelease['status']): {
  bg: string;
  color: string;
  border: string;
} {
  switch (status) {
    case 'LATEST':
      return {
        bg: 'var(--accent-soft)',
        color: 'var(--accent-text)',
        border: '1px solid var(--accent-border)',
      };
    case 'SUPPORTED':
      return {
        bg: 'var(--emerald-soft)',
        color: 'var(--emerald-text)',
        border: '1px solid var(--signal-ok-line)',
      };
    case 'DEPRECATED':
      return {
        bg: 'var(--rose-soft)',
        color: 'var(--rose-text)',
        border: '1px solid var(--signal-danger-line)',
      };
  }
}

function countPendingRules(group: SmeRuleGroup): number {
  return group.rules.filter((r) => r.status === 'PENDING').length;
}

export function StandardsReviewPage() {
  const {
    agentKitReleases,
    verificationRules,
    reviewBots,
    smeGroups,
    decisionQueue,
    auditLog,
    activeSignoffTab: storedTab,
    setActiveSignoffTab: setActiveTab,
    confirmSmeRule,
    batchConfirmSmeRules,
    rejectSmeRule,
    reopenSmeRule,
    reopenDecisionItem,
    units,
    resolveDecisionItem,
    openInspector,
    notifyCopied,
  } = useFactory();

  const search = useSearch({ from: '/signoff' });
  const navigate = useNavigate({ from: '/signoff' });
  const activeTab = search.tab ?? storedTab;
  const health = useQuery({
    queryKey: factoryQueryKeys.health,
    queryFn: fetchHealth,
    retry: false,
    refetchInterval: 20_000,
  });
  const isLive = health.isSuccess && health.data.status === 'ok';
  const tabIdPrefix = useId();
  const rejectInputId = useId();
  const decisionInputId = useId();

  const [layerFilter, setLayerFilter] = useState<RuleLayerFilter>('ALL');
  const [signoffFilter, setSignoffFilter] = useState<SignoffFilter>(() =>
    search.item &&
    (smeGroups.some((g) => g.id === search.item && !countPendingRules(g)) ||
      decisionQueue.some((d) => d.id === search.item && d.status !== 'PENDING'))
      ? 'ALL'
      : 'PENDING',
  );

  const [checkedRuleIdsByGroup, setCheckedRuleIdsByGroup] = useState<Record<string, string[]>>({});
  const [rejectingRuleId, setRejectingRuleId] = useState<string | null>(null);
  const [rejectNotesById, setRejectNotesById] = useState<Record<string, string>>({});
  const [decisionNotesById, setDecisionNotesById] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [auditOpen, setAuditOpen] = useState(false);

  const pendingCounts = useMemo(() => {
    const pendingSmeRules = smeGroups.reduce((sum, g) => sum + countPendingRules(g), 0);
    const pendingDecisions = decisionQueue.filter((d) => d.status === 'PENDING').length;

    return {
      pendingSmeRules,
      pendingDecisions,

      total: pendingSmeRules + pendingDecisions,
    };
  }, [decisionQueue, smeGroups]);

  const filteredRules = useMemo(() => {
    return verificationRules
      .filter((r) => layerFilter === 'ALL' || r.layer === layerFilter)
      .sort(
        (a, b) =>
          Number(b.status === 'WARN') - Number(a.status === 'WARN') || a.passRate - b.passRate,
      );
  }, [layerFilter, verificationRules]);

  const visibleSmeGroups = useMemo(() => {
    if (signoffFilter === 'PENDING') {
      return smeGroups.filter((g) => countPendingRules(g) > 0);
    }
    return smeGroups;
  }, [signoffFilter, smeGroups]);

  const visibleDecisions = useMemo(() => {
    if (signoffFilter === 'PENDING') {
      return decisionQueue.filter((d) => d.status === 'PENDING');
    }
    return decisionQueue;
  }, [decisionQueue, signoffFilter]);

  const activeItem =
    [...visibleSmeGroups, ...visibleDecisions].find((item) => item.id === search.item) ??
    visibleSmeGroups[0] ??
    visibleDecisions[0];
  const activeSmeGroup = activeItem && 'rules' in activeItem ? activeItem : null;
  const activeDecision = activeItem && 'severity' in activeItem ? activeItem : null;
  const activeItemId = activeItem?.id;
  useEffect(() => {
    if (activeTab !== storedTab) setActiveTab(activeTab);
    if (search.tab !== activeTab || search.item !== activeItemId) {
      void navigate({
        search: (prev) => ({ ...prev, tab: activeTab, item: activeItemId }),
        replace: true,
      });
    }
  }, [activeTab, storedTab, setActiveTab, search.tab, search.item, activeItemId, navigate]);
  const selectItem = (item: string) =>
    void navigate({ search: (prev) => ({ ...prev, item }), replace: true });
  const impactStrip = (unitId: string, target: string) => {
    const unit = units.find((u) => u.id === unitId || u.appId === unitId);
    return (
      unit && (
        <Link
          to="/"
          search={{ wave: unit.wave }}
          className="inline-flex items-center gap-1 text-xs underline underline-offset-2"
        >
          Unblocks {unit.wave} cutover · {target} <ArrowUpRight size={12} />
        </Link>
      )
    );
  };

  const activeCheckedRuleIds = useMemo(() => {
    if (!activeSmeGroup) return [];
    const pendingIds = new Set(
      activeSmeGroup.rules.filter((r) => r.status === 'PENDING').map((r) => r.id),
    );
    const saved = checkedRuleIdsByGroup[activeSmeGroup.id] ?? [];
    return saved.filter((id) => pendingIds.has(id));
  }, [activeSmeGroup, checkedRuleIdsByGroup]);

  const toggleRuleChecked = (groupId: string, ruleId: string) => {
    setCheckedRuleIdsByGroup((prev) => {
      const current = prev[groupId] ?? [];
      const exists = current.includes(ruleId);
      return {
        ...prev,
        [groupId]: exists ? current.filter((id) => id !== ruleId) : [...current, ruleId],
      };
    });
  };

  const toggleSelectAllPendingInGroup = (group: SmeRuleGroup) => {
    const pendingIds = group.rules.filter((r) => r.status === 'PENDING').map((r) => r.id);
    const allSelected =
      pendingIds.length > 0 && pendingIds.every((id) => activeCheckedRuleIds.includes(id));
    setCheckedRuleIdsByGroup((prev) => ({
      ...prev,
      [group.id]: allSelected ? [] : pendingIds,
    }));
  };

  const handleBatchConfirmRules = async (group: SmeRuleGroup) => {
    if (activeCheckedRuleIds.length === 0) return;
    setSubmitting(true);
    try {
      await batchConfirmSmeRules(group.id, activeCheckedRuleIds);
      setCheckedRuleIdsByGroup((prev) => ({ ...prev, [group.id]: [] }));
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmSingleRule = async (group: SmeRuleGroup, ruleId: string) => {
    setSubmitting(true);
    try {
      await confirmSmeRule(group.id, ruleId);
      setCheckedRuleIdsByGroup((prev) => ({
        ...prev,
        [group.id]: (prev[group.id] ?? []).filter((id) => id !== ruleId),
      }));
    } finally {
      setSubmitting(false);
    }
  };

  const handleRejectSingleRule = async (group: SmeRuleGroup, rule: SmeRuleItem) => {
    const trimmed = rejectNotesById[rule.id]?.trim();
    if (!trimmed) return;
    setSubmitting(true);
    try {
      await rejectSmeRule(group.id, rule.id, trimmed);
      setRejectingRuleId(null);

      setCheckedRuleIdsByGroup((prev) => ({
        ...prev,
        [group.id]: (prev[group.id] ?? []).filter((id) => id !== rule.id),
      }));
    } finally {
      setSubmitting(false);
    }
  };

  const handleResolveDecision = async (
    item: DecisionQueueItem,
    decision: 'APPROVED' | 'REJECTED',
  ) => {
    setSubmitting(true);
    try {
      const trimmed = decisionNotesById[item.id]?.trim();
      await resolveDecisionItem(item.id, decision, trimmed || undefined);
    } finally {
      setSubmitting(false);
    }
  };

  const waitingLabel = `${pendingCounts.total} waiting (${pendingCounts.pendingDecisions} gates · ${pendingCounts.pendingSmeRules} rules)`;
  const signoffFilterOptions: ClassicSegmentOption<SignoffFilter>[] = [
    { value: 'PENDING', label: 'Pending', count: pendingCounts.total },
    {
      value: 'ALL',
      label: 'All',
      count: smeGroups.reduce((sum, group) => sum + group.rules.length, decisionQueue.length),
    },
  ];

  const layerFilterOptions = useMemo<ClassicSegmentOption<RuleLayerFilter>[]>(
    () => [
      { value: 'ALL', label: 'All', count: verificationRules.length },
      {
        value: 'LINT',
        label: 'Lint',
        count: verificationRules.filter((r) => r.layer === 'LINT').length,
      },
      {
        value: 'TYPE_SCHEMA',
        label: 'Schema',
        count: verificationRules.filter((r) => r.layer === 'TYPE_SCHEMA').length,
      },
      {
        value: 'LOCAL_VERIFY',
        label: 'Local',
        count: verificationRules.filter((r) => r.layer === 'LOCAL_VERIFY').length,
      },
      {
        value: 'PR_CI',
        label: 'PR CI',
        count: verificationRules.filter((r) => r.layer === 'PR_CI').length,
      },
    ],
    [verificationRules],
  );

  const ruleColumns = useMemo<DataTableColumn<VerificationRule>[]>(
    () => [
      {
        id: 'code',
        header: 'Code',
        isRowHeader: true,
        accessor: (row) => row.code,
        cell: (row) => (
          <div className="flex items-center gap-2 whitespace-nowrap">
            <span
              className="font-mono-tabular text-[12px] font-semibold"
              style={{ color: 'var(--text-primary)' }}
            >
              {row.code}
            </span>
            {row.status !== 'ENFORCED' && (
              <span
                className="inline-flex items-center rounded-[2px] px-1.5 py-0.5 text-[11px] font-medium"
                style={{
                  background: row.status === 'NEW' ? 'var(--accent-soft)' : 'var(--amber-soft)',
                  color: row.status === 'NEW' ? 'var(--accent-text)' : 'var(--amber-text)',
                  border:
                    row.status === 'NEW'
                      ? '1px solid var(--accent-border)'
                      : '1px solid var(--signal-warn-line)',
                }}
              >
                {row.status === 'NEW' ? 'New' : row.status}
              </span>
            )}
          </div>
        ),
      },
      {
        id: 'name',
        header: 'Rule',
        accessor: (row) => row.name,
        cell: (row) => (
          <span className="text-[12.5px] font-medium" style={{ color: 'var(--text-primary)' }}>
            {row.name}
          </span>
        ),
      },
      {
        id: 'layer',
        header: 'Layer',
        accessor: (row) => row.layer,
        cell: (row) => (
          <span
            className="inline-flex items-center rounded-[2px] px-1.5 py-0.5 text-[11px] font-medium"
            style={{
              background: 'var(--bg-subtle)',
              border: '1px solid var(--border-hairline)',
              color: 'var(--text-secondary)',
            }}
          >
            {LAYER_LABELS[row.layer]}
          </span>
        ),
      },
      {
        id: 'tool',
        header: 'Tool',
        accessor: (row) => row.tool,
      },
      {
        id: 'wpScope',
        header: 'WP',
        accessor: (row) => row.wpScope,
        cell: (row) => (
          <span className="font-mono text-[12px]" style={{ color: 'var(--text-secondary)' }}>
            {row.wpScope}
          </span>
        ),
      },
      {
        id: 'intercepts30d',
        header: '30d Catches',
        align: 'right',
        accessor: (row) => row.intercepts30d,
        cell: (row) => (
          <span
            className="font-mono text-[12px] tabular-nums"
            style={{ color: 'var(--text-primary)' }}
          >
            {row.intercepts30d}
          </span>
        ),
      },
      {
        id: 'passRate',
        header: 'Pass Rate',
        align: 'right',
        accessor: (row) => row.passRate,
        cell: (row) => (
          <span
            className="font-mono text-[12px] tabular-nums"
            style={{ color: row.passRate < 90 ? 'var(--amber-text)' : 'var(--emerald-text)' }}
          >
            {row.passRate.toFixed(1)}%
          </span>
        ),
      },
    ],
    [],
  );

  return (
    <section
      className={activeTab === 'signoff' ? 'field-page lg:min-h-0' : 'field-page'}
      aria-label="Standards and Human Sign-Off"
    >
      {/* Flush Architectural Header Band */}
      <header className="field-header-band">
        <div className="min-w-0">
          <h1 className="field-h1">
            <span>Governance &amp; Sign-Off</span>
            <span className="field-h1-sub">Rules &amp; approval gates</span>
          </h1>
          <p className="field-lead">
            Human-verified business rules, cutover approval gates, verification standards, and audit
            history.
          </p>
        </div>

        <div className="field-actions">
          <button type="button" onClick={() => setAuditOpen(true)} className="btn-secondary">
            <ShieldCheck size={15} />
            <span>Audit Ledger</span>
            <span
              className="font-mono text-[11px] tabular-nums ml-0.5"
              style={{ color: 'var(--text-tertiary)' }}
            >
              {auditLog.length}
            </span>
          </button>
        </div>
      </header>

      {/* Hairline-Divided 4-Column Telemetry Ledger */}
      <div className="field-ledger" aria-label="Governance summary">
        <div className="field-ledger-cell">
          <span className="text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>
            Pending Sign-Offs
          </span>
          <div className="mt-2.5 flex items-baseline">
            <span
              className="field-stat-num"
              style={{
                color: pendingCounts.total > 0 ? 'var(--vermilion)' : 'var(--emerald-text)',
              }}
            >
              {pendingCounts.total}
            </span>
            <span className="field-stat-unit">waiting</span>
          </div>
          <span
            className="mt-2 text-[11.5px] tabular-nums"
            style={{ color: 'var(--text-secondary)' }}
          >
            {pendingCounts.pendingDecisions} gates · {pendingCounts.pendingSmeRules} rules
          </span>
        </div>

        <div className="field-ledger-cell">
          <span className="text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>
            Approval Gates
          </span>
          <div className="mt-2.5 flex items-baseline">
            <span className="field-stat-num">
              <NumberTicker value={pendingCounts.pendingDecisions} duration={240} />
            </span>
            <span className="field-stat-unit">/ {decisionQueue.length} open</span>
          </div>
          <span className="mt-2 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
            Sybase locks, WP-00 diffs &amp; waivers
          </span>
        </div>

        <div className="field-ledger-cell">
          <span className="text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>
            Verification Rules
          </span>
          <div className="mt-2.5 flex items-baseline">
            <span className="field-stat-num">{verificationRules.length}</span>
            <span className="field-stat-unit">enforced</span>
          </div>
          <span className="mt-2 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
            Lint, schema, local verify &amp; PR CI
          </span>
        </div>

        <div className="field-ledger-cell">
          <span className="text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>
            Audit Ledger
          </span>
          <div className="mt-2.5 flex items-baseline">
            <span className="field-stat-num">
              <NumberTicker value={auditLog.length} duration={240} />
            </span>
            <span className="field-stat-unit">events</span>
          </div>
          <span className="mt-2 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
            {isLive ? 'SHA-256 · S3 Object Lock' : 'Local snapshot draft · server offline'}
          </span>
        </div>
      </div>

      {/* Flush Underline Tabs & Contextual Controls */}
      <div className="field-subbar">
        <SegmentedControl<'signoff' | 'standards'>
          variant="underline"
          kind="tabs"
          size="md"
          value={activeTab}
          onChange={(tab) => void navigate({ search: (prev) => ({ ...prev, tab }), replace: true })}
          aria-label="Standards and sign-off views"
          options={[
            {
              value: 'signoff',
              label: 'Human Sign-Off',

              controls: `${tabIdPrefix}-panel-signoff`,
            },
            {
              value: 'standards',
              label: 'Rules & Releases',

              controls: `${tabIdPrefix}-panel-standards`,
            },
          ]}
        />

        {activeTab === 'signoff' ? (
          <div className="py-1.5">
            <ClassicSegmentedControl<SignoffFilter>
              aria-label="Filter sign-off queue"
              size="sm"
              kind="radio"
              value={signoffFilter}
              onChange={setSignoffFilter}
              options={signoffFilterOptions}
            />
          </div>
        ) : (
          <div className="py-1.5">
            <CopyButton
              text="pnpm dlx @factory/agent-kit@2.4.1 sync --registry artifactory"
              label="Copy sync CLI"
              size="sm"
              onCopied={() => notifyCopied('agent-kit sync command')}
            />
          </div>
        )}
      </div>

      {/* Main Content Area */}
      {activeTab === 'signoff' ? (
        <div
          id={`${tabIdPrefix}-panel-signoff`}
          role="tabpanel"
          aria-labelledby={`${tabIdPrefix}-tab-signoff`}
          className="grid flex-1 min-h-0 grid-cols-1 lg:grid-cols-[336px_minmax(0,1fr)]"
        >
          {/* LEFT PANE: Hairline Sign-Off Queue */}
          <aside
            aria-label="Sign-off queue"
            className="flex flex-col min-h-0 overflow-hidden max-h-[300px] lg:max-h-none border-b lg:border-b-0 lg:border-r"
            style={{
              borderColor: 'var(--border-hairline)',
              background: 'var(--bg-surface)',
            }}
          >
            {/* Queue Header */}
            <div
              className="flex items-center justify-between px-5 py-2.5 shrink-0"
              style={{
                borderBottom: '1px solid var(--border-hairline)',
                background: 'var(--bg-paper)',
              }}
            >
              <span className="text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                Sign-Off Queue
              </span>
              <span
                className="text-[11.5px] tabular-nums"
                style={{ color: 'var(--text-secondary)' }}
              >
                {waitingLabel}
              </span>
            </div>

            {/* Hairline Queue List */}
            <div className="flex-1 overflow-y-auto">
              {visibleSmeGroups.length === 0 && visibleDecisions.length === 0 ? (
                <div className="px-5 py-8 text-center space-y-2.5">
                  <p className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                    All pending sign-off items resolved.
                  </p>
                  <button
                    type="button"
                    className="btn-ghost h-7 px-2.5"
                    onClick={() => setSignoffFilter('ALL')}
                  >
                    Show all items
                  </button>
                </div>
              ) : (
                <>
                  {visibleSmeGroups.map((group) => {
                    const pending = countPendingRules(group);
                    const isSelected = activeSmeGroup?.id === group.id;
                    const dotColor = pending > 0 ? 'var(--amber)' : 'var(--emerald)';
                    const metaText =
                      pending > 0
                        ? `${pending}/${group.rules.length} rules pending SME`
                        : `All ${group.rules.length} rules locked`;

                    return (
                      <button
                        key={group.id}
                        type="button"
                        aria-current={isSelected ? 'true' : undefined}
                        data-selected={isSelected || undefined}
                        onClick={() => selectItem(group.id)}
                        className="row-item w-full text-left px-5 py-3 flex flex-col gap-1 cursor-pointer"
                        style={{
                          borderBottom: '1px solid var(--border-hairline)',
                          opacity: pending === 0 && !isSelected ? 0.72 : 1,
                        }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className="font-mono text-[12px] font-semibold tabular-nums"
                            style={{
                              color: isSelected ? 'var(--accent-text)' : 'var(--text-primary)',
                            }}
                          >
                            {group.unitId}
                          </span>
                          <div className="flex items-center gap-2 shrink-0">
                            <span
                              className="text-[11px] font-medium px-1.5 py-0.5 rounded-[2px]"
                              style={{
                                background: 'var(--bg-subtle)',
                                border: '1px solid var(--border-hairline)',
                                color: 'var(--text-secondary)',
                              }}
                            >
                              SME
                            </span>
                            <span
                              className="w-[7px] h-[7px] rounded-full shrink-0"
                              style={{ background: dotColor }}
                            />
                          </div>
                        </div>
                        <div
                          className="text-[12.5px] font-medium leading-[1.35] line-clamp-2"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          {group.unitName}
                        </div>
                        <div
                          className="text-[11.5px] truncate tabular-nums"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          {metaText}
                        </div>
                      </button>
                    );
                  })}

                  {visibleDecisions.map((item) => {
                    const isSelected = activeDecision?.id === item.id;
                    const isResolved = item.status !== 'PENDING';
                    const dotColor =
                      item.status === 'APPROVED'
                        ? 'var(--emerald)'
                        : item.status === 'REJECTED'
                          ? 'var(--rose)'
                          : item.severity === 'HIGH'
                            ? 'var(--vermilion)'
                            : 'var(--amber)';

                    return (
                      <button
                        key={item.id}
                        type="button"
                        aria-current={isSelected ? 'true' : undefined}
                        data-selected={isSelected || undefined}
                        onClick={() => selectItem(item.id)}
                        className="row-item w-full text-left px-5 py-3 flex flex-col gap-1 cursor-pointer"
                        style={{
                          borderBottom: '1px solid var(--border-hairline)',
                          opacity: isResolved && !isSelected ? 0.72 : 1,
                        }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className="font-mono text-[12px] font-semibold tabular-nums"
                            style={{
                              color: isSelected ? 'var(--accent-text)' : 'var(--text-primary)',
                            }}
                          >
                            {item.unitCode}
                          </span>
                          <div className="flex items-center gap-2 shrink-0">
                            <span
                              className="text-[11px] font-medium px-1.5 py-0.5 rounded-[2px]"
                              style={{
                                background: 'var(--bg-subtle)',
                                border: '1px solid var(--border-hairline)',
                                color: 'var(--text-secondary)',
                              }}
                            >
                              Gate
                            </span>
                            <span
                              className="w-[7px] h-[7px] rounded-full shrink-0"
                              style={{ background: dotColor }}
                            />
                          </div>
                        </div>
                        <div
                          className="text-[12.5px] font-medium leading-[1.35] line-clamp-2"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          {item.title}
                        </div>
                        <div
                          className="text-[11.5px] truncate"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          {DECISION_KIND_LABEL[item.kind]} ·{' '}
                          {item.status === 'PENDING' ? 'Pending sign-off' : item.status}
                        </div>
                      </button>
                    );
                  })}
                </>
              )}
            </div>
          </aside>

          {/* RIGHT PANE: Dense Sign-Off Workbench */}
          <div
            key={activeItemId}
            className="flex-1 min-h-0 lg:overflow-y-auto px-7 pb-6 max-sm:px-4"
          >
            {/* Case A: SME Rule Group Workbench */}
            {activeSmeGroup && (
              <div className="flex flex-col gap-5">
                {(() => {
                  const pendingInGroup = activeSmeGroup.rules.filter((r) => r.status === 'PENDING');
                  const confirmedCount = activeSmeGroup.rules.filter(
                    (r) => r.status === 'CONFIRMED',
                  ).length;
                  const allPendingChecked =
                    pendingInGroup.length > 0 &&
                    pendingInGroup.every((r) => activeCheckedRuleIds.includes(r.id));

                  const firstPendingId = pendingInGroup[0]?.id;
                  const segments = activeSmeGroup.rules.map((r) => ({
                    id: r.id,
                    label: r.code,
                    state:
                      r.status === 'CONFIRMED'
                        ? ('done' as const)
                        : r.id === firstPendingId
                          ? ('active' as const)
                          : ('pending' as const),
                  }));

                  return (
                    <>
                      {/* Detail Header */}
                      <div className="flex flex-col gap-3.5 pt-6 pb-1">
                        <div className="flex flex-wrap items-start justify-between gap-4">
                          <div>
                            <div className="flex flex-wrap items-center gap-2.5 mb-1">
                              <h2
                                className="text-[17px] font-semibold tracking-[-0.022em]"
                                style={{ color: 'var(--text-primary)' }}
                              >
                                <span className="font-mono">{activeSmeGroup.unitId}</span> ·{' '}
                                {activeSmeGroup.unitName}
                              </h2>
                              <span
                                className="text-[11px] font-medium px-1.5 py-0.5 rounded-[2px]"
                                style={{
                                  background: 'var(--bg-subtle)',
                                  border: '1px solid var(--border-hairline)',
                                  color: 'var(--text-secondary)',
                                }}
                              >
                                SME Rule Sign-Off
                              </span>
                              <span
                                className="text-[12px] tabular-nums"
                                style={{
                                  color:
                                    pendingInGroup.length === 0
                                      ? 'var(--emerald-text)'
                                      : 'var(--text-secondary)',
                                }}
                              >
                                <span className="font-mono">
                                  <NumberTicker value={confirmedCount} duration={220} />/
                                  {activeSmeGroup.rules.length}
                                </span>{' '}
                                confirmed
                              </span>
                            </div>
                            <p className="text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
                              Extracted business rules require explicit human SME confirmation
                              before WP-00 baseline seal.
                            </p>
                          </div>

                          <button
                            type="button"
                            onClick={() => openInspector(activeSmeGroup.unitId, 'trace')}
                            className="btn-secondary h-8 px-3 text-[12px]"
                          >
                            <ArrowUpRight size={13} />
                            <span>Inspect App</span>
                          </button>
                        </div>

                        {impactStrip(activeSmeGroup.unitId, activeSmeGroup.l2Flow)}
                        <SegmentedProgressBar
                          ariaLabel={`${activeSmeGroup.unitId} rule sign-off progress`}
                          segments={segments}
                        />
                      </div>

                      {/* Flush Batch Selection Strip */}
                      <div
                        className="sticky top-0 z-20 -mx-7 max-sm:-mx-4 flex flex-wrap items-center justify-between gap-3 px-7 max-sm:px-4 py-2.5"
                        style={{
                          background: 'var(--bg-paper)',
                          borderTop: '1px solid var(--border-hairline)',
                          borderBottom: '1px solid var(--border-hairline)',
                        }}
                      >
                        <label className="inline-flex items-center gap-2.5 text-[12.5px] cursor-pointer select-none">
                          <CheckboxField
                            checked={allPendingChecked}
                            indeterminate={
                              pendingInGroup.length > 0 &&
                              activeCheckedRuleIds.length > 0 &&
                              !allPendingChecked
                            }
                            disabled={pendingInGroup.length === 0 || submitting}
                            onCheckedChange={() => toggleSelectAllPendingInGroup(activeSmeGroup)}
                            ariaLabel="Select all pending rules"
                          />
                          <span style={{ color: 'var(--text-secondary)' }}>
                            Select all pending (
                            <span className="font-mono tabular-nums">
                              {activeCheckedRuleIds.length}/{pendingInGroup.length}
                            </span>
                            )
                          </span>
                        </label>

                        {activeCheckedRuleIds.length > 0 ? (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() =>
                                setCheckedRuleIdsByGroup((prev) => ({
                                  ...prev,
                                  [activeSmeGroup.id]: [],
                                }))
                              }
                              className="btn-ghost h-8 px-2.5 text-[12px]"
                            >
                              Clear
                            </button>
                            <HoldToConfirm
                              label={`Hold to Confirm (${activeCheckedRuleIds.length})`}
                              holdingLabel={`Confirming ${activeCheckedRuleIds.length}…`}
                              disabled={submitting}
                              onConfirm={() => handleBatchConfirmRules(activeSmeGroup)}
                              className="h-8"
                            />
                          </div>
                        ) : (
                          <span className="text-[12px]" style={{ color: 'var(--text-tertiary)' }}>
                            {pendingInGroup.length > 0
                              ? 'Hold to Confirm a rule below, or check multiple for batch sign-off'
                              : 'All rules in this group are locked'}
                          </span>
                        )}
                      </div>
                    </>
                  );
                })()}

                {/* Architectural Rule Plates */}
                <div className="flex flex-col gap-3.5">
                  {activeSmeGroup.rules.map((rule) => {
                    const isPending = rule.status === 'PENDING';
                    const isChecked = activeCheckedRuleIds.includes(rule.id);
                    const rejectRuleNote = rejectNotesById[rule.id] ?? '';
                    const isRejecting = rejectingRuleId === rule.id;

                    const statusDotColor =
                      rule.status === 'CONFIRMED'
                        ? 'var(--emerald)'
                        : rule.status === 'REJECTED'
                          ? 'var(--rose)'
                          : 'var(--amber)';
                    const statusTextColor =
                      rule.status === 'CONFIRMED'
                        ? 'var(--emerald-text)'
                        : rule.status === 'REJECTED'
                          ? 'var(--rose-text)'
                          : 'var(--amber-text)';
                    const statusLabel =
                      rule.status === 'CONFIRMED'
                        ? 'Locked'
                        : rule.status === 'REJECTED'
                          ? 'Rejected'
                          : 'Pending';

                    return (
                      <div
                        key={rule.id}
                        className="rounded-[3px] overflow-hidden"
                        style={{
                          background: 'var(--bg-surface)',
                          border: isChecked
                            ? '1px solid var(--accent-border)'
                            : '1px solid var(--border-hairline)',
                        }}
                      >
                        {/* Rule Header Row (Approve / Reject ALWAYS visible) */}
                        <div
                          className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5"
                          style={{
                            background: isChecked ? 'var(--accent-soft)' : 'var(--bg-paper)',
                            borderBottom: '1px solid var(--border-hairline)',
                          }}
                        >
                          <div className="flex items-center gap-2.5">
                            <CheckboxField
                              ariaLabel={`Select rule ${rule.code}`}
                              disabled={!isPending || submitting}
                              checked={isChecked}
                              onCheckedChange={() => toggleRuleChecked(activeSmeGroup.id, rule.id)}
                            />
                            <span
                              className="font-mono text-[12.5px] font-semibold tabular-nums"
                              style={{ color: 'var(--text-primary)' }}
                            >
                              {rule.code}
                            </span>
                            <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium">
                              <span
                                className="h-[7px] w-[7px] rounded-full shrink-0"
                                style={{ background: statusDotColor }}
                              />
                              <span style={{ color: statusTextColor }}>{statusLabel}</span>
                            </span>
                          </div>

                          {!isPending && (
                            <button
                              className="btn-secondary h-7"
                              disabled={submitting}
                              onClick={() => void reopenSmeRule(activeSmeGroup.id, rule.id)}
                            >
                              Reopen for review
                            </button>
                          )}
                          {isPending &&
                            !isRejecting &&
                            (isChecked ? (
                              <span
                                className="inline-flex items-center rounded-[2px] px-2 py-0.5 text-[11px] font-medium"
                                style={{
                                  background: 'var(--bg-surface)',
                                  border: '1px solid var(--accent-border)',
                                  color: 'var(--accent-text)',
                                }}
                              >
                                Queued for batch confirm
                              </span>
                            ) : (
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={submitting}
                                  onClick={() => {
                                    setRejectingRuleId(rule.id);
                                  }}
                                  className="btn-ghost h-7 px-2.5"
                                >
                                  <X size={12} />
                                  <span>Reject</span>
                                </button>
                                <HoldToConfirm
                                  variant="secondary"
                                  label="Hold to Confirm"
                                  holdingLabel="Confirming…"
                                  durationSec={0.85}
                                  disabled={submitting}
                                  onConfirm={() => handleConfirmSingleRule(activeSmeGroup, rule.id)}
                                />
                              </div>
                            ))}
                        </div>

                        {/* Hairline Input / Logic / Output Table */}
                        <div className="grid grid-cols-1 md:grid-cols-3">
                          <div
                            className="px-4 py-3 border-b md:border-b-0 md:border-r min-w-0"
                            style={{ borderColor: 'var(--border-hairline)' }}
                          >
                            <div
                              className="text-[11px] font-medium mb-1"
                              style={{ color: 'var(--text-tertiary)' }}
                            >
                              Input
                            </div>
                            <p
                              className="text-[12.5px] leading-[1.52] [overflow-wrap:break-word]"
                              style={{ color: 'var(--text-primary)' }}
                            >
                              {renderSpecWithIdentifiers(rule.inputSpec)}
                            </p>
                          </div>

                          <div
                            className="px-4 py-3 border-b md:border-b-0 md:border-r min-w-0"
                            style={{ borderColor: 'var(--border-hairline)' }}
                          >
                            <div
                              className="text-[11px] font-medium mb-1"
                              style={{ color: 'var(--text-tertiary)' }}
                            >
                              Logic
                            </div>
                            <p
                              className="text-[12.5px] font-medium leading-[1.52] [overflow-wrap:break-word]"
                              style={{ color: 'var(--text-primary)' }}
                            >
                              {renderSpecWithIdentifiers(rule.logicSpec)}
                            </p>
                          </div>

                          <div className="px-4 py-3 min-w-0">
                            <div
                              className="text-[11px] font-medium mb-1"
                              style={{ color: 'var(--text-tertiary)' }}
                            >
                              Output
                            </div>
                            <p
                              className="text-[12.5px] leading-[1.52] [overflow-wrap:break-word]"
                              style={{ color: 'var(--text-primary)' }}
                            >
                              {renderSpecWithIdentifiers(rule.outputSpec)}
                            </p>
                          </div>
                        </div>

                        {/* Source Snippet & Interactive AI Spec Diff Disclosure */}
                        <div
                          className="px-4 py-2.5 space-y-1.5"
                          style={{ borderTop: '1px solid var(--border-hairline)' }}
                        >
                          <CollapsiblePanel
                            trigger={
                              <span className="inline-flex items-center gap-1.5 font-mono text-[11.5px]">
                                <FileCode size={13} />
                                <span>{rule.sourceRef}</span>
                              </span>
                            }
                          >
                            <pre
                              className="mt-2 rounded-[2px] p-3 font-mono text-[11.5px] leading-[1.6] overflow-x-auto"
                              style={{
                                background: 'var(--bg-canvas)',
                                border: '1px solid var(--border-hairline)',
                                color: 'var(--text-primary)',
                              }}
                            >
                              {rule.sourceSnippet}
                            </pre>
                          </CollapsiblePanel>
                        </div>

                        {/* Reject Rationale Input Bar */}
                        {isPending && isRejecting && (
                          <div
                            className="px-4 py-3 space-y-2"
                            style={{
                              borderTop: '1px solid var(--border-hairline)',
                              background: 'var(--bg-paper)',
                            }}
                          >
                            <label
                              htmlFor={`${rejectInputId}-${rule.id}`}
                              className="block text-[11.5px] font-medium"
                              style={{ color: 'var(--text-secondary)' }}
                            >
                              Rejection rationale (required)
                            </label>
                            <div className="flex flex-wrap items-center gap-2">
                              <input
                                id={`${rejectInputId}-${rule.id}`}
                                type="text"
                                autoFocus
                                value={rejectRuleNote}
                                onChange={(e) =>
                                  setRejectNotesById((prev) => ({
                                    ...prev,
                                    [rule.id]: e.target.value,
                                  }))
                                }
                                onKeyDown={(e) => {
                                  if (
                                    e.key === 'Enter' &&
                                    rejectRuleNote.trim().length > 0 &&
                                    !submitting
                                  ) {
                                    e.preventDefault();
                                    void handleRejectSingleRule(activeSmeGroup, rule);
                                  } else if (e.key === 'Escape') {
                                    e.preventDefault();
                                    setRejectingRuleId(null);
                                  }
                                }}
                                placeholder="Explain why extracted rule diverges from production logic..."
                                className="flex-1 min-w-[220px] h-8 rounded-[3px] px-2.5 text-[12.5px]"
                                style={{
                                  background: 'var(--bg-surface)',
                                  border: '1px solid var(--border-strong)',
                                  color: 'var(--text-primary)',
                                }}
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  setRejectingRuleId(null);
                                }}
                                className="btn-ghost h-8 px-2.5"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                disabled={submitting || rejectRuleNote.trim().length === 0}
                                onClick={() => void handleRejectSingleRule(activeSmeGroup, rule)}
                                className="btn-danger-compact h-8 px-3"
                              >
                                Confirm Reject
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Case B: Individual Decision Gate Workbench */}
            {activeDecision && (
              <div className="flex flex-col gap-5 pt-6">
                <div
                  className="flex flex-wrap items-start justify-between gap-4 pb-4"
                  style={{ borderBottom: '1px solid var(--border-hairline)' }}
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2.5 mb-1">
                      <h2
                        className="text-[17px] font-semibold tracking-[-0.022em]"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        <span className="font-mono">{activeDecision.unitCode}</span> ·{' '}
                        {activeDecision.title}
                      </h2>
                      <span
                        className="inline-flex items-center rounded-[2px] px-1.5 py-0.5 text-[11px] font-medium"
                        style={{
                          background:
                            activeDecision.severity === 'HIGH'
                              ? 'var(--rose-soft)'
                              : 'var(--amber-soft)',
                          color:
                            activeDecision.severity === 'HIGH'
                              ? 'var(--rose-text)'
                              : 'var(--amber-text)',
                          border:
                            activeDecision.severity === 'HIGH'
                              ? '1px solid var(--signal-danger-line)'
                              : '1px solid var(--signal-warn-line)',
                        }}
                      >
                        {activeDecision.severity === 'HIGH' ? 'High Risk' : activeDecision.severity}
                      </span>
                      <span className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                        {DECISION_KIND_LABEL[activeDecision.kind]} ·{' '}
                        <span className="font-mono">{activeDecision.createdAt}</span>
                      </span>
                    </div>
                    <p className="text-[13px]" style={{ color: 'var(--text-secondary)' }}>
                      {activeDecision.detailText}
                    </p>
                    {impactStrip(
                      activeDecision.unitId,
                      activeDecision.relatedTableName ?? activeDecision.unitCode,
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      openInspector(
                        activeDecision.unitId,
                        activeDecision.kind === 'UNREGISTERED_DB' ? 'deps' : 'trace',
                      )
                    }
                    className="btn-secondary h-8 px-3 text-[12px]"
                  >
                    <ArrowUpRight size={13} />
                    <span>Inspect App</span>
                  </button>
                </div>

                {/* Hairline Evidence Table */}
                <div
                  className="rounded-[3px] overflow-hidden"
                  style={{
                    border: '1px solid var(--border-hairline)',
                    background: 'var(--bg-surface)',
                  }}
                >
                  <div
                    className="grid items-center px-4 py-2 text-[11px] font-medium"
                    style={{
                      gridTemplateColumns: '188px minmax(0, 1fr)',
                      background: 'var(--bg-paper)',
                      borderBottom: '1px solid var(--border-hairline)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <span>Evidence Field</span>
                    <span>Verified Value</span>
                  </div>
                  {activeDecision.evidence.map((ev, idx) => {
                    const isLast = idx === activeDecision.evidence.length - 1;
                    return (
                      <div
                        key={ev.label}
                        className="grid items-center px-4 py-2.5 text-[12.5px]"
                        style={{
                          gridTemplateColumns: '188px minmax(0, 1fr)',
                          borderBottom: isLast ? 'none' : '1px solid var(--border-hairline)',
                        }}
                      >
                        <span style={{ color: 'var(--text-secondary)' }}>{ev.label}</span>
                        <span
                          className="font-mono text-[12px] tabular-nums"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          {ev.value}
                        </span>
                      </div>
                    );
                  })}
                </div>

                {/* Always-visible Decision Resolution Controls */}
                {activeDecision.status === 'PENDING' ? (
                  <div
                    className="rounded-[3px] p-4 space-y-2.5"
                    style={{
                      background: 'var(--bg-paper)',
                      border: '1px solid var(--border-hairline)',
                    }}
                  >
                    <label
                      htmlFor={decisionInputId}
                      className="block text-[11.5px] font-medium"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      Approval / rejection note (optional)
                    </label>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        id={decisionInputId}
                        type="text"
                        value={decisionNotesById[activeDecision.id] ?? ''}
                        onChange={(e) =>
                          setDecisionNotesById((prev) => ({
                            ...prev,
                            [activeDecision.id]: e.target.value,
                          }))
                        }
                        placeholder="Add audit note or Jira reference..."
                        className="flex-1 min-w-[220px] h-8 rounded-[3px] px-2.5 text-[12.5px]"
                        style={{
                          background: 'var(--bg-surface)',
                          border: '1px solid var(--border-strong)',
                          color: 'var(--text-primary)',
                        }}
                      />
                      <HoldToConfirm
                        variant="secondary"
                        tone="danger"
                        label="Hold to Reject"
                        holdingLabel="Rejecting gate…"
                        disabled={submitting}
                        onConfirm={() => handleResolveDecision(activeDecision, 'REJECTED')}
                      />
                      <HoldToConfirm
                        label="Hold to Approve"
                        holdingLabel="Approving gate…"
                        disabled={submitting}
                        onConfirm={() => handleResolveDecision(activeDecision, 'APPROVED')}
                      />
                    </div>
                  </div>
                ) : (
                  <div
                    className="rounded-[3px] px-4 py-3 flex items-center justify-between text-[12.5px]"
                    style={{
                      background:
                        activeDecision.status === 'APPROVED'
                          ? 'var(--emerald-soft)'
                          : 'var(--rose-soft)',
                      border:
                        activeDecision.status === 'APPROVED'
                          ? '1px solid var(--signal-ok-line)'
                          : '1px solid var(--signal-danger-line)',
                      color:
                        activeDecision.status === 'APPROVED'
                          ? 'var(--emerald-text)'
                          : 'var(--rose-text)',
                    }}
                  >
                    <span className="font-medium">
                      Decision {activeDecision.status.toLowerCase()}
                      {activeDecision.decisionNote ? ` — "${activeDecision.decisionNote}"` : ''}
                    </span>
                    <button
                      className="btn-secondary h-7"
                      disabled={submitting}
                      onClick={() => void reopenDecisionItem(activeDecision.id)}
                    >
                      Reopen for review
                    </button>
                    {activeDecision.jiraKey && (
                      <span className="font-mono text-[11.5px]">{activeDecision.jiraKey}</span>
                    )}
                  </div>
                )}
              </div>
            )}

            {!activeItem && <p className="text-sm">No sign-offs waiting.</p>}
          </div>
        </div>
      ) : (
        /* Rules & Releases Tab: Full-Width Architectural Sheet Sections */
        <div
          id={`${tabIdPrefix}-panel-standards`}
          role="tabpanel"
          aria-labelledby={`${tabIdPrefix}-tab-standards`}
          className="flex-1 flex flex-col"
        >
          {/* Section 1: agent-kit Releases Hairline Table */}
          <section
            className="px-7 py-6 space-y-3"
            style={{ borderBottom: '1px solid var(--border-hairline)' }}
            aria-label="agent-kit releases"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <h2
                  className="text-[15px] font-semibold tracking-[-0.02em]"
                  style={{ color: 'var(--text-primary)' }}
                >
                  agent-kit Releases
                </h2>
                <span className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                  {PROGRAM_TOTALS.totalApps} portfolio apps tracked
                </span>
              </div>
            </div>

            <div
              className="rounded-[3px] overflow-x-auto"
              style={{
                border: '1px solid var(--border-hairline)',
                background: 'var(--bg-surface)',
              }}
            >
              <div className="min-w-[660px]">
                <div
                  className="grid items-center gap-3 px-4 py-2 text-[11.5px] font-medium"
                  style={{
                    gridTemplateColumns: '96px 104px 124px 104px minmax(0, 1fr)',
                    background: 'var(--bg-paper)',
                    borderBottom: '1px solid var(--border-hairline)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <span>Version</span>
                  <span>Status</span>
                  <span>Adoption</span>
                  <span>Published</span>
                  <span>Highlights</span>
                </div>

                {agentKitReleases.map((rel, idx) => {
                  const pill = getReleasePillStyle(rel.status);
                  const isLast = idx === agentKitReleases.length - 1;
                  return (
                    <div
                      key={rel.version}
                      className="row-item grid items-center gap-3 px-4 py-2.5 text-[12.5px]"
                      style={{
                        gridTemplateColumns: '96px 104px 124px 104px minmax(0, 1fr)',
                        borderBottom: isLast ? 'none' : '1px solid var(--border-hairline)',
                      }}
                    >
                      <span
                        className="font-mono text-[12.5px] font-semibold tabular-nums"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {rel.version}
                      </span>
                      <span>
                        <span
                          className="inline-flex items-center rounded-[2px] px-1.5 py-0.5 text-[11px] font-medium"
                          style={{
                            background: pill.bg,
                            color: pill.color,
                            border: pill.border,
                          }}
                        >
                          {rel.status === 'LATEST'
                            ? 'Latest'
                            : rel.status === 'SUPPORTED'
                              ? 'Supported'
                              : 'Deprecated'}
                        </span>
                      </span>
                      <span
                        className="font-mono text-[12px] tabular-nums"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {rel.adoptedApps}/{PROGRAM_TOTALS.totalApps} apps
                      </span>
                      <span
                        className="font-mono text-[11.5px] tabular-nums"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        {rel.publishedAt}
                      </span>
                      <span
                        className="line-clamp-2 text-[12.5px]"
                        title={rel.highlights.join(' · ')}
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        {renderInlineCode(rel.highlights.join(' · '))}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>

          {/* Section 2: Verification Rules Dense Table */}
          <section
            className="px-7 py-6 space-y-3"
            style={{ borderBottom: '1px solid var(--border-hairline)' }}
            aria-label="Verification rules"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2
                className="text-[15px] font-semibold tracking-[-0.02em]"
                style={{ color: 'var(--text-primary)' }}
              >
                Verification Rules
              </h2>
              <ClassicSegmentedControl<RuleLayerFilter>
                aria-label="Filter rules by layer"
                size="sm"
                kind="radio"
                value={layerFilter}
                onChange={setLayerFilter}
                options={layerFilterOptions}
              />
            </div>

            <DataTable<VerificationRule>
              caption="Verification Rules"
              data={filteredRules}
              columns={ruleColumns}
              getRowId={(r) => r.id}
              density="dense"
            />
          </section>

          {/* Section 3: Review Bots Hairline Rows */}
          <section className="px-7 py-6 space-y-3" aria-label="Review Bots">
            <h2
              className="text-[15px] font-semibold tracking-[-0.02em]"
              style={{ color: 'var(--text-primary)' }}
            >
              Review Bots
            </h2>
            <div
              className="rounded-[3px] overflow-x-auto"
              style={{
                border: '1px solid var(--border-hairline)',
                background: 'var(--bg-surface)',
              }}
            >
              <div className="min-w-[640px]">
                <div
                  className="grid items-center gap-3 px-4 py-2 text-[11.5px] font-medium"
                  style={{
                    gridTemplateColumns: '204px 116px minmax(0, 1fr) 160px',
                    background: 'var(--bg-paper)',
                    borderBottom: '1px solid var(--border-hairline)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <span>Bot</span>
                  <span>Permission</span>
                  <span>Role</span>
                  <span className="text-right">30d Telemetry</span>
                </div>

                {reviewBots.map((bot, idx) => {
                  const isLast = idx === reviewBots.length - 1;
                  return (
                    <div
                      key={bot.id}
                      className="row-item grid items-center gap-3 px-4 py-2.5 text-[12.5px]"
                      style={{
                        gridTemplateColumns: '204px 116px minmax(0, 1fr) 160px',
                        borderBottom: isLast ? 'none' : '1px solid var(--border-hairline)',
                      }}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="h-[7px] w-[7px] rounded-full shrink-0"
                          style={{ background: 'var(--emerald)' }}
                        />
                        <span
                          className="font-medium truncate"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          {bot.name}
                        </span>
                      </div>
                      <span>
                        <span
                          className="inline-flex items-center rounded-[2px] px-1.5 py-0.5 text-[11px] font-medium"
                          style={{
                            background:
                              bot.permission === 'READ_ONLY'
                                ? 'var(--bg-subtle)'
                                : 'var(--accent-soft)',
                            color:
                              bot.permission === 'READ_ONLY'
                                ? 'var(--text-secondary)'
                                : 'var(--accent-text)',
                            border:
                              bot.permission === 'READ_ONLY'
                                ? '1px solid var(--border-hairline)'
                                : '1px solid var(--accent-border)',
                          }}
                        >
                          {bot.permission === 'READ_ONLY' ? 'Read only' : 'Write'}
                        </span>
                      </span>
                      <span
                        className="truncate text-[12.5px]"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        {bot.role}
                      </span>
                      <span
                        className="text-right font-mono text-[11.5px] tabular-nums"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        {bot.runs30d} runs · {bot.catches30d} catches
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        </div>
      )}

      {auditOpen && (
        <Suspense fallback={null}>
          <LazyAuditDrawerModal open={auditOpen} onClose={() => setAuditOpen(false)} />
        </Suspense>
      )}
    </section>
  );
}

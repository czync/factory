import { Suspense, lazy, useId, useMemo, useState } from 'react';
import { Link } from '@tanstack/react-router';
import {
  ArrowUpRight,
  Check,
  CheckSquare,
  FileCode,
  ShieldCheck,
  X,
} from '@phosphor-icons/react';
import { DataTable, type DataTableColumn } from '@/components/ui/DataTable';
import { CheckboxField, CollapsiblePanel } from '@/components/ui/Primitives';
import { ApprovalGates, type ApprovalGate } from '@/components/uipros/approval-gates';
import { BlurCrossfade } from '@/components/uipros/blur-crossfade';
import { CopyButton } from '@/components/uipros/copy-button';
import { HoldToConfirm } from '@/components/uipros/hold-to-confirm';
import { InlineDiff } from '@/components/uipros/inline-diff-clean';
import { NumberTicker } from '@/components/uipros/number-ticker';
import { SegmentedControl, type SegmentOption } from '@/components/uipros/segmented-control-clean';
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

type SignoffSelection =
  | { kind: 'SME_GROUP'; id: string }
  | { kind: 'DECISION'; id: string }
  | { kind: 'GATES_LEDGER' };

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
    activeSignoffTab: activeTab,
    setActiveSignoffTab: setActiveTab,
    confirmSmeRules,
    resolveDecisionItem,
    openInspector,
    notifyCopied,
  } = useFactory();

  const tabIdPrefix = useId();
  const rejectInputId = useId();
  const decisionInputId = useId();

  const [layerFilter, setLayerFilter] = useState<RuleLayerFilter>('ALL');
  const [signoffFilter, setSignoffFilter] = useState<SignoffFilter>('PENDING');
  const [selection, setSelection] = useState<SignoffSelection | null>(null);
  const [checkedRuleIdsByGroup, setCheckedRuleIdsByGroup] = useState<Record<string, string[]>>({});
  const [rejectingRuleId, setRejectingRuleId] = useState<string | null>(null);
  const [rejectRuleNote, setRejectRuleNote] = useState('');
  const [decisionNote, setDecisionNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [auditOpen, setAuditOpen] = useState(false);

  const pendingCounts = useMemo(() => {
    const pendingSmeRules = smeGroups.reduce((sum, g) => sum + countPendingRules(g), 0);
    const pendingDecisions = decisionQueue.filter((d) => d.status === 'PENDING').length;
    const pendingGroupsCount = smeGroups.filter((g) => countPendingRules(g) > 0).length;
    return {
      pendingSmeRules,
      pendingDecisions,
      pendingQueueItems: pendingGroupsCount + pendingDecisions,
      total: pendingSmeRules + pendingDecisions,
    };
  }, [decisionQueue, smeGroups]);

  const filteredRules = useMemo(() => {
    if (layerFilter === 'ALL') return verificationRules;
    return verificationRules.filter((r) => r.layer === layerFilter);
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

  const activeSelection = useMemo<SignoffSelection>(() => {
    if (selection) {
      if (selection.kind === 'GATES_LEDGER') return selection;
      if (selection.kind === 'SME_GROUP' && visibleSmeGroups.some((g) => g.id === selection.id)) {
        return selection;
      }
      if (selection.kind === 'DECISION' && visibleDecisions.some((d) => d.id === selection.id)) {
        return selection;
      }
    }
    const firstGroup = visibleSmeGroups[0];
    if (firstGroup) return { kind: 'SME_GROUP', id: firstGroup.id };
    const firstDecision = visibleDecisions[0];
    if (firstDecision) return { kind: 'DECISION', id: firstDecision.id };
    return { kind: 'GATES_LEDGER' };
  }, [selection, visibleDecisions, visibleSmeGroups]);

  const activeSmeGroup = useMemo(() => {
    if (activeSelection.kind !== 'SME_GROUP') return null;
    return smeGroups.find((g) => g.id === activeSelection.id) ?? null;
  }, [activeSelection, smeGroups]);

  const activeDecision = useMemo(() => {
    if (activeSelection.kind !== 'DECISION') return null;
    return decisionQueue.find((d) => d.id === activeSelection.id) ?? null;
  }, [activeSelection, decisionQueue]);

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
      await confirmSmeRules(group.id, activeCheckedRuleIds, 'CONFIRMED');
      setCheckedRuleIdsByGroup((prev) => ({ ...prev, [group.id]: [] }));
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmSingleRule = async (group: SmeRuleGroup, ruleId: string) => {
    setSubmitting(true);
    try {
      await confirmSmeRules(group.id, [ruleId], 'CONFIRMED');
      setCheckedRuleIdsByGroup((prev) => ({
        ...prev,
        [group.id]: (prev[group.id] ?? []).filter((id) => id !== ruleId),
      }));
    } finally {
      setSubmitting(false);
    }
  };

  const handleRejectSingleRule = async (group: SmeRuleGroup, rule: SmeRuleItem) => {
    const trimmed = rejectRuleNote.trim();
    if (!trimmed) return;
    setSubmitting(true);
    try {
      await confirmSmeRules(group.id, [rule.id], 'REJECTED', trimmed);
      setRejectingRuleId(null);
      setRejectRuleNote('');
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
      const trimmed = decisionNote.trim();
      await resolveDecisionItem(item.id, decision, trimmed || undefined);
      setDecisionNote('');
    } finally {
      setSubmitting(false);
    }
  };

  const approvalGates = useMemo<ApprovalGate[]>(() => {
    const agentByKind: Record<DecisionQueueItem['kind'], string> = {
      UNREGISTERED_DB: 'Sybase MDA Scanner',
      DIFF_SIGNOFF: 'WP-00 Harness',
      WAIVER: 'Policy Gate',
    };
    const gateKindByItemKind: Record<DecisionQueueItem['kind'], ApprovalGate['kind']> = {
      UNREGISTERED_DB: 'tool',
      DIFF_SIGNOFF: 'file',
      WAIVER: 'message',
    };
    const holdsByKind: Record<DecisionQueueItem['kind'], string[]> = {
      UNREGISTERED_DB: ['Cutover Unlock', 'Wave Release'],
      DIFF_SIGNOFF: ['WP-00 Seal', 'Blitzy Exit Gate'],
      WAIVER: ['CI Waiver', 'SHA-256 Archive'],
    };

    return decisionQueue.map((item) => {
      const evidenceRecord: Record<string, string> = {};
      for (const e of item.evidence) {
        evidenceRecord[e.label] = e.value;
      }
      if (item.jiraKey) {
        evidenceRecord.Jira = item.jiraKey;
      }

      return {
        id: item.id,
        agent: agentByKind[item.kind],
        kind: gateKindByItemKind[item.kind],
        action: `${item.unitCode} ${item.title}`,
        reason: item.subtitle,
        status:
          item.status === 'APPROVED'
            ? 'approved'
            : item.status === 'REJECTED'
              ? 'rejected'
              : 'open',
        at: item.createdAt,
        input: JSON.stringify(evidenceRecord, null, 2),
        context: [item.detailText],
        holds: holdsByKind[item.kind],
        note: item.decisionNote,
      };
    });
  }, [decisionQueue]);

  const signoffFilterOptions = useMemo<SegmentOption<SignoffFilter>[]>(
    () => [
      { value: 'PENDING', label: 'Pending', count: pendingCounts.pendingQueueItems },
      { value: 'ALL', label: 'All', count: smeGroups.length + decisionQueue.length },
    ],
    [decisionQueue.length, pendingCounts.pendingQueueItems, smeGroups.length],
  );

  const layerFilterOptions = useMemo<SegmentOption<RuleLayerFilter>[]>(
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
                className="inline-flex items-center rounded-[5px] px-1.5 py-0.5 text-[11px] font-medium"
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
            className="inline-flex items-center rounded-[5px] px-1.5 py-0.5 text-[11px] font-medium"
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

  const selectionKey =
    activeSelection.kind === 'GATES_LEDGER'
      ? 'gates-ledger'
      : `${activeSelection.kind}:${activeSelection.id}`;

  return (
    <section className="marlow-page" aria-label="Standards and Human Sign-Off">
      {/* Marlow Breadcrumbs */}
      <div className="marlow-crumbs">
        <Link to="/">Workspace</Link>
        <span className="marlow-crumbs-sep">›</span>
        <span>Governance</span>
        <span className="marlow-crumbs-sep">›</span>
        <span className="marlow-crumbs-cur">
          {activeTab === 'signoff' ? 'Human Sign-Off' : 'Rules & Releases'}
        </span>
      </div>

      {/* Marlow Title + Actions Row */}
      <div className="marlow-title-row">
        <h1 className="marlow-h1">
          <span>Governance &amp; Sign-Off:</span>
          <span className="marlow-h1-scope">
            {activeTab === 'signoff' ? 'SME & Approval Gates' : 'Verification Standards'}
          </span>
        </h1>

        <div className="marlow-actions">
          <button type="button" onClick={() => setAuditOpen(true)} className="btn-secondary">
            <ShieldCheck size={15} />
            <span>Audit Ledger</span>
          </button>
        </div>
      </div>

      {/* Marlow Metadata Strip */}
      <div className="marlow-meta">
        <span className="marlow-meta-strong">
          Pending Sign-Offs: <NumberTicker value={pendingCounts.total} duration={240} />
        </span>
        <span>
          Approval Gates: <NumberTicker value={pendingCounts.pendingDecisions} duration={240} /> open
        </span>
        <span>
          SME Business Rules: <NumberTicker value={pendingCounts.pendingSmeRules} duration={240} />{' '}
          pending
        </span>
        <span>Verification Rules: {verificationRules.length} enforced</span>
        <span>
          Audit Events: <NumberTicker value={auditLog.length} duration={240} />
        </span>
      </div>

      {/* Marlow Underline Tabs (gliding spring indicator) */}
      <div className="mt-4">
        <SegmentedControl<'signoff' | 'standards'>
          variant="underline"
          kind="tabs"
          size="md"
          value={activeTab}
          onChange={setActiveTab}
          aria-label="Standards and sign-off views"
          options={[
            {
              value: 'signoff',
              label: 'Human Sign-Off',
              count: pendingCounts.total,
              controls: `${tabIdPrefix}-panel-signoff`,
            },
            {
              value: 'standards',
              label: 'Rules & Releases',
              count: verificationRules.length,
              controls: `${tabIdPrefix}-panel-standards`,
            },
          ]}
        />
      </div>

      {/* Main Content Area */}
      {activeTab === 'signoff' ? (
        <div
          id={`${tabIdPrefix}-panel-signoff`}
          role="tabpanel"
          aria-labelledby={`${tabIdPrefix}-tab-signoff`}
          className="marlow-card mt-4 grid flex-1 grid-cols-1 xl:grid-cols-[304px_minmax(0,1fr)]"
        >
          {/* LEFT PANE: Hairline Sign-Off Queue */}
          <aside
            aria-label="Sign-off queue"
            className="flex flex-col min-h-0 overflow-hidden border-b xl:border-b-0 xl:border-r"
            style={{
              borderColor: 'var(--border-hairline)',
              background: 'var(--bg-surface)',
            }}
          >
            {/* Queue Header */}
            <div
              className="flex items-center justify-between px-4 py-2.5 shrink-0"
              style={{
                borderBottom: '1px solid var(--border-hairline)',
                background: 'var(--bg-subtle)',
              }}
            >
              <span className="text-[11px] font-medium" style={{ color: 'var(--text-tertiary)' }}>
                Sign-Off Queue
              </span>
              <span className="text-[11px] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                <span className="font-mono">
                  <NumberTicker
                    value={visibleSmeGroups.length + visibleDecisions.length}
                    duration={200}
                  />
                </span>{' '}
                groups ·{' '}
                <span className="font-mono">
                  <NumberTicker value={pendingCounts.total} duration={200} />
                </span>{' '}
                pending
              </span>
            </div>

            {/* Pending / All Filter */}
            <div
              className="px-3 py-2 shrink-0"
              style={{
                borderBottom: '1px solid var(--border-hairline)',
                background: 'var(--bg-subtle)',
              }}
            >
              <SegmentedControl<SignoffFilter>
                aria-label="Filter sign-off queue"
                variant="tray"
                size="sm"
                kind="radio"
                fullWidth
                value={signoffFilter}
                onChange={setSignoffFilter}
                options={signoffFilterOptions}
              />
            </div>

            {/* Hairline Queue List */}
            <div className="flex-1 overflow-y-auto">
              {/* Approval Gates Ledger Overview Row */}
              {(() => {
                const isLedgerSelected = activeSelection.kind === 'GATES_LEDGER';
                return (
                  <button
                    type="button"
                    aria-current={isLedgerSelected ? 'true' : undefined}
                    data-selected={isLedgerSelected || undefined}
                    onClick={() => setSelection({ kind: 'GATES_LEDGER' })}
                    className="row-item w-full text-left px-4 py-3 flex items-center justify-between gap-2 cursor-pointer"
                    style={{
                      borderBottom: '1px solid var(--border-hairline)',
                    }}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 mb-0.5">
                        <ShieldCheck
                          size={13}
                          color={isLedgerSelected ? 'var(--accent-text)' : 'var(--text-secondary)'}
                        />
                        <span
                          className="text-[12.5px] font-medium truncate"
                          style={{
                            color: isLedgerSelected ? 'var(--accent-text)' : 'var(--text-primary)',
                          }}
                        >
                          Approval Gates Ledger
                        </span>
                      </div>
                      <div
                        className="text-[11.5px] truncate tabular-nums"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        {pendingCounts.pendingDecisions} open · {decisionQueue.length} gates total
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className="text-[11px] font-medium px-1.5 py-0.5 rounded-[5px]"
                        style={{
                          background: 'var(--bg-subtle)',
                          border: '1px solid var(--border-hairline)',
                          color: 'var(--text-secondary)',
                        }}
                      >
                        Ledger
                      </span>
                      <span
                        className="w-[7px] h-[7px] rounded-full shrink-0"
                        style={{
                          background:
                            pendingCounts.pendingDecisions > 0 ? 'var(--amber)' : 'var(--emerald)',
                        }}
                      />
                    </div>
                  </button>
                );
              })()}

              {visibleSmeGroups.length === 0 && visibleDecisions.length === 0 ? (
                <div className="px-4 py-8 text-center space-y-2.5">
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
                    const isSelected =
                      activeSelection.kind === 'SME_GROUP' && activeSelection.id === group.id;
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
                        onClick={() => {
                          setSelection({ kind: 'SME_GROUP', id: group.id });
                          setRejectingRuleId(null);
                          setRejectRuleNote('');
                        }}
                        className="row-item w-full text-left px-4 py-3 flex items-center justify-between gap-2 cursor-pointer"
                        style={{
                          borderBottom: '1px solid var(--border-hairline)',
                        }}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 mb-0.5">
                            <span className="text-[12.5px] font-medium truncate">
                              <span
                                className="tabular-nums"
                                style={{
                                  fontFamily: 'var(--font-mono)',
                                  color: isSelected ? 'var(--accent-text)' : 'var(--text-primary)',
                                }}
                              >
                                {group.unitId}
                              </span>{' '}
                              <span style={{ color: 'var(--text-primary)' }}>
                                · {group.unitName}
                              </span>
                            </span>
                          </div>
                          <div
                            className="text-[11.5px] truncate tabular-nums"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            {metaText}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <span
                            className="text-[11px] font-medium px-1.5 py-0.5 rounded-[5px]"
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
                      </button>
                    );
                  })}

                  {visibleDecisions.map((item) => {
                    const isSelected =
                      activeSelection.kind === 'DECISION' && activeSelection.id === item.id;
                    const dotColor =
                      item.status === 'APPROVED'
                        ? 'var(--emerald)'
                        : item.status === 'REJECTED'
                          ? 'var(--rose)'
                          : item.severity === 'HIGH'
                            ? 'var(--rose)'
                            : 'var(--amber)';

                    return (
                      <button
                        key={item.id}
                        type="button"
                        aria-current={isSelected ? 'true' : undefined}
                        data-selected={isSelected || undefined}
                        onClick={() => {
                          setSelection({ kind: 'DECISION', id: item.id });
                          setDecisionNote('');
                        }}
                        className="row-item w-full text-left px-4 py-3 flex items-center justify-between gap-2 cursor-pointer"
                        style={{
                          borderBottom: '1px solid var(--border-hairline)',
                        }}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 mb-0.5">
                            <span className="text-[12.5px] font-medium truncate">
                              <span
                                className="tabular-nums"
                                style={{
                                  fontFamily: 'var(--font-mono)',
                                  color: isSelected ? 'var(--accent-text)' : 'var(--text-primary)',
                                }}
                              >
                                {item.unitCode}
                              </span>{' '}
                              <span style={{ color: 'var(--text-primary)' }}>· {item.title}</span>
                            </span>
                          </div>
                          <div
                            className="text-[11.5px] truncate"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            {DECISION_KIND_LABEL[item.kind]} ·{' '}
                            {item.status === 'PENDING' ? 'Pending sign-off' : item.status}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <span
                            className="text-[11px] font-medium px-1.5 py-0.5 rounded-[5px]"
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
                      </button>
                    );
                  })}
                </>
              )}
            </div>
          </aside>

          {/* RIGHT PANE: Dense Sign-Off Workbench */}
          <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5">
            <BlurCrossfade id={selectionKey} duration={140} blur={2} morph="none">
              {/* Case A: SME Rule Group Workbench */}
              {activeSmeGroup && (
                <div className="flex flex-col gap-4">
                  {(() => {
                    const pendingInGroup = activeSmeGroup.rules.filter(
                      (r) => r.status === 'PENDING',
                    );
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
                        <div
                          className="flex flex-col gap-3 pb-3.5"
                          style={{ borderBottom: '1px solid var(--border-hairline)' }}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-4">
                            <div>
                              <div className="flex flex-wrap items-center gap-2 mb-1">
                                <h2
                                  className="text-[16px] font-semibold tracking-[-0.022em]"
                                  style={{ color: 'var(--text-primary)' }}
                                >
                                  <span className="font-mono">{activeSmeGroup.unitId}</span> ·{' '}
                                  {activeSmeGroup.unitName}
                                </h2>
                                <span
                                  className="text-[11px] font-medium px-1.5 py-0.5 rounded-[5px]"
                                  style={{
                                    background: 'var(--bg-subtle)',
                                    border: '1px solid var(--border-hairline)',
                                    color: 'var(--text-secondary)',
                                  }}
                                >
                                  SME Rule Sign-Off
                                </span>
                                <span
                                  className="text-[11.5px] tabular-nums"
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
                              <p className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                                Extracted business rules require explicit human SME confirmation
                                before WP-00 baseline seal.
                              </p>
                            </div>

                            <button
                              type="button"
                              onClick={() => openInspector(activeSmeGroup.unitId, 'trace')}
                              className="btn-ghost h-7 px-2.5"
                            >
                              <ArrowUpRight size={13} />
                              <span>Inspect App</span>
                            </button>
                          </div>

                          <SegmentedProgressBar
                            ariaLabel={`${activeSmeGroup.unitId} rule sign-off progress`}
                            segments={segments}
                          />
                        </div>

                        {/* Unboxed Hairline Batch Selection Strip */}
                        <div
                          className="flex flex-wrap items-center justify-between gap-3 pb-3"
                          style={{
                            borderBottom: '1px solid var(--border-hairline)',
                          }}
                        >
                          <label className="inline-flex items-center gap-2.5 text-[12px] cursor-pointer select-none">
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
                            <HoldToConfirm
                              label={`Hold to Confirm (${activeCheckedRuleIds.length})`}
                              holdingLabel={`Confirming ${activeCheckedRuleIds.length}…`}
                              disabled={submitting}
                              onConfirm={() => handleBatchConfirmRules(activeSmeGroup)}
                            />
                          ) : (
                            <button type="button" disabled className="btn-primary h-7 px-3">
                              <CheckSquare size={13} weight="duotone" />
                              <span>Confirm Selected (0)</span>
                            </button>
                          )}
                        </div>
                      </>
                    );
                  })()}

                  {/* Hairline Rule Cards */}
                  <div className="flex flex-col gap-3">
                    {activeSmeGroup.rules.map((rule) => {
                      const isPending = rule.status === 'PENDING';
                      const isChecked = activeCheckedRuleIds.includes(rule.id);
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
                          className="rounded-[7px] overflow-hidden"
                          style={{
                            background: 'var(--bg-surface)',
                            border: isChecked
                              ? '1px solid var(--accent-border)'
                              : '1px solid var(--border-hairline)',
                          }}
                        >
                          {/* Rule Header Row (Approve / Reject ALWAYS visible) */}
                          <div
                            className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2"
                            style={{
                              background: isChecked ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                              borderBottom: '1px solid var(--border-hairline)',
                            }}
                          >
                            <div className="flex items-center gap-2.5">
                              <CheckboxField
                                ariaLabel={`Select rule ${rule.code}`}
                                disabled={!isPending || submitting}
                                checked={isChecked}
                                onCheckedChange={() =>
                                  toggleRuleChecked(activeSmeGroup.id, rule.id)
                                }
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

                            {isPending && !isRejecting && (
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={submitting}
                                  onClick={() => {
                                    setRejectingRuleId(rule.id);
                                    setRejectRuleNote('');
                                  }}
                                  className="btn-ghost h-7 px-2.5"
                                >
                                  <X size={12} />
                                  <span>Reject</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={submitting}
                                  onClick={() =>
                                    void handleConfirmSingleRule(activeSmeGroup, rule.id)
                                  }
                                  className="btn-secondary h-7 px-2.5"
                                >
                                  <Check size={12} weight="bold" color="var(--emerald-text)" />
                                  <span>Confirm</span>
                                </button>
                              </div>
                            )}
                          </div>

                          {/* Hairline Input / Logic / Output Table */}
                          <div className="grid grid-cols-1 md:grid-cols-3">
                            <div
                              className="px-3.5 py-2.5 border-b md:border-b-0 md:border-r min-w-0"
                              style={{ borderColor: 'var(--border-hairline)' }}
                            >
                              <div
                                className="text-[11px] font-medium mb-1"
                                style={{ color: 'var(--text-tertiary)' }}
                              >
                                Input
                              </div>
                              <p
                                className="text-[12.5px] leading-[1.5] [overflow-wrap:break-word]"
                                style={{ color: 'var(--text-primary)' }}
                              >
                                {renderSpecWithIdentifiers(rule.inputSpec)}
                              </p>
                            </div>

                            <div
                              className="px-3.5 py-2.5 border-b md:border-b-0 md:border-r min-w-0"
                              style={{ borderColor: 'var(--border-hairline)' }}
                            >
                              <div
                                className="text-[11px] font-medium mb-1"
                                style={{ color: 'var(--text-tertiary)' }}
                              >
                                Logic
                              </div>
                              <p
                                className="text-[12.5px] font-medium leading-[1.5] [overflow-wrap:break-word]"
                                style={{ color: 'var(--text-primary)' }}
                              >
                                {renderSpecWithIdentifiers(rule.logicSpec)}
                              </p>
                            </div>

                            <div className="px-3.5 py-2.5 min-w-0">
                              <div
                                className="text-[11px] font-medium mb-1"
                                style={{ color: 'var(--text-tertiary)' }}
                              >
                                Output
                              </div>
                              <p
                                className="text-[12.5px] leading-[1.5] [overflow-wrap:break-word]"
                                style={{ color: 'var(--text-primary)' }}
                              >
                                {renderSpecWithIdentifiers(rule.outputSpec)}
                              </p>
                            </div>
                          </div>

                          {/* Source Snippet & Interactive AI Spec Diff Disclosure */}
                          <div
                            className="px-3.5 py-2 space-y-1.5"
                            style={{ borderTop: '1px solid var(--border-hairline)' }}
                          >
                            {isPending && (
                              <CollapsiblePanel
                                trigger={
                                  <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium">
                                    <ShieldCheck size={13} />
                                    <span>Review AI Spec Wording Diff (InlineDiff)</span>
                                  </span>
                                }
                              >
                                <div className="mt-2">
                                  <InlineDiff
                                    label={`AI extracted spec · ${rule.code}`}
                                    original={rule.logicSpec}
                                    suggested={`${rule.logicSpec} -> ${rule.outputSpec}`}
                                  />
                                </div>
                              </CollapsiblePanel>
                            )}
                            <CollapsiblePanel
                              trigger={
                                <span className="inline-flex items-center gap-1.5 font-mono text-[11.5px]">
                                  <FileCode size={13} />
                                  <span>{rule.sourceRef}</span>
                                </span>
                              }
                            >
                              <pre
                                className="mt-2 rounded-[7px] p-3 font-mono text-[11.5px] leading-[1.6] overflow-x-auto"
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

                          {/* Reject Rationale Input Bar (28px control height + explicit label + hairline border) */}
                          {isPending && isRejecting && (
                            <div
                              className="px-3.5 py-2.5 space-y-2"
                              style={{
                                borderTop: '1px solid var(--border-hairline)',
                                background: 'var(--bg-subtle)',
                              }}
                            >
                              <label
                                htmlFor={`${rejectInputId}-${rule.id}`}
                                className="block text-[11px] font-medium"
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
                                  onChange={(e) => setRejectRuleNote(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' && rejectRuleNote.trim().length > 0 && !submitting) {
                                      e.preventDefault();
                                      void handleRejectSingleRule(activeSmeGroup, rule);
                                    } else if (e.key === 'Escape') {
                                      e.preventDefault();
                                      setRejectingRuleId(null);
                                      setRejectRuleNote('');
                                    }
                                  }}
                                  placeholder="Explain why extracted rule diverges from production logic..."
                                  className="flex-1 min-w-[220px] h-8 rounded-[6px] px-2.5 text-[12.5px]"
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
                                    setRejectRuleNote('');
                                  }}
                                  className="btn-ghost h-7 px-2.5"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  disabled={submitting || rejectRuleNote.trim().length === 0}
                                  onClick={() => void handleRejectSingleRule(activeSmeGroup, rule)}
                                  className="btn-danger-compact h-7 px-2.5"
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
                <div className="flex flex-col gap-4">
                  <div
                    className="flex flex-wrap items-start justify-between gap-4 pb-3.5"
                    style={{ borderBottom: '1px solid var(--border-hairline)' }}
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2 mb-1">
                        <h2
                          className="text-[16px] font-semibold tracking-[-0.022em]"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          <span className="font-mono">{activeDecision.unitCode}</span> ·{' '}
                          {activeDecision.title}
                        </h2>
                        <span
                          className="inline-flex items-center rounded-[5px] px-1.5 py-0.5 text-[11px] font-medium"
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
                          {activeDecision.severity === 'HIGH'
                            ? 'High Risk'
                            : activeDecision.severity}
                        </span>
                        <span className="text-[11.5px]" style={{ color: 'var(--text-tertiary)' }}>
                          {DECISION_KIND_LABEL[activeDecision.kind]} ·{' '}
                          <span className="font-mono">{activeDecision.createdAt}</span>
                        </span>
                      </div>
                      <p className="text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
                        {activeDecision.detailText}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        openInspector(
                          activeDecision.unitId,
                          activeDecision.kind === 'UNREGISTERED_DB' ? 'deps' : 'trace',
                        )
                      }
                      className="btn-ghost h-7 px-2.5"
                    >
                      <ArrowUpRight size={13} />
                      <span>Inspect App</span>
                    </button>
                  </div>

                  {/* Hairline Evidence Table */}
                  <div
                    className="rounded-[7px] overflow-hidden"
                    style={{
                      border: '1px solid var(--border-hairline)',
                      background: 'var(--bg-surface)',
                    }}
                  >
                    <div
                      className="grid items-center px-3.5 py-2 text-[11px] font-medium"
                      style={{
                        gridTemplateColumns: '180px minmax(0, 1fr)',
                        background: 'var(--bg-subtle)',
                        borderBottom: '1px solid var(--border-hairline)',
                        color: 'var(--text-tertiary)',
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
                          className="grid items-center px-3.5 py-2.5 text-[12px]"
                          style={{
                            gridTemplateColumns: '180px minmax(0, 1fr)',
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
                      className="rounded-[7px] p-3.5 space-y-2.5"
                      style={{
                        background: 'var(--bg-subtle)',
                        border: '1px solid var(--border-hairline)',
                      }}
                    >
                      <label
                        htmlFor={decisionInputId}
                        className="block text-[11px] font-medium"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        Approval / rejection note (optional)
                      </label>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          id={decisionInputId}
                          type="text"
                          value={decisionNote}
                          onChange={(e) => setDecisionNote(e.target.value)}
                          placeholder="Add audit note or Jira reference..."
                          className="flex-1 min-w-[220px] h-7 rounded-[5px] px-2.5 text-[12px]"
                          style={{
                            background: 'var(--bg-canvas)',
                            border: '1px solid var(--border-hairline)',
                            color: 'var(--text-primary)',
                          }}
                        />
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => void handleResolveDecision(activeDecision, 'REJECTED')}
                          className="btn-secondary h-7 px-3"
                        >
                          <X size={12} />
                          <span>Reject</span>
                        </button>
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
                      className="rounded-[7px] px-3.5 py-2.5 flex items-center justify-between text-[12px]"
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
                      {activeDecision.jiraKey && (
                        <span className="font-mono text-[11px]">{activeDecision.jiraKey}</span>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Case C: Approval Gates Ledger View (keeps ApprovalGates widget intact) */}
              {activeSelection.kind === 'GATES_LEDGER' && (
                <div className="flex flex-col gap-5">
                  <ApprovalGates
                    title="Approval Gates"
                    live
                    gates={approvalGates}
                    onDecide={(id, decision, value) => {
                      const resolvedNote = value?.trim() || undefined;
                      void resolveDecisionItem(
                        id,
                        decision === 'rejected' ? 'REJECTED' : 'APPROVED',
                        resolvedNote,
                      );
                    }}
                  />

                  <div
                    className="rounded-[7px] overflow-hidden"
                    style={{
                      border: '1px solid var(--border-hairline)',
                      background: 'var(--bg-surface)',
                    }}
                  >
                    <div
                      className="px-3.5 py-2 text-[11px] font-medium"
                      style={{
                        background: 'var(--bg-subtle)',
                        borderBottom: '1px solid var(--border-hairline)',
                        color: 'var(--text-tertiary)',
                      }}
                    >
                      Related Applications
                    </div>
                    {decisionQueue.map((item, idx) => {
                      const isLast = idx === decisionQueue.length - 1;
                      return (
                        <div
                          key={item.id}
                          className="row-item flex items-center justify-between gap-3 px-3.5 py-2.5 text-[12.5px]"
                          style={{
                            borderBottom: isLast ? 'none' : '1px solid var(--border-hairline)',
                          }}
                        >
                          <div className="min-w-0 flex items-center gap-2">
                            <span
                              className="font-mono text-[12px] font-semibold shrink-0"
                              style={{ color: 'var(--text-primary)' }}
                            >
                              {item.unitCode}
                            </span>
                            <span className="truncate" style={{ color: 'var(--text-secondary)' }}>
                              {item.title}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              openInspector(
                                item.unitId,
                                item.kind === 'UNREGISTERED_DB' ? 'deps' : 'trace',
                              )
                            }
                            className="btn-ghost h-7 px-2.5 shrink-0"
                          >
                            <span>Inspect</span>
                            <ArrowUpRight size={12} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </BlurCrossfade>
          </div>
        </div>
      ) : (
        /* Rules & Releases Tab: Compact Hairline Tables & Rows */
        <div
          id={`${tabIdPrefix}-panel-standards`}
          role="tabpanel"
          aria-labelledby={`${tabIdPrefix}-tab-standards`}
          className="mt-4 flex-1 space-y-6"
        >
          {/* Section 1: agent-kit Releases Hairline Table */}
          <section className="space-y-2.5" aria-label="agent-kit releases">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <h2
                  className="text-[13.5px] font-semibold tracking-[-0.02em]"
                  style={{ color: 'var(--text-primary)' }}
                >
                  agent-kit Releases
                </h2>
                <span className="text-[11.5px]" style={{ color: 'var(--text-tertiary)' }}>
                  {PROGRAM_TOTALS.totalApps} portfolio apps tracked
                </span>
              </div>
              <CopyButton
                text="pnpm dlx @factory/agent-kit@2.4.1 sync --registry artifactory"
                label="Copy sync CLI"
                size="sm"
                onCopied={() => notifyCopied('agent-kit sync command')}
              />
            </div>

            <div
              className="rounded-[8px] overflow-x-auto"
              style={{
                border: '1px solid var(--border-hairline)',
                background: 'var(--bg-surface)',
              }}
            >
              <div className="min-w-[660px]">
              <div
                className="grid items-center gap-3 px-3.5 py-2 text-[11px] font-medium"
                style={{
                  gridTemplateColumns: '96px 104px 116px 104px minmax(0, 1fr)',
                  background: 'var(--bg-subtle)',
                  borderBottom: '1px solid var(--border-hairline)',
                  color: 'var(--text-tertiary)',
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
                    className="row-item grid items-center gap-3 px-3.5 py-2.5 text-[12.5px]"
                    style={{
                      gridTemplateColumns: '96px 104px 116px 104px minmax(0, 1fr)',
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
                        className="inline-flex items-center rounded-[5px] px-1.5 py-0.5 text-[11px] font-medium"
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
                      className="truncate text-[12px]"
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
          <section className="space-y-2.5" aria-label="Verification rules">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2
                className="text-[13.5px] font-semibold tracking-[-0.02em]"
                style={{ color: 'var(--text-primary)' }}
              >
                Verification Rules
              </h2>
              <SegmentedControl<RuleLayerFilter>
                aria-label="Filter rules by layer"
                variant="tray"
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
              initialSorting={[{ id: 'intercepts30d', desc: true }]}
              density="dense"
            />
          </section>

          {/* Section 3: Review Bots Hairline Rows */}
          <section className="space-y-2.5" aria-label="Review Bots">
            <h2
              className="text-[13.5px] font-semibold tracking-[-0.02em]"
              style={{ color: 'var(--text-primary)' }}
            >
              Review Bots
            </h2>
            <div
              className="rounded-[8px] overflow-x-auto"
              style={{
                border: '1px solid var(--border-hairline)',
                background: 'var(--bg-surface)',
              }}
            >
              <div className="min-w-[640px]">
              <div
                className="grid items-center gap-3 px-3.5 py-2 text-[11px] font-medium"
                style={{
                  gridTemplateColumns: '200px 116px minmax(0, 1fr) 150px',
                  background: 'var(--bg-subtle)',
                  borderBottom: '1px solid var(--border-hairline)',
                  color: 'var(--text-tertiary)',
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
                    className="row-item grid items-center gap-3 px-3.5 py-2.5 text-[12.5px]"
                    style={{
                      gridTemplateColumns: '200px 116px minmax(0, 1fr) 150px',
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
                        className="inline-flex items-center rounded-[5px] px-1.5 py-0.5 text-[11px] font-medium"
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
                      className="truncate text-[12px]"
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

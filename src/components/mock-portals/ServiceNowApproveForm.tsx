import { useEffect, useState } from 'react';
import { CheckCircle, MagnifyingGlass, SpinnerGap, WarningCircle } from '@phosphor-icons/react';

interface ApprovalItem {
  approvalId: string;
  receipt: string;
  appId: string;
  ciName: string;
  environmentId: string;
  shortDescription: string;
  riskLevel: 'low' | 'moderate' | 'high';
  changeType: 'standard' | 'normal' | 'emergency';
  changeWindowStart: string;
  changeWindowEnd: string;
  requestedBy: string;
  status: 'requested' | 'approved' | 'rejected';
  decisionReceipt?: string;
}

interface ServiceNowApproveFormProps {
  onSubmitted?: () => void;
}

const CAB_CHECKLIST_ITEMS = [
  { id: 'risk_reviewed', label: 'Change risk & blast-radius assessment reviewed' },
  { id: 'window_verified', label: 'Maintenance window freeze-calendar conflict verified' },
  { id: 'rollback_ready', label: 'Automated rollback & runbook verified' },
] as const;

export function ServiceNowApproveForm({ onSubmitted }: ServiceNowApproveFormProps) {
  const [statusFilter, setStatusFilter] = useState<'requested' | 'all' | 'approved' | 'rejected'>(
    'requested',
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [items, setItems] = useState<ApprovalItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedReceipt, setSelectedReceipt] = useState<string>('');
  const [refreshTick, setRefreshTick] = useState(0);

  const [decision, setDecision] = useState<'approve' | 'reject'>('approve');
  const [approverId, setApproverId] = useState('cab.lead@corp.internal');
  const [cabChecklist, setCabChecklist] = useState<string[]>([]);
  const [comment, setComment] = useState('');
  const [mfaAck, setMfaAck] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<{
    decisionReceipt: string;
    targetReceipt: string;
    status: string;
  } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      void fetch(
        `/api/mock-portals/servicenow/approvals?status=${encodeURIComponent(statusFilter)}&q=${encodeURIComponent(searchQuery.trim())}`,
        { signal: controller.signal },
      )
        .then((r) => r.json())
        .then((data: { items?: ApprovalItem[] }) => {
          const list = data.items ?? [];
          setItems(list);
          setSelectedReceipt((curr) =>
            curr && list.some((i) => i.receipt === curr) ? curr : (list[0]?.receipt ?? ''),
          );
          setLoading(false);
        })
        .catch(() => setLoading(false));
    }, 80);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [statusFilter, searchQuery, refreshTick]);

  const selectedItem = items.find((i) => i.receipt === selectedReceipt) ?? null;

  const toggleChecklist = (id: string) => {
    setCabChecklist((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedItem) {
      setFormError('Select a pending RITM from the approval queue first');
      return;
    }
    setFormError(null);
    setFieldErrors({});
    setConfirmation(null);
    setSubmitting(true);

    try {
      const res = await fetch(
        `/api/mock-portals/servicenow/approvals/${encodeURIComponent(selectedItem.receipt)}/decide`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            decision,
            approverId,
            cabChecklist,
            comment,
            mfaAck,
          }),
        },
      );
      const data = (await res.json()) as {
        decisionReceipt?: string;
        targetReceipt?: string;
        status?: string;
        error?: string;
        fieldErrors?: Record<string, string>;
      };

      if (!res.ok) {
        setFormError(data.error ?? `HTTP ${res.status}`);
        setFieldErrors(data.fieldErrors ?? {});
      } else if (data.decisionReceipt) {
        setConfirmation({
          decisionReceipt: data.decisionReceipt,
          targetReceipt: data.targetReceipt ?? selectedItem.receipt,
          status: data.status ?? decision,
        });
        setRefreshTick((t) => t + 1);
        onSubmitted?.();
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      data-portal="servicenow-approve"
      className="grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-5"
    >
      {/* Left Queue: Pending ServiceNow CAB Approvals */}
      <aside
        className="rounded-[8px] p-4 flex flex-col gap-3 self-start"
        style={{
          background: 'var(--bg-surface)',
          border: '1px solid var(--border-hairline)',
        }}
      >
        <div className="flex items-center justify-between">
          <span
            className="px-2 py-0.5 rounded-[4px] text-[10.5px] font-mono font-semibold"
            style={{ background: '#1e3a2f', color: '#6ee7b7' }}
          >
            ServiceNow My Approvals
          </span>
          <span className="text-[11px] font-mono" style={{ color: 'var(--text-tertiary)' }}>
            {items.length} items
          </span>
        </div>

        <div className="flex flex-col gap-2">
          <div className="relative">
            <input
              type="text"
              name="approval_search"
              aria-label="Filter ServiceNow approvals"
              data-testid="sn-appr-search"
              placeholder="Search RITM, APP-012..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full h-8 pl-3 pr-8 rounded-[6px] text-[12px]"
              style={{
                background: 'var(--bg-canvas)',
                border: '1px solid var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            />
            <span
              className="absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              style={{ color: 'var(--text-tertiary)' }}
            >
              {loading ? (
                <span className="inline-flex animate-spin">
                  <SpinnerGap size={13} />
                </span>
              ) : (
                <MagnifyingGlass size={13} />
              )}
            </span>
          </div>

          <select
            name="approval_status_filter"
            aria-label="Approval status filter"
            data-testid="sn-appr-status-filter"
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as 'requested' | 'all' | 'approved' | 'rejected')
            }
            className="h-7 px-2 rounded-[5px] text-[11.5px]"
            style={{
              background: 'var(--bg-canvas)',
              border: '1px solid var(--border-hairline)',
              color: 'var(--text-secondary)',
            }}
          >
            <option value="requested">Pending (Requested)</option>
            <option value="all">All Approvals</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
          </select>
        </div>

        <div
          role="listbox"
          aria-label="ServiceNow approval queue"
          data-testid="sn-appr-queue"
          className="flex flex-col gap-1.5 max-h-96 overflow-y-auto"
        >
          {items.length === 0 ? (
            <div className="text-[12px] py-4 text-center" style={{ color: 'var(--text-tertiary)' }}>
              No approval items match filter.
            </div>
          ) : (
            items.map((item) => {
              const active = item.receipt === selectedReceipt;
              return (
                <button
                  key={item.receipt}
                  type="button"
                  role="option"
                  aria-selected={active}
                  data-testid={`sn-appr-item-${item.receipt}`}
                  onClick={() => setSelectedReceipt(item.receipt)}
                  className="text-left p-2.5 rounded-[6px] cursor-pointer flex flex-col gap-1"
                  style={{
                    background: active ? 'var(--accent-soft)' : 'var(--bg-canvas)',
                    border: active
                      ? '1px solid var(--accent-border)'
                      : '1px solid var(--border-hairline)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2 text-[12px]">
                    <span
                      className="font-mono font-semibold"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {item.receipt}
                    </span>
                    <span
                      className="text-[10px] font-mono px-1.5 py-0.5 rounded-[4px]"
                      style={{
                        background:
                          item.status === 'approved'
                            ? 'var(--emerald-soft)'
                            : item.status === 'rejected'
                              ? 'var(--rose-soft)'
                              : 'var(--amber-soft)',
                        color:
                          item.status === 'approved'
                            ? 'var(--emerald-text)'
                            : item.status === 'rejected'
                              ? 'var(--rose-text)'
                              : 'var(--amber-text)',
                      }}
                    >
                      {item.status}
                    </span>
                  </div>
                  <div
                    className="text-[11.5px] truncate"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {item.appId} · {item.shortDescription}
                  </div>
                  <div
                    className="text-[10.5px] font-mono"
                    style={{ color: 'var(--text-tertiary)' }}
                  >
                    {item.environmentId} · risk:{item.riskLevel}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Right Pane: Approval Decision Form */}
      <form
        onSubmit={handleSubmit}
        noValidate
        className="rounded-[8px] p-5 flex flex-col gap-4"
        style={{
          background: 'var(--bg-surface)',
          border: '1px solid var(--border-hairline)',
        }}
      >
        <div
          className="flex flex-wrap items-center justify-between gap-2 pb-3"
          style={{ borderBottom: '1px solid var(--border-hairline)' }}
        >
          <div>
            <h2 className="text-[15px] font-semibold" style={{ color: 'var(--text-primary)' }}>
              ServiceNow CAB / Change Approval Workbench
            </h2>
            <p className="text-[11.5px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
              Review requested RITM change window, verify CAB governance checklist, and submit
              approval decision.
            </p>
          </div>
          {selectedItem && (
            <span
              data-testid="sn-appr-selected-receipt"
              className="px-2.5 py-1 rounded-[5px] text-[12px] font-mono font-semibold"
              style={{
                background: 'var(--bg-subtle)',
                border: '1px solid var(--border-hairline)',
                color: 'var(--accent-text)',
              }}
            >
              {selectedItem.receipt}
            </span>
          )}
        </div>

        {confirmation && (
          <div
            role="status"
            className="request-confirmation-banner px-3.5 py-3 rounded-[6px] flex flex-wrap items-center justify-between gap-2"
            style={{
              background: 'var(--emerald-soft)',
              border: '1px solid rgba(52, 211, 153, 0.35)',
              color: 'var(--emerald-text)',
            }}
          >
            <div className="flex items-center gap-2 text-[12.5px]">
              <CheckCircle size={16} weight="fill" />
              <span>
                Decision recorded for{' '}
                <strong className="font-mono">{confirmation.targetReceipt}</strong> · Receipt:{' '}
                <strong className="request-id font-mono" data-testid="sn-appr-receipt-id">
                  {confirmation.decisionReceipt}
                </strong>
              </span>
            </div>
            <span className="text-[11px] font-mono uppercase">{confirmation.status}</span>
          </div>
        )}

        {formError && (
          <div
            role="alert"
            className="px-3.5 py-2.5 rounded-[6px] flex items-center gap-2 text-[12px]"
            style={{
              background: 'var(--rose-soft)',
              border: '1px solid rgba(248, 113, 113, 0.35)',
              color: 'var(--rose-text)',
            }}
          >
            <WarningCircle size={15} weight="fill" />
            <span>{formError}</span>
          </div>
        )}

        {selectedItem ? (
          <dl
            className="grid grid-cols-2 md:grid-cols-3 gap-3 p-3.5 rounded-[6px] text-[12px]"
            style={{
              background: 'var(--bg-subtle)',
              border: '1px solid var(--border-hairline)',
            }}
          >
            <div>
              <dt className="text-[10.5px]" style={{ color: 'var(--text-tertiary)' }}>
                Application / CI
              </dt>
              <dd className="font-mono mt-0.5" style={{ color: 'var(--text-primary)' }}>
                {selectedItem.appId} ({selectedItem.ciName})
              </dd>
            </div>
            <div>
              <dt className="text-[10.5px]" style={{ color: 'var(--text-tertiary)' }}>
                Environment / Change Type
              </dt>
              <dd className="font-mono mt-0.5" style={{ color: 'var(--text-primary)' }}>
                {selectedItem.environmentId} · {selectedItem.changeType}
              </dd>
            </div>
            <div>
              <dt className="text-[10.5px]" style={{ color: 'var(--text-tertiary)' }}>
                Window
              </dt>
              <dd className="font-mono mt-0.5 text-[11px]" style={{ color: 'var(--text-primary)' }}>
                {selectedItem.changeWindowStart} → {selectedItem.changeWindowEnd}
              </dd>
            </div>
          </dl>
        ) : (
          <div className="text-[12px] py-3" style={{ color: 'var(--text-tertiary)' }}>
            Select a pending approval item from the left queue.
          </div>
        )}

        {/* Decision Radio + Approver ID */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
          <fieldset className="flex flex-col gap-1.5">
            <legend
              className="text-[11.5px] font-medium mb-1"
              style={{ color: 'var(--text-secondary)' }}
            >
              Approval Decision *
            </legend>
            <div className="flex items-center gap-4">
              {(['approve', 'reject'] as const).map((dec) => (
                <label
                  key={dec}
                  className="inline-flex items-center gap-1.5 text-[12.5px] cursor-pointer capitalize"
                  style={{ color: 'var(--text-primary)' }}
                >
                  <input
                    type="radio"
                    name="sn_decision"
                    value={dec}
                    checked={decision === dec}
                    onChange={() => setDecision(dec)}
                  />
                  <span>{dec}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <div className="flex flex-col gap-1">
            <label
              htmlFor="sn-approver-id"
              className="text-[11.5px] font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              CAB Approver Corporate ID *
            </label>
            <input
              id="sn-approver-id"
              name="approver_id"
              type="text"
              data-testid="sn-approver-id"
              value={approverId}
              onChange={(e) => setApproverId(e.target.value)}
              className="h-8 px-3 rounded-[6px] text-[12.5px] font-mono"
              style={{
                background: 'var(--bg-canvas)',
                border: `1px solid ${fieldErrors.approverId ? 'var(--rose)' : 'var(--border-strong)'}`,
                color: 'var(--text-primary)',
              }}
            />
          </div>
        </div>

        {/* CAB Governance Checklist */}
        <fieldset className="flex flex-col gap-1.5">
          <legend
            className="text-[11.5px] font-medium mb-1"
            style={{ color: 'var(--text-secondary)' }}
          >
            CAB Governance Verification Checklist (Select at least 2 to approve) *
          </legend>
          <div className="flex flex-col gap-1.5">
            {CAB_CHECKLIST_ITEMS.map((item) => (
              <label
                key={item.id}
                className="inline-flex items-center gap-2 text-[12px] cursor-pointer"
                style={{ color: 'var(--text-primary)' }}
              >
                <input
                  type="checkbox"
                  name="cab_checklist"
                  value={item.id}
                  checked={cabChecklist.includes(item.id)}
                  onChange={() => toggleChecklist(item.id)}
                />
                <span>{item.label}</span>
              </label>
            ))}
          </div>
          {fieldErrors.cabChecklist && (
            <span className="text-[11px]" style={{ color: 'var(--rose-text)' }}>
              {fieldErrors.cabChecklist}
            </span>
          )}
        </fieldset>

        {/* Approval Comment */}
        <div className="flex flex-col gap-1">
          <label
            htmlFor="sn-appr-comment"
            className="text-[11.5px] font-medium"
            style={{ color: 'var(--text-secondary)' }}
          >
            Approval Rationale / Audit Notes (min 10 chars) *
          </label>
          <textarea
            id="sn-appr-comment"
            name="approval_comment"
            rows={3}
            data-testid="sn-appr-comment"
            placeholder="CAB reviewed blast radius, rollback plan, and approved for Wave W0 maintenance window…"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            className="p-2.5 rounded-[6px] text-[12.5px]"
            style={{
              background: 'var(--bg-canvas)',
              border: `1px solid ${fieldErrors.comment ? 'var(--rose)' : 'var(--border-strong)'}`,
              color: 'var(--text-primary)',
            }}
          />
          {fieldErrors.comment && (
            <span className="text-[11px]" style={{ color: 'var(--rose-text)' }}>
              {fieldErrors.comment}
            </span>
          )}
        </div>

        {/* MFA / Governance Attestation */}
        <div className="flex flex-col gap-1">
          <label
            className="inline-flex items-center gap-2 text-[12px] cursor-pointer"
            style={{ color: 'var(--text-primary)' }}
          >
            <input
              type="checkbox"
              name="mfa_ack"
              data-testid="sn-appr-mfa-ack"
              checked={mfaAck}
              onChange={(e) => setMfaAck(e.target.checked)}
            />
            <span>I confirm SSO/MFA identity and CAB change approval authority *</span>
          </label>
          {fieldErrors.mfaAck && (
            <span className="text-[11px]" style={{ color: 'var(--rose-text)' }}>
              {fieldErrors.mfaAck}
            </span>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 pt-2">
          <button
            type="submit"
            disabled={submitting || !selectedItem || selectedItem.status !== 'requested'}
            data-testid="sn-appr-submit-btn"
            className="btn-primary h-8 px-4 text-[12.5px]"
          >
            {submitting
              ? 'Recording CAB Decision…'
              : decision === 'approve'
                ? 'Approve Change Request'
                : 'Reject Change Request'}
          </button>
        </div>
      </form>
    </div>
  );
}

import { useEffect, useState } from 'react';
import { CheckCircle, MagnifyingGlass, WarningCircle, X } from '@phosphor-icons/react';
import { ServiceNowNavbar } from './ServiceNowMockForm';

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
  const [refreshTick, setRefreshTick] = useState(0);

  // Modal state triggered by clicking Approve / Reject on a .sp-approval card
  const [modalTarget, setModalTarget] = useState<{
    item: ApprovalItem;
    decision: 'approve' | 'reject';
  } | null>(null);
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
          setItems(data.items ?? []);
          setLoading(false);
        })
        .catch(() => setLoading(false));
    }, 80);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [statusFilter, searchQuery, refreshTick]);

  const openModal = (item: ApprovalItem, decision: 'approve' | 'reject') => {
    setModalTarget({ item, decision });
    setFieldErrors({});
    setFormError(null);
    setCabChecklist([]);
    setComment('');
    setMfaAck(false);
  };

  const toggleChecklist = (id: string) => {
    setCabChecklist((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleConfirmDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modalTarget) return;
    setFormError(null);
    setFieldErrors({});
    setSubmitting(true);

    try {
      const res = await fetch(
        `/api/mock-portals/servicenow/approvals/${encodeURIComponent(modalTarget.item.receipt)}/decide`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            decision: modalTarget.decision,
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
          targetReceipt: data.targetReceipt ?? modalTarget.item.receipt,
          status: data.status ?? modalTarget.decision,
        });
        setModalTarget(null);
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
      style={{
        minHeight: '100vh',
        background: '#f5f7fa',
        color: '#1f2933',
        fontFamily: 'Lato, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      }}
    >
      <ServiceNowNavbar active="approvals" />

      <div style={{ background: '#ffffff', borderBottom: '1px solid #e2e8f0' }}>
        <div
          className="max-w-[1040px] mx-auto px-5 py-2.5 text-[12.5px]"
          style={{ color: '#52606d' }}
        >
          Home <span className="mx-1.5">/</span> <strong style={{ color: '#1f2933' }}>My Approvals</strong>
        </div>
      </div>

      <main className="max-w-[1040px] mx-auto px-5 py-6 flex flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-[22px] font-bold m-0" style={{ color: '#102a43' }}>
              My Approvals
            </h1>
            <p className="text-[13px] mt-0.5 mb-0" style={{ color: '#52606d' }}>
              Pending ServiceNow Requested Items and CAB Change Approvals
            </p>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <input
                type="text"
                aria-label="Filter approvals"
                placeholder="Search RITM or App ID…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="h-[34px] pl-3 pr-8 rounded-[4px] text-[13px]"
                style={{ background: '#ffffff', border: '1px solid #cbd2d9', color: '#1f2933' }}
              />
              <span
                className="absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                style={{ color: '#616e7c' }}
              >
                <MagnifyingGlass size={14} />
              </span>
            </div>

            <div className="inline-flex rounded-[4px] overflow-hidden" style={{ border: '1px solid #cbd2d9' }}>
              {(['requested', 'approved', 'rejected', 'all'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className="px-3 h-[34px] text-[12.5px] capitalize cursor-pointer"
                  style={{
                    background: statusFilter === st ? '#293e40' : '#ffffff',
                    color: statusFilter === st ? '#ffffff' : '#334e68',
                    border: 'none',
                  }}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>
        </div>

        {confirmation && (
          <div
            role="status"
            className="request-confirmation-banner px-4 py-3 rounded-[4px] flex flex-wrap items-center justify-between gap-2"
            style={{ background: '#edf7ed', border: '1px solid #81c784', color: '#1b5e20' }}
          >
            <div className="flex items-center gap-2 text-[13px]">
              <CheckCircle size={18} weight="fill" />
              <span>
                Approval decision recorded for <strong className="font-mono">{confirmation.targetReceipt}</strong> ·
                Receipt: <strong className="request-id font-mono">{confirmation.decisionReceipt}</strong>
              </span>
            </div>
            <span className="text-[12px] font-mono uppercase">{confirmation.status}</span>
          </div>
        )}

        {loading ? (
          <div className="text-[13px] py-8 text-center" style={{ color: '#616e7c' }}>
            Loading approval records…
          </div>
        ) : items.length === 0 ? (
          <div
            className="rounded-[6px] p-8 text-center text-[13px]"
            style={{ background: '#ffffff', border: '1px solid #d9e2ec', color: '#616e7c' }}
          >
            No approval records found in this state.
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {items.map((item) => (
              <div
                key={item.receipt}
                id={`approval_task_${item.approvalId}`}
                className="sp-approval panel panel-default rounded-[6px] overflow-hidden"
                style={{
                  background: '#ffffff',
                  border: '1px solid #d9e2ec',
                  boxShadow: '0 1px 3px rgba(16,42,67,0.05)',
                }}
              >
                <div
                  className="panel-heading px-5 py-3 flex flex-wrap items-center justify-between gap-2"
                  style={{ background: '#fbfcfd', borderBottom: '1px solid #e2e8f0' }}
                >
                  <div className="flex items-center gap-3">
                    <h3 className="panel-title text-[15px] font-bold m-0 font-mono" style={{ color: '#1b7ae0' }}>
                      {item.receipt}
                    </h3>
                    <span className="text-[13px] font-medium" style={{ color: '#1f2933' }}>
                      {item.shortDescription}
                    </span>
                  </div>
                  <span
                    className={`state-badge ${item.status} px-2.5 py-0.5 rounded-[12px] text-[11.5px] font-semibold capitalize`}
                    style={{
                      background:
                        item.status === 'approved'
                          ? '#e6f4ea'
                          : item.status === 'rejected'
                            ? '#fdecea'
                            : '#fff8e1',
                      color:
                        item.status === 'approved'
                          ? '#1e4620'
                          : item.status === 'rejected'
                            ? '#9b1c1c'
                            : '#92400e',
                    }}
                  >
                    {item.status}
                  </span>
                </div>

                <div className="panel-body px-5 py-4 grid grid-cols-2 md:grid-cols-4 gap-4 text-[12.5px]">
                  <div>
                    <div style={{ color: '#616e7c' }}>Configuration Item</div>
                    <div className="font-semibold mt-0.5">
                      {item.appId} · {item.ciName}
                    </div>
                  </div>
                  <div>
                    <div style={{ color: '#616e7c' }}>Environment / Type</div>
                    <div className="font-mono mt-0.5">
                      {item.environmentId} ({item.changeType})
                    </div>
                  </div>
                  <div>
                    <div style={{ color: '#616e7c' }}>Planned Window</div>
                    <div className="font-mono text-[11.5px] mt-0.5">
                      {item.changeWindowStart} → {item.changeWindowEnd}
                    </div>
                  </div>
                  <div>
                    <div style={{ color: '#616e7c' }}>Risk / Requested By</div>
                    <div className="mt-0.5 capitalize">
                      {item.riskLevel} · {item.requestedBy}
                    </div>
                  </div>
                </div>

                {item.status === 'requested' && (
                  <div
                    className="panel-footer px-5 py-3 flex items-center justify-end gap-2.5"
                    style={{ background: '#f8fafc', borderTop: '1px solid #e2e8f0' }}
                  >
                    <button
                      type="button"
                      name="reject"
                      id={`reject_button_${item.approvalId}`}
                      onClick={() => openModal(item, 'reject')}
                      className="btn btn-default h-[34px] px-4 rounded-[4px] text-[13px] font-medium cursor-pointer"
                      style={{ background: '#ffffff', border: '1px solid #cbd2d9', color: '#9b1c1c' }}
                    >
                      Reject
                    </button>
                    <button
                      type="button"
                      name="approve"
                      id={`approve_button_${item.approvalId}`}
                      onClick={() => openModal(item, 'approve')}
                      className="btn btn-primary h-[34px] px-4 rounded-[4px] text-[13px] font-semibold cursor-pointer"
                      style={{ background: '#278efc', border: '1px solid #1b7ae0', color: '#ffffff' }}
                    >
                      Approve
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </main>

      {/* Authentic ServiceNow spModal Approval Confirmation Dialog */}
      {modalTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: 'rgba(16, 42, 67, 0.45)' }}
        >
          <form
            role="dialog"
            aria-modal="true"
            aria-labelledby="sn-spmodal-title"
            onSubmit={handleConfirmDecision}
            noValidate
            className="modal-dialog w-full max-w-[540px] rounded-[6px] overflow-hidden"
            style={{ background: '#ffffff', boxShadow: '0 20px 50px rgba(0,0,0,0.25)' }}
          >
            <div
              className="px-5 py-3.5 flex items-center justify-between"
              style={{ borderBottom: '1px solid #e2e8f0' }}
            >
              <h2 id="sn-spmodal-title" className="text-[16px] font-bold m-0" style={{ color: '#102a43' }}>
                {modalTarget.decision === 'approve' ? 'Approve' : 'Reject'} {modalTarget.item.receipt}
              </h2>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setModalTarget(null)}
                className="cursor-pointer p-1"
                style={{ color: '#616e7c', background: 'transparent', border: 'none' }}
              >
                <X size={16} />
              </button>
            </div>

            <div className="px-5 py-4 flex flex-col gap-3.5 text-[13px]">
              {formError && (
                <div
                  role="alert"
                  className="px-3 py-2 rounded-[4px] flex items-center gap-2 text-[12.5px]"
                  style={{ background: '#fdecea', border: '1px solid #f5c6cb', color: '#9b1c1c' }}
                >
                  <WarningCircle size={15} weight="fill" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="flex flex-col gap-1">
                <label htmlFor="sp_modal_approver" className="font-semibold" style={{ color: '#293e40' }}>
                  Approver Corporate ID
                </label>
                <input
                  id="sp_modal_approver"
                  name="approver_id"
                  type="text"
                  value={approverId}
                  onChange={(e) => setApproverId(e.target.value)}
                  className="h-[34px] px-2.5 rounded-[4px] font-mono text-[12.5px]"
                  style={{ border: '1px solid #cbd2d9', background: '#fff' }}
                />
              </div>

              <fieldset className="flex flex-col gap-1.5">
                <legend className="font-semibold mb-1" style={{ color: '#293e40' }}>
                  CAB Governance Checklist (select at least 2 to approve)
                </legend>
                {CAB_CHECKLIST_ITEMS.map((c) => (
                  <label key={c.id} className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      name="cab_checklist"
                      value={c.id}
                      checked={cabChecklist.includes(c.id)}
                      onChange={() => toggleChecklist(c.id)}
                    />
                    <span>{c.label}</span>
                  </label>
                ))}
                {fieldErrors.cabChecklist && (
                  <span className="text-[12px]" style={{ color: '#c83c36' }}>
                    {fieldErrors.cabChecklist}
                  </span>
                )}
              </fieldset>

              <div className="flex flex-col gap-1">
                <label
                  htmlFor={`comments_${modalTarget.item.approvalId}`}
                  className="font-semibold"
                  style={{ color: '#293e40' }}
                >
                  <span style={{ color: '#c83c36' }}>* </span>Approval Comments
                </label>
                <textarea
                  id={`comments_${modalTarget.item.approvalId}`}
                  name="approval_comments"
                  rows={3}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder="Enter CAB review notes (min 10 characters)…"
                  className="p-2.5 rounded-[4px] text-[13px]"
                  style={{
                    border: `1px solid ${fieldErrors.comment ? '#c83c36' : '#cbd2d9'}`,
                    background: '#fff',
                  }}
                />
                {fieldErrors.comment && (
                  <span className="text-[12px]" style={{ color: '#c83c36' }}>
                    {fieldErrors.comment}
                  </span>
                )}
              </div>

              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  name="mfa_ack"
                  checked={mfaAck}
                  onChange={(e) => setMfaAck(e.target.checked)}
                />
                <span>Confirm SSO/MFA identity and CAB approval authority</span>
              </label>
              {fieldErrors.mfaAck && (
                <span className="text-[12px]" style={{ color: '#c83c36' }}>
                  {fieldErrors.mfaAck}
                </span>
              )}
            </div>

            <div
              className="px-5 py-3 flex items-center justify-end gap-2"
              style={{ borderTop: '1px solid #e2e8f0', background: '#f8fafc' }}
            >
              <button
                type="button"
                onClick={() => setModalTarget(null)}
                className="h-[34px] px-3.5 rounded-[4px] text-[13px] cursor-pointer"
                style={{ background: '#ffffff', border: '1px solid #cbd2d9', color: '#334e68' }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="h-[34px] px-4 rounded-[4px] text-[13px] font-semibold cursor-pointer"
                style={{
                  background: modalTarget.decision === 'approve' ? '#278efc' : '#c83c36',
                  border: 'none',
                  color: '#ffffff',
                }}
              >
                {submitting
                  ? 'Saving…'
                  : modalTarget.decision === 'approve'
                    ? 'Confirm Approval'
                    : 'Confirm Rejection'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

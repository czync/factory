import { useEffect, useRef, useState } from 'react';
import { Check, CheckCircle, MagnifyingGlass, WarningCircle, X } from '@phosphor-icons/react';
import { SailPointNavbar } from './SailPointMockForm';

interface SailPointApprovalWorkItem {
  workItemId: string;
  requestId: string;
  appId: string;
  environment: 'dev' | 'uat' | 'prod';
  accessLevel: 'read-only' | 'power-user' | 'break-glass';
  approverEmail: string;
  justification: string;
  entitlements: Array<{
    entitlementId: string;
    displayName: string;
    region: string;
    riskTag: 'standard' | 'elevated';
    decision: 'pending' | 'approve' | 'reject';
  }>;
  status: 'pending_approval' | 'approved' | 'partially_approved' | 'rejected';
  decisionReceipt?: string;
}

interface SailPointApproveFormProps {
  onSubmitted?: () => void;
}

function ensureESignWebComponent() {
  if (typeof window === 'undefined' || !window.customElements) return;
  if (window.customElements.get('sp-esign-field')) return;

  class SpESignField extends HTMLElement {
    private inputEl: HTMLInputElement | null = null;

    connectedCallback() {
      if (this.shadowRoot) return;
      const shadow = this.attachShadow({ mode: 'open' });
      const style = document.createElement('style');
      style.textContent = `
        :host { display: block; }
        .wrap { display: flex; flex-direction: column; gap: 4px; }
        label { font-size: 12.5px; font-weight: 600; color: #003366; font-family: inherit; }
        input {
          height: 34px;
          padding: 0 10px;
          border-radius: 4px;
          font-size: 13px;
          background: #ffffff;
          border: 1px solid #cbd2d9;
          color: #1f2933;
          box-sizing: border-box;
          width: 100%;
        }
        input:focus { outline: 2px solid #0071a5; outline-offset: -1px; }
      `;
      const wrap = document.createElement('div');
      wrap.className = 'wrap';

      const label = document.createElement('label');
      label.setAttribute('for', 'sp-shadow-esign');
      label.textContent = 'Electronic Signature (Open Shadow DOM) *';

      const input = document.createElement('input');
      input.id = 'sp-shadow-esign';
      input.name = 'e_signature';
      input.type = 'text';
      input.placeholder = 'Elena Vance';
      input.value = this.getAttribute('value') ?? '';
      input.addEventListener('input', () => {
        this.dispatchEvent(
          new CustomEvent('esign-change', {
            detail: { value: input.value },
            bubbles: true,
            composed: true,
          }),
        );
      });

      wrap.append(label, input);
      shadow.append(style, wrap);
      this.inputEl = input;
    }

    static get observedAttributes() {
      return ['value'];
    }

    attributeChangedCallback(name: string, _oldVal: string | null, newVal: string | null) {
      if (name === 'value' && this.inputEl && this.inputEl.value !== (newVal ?? '')) {
        this.inputEl.value = newVal ?? '';
      }
    }
  }

  window.customElements.define('sp-esign-field', SpESignField);
}

export function SailPointApproveForm({ onSubmitted }: SailPointApproveFormProps) {
  const [statusFilter, setStatusFilter] = useState<'pending_approval' | 'all' | 'approved' | 'rejected'>(
    'pending_approval',
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [items, setItems] = useState<SailPointApprovalWorkItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  // Per-work-item line decisions
  const [decisionsByReq, setDecisionsByReq] = useState<
    Record<string, Record<string, 'approve' | 'reject'>>
  >({});

  // Complete Approval Modal
  const [modalWorkItem, setModalWorkItem] = useState<SailPointApprovalWorkItem | null>(null);
  const [reviewerRole, setReviewerRole] = useState<'manager' | 'app-owner' | 'iam-admin'>('app-owner');
  const [sodVerified, setSodVerified] = useState(false);
  const [comment, setComment] = useState('');
  const [eSignature, setESignature] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<{
    decisionReceipt: string;
    targetRequestId: string;
    status: string;
  } | null>(null);

  const shadowHostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      void fetch(
        `/api/mock-portals/sailpoint/approvals?status=${encodeURIComponent(statusFilter)}&q=${encodeURIComponent(searchQuery.trim())}`,
        { signal: controller.signal },
      )
        .then((r) => r.json())
        .then((data: { items?: SailPointApprovalWorkItem[] }) => {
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

  useEffect(() => {
    if (!modalWorkItem) return;
    ensureESignWebComponent();
    const host = shadowHostRef.current;
    if (!host) return;
    host.innerHTML = '';
    const el = document.createElement('sp-esign-field');
    el.setAttribute('value', eSignature);
    const handler = (ev: Event) => {
      const custom = ev as CustomEvent<{ value?: string }>;
      setESignature(custom.detail?.value ?? '');
    };
    el.addEventListener('esign-change', handler);
    host.appendChild(el);
    return () => {
      el.removeEventListener('esign-change', handler);
    };
    // Mount when modal opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modalWorkItem]);

  const setLineDecision = (reqId: string, entId: string, dec: 'approve' | 'reject') => {
    setDecisionsByReq((prev) => ({
      ...prev,
      [reqId]: { ...(prev[reqId] ?? {}), [entId]: dec },
    }));
  };

  const setAllForItem = (item: SailPointApprovalWorkItem, dec: 'approve' | 'reject') => {
    const all: Record<string, 'approve' | 'reject'> = {};
    for (const ent of item.entitlements) {
      all[ent.entitlementId] = dec;
    }
    setDecisionsByReq((prev) => ({ ...prev, [item.requestId]: all }));
  };

  const openCompleteModal = (item: SailPointApprovalWorkItem) => {
    setModalWorkItem(item);
    setFieldErrors({});
    setFormError(null);
    setSodVerified(false);
    setComment('');
    setESignature('');
  };

  const handleCompleteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modalWorkItem) return;
    setFormError(null);
    setFieldErrors({});
    setSubmitting(true);

    try {
      const res = await fetch(
        `/api/mock-portals/sailpoint/approvals/${encodeURIComponent(modalWorkItem.requestId)}/decide`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            itemDecisions: decisionsByReq[modalWorkItem.requestId] ?? {},
            reviewerRole,
            sodVerified,
            comment,
            eSignature,
          }),
        },
      );
      const data = (await res.json()) as {
        decisionReceipt?: string;
        targetRequestId?: string;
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
          targetRequestId: data.targetRequestId ?? modalWorkItem.requestId,
          status: data.status ?? 'approved',
        });
        setModalWorkItem(null);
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
        background: '#f2f4f7',
        color: '#1f2933',
        fontFamily: '"Open Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      }}
    >
      <SailPointNavbar active="approvals" />

      <main className="max-w-[1080px] mx-auto px-5 py-6 flex flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-[20px] font-bold m-0" style={{ color: '#003366' }}>
              My Work · Approvals
            </h1>
            <p className="text-[13px] mt-0.5 mb-0" style={{ color: '#52606d' }}>
              Review per-item AWS entitlement requests and complete electronic approval sign-off.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <input
                type="text"
                aria-label="Search SailPoint work items"
                placeholder="Search SP-REQ or APP-012…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="h-[34px] pl-3 pr-8 rounded-[4px] text-[13px]"
                style={{ background: '#fff', border: '1px solid #cbd2d9' }}
              />
              <span className="absolute right-2.5 top-1/2 -translate-y-1/2" style={{ color: '#616e7c' }}>
                <MagnifyingGlass size={14} />
              </span>
            </div>

            <select
              aria-label="Work item status filter"
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as 'pending_approval' | 'all' | 'approved' | 'rejected')
              }
              className="h-[34px] px-2.5 rounded-[4px] text-[13px]"
              style={{ background: '#fff', border: '1px solid #cbd2d9' }}
            >
              <option value="pending_approval">Pending Approval</option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
              <option value="all">All Work Items</option>
            </select>
          </div>
        </div>

        {confirmation && (
          <div
            role="status"
            className="request-confirmation-banner px-4 py-3 rounded-[4px] flex flex-wrap items-center justify-between gap-2"
            style={{ background: '#edf7ed', border: '1px solid #66bb6a', color: '#1b5e20' }}
          >
            <div className="flex items-center gap-2 text-[13px]">
              <CheckCircle size={18} weight="fill" />
              <span>
                Work Item <strong className="font-mono">{confirmation.targetRequestId}</strong> completed ·
                Receipt: <strong className="request-id font-mono">{confirmation.decisionReceipt}</strong>
              </span>
            </div>
            <span className="text-[12px] font-mono uppercase">{confirmation.status}</span>
          </div>
        )}

        {loading ? (
          <div className="text-[13px] py-8 text-center" style={{ color: '#616e7c' }}>
            Loading SailPoint approval work items…
          </div>
        ) : items.length === 0 ? (
          <div
            className="rounded-[6px] p-8 text-center text-[13px]"
            style={{ background: '#ffffff', border: '1px solid #d9e2ec', color: '#616e7c' }}
          >
            No approval work items match the current filter.
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {items.map((item) => {
              const reqDecisions = decisionsByReq[item.requestId] ?? {};
              return (
                <div
                  key={item.requestId}
                  className="rounded-[6px] overflow-hidden"
                  style={{
                    background: '#ffffff',
                    border: '1px solid #d9e2ec',
                    boxShadow: '0 1px 3px rgba(0,51,102,0.06)',
                  }}
                >
                  <div
                    className="px-5 py-3 flex flex-wrap items-center justify-between gap-2"
                    style={{ background: '#f8fafc', borderBottom: '1px solid #d9e2ec' }}
                  >
                    <div className="flex items-center gap-3">
                      <span className="font-mono font-bold text-[15px]" style={{ color: '#0071a5' }}>
                        {item.requestId}
                      </span>
                      <span className="text-[13px] font-semibold" style={{ color: '#003366' }}>
                        {item.appId} ({item.environment}) · {item.accessLevel}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      {item.status === 'pending_approval' && (
                        <>
                          <button
                            type="button"
                            onClick={() => setAllForItem(item, 'approve')}
                            className="h-[28px] px-2.5 rounded-[4px] text-[12px] font-semibold cursor-pointer"
                            style={{ background: '#e6f4ea', color: '#1e4620', border: '1px solid #81c784' }}
                          >
                            Approve All
                          </button>
                          <button
                            type="button"
                            onClick={() => setAllForItem(item, 'reject')}
                            className="h-[28px] px-2.5 rounded-[4px] text-[12px] font-semibold cursor-pointer"
                            style={{ background: '#fdecea', color: '#9b1c1c', border: '1px solid #f5c6cb' }}
                          >
                            Deny All
                          </button>
                        </>
                      )}
                      <span
                        className="px-2.5 py-0.5 rounded-[12px] text-[11.5px] font-mono"
                        style={{
                          background: item.status === 'approved' ? '#e6f4ea' : '#fff8e1',
                          color: item.status === 'approved' ? '#1e4620' : '#92400e',
                        }}
                      >
                        {item.status}
                      </span>
                    </div>
                  </div>

                  {/* Per-item ApprovalSet Table */}
                  <div className="p-4 flex flex-col gap-3">
                    <div className="text-[12.5px]" style={{ color: '#52606d' }}>
                      Justification: <span style={{ color: '#1f2933' }}>{item.justification}</span>
                    </div>

                    <table className="w-full border-collapse text-[13px]">
                      <thead>
                        <tr style={{ background: '#f8fafc', borderBottom: '1px solid #d9e2ec', textAlign: 'left' }}>
                          <th className="p-2">Entitlement</th>
                          <th className="p-2">Region / Risk</th>
                          <th className="p-2 text-right">Line Decision</th>
                        </tr>
                      </thead>
                      <tbody>
                        {item.entitlements.map((ent) => {
                          const dec = reqDecisions[ent.entitlementId];
                          return (
                            <tr key={ent.entitlementId} style={{ borderBottom: '1px solid #e2e8f0' }}>
                              <td className="p-2">
                                <div className="font-semibold" style={{ color: '#003366' }}>
                                  {ent.displayName}
                                </div>
                                <div className="font-mono text-[11.5px]" style={{ color: '#616e7c' }}>
                                  {ent.entitlementId}
                                </div>
                              </td>
                              <td className="p-2 font-mono text-[12px]">
                                {ent.region} · {ent.riskTag}
                              </td>
                              <td className="p-2 text-right">
                                {item.status === 'pending_approval' ? (
                                  <div className="inline-flex items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() => setLineDecision(item.requestId, ent.entitlementId, 'approve')}
                                      className="h-[28px] px-3 rounded-[4px] text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                      style={{
                                        background: dec === 'approve' ? '#2e7d32' : '#ffffff',
                                        color: dec === 'approve' ? '#ffffff' : '#2e7d32',
                                        border: '1px solid #2e7d32',
                                      }}
                                    >
                                      <Check size={12} weight="bold" />
                                      <span>Approve</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setLineDecision(item.requestId, ent.entitlementId, 'reject')}
                                      className="h-[28px] px-3 rounded-[4px] text-[12px] font-semibold cursor-pointer"
                                      style={{
                                        background: dec === 'reject' ? '#c83c36' : '#ffffff',
                                        color: dec === 'reject' ? '#ffffff' : '#c83c36',
                                        border: '1px solid #c83c36',
                                      }}
                                    >
                                      Reject
                                    </button>
                                  </div>
                                ) : (
                                  <span className="font-mono text-[12px] capitalize">{ent.decision}</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>

                    {item.status === 'pending_approval' && (
                      <div className="flex justify-end pt-1">
                        <button
                          type="button"
                          onClick={() => openCompleteModal(item)}
                          className="h-[34px] px-4 rounded-[4px] text-[13px] font-semibold cursor-pointer"
                          style={{ background: '#0071a5', color: '#ffffff', border: 'none' }}
                        >
                          Complete Approval
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {/* Authentic SailPoint Complete Approval Modal */}
      {modalWorkItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: 'rgba(0, 51, 102, 0.45)' }}
        >
          <form
            role="dialog"
            aria-modal="true"
            aria-labelledby="sp-complete-modal-title"
            onSubmit={handleCompleteSubmit}
            noValidate
            className="modal-dialog w-full max-w-[520px] rounded-[6px] overflow-hidden"
            style={{ background: '#ffffff', boxShadow: '0 20px 50px rgba(0,0,0,0.25)' }}
          >
            <div
              className="px-5 py-3.5 flex items-center justify-between"
              style={{ borderBottom: '1px solid #d9e2ec' }}
            >
              <h2 id="sp-complete-modal-title" className="text-[16px] font-bold m-0" style={{ color: '#003366' }}>
                Complete Approval · {modalWorkItem.requestId}
              </h2>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setModalWorkItem(null)}
                className="cursor-pointer p-1"
                style={{ background: 'transparent', border: 'none', color: '#616e7c' }}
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

              {fieldErrors.itemDecisions && (
                <div className="text-[12px]" style={{ color: '#c83c36' }}>
                  {fieldErrors.itemDecisions}
                </div>
              )}

              <div className="flex flex-col gap-1">
                <label htmlFor="sp_modal_role" className="font-semibold" style={{ color: '#003366' }}>
                  Reviewer Role
                </label>
                <select
                  id="sp_modal_role"
                  name="reviewer_role"
                  value={reviewerRole}
                  onChange={(e) =>
                    setReviewerRole(e.target.value as 'manager' | 'app-owner' | 'iam-admin')
                  }
                  className="h-[34px] px-2.5 rounded-[4px]"
                  style={{ border: '1px solid #cbd2d9', background: '#fff' }}
                >
                  <option value="app-owner">Application Owner</option>
                  <option value="manager">Line Manager</option>
                  <option value="iam-admin">IAM Governance Admin</option>
                </select>
              </div>

              <div>
                <div ref={shadowHostRef} />
                {fieldErrors.eSignature && (
                  <span className="text-[12px]" style={{ color: '#c83c36' }}>
                    {fieldErrors.eSignature}
                  </span>
                )}
              </div>

              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  name="sod_verified"
                  checked={sodVerified}
                  onChange={(e) => setSodVerified(e.target.checked)}
                />
                <span>Verified Segregation of Duties (SoD) compliance for elevated AWS entitlements</span>
              </label>
              {fieldErrors.sodVerified && (
                <span className="text-[12px]" style={{ color: '#c83c36' }}>
                  {fieldErrors.sodVerified}
                </span>
              )}

              <div className="flex flex-col gap-1">
                <label htmlFor="sp_modal_comment" className="font-semibold" style={{ color: '#003366' }}>
                  Decision Comments (min 10 chars) *
                </label>
                <textarea
                  id="sp_modal_comment"
                  name="reviewer_comment"
                  rows={3}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder="Enter approval rationale…"
                  className="comment-popup-textarea p-2.5 rounded-[4px]"
                  style={{ border: `1px solid ${fieldErrors.comment ? '#c83c36' : '#cbd2d9'}` }}
                />
                {fieldErrors.comment && (
                  <span className="text-[12px]" style={{ color: '#c83c36' }}>
                    {fieldErrors.comment}
                  </span>
                )}
              </div>
            </div>

            <div
              className="px-5 py-3 flex items-center justify-end gap-2"
              style={{ borderTop: '1px solid #d9e2ec', background: '#f8fafc' }}
            >
              <button
                type="button"
                onClick={() => setModalWorkItem(null)}
                className="h-[34px] px-3.5 rounded-[4px] text-[13px] cursor-pointer"
                style={{ background: '#fff', border: '1px solid #cbd2d9', color: '#334e68' }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="h-[34px] px-4 rounded-[4px] text-[13px] font-semibold cursor-pointer"
                style={{ background: '#0071a5', border: 'none', color: '#fff' }}
              >
                {submitting ? 'Completing…' : 'Complete'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import { CheckCircle, MagnifyingGlass, SpinnerGap, WarningCircle } from '@phosphor-icons/react';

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
        label { font-size: 11.5px; font-weight: 500; color: #a0a6b5; font-family: inherit; }
        input {
          height: 32px;
          padding: 0 12px;
          border-radius: 6px;
          font-size: 12.5px;
          background: #090a0c;
          border: 1px solid rgba(255,255,255,0.16);
          color: #eceef2;
          box-sizing: border-box;
          width: 100%;
        }
        input:focus { outline: 2px solid #5e6ad2; outline-offset: -1px; }
        .hint { font-size: 10.5px; color: #7e8596; font-family: ui-monospace, monospace; }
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
      input.placeholder = 'e.g. Elena Vance / EV-8821';
      input.setAttribute('data-testid', 'sp-shadow-esign-input');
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

      const hint = document.createElement('span');
      hint.className = 'hint';
      hint.textContent = 'Rendered inside <sp-esign-field> open shadowRoot';

      wrap.append(label, input, hint);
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
  const [statusFilter, setStatusFilter] = useState<
    'pending_approval' | 'all' | 'approved' | 'rejected'
  >('pending_approval');
  const [searchQuery, setSearchQuery] = useState('');
  const [items, setItems] = useState<SailPointApprovalWorkItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedRequestId, setSelectedRequestId] = useState('');
  const [refreshTick, setRefreshTick] = useState(0);

  const [itemDecisions, setItemDecisions] = useState<Record<string, 'approve' | 'reject'>>({});
  const [reviewerRole, setReviewerRole] = useState<'manager' | 'app-owner' | 'iam-admin'>(
    'app-owner',
  );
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
    // Mount once
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
          const list = data.items ?? [];
          setItems(list);
          setSelectedRequestId((curr) =>
            curr && list.some((i) => i.requestId === curr) ? curr : (list[0]?.requestId ?? ''),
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

  const selectedItem = items.find((i) => i.requestId === selectedRequestId) ?? null;

  const handleSelectWorkItem = (item: SailPointApprovalWorkItem) => {
    setSelectedRequestId(item.requestId);
    setItemDecisions({});
    setFieldErrors({});
    setFormError(null);
  };

  const handleSetLineDecision = (entitlementId: string, dec: 'approve' | 'reject') => {
    setItemDecisions((prev) => ({ ...prev, [entitlementId]: dec }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedItem) {
      setFormError('Select a pending SailPoint work item first');
      return;
    }
    setFormError(null);
    setFieldErrors({});
    setConfirmation(null);
    setSubmitting(true);

    try {
      const res = await fetch(
        `/api/mock-portals/sailpoint/approvals/${encodeURIComponent(selectedItem.requestId)}/decide`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            itemDecisions,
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
          targetRequestId: data.targetRequestId ?? selectedItem.requestId,
          status: data.status ?? 'approved',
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
      data-portal="sailpoint-approve"
      className="grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-5"
    >
      {/* Left Queue: Pending SailPoint Work Items */}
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
            style={{ background: '#1e293b', color: '#38bdf8' }}
          >
            SailPoint Approvals Inbox
          </span>
          <span className="text-[11px] font-mono" style={{ color: 'var(--text-tertiary)' }}>
            {items.length} items
          </span>
        </div>

        <div className="flex flex-col gap-2">
          <div className="relative">
            <input
              type="text"
              name="sp_approval_search"
              aria-label="Filter SailPoint approvals"
              data-testid="sp-appr-search"
              placeholder="Search SP-REQ, APP-012..."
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
            name="sp_approval_status_filter"
            aria-label="SailPoint approval status filter"
            data-testid="sp-appr-status-filter"
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(
                e.target.value as 'pending_approval' | 'all' | 'approved' | 'rejected',
              )
            }
            className="h-7 px-2 rounded-[5px] text-[11.5px]"
            style={{
              background: 'var(--bg-canvas)',
              border: '1px solid var(--border-hairline)',
              color: 'var(--text-secondary)',
            }}
          >
            <option value="pending_approval">Pending Approval</option>
            <option value="all">All Work Items</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
          </select>
        </div>

        <div
          role="listbox"
          aria-label="SailPoint approval work items"
          data-testid="sp-appr-queue"
          className="flex flex-col gap-1.5 max-h-96 overflow-y-auto"
        >
          {items.length === 0 ? (
            <div className="text-[12px] py-4 text-center" style={{ color: 'var(--text-tertiary)' }}>
              No SailPoint work items match filter.
            </div>
          ) : (
            items.map((item) => {
              const active = item.requestId === selectedRequestId;
              return (
                <button
                  key={item.requestId}
                  type="button"
                  role="option"
                  aria-selected={active}
                  data-testid={`sp-appr-item-${item.requestId}`}
                  onClick={() => handleSelectWorkItem(item)}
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
                      {item.requestId}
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
                    {item.appId} ({item.environment}) · {item.accessLevel}
                  </div>
                  <div
                    className="text-[10.5px] font-mono"
                    style={{ color: 'var(--text-tertiary)' }}
                  >
                    {item.entitlements.length} entitlement(s) · {item.approverEmail}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Right Pane: Line-Item Entitlement Approval + Shadow DOM E-Signature */}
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
              SailPoint IdentityIQ — Access Request Approval
            </h2>
            <p className="text-[11.5px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
              Approve or reject each requested AWS entitlement line item, verify SoD, and complete
              electronic signature.
            </p>
          </div>
          {selectedItem && (
            <span
              data-testid="sp-appr-selected-id"
              className="px-2.5 py-1 rounded-[5px] text-[12px] font-mono font-semibold"
              style={{
                background: 'var(--bg-subtle)',
                border: '1px solid var(--border-hairline)',
                color: 'var(--accent-text)',
              }}
            >
              {selectedItem.requestId}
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
                Work Item <strong className="font-mono">{confirmation.targetRequestId}</strong>{' '}
                completed · Receipt:{' '}
                <strong className="request-id font-mono" data-testid="sp-appr-receipt-id">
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

        {/* Line-item entitlement decisions */}
        <div className="flex flex-col gap-2">
          <span className="text-[11.5px] font-medium" style={{ color: 'var(--text-secondary)' }}>
            Requested Entitlements (Per-Item Decision Required) *
          </span>
          {selectedItem ? (
            <div className="flex flex-col gap-2">
              {selectedItem.entitlements.map((ent) => (
                <div
                  key={ent.entitlementId}
                  data-testid={`sp-appr-line-${ent.entitlementId}`}
                  className="rounded-[6px] p-3 flex flex-wrap items-center justify-between gap-3"
                  style={{
                    background: 'var(--bg-canvas)',
                    border: '1px solid var(--border-strong)',
                  }}
                >
                  <div>
                    <div
                      className="text-[12.5px] font-medium"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {ent.displayName}
                    </div>
                    <div
                      className="text-[11px] font-mono"
                      style={{ color: 'var(--text-tertiary)' }}
                    >
                      {ent.entitlementId} · {ent.region} · risk:{ent.riskTag}
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    {(['approve', 'reject'] as const).map((dec) => (
                      <label
                        key={dec}
                        className="inline-flex items-center gap-1.5 text-[12px] cursor-pointer capitalize"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        <input
                          type="radio"
                          name={`decision_${ent.entitlementId}`}
                          value={dec}
                          checked={itemDecisions[ent.entitlementId] === dec}
                          onChange={() => handleSetLineDecision(ent.entitlementId, dec)}
                        />
                        <span>{dec}</span>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-[12px]" style={{ color: 'var(--text-tertiary)' }}>
              Select a pending SailPoint work item on the left.
            </div>
          )}
          {fieldErrors.itemDecisions && (
            <span className="text-[11px]" style={{ color: 'var(--rose-text)' }}>
              {fieldErrors.itemDecisions}
            </span>
          )}
        </div>

        {/* Reviewer Role + Shadow DOM E-Signature */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
          <div className="flex flex-col gap-1">
            <label
              htmlFor="sp-reviewer-role"
              className="text-[11.5px] font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              Reviewer Authority Role *
            </label>
            <select
              id="sp-reviewer-role"
              name="reviewer_role"
              data-testid="sp-reviewer-role"
              value={reviewerRole}
              onChange={(e) =>
                setReviewerRole(e.target.value as 'manager' | 'app-owner' | 'iam-admin')
              }
              className="h-8 px-2.5 rounded-[6px] text-[12.5px]"
              style={{
                background: 'var(--bg-canvas)',
                border: '1px solid var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            >
              <option value="app-owner">Application Owner</option>
              <option value="manager">Line Manager</option>
              <option value="iam-admin">IAM Governance Admin</option>
            </select>
          </div>

          <div className="flex flex-col gap-1">
            <div ref={shadowHostRef} data-testid="sp-shadow-esign-host" />
            {fieldErrors.eSignature && (
              <span className="text-[11px]" style={{ color: 'var(--rose-text)' }}>
                {fieldErrors.eSignature}
              </span>
            )}
          </div>
        </div>

        {/* SoD Verification Checkbox */}
        <div className="flex flex-col gap-1">
          <label
            className="inline-flex items-center gap-2 text-[12px] cursor-pointer"
            style={{ color: 'var(--text-primary)' }}
          >
            <input
              type="checkbox"
              name="sod_verified"
              data-testid="sp-appr-sod-verified"
              checked={sodVerified}
              onChange={(e) => setSodVerified(e.target.checked)}
            />
            <span>
              I verified Segregation of Duties (SoD) policy compliance for elevated AWS entitlements
              *
            </span>
          </label>
          {fieldErrors.sodVerified && (
            <span className="text-[11px]" style={{ color: 'var(--rose-text)' }}>
              {fieldErrors.sodVerified}
            </span>
          )}
        </div>

        {/* Reviewer Comment */}
        <div className="flex flex-col gap-1">
          <label
            htmlFor="sp-appr-comment"
            className="text-[11.5px] font-medium"
            style={{ color: 'var(--text-secondary)' }}
          >
            Reviewer Decision Comment (min 10 chars) *
          </label>
          <textarea
            id="sp-appr-comment"
            name="reviewer_comment"
            rows={3}
            data-testid="sp-appr-comment"
            placeholder="Verified Wave W0 AWS migration scope and least-privilege entitlement boundary…"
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

        <div className="flex items-center justify-end gap-2 pt-2">
          <button
            type="submit"
            disabled={submitting || !selectedItem || selectedItem.status !== 'pending_approval'}
            data-testid="sp-appr-submit-btn"
            className="btn-primary h-8 px-4 text-[12.5px]"
          >
            {submitting ? 'Completing SailPoint Approval…' : 'Complete Approval Decision'}
          </button>
        </div>
      </form>
    </div>
  );
}

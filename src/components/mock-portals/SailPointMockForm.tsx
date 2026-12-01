import { useEffect, useRef, useState } from 'react';
import { CheckCircle, MagnifyingGlass, SpinnerGap, WarningCircle, X } from '@phosphor-icons/react';

interface SailPointApp {
  appId: string;
  name: string;
  ownerGroup: string;
  costCenter: string;
  defaultNamespace: string;
}

interface SailPointEntitlement {
  entitlementId: string;
  appId: string;
  env: 'dev' | 'uat' | 'prod';
  displayName: string;
  awsAccount: string;
  region: string;
  adGroup: string;
  riskTag: 'standard' | 'elevated';
}

interface SailPointMockFormProps {
  onSubmitted?: () => void;
}

// Register an open Shadow DOM web component once for testing Shadow DOM traversal
function ensureApproverWebComponent() {
  if (typeof window === 'undefined' || !window.customElements) return;
  if (window.customElements.get('sp-approver-field')) return;

  class SpApproverField extends HTMLElement {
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
      label.setAttribute('for', 'sp-shadow-approver');
      label.textContent = 'Manager / Approver Email (Open Shadow DOM) *';

      const input = document.createElement('input');
      input.id = 'sp-shadow-approver';
      input.name = 'approver_email';
      input.type = 'email';
      input.placeholder = 'elena.vance@corp.internal';
      input.setAttribute('data-testid', 'sp-shadow-approver-input');
      input.value = this.getAttribute('value') ?? '';
      input.addEventListener('input', () => {
        this.dispatchEvent(
          new CustomEvent('approver-change', {
            detail: { value: input.value },
            bubbles: true,
            composed: true,
          }),
        );
      });

      const hint = document.createElement('span');
      hint.className = 'hint';
      hint.textContent = 'Rendered inside <sp-approver-field> open shadowRoot';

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

  window.customElements.define('sp-approver-field', SpApproverField);
}

export function SailPointMockForm({ onSubmitted }: SailPointMockFormProps) {
  const [appQuery, setAppQuery] = useState('');
  const [appOpen, setAppOpen] = useState(false);
  const [appLoading, setAppLoading] = useState(false);
  const [apps, setApps] = useState<SailPointApp[]>([]);
  const [selectedApp, setSelectedApp] = useState<SailPointApp | null>(null);

  const [environment, setEnvironment] = useState<'dev' | 'uat' | 'prod'>('prod');
  const [entitlements, setEntitlements] = useState<SailPointEntitlement[]>([]);
  const [entLoading, setEntLoading] = useState(false);
  const [selectedEntitlementIds, setSelectedEntitlementIds] = useState<string[]>([]);

  const [adGroupName, setAdGroupName] = useState('');
  const [accessLevel, setAccessLevel] = useState<'read-only' | 'power-user' | 'break-glass'>(
    'power-user',
  );
  const [effectiveDate, setEffectiveDate] = useState('2026-12-01');
  const [expirationDate, setExpirationDate] = useState('');
  const [durationDays, setDurationDays] = useState('30');
  const [sodAttestation, setSodAttestation] = useState(false);
  const [approverEmail, setApproverEmail] = useState('');
  const [justification, setJustification] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    requestId: string;
    approvalStatus: string;
    submittedAt: string;
  } | null>(null);

  const shadowHostRef = useRef<HTMLDivElement | null>(null);
  const entSeqRef = useRef(0);

  // Mount open Shadow DOM element
  useEffect(() => {
    ensureApproverWebComponent();
    const host = shadowHostRef.current;
    if (!host) return;
    host.innerHTML = '';
    const el = document.createElement('sp-approver-field');
    el.setAttribute('value', approverEmail);
    const handler = (ev: Event) => {
      const custom = ev as CustomEvent<{ value?: string }>;
      setApproverEmail(custom.detail?.value ?? '');
    };
    el.addEventListener('approver-change', handler);
    host.appendChild(el);
    return () => {
      el.removeEventListener('approver-change', handler);
    };
    // Mount once; value updates come from user/automation input inside shadow DOM
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Fetch applications via async API
  useEffect(() => {
    if (!appOpen && appQuery.trim() === '') return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setAppLoading(true);
      void fetch(
        `/api/mock-portals/sailpoint/applications?q=${encodeURIComponent(appQuery.trim())}`,
        {
          signal: controller.signal,
        },
      )
        .then((r) => r.json())
        .then((data: { items?: SailPointApp[] }) => {
          setApps(data.items ?? []);
          setAppLoading(false);
        })
        .catch(() => setAppLoading(false));
    }, 100);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [appQuery, appOpen]);

  // Cascading entitlements fetch when selectedApp or environment changes
  useEffect(() => {
    if (!selectedApp) return;
    const seq = ++entSeqRef.current;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setEntLoading(true);
      void fetch(
        `/api/mock-portals/sailpoint/entitlements?appId=${encodeURIComponent(selectedApp.appId)}&env=${encodeURIComponent(environment)}`,
        { signal: controller.signal },
      )
        .then((r) => r.json())
        .then((data: { items?: SailPointEntitlement[] }) => {
          if (seq !== entSeqRef.current) return;
          setEntitlements(data.items ?? []);
          setEntLoading(false);
        })
        .catch(() => {
          if (seq === entSeqRef.current) setEntLoading(false);
        });
    }, 0);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [selectedApp, environment]);

  const toggleEntitlement = (ent: SailPointEntitlement) => {
    setSelectedEntitlementIds((prev) => {
      const exists = prev.includes(ent.entitlementId);
      const next = exists
        ? prev.filter((id) => id !== ent.entitlementId)
        : [...prev, ent.entitlementId];
      if (!exists && !adGroupName) {
        setAdGroupName(ent.adGroup);
      }
      return next;
    });
  };

  const hasElevatedSelected = entitlements.some(
    (e) => selectedEntitlementIds.includes(e.entitlementId) && e.riskTag === 'elevated',
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFieldErrors({});
    setResult(null);
    setSubmitting(true);

    try {
      const res = await fetch('/api/mock-portals/sailpoint/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          appId: selectedApp?.appId ?? '',
          environment,
          entitlementIds: selectedEntitlementIds,
          adGroupName,
          accessLevel,
          effectiveDate,
          expirationDate: accessLevel === 'break-glass' ? expirationDate : undefined,
          durationDays: Number(durationDays) || undefined,
          sodAttestation: hasElevatedSelected ? sodAttestation : undefined,
          approverEmail,
          justification,
        }),
      });
      const data = (await res.json()) as {
        requestId?: string;
        approvalStatus?: string;
        submittedAt?: string;
        error?: string;
        fieldErrors?: Record<string, string>;
      };

      if (!res.ok) {
        setFormError(data.error ?? `HTTP ${res.status}`);
        setFieldErrors(data.fieldErrors ?? {});
      } else if (data.requestId) {
        setResult({
          requestId: data.requestId,
          approvalStatus: data.approvalStatus ?? 'pending_approval',
          submittedAt: data.submittedAt ?? '',
        });
        onSubmitted?.();
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      data-portal="sailpoint"
      onSubmit={handleSubmit}
      noValidate
      className="rounded-[8px] p-5 flex flex-col gap-4 max-w-4xl"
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
          <span
            className="px-2 py-0.5 rounded-[4px] text-[10.5px] font-mono font-semibold"
            style={{ background: '#1e293b', color: '#38bdf8' }}
          >
            SailPoint IdentityIQ
          </span>
          <h2 className="text-[15px] font-semibold mt-1" style={{ color: 'var(--text-primary)' }}>
            AWS IAM Entitlement &amp; AD Group Access Request
          </h2>
        </div>
        <span className="text-[11px] font-mono" style={{ color: 'var(--text-tertiary)' }}>
          /identityiq/ui/rest/requestAccess
        </span>
      </div>

      {result && (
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
              Access Request Created · ID:{' '}
              <strong className="request-id font-mono" data-testid="sp-request-id">
                {result.requestId}
              </strong>
            </span>
          </div>
          <span
            data-testid="sp-approval-status"
            className="px-2 py-0.5 rounded-[4px] text-[11px] font-mono"
            style={{ background: 'var(--amber-soft)', color: 'var(--amber-text)' }}
          >
            Approval Status: {result.approvalStatus}
          </span>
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

      {/* Row 1: Application Async Search + Target Cloud Environment */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="relative flex flex-col gap-1">
          <label
            htmlFor="sp-app-input"
            className="text-[11.5px] font-medium"
            style={{ color: 'var(--text-secondary)' }}
          >
            Application CMDB ID (Async API Lookup) *
          </label>
          <div className="relative">
            <input
              id="sp-app-input"
              name="application_id"
              aria-label="Application CMDB ID"
              role="combobox"
              aria-expanded={appOpen}
              aria-controls="sp-app-listbox"
              data-testid="sp-app-input"
              placeholder="Search APP-012, APP-019, APP-022..."
              value={appQuery}
              onFocus={() => setAppOpen(true)}
              onChange={(e) => {
                setAppQuery(e.target.value);
                setSelectedApp(null);
                setEntitlements([]);
                setSelectedEntitlementIds([]);
                setAppOpen(true);
              }}
              className="w-full h-8 pl-3 pr-8 rounded-[6px] text-[12.5px]"
              style={{
                background: 'var(--bg-canvas)',
                border: `1px solid ${fieldErrors.appId ? 'var(--rose)' : 'var(--border-strong)'}`,
                color: 'var(--text-primary)',
              }}
            />
            <span
              className="absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              style={{ color: 'var(--text-tertiary)' }}
            >
              {appLoading ? (
                <span className="inline-flex animate-spin">
                  <SpinnerGap size={14} />
                </span>
              ) : (
                <MagnifyingGlass size={14} />
              )}
            </span>
          </div>

          {appOpen && (
            <ul
              id="sp-app-listbox"
              role="listbox"
              data-testid="sp-app-listbox"
              className="absolute left-0 right-0 top-[58px] z-30 max-h-48 overflow-y-auto rounded-[6px] py-1 shadow-xl"
              style={{
                background: 'var(--bg-elevated)',
                border: '1px solid var(--border-strong)',
              }}
            >
              {apps.map((app) => (
                <li
                  key={app.appId}
                  role="option"
                  aria-selected={selectedApp?.appId === app.appId}
                  data-testid={`sp-app-opt-${app.appId}`}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    setSelectedApp(app);
                    setSelectedEntitlementIds([]);
                    setEntitlements([]);
                    setAppQuery(`${app.appId} — ${app.name}`);
                    setAppOpen(false);
                  }}
                  className="px-3 py-2 cursor-pointer hover:bg-white/5 flex items-center justify-between text-[12px]"
                >
                  <span style={{ color: 'var(--text-primary)' }}>{app.name}</span>
                  <span className="font-mono text-[11px]" style={{ color: 'var(--accent-text)' }}>
                    {app.appId}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {fieldErrors.appId && (
            <span className="text-[11px]" style={{ color: 'var(--rose-text)' }}>
              {fieldErrors.appId}
            </span>
          )}
        </div>

        <div className="flex flex-col gap-1">
          <label
            htmlFor="sp-env-select"
            className="text-[11.5px] font-medium"
            style={{ color: 'var(--text-secondary)' }}
          >
            Target Cloud Environment *
          </label>
          <select
            id="sp-env-select"
            name="targetEnvironment"
            data-testid="sp-env-select"
            value={environment}
            onChange={(e) => {
              setEnvironment(e.target.value as 'dev' | 'uat' | 'prod');
              setSelectedEntitlementIds([]);
              setEntitlements([]);
            }}
            className="h-8 px-2.5 rounded-[6px] text-[12.5px]"
            style={{
              background: 'var(--bg-canvas)',
              border: '1px solid var(--border-strong)',
              color: 'var(--text-primary)',
            }}
          >
            <option value="prod">Production (prod)</option>
            <option value="uat">User Acceptance Testing (uat)</option>
            <option value="dev">Development Sandbox (dev)</option>
          </select>
        </div>
      </div>

      {/* Row 2: Cascading Multi-Select Entitlements */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between">
          <span className="text-[11.5px] font-medium" style={{ color: 'var(--text-secondary)' }}>
            Entitlements (Cascading API Multi-Select · Duplicate Names by Region) *
          </span>
          {selectedEntitlementIds.length > 0 && (
            <span className="text-[11px] font-mono" style={{ color: 'var(--accent-text)' }}>
              {selectedEntitlementIds.length} selected
            </span>
          )}
        </div>

        {selectedEntitlementIds.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mb-1">
            {selectedEntitlementIds.map((id) => (
              <span
                key={id}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] text-[11px] font-mono"
                style={{
                  background: 'var(--accent-soft)',
                  color: 'var(--accent-text)',
                  border: '1px solid var(--accent-border)',
                }}
              >
                <span>{id}</span>
                <button
                  type="button"
                  aria-label={`Remove ${id}`}
                  onClick={() =>
                    setSelectedEntitlementIds((prev) => prev.filter((item) => item !== id))
                  }
                  className="cursor-pointer"
                >
                  <X size={11} />
                </button>
              </span>
            ))}
          </div>
        )}

        <div
          data-testid="sp-entitlements-list"
          className="rounded-[6px] p-2.5 flex flex-col gap-1.5 max-h-44 overflow-y-auto"
          style={{
            background: 'var(--bg-canvas)',
            border: `1px solid ${fieldErrors.entitlementIds ? 'var(--rose)' : 'var(--border-strong)'}`,
          }}
        >
          {!selectedApp ? (
            <div className="text-[12px] py-2 text-center" style={{ color: 'var(--text-tertiary)' }}>
              Select an application above to load available AWS entitlements.
            </div>
          ) : entLoading ? (
            <div className="text-[12px] py-2 text-center" style={{ color: 'var(--text-tertiary)' }}>
              Fetching entitlements for {selectedApp.appId} ({environment})…
            </div>
          ) : entitlements.length === 0 ? (
            <div className="text-[12px] py-2 text-center" style={{ color: 'var(--text-tertiary)' }}>
              No entitlements available for {selectedApp.appId} in {environment}.
            </div>
          ) : (
            entitlements.map((ent) => {
              const checked = selectedEntitlementIds.includes(ent.entitlementId);
              return (
                <label
                  key={ent.entitlementId}
                  data-testid={`sp-ent-${ent.entitlementId}`}
                  className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-[5px] cursor-pointer hover:bg-white/5"
                  style={{
                    background: checked ? 'var(--accent-soft)' : 'transparent',
                  }}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <input
                      type="checkbox"
                      name="entitlement_ids"
                      value={ent.entitlementId}
                      checked={checked}
                      onChange={() => toggleEntitlement(ent)}
                    />
                    <div className="min-w-0">
                      <div
                        className="text-[12px] font-medium"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {ent.displayName}
                      </div>
                      <div
                        className="text-[10.5px] font-mono"
                        style={{ color: 'var(--text-tertiary)' }}
                      >
                        {ent.entitlementId} · acct:{ent.awsAccount} · {ent.region}
                      </div>
                    </div>
                  </div>
                  <span
                    className="text-[10px] font-mono px-1.5 py-0.5 rounded-[4px] shrink-0"
                    style={{
                      background:
                        ent.riskTag === 'elevated' ? 'var(--amber-soft)' : 'var(--bg-subtle)',
                      color:
                        ent.riskTag === 'elevated' ? 'var(--amber-text)' : 'var(--text-secondary)',
                    }}
                  >
                    {ent.riskTag}
                  </span>
                </label>
              );
            })
          )}
        </div>
        {fieldErrors.entitlementIds && (
          <span className="text-[11px]" style={{ color: 'var(--rose-text)' }}>
            {fieldErrors.entitlementIds}
          </span>
        )}
      </div>

      {/* Row 3: Requested AD Group Name + Access Level Radio */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="flex flex-col gap-1">
          <label
            htmlFor="sp-ad-group"
            className="text-[11.5px] font-medium"
            style={{ color: 'var(--text-secondary)' }}
          >
            Requested AD Group Name *
          </label>
          <input
            id="sp-ad-group"
            name="groupName"
            aria-label="Requested AD Group Name"
            data-testid="sp-ad-group"
            type="text"
            placeholder="AWS-CUS-APP012-PROD-OP"
            value={adGroupName}
            onChange={(e) => setAdGroupName(e.target.value)}
            className="h-8 px-3 rounded-[6px] text-[12.5px] font-mono"
            style={{
              background: 'var(--bg-canvas)',
              border: `1px solid ${fieldErrors.adGroupName ? 'var(--rose)' : 'var(--border-strong)'}`,
              color: 'var(--text-primary)',
            }}
          />
          {fieldErrors.adGroupName && (
            <span className="text-[11px]" style={{ color: 'var(--rose-text)' }}>
              {fieldErrors.adGroupName}
            </span>
          )}
        </div>

        <fieldset className="flex flex-col gap-1.5">
          <legend
            className="text-[11.5px] font-medium mb-1"
            style={{ color: 'var(--text-secondary)' }}
          >
            Access Level *
          </legend>
          <div className="flex flex-wrap items-center gap-4">
            {(['read-only', 'power-user', 'break-glass'] as const).map((lvl) => (
              <label
                key={lvl}
                className="inline-flex items-center gap-1.5 text-[12px] cursor-pointer"
                style={{ color: 'var(--text-primary)' }}
              >
                <input
                  type="radio"
                  name="accessLevel"
                  value={lvl}
                  checked={accessLevel === lvl}
                  onChange={() => setAccessLevel(lvl)}
                />
                <span>{lvl}</span>
              </label>
            ))}
          </div>
        </fieldset>
      </div>

      {/* Row 4: Effective Date + Conditional Expiration Date + Shadow DOM Approver */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
        <div className="flex flex-col gap-1">
          <label
            htmlFor="sp-effective-date"
            className="text-[11.5px] font-medium"
            style={{ color: 'var(--text-secondary)' }}
          >
            Effective Date *
          </label>
          <input
            id="sp-effective-date"
            name="effectiveDate"
            type="date"
            value={effectiveDate}
            onChange={(e) => setEffectiveDate(e.target.value)}
            className="h-8 px-2.5 rounded-[6px] text-[12px] font-mono"
            style={{
              background: 'var(--bg-canvas)',
              border: '1px solid var(--border-strong)',
              color: 'var(--text-primary)',
            }}
          />
        </div>

        <div className="flex flex-col gap-1">
          <label
            htmlFor="sp-expiration-date"
            className="text-[11.5px] font-medium"
            style={{ color: 'var(--text-secondary)' }}
          >
            Expiration Date{' '}
            {accessLevel === 'break-glass' ? '(Required for Break-Glass) *' : '(Optional)'}
          </label>
          <input
            id="sp-expiration-date"
            name="expirationDate"
            type="date"
            disabled={accessLevel !== 'break-glass'}
            value={expirationDate}
            onChange={(e) => setExpirationDate(e.target.value)}
            className="h-8 px-2.5 rounded-[6px] text-[12px] font-mono"
            style={{
              background: 'var(--bg-canvas)',
              border: `1px solid ${fieldErrors.expirationDate ? 'var(--rose)' : 'var(--border-strong)'}`,
              color: 'var(--text-primary)',
              opacity: accessLevel !== 'break-glass' ? 0.5 : 1,
            }}
          />
          {fieldErrors.expirationDate && (
            <span className="text-[11px]" style={{ color: 'var(--rose-text)' }}>
              {fieldErrors.expirationDate}
            </span>
          )}
        </div>

        <div className="flex flex-col gap-1">
          <div ref={shadowHostRef} data-testid="sp-shadow-approver-host" />
          {fieldErrors.approverEmail && (
            <span className="text-[11px]" style={{ color: 'var(--rose-text)' }}>
              {fieldErrors.approverEmail}
            </span>
          )}
        </div>
      </div>

      {/* Row 4b: Duration Days + Conditional SoD Attestation for Elevated Roles */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
        <div className="flex flex-col gap-1">
          <label
            htmlFor="sp-duration-days"
            className="text-[11.5px] font-medium"
            style={{ color: 'var(--text-secondary)' }}
          >
            Requested Access Duration (Days)
          </label>
          <input
            id="sp-duration-days"
            name="durationDays"
            type="number"
            min={1}
            max={365}
            value={durationDays}
            onChange={(e) => setDurationDays(e.target.value)}
            className="h-8 px-2.5 rounded-[6px] text-[12px] font-mono"
            style={{
              background: 'var(--bg-canvas)',
              border: '1px solid var(--border-strong)',
              color: 'var(--text-primary)',
            }}
          />
        </div>

        {hasElevatedSelected && (
          <div className="flex flex-col gap-1 pt-4">
            <label
              className="inline-flex items-center gap-2 text-[12px] cursor-pointer"
              style={{ color: 'var(--text-primary)' }}
            >
              <input
                type="checkbox"
                name="sodAttestation"
                data-testid="sp-sod-attestation"
                checked={sodAttestation}
                onChange={(e) => setSodAttestation(e.target.checked)}
              />
              <span>Confirm Segregation of Duties (SoD) check for elevated AWS role *</span>
            </label>
            {fieldErrors.sodAttestation && (
              <span className="text-[11px]" style={{ color: 'var(--rose-text)' }}>
                {fieldErrors.sodAttestation}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Row 5: React Controlled Justification Textarea */}
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between">
          <label
            htmlFor="sp-justification"
            className="text-[11.5px] font-medium"
            style={{ color: 'var(--text-secondary)' }}
          >
            Business Justification (React Controlled, min 15 chars) *
          </label>
          <span className="text-[11px] font-mono" style={{ color: 'var(--text-tertiary)' }}>
            {justification.trim().length}/15 chars
          </span>
        </div>
        <textarea
          id="sp-justification"
          name="justification"
          rows={3}
          data-testid="sp-justification"
          placeholder="Migration Factory Wave W0 AWS Onboarding for APP-012…"
          value={justification}
          onChange={(e) => setJustification(e.target.value)}
          className="p-2.5 rounded-[6px] text-[12.5px]"
          style={{
            background: 'var(--bg-canvas)',
            border: `1px solid ${fieldErrors.justification ? 'var(--rose)' : 'var(--border-strong)'}`,
            color: 'var(--text-primary)',
          }}
        />
        {fieldErrors.justification && (
          <span className="text-[11px]" style={{ color: 'var(--rose-text)' }}>
            {fieldErrors.justification}
          </span>
        )}
      </div>

      <div className="flex items-center justify-end gap-2 pt-2">
        <button
          type="submit"
          disabled={submitting}
          data-testid="sp-submit-btn"
          className="btn-primary h-8 px-4 text-[12.5px]"
        >
          {submitting ? 'Submitting Access Request…' : 'Submit SailPoint Request'}
        </button>
      </div>
    </form>
  );
}

import { useEffect, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import {
  CalendarBlank,
  Check,
  CheckCircle,
  MagnifyingGlass,
  Plus,
  ShoppingCart,
  Trash,
  WarningCircle,
  X,
} from '@phosphor-icons/react';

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

const IIQ_IDENTITIES = [
  { id: 'id-elena', name: 'Elena Vance', title: 'Principal Migration SRE', dept: 'Custody Cloud', email: 'elena.vance@corp.internal' },
  { id: 'id-svc-012', name: 'svc_custody_app012', title: 'Application Service Identity', dept: 'Custody Settlement', email: 'svc-app012@corp.internal' },
  { id: 'id-marcus', name: 'Marcus Chen', title: 'Cloud IAM Architect', dept: 'Information Security', email: 'marcus.chen@corp.internal' },
] as const;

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
      label.setAttribute('for', 'sp-shadow-approver');
      label.textContent = 'Manager / Approver Email *';

      const input = document.createElement('input');
      input.id = 'sp-shadow-approver';
      input.name = 'approver_email';
      input.type = 'email';
      input.placeholder = 'elena.vance@corp.internal';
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

  window.customElements.define('sp-approver-field', SpApproverField);
}

export function SailPointNavbar({ active }: { active: 'manage' | 'approvals' }) {
  return (
    <header style={{ background: '#003366', color: '#ffffff', borderBottom: '3px solid #00a1de' }}>
      <div className="max-w-[1180px] mx-auto px-5 h-[52px] flex items-center justify-between gap-4">
        <div className="flex items-center gap-6">
          <div className="flex items-center gap-2 font-bold text-[16px] tracking-tight">
            <span style={{ color: '#00a1de' }}>SailPoint</span>
            <span className="font-normal">IdentityIQ</span>
          </div>
          <nav className="flex items-center gap-5 text-[13px]">
            <Link
              to="/mock-portals/sailpoint"
              className="no-underline py-1"
              style={{
                color: active === 'manage' ? '#ffffff' : '#b3d4fc',
                borderBottom: active === 'manage' ? '2px solid #00a1de' : '2px solid transparent',
              }}
            >
              Manage User Access
            </Link>
            <Link
              to="/mock-portals/sailpoint-approve"
              className="no-underline py-1"
              style={{
                color: active === 'approvals' ? '#ffffff' : '#b3d4fc',
                borderBottom: active === 'approvals' ? '2px solid #00a1de' : '2px solid transparent',
              }}
            >
              My Work · Approvals
            </Link>
          </nav>
        </div>
        <div className="text-[12.5px]" style={{ color: '#dbeafe' }}>
          spadmin · Identity Governance
        </div>
      </div>
    </header>
  );
}

export function SailPointMockForm({ onSubmitted }: SailPointMockFormProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);

  // Step 1: Select Users
  const [userSearch, setUserSearch] = useState('');
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>(['id-elena']);

  // Step 2: Select Access (Apps + Cascading Entitlements Cart)
  const [appSearch, setAppSearch] = useState('');
  const [apps, setApps] = useState<SailPointApp[]>([]);
  const [selectedApp, setSelectedApp] = useState<SailPointApp | null>(null);
  const [environment, setEnvironment] = useState<'dev' | 'uat' | 'prod'>('prod');
  const [entitlements, setEntitlements] = useState<SailPointEntitlement[]>([]);
  const [entLoading, setEntLoading] = useState(false);
  const [cart, setCart] = useState<SailPointEntitlement[]>([]);

  // Step 3: Review & Submit + Sunrise/Sunset Modal
  const [dateModalItem, setDateModalItem] = useState<SailPointEntitlement | null>(null);
  const [effectiveDate, setEffectiveDate] = useState('2026-12-01');
  const [expirationDate, setExpirationDate] = useState('');
  const [adGroupName, setAdGroupName] = useState('');
  const [accessLevel, setAccessLevel] = useState<'read-only' | 'power-user' | 'break-glass'>('power-user');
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

  // Fetch apps on mount & search
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void fetch(`/api/mock-portals/sailpoint/applications?q=${encodeURIComponent(appSearch.trim())}`, {
        signal: controller.signal,
      })
        .then((r) => r.json())
        .then((data: { items?: SailPointApp[] }) => {
          const list = data.items ?? [];
          setApps(list);
          setSelectedApp((curr) => curr ?? list[0] ?? null);
        })
        .catch(() => {});
    }, 80);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [appSearch]);

  // Fetch cascading entitlements when selectedApp or environment changes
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

  // Mount Open Shadow DOM approver input when Step 3 renders
  useEffect(() => {
    if (step !== 3) return;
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
    // Mount when entering Step 3
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  const toggleCartItem = (ent: SailPointEntitlement) => {
    setCart((prev) => {
      const exists = prev.some((i) => i.entitlementId === ent.entitlementId);
      if (exists) return prev.filter((i) => i.entitlementId !== ent.entitlementId);
      if (!adGroupName) setAdGroupName(ent.adGroup);
      return [...prev, ent];
    });
  };

  const hasElevatedSelected = cart.some((e) => e.riskTag === 'elevated');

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
          appId: selectedApp?.appId ?? cart[0]?.appId ?? '',
          environment,
          entitlementIds: cart.map((c) => c.entitlementId),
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

  const filteredIdentities = IIQ_IDENTITIES.filter((u) =>
    `${u.name} ${u.title} ${u.dept}`.toLowerCase().includes(userSearch.trim().toLowerCase()),
  );

  return (
    <div
      style={{
        minHeight: '100vh',
        background: '#f2f4f7',
        color: '#1f2933',
        fontFamily: '"Open Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      }}
    >
      <SailPointNavbar active="manage" />

      {/* Authentic SailPoint 3-Step Wizard Bar + Cart Pill */}
      <div style={{ background: '#ffffff', borderBottom: '1px solid #d9e2ec' }}>
        <div className="max-w-[1180px] mx-auto px-5 py-3 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            {(
              [
                { num: 1, label: '1. Select Users' },
                { num: 2, label: '2. Select Access' },
                { num: 3, label: '3. Review' },
              ] as const
            ).map((s) => {
              const active = step === s.num;
              const done = step > s.num;
              return (
                <button
                  key={s.num}
                  type="button"
                  onClick={() => setStep(s.num)}
                  className="px-3.5 py-1.5 rounded-[4px] text-[13px] font-semibold cursor-pointer"
                  style={{
                    background: active ? '#0071a5' : done ? '#e6f4ea' : '#f1f5f9',
                    color: active ? '#ffffff' : done ? '#1e4620' : '#475569',
                    border: active ? '1px solid #005a8b' : '1px solid #cbd5e1',
                  }}
                >
                  {s.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setStep(3)}
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-[4px] text-[13px] font-semibold cursor-pointer"
            style={{ background: '#e6f4ea', border: '1px solid #66bb6a', color: '#1b5e20' }}
          >
            <ShoppingCart size={16} weight="bold" />
            <span>Cart ({cart.length})</span>
          </button>
        </div>
      </div>

      <main className="max-w-[1180px] mx-auto px-5 py-6">
        {result && (
          <div
            role="status"
            className="request-confirmation-banner mb-5 px-4 py-3 rounded-[4px] flex flex-wrap items-center justify-between gap-2"
            style={{ background: '#edf7ed', border: '1px solid #66bb6a', color: '#1b5e20' }}
          >
            <div className="flex items-center gap-2 text-[13.5px]">
              <CheckCircle size={18} weight="fill" />
              <span>
                Access Request Submitted · Request ID:{' '}
                <strong className="request-id font-mono">{result.requestId}</strong>
              </span>
              <span
                className="px-2 py-0.5 rounded-[12px] text-[11.5px] font-mono"
                style={{ background: '#fff8e1', color: '#92400e', border: '1px solid #ffe082' }}
              >
                {result.approvalStatus}
              </span>
            </div>
            <Link
              to="/mock-portals/sailpoint-approve"
              className="text-[12.5px] font-semibold underline"
              style={{ color: '#1b5e20' }}
            >
              Open in My Work · Approvals →
            </Link>
          </div>
        )}

        {/* STEP 1: Select Users */}
        {step === 1 && (
          <section
            className="rounded-[6px] p-5 flex flex-col gap-4"
            style={{ background: '#ffffff', border: '1px solid #d9e2ec' }}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-[18px] font-bold m-0" style={{ color: '#003366' }}>
                  Select Users
                </h1>
                <p className="text-[12.5px] mt-0.5 mb-0" style={{ color: '#52606d' }}>
                  Choose the identity or service account to receive AWS IAM access.
                </p>
              </div>
              <div className="relative">
                <input
                  id="userSearch"
                  name="userSearch"
                  type="text"
                  placeholder="Search identity…"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  className="h-[34px] pl-3 pr-8 rounded-[4px] text-[13px]"
                  style={{ border: '1px solid #cbd2d9', background: '#fff' }}
                />
                <span className="absolute right-2.5 top-1/2 -translate-y-1/2" style={{ color: '#616e7c' }}>
                  <MagnifyingGlass size={14} />
                </span>
              </div>
            </div>

            <table id="userGrid" className="w-full border-collapse text-[13px]">
              <thead>
                <tr style={{ background: '#f8fafc', borderBottom: '2px solid #d9e2ec', textAlign: 'left' }}>
                  <th className="p-2.5 w-10" />
                  <th className="p-2.5">Identity Name</th>
                  <th className="p-2.5">Role / Title</th>
                  <th className="p-2.5">Department</th>
                  <th className="p-2.5">Email</th>
                </tr>
              </thead>
              <tbody>
                {filteredIdentities.map((u) => {
                  const checked = selectedUserIds.includes(u.id);
                  return (
                    <tr key={u.id} style={{ borderBottom: '1px solid #e2e8f0' }}>
                      <td className="p-2.5">
                        <input
                          type="checkbox"
                          aria-label={`Select user ${u.name}`}
                          checked={checked}
                          onChange={() =>
                            setSelectedUserIds((prev) =>
                              checked ? prev.filter((id) => id !== u.id) : [...prev, u.id],
                            )
                          }
                        />
                      </td>
                      <td className="p-2.5 font-semibold" style={{ color: '#003366' }}>
                        {u.name}
                      </td>
                      <td className="p-2.5">{u.title}</td>
                      <td className="p-2.5">{u.dept}</td>
                      <td className="p-2.5 font-mono text-[12px]" style={{ color: '#52606d' }}>
                        {u.email}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                disabled={selectedUserIds.length === 0}
                onClick={() => setStep(2)}
                className="h-[36px] px-5 rounded-[4px] text-[13px] font-semibold cursor-pointer"
                style={{ background: '#0071a5', color: '#ffffff', border: 'none' }}
              >
                Next: Select Access →
              </button>
            </div>
          </section>
        )}

        {/* STEP 2: Select Access (Application + Environment + Entitlement Cards -> Add to Cart) */}
        {step === 2 && (
          <section
            className="rounded-[6px] p-5 flex flex-col gap-4"
            style={{ background: '#ffffff', border: '1px solid #d9e2ec' }}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-[18px] font-bold m-0" style={{ color: '#003366' }}>
                  Select Access
                </h1>
                <p className="text-[12.5px] mt-0.5 mb-0" style={{ color: '#52606d' }}>
                  Filter by Application &amp; Target Environment, then click Add to place entitlements into your cart.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 p-3.5 rounded-[4px]" style={{ background: '#f8fafc', border: '1px solid #e2e8f0' }}>
              <div className="flex flex-col gap-1">
                <label htmlFor="accessSearch" className="text-[12px] font-semibold" style={{ color: '#003366' }}>
                  Search Application
                </label>
                <input
                  id="accessSearch"
                  type="text"
                  placeholder="APP-012, APP-019…"
                  value={appSearch}
                  onChange={(e) => setAppSearch(e.target.value)}
                  className="h-[34px] px-2.5 rounded-[4px] text-[13px]"
                  style={{ background: '#fff', border: '1px solid #cbd2d9' }}
                />
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="applicationSelect" className="text-[12px] font-semibold" style={{ color: '#003366' }}>
                  Application
                </label>
                <select
                  id="applicationSelect"
                  name="application_id"
                  value={selectedApp?.appId ?? ''}
                  onChange={(e) => {
                    const found = apps.find((a) => a.appId === e.target.value) ?? null;
                    setSelectedApp(found);
                    setCart([]);
                  }}
                  className="h-[34px] px-2.5 rounded-[4px] text-[13px]"
                  style={{ background: '#fff', border: '1px solid #cbd2d9' }}
                >
                  {apps.map((a) => (
                    <option key={a.appId} value={a.appId}>
                      {a.appId} — {a.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="targetEnvSelect" className="text-[12px] font-semibold" style={{ color: '#003366' }}>
                  Target Cloud Environment
                </label>
                <select
                  id="targetEnvSelect"
                  name="targetEnvironment"
                  value={environment}
                  onChange={(e) => {
                    setEnvironment(e.target.value as 'dev' | 'uat' | 'prod');
                    setCart([]);
                  }}
                  className="h-[34px] px-2.5 rounded-[4px] text-[13px]"
                  style={{ background: '#fff', border: '1px solid #cbd2d9' }}
                >
                  <option value="prod">Production (prod)</option>
                  <option value="uat">UAT (uat)</option>
                  <option value="dev">Development (dev)</option>
                </select>
              </div>
            </div>

            {/* Entitlement Access Cards */}
            <div className="flex flex-col gap-2.5">
              {entLoading ? (
                <div className="py-6 text-center text-[13px]" style={{ color: '#616e7c' }}>
                  Loading entitlements…
                </div>
              ) : entitlements.length === 0 ? (
                <div className="py-6 text-center text-[13px]" style={{ color: '#616e7c' }}>
                  No entitlements available for {selectedApp?.appId} ({environment}).
                </div>
              ) : (
                entitlements.map((ent) => {
                  const inCart = cart.some((c) => c.entitlementId === ent.entitlementId);
                  return (
                    <div
                      key={ent.entitlementId}
                      className="p-3.5 rounded-[4px] flex flex-wrap items-center justify-between gap-3"
                      style={{
                        background: inCart ? '#f0fdf4' : '#ffffff',
                        border: inCart ? '1px solid #66bb6a' : '1px solid #d9e2ec',
                      }}
                    >
                      <div className="flex flex-col gap-0.5">
                        <div className="text-[14px] font-semibold" style={{ color: '#003366' }}>
                          {ent.displayName}
                        </div>
                        <div className="text-[12px] font-mono" style={{ color: '#52606d' }}>
                          {ent.entitlementId} · Region: {ent.region} · AWS Account: {ent.awsAccount} · AD: {ent.adGroup}
                        </div>
                      </div>

                      <div className="flex items-center gap-3">
                        <span
                          className="px-2 py-0.5 rounded-[12px] text-[11px] font-semibold uppercase"
                          style={{
                            background: ent.riskTag === 'elevated' ? '#fff8e1' : '#f1f5f9',
                            color: ent.riskTag === 'elevated' ? '#92400e' : '#475569',
                          }}
                        >
                          {ent.riskTag}
                        </span>
                        <button
                          type="button"
                          onClick={() => toggleCartItem(ent)}
                          className="h-[32px] px-3.5 rounded-[4px] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                          style={{
                            background: inCart ? '#2e7d32' : '#ffffff',
                            color: inCart ? '#ffffff' : '#0071a5',
                            border: inCart ? '1px solid #2e7d32' : '1px solid #0071a5',
                          }}
                        >
                          {inCart ? <Check size={14} weight="bold" /> : <Plus size={14} weight="bold" />}
                          <span>{inCart ? 'Added' : 'Add'}</span>
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="h-[36px] px-4 rounded-[4px] text-[13px] cursor-pointer"
                style={{ background: '#ffffff', border: '1px solid #cbd2d9', color: '#334e68' }}
              >
                ← Back
              </button>
              <button
                type="button"
                disabled={cart.length === 0}
                onClick={() => setStep(3)}
                className="h-[36px] px-5 rounded-[4px] text-[13px] font-semibold cursor-pointer"
                style={{
                  background: cart.length === 0 ? '#9fb3c8' : '#0071a5',
                  color: '#ffffff',
                  border: 'none',
                }}
              >
                Next: Review &amp; Submit ({cart.length}) →
              </button>
            </div>
          </section>
        )}

        {/* STEP 3: Review & Submit (Cart Grid + Sunrise/Sunset Modal + Shadow DOM Approver) */}
        {step === 3 && (
          <form
            id="reviewPanel"
            onSubmit={handleSubmit}
            noValidate
            className="rounded-[6px] p-5 flex flex-col gap-5"
            style={{ background: '#ffffff', border: '1px solid #d9e2ec' }}
          >
            <div>
              <h1 className="text-[18px] font-bold m-0" style={{ color: '#003366' }}>
                Review Access Request
              </h1>
              <p className="text-[12.5px] mt-0.5 mb-0" style={{ color: '#52606d' }}>
                Configure Sunrise/Sunset dates, access level, approver, and justification before submitting.
              </p>
            </div>

            {formError && (
              <div
                role="alert"
                className="px-4 py-3 rounded-[4px] flex items-center gap-2 text-[13px]"
                style={{ background: '#fdecea', border: '1px solid #f5c6cb', color: '#9b1c1c' }}
              >
                <WarningCircle size={17} weight="fill" />
                <span>{formError}</span>
              </div>
            )}

            {/* Cart Line Items Table */}
            <table id="requestItemsTable" className="w-full border-collapse text-[13px]">
              <thead>
                <tr style={{ background: '#f8fafc', borderBottom: '2px solid #d9e2ec', textAlign: 'left' }}>
                  <th className="p-2.5">Requested Entitlement</th>
                  <th className="p-2.5">Region / ID</th>
                  <th className="p-2.5">Sunrise / Sunset</th>
                  <th className="p-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {cart.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="p-4 text-center" style={{ color: '#616e7c' }}>
                      Your cart is empty. Return to Step 2 to add entitlements.
                    </td>
                  </tr>
                ) : (
                  cart.map((item) => (
                    <tr key={item.entitlementId} style={{ borderBottom: '1px solid #e2e8f0' }}>
                      <td className="p-2.5 font-semibold" style={{ color: '#003366' }}>
                        {item.displayName}
                      </td>
                      <td className="p-2.5 font-mono text-[12px]" style={{ color: '#52606d' }}>
                        {item.entitlementId} · {item.region}
                      </td>
                      <td className="p-2.5 font-mono text-[12px]">
                        {effectiveDate} {expirationDate ? `→ ${expirationDate}` : '(No sunset)'}
                      </td>
                      <td className="p-2.5 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            id={`dateButton_${item.entitlementId}`}
                            aria-label={`Set Sunrise and Sunset Dates for ${item.entitlementId}`}
                            onClick={() => setDateModalItem(item)}
                            className="h-[30px] px-2.5 rounded-[4px] text-[12px] inline-flex items-center gap-1 cursor-pointer"
                            style={{
                              background: expirationDate ? '#e6f4ea' : '#f1f5f9',
                              color: expirationDate ? '#1e4620' : '#003366',
                              border: '1px solid #cbd2d9',
                            }}
                          >
                            <CalendarBlank size={14} />
                            <span>Dates</span>
                          </button>
                          <button
                            type="button"
                            aria-label={`Remove ${item.entitlementId}`}
                            onClick={() => toggleCartItem(item)}
                            className="h-[30px] px-2 rounded-[4px] cursor-pointer"
                            style={{ background: '#fff', border: '1px solid #cbd2d9', color: '#c83c36' }}
                          >
                            <Trash size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>

            {/* Request Metadata */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
              <div className="flex flex-col gap-1">
                <label htmlFor="sp_ad_group" className="text-[12.5px] font-semibold" style={{ color: '#003366' }}>
                  Requested AD Group Name *
                </label>
                <input
                  id="sp_ad_group"
                  name="groupName"
                  type="text"
                  value={adGroupName}
                  onChange={(e) => setAdGroupName(e.target.value)}
                  className="h-[34px] px-2.5 rounded-[4px] text-[13px] font-mono"
                  style={{ border: `1px solid ${fieldErrors.adGroupName ? '#c83c36' : '#cbd2d9'}` }}
                />
              </div>

              <fieldset className="flex flex-col gap-1.5">
                <legend className="text-[12.5px] font-semibold mb-1" style={{ color: '#003366' }}>
                  Access Level *
                </legend>
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  {(['read-only', 'power-user', 'break-glass'] as const).map((lvl) => (
                    <label key={lvl} className="inline-flex items-center gap-1.5 text-[12.5px] cursor-pointer">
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
                {fieldErrors.expirationDate && (
                  <span className="text-[12px]" style={{ color: '#c83c36' }}>
                    {fieldErrors.expirationDate}
                  </span>
                )}
              </fieldset>

              <div>
                <div ref={shadowHostRef} />
                {fieldErrors.approverEmail && (
                  <span className="text-[12px]" style={{ color: '#c83c36' }}>
                    {fieldErrors.approverEmail}
                  </span>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
              <div className="flex flex-col gap-1">
                <label htmlFor="sp_duration" className="text-[12.5px] font-semibold" style={{ color: '#003366' }}>
                  Requested Duration (Days)
                </label>
                <input
                  id="sp_duration"
                  name="durationDays"
                  type="number"
                  min={1}
                  max={365}
                  value={durationDays}
                  onChange={(e) => setDurationDays(e.target.value)}
                  className="h-[34px] px-2.5 rounded-[4px] text-[13px] font-mono"
                  style={{ border: '1px solid #cbd2d9' }}
                />
              </div>

              {hasElevatedSelected && (
                <div className="pt-4 flex flex-col gap-1">
                  <label className="inline-flex items-center gap-2 text-[13px] cursor-pointer">
                    <input
                      type="checkbox"
                      name="sodAttestation"
                      checked={sodAttestation}
                      onChange={(e) => setSodAttestation(e.target.checked)}
                    />
                    <span>Confirm Segregation of Duties (SoD) policy check for elevated role *</span>
                  </label>
                  {fieldErrors.sodAttestation && (
                    <span className="text-[12px]" style={{ color: '#c83c36' }}>
                      {fieldErrors.sodAttestation}
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="sp_justification" className="text-[12.5px] font-semibold" style={{ color: '#003366' }}>
                Business Justification (min 15 chars) *
              </label>
              <textarea
                id="sp_justification"
                name="justification"
                rows={3}
                value={justification}
                onChange={(e) => setJustification(e.target.value)}
                placeholder="Provide migration wave and business justification…"
                className="p-2.5 rounded-[4px] text-[13px]"
                style={{ border: `1px solid ${fieldErrors.justification ? '#c83c36' : '#cbd2d9'}` }}
              />
              {fieldErrors.justification && (
                <span className="text-[12px]" style={{ color: '#c83c36' }}>
                  {fieldErrors.justification}
                </span>
              )}
            </div>

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={() => setStep(2)}
                className="h-[36px] px-4 rounded-[4px] text-[13px] cursor-pointer"
                style={{ background: '#ffffff', border: '1px solid #cbd2d9', color: '#334e68' }}
              >
                ← Back to Select Access
              </button>
              <button
                id="submitButton"
                type="submit"
                disabled={submitting}
                className="h-[36px] px-5 rounded-[4px] text-[13px] font-semibold cursor-pointer"
                style={{ background: '#0071a5', color: '#ffffff', border: 'none' }}
              >
                {submitting ? 'Submitting…' : 'Submit'}
              </button>
            </div>
          </form>
        )}
      </main>

      {/* Authentic SailPoint Sunrise / Sunset Modal Dialog */}
      {dateModalItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: 'rgba(0, 51, 102, 0.45)' }}
        >
          <div
            id="sunriseSunsetDialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="sunrise-modal-title"
            className="w-full max-w-[440px] rounded-[6px] overflow-hidden"
            style={{ background: '#ffffff', boxShadow: '0 20px 50px rgba(0,0,0,0.25)' }}
          >
            <div
              className="px-5 py-3.5 flex items-center justify-between"
              style={{ borderBottom: '1px solid #d9e2ec' }}
            >
              <h2 id="sunrise-modal-title" className="text-[15px] font-bold m-0" style={{ color: '#003366' }}>
                Set Sunrise / Sunset Dates
              </h2>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setDateModalItem(null)}
                className="cursor-pointer p-1"
                style={{ background: 'transparent', border: 'none', color: '#616e7c' }}
              >
                <X size={16} />
              </button>
            </div>
            <div className="px-5 py-4 flex flex-col gap-3 text-[13px]">
              <div className="text-[12px] font-mono" style={{ color: '#52606d' }}>
                {dateModalItem.displayName} ({dateModalItem.entitlementId})
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="startDateInput" className="font-semibold" style={{ color: '#003366' }}>
                  Sunrise Date (Effective)
                </label>
                <input
                  id="startDateInput"
                  name="startDate"
                  type="date"
                  value={effectiveDate}
                  onChange={(e) => setEffectiveDate(e.target.value)}
                  className="h-[34px] px-2.5 rounded-[4px]"
                  style={{ border: '1px solid #cbd2d9' }}
                />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="endDateInput" className="font-semibold" style={{ color: '#003366' }}>
                  Sunset Date (Expiration — required for Break-Glass)
                </label>
                <input
                  id="endDateInput"
                  name="endDate"
                  type="date"
                  value={expirationDate}
                  onChange={(e) => setExpirationDate(e.target.value)}
                  className="h-[34px] px-2.5 rounded-[4px]"
                  style={{ border: '1px solid #cbd2d9' }}
                />
              </div>
            </div>
            <div
              className="px-5 py-3 flex items-center justify-end gap-2"
              style={{ borderTop: '1px solid #d9e2ec', background: '#f8fafc' }}
            >
              <button
                type="button"
                onClick={() => setDateModalItem(null)}
                className="h-[34px] px-3.5 rounded-[4px] text-[13px] cursor-pointer"
                style={{ background: '#fff', border: '1px solid #cbd2d9', color: '#334e68' }}
              >
                Cancel
              </button>
              <button
                id="saveDate"
                type="button"
                onClick={() => setDateModalItem(null)}
                className="h-[34px] px-4 rounded-[4px] text-[13px] font-semibold cursor-pointer"
                style={{ background: '#0071a5', border: 'none', color: '#fff' }}
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import { CheckCircle, MagnifyingGlass, SpinnerGap, WarningCircle } from '@phosphor-icons/react';

interface CmdbItem {
  sysId: string;
  appId: string;
  name: string;
  tier: string;
  costCenter: string;
  assignmentGroup: string;
  region: string;
}

interface EnvOption {
  id: string;
  label: string;
  changeTemplate: string;
  requiresCab: boolean;
}

interface ServiceNowMockFormProps {
  onSubmitted?: () => void;
}

const CATALOG_ITEMS = [
  {
    sysId: '7f3c8e21a4b50912c3d4e5f6a7b8c9d0',
    title: 'AWS Cloud Onboarding — Standard Change',
    category: 'Cloud Migration Factory',
  },
  {
    sysId: '7f3c8e21a4b50912c3d4e5f6a7b8c9d1',
    title: 'Legacy Solaris Decommission — Standard Change',
    category: 'Infrastructure Retirement',
  },
] as const;

function readInitialPrefill() {
  const empty = {
    shortDescription: '',
    awsNamespace: '',
    costCenter: '',
    cmdbQuery: '',
    banner: null as string | null,
  };
  if (typeof window === 'undefined') return empty;
  const sp = new URLSearchParams(window.location.search);
  const rawVars = sp.get('sysparm_variable_values');
  if (!rawVars) return empty;
  try {
    const parsed = JSON.parse(rawVars) as Record<string, unknown>;
    const applied: string[] = [];
    const next = { ...empty };
    if (typeof parsed.short_description === 'string') {
      next.shortDescription = parsed.short_description;
      applied.push('short_description');
    }
    if (typeof parsed.aws_namespace === 'string') {
      next.awsNamespace = parsed.aws_namespace;
      applied.push('aws_namespace');
    }
    if (typeof parsed.cost_center === 'string') {
      next.costCenter = parsed.cost_center;
      applied.push('cost_center');
    }
    if (typeof parsed.cmdb_ci === 'string') {
      next.cmdbQuery = parsed.cmdb_ci;
      applied.push('cmdb_ci (needs lookup selection)');
    }
    if (applied.length > 0) {
      next.banner = `Deep-link prefilled: ${applied.join(', ')}`;
    }
    return next;
  } catch {
    return {
      ...empty,
      banner: 'Deep-link sysparm_variable_values JSON could not be parsed',
    };
  }
}

export function ServiceNowMockForm({ onSubmitted }: ServiceNowMockFormProps) {
  const [initialPrefill] = useState(readInitialPrefill);
  const [catalogItemSysId, setCatalogItemSysId] = useState<string>(() => {
    const sp = new URLSearchParams(window.location.search);
    const param = sp.get('sys_id');
    return param && /^[a-f0-9]{32}$/i.test(param) ? param : CATALOG_ITEMS[0].sysId;
  });

  // CMDB async combobox state
  const [cmdbQuery, setCmdbQuery] = useState(initialPrefill.cmdbQuery);
  const [cmdbResults, setCmdbResults] = useState<CmdbItem[]>([]);
  const [cmdbLoading, setCmdbLoading] = useState(false);
  const [cmdbOpen, setCmdbOpen] = useState(false);
  const [selectedCi, setSelectedCi] = useState<CmdbItem | null>(null);

  // Cascading environment state
  const [environments, setEnvironments] = useState<EnvOption[]>([]);
  const [envLoading, setEnvLoading] = useState(false);
  const [environmentId, setEnvironmentId] = useState('');
  const [costCenter, setCostCenter] = useState(initialPrefill.costCenter);
  const [assignmentGroup, setAssignmentGroup] = useState('');

  // Standard form fields
  const [shortDescription, setShortDescription] = useState(initialPrefill.shortDescription);
  const [awsNamespace, setAwsNamespace] = useState(initialPrefill.awsNamespace);
  const [changeType, setChangeType] = useState<'standard' | 'normal' | 'emergency'>('standard');
  const [cabMeetingDate, setCabMeetingDate] = useState('');
  const [rollbackMinutes, setRollbackMinutes] = useState('30');
  const [stakeholderEmail, setStakeholderEmail] = useState('sre-oncall@corp.internal');
  const [changeWindowStart, setChangeWindowStart] = useState('2026-12-05T02:00');
  const [changeWindowEnd, setChangeWindowEnd] = useState('2026-12-05T06:00');
  const [timezone, setTimezone] = useState('America/New_York');
  const [riskLevel, setRiskLevel] = useState<'low' | 'moderate' | 'high'>('moderate');
  const [requiresFirewall, setRequiresFirewall] = useState(false);
  const [firewallPorts, setFirewallPorts] = useState('');
  const [implementationPlan, setImplementationPlan] = useState('');

  // Submission & validation state
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<{ receipt: string; submittedAt: string } | null>(null);
  const prefillBanner = initialPrefill.banner;

  const envReqSeqRef = useRef(0);
  const cmdbReqSeqRef = useRef(0);

  // Fetch CMDB CIs whenever query changes or dropdown opens
  useEffect(() => {
    if (!cmdbOpen && cmdbQuery.trim() === '') return;
    const seq = ++cmdbReqSeqRef.current;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setCmdbLoading(true);
      void fetch(`/api/mock-portals/servicenow/cmdb?q=${encodeURIComponent(cmdbQuery.trim())}`, {
        signal: controller.signal,
      })
        .then((r) => r.json())
        .then((data: { items?: CmdbItem[] }) => {
          if (seq === cmdbReqSeqRef.current) {
            setCmdbResults(data.items ?? []);
            setCmdbLoading(false);
          }
        })
        .catch(() => {
          if (seq === cmdbReqSeqRef.current) {
            setCmdbLoading(false);
          }
        });
    }, 120);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [cmdbQuery, cmdbOpen]);

  // Cascading fetch of environments when selectedCi changes
  useEffect(() => {
    if (!selectedCi) return;
    const seq = ++envReqSeqRef.current;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setEnvLoading(true);
      void fetch(
        `/api/mock-portals/servicenow/environments?ciSysId=${encodeURIComponent(selectedCi.sysId)}`,
        { signal: controller.signal },
      )
        .then((r) => r.json())
        .then(
          (data: { environments?: EnvOption[]; costCenter?: string; assignmentGroup?: string }) => {
            if (seq !== envReqSeqRef.current) return;
            setEnvironments(data.environments ?? []);
            if (data.costCenter) setCostCenter(data.costCenter);
            if (data.assignmentGroup) setAssignmentGroup(data.assignmentGroup);
            setEnvLoading(false);
          },
        )
        .catch(() => {
          if (seq === envReqSeqRef.current) {
            setEnvLoading(false);
          }
        });
    }, 0);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [selectedCi]);

  const activeEnv = environments.find((e) => e.id === environmentId);

  const handleSelectCi = (item: CmdbItem) => {
    setSelectedCi(item);
    setEnvironmentId('');
    setEnvironments([]);
    setCmdbQuery(`${item.appId} — ${item.name} (${item.tier})`);
    setCmdbOpen(false);
    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next.cmdbCiSysId;
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFieldErrors({});
    setReceipt(null);
    setSubmitting(true);

    try {
      const res = await fetch('/api/mock-portals/servicenow/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          catalogItemSysId,
          cmdbCiSysId: selectedCi?.sysId ?? '',
          cmdbCiDisplay: cmdbQuery,
          environmentId,
          shortDescription,
          awsNamespace,
          costCenter,
          changeType,
          cabMeetingDate: changeType !== 'standard' ? cabMeetingDate : undefined,
          rollbackMinutes: changeType !== 'standard' ? Number(rollbackMinutes) : undefined,
          stakeholderEmail: stakeholderEmail.trim() || undefined,
          changeWindowStart,
          changeWindowEnd,
          timezone,
          riskLevel,
          requiresFirewall,
          firewallPorts: requiresFirewall ? firewallPorts : undefined,
          implementationPlan,
        }),
      });
      const data = (await res.json()) as {
        receipt?: string;
        submittedAt?: string;
        error?: string;
        fieldErrors?: Record<string, string>;
      };

      if (!res.ok) {
        setFormError(data.error ?? `HTTP ${res.status}`);
        setFieldErrors(data.fieldErrors ?? {});
      } else if (data.receipt) {
        setReceipt({ receipt: data.receipt, submittedAt: data.submittedAt ?? '' });
        onSubmitted?.();
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setSubmitting(false);
    }
  };

  const activeCatalog = CATALOG_ITEMS.find((c) => c.sysId === catalogItemSysId) ?? CATALOG_ITEMS[0];

  return (
    <div
      data-portal="servicenow"
      data-catalog-sys-id={catalogItemSysId}
      className="grid grid-cols-1 lg:grid-cols-[1fr_280px] gap-5"
    >
      <form
        onSubmit={handleSubmit}
        noValidate
        className="rounded-[8px] p-5 flex flex-col gap-4"
        style={{
          background: 'var(--bg-surface)',
          border: '1px solid var(--border-hairline)',
        }}
      >
        {/* Portal Header */}
        <div
          className="flex flex-wrap items-center justify-between gap-3 pb-3"
          style={{ borderBottom: '1px solid var(--border-hairline)' }}
        >
          <div>
            <div className="flex items-center gap-2">
              <span
                className="px-2 py-0.5 rounded-[4px] text-[10.5px] font-mono font-semibold"
                style={{ background: '#1e3a2f', color: '#6ee7b7' }}
              >
                ServiceNow ESC / SP
              </span>
              <span className="text-[11px] font-mono" style={{ color: 'var(--text-tertiary)' }}>
                sys_id={catalogItemSysId}
              </span>
            </div>
            <h2 className="text-[15px] font-semibold mt-1" style={{ color: 'var(--text-primary)' }}>
              {activeCatalog.title}
            </h2>
          </div>

          <div className="flex items-center gap-1.5">
            {CATALOG_ITEMS.map((item) => (
              <button
                key={item.sysId}
                type="button"
                data-testid={`sn-catalog-${item.sysId.slice(-2)}`}
                onClick={() => setCatalogItemSysId(item.sysId)}
                className="px-2.5 py-1 rounded-[5px] text-[11px] cursor-pointer"
                style={{
                  background:
                    catalogItemSysId === item.sysId ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                  color:
                    catalogItemSysId === item.sysId
                      ? 'var(--accent-text)'
                      : 'var(--text-secondary)',
                  border:
                    catalogItemSysId === item.sysId
                      ? '1px solid var(--accent-border)'
                      : '1px solid var(--border-hairline)',
                }}
              >
                {item.sysId.endsWith('d0') ? 'AWS Onboard (d0)' : 'Solaris Decomm (d1)'}
              </button>
            ))}
          </div>
        </div>

        {prefillBanner && (
          <div
            className="px-3 py-2 rounded-[6px] text-[12px]"
            style={{
              background: 'var(--accent-soft)',
              color: 'var(--accent-text)',
              border: '1px solid var(--accent-border)',
            }}
          >
            {prefillBanner}
          </div>
        )}

        {receipt && (
          <div
            role="status"
            className="request-confirmation-banner px-3.5 py-3 rounded-[6px] flex items-center justify-between gap-3"
            style={{
              background: 'var(--emerald-soft)',
              border: '1px solid rgba(52, 211, 153, 0.35)',
              color: 'var(--emerald-text)',
            }}
          >
            <div className="flex items-center gap-2 text-[12.5px]">
              <CheckCircle size={16} weight="fill" />
              <span>
                Request submitted successfully · Receipt:{' '}
                <strong className="request-id font-mono" data-testid="sn-receipt-id">
                  {receipt.receipt}
                </strong>
              </span>
            </div>
            <span className="text-[11px] font-mono opacity-80">{receipt.submittedAt}</span>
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

        {/* Row 1: Async Searchable CMDB CI Reference + Cascading Environment Select */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="relative flex flex-col gap-1">
            <label
              htmlFor="sn-cmdb-ci"
              className="text-[11.5px] font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              CMDB Configuration Item (API Reference) *
            </label>
            <div className="relative">
              <input
                id="sn-cmdb-ci"
                name="cmdb_ci"
                type="text"
                role="combobox"
                aria-expanded={cmdbOpen}
                aria-controls="sn-cmdb-listbox"
                aria-autocomplete="list"
                data-testid="sn-cmdb-input"
                placeholder="Search APP-012, Settlement, FX..."
                value={cmdbQuery}
                onFocus={() => setCmdbOpen(true)}
                onChange={(e) => {
                  setCmdbQuery(e.target.value);
                  setSelectedCi(null);
                  setEnvironmentId('');
                  setEnvironments([]);
                  setAssignmentGroup('');
                  setCmdbOpen(true);
                }}
                className="w-full h-8 pl-3 pr-8 rounded-[6px] text-[12.5px]"
                style={{
                  background: 'var(--bg-canvas)',
                  border: `1px solid ${fieldErrors.cmdbCiSysId ? 'var(--rose)' : 'var(--border-strong)'}`,
                  color: 'var(--text-primary)',
                }}
              />
              <span
                className="absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                style={{ color: 'var(--text-tertiary)' }}
              >
                {cmdbLoading ? (
                  <span className="inline-flex animate-spin">
                    <SpinnerGap size={14} />
                  </span>
                ) : (
                  <MagnifyingGlass size={14} />
                )}
              </span>
            </div>
            <input type="hidden" name="cmdb_ci_sys_id" value={selectedCi?.sysId ?? ''} />

            {cmdbOpen && (
              <ul
                id="sn-cmdb-listbox"
                role="listbox"
                data-testid="sn-cmdb-listbox"
                className="absolute left-0 right-0 top-[58px] z-30 max-h-52 overflow-y-auto rounded-[6px] py-1 shadow-xl"
                style={{
                  background: 'var(--bg-elevated)',
                  border: '1px solid var(--border-strong)',
                }}
              >
                {cmdbLoading ? (
                  <li className="px-3 py-2 text-[11.5px]" style={{ color: 'var(--text-tertiary)' }}>
                    Querying CMDB API…
                  </li>
                ) : cmdbResults.length === 0 ? (
                  <li className="px-3 py-2 text-[11.5px]" style={{ color: 'var(--text-tertiary)' }}>
                    No matching CMDB CIs
                  </li>
                ) : (
                  cmdbResults.map((item) => (
                    <li
                      key={item.sysId}
                      role="option"
                      aria-selected={selectedCi?.sysId === item.sysId}
                      data-testid={`sn-cmdb-opt-${item.appId}`}
                      data-sys-id={item.sysId}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleSelectCi(item);
                      }}
                      className="px-3 py-2 cursor-pointer hover:bg-white/5 flex flex-col gap-0.5"
                    >
                      <div className="flex items-center justify-between text-[12px]">
                        <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
                          {item.name}
                        </span>
                        <span
                          className="font-mono text-[11px]"
                          style={{ color: 'var(--accent-text)' }}
                        >
                          {item.appId}
                        </span>
                      </div>
                      <div
                        className="flex items-center justify-between text-[10.5px] font-mono"
                        style={{ color: 'var(--text-tertiary)' }}
                      >
                        <span>
                          {item.tier} · {item.region}
                        </span>
                        <span>sys:{item.sysId.slice(-6)}</span>
                      </div>
                    </li>
                  ))
                )}
              </ul>
            )}

            {selectedCi ? (
              <span className="text-[11px] font-mono" style={{ color: 'var(--emerald-text)' }}>
                Bound sys_id: {selectedCi.sysId}
              </span>
            ) : cmdbQuery.trim().length > 0 ? (
              <span className="text-[11px]" style={{ color: 'var(--amber-text)' }}>
                Must click a lookup option to bind internal sys_id
              </span>
            ) : null}
            {fieldErrors.cmdbCiSysId && (
              <span className="text-[11px]" style={{ color: 'var(--rose-text)' }}>
                {fieldErrors.cmdbCiSysId}
              </span>
            )}
          </div>

          <div className="flex flex-col gap-1">
            <label
              htmlFor="sn-environment"
              className="text-[11.5px] font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              Target AWS Environment (Cascading API) *
            </label>
            <select
              id="sn-environment"
              name="environment_id"
              data-testid="sn-environment-select"
              disabled={!selectedCi || envLoading}
              value={environmentId}
              onChange={(e) => setEnvironmentId(e.target.value)}
              className="h-8 px-2.5 rounded-[6px] text-[12.5px]"
              style={{
                background: 'var(--bg-canvas)',
                border: `1px solid ${fieldErrors.environmentId ? 'var(--rose)' : 'var(--border-strong)'}`,
                color: 'var(--text-primary)',
                opacity: !selectedCi || envLoading ? 0.6 : 1,
              }}
            >
              <option value="">
                {envLoading
                  ? 'Loading environments from CMDB…'
                  : !selectedCi
                    ? 'Select a CMDB CI first'
                    : '-- Select environment --'}
              </option>
              {environments.map((env) => (
                <option key={env.id} value={env.id}>
                  {env.label} ({env.changeTemplate})
                </option>
              ))}
            </select>
            {activeEnv && (
              <span className="text-[11px] font-mono" style={{ color: 'var(--text-tertiary)' }}>
                Template: {activeEnv.changeTemplate} · CAB:{' '}
                {activeEnv.requiresCab ? 'Required' : 'Auto'}
              </span>
            )}
            {fieldErrors.environmentId && (
              <span className="text-[11px]" style={{ color: 'var(--rose-text)' }}>
                {fieldErrors.environmentId}
              </span>
            )}
          </div>
        </div>

        {/* Row 2: Short Description + AWS Namespace */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="flex flex-col gap-1">
            <label
              htmlFor="sn-short-desc"
              className="text-[11.5px] font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              Short Description *
            </label>
            <input
              id="sn-short-desc"
              name="short_description"
              type="text"
              data-testid="sn-short-desc"
              placeholder="[Migration Factory] Standard AWS onboarding..."
              value={shortDescription}
              onChange={(e) => setShortDescription(e.target.value)}
              className="h-8 px-3 rounded-[6px] text-[12.5px]"
              style={{
                background: 'var(--bg-canvas)',
                border: `1px solid ${fieldErrors.shortDescription ? 'var(--rose)' : 'var(--border-strong)'}`,
                color: 'var(--text-primary)',
              }}
            />
            {fieldErrors.shortDescription && (
              <span className="text-[11px]" style={{ color: 'var(--rose-text)' }}>
                {fieldErrors.shortDescription}
              </span>
            )}
          </div>

          <div className="flex flex-col gap-1">
            <label
              htmlFor="sn-namespace"
              className="text-[11.5px] font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              AWS EKS Namespace *
            </label>
            <input
              id="sn-namespace"
              name="aws_namespace"
              type="text"
              data-testid="sn-namespace"
              placeholder="cus-app012-prod"
              value={awsNamespace}
              onChange={(e) => setAwsNamespace(e.target.value)}
              className="h-8 px-3 rounded-[6px] text-[12.5px] font-mono"
              style={{
                background: 'var(--bg-canvas)',
                border: `1px solid ${fieldErrors.awsNamespace ? 'var(--rose)' : 'var(--border-strong)'}`,
                color: 'var(--text-primary)',
              }}
            />
            {fieldErrors.awsNamespace && (
              <span className="text-[11px]" style={{ color: 'var(--rose-text)' }}>
                {fieldErrors.awsNamespace}
              </span>
            )}
          </div>
        </div>

        {/* Row 3: Readonly Derived Fields */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="flex flex-col gap-1">
            <label
              htmlFor="sn-cost-center"
              className="text-[11.5px] font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              Cost Center (Auto-Derived ReadOnly)
            </label>
            <input
              id="sn-cost-center"
              name="cost_center"
              type="text"
              readOnly
              value={costCenter}
              placeholder="Derived from CMDB CI"
              className="h-8 px-3 rounded-[6px] text-[12px] font-mono"
              style={{
                background: 'var(--bg-subtle)',
                border: '1px solid var(--border-hairline)',
                color: 'var(--text-secondary)',
              }}
            />
          </div>

          <div className="flex flex-col gap-1">
            <label
              htmlFor="sn-assignment-group"
              className="text-[11.5px] font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              Assignment Group (Auto-Derived ReadOnly)
            </label>
            <input
              id="sn-assignment-group"
              name="assignment_group"
              type="text"
              readOnly
              value={assignmentGroup}
              placeholder="Derived from CMDB CI"
              className="h-8 px-3 rounded-[6px] text-[12px] font-mono"
              style={{
                background: 'var(--bg-subtle)',
                border: '1px solid var(--border-hairline)',
                color: 'var(--text-secondary)',
              }}
            />
          </div>
        </div>

        {/* Row 3b: Change Type (Conditional CAB Date + Rollback Minutes) + Stakeholder Email */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
          <div className="flex flex-col gap-1">
            <label
              htmlFor="sn-change-type"
              className="text-[11.5px] font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              Change Type *
            </label>
            <select
              id="sn-change-type"
              name="change_type"
              data-testid="sn-change-type"
              value={changeType}
              onChange={(e) => setChangeType(e.target.value as 'standard' | 'normal' | 'emergency')}
              className="h-8 px-2.5 rounded-[6px] text-[12px]"
              style={{
                background: 'var(--bg-canvas)',
                border: '1px solid var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            >
              <option value="standard">Standard (Pre-Approved Template)</option>
              <option value="normal">Normal (Requires CAB Date &amp; Rollback SLA)</option>
              <option value="emergency">Emergency (Requires CAB Date &amp; Rollback SLA)</option>
            </select>
          </div>

          <div className="flex flex-col gap-1">
            <label
              htmlFor="sn-stakeholder-email"
              className="text-[11.5px] font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              Stakeholder Notification Email *
            </label>
            <input
              id="sn-stakeholder-email"
              name="stakeholder_email"
              type="email"
              value={stakeholderEmail}
              onChange={(e) => setStakeholderEmail(e.target.value)}
              className="h-8 px-3 rounded-[6px] text-[12px]"
              style={{
                background: 'var(--bg-canvas)',
                border: `1px solid ${fieldErrors.stakeholderEmail ? 'var(--rose)' : 'var(--border-strong)'}`,
                color: 'var(--text-primary)',
              }}
            />
          </div>

          {changeType !== 'standard' && (
            <div className="grid grid-cols-2 gap-2">
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="sn-cab-date"
                  className="text-[11.5px] font-medium"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  CAB Date *
                </label>
                <input
                  id="sn-cab-date"
                  name="cab_meeting_date"
                  type="date"
                  value={cabMeetingDate}
                  onChange={(e) => setCabMeetingDate(e.target.value)}
                  className="h-8 px-2 rounded-[6px] text-[11.5px] font-mono"
                  style={{
                    background: 'var(--bg-canvas)',
                    border: `1px solid ${fieldErrors.cabMeetingDate ? 'var(--rose)' : 'var(--border-strong)'}`,
                    color: 'var(--text-primary)',
                  }}
                />
              </div>
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="sn-rollback-min"
                  className="text-[11.5px] font-medium"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Rollback (min) *
                </label>
                <input
                  id="sn-rollback-min"
                  name="rollback_minutes"
                  type="number"
                  min={5}
                  max={240}
                  value={rollbackMinutes}
                  onChange={(e) => setRollbackMinutes(e.target.value)}
                  className="h-8 px-2 rounded-[6px] text-[12px] font-mono"
                  style={{
                    background: 'var(--bg-canvas)',
                    border: `1px solid ${fieldErrors.rollbackMinutes ? 'var(--rose)' : 'var(--border-strong)'}`,
                    color: 'var(--text-primary)',
                  }}
                />
              </div>
            </div>
          )}
        </div>

        {/* Row 4: Change Window Datetime + Timezone */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="flex flex-col gap-1">
            <label
              htmlFor="sn-window-start"
              className="text-[11.5px] font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              Change Window Start *
            </label>
            <input
              id="sn-window-start"
              name="change_window_start"
              type="datetime-local"
              value={changeWindowStart}
              onChange={(e) => setChangeWindowStart(e.target.value)}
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
              htmlFor="sn-window-end"
              className="text-[11.5px] font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              Change Window End *
            </label>
            <input
              id="sn-window-end"
              name="change_window_end"
              type="datetime-local"
              value={changeWindowEnd}
              onChange={(e) => setChangeWindowEnd(e.target.value)}
              className="h-8 px-2.5 rounded-[6px] text-[12px] font-mono"
              style={{
                background: 'var(--bg-canvas)',
                border: `1px solid ${fieldErrors.changeWindowEnd ? 'var(--rose)' : 'var(--border-strong)'}`,
                color: 'var(--text-primary)',
              }}
            />
            {fieldErrors.changeWindowEnd && (
              <span className="text-[11px]" style={{ color: 'var(--rose-text)' }}>
                {fieldErrors.changeWindowEnd}
              </span>
            )}
          </div>

          <div className="flex flex-col gap-1">
            <label
              htmlFor="sn-timezone"
              className="text-[11.5px] font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              Timezone *
            </label>
            <select
              id="sn-timezone"
              name="timezone"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              className="h-8 px-2.5 rounded-[6px] text-[12px]"
              style={{
                background: 'var(--bg-canvas)',
                border: '1px solid var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            >
              <option value="America/New_York">America/New_York (EST)</option>
              <option value="UTC">UTC</option>
              <option value="Europe/London">Europe/London (GMT)</option>
              <option value="Asia/Singapore">Asia/Singapore (SGT)</option>
            </select>
          </div>
        </div>

        {/* Row 5: Risk Level Radios + Conditional Firewall Checkbox */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
          <fieldset className="flex flex-col gap-1.5">
            <legend
              className="text-[11.5px] font-medium mb-1"
              style={{ color: 'var(--text-secondary)' }}
            >
              Change Risk Assessment *
            </legend>
            <div className="flex items-center gap-4">
              {(['low', 'moderate', 'high'] as const).map((lvl) => (
                <label
                  key={lvl}
                  className="inline-flex items-center gap-1.5 text-[12px] cursor-pointer capitalize"
                  style={{ color: 'var(--text-primary)' }}
                >
                  <input
                    type="radio"
                    name="risk_level"
                    value={lvl}
                    checked={riskLevel === lvl}
                    onChange={() => setRiskLevel(lvl)}
                  />
                  <span>{lvl}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <div className="flex flex-col gap-2">
            <label
              className="inline-flex items-center gap-2 text-[12px] cursor-pointer"
              style={{ color: 'var(--text-primary)' }}
            >
              <input
                type="checkbox"
                name="requires_firewall"
                data-testid="sn-requires-firewall"
                checked={requiresFirewall}
                onChange={(e) => setRequiresFirewall(e.target.checked)}
              />
              <span>Requires VPC Egress / DirectConnect Firewall Exception</span>
            </label>
            {requiresFirewall && (
              <div className="flex flex-col gap-1">
                <input
                  type="text"
                  name="firewall_ports"
                  data-testid="sn-firewall-ports"
                  placeholder="e.g. TCP 443, 5000 (Sybase TDS)"
                  value={firewallPorts}
                  onChange={(e) => setFirewallPorts(e.target.value)}
                  className="h-8 px-3 rounded-[6px] text-[12px] font-mono"
                  style={{
                    background: 'var(--bg-canvas)',
                    border: `1px solid ${fieldErrors.firewallPorts ? 'var(--rose)' : 'var(--border-strong)'}`,
                    color: 'var(--text-primary)',
                  }}
                />
                {fieldErrors.firewallPorts && (
                  <span className="text-[11px]" style={{ color: 'var(--rose-text)' }}>
                    {fieldErrors.firewallPorts}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Row 6: Implementation Plan */}
        <div className="flex flex-col gap-1">
          <label
            htmlFor="sn-impl-plan"
            className="text-[11.5px] font-medium"
            style={{ color: 'var(--text-secondary)' }}
          >
            Implementation &amp; Rollback Plan *
          </label>
          <textarea
            id="sn-impl-plan"
            name="implementation_plan"
            rows={3}
            data-testid="sn-impl-plan"
            placeholder="Describe deployment steps, health checks, and rollback triggers…"
            value={implementationPlan}
            onChange={(e) => setImplementationPlan(e.target.value)}
            className="p-2.5 rounded-[6px] text-[12.5px]"
            style={{
              background: 'var(--bg-canvas)',
              border: `1px solid ${fieldErrors.implementationPlan ? 'var(--rose)' : 'var(--border-strong)'}`,
              color: 'var(--text-primary)',
            }}
          />
          {fieldErrors.implementationPlan && (
            <span className="text-[11px]" style={{ color: 'var(--rose-text)' }}>
              {fieldErrors.implementationPlan}
            </span>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 pt-2">
          <button
            type="submit"
            disabled={submitting}
            data-testid="sn-submit-btn"
            className="btn-primary h-8 px-4 text-[12.5px]"
          >
            {submitting ? 'Submitting to ServiceNow…' : 'Order Now / Submit RITM'}
          </button>
        </div>
      </form>

      {/* Right Sidebar: Historical Distractor Ticket + Portal Hints */}
      <aside
        className="rounded-[8px] p-4 flex flex-col gap-3 self-start"
        style={{
          background: 'var(--bg-surface)',
          border: '1px solid var(--border-hairline)',
        }}
      >
        <div className="text-[12px] font-semibold" style={{ color: 'var(--text-primary)' }}>
          Recent Activity (Distractor)
        </div>
        <div
          className="rounded-[6px] p-3 text-[11.5px] flex flex-col gap-1"
          style={{
            background: 'var(--bg-subtle)',
            border: '1px solid var(--border-hairline)',
            color: 'var(--text-secondary)',
          }}
        >
          <div className="font-mono font-medium" style={{ color: 'var(--text-primary)' }}>
            RITM0840001
          </div>
          <div>Closed Complete · Legacy Firewall Rule</div>
          <div className="text-[10.5px]" style={{ color: 'var(--text-tertiary)' }}>
            (Tests that receipt extractor only reads the new confirmation banner)
          </div>
        </div>
        <div className="text-[11px] leading-relaxed" style={{ color: 'var(--text-tertiary)' }}>
          Controls tested: Async CMDB reference combobox with duplicate display names, cascading
          environment API select, readonly derived fields, datetime-local + timezone, radio group,
          conditional checkbox field, URL JSON prefill, and 422 server validation.
        </div>
      </aside>
    </div>
  );
}

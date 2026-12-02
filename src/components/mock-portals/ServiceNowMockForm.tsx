import { useEffect, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { CheckCircle, Clock, WarningCircle, X } from '@phosphor-icons/react';
import { Select2Field, type Select2Option } from './PortalChrome';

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
    subtitle: 'Provision AWS EKS namespace, IAM role governance, and CAB change ticket for Wave onboarding.',
  },
  {
    sysId: '7f3c8e21a4b50912c3d4e5f6a7b8c9d1',
    title: 'Legacy Solaris Decommission — Standard Change',
    subtitle: 'Schedule Solaris LDOM retirement and CMDB asset decommission after cloud cutover.',
  },
] as const;

// Realistic ServiceNow 32-char catalog variable sys_ids
const VAR_IDS = {
  cmdbCi: '9c1a40b2db100010a4e3f21b68961901',
  environment: '9c1a40b2db100010a4e3f21b68961902',
  shortDesc: '9c1a40b2db100010a4e3f21b68961903',
  namespace: '9c1a40b2db100010a4e3f21b68961904',
  costCenter: '9c1a40b2db100010a4e3f21b68961905',
  assignmentGroup: '9c1a40b2db100010a4e3f21b68961906',
  changeType: '9c1a40b2db100010a4e3f21b68961907',
  stakeholderEmail: '9c1a40b2db100010a4e3f21b68961908',
  cabDate: '9c1a40b2db100010a4e3f21b68961909',
  rollbackMin: '9c1a40b2db100010a4e3f21b6896190a',
  windowStart: '9c1a40b2db100010a4e3f21b6896190b',
  windowEnd: '9c1a40b2db100010a4e3f21b6896190c',
  timezone: '9c1a40b2db100010a4e3f21b6896190d',
  riskLevel: '9c1a40b2db100010a4e3f21b6896190e',
  requiresFirewall: '9c1a40b2db100010a4e3f21b6896190f',
  firewallPorts: '9c1a40b2db100010a4e3f21b68961910',
  implPlan: '9c1a40b2db100010a4e3f21b68961911',
} as const;

function readInitialPrefill() {
  const empty = {
    shortDescription: '',
    awsNamespace: '',
    costCenter: '',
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
    if (applied.length > 0) {
      next.banner = `Prefilled via sysparm_variable_values: ${applied.join(', ')}`;
    }
    return next;
  } catch {
    return { ...empty, banner: 'Invalid sysparm_variable_values JSON' };
  }
}

export function ServiceNowNavbar({ active }: { active: 'catalog' | 'approvals' }) {
  return (
    <header
      style={{
        background: '#293e40',
        color: '#ffffff',
        borderBottom: '3px solid #81b5a1',
      }}
    >
      <div className="max-w-[1180px] mx-auto px-5 h-[52px] flex items-center justify-between gap-4">
        <div className="flex items-center gap-6">
          <div className="flex items-center gap-1.5 font-semibold text-[16px] tracking-tight">
            <span>service</span>
            <span style={{ color: '#81b5a1' }}>now</span>
            <span
              className="ml-2 text-[11px] font-normal px-1.5 py-0.5 rounded-[3px]"
              style={{ background: 'rgba(255,255,255,0.12)', color: '#d9e2ec' }}
            >
              Employee Center
            </span>
          </div>
          <nav className="flex items-center gap-4 text-[13px]">
            <Link
              to="/mock-portals/servicenow"
              className="no-underline py-1"
              style={{
                color: active === 'catalog' ? '#ffffff' : '#bcccdc',
                borderBottom: active === 'catalog' ? '2px solid #81b5a1' : '2px solid transparent',
              }}
            >
              Service Catalog
            </Link>
            <Link
              to="/mock-portals/servicenow-approve"
              className="no-underline py-1"
              style={{
                color: active === 'approvals' ? '#ffffff' : '#bcccdc',
                borderBottom: active === 'approvals' ? '2px solid #81b5a1' : '2px solid transparent',
              }}
            >
              My Approvals
            </Link>
          </nav>
        </div>
        <div className="flex items-center gap-2 text-[12.5px]" style={{ color: '#d9e2ec' }}>
          <span
            className="w-6 h-6 rounded-full inline-flex items-center justify-center text-[11px] font-semibold"
            style={{ background: '#81b5a1', color: '#102a43' }}
          >
            EV
          </span>
          <span>Elena Vance</span>
        </div>
      </div>
    </header>
  );
}

export function ServiceNowMockForm({ onSubmitted }: ServiceNowMockFormProps) {
  const [initialPrefill] = useState(readInitialPrefill);
  const [catalogItemSysId, setCatalogItemSysId] = useState<string>(() => {
    const sp = new URLSearchParams(window.location.search);
    const param = sp.get('sys_id');
    return param && /^[a-f0-9]{32}$/i.test(param) ? param : CATALOG_ITEMS[0].sysId;
  });

  // Select2 CMDB Reference state
  const [cmdbItems, setCmdbItems] = useState<CmdbItem[]>([]);
  const [cmdbLoading, setCmdbLoading] = useState(false);
  const [selectedCi, setSelectedCi] = useState<CmdbItem | null>(null);

  // Cascading Environment Select2 state
  const [environments, setEnvironments] = useState<EnvOption[]>([]);
  const [envLoading, setEnvLoading] = useState(false);
  const [environmentId, setEnvironmentId] = useState('');
  const [costCenter, setCostCenter] = useState(initialPrefill.costCenter);
  const [assignmentGroup, setAssignmentGroup] = useState('');

  // Form variables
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

  // Order Confirmation Modal & Submission
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<{ receipt: string; submittedAt: string } | null>(null);

  const cmdbSeqRef = useRef(0);
  const envSeqRef = useRef(0);

  const searchCmdb = (q: string) => {
    const seq = ++cmdbSeqRef.current;
    setCmdbLoading(true);
    void fetch(`/api/mock-portals/servicenow/cmdb?q=${encodeURIComponent(q.trim())}`)
      .then((r) => r.json())
      .then((data: { items?: CmdbItem[] }) => {
        if (seq === cmdbSeqRef.current) {
          setCmdbItems(data.items ?? []);
          setCmdbLoading(false);
        }
      })
      .catch(() => {
        if (seq === cmdbSeqRef.current) setCmdbLoading(false);
      });
  };

  useEffect(() => {
    if (!selectedCi) return;
    const seq = ++envSeqRef.current;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setEnvLoading(true);
      void fetch(
        `/api/mock-portals/servicenow/environments?ciSysId=${encodeURIComponent(selectedCi.sysId)}`,
        { signal: controller.signal },
      )
        .then((r) => r.json())
        .then((data: { environments?: EnvOption[]; costCenter?: string; assignmentGroup?: string }) => {
          if (seq !== envSeqRef.current) return;
          setEnvironments(data.environments ?? []);
          if (data.costCenter) setCostCenter(data.costCenter);
          if (data.assignmentGroup) setAssignmentGroup(data.assignmentGroup);
          setEnvLoading(false);
        })
        .catch(() => {
          if (seq === envSeqRef.current) setEnvLoading(false);
        });
    }, 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [selectedCi]);

  const cmdbOptions: Select2Option[] = cmdbItems.map((ci) => ({
    value: ci.sysId,
    label: `${ci.appId} — ${ci.name}`,
    sublabel: `${ci.tier} · ${ci.region} · ${ci.costCenter}`,
  }));

  const envOptions: Select2Option[] = environments.map((env) => ({
    value: env.id,
    label: env.label,
    sublabel: `${env.changeTemplate} · CAB: ${env.requiresCab ? 'Required' : 'Standard'}`,
  }));

  const selectedEnv = environments.find((e) => e.id === environmentId) ?? null;
  const activeCatalog =
    CATALOG_ITEMS.find((c) => c.sysId === catalogItemSysId) ?? CATALOG_ITEMS[0];

  const executeOrderSubmit = async () => {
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
          cmdbCiDisplay: selectedCi ? `${selectedCi.appId} — ${selectedCi.name}` : '',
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
      setConfirmOpen(false);
      if (!res.ok) {
        setFormError(data.error ?? `HTTP ${res.status}`);
        setFieldErrors(data.fieldErrors ?? {});
      } else if (data.receipt) {
        setReceipt({ receipt: data.receipt, submittedAt: data.submittedAt ?? '' });
        onSubmitted?.();
      }
    } catch (err) {
      setConfirmOpen(false);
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
      <ServiceNowNavbar active="catalog" />

      {/* Breadcrumb Bar */}
      <div style={{ background: '#ffffff', borderBottom: '1px solid #e2e8f0' }}>
        <div
          className="max-w-[1180px] mx-auto px-5 py-2.5 flex items-center justify-between text-[12.5px]"
          style={{ color: '#52606d' }}
        >
          <div>
            Home <span className="mx-1.5">/</span> Service Catalog <span className="mx-1.5">/</span>{' '}
            Cloud Migration <span className="mx-1.5">/</span>{' '}
            <strong style={{ color: '#1f2933' }}>{activeCatalog.title}</strong>
          </div>
          <div className="flex items-center gap-2">
            {CATALOG_ITEMS.map((item) => (
              <button
                key={item.sysId}
                type="button"
                onClick={() => setCatalogItemSysId(item.sysId)}
                className="px-2.5 py-1 rounded-[4px] text-[11.5px] cursor-pointer"
                style={{
                  background: catalogItemSysId === item.sysId ? '#e6f4ea' : '#f1f5f9',
                  color: catalogItemSysId === item.sysId ? '#1e4620' : '#475569',
                  border:
                    catalogItemSysId === item.sysId
                      ? '1px solid #81b5a1'
                      : '1px solid #cbd5e1',
                }}
              >
                {item.sysId.endsWith('d0') ? 'AWS Onboarding' : 'Solaris Decommission'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Main Service Portal 2-Column Layout */}
      <main className="max-w-[1180px] mx-auto px-5 py-6 grid grid-cols-1 lg:grid-cols-[1fr_310px] gap-6 items-start">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setConfirmOpen(true);
          }}
          noValidate
          className="sc-cat-item panel panel-default rounded-[6px] overflow-hidden"
          style={{
            background: '#ffffff',
            border: '1px solid #d9e2ec',
            boxShadow: '0 1px 3px rgba(16,42,67,0.06)',
          }}
        >
          {/* Catalog Item Header */}
          <div className="p-5" style={{ borderBottom: '1px solid #e2e8f0', background: '#fbfcfd' }}>
            <h1 className="text-[20px] font-bold m-0" style={{ color: '#102a43' }}>
              {activeCatalog.title}
            </h1>
            <p className="text-[13px] mt-1 mb-0" style={{ color: '#52606d' }}>
              {activeCatalog.subtitle}
            </p>
          </div>

          <div className="p-5 flex flex-col gap-4">
            {initialPrefill.banner && (
              <div
                className="px-3.5 py-2.5 rounded-[4px] text-[12.5px]"
                style={{ background: '#e6f0fa', border: '1px solid #90cdf4', color: '#1e40af' }}
              >
                {initialPrefill.banner}
              </div>
            )}

            {receipt && (
              <div
                role="status"
                className="request-confirmation-banner px-4 py-3 rounded-[4px] flex flex-wrap items-center justify-between gap-2"
                style={{ background: '#edf7ed', border: '1px solid #81c784', color: '#1b5e20' }}
              >
                <div className="flex items-center gap-2 text-[13px]">
                  <CheckCircle size={18} weight="fill" />
                  <span>
                    Your request has been submitted. Request Number:{' '}
                    <strong className="request-id font-mono">{receipt.receipt}</strong>
                  </span>
                </div>
                <Link
                  to="/mock-portals/servicenow-approve"
                  className="text-[12px] font-semibold underline"
                  style={{ color: '#1b5e20' }}
                >
                  Open in My Approvals →
                </Link>
              </div>
            )}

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

            {/* Reference & Cascading Select2 Variables */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Select2Field
                id={`sp_formfield_IO:${VAR_IDS.cmdbCi}`}
                name={`IO:${VAR_IDS.cmdbCi}`}
                label="Configuration Item (CMDB CI)"
                required
                placeholder="Search CMDB CI (e.g. APP-012)…"
                valueLabel={selectedCi ? `${selectedCi.appId} — ${selectedCi.name}` : ''}
                options={cmdbOptions}
                loading={cmdbLoading}
                error={fieldErrors.cmdbCiSysId}
                onSearch={searchCmdb}
                onSelect={(opt) => {
                  const found = opt ? (cmdbItems.find((c) => c.sysId === opt.value) ?? null) : null;
                  setSelectedCi(found);
                  setEnvironmentId('');
                  setEnvironments([]);
                  if (!found) setAssignmentGroup('');
                }}
              />

              <Select2Field
                id={`sp_formfield_IO:${VAR_IDS.environment}`}
                name={`IO:${VAR_IDS.environment}`}
                label="Target AWS Environment"
                required
                disabled={!selectedCi || envLoading}
                searchable={false}
                placeholder={
                  envLoading
                    ? 'Loading environments…'
                    : !selectedCi
                      ? 'Select a Configuration Item first'
                      : '-- None --'
                }
                valueLabel={selectedEnv ? selectedEnv.label : ''}
                options={envOptions}
                loading={envLoading}
                error={fieldErrors.environmentId}
                onSelect={(opt) => setEnvironmentId(opt?.value ?? '')}
              />
            </div>

            {/* Short Description & Namespace */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="flex flex-col gap-1">
                <label
                  htmlFor={`sp_formfield_IO:${VAR_IDS.shortDesc}`}
                  className="text-[13px] font-semibold"
                  style={{ color: '#293e40' }}
                >
                  <span style={{ color: '#c83c36' }}>* </span>Short Description
                </label>
                <input
                  id={`sp_formfield_IO:${VAR_IDS.shortDesc}`}
                  name={`IO:${VAR_IDS.shortDesc}`}
                  type="text"
                  value={shortDescription}
                  onChange={(e) => setShortDescription(e.target.value)}
                  placeholder="AWS Standard Onboarding for APP-012"
                  className="h-[34px] px-2.5 rounded-[4px] text-[13px]"
                  style={{
                    background: '#ffffff',
                    border: `1px solid ${fieldErrors.shortDescription ? '#c83c36' : '#cbd2d9'}`,
                    color: '#1f2933',
                  }}
                />
                {fieldErrors.shortDescription && (
                  <span className="text-[12px]" style={{ color: '#c83c36' }}>
                    {fieldErrors.shortDescription}
                  </span>
                )}
              </div>

              <div className="flex flex-col gap-1">
                <label
                  htmlFor={`sp_formfield_IO:${VAR_IDS.namespace}`}
                  className="text-[13px] font-semibold"
                  style={{ color: '#293e40' }}
                >
                  <span style={{ color: '#c83c36' }}>* </span>AWS EKS Namespace
                </label>
                <input
                  id={`sp_formfield_IO:${VAR_IDS.namespace}`}
                  name={`IO:${VAR_IDS.namespace}`}
                  type="text"
                  value={awsNamespace}
                  onChange={(e) => setAwsNamespace(e.target.value)}
                  placeholder="cus-app012-prod"
                  className="h-[34px] px-2.5 rounded-[4px] text-[13px] font-mono"
                  style={{
                    background: '#ffffff',
                    border: `1px solid ${fieldErrors.awsNamespace ? '#c83c36' : '#cbd2d9'}`,
                    color: '#1f2933',
                  }}
                />
                {fieldErrors.awsNamespace && (
                  <span className="text-[12px]" style={{ color: '#c83c36' }}>
                    {fieldErrors.awsNamespace}
                  </span>
                )}
              </div>
            </div>

            {/* Auto-Populated Read-Only Variables */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="flex flex-col gap-1">
                <label
                  htmlFor={`sp_formfield_IO:${VAR_IDS.costCenter}`}
                  className="text-[13px] font-semibold"
                  style={{ color: '#52606d' }}
                >
                  Cost Center
                </label>
                <input
                  id={`sp_formfield_IO:${VAR_IDS.costCenter}`}
                  name={`IO:${VAR_IDS.costCenter}`}
                  type="text"
                  readOnly
                  value={costCenter}
                  placeholder="Auto-populated from CMDB"
                  className="h-[34px] px-2.5 rounded-[4px] text-[13px] font-mono"
                  style={{ background: '#eef2f6', border: '1px solid #d9e2ec', color: '#52606d' }}
                />
              </div>

              <div className="flex flex-col gap-1">
                <label
                  htmlFor={`sp_formfield_IO:${VAR_IDS.assignmentGroup}`}
                  className="text-[13px] font-semibold"
                  style={{ color: '#52606d' }}
                >
                  Assignment Group
                </label>
                <input
                  id={`sp_formfield_IO:${VAR_IDS.assignmentGroup}`}
                  name={`IO:${VAR_IDS.assignmentGroup}`}
                  type="text"
                  readOnly
                  value={assignmentGroup}
                  placeholder="Auto-populated from CMDB"
                  className="h-[34px] px-2.5 rounded-[4px] text-[13px] font-mono"
                  style={{ background: '#eef2f6', border: '1px solid #d9e2ec', color: '#52606d' }}
                />
              </div>
            </div>

            {/* Change Type + Stakeholder Email + Conditional CAB Fields */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Select2Field
                id={`sp_formfield_IO:${VAR_IDS.changeType}`}
                name={`IO:${VAR_IDS.changeType}`}
                label="Change Type"
                required
                searchable={false}
                placeholder="Select change type"
                valueLabel={
                  changeType === 'standard'
                    ? 'Standard (Pre-Approved)'
                    : changeType === 'normal'
                      ? 'Normal (CAB Required)'
                      : 'Emergency (ECAB Required)'
                }
                options={[
                  { value: 'standard', label: 'Standard (Pre-Approved)' },
                  { value: 'normal', label: 'Normal (CAB Required)' },
                  { value: 'emergency', label: 'Emergency (ECAB Required)' },
                ]}
                onSelect={(opt) =>
                  setChangeType((opt?.value as 'standard' | 'normal' | 'emergency') ?? 'standard')
                }
              />

              <div className="flex flex-col gap-1">
                <label
                  htmlFor={`sp_formfield_IO:${VAR_IDS.stakeholderEmail}`}
                  className="text-[13px] font-semibold"
                  style={{ color: '#293e40' }}
                >
                  Stakeholder Notification Email
                </label>
                <input
                  id={`sp_formfield_IO:${VAR_IDS.stakeholderEmail}`}
                  name={`IO:${VAR_IDS.stakeholderEmail}`}
                  type="email"
                  value={stakeholderEmail}
                  onChange={(e) => setStakeholderEmail(e.target.value)}
                  className="h-[34px] px-2.5 rounded-[4px] text-[13px]"
                  style={{ background: '#ffffff', border: '1px solid #cbd2d9', color: '#1f2933' }}
                />
              </div>
            </div>

            {changeType !== 'standard' && (
              <div
                className="grid grid-cols-1 md:grid-cols-2 gap-4 p-3.5 rounded-[4px]"
                style={{ background: '#fff8e1', border: '1px solid #ffe082' }}
              >
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor={`sp_formfield_IO:${VAR_IDS.cabDate}`}
                    className="text-[13px] font-semibold"
                    style={{ color: '#293e40' }}
                  >
                    <span style={{ color: '#c83c36' }}>* </span>CAB Meeting Date
                  </label>
                  <input
                    id={`sp_formfield_IO:${VAR_IDS.cabDate}`}
                    name={`IO:${VAR_IDS.cabDate}`}
                    type="date"
                    value={cabMeetingDate}
                    onChange={(e) => setCabMeetingDate(e.target.value)}
                    className="h-[34px] px-2.5 rounded-[4px] text-[13px]"
                    style={{
                      background: '#ffffff',
                      border: `1px solid ${fieldErrors.cabMeetingDate ? '#c83c36' : '#cbd2d9'}`,
                    }}
                  />
                  {fieldErrors.cabMeetingDate && (
                    <span className="text-[12px]" style={{ color: '#c83c36' }}>
                      {fieldErrors.cabMeetingDate}
                    </span>
                  )}
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor={`sp_formfield_IO:${VAR_IDS.rollbackMin}`}
                    className="text-[13px] font-semibold"
                    style={{ color: '#293e40' }}
                  >
                    <span style={{ color: '#c83c36' }}>* </span>Estimated Rollback (Minutes)
                  </label>
                  <input
                    id={`sp_formfield_IO:${VAR_IDS.rollbackMin}`}
                    name={`IO:${VAR_IDS.rollbackMin}`}
                    type="number"
                    min={5}
                    max={240}
                    value={rollbackMinutes}
                    onChange={(e) => setRollbackMinutes(e.target.value)}
                    className="h-[34px] px-2.5 rounded-[4px] text-[13px]"
                    style={{ background: '#ffffff', border: '1px solid #cbd2d9' }}
                  />
                </div>
              </div>
            )}

            {/* Planned Start / End / Timezone */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="flex flex-col gap-1">
                <label
                  htmlFor={`sp_formfield_IO:${VAR_IDS.windowStart}`}
                  className="text-[13px] font-semibold"
                  style={{ color: '#293e40' }}
                >
                  <span style={{ color: '#c83c36' }}>* </span>Planned Start Date
                </label>
                <input
                  id={`sp_formfield_IO:${VAR_IDS.windowStart}`}
                  name={`IO:${VAR_IDS.windowStart}`}
                  type="datetime-local"
                  value={changeWindowStart}
                  onChange={(e) => setChangeWindowStart(e.target.value)}
                  className="h-[34px] px-2 rounded-[4px] text-[12.5px]"
                  style={{ background: '#ffffff', border: '1px solid #cbd2d9' }}
                />
              </div>

              <div className="flex flex-col gap-1">
                <label
                  htmlFor={`sp_formfield_IO:${VAR_IDS.windowEnd}`}
                  className="text-[13px] font-semibold"
                  style={{ color: '#293e40' }}
                >
                  <span style={{ color: '#c83c36' }}>* </span>Planned End Date
                </label>
                <input
                  id={`sp_formfield_IO:${VAR_IDS.windowEnd}`}
                  name={`IO:${VAR_IDS.windowEnd}`}
                  type="datetime-local"
                  value={changeWindowEnd}
                  onChange={(e) => setChangeWindowEnd(e.target.value)}
                  className="h-[34px] px-2 rounded-[4px] text-[12.5px]"
                  style={{
                    background: '#ffffff',
                    border: `1px solid ${fieldErrors.changeWindowEnd ? '#c83c36' : '#cbd2d9'}`,
                  }}
                />
                {fieldErrors.changeWindowEnd && (
                  <span className="text-[12px]" style={{ color: '#c83c36' }}>
                    {fieldErrors.changeWindowEnd}
                  </span>
                )}
              </div>

              <Select2Field
                id={`sp_formfield_IO:${VAR_IDS.timezone}`}
                name={`IO:${VAR_IDS.timezone}`}
                label="Timezone"
                required
                searchable={false}
                placeholder="Select timezone"
                valueLabel={timezone}
                options={[
                  { value: 'America/New_York', label: 'America/New_York' },
                  { value: 'UTC', label: 'UTC' },
                  { value: 'Europe/London', label: 'Europe/London' },
                  { value: 'Asia/Singapore', label: 'Asia/Singapore' },
                ]}
                onSelect={(opt) => setTimezone(opt?.value ?? 'America/New_York')}
              />
            </div>

            {/* Risk Radio + Firewall Checkbox */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start pt-1">
              <fieldset className="flex flex-col gap-1.5">
                <legend className="text-[13px] font-semibold mb-1" style={{ color: '#293e40' }}>
                  <span style={{ color: '#c83c36' }}>* </span>Risk Assessment
                </legend>
                <div className="flex items-center gap-4">
                  {(['low', 'moderate', 'high'] as const).map((lvl) => (
                    <label key={lvl} className="inline-flex items-center gap-1.5 text-[13px] cursor-pointer capitalize">
                      <input
                        type="radio"
                        name={`IO:${VAR_IDS.riskLevel}`}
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
                <label className="inline-flex items-center gap-2 text-[13px] cursor-pointer">
                  <input
                    type="checkbox"
                    name={`IO:${VAR_IDS.requiresFirewall}`}
                    checked={requiresFirewall}
                    onChange={(e) => setRequiresFirewall(e.target.checked)}
                  />
                  <span>Requires VPC Egress / Firewall Exception</span>
                </label>
                {requiresFirewall && (
                  <div className="flex flex-col gap-1">
                    <input
                      id={`sp_formfield_IO:${VAR_IDS.firewallPorts}`}
                      name={`IO:${VAR_IDS.firewallPorts}`}
                      type="text"
                      aria-label="Firewall Ports"
                      placeholder="e.g. TCP 443, 5000 (Sybase TDS)"
                      value={firewallPorts}
                      onChange={(e) => setFirewallPorts(e.target.value)}
                      className="h-[34px] px-2.5 rounded-[4px] text-[13px] font-mono"
                      style={{
                        background: '#ffffff',
                        border: `1px solid ${fieldErrors.firewallPorts ? '#c83c36' : '#cbd2d9'}`,
                      }}
                    />
                    {fieldErrors.firewallPorts && (
                      <span className="text-[12px]" style={{ color: '#c83c36' }}>
                        {fieldErrors.firewallPorts}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Implementation Plan */}
            <div className="flex flex-col gap-1">
              <label
                htmlFor={`sp_formfield_IO:${VAR_IDS.implPlan}`}
                className="text-[13px] font-semibold"
                style={{ color: '#293e40' }}
              >
                <span style={{ color: '#c83c36' }}>* </span>Implementation &amp; Backout Plan
              </label>
              <textarea
                id={`sp_formfield_IO:${VAR_IDS.implPlan}`}
                name={`IO:${VAR_IDS.implPlan}`}
                rows={4}
                value={implementationPlan}
                onChange={(e) => setImplementationPlan(e.target.value)}
                placeholder="Provide step-by-step rollout, validation checks, and rollback criteria…"
                className="p-2.5 rounded-[4px] text-[13px]"
                style={{
                  background: '#ffffff',
                  border: `1px solid ${fieldErrors.implementationPlan ? '#c83c36' : '#cbd2d9'}`,
                }}
              />
              {fieldErrors.implementationPlan && (
                <span className="text-[12px]" style={{ color: '#c83c36' }}>
                  {fieldErrors.implementationPlan}
                </span>
              )}
            </div>
          </div>
        </form>

        {/* Right Sidebar: Authentic ServiceNow Order Now Card */}
        <aside className="flex flex-col gap-4">
          <div
            className="rounded-[6px] p-4 flex flex-col gap-3"
            style={{
              background: '#ffffff',
              border: '1px solid #d9e2ec',
              boxShadow: '0 1px 3px rgba(16,42,67,0.06)',
            }}
          >
            <div className="flex items-center justify-between text-[13px]" style={{ color: '#52606d' }}>
              <span className="inline-flex items-center gap-1.5">
                <Clock size={15} />
                Delivery Time
              </span>
              <strong style={{ color: '#1f2933' }}>2 Business Days</strong>
            </div>
            <div className="flex items-center justify-between text-[13px]" style={{ color: '#52606d' }}>
              <span>Quantity</span>
              <strong style={{ color: '#1f2933' }}>1</strong>
            </div>
            <hr style={{ border: 'none', borderTop: '1px solid #e2e8f0', margin: '2px 0' }} />
            <button
              type="button"
              onClick={() => setConfirmOpen(true)}
              disabled={submitting}
              className="w-full h-[38px] rounded-[4px] text-[13.5px] font-semibold cursor-pointer"
              style={{
                background: '#278efc',
                color: '#ffffff',
                border: '1px solid #1b7ae0',
              }}
            >
              Order Now
            </button>
            <button
              type="button"
              onClick={() => setConfirmOpen(true)}
              className="w-full h-[36px] rounded-[4px] text-[13px] font-medium cursor-pointer"
              style={{
                background: '#ffffff',
                color: '#293e40',
                border: '1px solid #cbd2d9',
              }}
            >
              Add to Cart
            </button>
          </div>

          <div
            className="rounded-[6px] p-4 flex flex-col gap-2"
            style={{ background: '#ffffff', border: '1px solid #d9e2ec' }}
          >
            <div className="text-[12.5px] font-bold" style={{ color: '#293e40' }}>
              My Open Requests
            </div>
            <div
              className="p-2.5 rounded-[4px] text-[12px]"
              style={{ background: '#f8fafc', border: '1px solid #e2e8f0' }}
            >
              <div className="font-mono font-semibold" style={{ color: '#1f2933' }}>
                RITM0840001
              </div>
              <div style={{ color: '#52606d' }}>Closed Complete · Legacy Egress Rule</div>
            </div>
          </div>
        </aside>
      </main>

      {/* Authentic ServiceNow Order Confirmation Modal */}
      {confirmOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: 'rgba(16, 42, 67, 0.45)' }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="sn-order-modal-title"
            className="modal-dialog w-full max-w-[480px] rounded-[6px] overflow-hidden"
            style={{ background: '#ffffff', boxShadow: '0 20px 50px rgba(0,0,0,0.25)' }}
          >
            <div
              className="px-5 py-3.5 flex items-center justify-between"
              style={{ borderBottom: '1px solid #e2e8f0' }}
            >
              <h2 id="sn-order-modal-title" className="text-[16px] font-bold m-0" style={{ color: '#102a43' }}>
                Order Confirmation
              </h2>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setConfirmOpen(false)}
                className="cursor-pointer p-1"
                style={{ color: '#616e7c', background: 'transparent', border: 'none' }}
              >
                <X size={16} />
              </button>
            </div>
            <div className="px-5 py-4 text-[13px] flex flex-col gap-2" style={{ color: '#334e68' }}>
              <p className="m-0">
                Confirm submission of <strong>{activeCatalog.title}</strong>?
              </p>
              <div
                className="p-3 rounded-[4px] text-[12px] font-mono"
                style={{ background: '#f8fafc', border: '1px solid #e2e8f0' }}
              >
                <div>CI: {selectedCi ? `${selectedCi.appId} (${selectedCi.name})` : '(Not selected)'}</div>
                <div>Environment: {selectedEnv?.label ?? '(Not selected)'}</div>
                <div>Change Type: {changeType}</div>
              </div>
            </div>
            <div
              className="px-5 py-3 flex items-center justify-end gap-2"
              style={{ borderTop: '1px solid #e2e8f0', background: '#f8fafc' }}
            >
              <button
                type="button"
                onClick={() => setConfirmOpen(false)}
                className="h-[34px] px-3.5 rounded-[4px] text-[13px] cursor-pointer"
                style={{ background: '#ffffff', border: '1px solid #cbd2d9', color: '#334e68' }}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void executeOrderSubmit()}
                className="h-[34px] px-4 rounded-[4px] text-[13px] font-semibold cursor-pointer"
                style={{ background: '#278efc', border: '1px solid #1b7ae0', color: '#ffffff' }}
              >
                {submitting ? 'Submitting…' : 'Checkout'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

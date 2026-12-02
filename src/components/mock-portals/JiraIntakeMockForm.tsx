import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CaretDown, CheckCircle, WarningCircle, X } from '@phosphor-icons/react';

interface JiraProject {
  projectKey: string;
  projectId: string;
  name: string;
  lead: string;
}

interface JiraMeta {
  project: JiraProject;
  issueTypes: string[];
  requestTypes: Array<{ id: string; label: string }>;
  components: Array<{ id: string; name: string }>;
  assignees: Array<{ accountId: string; displayName: string; team: string }>;
  dynamicRequiredFields: string[];
}

interface JiraIntakeMockFormProps {
  onSubmitted?: () => void;
}

interface AtlaskitOption {
  value: string;
  label: string;
  sublabel?: string;
}

function AtlaskitSingleSelect({
  containerId,
  label,
  required,
  disabled,
  placeholder,
  valueLabel,
  options,
  loading,
  error,
  onSearch,
  onSelect,
}: {
  containerId: string;
  label: string;
  required?: boolean;
  disabled?: boolean;
  placeholder: string;
  valueLabel: string;
  options: AtlaskitOption[];
  loading?: boolean;
  error?: string;
  onSearch?: (q: string) => void;
  onSelect: (opt: AtlaskitOption | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [inputVal, setInputVal] = useState('');
  const [rect, setRect] = useState<{ top: number; left: number; width: number } | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const listboxId = useId();

  const openMenu = () => {
    if (disabled) return;
    if (boxRef.current) {
      const r = boxRef.current.getBoundingClientRect();
      setRect({ top: r.bottom + window.scrollY + 4, left: r.left + window.scrollX, width: r.width });
    }
    setOpen(true);
    onSearch?.(inputVal);
  };

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (boxRef.current?.contains(target) || document.getElementById(listboxId)?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open, listboxId]);

  const filtered = onSearch
    ? options
    : options.filter((o) =>
        `${o.label} ${o.sublabel ?? ''}`.toLowerCase().includes(inputVal.trim().toLowerCase()),
      );

  const menu =
    open && rect
      ? createPortal(
          <div
            id={listboxId}
            role="listbox"
            aria-label={label}
            className="atlaskit-select__menu"
            style={{
              position: 'absolute',
              top: rect.top,
              left: rect.left,
              width: rect.width,
              zIndex: 9999,
              background: '#FFFFFF',
              borderRadius: '4px',
              boxShadow: '0 4px 16px rgba(9, 30, 66, 0.25), 0 0 1px rgba(9, 30, 66, 0.31)',
              padding: '4px 0',
              maxHeight: '220px',
              overflowY: 'auto',
              fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
            }}
          >
            {loading ? (
              <div style={{ padding: '8px 12px', fontSize: '13px', color: '#6B778C' }}>Loading…</div>
            ) : filtered.length === 0 ? (
              <div style={{ padding: '8px 12px', fontSize: '13px', color: '#6B778C' }}>No options</div>
            ) : (
              filtered.map((opt) => (
                <div
                  key={opt.value}
                  role="option"
                  aria-selected={valueLabel === opt.label}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onSelect(opt);
                    setInputVal('');
                    setOpen(false);
                  }}
                  style={{
                    padding: '8px 12px',
                    cursor: 'pointer',
                    fontSize: '13.5px',
                    color: '#172B4D',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = '#DEEBFF';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = 'transparent';
                  }}
                >
                  <div style={{ fontWeight: 500 }}>{opt.label}</div>
                  {opt.sublabel && (
                    <div style={{ fontSize: '11.5px', color: '#5E6C84' }}>{opt.sublabel}</div>
                  )}
                </div>
              ))
            )}
          </div>,
          document.body,
        )
      : null;

  return (
    <div id={containerId} className="flex flex-col gap-1.5">
      <label
        htmlFor={`${containerId}-input`}
        className="text-[12.5px] font-semibold"
        style={{ color: '#42526E' }}
      >
        {label}
        {required && <span style={{ color: '#DE350B', marginLeft: '2px' }}>*</span>}
      </label>
      <div
        ref={boxRef}
        onClick={openMenu}
        className="atlaskit-select__control min-h-[38px] px-2.5 rounded-[3px] flex items-center justify-between gap-2"
        style={{
          background: disabled ? '#F4F5F7' : '#FAFBFC',
          border: `2px solid ${error ? '#DE350B' : open ? '#4C9AFF' : '#DFE1E6'}`,
          cursor: disabled ? 'not-allowed' : 'text',
        }}
      >
        <input
          id={`${containerId}-input`}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-label={label}
          disabled={disabled}
          placeholder={valueLabel || placeholder}
          value={open ? inputVal : valueLabel}
          onFocus={openMenu}
          onChange={(e) => {
            setInputVal(e.target.value);
            onSearch?.(e.target.value);
            if (!open) openMenu();
          }}
          className="w-full text-[13.5px] outline-none"
          style={{
            background: 'transparent',
            border: 'none',
            color: '#172B4D',
          }}
        />
        <span style={{ color: '#42526E', flexShrink: 0, display: 'inline-flex' }}>
          <CaretDown size={14} />
        </span>
      </div>
      {error && (
        <span className="text-[12px]" style={{ color: '#DE350B' }}>
          {error}
        </span>
      )}
      {menu}
    </div>
  );
}

export function JiraIntakeMockForm({ onSubmitted }: JiraIntakeMockFormProps) {
  const opKeyRef = useRef<string | null>(null);
  const descEditorRef = useRef<HTMLDivElement | null>(null);
  const compBoxRef = useRef<HTMLDivElement | null>(null);
  const compListboxId = useId();

  // Project & Cascading Meta
  const [projects, setProjects] = useState<JiraProject[]>([]);
  const [projectLoading, setProjectLoading] = useState(false);
  const [selectedProject, setSelectedProject] = useState<JiraProject | null>(null);

  const [meta, setMeta] = useState<JiraMeta | null>(null);
  const [metaLoading, setMetaLoading] = useState(false);
  const [issueType, setIssueType] = useState<
    'Migration Wave Intake' | 'IAM Access Exception' | 'Firewall Rule Request'
  >('Migration Wave Intake');
  const [requestType, setRequestType] = useState('');

  // Multi-select Atlaskit Components
  const [compOpen, setCompOpen] = useState(false);
  const [compSearch, setCompSearch] = useState('');
  const [compRect, setCompRect] = useState<{ top: number; left: number; width: number } | null>(null);
  const [selectedComponentIds, setSelectedComponentIds] = useState<string[]>([]);

  // Other Fields
  const [assigneeAccountId, setAssigneeAccountId] = useState('');
  const [summary, setSummary] = useState('');
  const [priority, setPriority] = useState<'P1' | 'P2' | 'P3'>('P2');
  const [dueDate, setDueDate] = useState('2026-12-15');
  const [targetCutoverDate, setTargetCutoverDate] = useState('2027-01-18');
  const [sybaseDependency, setSybaseDependency] = useState(true);
  const [runbookUrl, setRunbookUrl] = useState('');
  const [descriptionHtml, setDescriptionHtml] = useState('');
  const [complianceAttested, setComplianceAttested] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [createdIssue, setCreatedIssue] = useState<{
    issueKey: string;
    issueUrl: string;
    deduplicated: boolean;
  } | null>(null);

  const searchProjects = (q: string) => {
    setProjectLoading(true);
    void fetch(`/api/mock-portals/jira/projects?q=${encodeURIComponent(q.trim())}`)
      .then((r) => r.json())
      .then((data: { items?: JiraProject[] }) => {
        setProjects(data.items ?? []);
        setProjectLoading(false);
      })
      .catch(() => setProjectLoading(false));
  };

  useEffect(() => {
    if (!selectedProject) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setMetaLoading(true);
      void fetch(
        `/api/mock-portals/jira/meta?projectKey=${encodeURIComponent(selectedProject.projectKey)}&issueType=${encodeURIComponent(issueType)}`,
        { signal: controller.signal },
      )
        .then((r) => r.json())
        .then((data: JiraMeta) => {
          setMeta(data);
          setRequestType(data.requestTypes?.[0]?.id ?? '');
          setMetaLoading(false);
        })
        .catch(() => setMetaLoading(false));
    }, 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [selectedProject, issueType]);

  useEffect(() => {
    if (!compOpen) return;
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node | null;
      if (compBoxRef.current?.contains(t) || document.getElementById(compListboxId)?.contains(t)) {
        return;
      }
      setCompOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [compOpen, compListboxId]);

  const openCompMenu = () => {
    if (!meta) return;
    if (compBoxRef.current) {
      const r = compBoxRef.current.getBoundingClientRect();
      setCompRect({ top: r.bottom + window.scrollY + 4, left: r.left + window.scrollX, width: r.width });
    }
    setCompOpen(true);
  };

  const toggleComponent = (id: string) => {
    setSelectedComponentIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFieldErrors({});
    setSubmitting(true);

    const textBody = (descEditorRef.current?.innerText ?? descriptionHtml).trim();
    setDescriptionHtml(textBody);

    if (!opKeyRef.current) {
      opKeyRef.current = `jira-op-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    }

    try {
      const res = await fetch('/api/mock-portals/jira/submit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': opKeyRef.current,
        },
        body: JSON.stringify({
          projectKey: selectedProject?.projectKey ?? '',
          projectId: selectedProject?.projectId ?? '',
          issueType,
          requestType,
          summary,
          componentIds: selectedComponentIds,
          assigneeAccountId,
          priority,
          dueDate,
          descriptionHtml: textBody,
          complianceAttested,
          targetCutoverDate: issueType === 'Migration Wave Intake' ? targetCutoverDate : undefined,
          sybaseDependency: issueType === 'Migration Wave Intake' ? sybaseDependency : undefined,
          runbookUrl: issueType === 'Migration Wave Intake' ? runbookUrl : undefined,
        }),
      });
      const data = (await res.json()) as {
        issueKey?: string;
        issueUrl?: string;
        deduplicated?: boolean;
        error?: string;
        fieldErrors?: Record<string, string>;
      };
      if (!res.ok) {
        setFormError(data.error ?? `HTTP ${res.status}`);
        setFieldErrors(data.fieldErrors ?? {});
      } else if (data.issueKey) {
        setCreatedIssue({
          issueKey: data.issueKey,
          issueUrl: data.issueUrl ?? '#',
          deduplicated: Boolean(data.deduplicated),
        });
        opKeyRef.current = `jira-op-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        onSubmitted?.();
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setSubmitting(false);
    }
  };

  const filteredComponents = (meta?.components ?? []).filter((c) =>
    c.name.toLowerCase().includes(compSearch.trim().toLowerCase()),
  );

  const compPortal =
    compOpen && compRect && meta
      ? createPortal(
          <div
            id={compListboxId}
            role="listbox"
            aria-label="Components"
            aria-multiselectable="true"
            style={{
              position: 'absolute',
              top: compRect.top,
              left: compRect.left,
              width: compRect.width,
              zIndex: 9999,
              background: '#FFFFFF',
              borderRadius: '4px',
              boxShadow: '0 4px 16px rgba(9, 30, 66, 0.25), 0 0 1px rgba(9, 30, 66, 0.31)',
              padding: '4px 0',
              maxHeight: '220px',
              overflowY: 'auto',
              fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
            }}
          >
            {filteredComponents.map((comp) => {
              const selected = selectedComponentIds.includes(comp.id);
              return (
                <div
                  key={comp.id}
                  role="option"
                  aria-selected={selected}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    toggleComponent(comp.id);
                  }}
                  style={{
                    padding: '7px 12px',
                    cursor: 'pointer',
                    fontSize: '13px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    background: selected ? '#E9F2FF' : 'transparent',
                    color: '#172B4D',
                  }}
                >
                  <span style={{ fontFamily: 'ui-monospace, monospace' }}>{comp.name}</span>
                  <span style={{ fontSize: '11px', color: '#5E6C84' }}>
                    {selected ? 'Selected' : comp.id}
                  </span>
                </div>
              );
            })}
          </div>,
          document.body,
        )
      : null;

  const selectedRequestTypeObj = meta?.requestTypes.find((r) => r.id === requestType);
  const selectedAssigneeObj = meta?.assignees.find((a) => a.accountId === assigneeAccountId);

  return (
    <div
      style={{
        minHeight: '100vh',
        background: '#F4F5F7',
        color: '#172B4D',
        fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans", sans-serif',
      }}
    >
      {/* Authentic Atlassian JSM Portal Header */}
      <header style={{ background: '#FFFFFF', borderBottom: '1px solid #DFE1E6' }}>
        <div className="max-w-[1100px] mx-auto px-6 h-[56px] flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span
              className="w-7 h-7 rounded-[4px] inline-flex items-center justify-center font-bold text-[14px]"
              style={{ background: '#0052CC', color: '#FFFFFF' }}
            >
              J
            </span>
            <span className="font-semibold text-[15px]" style={{ color: '#172B4D' }}>
              Jira Service Management
            </span>
            <span className="text-[13px] pl-3" style={{ color: '#5E6C84', borderLeft: '1px solid #DFE1E6' }}>
              Help Center
            </span>
          </div>
          <div className="flex items-center gap-3 text-[13px]" style={{ color: '#42526E' }}>
            <span className="px-2.5 py-1 rounded-[3px]" style={{ background: '#F4F5F7' }}>
              Requests
            </span>
            <span
              className="w-7 h-7 rounded-full inline-flex items-center justify-center text-[11.5px] font-semibold"
              style={{ background: '#0052CC', color: '#FFFFFF' }}
            >
              EV
            </span>
          </div>
        </div>
      </header>

      {/* Centered JSM Portal Card */}
      <main className="max-w-[760px] mx-auto px-4 py-8">
        <div className="text-[13px] mb-4" style={{ color: '#5E6C84' }}>
          Help Center <span className="mx-1.5">/</span> Cloud Migration Factory{' '}
          <span className="mx-1.5">/</span> <span style={{ color: '#172B4D' }}>Raise a request</span>
        </div>

        <form
          onSubmit={handleSubmit}
          noValidate
          className="rounded-[4px] p-7 flex flex-col gap-5"
          style={{
            background: '#FFFFFF',
            border: '1px solid #DFE1E6',
            boxShadow: '0 1px 3px rgba(9, 30, 66, 0.08)',
          }}
        >
          <div>
            <h1 className="text-[22px] font-semibold m-0" style={{ color: '#172B4D' }}>
              Cloud Onboarding &amp; Migration Intake
            </h1>
            <p className="text-[13.5px] mt-1 mb-0" style={{ color: '#5E6C84' }}>
              Submit an intake ticket for AWS Wave onboarding, IAM exceptions, or egress firewall rules.
            </p>
          </div>

          {createdIssue && (
            <div
              role="status"
              className="request-confirmation-banner px-4 py-3 rounded-[3px] flex flex-wrap items-center justify-between gap-2"
              style={{ background: '#E3FCEF', border: '1px solid #57D9A3', color: '#006644' }}
            >
              <div className="flex items-center gap-2 text-[13.5px]">
                <CheckCircle size={18} weight="fill" />
                <span>
                  Request created · Issue Key:{' '}
                  <strong className="request-id font-mono">{createdIssue.issueKey}</strong>
                </span>
              </div>
              <span className="text-[12px] font-mono">{createdIssue.issueUrl}</span>
            </div>
          )}

          {formError && (
            <div
              role="alert"
              className="px-4 py-3 rounded-[3px] flex items-center gap-2 text-[13px]"
              style={{ background: '#FFEBE6', border: '1px solid #FF8F73', color: '#BF2600' }}
            >
              <WarningCircle size={17} weight="fill" />
              <span>{formError}</span>
            </div>
          )}

          {/* Project / Issue Type / Request Type (Atlaskit react-select) */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <AtlaskitSingleSelect
              containerId="customfield_10401"
              label="Project"
              required
              placeholder="Select a Jira project…"
              valueLabel={
                selectedProject ? `${selectedProject.projectKey} — ${selectedProject.name}` : ''
              }
              options={projects.map((p) => ({
                value: p.projectKey,
                label: `${p.projectKey} — ${p.name}`,
                sublabel: `Lead: ${p.lead} (#${p.projectId})`,
              }))}
              loading={projectLoading}
              error={fieldErrors.projectKey}
              onSearch={searchProjects}
              onSelect={(opt) => {
                const found = opt ? (projects.find((p) => p.projectKey === opt.value) ?? null) : null;
                setSelectedProject(found);
                if (!found) {
                  setMeta(null);
                  setRequestType('');
                }
              }}
            />

            <AtlaskitSingleSelect
              containerId="customfield_10402"
              label="Issue Type"
              required
              placeholder="Select issue type…"
              valueLabel={issueType}
              options={[
                { value: 'Migration Wave Intake', label: 'Migration Wave Intake' },
                { value: 'IAM Access Exception', label: 'IAM Access Exception' },
                { value: 'Firewall Rule Request', label: 'Firewall Rule Request' },
              ]}
              onSelect={(opt) => {
                if (opt) {
                  setIssueType(
                    opt.value as
                      | 'Migration Wave Intake'
                      | 'IAM Access Exception'
                      | 'Firewall Rule Request',
                  );
                }
              }}
            />
          </div>

          <AtlaskitSingleSelect
            containerId="customfield_10403"
            label="Request Type"
            required
            disabled={!meta || metaLoading}
            placeholder={metaLoading ? 'Loading request types…' : 'Select request type…'}
            valueLabel={selectedRequestTypeObj?.label ?? ''}
            options={(meta?.requestTypes ?? []).map((rt) => ({ value: rt.id, label: rt.label }))}
            loading={metaLoading}
            error={fieldErrors.requestType}
            onSelect={(opt) => setRequestType(opt?.value ?? '')}
          />

          {/* Summary */}
          <div id="summary-container" className="flex flex-col gap-1.5">
            <label htmlFor="summary" className="text-[12.5px] font-semibold" style={{ color: '#42526E' }}>
              Summary<span style={{ color: '#DE350B', marginLeft: '2px' }}>*</span>
            </label>
            <input
              id="summary"
              name="summary"
              type="text"
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="[Wave W0] APP-012 AWS EKS + IAM Onboarding"
              className="h-[38px] px-3 rounded-[3px] text-[13.5px]"
              style={{
                background: '#FAFBFC',
                border: `2px solid ${fieldErrors.summary ? '#DE350B' : '#DFE1E6'}`,
                color: '#172B4D',
              }}
            />
            {fieldErrors.summary && (
              <span className="text-[12px]" style={{ color: '#DE350B' }}>
                {fieldErrors.summary}
              </span>
            )}
          </div>

          {/* Multi-Select Atlaskit Components (20 items) */}
          <div id="customfield_10404" className="flex flex-col gap-1.5">
            <label
              htmlFor="customfield_10404-input"
              className="text-[12.5px] font-semibold"
              style={{ color: '#42526E' }}
            >
              Components<span style={{ color: '#DE350B', marginLeft: '2px' }}>*</span>
            </label>
            <div
              ref={compBoxRef}
              onClick={openCompMenu}
              className="min-h-[38px] px-2 py-1 rounded-[3px] flex flex-wrap items-center gap-1.5"
              style={{
                background: !meta ? '#F4F5F7' : '#FAFBFC',
                border: `2px solid ${fieldErrors.componentIds ? '#DE350B' : compOpen ? '#4C9AFF' : '#DFE1E6'}`,
                cursor: !meta ? 'not-allowed' : 'text',
              }}
            >
              {selectedComponentIds.map((id) => {
                const c = meta?.components.find((item) => item.id === id);
                return (
                  <span
                    key={id}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[3px] text-[12px] font-mono"
                    style={{ background: '#DFE1E6', color: '#172B4D' }}
                  >
                    <span>{c?.name ?? id}</span>
                    <button
                      type="button"
                      aria-label={`Remove ${c?.name ?? id}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleComponent(id);
                      }}
                      style={{ background: 'transparent', border: 'none', cursor: 'pointer', padding: 0 }}
                    >
                      <X size={11} />
                    </button>
                  </span>
                );
              })}
              <input
                id="customfield_10404-input"
                type="text"
                role="combobox"
                aria-expanded={compOpen}
                aria-controls={compListboxId}
                aria-label="Components"
                disabled={!meta}
                placeholder={!meta ? 'Select a Project first…' : 'Search 20 components…'}
                value={compSearch}
                onFocus={openCompMenu}
                onChange={(e) => {
                  setCompSearch(e.target.value);
                  if (!compOpen) openCompMenu();
                }}
                className="flex-1 min-w-[140px] h-[26px] text-[13px] outline-none"
                style={{ background: 'transparent', border: 'none', color: '#172B4D' }}
              />
            </div>
            {fieldErrors.componentIds && (
              <span className="text-[12px]" style={{ color: '#DE350B' }}>
                {fieldErrors.componentIds}
              </span>
            )}
          </div>

          {/* Assignee + Due Date + Priority */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
            <AtlaskitSingleSelect
              containerId="customfield_10405"
              label="Assignee"
              required
              disabled={!meta}
              placeholder="Select assignee…"
              valueLabel={selectedAssigneeObj?.displayName ?? ''}
              options={(meta?.assignees ?? []).map((a) => ({
                value: a.accountId,
                label: a.displayName,
                sublabel: a.team,
              }))}
              error={fieldErrors.assigneeAccountId}
              onSelect={(opt) => setAssigneeAccountId(opt?.value ?? '')}
            />

            <div className="flex flex-col gap-1.5">
              <label htmlFor="duedate" className="text-[12.5px] font-semibold" style={{ color: '#42526E' }}>
                Due Date<span style={{ color: '#DE350B', marginLeft: '2px' }}>*</span>
              </label>
              <input
                id="duedate"
                name="dueDate"
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="h-[38px] px-2.5 rounded-[3px] text-[13px]"
                style={{ background: '#FAFBFC', border: '2px solid #DFE1E6', color: '#172B4D' }}
              />
            </div>

            <fieldset className="flex flex-col gap-1.5">
              <legend className="text-[12.5px] font-semibold mb-1" style={{ color: '#42526E' }}>
                Priority<span style={{ color: '#DE350B', marginLeft: '2px' }}>*</span>
              </legend>
              <div className="flex items-center gap-3 h-[38px]">
                {(['P1', 'P2', 'P3'] as const).map((p) => (
                  <label key={p} className="inline-flex items-center gap-1 text-[13px] cursor-pointer">
                    <input
                      type="radio"
                      name="priority"
                      value={p}
                      checked={priority === p}
                      onChange={() => setPriority(p)}
                    />
                    <span>{p}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          </div>

          {/* Dynamic Migration Wave Fields */}
          {issueType === 'Migration Wave Intake' && (
            <div
              className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4 rounded-[3px]"
              style={{ background: '#F4F5F7', border: '1px solid #DFE1E6' }}
            >
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="customfield_10450"
                  className="text-[12.5px] font-semibold"
                  style={{ color: '#42526E' }}
                >
                  Target Cutover Date<span style={{ color: '#DE350B', marginLeft: '2px' }}>*</span>
                </label>
                <input
                  id="customfield_10450"
                  name="customfield_10450"
                  type="date"
                  value={targetCutoverDate}
                  onChange={(e) => setTargetCutoverDate(e.target.value)}
                  className="h-[36px] px-2.5 rounded-[3px] text-[13px]"
                  style={{
                    background: '#FFFFFF',
                    border: `2px solid ${fieldErrors.targetCutoverDate ? '#DE350B' : '#DFE1E6'}`,
                  }}
                />
                {fieldErrors.targetCutoverDate && (
                  <span className="text-[12px]" style={{ color: '#DE350B' }}>
                    {fieldErrors.targetCutoverDate}
                  </span>
                )}
              </div>

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="customfield_10451"
                  className="text-[12.5px] font-semibold"
                  style={{ color: '#42526E' }}
                >
                  Runbook URL<span style={{ color: '#DE350B', marginLeft: '2px' }}>*</span>
                </label>
                <input
                  id="customfield_10451"
                  name="customfield_10451"
                  type="url"
                  placeholder="https://wiki.corp.internal/runbooks/app-012"
                  value={runbookUrl}
                  onChange={(e) => setRunbookUrl(e.target.value)}
                  className="h-[36px] px-2.5 rounded-[3px] text-[13px]"
                  style={{
                    background: '#FFFFFF',
                    border: `2px solid ${fieldErrors.runbookUrl ? '#DE350B' : '#DFE1E6'}`,
                  }}
                />
                {fieldErrors.runbookUrl && (
                  <span className="text-[12px]" style={{ color: '#DE350B' }}>
                    {fieldErrors.runbookUrl}
                  </span>
                )}
              </div>

              <label className="md:col-span-2 inline-flex items-center gap-2 text-[13px] cursor-pointer">
                <input
                  type="checkbox"
                  name="customfield_10452"
                  checked={sybaseDependency}
                  onChange={(e) => setSybaseDependency(e.target.checked)}
                />
                <span>Application has Sybase ASE database wave dependency</span>
              </label>
            </div>
          )}

          {/* Authentic ProseMirror Rich Text Editor */}
          <div id="description-field" className="flex flex-col gap-1.5">
            <span className="text-[12.5px] font-semibold" style={{ color: '#42526E' }}>
              Description<span style={{ color: '#DE350B', marginLeft: '2px' }}>*</span>
            </span>
            <div
              className="rounded-[3px] overflow-hidden"
              style={{
                border: `2px solid ${fieldErrors.descriptionHtml ? '#DE350B' : '#DFE1E6'}`,
                background: '#FFFFFF',
              }}
            >
              <div
                className="px-2.5 py-1.5 flex items-center gap-2 text-[12px] font-mono"
                style={{ background: '#F4F5F7', borderBottom: '1px solid #DFE1E6', color: '#42526E' }}
              >
                <span className="px-1.5 py-0.5 rounded-[2px] font-bold">B</span>
                <span className="px-1.5 py-0.5 rounded-[2px] italic">I</span>
                <span className="px-1.5 py-0.5 rounded-[2px]">{'</>'}</span>
                <span className="text-[11px] ml-auto" style={{ color: '#6B778C' }}>
                  ProseMirror ADF Editor
                </span>
              </div>
              <div
                ref={descEditorRef}
                contentEditable
                suppressContentEditableWarning
                role="textbox"
                aria-multiline="true"
                aria-label="Description"
                onInput={(e) => setDescriptionHtml(e.currentTarget.innerText)}
                className="ProseMirror min-h-[104px] p-3 text-[13.5px] outline-none whitespace-pre-wrap"
                style={{ color: '#172B4D' }}
              />
            </div>
            {fieldErrors.descriptionHtml && (
              <span className="text-[12px]" style={{ color: '#DE350B' }}>
                {fieldErrors.descriptionHtml}
              </span>
            )}
          </div>

          {/* Compliance Attestation */}
          <div className="flex flex-col gap-1">
            <label className="inline-flex items-center gap-2 text-[13px] cursor-pointer">
              <input
                type="checkbox"
                name="customfield_10499"
                checked={complianceAttested}
                onChange={(e) => setComplianceAttested(e.target.checked)}
              />
              <span>
                I attest that CMDB ID, IAM least-privilege scope, and Wave cutover dates are verified
              </span>
            </label>
            {fieldErrors.complianceAttested && (
              <span className="text-[12px]" style={{ color: '#DE350B' }}>
                {fieldErrors.complianceAttested}
              </span>
            )}
          </div>

          <div className="flex items-center gap-3 pt-2">
            <button
              type="submit"
              disabled={submitting}
              className="h-[36px] px-5 rounded-[3px] text-[13.5px] font-semibold cursor-pointer"
              style={{ background: '#0052CC', color: '#FFFFFF', border: 'none' }}
            >
              {submitting ? 'Sending…' : 'Send'}
            </button>
            <button
              type="button"
              onClick={() => window.history.back()}
              className="h-[36px] px-3 rounded-[3px] text-[13.5px] cursor-pointer"
              style={{ background: 'transparent', color: '#42526E', border: 'none' }}
            >
              Cancel
            </button>
          </div>
        </form>
      </main>
      {compPortal}
    </div>
  );
}

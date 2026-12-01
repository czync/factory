import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle, MagnifyingGlass, SpinnerGap, WarningCircle, X } from '@phosphor-icons/react';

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

export function JiraIntakeMockForm({ onSubmitted }: JiraIntakeMockFormProps) {
  const opKeyRef = useRef<string | null>(null);
  const projectListboxId = useId();
  const projectInputRef = useRef<HTMLInputElement | null>(null);
  const descEditorRef = useRef<HTMLDivElement | null>(null);

  // Portal-rendered project combobox
  const [projectQuery, setProjectQuery] = useState('');
  const [projectOpen, setProjectOpen] = useState(false);
  const [projectLoading, setProjectLoading] = useState(false);
  const [projects, setProjects] = useState<JiraProject[]>([]);
  const [selectedProject, setSelectedProject] = useState<JiraProject | null>(null);
  const [dropdownRect, setDropdownRect] = useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);

  // Cascading Jira metadata
  const [meta, setMeta] = useState<JiraMeta | null>(null);
  const [metaLoading, setMetaLoading] = useState(false);
  const [issueType, setIssueType] = useState<
    'Migration Wave Intake' | 'IAM Access Exception' | 'Firewall Rule Request'
  >('Migration Wave Intake');
  const [requestType, setRequestType] = useState('');

  // Multi-select components (20+ items)
  const [compFilter, setCompFilter] = useState('');
  const [selectedComponentIds, setSelectedComponentIds] = useState<string[]>([]);

  // Standard & dynamic fields
  const [assigneeAccountId, setAssigneeAccountId] = useState('');
  const [summary, setSummary] = useState('');
  const [priority, setPriority] = useState<'P1' | 'P2' | 'P3'>('P2');
  const [dueDate, setDueDate] = useState('2026-12-15');
  const [descriptionHtml, setDescriptionHtml] = useState('');
  const [complianceAttested, setComplianceAttested] = useState(false);

  // Dynamic fields for Migration Wave Intake
  const [targetCutoverDate, setTargetCutoverDate] = useState('2027-01-18');
  const [sybaseDependency, setSybaseDependency] = useState(true);
  const [runbookUrl, setRunbookUrl] = useState('');

  // Submission state
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [createdIssue, setCreatedIssue] = useState<{
    issueKey: string;
    issueUrl: string;
    deduplicated: boolean;
  } | null>(null);

  const syncDropdownRect = () => {
    if (!projectInputRef.current) return;
    const rect = projectInputRef.current.getBoundingClientRect();
    setDropdownRect({
      top: rect.bottom + window.scrollY + 4,
      left: rect.left + window.scrollX,
      width: rect.width,
    });
  };

  // Fetch Jira projects
  useEffect(() => {
    if (!projectOpen && projectQuery.trim() === '') return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setProjectLoading(true);
      void fetch(`/api/mock-portals/jira/projects?q=${encodeURIComponent(projectQuery.trim())}`, {
        signal: controller.signal,
      })
        .then((r) => r.json())
        .then((data: { items?: JiraProject[] }) => {
          setProjects(data.items ?? []);
          setProjectLoading(false);
        })
        .catch(() => setProjectLoading(false));
    }, 100);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [projectQuery, projectOpen]);

  // Fetch cascading project metadata whenever project or issueType changes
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

  const filteredComponents = (meta?.components ?? []).filter((comp) =>
    comp.name.toLowerCase().includes(compFilter.trim().toLowerCase()),
  );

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

    const htmlContent = (descEditorRef.current?.innerText ?? descriptionHtml).trim();
    setDescriptionHtml(htmlContent);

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
          descriptionHtml: htmlContent,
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
        // Rotate idempotency key for next distinct creation
        opKeyRef.current = `jira-op-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        onSubmitted?.();
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setSubmitting(false);
    }
  };

  const portalDropdown =
    projectOpen && dropdownRect
      ? createPortal(
          <ul
            id={projectListboxId}
            role="listbox"
            data-testid="jira-project-portal-listbox"
            style={{
              position: 'absolute',
              top: dropdownRect.top,
              left: dropdownRect.left,
              width: dropdownRect.width,
              zIndex: 9999,
              background: '#17191f',
              border: '1px solid rgba(255,255,255,0.16)',
              borderRadius: '6px',
              padding: '4px 0',
              boxShadow: '0 12px 32px rgba(0,0,0,0.55)',
              maxHeight: '200px',
              overflowY: 'auto',
            }}
          >
            {projectLoading ? (
              <li style={{ padding: '8px 12px', fontSize: '12px', color: '#7e8596' }}>
                Loading Jira projects…
              </li>
            ) : projects.length === 0 ? (
              <li style={{ padding: '8px 12px', fontSize: '12px', color: '#7e8596' }}>
                No projects found
              </li>
            ) : (
              projects.map((p) => (
                <li
                  key={p.projectKey}
                  role="option"
                  aria-selected={selectedProject?.projectKey === p.projectKey}
                  data-testid={`jira-proj-opt-${p.projectKey}`}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    setSelectedProject(p);
                    setProjectQuery(`${p.projectKey} — ${p.name}`);
                    setProjectOpen(false);
                  }}
                  style={{
                    padding: '8px 12px',
                    cursor: 'pointer',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    fontSize: '12px',
                    color: '#eceef2',
                  }}
                >
                  <span>{p.name}</span>
                  <span style={{ fontFamily: 'ui-monospace, monospace', color: '#8c98f8' }}>
                    {p.projectKey} (#{p.projectId})
                  </span>
                </li>
              ))
            )}
          </ul>,
          document.body,
        )
      : null;

  return (
    <>
      <form
        data-portal="jira-intake"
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
              style={{ background: '#172554', color: '#60a5fa' }}
            >
              Jira Service Management Intake
            </span>
            <h2 className="text-[15px] font-semibold mt-1" style={{ color: 'var(--text-primary)' }}>
              Create Cloud Onboarding / Migration Intake Ticket
            </h2>
          </div>
          <span className="text-[11px] font-mono" style={{ color: 'var(--text-tertiary)' }}>
            Portal Combobox + ContentEditable + Dynamic Fields
          </span>
        </div>

        {createdIssue && (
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
                Jira Issue Created · Key:{' '}
                <strong className="request-id font-mono" data-testid="jira-issue-key">
                  {createdIssue.issueKey}
                </strong>
                {createdIssue.deduplicated ? ' (idempotent replay)' : ''}
              </span>
            </div>
            <a
              href={createdIssue.issueUrl}
              className="text-[11.5px] font-mono underline"
              style={{ color: 'var(--emerald-text)' }}
            >
              {createdIssue.issueUrl}
            </a>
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

        {/* Row 1: Portal-rendered Project Combobox + Issue Type + Request Type */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="flex flex-col gap-1">
            <label
              htmlFor="jira-project-input"
              className="text-[11.5px] font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              Project (Portal Combobox) *
            </label>
            <div className="relative">
              <input
                ref={projectInputRef}
                id="jira-project-input"
                name="project_key"
                role="combobox"
                aria-expanded={projectOpen}
                aria-controls={projectListboxId}
                data-testid="jira-project-input"
                placeholder="Search MIG, SEC, INFRA..."
                value={projectQuery}
                onFocus={() => {
                  syncDropdownRect();
                  setProjectOpen(true);
                }}
                onBlur={() => window.setTimeout(() => setProjectOpen(false), 120)}
                onChange={(e) => {
                  setProjectQuery(e.target.value);
                  setSelectedProject(null);
                  setMeta(null);
                  setRequestType('');
                  syncDropdownRect();
                  setProjectOpen(true);
                }}
                className="w-full h-8 pl-3 pr-8 rounded-[6px] text-[12.5px]"
                style={{
                  background: 'var(--bg-canvas)',
                  border: `1px solid ${fieldErrors.projectKey ? 'var(--rose)' : 'var(--border-strong)'}`,
                  color: 'var(--text-primary)',
                }}
              />
              <span
                className="absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                style={{ color: 'var(--text-tertiary)' }}
              >
                {projectLoading ? (
                  <span className="inline-flex animate-spin">
                    <SpinnerGap size={14} />
                  </span>
                ) : (
                  <MagnifyingGlass size={14} />
                )}
              </span>
            </div>
            {fieldErrors.projectKey && (
              <span className="text-[11px]" style={{ color: 'var(--rose-text)' }}>
                {fieldErrors.projectKey}
              </span>
            )}
          </div>

          <div className="flex flex-col gap-1">
            <label
              htmlFor="jira-issue-type"
              className="text-[11.5px] font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              Issue Type (Triggers Dynamic Fields) *
            </label>
            <select
              id="jira-issue-type"
              name="issueType"
              data-testid="jira-issue-type"
              value={issueType}
              onChange={(e) =>
                setIssueType(
                  e.target.value as
                    | 'Migration Wave Intake'
                    | 'IAM Access Exception'
                    | 'Firewall Rule Request',
                )
              }
              className="h-8 px-2.5 rounded-[6px] text-[12.5px]"
              style={{
                background: 'var(--bg-canvas)',
                border: '1px solid var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            >
              <option value="Migration Wave Intake">Migration Wave Intake</option>
              <option value="IAM Access Exception">IAM Access Exception</option>
              <option value="Firewall Rule Request">Firewall Rule Request</option>
            </select>
          </div>

          <div className="flex flex-col gap-1">
            <label
              htmlFor="jira-request-type"
              className="text-[11.5px] font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              Request Type (Cascading API) *
            </label>
            <select
              id="jira-request-type"
              name="requestType"
              data-testid="jira-request-type"
              disabled={!meta || metaLoading}
              value={requestType}
              onChange={(e) => setRequestType(e.target.value)}
              className="h-8 px-2.5 rounded-[6px] text-[12.5px]"
              style={{
                background: 'var(--bg-canvas)',
                border: `1px solid ${fieldErrors.requestType ? 'var(--rose)' : 'var(--border-strong)'}`,
                color: 'var(--text-primary)',
                opacity: !meta || metaLoading ? 0.6 : 1,
              }}
            >
              <option value="">
                {metaLoading ? 'Loading request types…' : '-- Select request type --'}
              </option>
              {(meta?.requestTypes ?? []).map((rt) => (
                <option key={rt.id} value={rt.id}>
                  {rt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Row 2: Summary */}
        <div className="flex flex-col gap-1">
          <label
            htmlFor="jira-summary"
            className="text-[11.5px] font-medium"
            style={{ color: 'var(--text-secondary)' }}
          >
            Summary *
          </label>
          <input
            id="jira-summary"
            name="summary"
            type="text"
            data-testid="jira-summary"
            placeholder="[Wave W0] APP-012 AWS EKS + Vault + IAM Onboarding Intake"
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            className="h-8 px-3 rounded-[6px] text-[12.5px]"
            style={{
              background: 'var(--bg-canvas)',
              border: `1px solid ${fieldErrors.summary ? 'var(--rose)' : 'var(--border-strong)'}`,
              color: 'var(--text-primary)',
            }}
          />
          {fieldErrors.summary && (
            <span className="text-[11px]" style={{ color: 'var(--rose-text)' }}>
              {fieldErrors.summary}
            </span>
          )}
        </div>

        {/* Row 3: Scrollable Multi-Select Components (20 items) + Assignee + Due Date */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="jira-comp-filter"
              className="text-[11.5px] font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              Components (20-item Scrollable Multi-Select) *
            </label>
            <input
              id="jira-comp-filter"
              type="text"
              data-testid="jira-comp-filter"
              placeholder="Filter components (e.g. finops, zero-trust, eks)…"
              value={compFilter}
              onChange={(e) => setCompFilter(e.target.value)}
              className="h-7 px-2.5 rounded-[5px] text-[12px]"
              style={{
                background: 'var(--bg-canvas)',
                border: '1px solid var(--border-hairline)',
                color: 'var(--text-primary)',
              }}
            />
            {selectedComponentIds.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {selectedComponentIds.map((id) => {
                  const comp = meta?.components.find((c) => c.id === id);
                  return (
                    <span
                      key={id}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] text-[10.5px] font-mono"
                      style={{
                        background: 'var(--accent-soft)',
                        color: 'var(--accent-text)',
                      }}
                    >
                      <span>{comp?.name ?? id}</span>
                      <button
                        type="button"
                        onClick={() => toggleComponent(id)}
                        className="cursor-pointer"
                      >
                        <X size={10} />
                      </button>
                    </span>
                  );
                })}
              </div>
            )}
            <div
              data-testid="jira-components-list"
              className="rounded-[6px] p-1.5 max-h-36 overflow-y-auto flex flex-col gap-0.5"
              style={{
                background: 'var(--bg-canvas)',
                border: `1px solid ${fieldErrors.componentIds ? 'var(--rose)' : 'var(--border-strong)'}`,
              }}
            >
              {!meta ? (
                <div className="p-2 text-[11.5px]" style={{ color: 'var(--text-tertiary)' }}>
                  Select a Jira Project first to load components.
                </div>
              ) : (
                filteredComponents.map((comp) => (
                  <label
                    key={comp.id}
                    data-testid={`jira-comp-${comp.id}`}
                    className="flex items-center justify-between px-2 py-1 rounded-[4px] text-[12px] cursor-pointer hover:bg-white/5"
                  >
                    <span className="inline-flex items-center gap-2">
                      <input
                        type="checkbox"
                        name="component_ids"
                        value={comp.id}
                        checked={selectedComponentIds.includes(comp.id)}
                        onChange={() => toggleComponent(comp.id)}
                      />
                      <span className="font-mono">{comp.name}</span>
                    </span>
                    <span
                      className="text-[10px] font-mono"
                      style={{ color: 'var(--text-tertiary)' }}
                    >
                      {comp.id}
                    </span>
                  </label>
                ))
              )}
            </div>
            {fieldErrors.componentIds && (
              <span className="text-[11px]" style={{ color: 'var(--rose-text)' }}>
                {fieldErrors.componentIds}
              </span>
            )}
          </div>

          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <label
                htmlFor="jira-assignee"
                className="text-[11.5px] font-medium"
                style={{ color: 'var(--text-secondary)' }}
              >
                Assignee (API Lookup) *
              </label>
              <select
                id="jira-assignee"
                name="assigneeAccountId"
                data-testid="jira-assignee"
                disabled={!meta}
                value={assigneeAccountId}
                onChange={(e) => setAssigneeAccountId(e.target.value)}
                className="h-8 px-2.5 rounded-[6px] text-[12.5px]"
                style={{
                  background: 'var(--bg-canvas)',
                  border: `1px solid ${fieldErrors.assigneeAccountId ? 'var(--rose)' : 'var(--border-strong)'}`,
                  color: 'var(--text-primary)',
                }}
              >
                <option value="">-- Select assignee --</option>
                {(meta?.assignees ?? []).map((a) => (
                  <option key={a.accountId} value={a.accountId}>
                    {a.displayName} ({a.team})
                  </option>
                ))}
              </select>
              {fieldErrors.assigneeAccountId && (
                <span className="text-[11px]" style={{ color: 'var(--rose-text)' }}>
                  {fieldErrors.assigneeAccountId}
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="jira-due-date"
                  className="text-[11.5px] font-medium"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Due Date *
                </label>
                <input
                  id="jira-due-date"
                  name="dueDate"
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="h-8 px-2.5 rounded-[6px] text-[12px] font-mono"
                  style={{
                    background: 'var(--bg-canvas)',
                    border: '1px solid var(--border-strong)',
                    color: 'var(--text-primary)',
                  }}
                />
              </div>

              <fieldset className="flex flex-col gap-1">
                <legend
                  className="text-[11.5px] font-medium mb-1"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Priority *
                </legend>
                <div className="flex items-center gap-3 h-8">
                  {(['P1', 'P2', 'P3'] as const).map((p) => (
                    <label
                      key={p}
                      className="inline-flex items-center gap-1 text-[12px] cursor-pointer"
                    >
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
          </div>
        </div>

        {/* Dynamic Required Fields Section for Migration Wave Intake */}
        {issueType === 'Migration Wave Intake' && (
          <div
            className="rounded-[6px] p-3.5 grid grid-cols-1 md:grid-cols-3 gap-4 items-start"
            style={{
              background: 'var(--bg-subtle)',
              border: '1px solid var(--border-hairline)',
            }}
          >
            <div className="flex flex-col gap-1">
              <label
                htmlFor="jira-cutover-date"
                className="text-[11.5px] font-medium"
                style={{ color: 'var(--text-secondary)' }}
              >
                Target Cutover Date (Dynamic) *
              </label>
              <input
                id="jira-cutover-date"
                name="targetCutoverDate"
                type="date"
                value={targetCutoverDate}
                onChange={(e) => setTargetCutoverDate(e.target.value)}
                className="h-8 px-2.5 rounded-[6px] text-[12px] font-mono"
                style={{
                  background: 'var(--bg-canvas)',
                  border: `1px solid ${fieldErrors.targetCutoverDate ? 'var(--rose)' : 'var(--border-strong)'}`,
                  color: 'var(--text-primary)',
                }}
              />
              {fieldErrors.targetCutoverDate && (
                <span className="text-[11px]" style={{ color: 'var(--rose-text)' }}>
                  {fieldErrors.targetCutoverDate}
                </span>
              )}
            </div>

            <div className="flex flex-col gap-1">
              <label
                htmlFor="jira-runbook-url"
                className="text-[11.5px] font-medium"
                style={{ color: 'var(--text-secondary)' }}
              >
                Runbook URL (Dynamic) *
              </label>
              <input
                id="jira-runbook-url"
                name="runbookUrl"
                type="url"
                data-testid="jira-runbook-url"
                placeholder="https://wiki.corp.internal/runbooks/app-012"
                value={runbookUrl}
                onChange={(e) => setRunbookUrl(e.target.value)}
                className="h-8 px-3 rounded-[6px] text-[12px]"
                style={{
                  background: 'var(--bg-canvas)',
                  border: `1px solid ${fieldErrors.runbookUrl ? 'var(--rose)' : 'var(--border-strong)'}`,
                  color: 'var(--text-primary)',
                }}
              />
              {fieldErrors.runbookUrl && (
                <span className="text-[11px]" style={{ color: 'var(--rose-text)' }}>
                  {fieldErrors.runbookUrl}
                </span>
              )}
            </div>

            <label
              className="inline-flex items-center gap-2 text-[12px] cursor-pointer pt-5"
              style={{ color: 'var(--text-primary)' }}
            >
              <input
                type="checkbox"
                name="sybaseDependency"
                checked={sybaseDependency}
                onChange={(e) => setSybaseDependency(e.target.checked)}
              />
              <span>Has Sybase ASE DB Dependency</span>
            </label>
          </div>
        )}

        {/* ContentEditable Rich Text Description */}
        <div className="flex flex-col gap-1">
          <span className="text-[11.5px] font-medium" style={{ color: 'var(--text-secondary)' }}>
            Description (contenteditable Rich Text, min 15 chars) *
          </span>
          <div
            ref={descEditorRef}
            contentEditable
            suppressContentEditableWarning
            role="textbox"
            aria-multiline="true"
            aria-label="Jira Description"
            data-testid="jira-description-editor"
            onInput={(e) => setDescriptionHtml(e.currentTarget.innerText)}
            className="min-h-[84px] p-2.5 rounded-[6px] text-[12.5px] whitespace-pre-wrap focus:outline-2"
            style={{
              background: 'var(--bg-canvas)',
              border: `1px solid ${fieldErrors.descriptionHtml ? 'var(--rose)' : 'var(--border-strong)'}`,
              color: 'var(--text-primary)',
            }}
          />
          {fieldErrors.descriptionHtml && (
            <span className="text-[11px]" style={{ color: 'var(--rose-text)' }}>
              {fieldErrors.descriptionHtml}
            </span>
          )}
        </div>

        {/* Compliance Attestation */}
        <div className="flex flex-col gap-1">
          <label
            className="inline-flex items-center gap-2 text-[12px] cursor-pointer"
            style={{ color: 'var(--text-primary)' }}
          >
            <input
              type="checkbox"
              name="complianceAttested"
              data-testid="jira-compliance-checkbox"
              checked={complianceAttested}
              onChange={(e) => setComplianceAttested(e.target.checked)}
            />
            <span>
              I attest that CMDB ID, IAM least-privilege scope, and Wave cutover dates are verified
              *
            </span>
          </label>
          {fieldErrors.complianceAttested && (
            <span className="text-[11px]" style={{ color: 'var(--rose-text)' }}>
              {fieldErrors.complianceAttested}
            </span>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 pt-2">
          <button
            type="submit"
            disabled={submitting}
            data-testid="jira-submit-btn"
            className="btn-primary h-8 px-4 text-[12.5px]"
          >
            {submitting ? 'Creating Jira Issue…' : 'Create Jira Intake Issue'}
          </button>
        </div>
      </form>
      {portalDropdown}
    </>
  );
}

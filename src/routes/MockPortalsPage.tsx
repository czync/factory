import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowsClockwise, Trash } from '@phosphor-icons/react';
import { JiraIntakeMockForm } from '@/components/mock-portals/JiraIntakeMockForm';
import { SailPointApproveForm } from '@/components/mock-portals/SailPointApproveForm';
import { SailPointMockForm } from '@/components/mock-portals/SailPointMockForm';
import { ServiceNowApproveForm } from '@/components/mock-portals/ServiceNowApproveForm';
import { ServiceNowMockForm } from '@/components/mock-portals/ServiceNowMockForm';

export type MockPortalTab =
  | 'servicenow'
  | 'servicenow-approve'
  | 'sailpoint'
  | 'sailpoint-approve'
  | 'jira-intake';

interface MockSubmissionRecord {
  id: string;
  portal: MockPortalTab;
  receipt: string;
  status: string;
  submittedAt: string;
  payload: Record<string, unknown>;
}

interface MockPortalsPageProps {
  portal: MockPortalTab;
}

const PORTAL_TABS: ReadonlyArray<{ id: MockPortalTab; label: string; to: string }> = [
  { id: 'servicenow', label: 'ServiceNow Request', to: '/mock-portals/servicenow' },
  { id: 'servicenow-approve', label: 'ServiceNow Approve', to: '/mock-portals/servicenow-approve' },
  { id: 'sailpoint', label: 'SailPoint Request', to: '/mock-portals/sailpoint' },
  { id: 'sailpoint-approve', label: 'SailPoint Approve', to: '/mock-portals/sailpoint-approve' },
  { id: 'jira-intake', label: 'Jira Intake', to: '/mock-portals/jira-intake' },
];

export function MockPortalsPage({ portal }: MockPortalsPageProps) {
  const queryClient = useQueryClient();
  const submissionsQuery = useQuery({
    queryKey: ['mock-portals', 'submissions'],
    queryFn: async () => {
      const res = await fetch('/api/mock-portals/submissions');
      if (!res.ok) return [] as MockSubmissionRecord[];
      const data = (await res.json()) as { submissions?: MockSubmissionRecord[] };
      return data.submissions ?? [];
    },
    retry: false,
  });

  const submissions = submissionsQuery.data ?? [];
  const loadingAudit = submissionsQuery.isFetching;

  const refreshSubmissions = async () => {
    await queryClient.invalidateQueries({ queryKey: ['mock-portals', 'submissions'] });
  };

  const handleClear = async () => {
    await fetch('/api/mock-portals/submissions', { method: 'DELETE' });
    await refreshSubmissions();
  };

  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5">
      <div className="flex flex-col gap-5 max-w-6xl mx-auto">
        {/* Header + Portal Switcher */}
        <div
          className="flex flex-wrap items-center justify-between gap-3 pb-3.5"
          style={{ borderBottom: '1px solid var(--border-hairline)' }}
        >
          <div>
            <h1 className="text-[16px] font-semibold" style={{ color: 'var(--text-primary)' }}>
              Enterprise Portal Sandbox (Browser Automation Testbed)
            </h1>
            <p className="text-[12px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
              Realistic mock portals backed by live{' '}
              <code className="font-mono">/api/mock-portals/*</code> APIs: async comboboxes,
              cascading dropdowns, Shadow DOM, portal listboxes, dates, and 422 validation.
            </p>
          </div>

          <nav aria-label="Mock enterprise portals" className="flex items-center gap-1.5">
            {PORTAL_TABS.map((t) => {
              const active = t.id === portal;
              return (
                <Link
                  key={t.id}
                  to={t.to}
                  data-testid={`portal-tab-${t.id}`}
                  className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium no-underline"
                  style={{
                    background: active ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                    color: active ? 'var(--accent-text)' : 'var(--text-secondary)',
                    border: active
                      ? '1px solid var(--accent-border)'
                      : '1px solid var(--border-hairline)',
                  }}
                >
                  {t.label}
                </Link>
              );
            })}
          </nav>
        </div>

        {/* Active Portal Form */}
        <div>
          {portal === 'servicenow' && <ServiceNowMockForm onSubmitted={refreshSubmissions} />}
          {portal === 'servicenow-approve' && (
            <ServiceNowApproveForm onSubmitted={refreshSubmissions} />
          )}
          {portal === 'sailpoint' && <SailPointMockForm onSubmitted={refreshSubmissions} />}
          {portal === 'sailpoint-approve' && (
            <SailPointApproveForm onSubmitted={refreshSubmissions} />
          )}
          {portal === 'jira-intake' && <JiraIntakeMockForm onSubmitted={refreshSubmissions} />}
        </div>

        {/* Live Mock Server Submissions Audit Log */}
        <section
          className="rounded-[8px] p-4 flex flex-col gap-3"
          style={{
            background: 'var(--bg-surface)',
            border: '1px solid var(--border-hairline)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                Mock Server Ground-Truth Submissions ({submissions.length})
              </h3>
              <p className="text-[11.5px]" style={{ color: 'var(--text-tertiary)' }}>
                GET <code className="font-mono">/api/mock-portals/submissions</code> — verifies
                exact internal IDs &amp; payloads accepted by backend.
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void refreshSubmissions()}
                className="btn-ghost h-7 px-2.5 text-[11.5px]"
              >
                <span className={loadingAudit ? 'inline-flex animate-spin' : 'inline-flex'}>
                  <ArrowsClockwise size={13} />
                </span>
                <span>Refresh</span>
              </button>
              <button
                type="button"
                onClick={() => void handleClear()}
                className="btn-ghost h-7 px-2.5 text-[11.5px]"
              >
                <Trash size={13} />
                <span>Clear</span>
              </button>
            </div>
          </div>

          {submissions.length === 0 ? (
            <div className="text-[12px] py-3" style={{ color: 'var(--text-tertiary)' }}>
              No submissions recorded yet. Fill and submit any mock portal form above.
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {submissions.map((sub) => (
                <div
                  key={sub.id}
                  data-testid={`submission-${sub.receipt}`}
                  className="rounded-[6px] p-3 text-[11.5px] font-mono"
                  style={{
                    background: 'var(--bg-canvas)',
                    border: '1px solid var(--border-hairline)',
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                    <span style={{ color: 'var(--emerald-text)' }}>
                      [{sub.portal}] {sub.receipt} · {sub.status}
                    </span>
                    <span style={{ color: 'var(--text-tertiary)' }}>{sub.submittedAt}</span>
                  </div>
                  <pre
                    className="text-[11px] overflow-x-auto m-0"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {JSON.stringify(sub.payload, null, 2)}
                  </pre>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

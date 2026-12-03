import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { motion } from 'motion/react';
import { ArrowsClockwise, Browser, Trash } from '@phosphor-icons/react';
import { JiraIntakeMockForm } from '@/components/mock-portals/JiraIntakeMockForm';
import { SailPointApproveForm } from '@/components/mock-portals/SailPointApproveForm';
import { SailPointMockForm } from '@/components/mock-portals/SailPointMockForm';
import { ServiceNowApproveForm } from '@/components/mock-portals/ServiceNowApproveForm';
import { ServiceNowMockForm } from '@/components/mock-portals/ServiceNowMockForm';
import { BlurCrossfade } from '@/components/uipros/blur-crossfade';
import { NumberTicker } from '@/components/uipros/number-ticker';
import { SPRING_INDICATOR } from '@/lib/motion';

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

const PORTAL_TABS: ReadonlyArray<{
  id: string;
  label: string;
  to: string;
  matches: ReadonlyArray<MockPortalTab>;
}> = [
  {
    id: 'servicenow',
    label: 'ServiceNow',
    to: '/mock-portals/servicenow',
    matches: ['servicenow', 'servicenow-approve'],
  },
  {
    id: 'sailpoint',
    label: 'SailPoint',
    to: '/mock-portals/sailpoint',
    matches: ['sailpoint', 'sailpoint-approve'],
  },
  {
    id: 'jira-intake',
    label: 'Jira Intake',
    to: '/mock-portals/jira-intake',
    matches: ['jira-intake'],
  },
  {
    id: 'harness',
    label: 'Harness CI/CD',
    to: '/mock-portals/harness',
    matches: [],
  },
];

const PORTAL_TITLES: Record<MockPortalTab, string> = {
  servicenow: 'ServiceNow · Service Catalog',
  'servicenow-approve': 'ServiceNow · My Approvals',
  sailpoint: 'SailPoint · Manage User Access',
  'sailpoint-approve': 'SailPoint · Approvals',
  'jira-intake': 'Jira Service Management Intake',
};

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

  const activePortalTitle = PORTAL_TITLES[portal];

  return (
    <section className="marlow-page" aria-label="Enterprise Portal Sandbox">
      {/* Marlow Breadcrumbs */}
      <div className="marlow-crumbs">
        <Link to="/">Workspace</Link>
        <span className="marlow-crumbs-sep">›</span>
        <span>Portals</span>
        <span className="marlow-crumbs-sep">›</span>
        <span className="marlow-crumbs-cur">{activePortalTitle}</span>
      </div>

      {/* Marlow Title Row */}
      <div className="marlow-title-row">
        <h1 className="marlow-h1">
          <span>Enterprise Portal Sandbox:</span>
          <span className="marlow-h1-scope">{activePortalTitle}</span>
        </h1>
      </div>

      {/* Marlow Metadata Strip */}
      <div className="marlow-meta">
        <span className="marlow-meta-strong">
          <Browser size={15} />
          Playwright CDP Automation Testbed
        </span>
        <span>Endpoint: /api/mock-portals/*</span>
        <span>
          Recorded Submissions: <NumberTicker value={submissions.length} duration={220} />
        </span>
      </div>

      {/* Marlow Underline Portal Navigation Tabs (gliding spring underline) */}
      <div className="marlow-tabs-bar">
        <nav aria-label="Mock enterprise portals" className="marlow-tabs">
          {PORTAL_TABS.map((t) => {
            const active = t.matches.includes(portal);
            return (
              <Link
                key={t.id}
                to={t.to}
                data-testid={`portal-tab-${t.id}`}
                aria-current={active ? 'page' : undefined}
                className={`marlow-tab relative no-underline after:!hidden${active ? ' is-active' : ''}`}
              >
                <span>{t.label}</span>
                {active && (
                  <motion.span
                    layoutId="portal-tab-underline"
                    transition={SPRING_INDICATOR}
                    className="pointer-events-none absolute right-0 bottom-0 left-0 h-[2.5px] rounded-t-[2px]"
                    style={{ backgroundColor: 'var(--accent)' }}
                    aria-hidden="true"
                  />
                )}
              </Link>
            );
          })}
        </nav>
      </div>

      {/* Active Portal Form + Live Submissions Audit */}
      <div className="mt-5 flex flex-col gap-5 max-w-6xl">
        <BlurCrossfade id={portal} duration={150} blur={2} morph="none">
          {portal === 'servicenow' && <ServiceNowMockForm onSubmitted={refreshSubmissions} />}
          {portal === 'servicenow-approve' && (
            <ServiceNowApproveForm onSubmitted={refreshSubmissions} />
          )}
          {portal === 'sailpoint' && <SailPointMockForm onSubmitted={refreshSubmissions} />}
          {portal === 'sailpoint-approve' && (
            <SailPointApproveForm onSubmitted={refreshSubmissions} />
          )}
          {portal === 'jira-intake' && <JiraIntakeMockForm onSubmitted={refreshSubmissions} />}
        </BlurCrossfade>

        <section className="marlow-card p-5 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[15px] font-bold" style={{ color: 'var(--text-primary)' }}>
                Mock Server Ground-Truth Submissions ({submissions.length})
              </h2>
              <p className="text-[12.5px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                GET <code className="font-mono">/api/mock-portals/submissions</code> — verifies
                exact internal IDs &amp; payloads accepted by backend.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void refreshSubmissions()}
                className="btn-secondary h-7 px-2.5 text-[12px]"
              >
                <span className={loadingAudit ? 'inline-flex animate-spin' : 'inline-flex'}>
                  <ArrowsClockwise size={13} />
                </span>
                <span>Refresh</span>
              </button>
              <button
                type="button"
                onClick={() => void handleClear()}
                className="btn-secondary h-7 px-2.5 text-[12px]"
              >
                <Trash size={13} />
                <span>Clear</span>
              </button>
            </div>
          </div>

          {submissions.length === 0 ? (
            <div className="text-[13px] py-3" style={{ color: 'var(--text-tertiary)' }}>
              No submissions recorded yet. Fill and submit any mock portal form above.
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {submissions.map((sub) => (
                <div
                  key={sub.id}
                  data-testid={`submission-${sub.receipt}`}
                  className="rounded-[8px] p-3 text-[12px] font-mono"
                  style={{
                    background: 'var(--bg-subtle)',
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
                    className="text-[11.5px] overflow-x-auto m-0"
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
    </section>
  );
}

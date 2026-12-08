import { z } from 'zod';
import { Suspense } from 'react';
import {
  Outlet,
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  redirect,
  useRouterState,
} from '@tanstack/react-router';
import { AppShell } from './components/AppShell';
import { Loading, Skeleton } from './components/uipros/skeleton-clean';
import { FactoryProvider } from './data/store';

function RoutePendingFallback() {
  return (
    <Loading label="Loading workspace" className="field-page flex-1">
      <div className="field-header-band">
        <div className="space-y-2.5">
          <Skeleton width={240} height={24} radius={2} />
          <Skeleton width={420} height={12} radius={2} />
        </div>
        <div className="flex items-center gap-2">
          <Skeleton width={108} height={34} radius={3} />
          <Skeleton width={144} height={34} radius={3} />
        </div>
      </div>

      <div className="field-ledger">
        {[120, 140, 110, 130].map((w, idx) => (
          <div key={idx} className="field-ledger-cell gap-3">
            <Skeleton width={w} height={11} radius={2} />
            <Skeleton width={96} height={34} radius={2} />
            <Skeleton width="78%" height={11} radius={2} />
          </div>
        ))}
      </div>

      <div className="p-7 space-y-3">
        {[92, 84, 76, 88, 68].map((w, idx) => (
          <div
            key={idx}
            className="flex items-center justify-between gap-4 py-3"
            style={{ borderBottom: '1px solid var(--border-hairline)' }}
          >
            <Skeleton line width={`${w}%`} height={12} radius={2} />
            <Skeleton width={72} height={18} radius={2} />
          </div>
        ))}
      </div>
    </Loading>
  );
}

function RootLayout() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  if (pathname.startsWith('/mock-portals') || pathname.startsWith('/ng/')) {
    return (
      <Suspense fallback={<RoutePendingFallback />}>
        <Outlet />
      </Suspense>
    );
  }
  return (
    <FactoryProvider>
      <AppShell>
        <Suspense fallback={<RoutePendingFallback />}>
          <Outlet />
        </Suspense>
      </AppShell>
    </FactoryProvider>
  );
}

const rootRoute = createRootRoute({
  component: RootLayout,
});

const searchString = z.string().optional().catch(undefined);
const inspectorSearch = { inspect: searchString, tab: searchString };
const roadmapSearch = z.object({
  ...inspectorSearch,
  view: z.enum(['timeline', 'variance', 'tile']).optional().catch(undefined),
  wave: searchString,
});
const graphSearch = z.object({ ...inspectorSearch, node: searchString });
const onboardingSearch = z.object({ ...inspectorSearch, app: searchString });
const batchSearch = z.object({ ...inspectorSearch, recipe: searchString, repo: searchString });
const signoffSearch = z.object({
  tab: z.enum(['signoff', 'standards']).optional().catch(undefined),
  item: searchString,
  inspect: searchString,
});

const roadmapRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  validateSearch: (search) => roadmapSearch.parse(search),
  component: lazyRouteComponent(() =>
    import('./routes/RoadmapPage').then((m) => ({ default: m.RoadmapPage })),
  ),
});

const codeGraphRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/codegraph',
  validateSearch: (search) => graphSearch.parse(search),
  component: lazyRouteComponent(() =>
    import('./routes/CodeGraphPage').then((m) => ({ default: m.CodeGraphPage })),
  ),
});

const onboardingRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/onboarding',
  validateSearch: (search) => onboardingSearch.parse(search),
  component: lazyRouteComponent(() =>
    import('./routes/OnboardingPage').then((m) => ({ default: m.OnboardingPage })),
  ),
});

const batchPrsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/batch-prs',
  validateSearch: (search) => batchSearch.parse(search),
  component: lazyRouteComponent(() =>
    import('./routes/BatchPRsPage').then((m) => ({ default: m.BatchPRsPage })),
  ),
});

const signoffRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/signoff',
  validateSearch: (search) => signoffSearch.parse(search),
  component: lazyRouteComponent(() =>
    import('./routes/StandardsReviewPage').then((m) => ({ default: m.StandardsReviewPage })),
  ),
});

const appDetailSearch = z.object({
  tab: z.enum(['trace', 'knowledge', 'deps', 'commands']).optional().catch(undefined),
});

const appDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/apps/$appId',
  validateSearch: (search) => appDetailSearch.parse(search),
  component: lazyRouteComponent(() =>
    import('./routes/AppDetailPage').then((m) => ({ default: m.AppDetailPage })),
  ),
});

const mockPortalsIndexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/mock-portals',
  beforeLoad: () => {
    throw redirect({ to: '/mock-portals/servicenow' });
  },
});

const mockServiceNowRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/mock-portals/servicenow',
  component: lazyRouteComponent(() =>
    import('./routes/MockPortalsPage').then((m) => ({
      default: () => <m.MockPortalsPage portal="servicenow" />,
    })),
  ),
});

const mockServiceNowApproveRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/mock-portals/servicenow-approve',
  component: lazyRouteComponent(() =>
    import('./routes/MockPortalsPage').then((m) => ({
      default: () => <m.MockPortalsPage portal="servicenow-approve" />,
    })),
  ),
});

const mockSailPointRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/mock-portals/sailpoint',
  component: lazyRouteComponent(() =>
    import('./routes/MockPortalsPage').then((m) => ({
      default: () => <m.MockPortalsPage portal="sailpoint" />,
    })),
  ),
});

const mockSailPointApproveRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/mock-portals/sailpoint-approve',
  component: lazyRouteComponent(() =>
    import('./routes/MockPortalsPage').then((m) => ({
      default: () => <m.MockPortalsPage portal="sailpoint-approve" />,
    })),
  ),
});

const mockJiraIntakeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/mock-portals/jira-intake',
  component: lazyRouteComponent(() =>
    import('./routes/MockPortalsPage').then((m) => ({
      default: () => <m.MockPortalsPage portal="jira-intake" />,
    })),
  ),
});

const mockHarnessRedirectRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/mock-portals/harness',
  beforeLoad: () => {
    throw redirect({
      to: '/ng/account/$accountId/module/cd/orgs/$orgId/projects/$projectId/pipelines',
      params: {
        accountId: 'custody_bank_prod',
        orgId: 'custody',
        projectId: 'app_012_nav_valuation',
      },
    });
  },
});

const mockHarnessPipelinesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/ng/account/$accountId/module/cd/orgs/$orgId/projects/$projectId/pipelines',
  component: lazyRouteComponent(() =>
    import('./components/mock-portals/HarnessMockPortal').then((m) => ({
      default: function MockHarnessPipelinesRouteView() {
        const params = mockHarnessPipelinesRoute.useParams();
        return (
          <m.HarnessMockPortal
            accountId={params.accountId}
            orgId={params.orgId}
            projectId={params.projectId}
          />
        );
      },
    })),
  ),
});

const mockHarnessPipelineStudioRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/ng/account/$accountId/module/cd/orgs/$orgId/projects/$projectId/pipelines/$pipelineId',
  component: lazyRouteComponent(() =>
    import('./components/mock-portals/HarnessMockPortal').then((m) => ({
      default: function MockHarnessPipelineStudioRouteView() {
        const params = mockHarnessPipelineStudioRoute.useParams();
        return (
          <m.HarnessMockPortal
            accountId={params.accountId}
            orgId={params.orgId}
            projectId={params.projectId}
            pipelineId={params.pipelineId}
          />
        );
      },
    })),
  ),
});

const mockHarnessExecutionRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/ng/account/$accountId/module/cd/orgs/$orgId/projects/$projectId/pipelines/$pipelineId/executions/$executionId',
  component: lazyRouteComponent(() =>
    import('./components/mock-portals/HarnessMockPortal').then((m) => ({
      default: function MockHarnessExecutionRouteView() {
        const params = mockHarnessExecutionRoute.useParams();
        return (
          <m.HarnessMockPortal
            accountId={params.accountId}
            orgId={params.orgId}
            projectId={params.projectId}
            pipelineId={params.pipelineId}
            executionId={params.executionId}
          />
        );
      },
    })),
  ),
});

const mockHarnessExecutionPipelineSuffixRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/ng/account/$accountId/module/cd/orgs/$orgId/projects/$projectId/pipelines/$pipelineId/executions/$executionId/pipeline',
  component: lazyRouteComponent(() =>
    import('./components/mock-portals/HarnessMockPortal').then((m) => ({
      default: function MockHarnessExecutionPipelineSuffixRouteView() {
        const params = mockHarnessExecutionPipelineSuffixRoute.useParams();
        return (
          <m.HarnessMockPortal
            accountId={params.accountId}
            orgId={params.orgId}
            projectId={params.projectId}
            pipelineId={params.pipelineId}
            executionId={params.executionId}
          />
        );
      },
    })),
  ),
});

// Legacy path redirects so bookmarked URLs land cleanly on the new workspace routes
const legacyTraceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/trace',
  beforeLoad: () => {
    throw redirect({ to: '/batch-prs' });
  },
});

const legacyKnowledgeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/knowledge',
  beforeLoad: () => {
    throw redirect({ to: '/codegraph' });
  },
});

const legacyStandardsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/standards',
  beforeLoad: () => {
    throw redirect({ to: '/signoff' });
  },
});

const legacyAgentCoreRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/agentcore',
  beforeLoad: () => {
    throw redirect({ to: '/onboarding' });
  },
});

const legacyRunsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/runs',
  beforeLoad: () => {
    throw redirect({ to: '/batch-prs' });
  },
});

const legacyRunDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/runs/$unitId',
  beforeLoad: ({ params }) => {
    throw redirect({ to: '/apps/$appId', params: { appId: params.unitId } });
  },
});

const legacyCampaignsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/campaigns',
  beforeLoad: () => {
    throw redirect({ to: '/codegraph' });
  },
});

const legacyInboxRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/inbox',
  beforeLoad: () => {
    throw redirect({ to: '/signoff' });
  },
});

const routeTree = rootRoute.addChildren([
  roadmapRoute,
  codeGraphRoute,
  onboardingRoute,
  batchPrsRoute,
  signoffRoute,
  appDetailRoute,
  mockPortalsIndexRoute,
  mockServiceNowRoute,
  mockServiceNowApproveRoute,
  mockSailPointRoute,
  mockSailPointApproveRoute,
  mockJiraIntakeRoute,
  mockHarnessRedirectRoute,
  mockHarnessPipelinesRoute,
  mockHarnessPipelineStudioRoute,
  mockHarnessExecutionRoute,
  mockHarnessExecutionPipelineSuffixRoute,
  legacyTraceRoute,
  legacyKnowledgeRoute,
  legacyStandardsRoute,
  legacyAgentCoreRoute,
  legacyRunsRoute,
  legacyRunDetailRoute,
  legacyCampaignsRoute,
  legacyInboxRoute,
]);

export const router = createRouter({
  routeTree,
  defaultPreload: 'intent',
  defaultPendingComponent: RoutePendingFallback,
  defaultPendingMs: 60,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

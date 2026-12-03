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
import { FactoryProvider } from './data/store';

function RoutePendingFallback() {
  return (
    <div
      className="flex flex-1 items-center justify-center px-6 py-12 text-[12px]"
      style={{ color: 'var(--text-tertiary)', fontFamily: 'var(--font-mono)' }}
      aria-busy="true"
    >
      Loading workspace view…
    </div>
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

const roadmapRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: lazyRouteComponent(() =>
    import('./routes/RoadmapPage').then((m) => ({ default: m.RoadmapPage })),
  ),
});

const codeGraphRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/codegraph',
  component: lazyRouteComponent(() =>
    import('./routes/CodeGraphPage').then((m) => ({ default: m.CodeGraphPage })),
  ),
});

const onboardingRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/onboarding',
  component: lazyRouteComponent(() =>
    import('./routes/OnboardingPage').then((m) => ({ default: m.OnboardingPage })),
  ),
});

const batchPrsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/batch-prs',
  component: lazyRouteComponent(() =>
    import('./routes/BatchPRsPage').then((m) => ({ default: m.BatchPRsPage })),
  ),
});

const signoffRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/signoff',
  component: lazyRouteComponent(() =>
    import('./routes/StandardsReviewPage').then((m) => ({ default: m.StandardsReviewPage })),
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
  beforeLoad: () => {
    throw redirect({ to: '/' });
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

export type MigrationStrategy = 'as-is' | 'modernize' | 'retire';

export type WaveStatus = 'on_track' | 'active' | 'blocked' | 'planned';

export type WaveTone = 'emerald' | 'accent' | 'amber' | 'muted';

export type RoadmapFilter = 'all' | 'as-is' | 'modernize' | 'db-locked';

export interface WaveAppItem {
  id: string;
  name: string;
  strategy: MigrationStrategy;
  progress: number;
  prMerged: number;
  prTotal: number;
  harnessStage: string;
  wp00Status:
    | 'Verified'
    | 'In Progress'
    | 'Blocked (DB)'
    | 'Spec Review'
    | 'Pending'
    | 'Queued'
    | 'Sunset Plan';
  dbLockTable: string | null;
  startMonth: number;
  endMonth: number;
}

export interface MigrationWave {
  id: 'W0' | 'W1' | 'W2' | 'W3' | 'W4';
  title: string;
  status: WaveStatus;
  tone: WaveTone;
  startMonth: number;
  endMonth: number;
  targetMonthLabel: string;
  progress: number;
  appCounts: {
    total: number;
    asIs: number;
    modernize: number;
    retire: number;
  };
  dbLocked: boolean;
  dbLockTables: string[];
  evidenceSummary: string;
  barLabel: string;
  barMetric: string;
  apps: WaveAppItem[];
}

export const ROADMAP_TIMELINE_MONTHS = [
  { month: 2, label: 'M2', isNow: false },
  { month: 4, label: 'M4 · Now', isNow: true },
  { month: 7, label: 'M7', isNow: false },
  { month: 10, label: 'M10', isNow: false },
  { month: 13, label: 'M13', isNow: false },
  { month: 16, label: 'M16', isNow: false },
  { month: 19, label: 'M19', isNow: false },
  { month: 22, label: 'M22', isNow: false },
  { month: 24, label: 'M24', isNow: false },
] as const;

export const CURRENT_MIGRATION_MONTH = 4;
export const TARGET_CUTOVER_MONTH = 24;

export const MIGRATION_WAVES: MigrationWave[] = [
  {
    id: 'W0',
    title: 'Custody Pilot',
    status: 'on_track',
    tone: 'emerald',
    startMonth: 2,
    endMonth: 7,
    targetMonthLabel: 'M7',
    progress: 84,
    appCounts: { total: 2, asIs: 2, modernize: 0, retire: 0 },
    dbLocked: false,
    dbLockTables: [],
    evidenceSummary: '2 As-Is apps · WP-00 verified',
    barLabel: 'W0 Cutover (M7)',
    barMetric: '2/2 PRs',
    apps: [
      {
        id: 'APP-W0-01',
        name: 'custody-fee-calc',
        strategy: 'as-is',
        progress: 92,
        prMerged: 4,
        prTotal: 4,
        harnessStage: 'Prod Shadow',
        wp00Status: 'Verified',
        dbLockTable: null,
        startMonth: 2,
        endMonth: 6.5,
      },
      {
        id: 'APP-W0-02',
        name: 'fx-static-sync',
        strategy: 'as-is',
        progress: 76,
        prMerged: 3,
        prTotal: 4,
        harnessStage: 'UAT Live',
        wp00Status: 'Verified',
        dbLockTable: null,
        startMonth: 2.5,
        endMonth: 7,
      },
    ],
  },
  {
    id: 'W1',
    title: 'As-Is Standardizer',
    status: 'active',
    tone: 'accent',
    startMonth: 4,
    endMonth: 13,
    targetMonthLabel: 'M13',
    progress: 38,
    appCounts: { total: 8, asIs: 8, modernize: 0, retire: 0 },
    dbLocked: true,
    dbLockTables: ['NAV_VALUATION_DTL', 'SYB_CORE_POSITIONS'],
    evidenceSummary: '8 As-Is apps · Onboarding active',
    barLabel: 'W1 · 8 As-Is Standard Pattern',
    barMetric: 'M13',
    apps: [
      {
        id: 'APP-012',
        name: 'nav-valuation-batch',
        strategy: 'as-is',
        progress: 40,
        prMerged: 2,
        prTotal: 5,
        harnessStage: '2/5 onboarding · SailPoint ready',
        wp00Status: 'In Progress',
        dbLockTable: 'NAV_VALUATION_DTL',
        startMonth: 4,
        endMonth: 10,
      },
      {
        id: 'APP-014',
        name: 'custody-recon-engine',
        strategy: 'as-is',
        progress: 100,
        prMerged: 5,
        prTotal: 5,
        harnessStage: '5/5 simulated · Live pending',
        wp00Status: 'Pending',
        dbLockTable: 'NAV_VALUATION_DTL',
        startMonth: 4,
        endMonth: 11,
      },
      {
        id: 'APP-019',
        name: 'fx-settlement-feed',
        strategy: 'as-is',
        progress: 20,
        prMerged: 1,
        prTotal: 5,
        harnessStage: '1/5 onboarding · Harness API',
        wp00Status: 'Pending',
        dbLockTable: 'SYB_CORE_POSITIONS',
        startMonth: 5,
        endMonth: 12,
      },
      {
        id: 'APP-022',
        name: 'reg-reporting-eod',
        strategy: 'as-is',
        progress: 32,
        prMerged: 2,
        prTotal: 4,
        harnessStage: 'Dev Provisioned',
        wp00Status: 'Blocked (DB)',
        dbLockTable: 'NAV_VALUATION_DTL',
        startMonth: 5.5,
        endMonth: 13,
      },
      {
        id: 'APP-027',
        name: 'corp-actions-parser',
        strategy: 'as-is',
        progress: 40,
        prMerged: 2,
        prTotal: 3,
        harnessStage: 'Dev Live',
        wp00Status: 'In Progress',
        dbLockTable: null,
        startMonth: 6,
        endMonth: 12.5,
      },
    ],
  },
  {
    id: 'W2',
    title: 'Shared Sybase Core',
    status: 'blocked',
    tone: 'amber',
    startMonth: 9,
    endMonth: 17,
    targetMonthLabel: 'M17',
    progress: 12,
    appCounts: { total: 14, asIs: 13, modernize: 1, retire: 0 },
    dbLocked: true,
    dbLockTables: ['NAV_VALUATION_DTL', 'POSITION_LEDGER'],
    evidenceSummary: '14 apps · Blocked by NAV_VALUATION_DTL',
    barLabel: 'Sybase Dual-Source Lock',
    barMetric: 'M17',
    apps: [
      {
        id: 'APP-031',
        name: 'pricing-curve-loader',
        strategy: 'as-is',
        progress: 18,
        prMerged: 1,
        prTotal: 5,
        harnessStage: 'Connector Ready',
        wp00Status: 'Blocked (DB)',
        dbLockTable: 'POSITION_LEDGER',
        startMonth: 9,
        endMonth: 15,
      },
      {
        id: 'APP-034',
        name: 'fund-accounting-eod',
        strategy: 'as-is',
        progress: 14,
        prMerged: 1,
        prTotal: 4,
        harnessStage: 'Dev Skeleton',
        wp00Status: 'Blocked (DB)',
        dbLockTable: 'NAV_VALUATION_DTL',
        startMonth: 10,
        endMonth: 16,
      },
      {
        id: 'APP-038',
        name: 'dividend-cash-projection',
        strategy: 'as-is',
        progress: 8,
        prMerged: 0,
        prTotal: 4,
        harnessStage: 'Not Started',
        wp00Status: 'Blocked (DB)',
        dbLockTable: 'POSITION_LEDGER',
        startMonth: 11,
        endMonth: 17,
      },
      {
        id: 'APP-041',
        name: 'tax-lot-allocator',
        strategy: 'as-is',
        progress: 15,
        prMerged: 1,
        prTotal: 3,
        harnessStage: 'Dev Skeleton',
        wp00Status: 'Pending',
        dbLockTable: 'POSITION_LEDGER',
        startMonth: 10.5,
        endMonth: 16.5,
      },
      {
        id: 'APP-045',
        name: 'client-statement-portal',
        strategy: 'modernize',
        progress: 12,
        prMerged: 2,
        prTotal: 6,
        harnessStage: 'Spec Baseline',
        wp00Status: 'Spec Review',
        dbLockTable: 'NAV_VALUATION_DTL',
        startMonth: 9,
        endMonth: 17,
      },
    ],
  },
  {
    id: 'W3',
    title: 'Modernize Track',
    status: 'planned',
    tone: 'muted',
    startMonth: 7,
    endMonth: 20,
    targetMonthLabel: 'M20',
    progress: 6,
    appCounts: { total: 8, asIs: 0, modernize: 8, retire: 0 },
    dbLocked: true,
    dbLockTables: ['POSITION_LEDGER'],
    evidenceSummary: '8 apps · Blitzy Spec + Parallel Run',
    barLabel: 'Modernize · 3-Month Parallel Verification',
    barMetric: 'M20',
    apps: [
      {
        id: 'APP-049',
        name: 'cash-sweep-orchestrator',
        strategy: 'modernize',
        progress: 8,
        prMerged: 1,
        prTotal: 5,
        harnessStage: 'Spec Baseline',
        wp00Status: 'Pending',
        dbLockTable: null,
        startMonth: 8.5,
        endMonth: 18.5,
      },
      {
        id: 'APP-052',
        name: 'client-statement-gen',
        strategy: 'modernize',
        progress: 4,
        prMerged: 0,
        prTotal: 4,
        harnessStage: 'Not Started',
        wp00Status: 'Pending',
        dbLockTable: null,
        startMonth: 10,
        endMonth: 19.5,
      },
      {
        id: 'APP-056',
        name: 'trade-affirmation-hub',
        strategy: 'modernize',
        progress: 2,
        prMerged: 0,
        prTotal: 5,
        harnessStage: 'Not Started',
        wp00Status: 'Blocked (DB)',
        dbLockTable: 'POSITION_LEDGER',
        startMonth: 11,
        endMonth: 20,
      },
    ],
  },
  {
    id: 'W4',
    title: 'High-Volume Cutover',
    status: 'planned',
    tone: 'muted',
    startMonth: 15,
    endMonth: 24,
    targetMonthLabel: 'M24',
    progress: 0,
    appCounts: { total: 46, asIs: 34, modernize: 0, retire: 12 },
    dbLocked: false,
    dbLockTables: [],
    evidenceSummary: '34 As-Is + 12 Retire · Batch Change',
    barLabel: 'M23 Peak Cutover (30 apps/mo)',
    barMetric: 'M24',
    apps: [
      {
        id: 'APP-061',
        name: 'swift-mt54x-settlement-parser',
        strategy: 'as-is',
        progress: 0,
        prMerged: 0,
        prTotal: 3,
        harnessStage: 'Queued',
        wp00Status: 'Queued',
        dbLockTable: null,
        startMonth: 15,
        endMonth: 21,
      },
      {
        id: 'APP-067',
        name: 'global-corporate-actions-feed',
        strategy: 'as-is',
        progress: 0,
        prMerged: 0,
        prTotal: 3,
        harnessStage: 'Queued',
        wp00Status: 'Queued',
        dbLockTable: null,
        startMonth: 17,
        endMonth: 23,
      },
      {
        id: 'APP-072',
        name: 'legacy-fax-confirm',
        strategy: 'retire',
        progress: 0,
        prMerged: 0,
        prTotal: 1,
        harnessStage: 'Decommission',
        wp00Status: 'Sunset Plan',
        dbLockTable: null,
        startMonth: 19,
        endMonth: 23.5,
      },
      {
        id: 'APP-078',
        name: 'solaris-ftp-spooler',
        strategy: 'retire',
        progress: 0,
        prMerged: 0,
        prTotal: 1,
        harnessStage: 'Decommission',
        wp00Status: 'Sunset Plan',
        dbLockTable: null,
        startMonth: 20,
        endMonth: 24,
      },
    ],
  },
];

export const PORTFOLIO_TOTALS = {
  total: MIGRATION_WAVES.reduce((acc, w) => acc + w.appCounts.total, 0),
  asIs: MIGRATION_WAVES.reduce((acc, w) => acc + w.appCounts.asIs, 0),
  modernize: MIGRATION_WAVES.reduce((acc, w) => acc + w.appCounts.modernize, 0),
  retire: MIGRATION_WAVES.reduce((acc, w) => acc + w.appCounts.retire, 0),
  dbLockedWaves: MIGRATION_WAVES.filter((w) => w.dbLocked).length,
};

/* ============================================================================
   CODEGRAPH + OPENWIKI DATASET
   ============================================================================ */

export type GraphNodeKind =
  | 'app'
  | 'sybase_table'
  | 'target_db'
  | 'scheduler'
  | 'program'
  | 'procedure'
  | 'view'
  | 'trigger';

export type GraphEdgeKind = 'extracted' | 'runtime_audit' | 'blast_radius';

export type McpToolName = 'knowledge_graph_impact' | 'factory_db_dependencies';

export interface OpenWikiClaim {
  id: string;
  text: string;
  filePath: string;
  line: number;
  sha256Short: string;
  fresh: boolean;
  mcpTool: McpToolName;
  verifiedAt: string;
}

export interface CodeGraphNode {
  id: string;
  code: string;
  name: string;
  kind: GraphNodeKind;
  wave: string;
  subtitle: string;
  x: number;
  y: number;
  width: number;
  height: number;
  tone: 'accent' | 'amber' | 'emerald' | 'rose' | 'muted';
  mcpTool: McpToolName;
  sharedTable: string;
  runtimeAudit: string;
  sybaseLock: boolean;
  claims: OpenWikiClaim[];
}

export interface CodeGraphEdge {
  id: string;
  source: string;
  target: string;
  kind: GraphEdgeKind;
  label: string;
  sybaseLock: boolean;
  ops?: string[];
  statementCount?: number;
  evidenceCount?: number;
}

export const CODEGRAPH_NODES: CodeGraphNode[] = [
  {
    id: 'app-012',
    code: 'APP-012',
    name: 'nav-valuation-batch',
    kind: 'app',
    wave: 'W1',
    subtitle: 'As-Is · Wave W1 · Blast radius: 3 shared readers',
    x: 34,
    y: 44,
    width: 192,
    height: 64,
    tone: 'accent',
    mcpTool: 'knowledge_graph_impact',
    sharedTable: 'NAV_VALUATION_DTL',
    runtimeAudit: '42,810 reads / day',
    sybaseLock: true,
    claims: [
      {
        id: 'cl-012-1',
        text: 'Writes end-of-day base market value (`MKT_VAL_BASE`) at 22:15 EST before `APP-014` reconciliation snapshot starts.',
        filePath: 'src/batch/eod_nav.pc',
        line: 142,
        sha256Short: '8f3a1c',
        fresh: true,
        mcpTool: 'knowledge_graph_impact',
        verifiedAt: '14m ago',
      },
      {
        id: 'cl-012-2',
        text: 'Uses hardcoded `/opt/custody/sybase/interfaces` path; covered by Batch PR recipe `legacy-path-rewrite`.',
        filePath: 'bin/run_nav.ksh',
        line: 19,
        sha256Short: '4d90e2',
        fresh: true,
        mcpTool: 'knowledge_graph_impact',
        verifiedAt: '14m ago',
      },
    ],
  },
  {
    id: 'app-014',
    code: 'APP-014',
    name: 'custody-recon-engine',
    kind: 'app',
    wave: 'W1',
    subtitle: 'As-Is · Wave W1 · Sybase EOD consumer',
    x: 34,
    y: 146,
    width: 192,
    height: 64,
    tone: 'amber',
    mcpTool: 'knowledge_graph_impact',
    sharedTable: 'NAV_VALUATION_DTL',
    runtimeAudit: '31,420 reads / day',
    sybaseLock: true,
    claims: [
      {
        id: 'cl-014-1',
        text: 'Executes `sp_recon_nav_delta` against `NAV_VALUATION_DTL` with `HOLDLOCK`; requires DMS lag < 250ms during dual-run.',
        filePath: 'sql/procs/sp_recon_nav_delta.sql',
        line: 67,
        sha256Short: 'c72b4e',
        fresh: true,
        mcpTool: 'factory_db_dependencies',
        verifiedAt: '22m ago',
      },
      {
        id: 'cl-014-2',
        text: 'Dry-run covers 14 historical settlement dates; live parity verification is pending.',
        filePath: 'tests/wp00/recon_parity.spec.ts',
        line: 88,
        sha256Short: '19e8aa',
        fresh: true,
        mcpTool: 'knowledge_graph_impact',
        verifiedAt: '22m ago',
      },
    ],
  },
  {
    id: 'app-022',
    code: 'APP-022',
    name: 'reg-reporting-eod',
    kind: 'app',
    wave: 'W1',
    subtitle: 'As-Is · Wave W1 · Cross-table Sybase reader',
    x: 34,
    y: 248,
    width: 192,
    height: 64,
    tone: 'amber',
    mcpTool: 'factory_db_dependencies',
    sharedTable: 'NAV_VALUATION_DTL + POSITION_LEDGER',
    runtimeAudit: '18,940 reads / day',
    sybaseLock: true,
    claims: [
      {
        id: 'cl-022-1',
        text: 'Joins `NAV_VALUATION_DTL` and `POSITION_LEDGER` on `FUND_ID, AS_OF_DT` for Form N-PORT daily filing.',
        filePath: 'src/queries/nport_extract.sql',
        line: 34,
        sha256Short: 'a10f9d',
        fresh: true,
        mcpTool: 'factory_db_dependencies',
        verifiedAt: '31m ago',
      },
      {
        id: 'cl-022-2',
        text: 'Cannot cut over ahead of `W2` unless Aurora shadow view replicates both Sybase tables atomically.',
        filePath: 'docs/cutover-gates/app-022.md',
        line: 12,
        sha256Short: '55be03',
        fresh: false,
        mcpTool: 'knowledge_graph_impact',
        verifiedAt: '4d ago',
      },
    ],
  },
  {
    id: 'app-031',
    code: 'APP-031',
    name: 'pricing-curve-loader',
    kind: 'app',
    wave: 'W2',
    subtitle: 'As-Is · Wave W2 · Primary POSITION_LEDGER writer',
    x: 34,
    y: 350,
    width: 192,
    height: 64,
    tone: 'rose',
    mcpTool: 'factory_db_dependencies',
    sharedTable: 'POSITION_LEDGER',
    runtimeAudit: '96,200 writes / day',
    sybaseLock: true,
    claims: [
      {
        id: 'cl-031-1',
        text: 'Uses Sybase bulk-copy (`bcp`) into `POSITION_LEDGER` every 15 minutes; requires PostgreSQL `COPY` adapter in W2.',
        filePath: 'src/ingest/bcp_loader.c',
        line: 211,
        sha256Short: '9c41f7',
        fresh: true,
        mcpTool: 'factory_db_dependencies',
        verifiedAt: '9m ago',
      },
      {
        id: 'cl-031-2',
        text: 'Emits completion flag consumed by `BOX_CUSTODY_EOD_2230` AutoSys gate after final T+0 lot posting.',
        filePath: 'autosys/jil/app031_post.jil',
        line: 41,
        sha256Short: 'e03b2a',
        fresh: true,
        mcpTool: 'knowledge_graph_impact',
        verifiedAt: '9m ago',
      },
    ],
  },
  {
    id: 'sybase-nav',
    code: 'SYBASE · SHARED LOCK',
    name: 'NAV_VALUATION_DTL',
    kind: 'sybase_table',
    wave: 'W2',
    subtitle: 'Sybase ASE 16 · Shared Lock · 3 active consumers',
    x: 342,
    y: 112,
    width: 204,
    height: 70,
    tone: 'amber',
    mcpTool: 'factory_db_dependencies',
    sharedTable: 'syb_custody_prod.dbo.NAV_VALUATION_DTL',
    runtimeAudit: '93,170 ops / day (MDA)',
    sybaseLock: true,
    claims: [
      {
        id: 'cl-syb-nav-1',
        text: 'Sybase MDA `monOpenObjectActivity` confirms 3 live app logins (`app012_svc`, `app014_ro`, `app022_ro`) over last 30 days.',
        filePath: 'audit/sybase-mda/nav_valuation_dtl.json',
        line: 18,
        sha256Short: '7e14b9',
        fresh: true,
        mcpTool: 'factory_db_dependencies',
        verifiedAt: '6m ago',
      },
      {
        id: 'cl-syb-nav-2',
        text: 'DMS ongoing replication task `custody-nav-cdc` is active with 110ms p95 latency to Aurora RDS.',
        filePath: 'infra/dms/nav_valuation_cdc.tf',
        line: 53,
        sha256Short: '31d6c0',
        fresh: true,
        mcpTool: 'factory_db_dependencies',
        verifiedAt: '6m ago',
      },
    ],
  },
  {
    id: 'sybase-pos',
    code: 'SYBASE · SHARED LOCK',
    name: 'POSITION_LEDGER',
    kind: 'sybase_table',
    wave: 'W2',
    subtitle: 'Sybase ASE 16 · Shared Lock · Dual-source cutover gate',
    x: 342,
    y: 298,
    width: 204,
    height: 70,
    tone: 'amber',
    mcpTool: 'factory_db_dependencies',
    sharedTable: 'syb_custody_prod.dbo.POSITION_LEDGER',
    runtimeAudit: '148,500 ops / day (MDA)',
    sybaseLock: true,
    claims: [
      {
        id: 'cl-syb-pos-1',
        text: 'Locks Wave W2 and W3 modernize dual-write until `APP-031` and `APP-022` switch connection strings atomically.',
        filePath: 'audit/sybase-mda/position_ledger.json',
        line: 29,
        sha256Short: 'b802e5',
        fresh: true,
        mcpTool: 'factory_db_dependencies',
        verifiedAt: '6m ago',
      },
      {
        id: 'cl-syb-pos-2',
        text: 'Partitioned by `TRADE_MONTH`; Aurora target uses declarative range partitioning with matching composite index.',
        filePath: 'db/aurora/migrations/004_position_ledger.sql',
        line: 14,
        sha256Short: '6f9a11',
        fresh: true,
        mcpTool: 'factory_db_dependencies',
        verifiedAt: '6m ago',
      },
    ],
  },
  {
    id: 'aurora-rds',
    code: 'Aurora RDS',
    name: 'W2 Target · PG 16',
    kind: 'target_db',
    wave: 'W2',
    subtitle: 'AWS Aurora PostgreSQL 16 · Multi-AZ target cluster',
    x: 654,
    y: 116,
    width: 170,
    height: 62,
    tone: 'emerald',
    mcpTool: 'factory_db_dependencies',
    sharedTable: 'custody-aurora-prod-01',
    runtimeAudit: 'DMS CDC shadow active',
    sybaseLock: false,
    claims: [
      {
        id: 'cl-rds-1',
        text: 'Row-count and checksum parity job verifies `NAV_VALUATION_DTL` and `POSITION_LEDGER` nightly at 23:00 EST.',
        filePath: 'infra/aurora/parity_check.py',
        line: 76,
        sha256Short: 'd42f88',
        fresh: true,
        mcpTool: 'factory_db_dependencies',
        verifiedAt: '11m ago',
      },
    ],
  },
  {
    id: 'autosys-eod',
    code: 'AutoSys EOD',
    name: '22:30 EST · Batch Gate',
    kind: 'scheduler',
    wave: 'W1',
    subtitle: 'Batch Scheduler · 14 downstream EOD jobs',
    x: 654,
    y: 302,
    width: 170,
    height: 62,
    tone: 'muted',
    mcpTool: 'knowledge_graph_impact',
    sharedTable: 'BOX_CUSTODY_EOD_2230',
    runtimeAudit: '14 dependent jobs / night',
    sybaseLock: true,
    claims: [
      {
        id: 'cl-auto-1',
        text: 'Hard SLA cutoff at 22:30 EST; any migration cutover must preserve `s(APP012_NAV_EOD)` exit code contract.',
        filePath: 'autosys/jil/box_custody_eod.jil',
        line: 8,
        sha256Short: '2a7c64',
        fresh: true,
        mcpTool: 'knowledge_graph_impact',
        verifiedAt: '18m ago',
      },
    ],
  },
];

export const CODEGRAPH_EDGES: CodeGraphEdge[] = [
  {
    id: 'e-012-nav',
    source: 'app-012',
    target: 'sybase-nav',
    kind: 'runtime_audit',
    label: 'Writes MKT_VAL_BASE',
    sybaseLock: true,
  },
  {
    id: 'e-014-nav',
    source: 'app-014',
    target: 'sybase-nav',
    kind: 'blast_radius',
    label: 'Reads EOD snapshot',
    sybaseLock: true,
  },
  {
    id: 'e-022-nav',
    source: 'app-022',
    target: 'sybase-nav',
    kind: 'blast_radius',
    label: 'Form N-PORT join',
    sybaseLock: true,
  },
  {
    id: 'e-022-pos',
    source: 'app-022',
    target: 'sybase-pos',
    kind: 'runtime_audit',
    label: 'Reads POS_QTY',
    sybaseLock: true,
  },
  {
    id: 'e-031-pos',
    source: 'app-031',
    target: 'sybase-pos',
    kind: 'blast_radius',
    label: 'bcp T+0 ledger',
    sybaseLock: true,
  },
  {
    id: 'e-nav-rds',
    source: 'sybase-nav',
    target: 'aurora-rds',
    kind: 'extracted',
    label: 'DMS CDC (110ms)',
    sybaseLock: false,
  },
  {
    id: 'e-pos-rds',
    source: 'sybase-pos',
    target: 'aurora-rds',
    kind: 'extracted',
    label: 'DMS CDC shadow',
    sybaseLock: false,
  },
  {
    id: 'e-nav-auto',
    source: 'sybase-nav',
    target: 'autosys-eod',
    kind: 'blast_radius',
    label: '22:15 EST gate',
    sybaseLock: true,
  },
  {
    id: 'e-pos-auto',
    source: 'sybase-pos',
    target: 'autosys-eod',
    kind: 'extracted',
    label: '22:30 EST trigger',
    sybaseLock: false,
  },
];

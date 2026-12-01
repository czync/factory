import { PORTAL_SELECTORS } from '../lib/zeroCdpBookmarklets';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { sha256Hex } from '@/lib/crypto';
import { syncColorSchemeMeta } from '@/lib/motion';
import {
  INITIAL_BATCH_RECIPES,
  INITIAL_ONBOARDING_APPS,
  type BatchRecipe,
  type BatchRecipeId,
  type OnboardingApp,
  type OnboardingLogEntry,
} from './executionData';
import {
  INITIAL_AGENTCORE_GATEWAY_TOOLS,
  INITIAL_AGENT_KIT_RELEASES,
  INITIAL_DECISION_QUEUE,
  INITIAL_DEPENDENCIES,
  INITIAL_REVIEW_BOTS,
  INITIAL_SHARED_TABLES,
  INITIAL_SME_GROUPS,
  INITIAL_UNITS,
  INITIAL_VERIFICATION_RULES,
  INITIAL_WAVES,
} from './seed';
import {
  CURRENT_ENGINEER,
  type AgentCoreGatewayTool,
  type AgentKitRelease,
  type AppScope,
  type AuditEvent,
  type BatchTraceRecord,
  type DecisionQueueItem,
  type DependencyFact,
  type InspectorTab,
  type MigrationUnit,
  type ReviewBotSpec,
  type SharedTable,
  type SmeRuleGroup,
  type ThemeMode,
  type ToastNotice,
  type VerificationRule,
  type WaveRecord,
} from './types';

interface ControlPlaneState {
  theme: ThemeMode;
  waves: WaveRecord[];
  units: MigrationUnit[];
  sharedTables: SharedTable[];
  dependencies: DependencyFact[];
  verificationRules: VerificationRule[];
  agentKitReleases: AgentKitRelease[];
  gatewayTools: AgentCoreGatewayTool[];
  reviewBots: ReviewBotSpec[];
  smeGroups: SmeRuleGroup[];
  decisionQueue: DecisionQueueItem[];
  auditLog: AuditEvent[];
  onboardingApps: OnboardingApp[];
  batchRecipes: BatchRecipe[];
}

export interface AuditChainVerification {
  valid: boolean;
  checkedCount: number;
  brokenEventId?: string;
  verifiedAt: string;
}

export interface CutoverDbLockResult {
  locked: boolean;
  blockingTables: SharedTable[];
}

export interface FactoryContextValue extends ControlPlaneState {
  // Derived views & UI controls
  scope: AppScope;
  setScope: (scope: AppScope) => void;
  scopedUnits: MigrationUnit[];
  batchTraces: BatchTraceRecord[];
  scopedBatchTraces: BatchTraceRecord[];
  inspectorUnitId: string | null;
  inspectorTab: InspectorTab;
  openInspector: (unitId: string, tab?: InspectorTab) => void;
  closeInspector: () => void;
  cmdPaletteOpen: boolean;
  setCmdPaletteOpen: (open: boolean) => void;
  toasts: ToastNotice[];
  pushToast: (tone: ToastNotice['tone'], title: string, detail?: string) => void;
  dismissToast: (id: string) => void;
  setTheme: (next: ThemeMode) => void;
  toggleTheme: () => void;

  // Onboarding & Batch PRs shared workspace state
  selectedOnboardingAppId: string;
  setSelectedOnboardingAppId: React.Dispatch<React.SetStateAction<string>>;
  onboardingReceiptSeq: number;
  setOnboardingReceiptSeq: React.Dispatch<React.SetStateAction<number>>;
  setOnboardingApps: React.Dispatch<React.SetStateAction<OnboardingApp[]>>;
  setBatchRecipes: React.Dispatch<React.SetStateAction<BatchRecipe[]>>;
  activeBatchRecipeId: BatchRecipeId;
  setActiveBatchRecipeId: React.Dispatch<React.SetStateAction<BatchRecipeId>>;
  checkedBatchReposByRecipe: Record<BatchRecipeId, string[]>;
  setCheckedBatchReposByRecipe: React.Dispatch<
    React.SetStateAction<Record<BatchRecipeId, string[]>>
  >;
  previewBatchAppByRecipe: Partial<Record<BatchRecipeId, string>>;
  setPreviewBatchAppByRecipe: React.Dispatch<
    React.SetStateAction<Partial<Record<BatchRecipeId, string>>>
  >;
  nextBatchPrNumber: number;
  setNextBatchPrNumber: React.Dispatch<React.SetStateAction<number>>;

  // Lightweight real actions
  confirmDependencyFact: (depId: string, note?: string) => Promise<void>;
  markKnowledgeSynced: (unitId: string, mode?: 'agentcore' | 'local') => Promise<void>;
  triggerAgentCorePrReview: (unitId: string, prNumber: string) => Promise<void>;
  confirmSmeRules: (
    groupId: string,
    ruleIds: string[],
    decision: 'CONFIRMED' | 'REJECTED',
    note?: string,
  ) => Promise<void>;
  resolveDecisionItem: (
    itemId: string,
    decision: 'APPROVED' | 'REJECTED',
    note?: string,
  ) => Promise<void>;
  evaluateCutoverDbLock: (unitId: string) => CutoverDbLockResult;
  notifyCopied: (label: string) => void;
  verifyAuditChain: () => Promise<AuditChainVerification>;
  resetDemoData: () => void;
}

const STORAGE_KEY = 'migration-control-plane-v4';
const THEME_STORAGE_KEY = 'factory-theme';
const GENESIS_HASH = '0000000000000000000000000000000000000000000000000000000000000000';

export function buildInitialCheckedBatchMap(
  recipes: readonly BatchRecipe[],
): Record<BatchRecipeId, string[]> {
  const map = {} as Record<BatchRecipeId, string[]>;
  for (const recipe of recipes) {
    map[recipe.id] = recipe.repos.filter((r) => r.status === 'ready').map((r) => r.appId);
  }
  return map;
}

function nowStamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

async function buildInitialAuditLog(): Promise<AuditEvent[]> {
  const seeds: Omit<AuditEvent, 'prevEventHash' | 'currentEventHash'>[] = [
    {
      id: 'EVT-1001',
      timestamp: '2027-03-19 09:20:14',
      category: 'FACT',
      initiatorUser: 'system:sybase-mda-sync',
      executorType: 'DETERMINISTIC_SCRIPT',
      sourceType: 'RUNTIME',
      unitId: 'APP-019',
      summary:
        'Sybase MDA runtime audit cross-check captured unregistered read on SYB_CORE_POSITIONS (T_runtime \\ T_code)',
      payloadJson: JSON.stringify({
        table: 'SYB_CORE_POSITIONS',
        dbAccount: 'svc_tradeconf_mq',
        hits30d: 28,
      }),
    },
    {
      id: 'EVT-1002',
      timestamp: '2027-03-20 14:05:32',
      category: 'EXECUTION',
      initiatorUser: 'm.zhou@custody.internal',
      executorType: 'DETERMINISTIC_SCRIPT',
      sourceType: 'EXTERNAL_WEBHOOK',
      unitId: 'APP-W0-01',
      summary: 'WP-00 baseline sampler sealed 148,200 sanitized golden rows to S3 Object Lock',
      payloadJson: JSON.stringify({
        s3Uri: 's3://factory-baselines/app-w0-01/bl-20270311.tar.zst',
        sha256: '8f4c1a90d7e32b5f61c9e8b204a5d7c1e3f980a1b4d2c7e65f1903a8b2d4c17e',
      }),
    },
    {
      id: 'EVT-1003',
      timestamp: '2027-03-20 18:19:08',
      category: 'FACT',
      initiatorUser: 'm.zhou@custody.internal',
      executorType: 'AGENT',
      agentMetadata: {
        tool: '@factory/agent-kit v2.4.1 · Copilot Squad',
        model: 'claude-sonnet-4.5 (GitHub Copilot)',
        onBehalfOf: 'm.zhou@custody.internal',
      },
      sourceType: 'AI_DRAFT',
      unitId: 'APP-024',
      summary:
        'Local agent-kit verify flagged PR #407 for SQLFLUFF-SYB-001 violation and 37 WP-00 interest diff rows',
      payloadJson: JSON.stringify({
        pr: 'PR #407',
        rule: 'SQLFLUFF-SYB-001',
        cluster: 'DIFF-024-1',
        rows: 37,
      }),
    },
    {
      id: 'EVT-1004',
      timestamp: '2027-03-21 07:45:12',
      category: 'EXECUTION',
      initiatorUser: 'factory:pr-webhook',
      executorType: 'AGENT',
      agentMetadata: {
        tool: 'AWS AgentCore Runtime (Knowledge Builder · MicroVM)',
        model: 'Bedrock · Claude 3.7 Sonnet (VPC PrivateLink)',
        onBehalfOf: 'm.zhou@custody.internal',
      },
      sourceType: 'CODE',
      unitId: 'APP-MOD-02',
      summary:
        'Blitzy exit PR #538 passed AgentCore pre-review & WP-00 dual-run; MicroVM synced 26 Claims to central knowledge repo',
      payloadJson: JSON.stringify({
        pr: 'PR #538',
        runtime: 'AgentCore Runtime (MicroVM)',
        cedarPolicy: 'WRITE_CENTRAL_KNOWLEDGE_ONLY',
        repoPath: 'migration-knowledge/app-mod-02/',
        claims: 26,
        graphNodes: 1140,
      }),
    },
    {
      id: 'EVT-1005',
      timestamp: '2027-03-21 08:42:51',
      category: 'DECISION',
      initiatorUser: 'y.lu@custody.internal (SME · GHE OAuth)',
      executorType: 'HUMAN',
      sourceType: 'HUMAN_CONFIRMED',
      unitId: 'APP-MOD-01A',
      summary:
        'Human SME signed off core rule NAV-R04 (>3% variance auto-hold), locked as authoritative Blitzy input spec',
      payloadJson: JSON.stringify({
        ruleCode: 'NAV-R04',
        sourceRef: 'cobol/nav_tolerance.cbl#L51-L78',
      }),
    },
  ];

  const chained: AuditEvent[] = [];
  let prev = GENESIS_HASH;
  for (const item of seeds) {
    const current = await sha256Hex(`${prev}|${item.id}|${item.timestamp}|${item.payloadJson}`);
    chained.push({
      ...item,
      prevEventHash: prev,
      currentEventHash: current,
    });
    prev = current;
  }
  return chained;
}

function readStoredFactoryTheme(): ThemeMode {
  if (typeof window !== 'undefined') {
    try {
      const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === 'light' || saved === 'dark') return saved;
      const rawState = window.localStorage.getItem(STORAGE_KEY);
      if (rawState) {
        const parsed = JSON.parse(rawState) as Partial<ControlPlaneState>;
        if (parsed.theme === 'light' || parsed.theme === 'dark') return parsed.theme;
      }
    } catch {
      // Ignore storage read errors
    }
  }
  return 'dark';
}

function makeDefaultState(theme: ThemeMode = 'dark'): ControlPlaneState {
  return {
    theme,
    waves: INITIAL_WAVES,
    units: INITIAL_UNITS,
    sharedTables: INITIAL_SHARED_TABLES,
    dependencies: INITIAL_DEPENDENCIES,
    verificationRules: INITIAL_VERIFICATION_RULES,
    agentKitReleases: INITIAL_AGENT_KIT_RELEASES,
    gatewayTools: INITIAL_AGENTCORE_GATEWAY_TOOLS,
    reviewBots: INITIAL_REVIEW_BOTS,
    smeGroups: INITIAL_SME_GROUPS,
    decisionQueue: INITIAL_DECISION_QUEUE,
    auditLog: [],
    onboardingApps: INITIAL_ONBOARDING_APPS,
    batchRecipes: INITIAL_BATCH_RECIPES,
  };
}

function hydrateUnitsWithAgentCore(units: MigrationUnit[]): MigrationUnit[] {
  const seedById = new Map(INITIAL_UNITS.map((u) => [u.id, u]));
  return units.map((u) => {
    const seedUnit = seedById.get(u.id);
    if (!seedUnit) return u;
    const seedPrByNum = new Map(seedUnit.activePrs.map((p) => [p.prNumber, p]));
    return {
      ...u,
      knowledge: {
        ...u.knowledge,
        dispatchRuntime: u.knowledge.dispatchRuntime ?? seedUnit.knowledge.dispatchRuntime,
      },
      activePrs: u.activePrs.map((pr) => ({
        ...pr,
        autoReview: pr.autoReview ?? seedPrByNum.get(pr.prNumber)?.autoReview,
      })),
    };
  });
}

function hydrateReviewBots(bots: ReviewBotSpec[]): ReviewBotSpec[] {
  const seedById = new Map(INITIAL_REVIEW_BOTS.map((b) => [b.id, b]));
  return bots.map((b) => {
    const seedBot = seedById.get(b.id);
    return {
      ...b,
      runtime: b.runtime ?? seedBot?.runtime,
      cedarPolicy: b.cedarPolicy ?? seedBot?.cedarPolicy,
    };
  });
}

function sanitizeStoredOnboardingLog(entry: OnboardingLogEntry): OnboardingLogEntry {
  let message = entry.message;
  if (/^factory onboard /.test(message) && !message.includes('--dry-run')) {
    message = `${message} --dry-run`;
  }
  message = message.replace(/human submit confirmed/gi, 'browser submit not performed');
  message = message.replace(
    /Captured receipt (.+?) and synced to factory-server/gi,
    'Dry-run receipt $1 recorded locally · no upstream receipt confirmed',
  );
  message = message.replace(
    /All \d+ onboarding receipts synced to factory-server\. Ready for WP-00 baseline\./gi,
    'Dry-run preview completed locally; no upstream submissions persisted. Live verification remains required before WP-00 baseline.',
  );
  message = message.replace(
    /All onboarding steps complete for (.+?)\. Ready for WP-00 baseline\./gi,
    'All onboarding steps simulated for $1. Live browser/API submission remains required before WP-00 baseline.',
  );
  message = message.replace(
    /returned resource ([^ ]+) \(201 Created\)/gi,
    'external API call not performed; local receipt $1',
  );
  message = message.replace(/14 derived (parameters|fields)/gi, '4 derived $1');

  for (const spec of Object.values(PORTAL_SELECTORS)) {
    const pattern = new RegExp(
      `Filled \\d+ fields on ${spec.shortName} via local Chrome CDP`,
      'gi',
    );
    message = message.replace(
      pattern,
      `Dry-run prepared ${spec.fields.length} fields on ${spec.shortName} via local recipe`,
    );
  }

  if (message === entry.message) return entry;
  return {
    ...entry,
    level: 'info',
    message,
  };
}

function hydrateOnboardingApps(apps: OnboardingApp[]): OnboardingApp[] {
  const seedById = new Map(INITIAL_ONBOARDING_APPS.map((app) => [app.id, app]));
  return apps.map((app) => {
    const seedApp = seedById.get(app.id);
    return {
      ...app,
      steps: (Array.isArray(app.steps) ? app.steps : (seedApp?.steps ?? [])).map((step) => {
        const seedStep = seedApp?.steps.find((candidate) => candidate.id === step.id);
        return seedStep
          ? {
              ...step,
              fieldCount: seedStep.fieldCount,
              subtitle: seedStep.subtitle,
            }
          : step;
      }),
      initialLogs: (Array.isArray(app.initialLogs)
        ? app.initialLogs
        : (seedApp?.initialLogs ?? [])
      ).map(sanitizeStoredOnboardingLog),
    };
  });
}

function loadInitialState(): ControlPlaneState {
  const factoryTheme = readStoredFactoryTheme();
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<ControlPlaneState>;
        if (
          parsed &&
          (parsed.theme === 'light' || parsed.theme === 'dark') &&
          Array.isArray(parsed.units) &&
          parsed.units.length > 0 &&
          Array.isArray(parsed.verificationRules) &&
          Array.isArray(parsed.agentKitReleases) &&
          Array.isArray(parsed.decisionQueue) &&
          Array.isArray(parsed.reviewBots)
        ) {
          return {
            theme: factoryTheme,
            waves: Array.isArray(parsed.waves) ? parsed.waves : INITIAL_WAVES,
            units: hydrateUnitsWithAgentCore(parsed.units),
            sharedTables: Array.isArray(parsed.sharedTables)
              ? parsed.sharedTables
              : INITIAL_SHARED_TABLES,
            dependencies: Array.isArray(parsed.dependencies)
              ? parsed.dependencies
              : INITIAL_DEPENDENCIES,
            verificationRules: parsed.verificationRules,
            agentKitReleases: parsed.agentKitReleases,
            gatewayTools: Array.isArray(parsed.gatewayTools)
              ? parsed.gatewayTools
              : INITIAL_AGENTCORE_GATEWAY_TOOLS,
            reviewBots: hydrateReviewBots(parsed.reviewBots),
            smeGroups: Array.isArray(parsed.smeGroups) ? parsed.smeGroups : INITIAL_SME_GROUPS,
            decisionQueue: parsed.decisionQueue,
            auditLog: Array.isArray(parsed.auditLog) ? parsed.auditLog : [],
            onboardingApps:
              Array.isArray(parsed.onboardingApps) && parsed.onboardingApps.length > 0
                ? hydrateOnboardingApps(parsed.onboardingApps)
                : INITIAL_ONBOARDING_APPS,
            batchRecipes:
              Array.isArray(parsed.batchRecipes) && parsed.batchRecipes.length > 0
                ? parsed.batchRecipes
                : INITIAL_BATCH_RECIPES,
          };
        }
      }
    } catch {
      // Ignore corrupt localStorage payload
    }
  }
  return makeDefaultState(factoryTheme);
}

function deriveBatchTraces(units: MigrationUnit[]): BatchTraceRecord[] {
  return units.flatMap((unit) =>
    unit.activePrs.map((pr) => {
      const numericPr = pr.prNumber.replace(/\D/g, '');
      const localCommand =
        pr.aiExecutor === 'Blitzy (Blackbox)'
          ? `agent-kit verify --app ${unit.code} --wp WP-00 --blitzy-pr ${numericPr}`
          : `agent-kit verify --app ${unit.code} --wp ${pr.wpCode}`;

      return {
        id: `TRC-${unit.id}-${numericPr || pr.wpCode}`,
        unitId: unit.id,
        unitCode: unit.code,
        unitName: unit.name,
        disposition: unit.disposition,
        wave: unit.wave,
        owner: unit.owner,
        isMine: unit.isMine,
        wpCode: pr.wpCode,
        jiraKey: pr.jiraKey,
        jiraSummary: pr.title,
        pr,
        localCommand,
      };
    }),
  );
}

const FactoryContext = createContext<FactoryContextValue | null>(null);

export function FactoryProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<ControlPlaneState>(loadInitialState);
  const [scope, setScope] = useState<AppScope>('ALL');
  const [inspectorUnitId, setInspectorUnitId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('trace');
  const [cmdPaletteOpen, setCmdPaletteOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastNotice[]>([]);
  const [selectedOnboardingAppId, setSelectedOnboardingAppId] = useState<string>(
    () => state.onboardingApps[0]?.id ?? 'APP-012',
  );
  const [onboardingReceiptSeq, setOnboardingReceiptSeq] = useState<number>(1);
  const [activeBatchRecipeId, setActiveBatchRecipeId] =
    useState<BatchRecipeId>('harness-pipeline-yaml');
  const [checkedBatchReposByRecipe, setCheckedBatchReposByRecipe] = useState<
    Record<BatchRecipeId, string[]>
  >(() => buildInitialCheckedBatchMap(state.batchRecipes));
  const [previewBatchAppByRecipe, setPreviewBatchAppByRecipe] = useState<
    Partial<Record<BatchRecipeId, string>>
  >({});
  const [nextBatchPrNumber, setNextBatchPrNumber] = useState<number>(412);

  const auditLogRef = useRef<AuditEvent[]>(state.auditLog);

  useEffect(() => {
    auditLogRef.current = state.auditLog;
  }, [state.auditLog]);

  // Sync root <html data-theme>, <meta name="color-scheme">, and factory-theme key
  useEffect(() => {
    syncColorSchemeMeta(state.theme);
    try {
      if (window.localStorage.getItem(THEME_STORAGE_KEY) !== state.theme) {
        window.localStorage.setItem(THEME_STORAGE_KEY, state.theme);
      }
    } catch {
      // Ignore storage write errors
    }
  }, [state.theme]);

  // Cross-tab theme synchronization (single source of truth; defaults null storage to 'dark')
  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key === null) {
        setState((prev) => (prev.theme === 'dark' ? prev : { ...prev, theme: 'dark' }));
        return;
      }
      if (event.key === THEME_STORAGE_KEY) {
        const nextTheme: ThemeMode =
          event.newValue === 'light' || event.newValue === 'dark' ? event.newValue : 'dark';
        setState((prev) => (prev.theme === nextTheme ? prev : { ...prev, theme: nextTheme }));
        return;
      }
      if (event.key !== STORAGE_KEY) return;
      if (event.newValue === null) {
        setState((prev) => (prev.theme === 'dark' ? prev : { ...prev, theme: 'dark' }));
        return;
      }
      try {
        const parsed = JSON.parse(event.newValue) as Partial<ControlPlaneState>;
        if (parsed.theme === 'light' || parsed.theme === 'dark') {
          const nextTheme = parsed.theme;
          setState((prev) => (prev.theme === nextTheme ? prev : { ...prev, theme: nextTheme }));
        }
      } catch {
        // Ignore invalid storage payloads from external writes
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  // Seed cryptographic hash-chained audit events on first load
  useEffect(() => {
    if (state.auditLog.length === 0) {
      let cancelled = false;
      void buildInitialAuditLog().then((initialEvents) => {
        if (cancelled) return;
        setState((prev) =>
          prev.auditLog.length === 0 ? { ...prev, auditLog: initialEvents } : prev,
        );
      });
      return () => {
        cancelled = true;
      };
    }
    return undefined;
  }, [state.auditLog.length]);

  // Persist domain state + theme under v4 key only when changed
  useEffect(() => {
    try {
      const serialized = JSON.stringify(state);
      if (window.localStorage.getItem(STORAGE_KEY) !== serialized) {
        window.localStorage.setItem(STORAGE_KEY, serialized);
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [state]);

  const pushToast = useCallback((tone: ToastNotice['tone'], title: string, detail?: string) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, tone, title, detail }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const appendAudit = useCallback(
    async (
      entry: Omit<AuditEvent, 'id' | 'timestamp' | 'prevEventHash' | 'currentEventHash'>,
    ): Promise<AuditEvent> => {
      const currentLog = auditLogRef.current;
      const lastEvent = currentLog[currentLog.length - 1];
      const prevHash = lastEvent ? lastEvent.currentEventHash : GENESIS_HASH;
      const id = `EVT-${1001 + currentLog.length}`;
      const timestamp = nowStamp();
      const currentEventHash = await sha256Hex(
        `${prevHash}|${id}|${timestamp}|${entry.payloadJson}`,
      );
      const nextEvent: AuditEvent = {
        ...entry,
        id,
        timestamp,
        prevEventHash: prevHash,
        currentEventHash,
      };
      auditLogRef.current = [...currentLog, nextEvent];
      return nextEvent;
    },
    [],
  );

  const setTheme = useCallback((next: ThemeMode) => {
    setState((prev) => (prev.theme === next ? prev : { ...prev, theme: next }));
  }, []);

  const toggleTheme = useCallback(() => {
    setState((prev) => ({
      ...prev,
      theme: prev.theme === 'light' ? 'dark' : 'light',
    }));
  }, []);

  const setOnboardingApps = useCallback<React.Dispatch<React.SetStateAction<OnboardingApp[]>>>(
    (updater) => {
      setState((prev) => {
        const nextApps = typeof updater === 'function' ? updater(prev.onboardingApps) : updater;
        return nextApps === prev.onboardingApps ? prev : { ...prev, onboardingApps: nextApps };
      });
    },
    [],
  );

  const setBatchRecipes = useCallback<React.Dispatch<React.SetStateAction<BatchRecipe[]>>>(
    (updater) => {
      setState((prev) => {
        const nextRecipes = typeof updater === 'function' ? updater(prev.batchRecipes) : updater;
        return nextRecipes === prev.batchRecipes ? prev : { ...prev, batchRecipes: nextRecipes };
      });
    },
    [],
  );

  const openInspector = useCallback((unitId: string, tab: InspectorTab = 'trace') => {
    setInspectorUnitId(unitId);
    setInspectorTab(tab);
  }, []);

  const closeInspector = useCallback(() => {
    setInspectorUnitId(null);
  }, []);

  const notifyCopied = useCallback(
    (label: string) => {
      pushToast('info', `Copied: ${label}`);
    },
    [pushToast],
  );

  const confirmDependencyFact = useCallback(
    async (depId: string, note?: string) => {
      const target = state.dependencies.find((d) => d.id === depId);
      if (!target) return;
      if (target.confirmed && !target.unregisteredImplicit) {
        pushToast('info', `${target.targetName} already registered`);
        return;
      }

      const evt = await appendAudit({
        category: 'DECISION',
        initiatorUser: `${CURRENT_ENGINEER.email} (GHE OAuth)`,
        executorType: 'HUMAN',
        sourceType: 'HUMAN_CONFIRMED',
        unitId: target.unitId,
        summary: `Confirmed implicit runtime dependency ${target.unitId} → ${target.targetName} in dual-source ledger`,
        payloadJson: JSON.stringify({
          depId,
          unitId: target.unitId,
          targetName: target.targetName,
          note: note ?? 'Verified with DBA and registered in dual-source ledger',
        }),
      });

      setState((prev) => {
        const matchedTable = prev.sharedTables.find((t) => t.name === target.targetName);
        const promotedFromUnknown = matchedTable?.targetWave === 'Wave-Unknown';

        return {
          ...prev,
          dependencies: prev.dependencies.map((d) => {
            if (d.id === depId) {
              return {
                ...d,
                confirmed: true,
                unregisteredImplicit: false,
                source: 'HUMAN_CONFIRMED',
                targetWave:
                  promotedFromUnknown && d.targetWave === 'Wave-Unknown' ? 'W1' : d.targetWave,
                note: note ?? d.note ?? 'Confirmed and registered by engineer',
              };
            }
            if (
              promotedFromUnknown &&
              d.targetName === target.targetName &&
              d.targetWave === 'Wave-Unknown'
            ) {
              return { ...d, targetWave: 'W1' };
            }
            return d;
          }),
          sharedTables: prev.sharedTables.map((t) =>
            t.name !== target.targetName
              ? t
              : {
                  ...t,
                  unregisteredReaders: Math.max(0, t.unregisteredReaders - 1),
                  status: t.status === 'WAVE_UNKNOWN' ? 'DUAL_WRITE' : t.status,
                  targetWave: t.targetWave === 'Wave-Unknown' ? 'W1' : t.targetWave,
                },
          ),
          decisionQueue: prev.decisionQueue.map((item) =>
            item.relatedDepId === depId && item.status === 'PENDING'
              ? {
                  ...item,
                  status: 'APPROVED',
                  decisionNote: note ?? 'Registered in shared DB dependency ledger',
                }
              : item,
          ),
          auditLog: [...prev.auditLog, evt],
        };
      });

      pushToast(
        'success',
        `Dependency confirmed · ${target.targetName}`,
        `${target.unitId} registered in dual-source ledger`,
      );
    },
    [appendAudit, pushToast, state.dependencies],
  );

  const markKnowledgeSynced = useCallback(
    async (unitId: string, mode: 'agentcore' | 'local' = 'agentcore') => {
      const unit = state.units.find((u) => u.id === unitId);
      if (!unit) return;

      const stamp = nowStamp().slice(0, 16);
      const nextClaims = Math.max(unit.knowledge.totalClaimsCount, 12);
      const nextNodes = unit.knowledge.graphNodes > 0 ? unit.knowledge.graphNodes : 420;
      const isAgentCore = mode === 'agentcore';
      const sessionId = `ac-kb-${Date.now().toString(36).slice(-5)}`;

      const evt = await appendAudit({
        category: 'EXECUTION',
        initiatorUser: isAgentCore
          ? `${CURRENT_ENGINEER.email} (OBO → AgentCore)`
          : CURRENT_ENGINEER.email,
        executorType: 'AGENT',
        agentMetadata: {
          tool: isAgentCore
            ? 'AWS AgentCore Runtime (Knowledge Builder · MicroVM)'
            : 'agent-kit wiki sync (OpenWiki + Graphify)',
          model: isAgentCore
            ? 'Bedrock · Claude 3.7 Sonnet (VPC PrivateLink)'
            : 'github-copilot-cli (gh auth)',
          onBehalfOf: CURRENT_ENGINEER.email,
        },
        sourceType: 'CODE',
        unitId,
        summary: isAgentCore
          ? `AgentCore Runtime (${sessionId}) refreshed ${unit.knowledge.centralRepoPath} (${nextClaims} Claims SHA-256 verified)`
          : `Recorded local knowledge sync: ${unit.knowledge.centralRepoPath} (${nextClaims} Claims SHA-256 verified)`,
        payloadJson: JSON.stringify({
          unitId,
          mode,
          sessionId: isAgentCore ? sessionId : undefined,
          cedarPolicy: isAgentCore ? 'WRITE_CENTRAL_KNOWLEDGE_ONLY' : undefined,
          centralRepoPath: unit.knowledge.centralRepoPath,
          claims: nextClaims,
          graphNodes: nextNodes,
          telemetryDisabled: true,
        }),
      });

      setState((prev) => ({
        ...prev,
        units: prev.units.map((u) => {
          if (u.id !== unitId) return u;
          const wasMissingGraph = u.knowledge.graphifyStatus === 'MISSING';
          return {
            ...u,
            knowledge: {
              ...u.knowledge,
              openwikiStatus: 'FRESH',
              staleClaimsCount: 0,
              totalClaimsCount: nextClaims,
              lastPrSynced: isAgentCore
                ? `AgentCore (${sessionId}) · ${stamp}`
                : `LOCAL_SYNC · ${stamp}`,
              syncTrigger: isAgentCore ? 'PR_READY' : 'LOCAL_SYNC',
              dispatchRuntime: isAgentCore ? 'AgentCore Runtime (Bedrock)' : 'Local Copilot CLI',
              staleClaimFiles: [],
              graphifyStatus: wasMissingGraph ? 'INDEXED' : u.knowledge.graphifyStatus,
              graphNodes: wasMissingGraph ? nextNodes : u.knowledge.graphNodes,
              graphEdgesExtracted: wasMissingGraph ? 648 : u.knowledge.graphEdgesExtracted,
              graphEdgesInferred: wasMissingGraph ? 44 : u.knowledge.graphEdgesInferred,
              graphEdgesAmbiguous: wasMissingGraph ? 6 : u.knowledge.graphEdgesAmbiguous,
              legacyCoverageNote: wasMissingGraph
                ? 'Tree-sitter AST graph built inside MicroVM (zero LLM cost), synced to central repo and Gateway MCP.'
                : u.knowledge.legacyCoverageNote,
              indexPreviewMd:
                u.knowledge.indexPreviewMd.includes('Pending') ||
                u.knowledge.indexPreviewMd.includes('Not Indexed')
                  ? `# ${u.code} ${u.name} (OKF v0.2)\n\n- [Module Structure & Flows](overview.md) — Incrementally generated by AgentCore Runtime (Bedrock)\n- [External Dependencies & DB Contracts](dependencies.md) — Bound to source SHA-256\n\n> Grounded Claims: ${nextClaims}/${nextClaims} SHA-256 verified (${stamp})`
                  : `${u.knowledge.indexPreviewMd.replace(/⚠️[^\n]*/g, '✅ Claim SHA-256 re-verified')}`,
            },
          };
        }),
        gatewayTools: isAgentCore
          ? prev.gatewayTools.map((t) =>
              t.name === 'knowledge_index_read' || t.name === 'knowledge_graph_impact'
                ? { ...t, calls24h: t.calls24h + 1 }
                : t,
            )
          : prev.gatewayTools,
        auditLog: [...prev.auditLog, evt],
      }));

      pushToast(
        'success',
        isAgentCore
          ? `${unit.code} AgentCore knowledge refreshed`
          : `${unit.code} local knowledge synced`,
        `OpenWiki Claims (${nextClaims}/${nextClaims}) & Graphify synced to Gateway MCP`,
      );
    },
    [appendAudit, pushToast, state.units],
  );

  const triggerAgentCorePrReview = useCallback(
    async (unitId: string, prNumber: string) => {
      const unit = state.units.find((u) => u.id === unitId);
      const pr = unit?.activePrs.find((p) => p.prNumber === prNumber);
      if (!unit || !pr) return;

      const stamp = nowStamp().slice(0, 16);
      const sessionId = `ac-rt-${Date.now().toString(36).slice(-6)}`;
      const existing = pr.autoReview;
      const verdict: 'PASS' | 'CHANGES_REQUESTED' =
        pr.lintPassed && pr.schemaPassed && pr.wp00Passed && pr.dirtyFilesCount === 0
          ? 'PASS'
          : 'CHANGES_REQUESTED';

      const evt = await appendAudit({
        category: 'EXECUTION',
        initiatorUser: `${CURRENT_ENGINEER.email} (OBO → AgentCore)`,
        executorType: 'AGENT',
        agentMetadata: {
          tool: 'AWS AgentCore Runtime (PR Auto Reviewer · MicroVM)',
          model: 'Bedrock · Claude 3.7 Sonnet (VPC PrivateLink)',
          onBehalfOf: CURRENT_ENGINEER.email,
        },
        sourceType: 'EXTERNAL_WEBHOOK',
        unitId,
        summary: `Dispatched AgentCore PR Auto Review (${sessionId}) for ${prNumber}: ${verdict === 'PASS' ? 'PASS (ready for human review)' : 'CHANGES_REQUESTED'}`,
        payloadJson: JSON.stringify({
          unitId,
          prNumber,
          sessionId,
          cedarPolicy: 'READ_ONLY_PR_COMMENT',
          verdict,
          gatewayTools: existing?.gatewayToolsUsed ?? [
            'knowledge_graph_impact',
            'knowledge_index_read',
            'factory_db_dependencies',
          ],
        }),
      });

      setState((prev) => ({
        ...prev,
        units: prev.units.map((u) => {
          if (u.id !== unitId) return u;
          return {
            ...u,
            activePrs: u.activePrs.map((p) => {
              if (p.prNumber !== prNumber) return p;
              return {
                ...p,
                autoReview: {
                  sessionId,
                  runtime: 'AgentCore Runtime (MicroVM)',
                  bedrockModel: 'Bedrock · Claude 3.7 Sonnet',
                  cedarPolicy: 'READ_ONLY_PR_COMMENT',
                  verdict,
                  durationSec: existing?.durationSec ?? 28,
                  gatewayToolsUsed: existing?.gatewayToolsUsed ?? [
                    'knowledge_graph_impact',
                    'knowledge_index_read',
                    'agentkit_rules',
                  ],
                  findings: existing?.findings ?? [
                    {
                      reviewer: 'Blast-Radius',
                      severity: 'PASS',
                      summary: 'Graphify impact check passed; no unrelated business code modified.',
                      graphImpactNodes: 4,
                    },
                    {
                      reviewer: 'Migration-Semantics',
                      severity: pr.lintPassed ? 'PASS' : 'BLOCK',
                      summary: pr.lintPassed
                        ? 'OpenWiki semantic parity and static rules passed with zero warnings.'
                        : (pr.failingCheckSummary ?? 'Stage 1 static semantic checks failed.'),
                    },
                    {
                      reviewer: 'Contract & Blitzy-Gate',
                      severity: pr.wp00Passed && pr.schemaPassed ? 'PASS' : 'BLOCK',
                      summary:
                        pr.wp00Passed && pr.schemaPassed
                          ? 'Evidence manifest and WP-00 baseline checks passed.'
                          : 'Missing WP-00 dual-run or evidence manifest verification.',
                    },
                  ],
                  reviewedAt: stamp,
                },
              };
            }),
          };
        }),
        gatewayTools: prev.gatewayTools.map((t) =>
          (
            existing?.gatewayToolsUsed ?? ['knowledge_graph_impact', 'knowledge_index_read']
          ).includes(t.name)
            ? { ...t, calls24h: t.calls24h + 1 }
            : t,
        ),
        auditLog: [...prev.auditLog, evt],
      }));

      pushToast(
        verdict === 'PASS' ? 'success' : 'warning',
        `AgentCore review complete · ${prNumber}`,
        `MicroVM ${sessionId} (${verdict})`,
      );
    },
    [appendAudit, pushToast, state.units],
  );

  const confirmSmeRules = useCallback(
    async (
      groupId: string,
      ruleIds: string[],
      decision: 'CONFIRMED' | 'REJECTED',
      note?: string,
    ) => {
      if (ruleIds.length === 0) return;
      const group = state.smeGroups.find((g) => g.id === groupId);
      if (!group) return;

      const evt = await appendAudit({
        category: 'DECISION',
        initiatorUser: 'y.lu@custody.internal (SME · GHE OAuth)',
        executorType: 'HUMAN',
        sourceType: 'HUMAN_CONFIRMED',
        unitId: group.unitId,
        summary:
          decision === 'CONFIRMED'
            ? `SME confirmed ${ruleIds.length} business rule(s) for ${group.unitId}, locked as authoritative spec`
            : `SME rejected ${ruleIds.length} rule draft(s) for ${group.unitId}, requesting source & baseline evidence`,
        payloadJson: JSON.stringify({
          groupId,
          unitId: group.unitId,
          ruleIds,
          decision,
          note,
        }),
      });

      setState((prev) => {
        const nextGroups = prev.smeGroups.map((g) =>
          g.id !== groupId
            ? g
            : {
                ...g,
                rules: g.rules.map((r) =>
                  ruleIds.includes(r.id)
                    ? { ...r, status: decision, smeNote: note ?? r.smeNote }
                    : r,
                ),
              },
        );

        const unitGroups = nextGroups.filter((g) => g.unitId === group.unitId);
        const allConfirmed =
          unitGroups.length > 0 &&
          unitGroups.every((g) => g.rules.every((r) => r.status === 'CONFIRMED'));

        return {
          ...prev,
          smeGroups: nextGroups,
          units: prev.units.map((u) =>
            u.id === group.unitId && allConfirmed
              ? {
                  ...u,
                  observedActivity: `${group.l2Flow} SME rules signed off; Blitzy input spec locked`,
                  riskLevel: u.activePrs.some((p) => !p.wp00Passed) ? 'WATCH' : 'ON_TRACK',
                }
              : u,
          ),
          auditLog: [...prev.auditLog, evt],
        };
      });

      pushToast(
        decision === 'CONFIRMED' ? 'success' : 'warning',
        decision === 'CONFIRMED'
          ? `Confirmed ${ruleIds.length} SME rule(s)`
          : `Rejected ${ruleIds.length} SME rule(s)`,
        'Appended signed decision to SHA-256 audit ledger',
      );
    },
    [appendAudit, pushToast, state.smeGroups],
  );

  const resolveDecisionItem = useCallback(
    async (itemId: string, decision: 'APPROVED' | 'REJECTED', note?: string) => {
      const item = state.decisionQueue.find((i) => i.id === itemId);
      if (!item || item.status !== 'PENDING') return;

      const evt = await appendAudit({
        category: 'DECISION',
        initiatorUser: `${CURRENT_ENGINEER.email} (GHE OAuth)`,
        executorType: 'HUMAN',
        sourceType: 'HUMAN_CONFIRMED',
        unitId: item.unitId,
        summary: `Human decision ${decision === 'APPROVED' ? 'APPROVED' : 'REJECTED'}: ${item.title}`,
        payloadJson: JSON.stringify({
          itemId,
          kind: item.kind,
          unitId: item.unitId,
          decision,
          note,
        }),
      });

      setState((prev) => {
        const depAlreadyConfirmed = item.relatedDepId
          ? prev.dependencies.some(
              (d) => d.id === item.relatedDepId && d.confirmed && !d.unregisteredImplicit,
            )
          : false;
        const matchedTable = item.relatedTableName
          ? prev.sharedTables.find((t) => t.name === item.relatedTableName)
          : undefined;
        const promotedFromUnknown =
          item.kind === 'UNREGISTERED_DB' &&
          decision === 'APPROVED' &&
          !depAlreadyConfirmed &&
          matchedTable?.targetWave === 'Wave-Unknown';

        return {
          ...prev,
          decisionQueue: prev.decisionQueue.map((i) =>
            i.id !== itemId ? i : { ...i, status: decision, decisionNote: note },
          ),
          dependencies:
            item.kind === 'UNREGISTERED_DB' && decision === 'APPROVED'
              ? prev.dependencies.map((d) => {
                  if (item.relatedDepId && d.id === item.relatedDepId) {
                    return {
                      ...d,
                      confirmed: true,
                      unregisteredImplicit: false,
                      source: 'HUMAN_CONFIRMED',
                      targetWave:
                        promotedFromUnknown && d.targetWave === 'Wave-Unknown'
                          ? 'W1'
                          : d.targetWave,
                      note: note ?? d.note,
                    };
                  }
                  if (
                    promotedFromUnknown &&
                    item.relatedTableName &&
                    d.targetName === item.relatedTableName &&
                    d.targetWave === 'Wave-Unknown'
                  ) {
                    return { ...d, targetWave: 'W1' };
                  }
                  return d;
                })
              : prev.dependencies,
          sharedTables:
            item.kind === 'UNREGISTERED_DB' &&
            item.relatedTableName &&
            decision === 'APPROVED' &&
            !depAlreadyConfirmed
              ? prev.sharedTables.map((t) =>
                  t.name === item.relatedTableName
                    ? {
                        ...t,
                        unregisteredReaders: Math.max(0, t.unregisteredReaders - 1),
                        targetWave: t.targetWave === 'Wave-Unknown' ? 'W1' : t.targetWave,
                        status: t.status === 'WAVE_UNKNOWN' ? 'DUAL_WRITE' : t.status,
                      }
                    : t,
                )
              : prev.sharedTables,
          units:
            item.kind === 'DIFF_SIGNOFF' && item.relatedDiffClusterId
              ? prev.units.map((u) => {
                  if (u.id !== item.unitId) return u;
                  const nextStatus = decision === 'APPROVED' ? 'SME_ACCEPTED' : 'FIX_PR_CREATED';
                  const updatedClusters = u.wp00.diffClusters.map((c) =>
                    c.id === item.relatedDiffClusterId
                      ? { ...c, status: nextStatus as typeof c.status }
                      : c,
                  );
                  const allAccepted = updatedClusters.every((c) => c.status === 'SME_ACCEPTED');
                  return {
                    ...u,
                    wp00: {
                      ...u.wp00,
                      status: allAccepted ? 'PARITY_VERIFIED' : u.wp00.status,
                      diffClusters: updatedClusters,
                    },
                  };
                })
              : prev.units,
          auditLog: [...prev.auditLog, evt],
        };
      });

      pushToast(
        decision === 'APPROVED' ? 'success' : 'info',
        decision === 'APPROVED' ? 'Decision approved' : 'Decision rejected',
        item.title,
      );
    },
    [appendAudit, pushToast, state.decisionQueue],
  );

  const evaluateCutoverDbLock = useCallback(
    (unitId: string): CutoverDbLockResult => {
      const unitDeps = state.dependencies.filter(
        (d) => d.unitId === unitId && d.kind === 'SYBASE_TABLE',
      );
      const blockingTables: SharedTable[] = [];
      for (const dep of unitDeps) {
        const tbl = state.sharedTables.find((t) => t.name === dep.targetName);
        if (tbl && tbl.status !== 'ORACLE_READY') {
          if (!blockingTables.some((b) => b.name === tbl.name)) {
            blockingTables.push(tbl);
          }
        }
      }
      return { locked: blockingTables.length > 0, blockingTables };
    },
    [state.dependencies, state.sharedTables],
  );

  const verifyAuditChain = useCallback(async (): Promise<AuditChainVerification> => {
    let prev = GENESIS_HASH;
    for (const evt of state.auditLog) {
      if (evt.prevEventHash !== prev) {
        return {
          valid: false,
          checkedCount: state.auditLog.length,
          brokenEventId: evt.id,
          verifiedAt: nowStamp(),
        };
      }
      const recomputed = await sha256Hex(`${prev}|${evt.id}|${evt.timestamp}|${evt.payloadJson}`);
      if (recomputed !== evt.currentEventHash) {
        return {
          valid: false,
          checkedCount: state.auditLog.length,
          brokenEventId: evt.id,
          verifiedAt: nowStamp(),
        };
      }
      prev = evt.currentEventHash;
    }
    return {
      valid: true,
      checkedCount: state.auditLog.length,
      verifiedAt: nowStamp(),
    };
  }, [state.auditLog]);

  const resetDemoData = useCallback(() => {
    window.localStorage.removeItem(STORAGE_KEY);
    setScope('ALL');
    setInspectorUnitId(null);
    setSelectedOnboardingAppId(INITIAL_ONBOARDING_APPS[0]?.id ?? 'APP-012');
    setOnboardingReceiptSeq(1);
    setActiveBatchRecipeId('harness-pipeline-yaml');
    setCheckedBatchReposByRecipe(buildInitialCheckedBatchMap(INITIAL_BATCH_RECIPES));
    setPreviewBatchAppByRecipe({});
    setNextBatchPrNumber(412);
    void buildInitialAuditLog().then((auditLog) => {
      auditLogRef.current = auditLog;
      setState({
        ...makeDefaultState(state.theme),
        auditLog,
      });
      pushToast('info', 'Demo ledger reset');
    });
  }, [pushToast, state.theme]);

  const scopedUnits = useMemo(
    () => (scope === 'MINE' ? state.units.filter((u) => u.isMine) : state.units),
    [scope, state.units],
  );

  const batchTraces = useMemo(() => deriveBatchTraces(state.units), [state.units]);

  const scopedBatchTraces = useMemo(
    () => (scope === 'MINE' ? batchTraces.filter((t) => t.isMine) : batchTraces),
    [batchTraces, scope],
  );

  const value = useMemo<FactoryContextValue>(
    () => ({
      ...state,
      scope,
      setScope,
      scopedUnits,
      batchTraces,
      scopedBatchTraces,
      inspectorUnitId,
      inspectorTab,
      openInspector,
      closeInspector,
      cmdPaletteOpen,
      setCmdPaletteOpen,
      toasts,
      pushToast,
      dismissToast,
      setTheme,
      toggleTheme,
      selectedOnboardingAppId,
      setSelectedOnboardingAppId,
      onboardingReceiptSeq,
      setOnboardingReceiptSeq,
      setOnboardingApps,
      setBatchRecipes,
      activeBatchRecipeId,
      setActiveBatchRecipeId,
      checkedBatchReposByRecipe,
      setCheckedBatchReposByRecipe,
      previewBatchAppByRecipe,
      setPreviewBatchAppByRecipe,
      nextBatchPrNumber,
      setNextBatchPrNumber,
      confirmDependencyFact,
      markKnowledgeSynced,
      triggerAgentCorePrReview,
      confirmSmeRules,
      resolveDecisionItem,
      evaluateCutoverDbLock,
      notifyCopied,
      verifyAuditChain,
      resetDemoData,
    }),
    [
      state,
      scope,
      scopedUnits,
      batchTraces,
      scopedBatchTraces,
      inspectorUnitId,
      inspectorTab,
      openInspector,
      closeInspector,
      cmdPaletteOpen,
      toasts,
      pushToast,
      dismissToast,
      setTheme,
      toggleTheme,
      selectedOnboardingAppId,
      onboardingReceiptSeq,
      setOnboardingApps,
      setBatchRecipes,
      activeBatchRecipeId,
      checkedBatchReposByRecipe,
      previewBatchAppByRecipe,
      nextBatchPrNumber,
      confirmDependencyFact,
      markKnowledgeSynced,
      triggerAgentCorePrReview,
      confirmSmeRules,
      resolveDecisionItem,
      evaluateCutoverDbLock,
      notifyCopied,
      verifyAuditChain,
      resetDemoData,
    ],
  );

  return <FactoryContext.Provider value={value}>{children}</FactoryContext.Provider>;
}

export function useFactory(): FactoryContextValue {
  const ctx = useContext(FactoryContext);
  if (!ctx) {
    throw new Error('useFactory must be used inside FactoryProvider');
  }
  return ctx;
}

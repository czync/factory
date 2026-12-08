import { PORTAL_SELECTORS } from '../lib/zeroCdpBookmarklets';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { sha256Hex } from '@/lib/crypto';
import { syncColorSchemeMeta } from '@/lib/motion';
import { syncFactoryDb } from './factoryDb';
import { dismissUiToast, factoryUiStore, pushUiToast, setUiState, useFactoryUi } from './uiStore';
import {
  INITIAL_BATCH_RECIPES,
  INITIAL_ONBOARDING_APPS,
  type BatchRecipe,
  type BatchRecipeId,
  type OnboardingApp,
  type OnboardingLogEntry,
} from './executionData';
import {
  alignOnboardingSummaries,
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

export interface ZeroCdpDraft {
  tab: 'stepper' | 'bookmarklet' | 'servicenow';
  portal: 'sailpoint' | 'cyberark' | 'servicenow';
  fieldIdx: number;
  copiedIndices: number[];
  sysId: string;
}

interface ControlPlaneState {
  revision: number;
  zeroCdpDrafts: Record<string, ZeroCdpDraft>;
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
  theme: ThemeMode;
  confirmSmeRule: (groupId: string, ruleId: string, note?: string) => Promise<void>;
  batchConfirmSmeRules: (groupId: string, ruleIds: string[], note?: string) => Promise<void>;
  rejectSmeRule: (groupId: string, ruleId: string, note?: string) => Promise<void>;
  reopenSmeRule: typeof reopenSmeRule;
  reopenDecisionItem: typeof reopenDecisionItem;
  simulateOnboardingStep: typeof simulateOnboardingStep;
  recordBatchPrDryRun: typeof recordBatchPrDryRun;
  updateZeroCdpDraft: typeof updateZeroCdpDraft;
  resetZeroCdpDraft: typeof resetZeroCdpDraft;
  auditEvents: AuditEvent[];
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

  // Onboarding, CodeGraph, Roadmap, Sign-Off & Batch PRs shared workspace state
  focusedRoadmapWaveId: string | null;
  setFocusedRoadmapWaveId: React.Dispatch<React.SetStateAction<string | null>>;
  activeSignoffTab: 'signoff' | 'standards';
  setActiveSignoffTab: React.Dispatch<React.SetStateAction<'signoff' | 'standards'>>;
  selectedCodeGraphNodeId: string;
  setSelectedCodeGraphNodeId: React.Dispatch<React.SetStateAction<string>>;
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

const STORAGE_KEY = 'factory-state-v1';
const LEGACY_STORAGE_KEY = 'migration-control-plane-v4';
const THEME_STORAGE_KEY = 'factory-theme-v1';
const LEGACY_THEME_STORAGE_KEY = 'factory-theme-marlow';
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
      summary: 'Seed snapshot of WP-00 baseline sampler · 148,200 sanitized golden rows',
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
      const urlTheme = new URLSearchParams(window.location.search).get('theme');
      if (urlTheme === 'light' || urlTheme === 'dark') return urlTheme;
      const saved =
        window.localStorage.getItem(THEME_STORAGE_KEY) ??
        window.localStorage.getItem('factory-theme') ??
        window.localStorage.getItem(LEGACY_THEME_STORAGE_KEY);
      if (saved === 'light' || saved === 'dark') return saved;
    } catch {
      // Ignore storage read errors
    }
  }
  return 'light';
}

function makeDefaultState(): ControlPlaneState {
  return {
    revision: 0,
    zeroCdpDrafts: {},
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
  return [...units, ...INITIAL_UNITS.filter((seed) => !units.some((u) => u.id === seed.id))].map(
    (u) => {
      const seedUnit = seedById.get(u.id);
      if (!seedUnit) return u;
      const seedPrByNum = new Map(seedUnit.activePrs.map((p) => [p.prNumber, p]));
      return {
        ...u,
        name: seedUnit.name,
        slug: seedUnit.slug,
        wave: seedUnit.wave,
        disposition: seedUnit.disposition,
        knowledge: {
          ...u.knowledge,
          dispatchRuntime: u.knowledge.dispatchRuntime ?? seedUnit.knowledge.dispatchRuntime,
        },
        activePrs: u.activePrs.map((pr) => ({
          ...pr,
          autoReview: pr.autoReview ?? seedPrByNum.get(pr.prNumber)?.autoReview,
        })),
      };
    },
  );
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
  return [
    ...apps,
    ...INITIAL_ONBOARDING_APPS.filter((seed) => !apps.some((app) => app.id === seed.id)),
  ].map((app) => {
    const seedApp = seedById.get(app.id);
    return {
      ...app,
      name: seedApp?.name ?? app.name,
      wave: seedApp?.wave ?? app.wave,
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

function reconcileBatchPreviews(
  recipes: BatchRecipe[],
  previous: BatchRecipe[],
  previewAt?: string,
): BatchRecipe[] {
  return recipes.map((recipe) => {
    const prior = previous.find((r) => r.id === recipe.id);
    return {
      ...recipe,
      repos: recipe.repos.map((repo) => {
        const before = prior?.repos.find((r) => r.appId === repo.appId);
        if (before?.status !== 'ready' || repo.status !== 'pr-open') return repo;
        // Older previews have no trustworthy timestamp.
        return { ...before, lastDryRunAt: previewAt ?? before.lastDryRunAt };
      }),
    };
  });
}

function loadInitialState(): ControlPlaneState {
  if (typeof window !== 'undefined') {
    try {
      const raw =
        window.localStorage.getItem(STORAGE_KEY) ?? window.localStorage.getItem(LEGACY_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<ControlPlaneState>;
        if (
          parsed &&
          Array.isArray(parsed.units) &&
          parsed.units.length > 0 &&
          Array.isArray(parsed.verificationRules) &&
          Array.isArray(parsed.agentKitReleases) &&
          Array.isArray(parsed.decisionQueue) &&
          Array.isArray(parsed.reviewBots)
        ) {
          const onboardingApps =
            Array.isArray(parsed.onboardingApps) && parsed.onboardingApps.length > 0
              ? hydrateOnboardingApps(parsed.onboardingApps)
              : INITIAL_ONBOARDING_APPS;
          return {
            revision: parsed.revision ?? 0,
            zeroCdpDrafts: parsed.zeroCdpDrafts ?? {},
            waves: Array.isArray(parsed.waves) ? parsed.waves : INITIAL_WAVES,
            units: alignOnboardingSummaries(
              hydrateUnitsWithAgentCore(parsed.units),
              onboardingApps,
            ),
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
            onboardingApps,
            batchRecipes:
              Array.isArray(parsed.batchRecipes) && parsed.batchRecipes.length > 0
                ? reconcileBatchPreviews(parsed.batchRecipes, INITIAL_BATCH_RECIPES)
                : INITIAL_BATCH_RECIPES,
          };
        }
      }
    } catch {
      // Ignore corrupt localStorage payload
    }
  }
  return makeDefaultState();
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

function pushToast(tone: ToastNotice['tone'], title: string, detail?: string) {
  const id = pushUiToast(tone, title, detail);
  window.setTimeout(() => dismissUiToast(id), 4000);
}

let snapshot: ControlPlaneState | undefined;
const listeners = new Set<() => void>();

function domainSnapshot() {
  return (snapshot ??= loadInitialState());
}

function subscribeDomain(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function publish(next: ControlPlaneState) {
  snapshot = next;
  for (const listener of listeners) listener();
}

let writes = Promise.resolve();
function transact(
  update: (state: ControlPlaneState) => ControlPlaneState | Promise<ControlPlaneState>,
) {
  const commit = async () => {
    const stored = loadInitialState();
    const local = domainSnapshot();
    const current = stored.revision > local.revision ? stored : local;
    const next = await update(current);
    if (next === current) {
      if (current !== local) publish(current);
      return;
    }
    const committed = {
      ...next,
      revision: current.revision + 1,
      units:
        current.onboardingApps === next.onboardingApps
          ? next.units
          : alignOnboardingSummaries(next.units, next.onboardingApps),
    };
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(committed));
      const event = committed.auditLog.at(-1);
      if (
        event?.category === 'DECISION' &&
        event.persistenceMode === 'local-draft' &&
        committed.auditLog.length > current.auditLog.length
      ) {
        pushToast(
          'info',
          'Local snapshot draft saved',
          event.summary.replace('Local snapshot draft saved · ', ''),
        );
      }
    } catch {
      committed.revision = current.revision;
      pushToast(
        'warning',
        'Snapshot could not be saved',
        'Changes are available in this tab only.',
      );
    }
    publish(committed);
  };
  const result = writes.then(() =>
    navigator.locks ? navigator.locks.request(STORAGE_KEY, commit) : commit(),
  );
  writes = result.catch(() => {});
  return result;
}

const actorFields = { decidedBy: CURRENT_ENGINEER.name, decidedById: CURRENT_ENGINEER.id };

function buildEventHash(evt: AuditEvent) {
  // Legacy entries retain their original hash format.
  if (!evt.persistenceMode) {
    return sha256Hex(`${evt.prevEventHash}|${evt.id}|${evt.timestamp}|${evt.payloadJson}`);
  }
  return sha256Hex(
    JSON.stringify([
      evt.prevEventHash,
      evt.id,
      evt.timestamp,
      evt.category,
      evt.initiatorUser,
      evt.executorType,
      evt.sourceType,
      evt.unitId,
      evt.persistenceMode,
      evt.summary,
      evt.payloadJson,
    ]),
  );
}

async function appendAudit(
  log: AuditEvent[],
  entry: Omit<AuditEvent, 'id' | 'timestamp' | 'prevEventHash' | 'currentEventHash'>,
): Promise<AuditEvent> {
  const event: AuditEvent = {
    ...entry,
    persistenceMode: 'local-draft',
    summary: `Local snapshot draft saved · ${entry.summary}`,
    payloadJson: JSON.stringify({ ...JSON.parse(entry.payloadJson), ...actorFields }),
    id: `EVT-${1001 + log.length}`,
    timestamp: nowStamp(),
    prevEventHash: log.at(-1)?.currentEventHash ?? GENESIS_HASH,
    currentEventHash: '',
  };
  event.currentEventHash = await buildEventHash(event);
  return event;
}

function reopenedEvent(
  state: ControlPlaneState,
  unitId: string,
  targetId: string,
  note?: string,
  groupId?: string,
) {
  return appendAudit(state.auditLog, {
    category: 'DECISION',
    executorType: 'HUMAN',
    sourceType: 'HUMAN_CONFIRMED',
    initiatorUser: CURRENT_ENGINEER.name,
    unitId,
    summary: `REOPENED ${targetId}`,
    payloadJson: JSON.stringify({ decision: 'REOPENED', targetId, groupId, note }),
  });
}

export function reopenSmeRule(groupId: string, ruleId: string, note?: string) {
  return transact(async (state) => {
    const group = state.smeGroups.find((g) => g.id === groupId);
    const rule = group?.rules.find((r) => r.id === ruleId);
    if (!group || !rule || rule.status === 'PENDING') return state;
    const evt = await reopenedEvent(state, group.unitId, ruleId, note, groupId);
    return {
      ...state,
      auditLog: [...state.auditLog, evt],
      smeGroups: state.smeGroups.map((g) =>
        g !== group
          ? g
          : {
              ...g,
              rules: g.rules.map((r) =>
                r !== rule
                  ? r
                  : {
                      ...r,
                      status: 'PENDING',
                      decidedBy: undefined,
                      decidedById: undefined,
                      smeNote: note,
                    },
              ),
            },
      ),
      units: state.units.map((u) =>
        u.id !== group.unitId
          ? u
          : {
              ...u,
              observedActivity: `${group.l2Flow} SME review reopened`,
              riskLevel: 'WATCH',
            },
      ),
    };
  });
}

export function reopenDecisionItem(decisionId: string, note?: string) {
  return transact(async (state) => {
    const item = state.decisionQueue.find((i) => i.id === decisionId);
    if (!item || item.status === 'PENDING') return state;
    const evt = await reopenedEvent(state, item.unitId, decisionId, note);
    return {
      ...state,
      auditLog: [...state.auditLog, evt],
      decisionQueue: state.decisionQueue.map((i) =>
        i !== item
          ? i
          : {
              ...i,
              status: 'PENDING',
              decidedBy: undefined,
              decidedById: undefined,
              decisionNote: note,
            },
      ),
      units: !item.relatedDiffClusterId
        ? state.units
        : state.units.map((u) =>
            u.id !== item.unitId
              ? u
              : {
                  ...u,
                  wp00: {
                    ...u.wp00,
                    status: 'DUAL_RUN_DIFF',
                    diffClusters: u.wp00.diffClusters.map((c) =>
                      c.id === item.relatedDiffClusterId ? { ...c, status: 'OPEN' } : c,
                    ),
                  },
                },
          ),
    };
  });
}

export function simulateOnboardingStep(appId: string, stepId: string) {
  return transact((state) => {
    const app = state.onboardingApps.find((a) => a.id === appId);
    const step = app?.steps.find((s) => s.id === stepId);
    if (!app || step?.status !== 'ready') return state;
    if (
      step.prerequisiteStepId &&
      !app.steps.some((s) => s.id === step.prerequisiteStepId && s.status === 'completed')
    )
      return state;
    const receipt = `dry-run-${appId}-${stepId}-${state.revision + 1}`;
    const log: OnboardingLogEntry = {
      id: receipt,
      timestamp: nowStamp().slice(-8),
      level: 'info',
      message: `Simulated ${step.title} · local receipt ${receipt} · live submission pending`,
    };
    return {
      ...state,
      onboardingApps: state.onboardingApps.map((a) =>
        a !== app
          ? a
          : {
              ...a,
              initialLogs: [...a.initialLogs, log],
              steps: a.steps.map((s) =>
                s === step
                  ? { ...s, status: 'completed', receipt }
                  : s.status === 'blocked' && s.prerequisiteStepId === stepId
                    ? { ...s, status: 'ready' }
                    : s,
              ),
            },
      ),
    };
  });
}

export function recordBatchPrDryRun(recipeId: string, appIds: string[]) {
  return transact((state) => {
    const recipe = state.batchRecipes.find((r) => r.id === recipeId);
    const selected = new Set(appIds);
    if (!recipe?.repos.some((r) => r.status === 'ready' && selected.has(r.appId))) return state;
    const lastDryRunAt = new Date().toISOString();
    return {
      ...state,
      batchRecipes: state.batchRecipes.map((r) =>
        r !== recipe
          ? r
          : {
              ...r,
              repos: r.repos.map((repo) =>
                repo.status === 'ready' && selected.has(repo.appId)
                  ? { ...repo, lastDryRunAt }
                  : repo,
              ),
            },
      ),
    };
  });
}

export const DEFAULT_ZERO_CDP_DRAFT: ZeroCdpDraft = {
  tab: 'stepper',
  portal: 'sailpoint',
  fieldIdx: 0,
  copiedIndices: [],
  sysId: '',
};

export function updateZeroCdpDraft(appId: string, patch: Partial<ZeroCdpDraft>) {
  return transact((state) => ({
    ...state,
    zeroCdpDrafts: {
      ...state.zeroCdpDrafts,
      [appId]: { ...(state.zeroCdpDrafts[appId] ?? DEFAULT_ZERO_CDP_DRAFT), ...patch },
    },
  }));
}

export function resetZeroCdpDraft(appId: string) {
  return transact((state) => {
    if (!(appId in state.zeroCdpDrafts)) return state;
    const zeroCdpDrafts = { ...state.zeroCdpDrafts };
    delete zeroCdpDrafts[appId];
    return { ...state, zeroCdpDrafts };
  });
}

export function confirmDependencyFact(depId: string, note?: string) {
  return transact(async (state) => {
    const target = state.dependencies.find((d) => d.id === depId);
    if (!target) return state;
    if (target.confirmed && !target.unregisteredImplicit) {
      pushToast('info', `${target.targetName} already registered`);
      return state;
    }

    const evt = await appendAudit(state.auditLog, {
      category: 'DECISION',
      initiatorUser: CURRENT_ENGINEER.name,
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

    const matchedTable = state.sharedTables.find((t) => t.name === target.targetName);
    const promotedFromUnknown = matchedTable?.targetWave === 'Wave-Unknown';

    const next: ControlPlaneState = {
      ...state,
      dependencies: state.dependencies.map((d) => {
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
      sharedTables: state.sharedTables.map((t) =>
        t.name !== target.targetName
          ? t
          : {
              ...t,
              unregisteredReaders: Math.max(0, t.unregisteredReaders - 1),
              status: t.status === 'WAVE_UNKNOWN' ? 'DUAL_WRITE' : t.status,
              targetWave: t.targetWave === 'Wave-Unknown' ? 'W1' : t.targetWave,
            },
      ),
      decisionQueue: state.decisionQueue.map((item) =>
        item.relatedDepId === depId && item.status === 'PENDING'
          ? {
              ...item,
              status: 'APPROVED',
              decisionNote: note ?? 'Registered in shared DB dependency ledger',
            }
          : item,
      ),
      auditLog: [...state.auditLog, evt],
    };

    pushToast(
      'success',
      `Dependency confirmed · ${target.targetName}`,
      `${target.unitId} registered in dual-source ledger`,
    );
    return next;
  });
}

export function triggerAgentCorePrReview(unitId: string, prNumber: string) {
  return transact(async (state) => {
    const unit = state.units.find((u) => u.id === unitId);
    const pr = unit?.activePrs.find((p) => p.prNumber === prNumber);
    if (!unit || !pr) return state;

    const stamp = nowStamp().slice(0, 16);
    const sessionId = `ac-rt-${Date.now().toString(36).slice(-6)}`;
    const existing = pr.autoReview;
    const verdict: 'PASS' | 'CHANGES_REQUESTED' =
      pr.lintPassed && pr.schemaPassed && pr.wp00Passed && pr.dirtyFilesCount === 0
        ? 'PASS'
        : 'CHANGES_REQUESTED';

    const evt = await appendAudit(state.auditLog, {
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

    const next: ControlPlaneState = {
      ...state,
      units: state.units.map((u) => {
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
      gatewayTools: state.gatewayTools.map((t) =>
        (existing?.gatewayToolsUsed ?? ['knowledge_graph_impact', 'knowledge_index_read']).includes(
          t.name,
        )
          ? { ...t, calls24h: t.calls24h + 1 }
          : t,
      ),
      auditLog: [...state.auditLog, evt],
    };

    pushToast(
      verdict === 'PASS' ? 'success' : 'warning',
      `AgentCore review complete · ${prNumber}`,
      `MicroVM ${sessionId} (${verdict})`,
    );
    return next;
  });
}

export function confirmSmeRules(
  groupId: string,
  ruleIds: string[],
  decision: 'CONFIRMED' | 'REJECTED',
  note?: string,
) {
  return transact(async (state) => {
    if (ruleIds.length === 0) return state;
    const group = state.smeGroups.find((g) => g.id === groupId);
    if (!group) return state;
    ruleIds = group.rules
      .filter((rule) => rule.status === 'PENDING' && ruleIds.includes(rule.id))
      .map((rule) => rule.id);
    if (!ruleIds.length) return state;

    const evt = await appendAudit(state.auditLog, {
      category: 'DECISION',
      initiatorUser: CURRENT_ENGINEER.name,
      executorType: 'HUMAN',
      sourceType: 'HUMAN_CONFIRMED',
      unitId: group.unitId,
      summary:
        decision === 'CONFIRMED'
          ? `Confirmed ${ruleIds.length} business rule(s) for ${group.unitId} in snapshot`
          : `SME rejected ${ruleIds.length} rule draft(s) for ${group.unitId}, requesting source & baseline evidence`,
      payloadJson: JSON.stringify({
        groupId,
        unitId: group.unitId,
        ruleIds,
        decision,
        note,
      }),
    });

    const nextGroups = state.smeGroups.map((g) =>
      g.id !== groupId
        ? g
        : {
            ...g,
            rules: g.rules.map((r) =>
              ruleIds.includes(r.id)
                ? { ...r, status: decision, ...actorFields, smeNote: note ?? r.smeNote }
                : r,
            ),
          },
    );

    const unitGroups = nextGroups.filter((g) => g.unitId === group.unitId);
    const allConfirmed =
      unitGroups.length > 0 &&
      unitGroups.every((g) => g.rules.every((r) => r.status === 'CONFIRMED'));

    const next: ControlPlaneState = {
      ...state,
      smeGroups: nextGroups,
      units: state.units.map((u) =>
        u.id === group.unitId && allConfirmed
          ? {
              ...u,
              observedActivity: `${group.l2Flow} SME rules confirmed in local snapshot`,
              riskLevel: u.activePrs.some((p) => !p.wp00Passed) ? 'WATCH' : 'ON_TRACK',
            }
          : u,
      ),
      auditLog: [...state.auditLog, evt],
    };

    return next;
  });
}

export function resolveDecisionItem(
  itemId: string,
  decision: 'APPROVED' | 'REJECTED',
  note?: string,
) {
  return transact(async (state) => {
    const item = state.decisionQueue.find((i) => i.id === itemId);
    if (!item || item.status !== 'PENDING') return state;

    const evt = await appendAudit(state.auditLog, {
      category: 'DECISION',
      initiatorUser: CURRENT_ENGINEER.name,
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

    const depAlreadyConfirmed = item.relatedDepId
      ? state.dependencies.some(
          (d) => d.id === item.relatedDepId && d.confirmed && !d.unregisteredImplicit,
        )
      : false;
    const matchedTable = item.relatedTableName
      ? state.sharedTables.find((t) => t.name === item.relatedTableName)
      : undefined;
    const promotedFromUnknown =
      item.kind === 'UNREGISTERED_DB' &&
      decision === 'APPROVED' &&
      !depAlreadyConfirmed &&
      matchedTable?.targetWave === 'Wave-Unknown';

    const next: ControlPlaneState = {
      ...state,
      decisionQueue: state.decisionQueue.map((i) =>
        i.id !== itemId ? i : { ...i, status: decision, ...actorFields, decisionNote: note },
      ),
      dependencies:
        item.kind === 'UNREGISTERED_DB' && decision === 'APPROVED'
          ? state.dependencies.map((d) => {
              if (item.relatedDepId && d.id === item.relatedDepId) {
                return {
                  ...d,
                  confirmed: true,
                  unregisteredImplicit: false,
                  source: 'HUMAN_CONFIRMED',
                  targetWave:
                    promotedFromUnknown && d.targetWave === 'Wave-Unknown' ? 'W1' : d.targetWave,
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
          : state.dependencies,
      sharedTables:
        item.kind === 'UNREGISTERED_DB' &&
        item.relatedTableName &&
        decision === 'APPROVED' &&
        !depAlreadyConfirmed
          ? state.sharedTables.map((t) =>
              t.name === item.relatedTableName
                ? {
                    ...t,
                    unregisteredReaders: Math.max(0, t.unregisteredReaders - 1),
                    targetWave: t.targetWave === 'Wave-Unknown' ? 'W1' : t.targetWave,
                    status: t.status === 'WAVE_UNKNOWN' ? 'DUAL_WRITE' : t.status,
                  }
                : t,
            )
          : state.sharedTables,
      units:
        item.kind === 'DIFF_SIGNOFF' && item.relatedDiffClusterId
          ? state.units.map((u) => {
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
          : state.units,
      auditLog: [...state.auditLog, evt],
    };

    return next;
  });
}

export function confirmSmeRule(groupId: string, ruleId: string, note?: string) {
  return confirmSmeRules(groupId, [ruleId], 'CONFIRMED', note);
}

export function rejectSmeRule(groupId: string, ruleId: string, note?: string) {
  return confirmSmeRules(groupId, [ruleId], 'REJECTED', note);
}

export function batchConfirmSmeRules(groupId: string, ruleIds: string[], note?: string) {
  return confirmSmeRules(groupId, ruleIds, 'CONFIRMED', note);
}

const FactoryContext = createContext<FactoryContextValue | null>(null);

export function FactoryProvider({ children }: { children: React.ReactNode }) {
  const state = useSyncExternalStore(subscribeDomain, domainSnapshot, domainSnapshot);
  const [theme, updateTheme] = useState(readStoredFactoryTheme);
  const ui = useFactoryUi((s) => s);

  const {
    scope,
    inspectorUnitId,
    inspectorTab,
    cmdPaletteOpen,
    toasts,
    focusedRoadmapWaveId,
    activeSignoffTab,
    selectedCodeGraphNodeId,
    selectedOnboardingAppId,
    onboardingReceiptSeq,
    activeBatchRecipeId,
    checkedBatchReposByRecipe,
    previewBatchAppByRecipe,
    nextBatchPrNumber,
  } = ui;

  const setScope = useCallback((v: AppScope) => setUiState('scope', v), []);
  const setInspectorUnitId = useCallback(
    (v: string | null) => setUiState('inspectorUnitId', v),
    [],
  );
  const setInspectorTab = useCallback((v: InspectorTab) => setUiState('inspectorTab', v), []);
  const setCmdPaletteOpen = useCallback((v: boolean) => setUiState('cmdPaletteOpen', v), []);
  const setFocusedRoadmapWaveId = useCallback(
    (v: React.SetStateAction<string | null>) => setUiState('focusedRoadmapWaveId', v),
    [],
  );
  const setActiveSignoffTab = useCallback(
    (v: React.SetStateAction<'signoff' | 'standards'>) => setUiState('activeSignoffTab', v),
    [],
  );
  const setSelectedCodeGraphNodeId = useCallback(
    (v: React.SetStateAction<string>) => setUiState('selectedCodeGraphNodeId', v),
    [],
  );
  const setSelectedOnboardingAppId = useCallback(
    (v: React.SetStateAction<string>) => setUiState('selectedOnboardingAppId', v),
    [],
  );
  const setOnboardingReceiptSeq = useCallback(
    (v: React.SetStateAction<number>) => setUiState('onboardingReceiptSeq', v),
    [],
  );
  const setActiveBatchRecipeId = useCallback(
    (v: React.SetStateAction<BatchRecipeId>) => setUiState('activeBatchRecipeId', v),
    [],
  );
  const setCheckedBatchReposByRecipe = useCallback(
    (
      v:
        | Record<BatchRecipeId, string[]>
        | ((prev: Record<BatchRecipeId, string[]>) => Record<BatchRecipeId, string[]>),
    ) => setUiState('checkedBatchReposByRecipe', v),
    [],
  );
  const setPreviewBatchAppByRecipe = useCallback(
    (
      v:
        | Partial<Record<BatchRecipeId, string>>
        | ((
            prev: Partial<Record<BatchRecipeId, string>>,
          ) => Partial<Record<BatchRecipeId, string>>),
    ) => setUiState('previewBatchAppByRecipe', v),
    [],
  );
  const setNextBatchPrNumber = useCallback(
    (v: number | ((prev: number) => number)) => setUiState('nextBatchPrNumber', v),
    [],
  );

  // Initialize checked batch repos & onboarding selection once in TanStack Store
  const uiHydratedRef = useRef(false);
  useEffect(() => {
    if (uiHydratedRef.current) return;
    uiHydratedRef.current = true;
    factoryUiStore.setState((prev) => ({
      ...prev,
      selectedOnboardingAppId: state.onboardingApps[0]?.id ?? prev.selectedOnboardingAppId,
      checkedBatchReposByRecipe: buildInitialCheckedBatchMap(state.batchRecipes),
    }));
  }, [state.batchRecipes, state.onboardingApps]);

  // Keep TanStack DB collections synchronized with domain state
  useEffect(() => {
    syncFactoryDb(state);
  }, [state]);

  useEffect(() => {
    syncColorSchemeMeta(theme);
  }, [theme]);

  useEffect(() => {
    try {
      if (window.localStorage.getItem(THEME_STORAGE_KEY) === null) {
        window.localStorage.setItem(THEME_STORAGE_KEY, readStoredFactoryTheme());
      }
    } catch {
      pushToast('warning', 'Theme could not be saved');
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key === THEME_STORAGE_KEY || event.key === null) {
        updateTheme(event.newValue === 'dark' ? 'dark' : 'light');
      }
      if (event.key === STORAGE_KEY || event.key === null) {
        const stored = loadInitialState();
        if (!event.newValue || stored.revision > domainSnapshot().revision) publish(stored);
      }
    };
    window.addEventListener('storage', onStorage);
    // Recheck after subscribing to cover a write during mount.
    const stored = loadInitialState();
    if (stored.revision > domainSnapshot().revision) publish(stored);
    void transact(async (prev) =>
      prev.auditLog.length
        ? prev.revision === 0
          ? { ...prev }
          : prev
        : {
            ...prev,
            auditLog: await buildInitialAuditLog(),
          },
    );
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const dismissToast = useCallback((id: string) => {
    dismissUiToast(id);
  }, []);

  const setTheme = useCallback((next: ThemeMode) => {
    updateTheme(next);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      pushToast('warning', 'Theme could not be saved');
    }
  }, []);
  const toggleTheme = useCallback(
    () => setTheme(theme === 'light' ? 'dark' : 'light'),
    [theme, setTheme],
  );

  const setOnboardingApps = useCallback<React.Dispatch<React.SetStateAction<OnboardingApp[]>>>(
    (updater) => {
      void transact((prev) => {
        const nextApps = typeof updater === 'function' ? updater(prev.onboardingApps) : updater;
        return nextApps === prev.onboardingApps ? prev : { ...prev, onboardingApps: nextApps };
      });
    },
    [],
  );

  const setBatchRecipes = useCallback<React.Dispatch<React.SetStateAction<BatchRecipe[]>>>(
    (updater) => {
      void transact((prev) => {
        const nextRecipes = typeof updater === 'function' ? updater(prev.batchRecipes) : updater;
        return nextRecipes === prev.batchRecipes
          ? prev
          : {
              ...prev,
              batchRecipes: reconcileBatchPreviews(
                nextRecipes,
                prev.batchRecipes,
                new Date().toISOString(),
              ),
            };
      });
    },
    [],
  );

  const openInspector = useCallback(
    (unitId: string, tab: InspectorTab = 'trace') => {
      setInspectorUnitId(unitId);
      setInspectorTab(tab);
    },
    [setInspectorTab, setInspectorUnitId],
  );

  const closeInspector = useCallback(() => {
    setInspectorUnitId(null);
  }, [setInspectorUnitId]);

  const notifyCopied = useCallback((label: string) => {
    pushToast('info', `Copied: ${label}`);
  }, []);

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
      const recomputed = await buildEventHash(evt);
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
    setScope('ALL');
    setInspectorUnitId(null);
    setSelectedOnboardingAppId(INITIAL_ONBOARDING_APPS[0]?.id ?? 'APP-012');
    setOnboardingReceiptSeq(1);
    setActiveBatchRecipeId('harness-pipeline-yaml');
    setCheckedBatchReposByRecipe(buildInitialCheckedBatchMap(INITIAL_BATCH_RECIPES));
    setPreviewBatchAppByRecipe({});
    setNextBatchPrNumber(412);
    void transact(async () => ({
      ...makeDefaultState(),
      auditLog: await buildInitialAuditLog(),
    })).then(() => pushToast('info', 'Demo ledger reset'));
  }, [
    setActiveBatchRecipeId,
    setCheckedBatchReposByRecipe,
    setInspectorUnitId,
    setNextBatchPrNumber,
    setOnboardingReceiptSeq,
    setPreviewBatchAppByRecipe,
    setScope,
    setSelectedOnboardingAppId,
  ]);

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
      auditEvents: state.auditLog,
      theme,
      confirmSmeRule,
      batchConfirmSmeRules,
      rejectSmeRule,
      reopenSmeRule,
      reopenDecisionItem,
      simulateOnboardingStep,
      recordBatchPrDryRun,
      updateZeroCdpDraft,
      resetZeroCdpDraft,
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
      focusedRoadmapWaveId,
      setFocusedRoadmapWaveId,
      activeSignoffTab,
      setActiveSignoffTab,
      selectedCodeGraphNodeId,
      setSelectedCodeGraphNodeId,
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
      theme,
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
      dismissToast,
      setTheme,
      toggleTheme,
      focusedRoadmapWaveId,
      setFocusedRoadmapWaveId,
      activeSignoffTab,
      setActiveSignoffTab,
      selectedCodeGraphNodeId,
      setSelectedCodeGraphNodeId,
      selectedOnboardingAppId,
      setSelectedOnboardingAppId,
      onboardingReceiptSeq,
      setOnboardingReceiptSeq,
      setOnboardingApps,
      setBatchRecipes,
      activeBatchRecipeId,
      setActiveBatchRecipeId,
      setCheckedBatchReposByRecipe,
      setPreviewBatchAppByRecipe,
      setNextBatchPrNumber,
      checkedBatchReposByRecipe,
      previewBatchAppByRecipe,
      nextBatchPrNumber,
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

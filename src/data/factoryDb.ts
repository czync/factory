import {
  createCollection,
  localStorageCollectionOptions,
  useLiveQuery,
} from '@tanstack/react-db';
import type { BatchRecipe, OnboardingApp } from './executionData';
import type {
  AuditEvent,
  DecisionQueueItem,
  MigrationUnit,
  SmeRuleGroup,
} from './types';

/**
 * Local-first reactive TanStack DB collections for core FACTORY domain entities.
 * Backed by `localStorageCollectionOptions` for instant persistence and automatic
 * cross-tab synchronization via native browser storage events.
 */
export const unitsCollection = createCollection(
  localStorageCollectionOptions<MigrationUnit>({
    id: 'factory-units',
    storageKey: 'factory-db-v1-units',
    getKey: (item) => item.id,
  }),
);

export const decisionsCollection = createCollection(
  localStorageCollectionOptions<DecisionQueueItem>({
    id: 'factory-decisions',
    storageKey: 'factory-db-v1-decisions',
    getKey: (item) => item.id,
  }),
);

export const smeGroupsCollection = createCollection(
  localStorageCollectionOptions<SmeRuleGroup>({
    id: 'factory-sme-groups',
    storageKey: 'factory-db-v1-sme-groups',
    getKey: (item) => item.id,
  }),
);

export const onboardingAppsCollection = createCollection(
  localStorageCollectionOptions<OnboardingApp>({
    id: 'factory-onboarding-apps',
    storageKey: 'factory-db-v1-onboarding-apps',
    getKey: (item) => item.id,
  }),
);

export const batchRecipesCollection = createCollection(
  localStorageCollectionOptions<BatchRecipe>({
    id: 'factory-batch-recipes',
    storageKey: 'factory-db-v1-batch-recipes',
    getKey: (item) => item.id,
  }),
);

export const auditLogCollection = createCollection(
  localStorageCollectionOptions<AuditEvent>({
    id: 'factory-audit-log',
    storageKey: 'factory-db-v1-audit-log',
    getKey: (item) => item.id,
  }),
);

interface SyncableCollection<T extends { id: string }> {
  keys: () => IterableIterator<string | number>;
  has: (key: string) => boolean;
  get: (key: string) => T | undefined;
  delete: (key: string) => unknown;
  insert: (item: T) => unknown;
  update: (key: string, updater: (draft: T) => void) => unknown;
}

function syncCollectionItems<T extends { id: string }>(
  collection: SyncableCollection<T>,
  items: readonly T[],
): void {
  // Deduplicate incoming items by id (keep latest)
  const deduped = new Map<string, T>();
  for (const item of items) {
    deduped.set(item.id, item);
  }

  for (const existingKey of Array.from(collection.keys())) {
    const key = String(existingKey);
    if (!deduped.has(key)) {
      try {
        collection.delete(key);
      } catch {
        // Ignore if already removed concurrently
      }
    }
  }

  for (const [id, item] of deduped) {
    if (collection.has(id)) {
      const current = collection.get(id);
      if (current !== item) {
        collection.update(id, (draft) => {
          Object.assign(draft, item);
        });
      }
      continue;
    }

    try {
      collection.insert(item);
    } catch {
      // Idempotent upsert fallback if key already existed in hydrated storage
      if (collection.has(id)) {
        collection.update(id, (draft) => {
          Object.assign(draft, item);
        });
      }
    }
  }
}

export interface FactoryDbSnapshot {
  units: readonly MigrationUnit[];
  decisionQueue: readonly DecisionQueueItem[];
  smeGroups: readonly SmeRuleGroup[];
  onboardingApps: readonly OnboardingApp[];
  batchRecipes: readonly BatchRecipe[];
  auditLog: readonly AuditEvent[];
}

/**
 * Synchronizes domain entity slices into TanStack DB collections so all
 * `useLiveQuery` consumers update incrementally via differential dataflow.
 */
export function syncFactoryDb(snapshot: FactoryDbSnapshot): void {
  syncCollectionItems(unitsCollection, snapshot.units);
  syncCollectionItems(decisionsCollection, snapshot.decisionQueue);
  syncCollectionItems(smeGroupsCollection, snapshot.smeGroups);
  syncCollectionItems(onboardingAppsCollection, snapshot.onboardingApps);
  syncCollectionItems(batchRecipesCollection, snapshot.batchRecipes);
  syncCollectionItems(auditLogCollection, snapshot.auditLog);
}

/**
 * Live incremental query hooks powered by `@tanstack/react-db`.
 */
export function useLiveUnits() {
  return useLiveQuery((q) => q.from({ unit: unitsCollection }));
}

export function useLiveDecisions() {
  return useLiveQuery((q) => q.from({ decision: decisionsCollection }));
}

export function useLiveSmeGroups() {
  return useLiveQuery((q) => q.from({ group: smeGroupsCollection }));
}

export function useLiveOnboardingApps() {
  return useLiveQuery((q) => q.from({ app: onboardingAppsCollection }));
}

export function useLiveBatchRecipes() {
  return useLiveQuery((q) => q.from({ recipe: batchRecipesCollection }));
}

export function useLiveAuditLog() {
  return useLiveQuery((q) => q.from({ event: auditLogCollection }));
}

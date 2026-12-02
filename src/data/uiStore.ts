import { createStore, useSelector } from '@tanstack/react-store';
import {
  INITIAL_BATCH_RECIPES,
  INITIAL_ONBOARDING_APPS,
  type BatchRecipe,
  type BatchRecipeId,
} from './executionData';
import type { AppScope, InspectorTab, ToastNotice } from './types';

export interface FactoryUiState {
  scope: AppScope;
  inspectorUnitId: string | null;
  inspectorTab: InspectorTab;
  cmdPaletteOpen: boolean;
  toasts: ToastNotice[];
  focusedRoadmapWaveId: string | null;
  activeSignoffTab: 'signoff' | 'standards';
  selectedCodeGraphNodeId: string;
  selectedOnboardingAppId: string;
  onboardingReceiptSeq: number;
  activeBatchRecipeId: BatchRecipeId;
  checkedBatchReposByRecipe: Record<BatchRecipeId, string[]>;
  previewBatchAppByRecipe: Partial<Record<BatchRecipeId, string>>;
  nextBatchPrNumber: number;
}

export function buildInitialCheckedBatchMap(
  recipes: readonly BatchRecipe[],
): Record<BatchRecipeId, string[]> {
  const map = {} as Record<BatchRecipeId, string[]>;
  for (const recipe of recipes) {
    map[recipe.id] = recipe.repos
      .filter((repo) => repo.status === 'ready')
      .map((repo) => repo.appId);
  }
  return map;
}

export const factoryUiStore = createStore<FactoryUiState>({
  scope: 'ALL',
  inspectorUnitId: null,
  inspectorTab: 'trace',
  cmdPaletteOpen: false,
  toasts: [],
  focusedRoadmapWaveId: null,
  activeSignoffTab: 'signoff',
  selectedCodeGraphNodeId: 'app-012',
  selectedOnboardingAppId: INITIAL_ONBOARDING_APPS[0]?.id ?? 'APP-012',
  onboardingReceiptSeq: 1,
  activeBatchRecipeId: 'harness-pipeline-yaml',
  checkedBatchReposByRecipe: buildInitialCheckedBatchMap(INITIAL_BATCH_RECIPES),
  previewBatchAppByRecipe: {},
  nextBatchPrNumber: 412,
});

/**
 * Fine-grained React selector hook powered by `@tanstack/react-store`.
 * Only re-renders the calling component when the selected slice changes.
 */
export function useFactoryUi<TSelected>(selector: (state: FactoryUiState) => TSelected): TSelected {
  return useSelector(factoryUiStore, selector);
}

export function setUiState<K extends keyof FactoryUiState>(
  key: K,
  valueOrUpdater: FactoryUiState[K] | ((prev: FactoryUiState[K]) => FactoryUiState[K]),
): void {
  factoryUiStore.setState((prev) => {
    const nextValue =
      typeof valueOrUpdater === 'function'
        ? (valueOrUpdater as (curr: FactoryUiState[K]) => FactoryUiState[K])(prev[key])
        : valueOrUpdater;
    if (Object.is(prev[key], nextValue)) return prev;
    return { ...prev, [key]: nextValue };
  });
}

export function pushUiToast(
  tone: ToastNotice['tone'],
  title: string,
  detail?: string,
): string {
  const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  factoryUiStore.setState((prev) => ({
    ...prev,
    toasts: [...prev.toasts.slice(-3), { id, tone, title, detail }],
  }));
  return id;
}

export function dismissUiToast(id: string): void {
  factoryUiStore.setState((prev) => ({
    ...prev,
    toasts: prev.toasts.filter((t) => t.id !== id),
  }));
}

import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  CheckCircle,
  FileCode,
  GitBranch,
  GitPullRequest,
  ShieldCheck,
  X,
} from '@phosphor-icons/react';
import { CheckboxField, SelectField } from '../components/ui/Primitives';
import { BlurCrossfade } from '../components/uipros/blur-crossfade';
import { DiffTimeline, type DiffEdit } from '../components/uipros/diff-timeline-clean';
import { MultiStateBadge, type BadgeExecutionState } from '../components/uipros/multi-state-badge';
import { NumberTicker } from '../components/uipros/number-ticker';
import { SegmentedControl, type SegmentOption } from '../components/uipros/segmented-control-clean';
import { ShimmerText } from '../components/uipros/shimmer-loader';
import { type BatchTargetRepo } from '../data/executionData';
import { useFactory } from '../data/store';
import { factoryQueryKeys, postBatchPrRun } from '../lib/factoryApi';
import { EASE_CALM } from '../lib/motion';

interface OpenedPrRecord {
  appId: string;
  repoName: string;
  prNumber: number;
  branchName: string;
}

export function BatchPRsPage() {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const queryClient = useQueryClient();
  const {
    batchRecipes: recipes,
    setBatchRecipes: setRecipes,
    activeBatchRecipeId: activeRecipeId,
    setActiveBatchRecipeId: setActiveRecipeId,
    checkedBatchReposByRecipe: checkedByRecipe,
    setCheckedBatchReposByRecipe: setCheckedByRecipe,
    previewBatchAppByRecipe: previewAppByRecipe,
    setPreviewBatchAppByRecipe: setPreviewAppByRecipe,
    nextBatchPrNumber: nextPrNumber,
    setNextBatchPrNumber: setNextPrNumber,
    pushToast,
  } = useFactory();
  const [busyOpeningCount, setBusyOpeningCount] = useState<number | null>(null);
  const [syncBadgeState, setSyncBadgeState] = useState<BadgeExecutionState>('idle');
  const [lastBatchResult, setLastBatchResult] = useState<{
    recipeName: string;
    records: OpenedPrRecord[];
  } | null>(null);

  const repoRowRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const timersRef = useRef<number[]>([]);

  const syncBatchRunMutation = useMutation({
    mutationFn: postBatchPrRun,
    onMutate: () => {
      setSyncBadgeState('processing');
    },
    onSuccess: (created) => {
      setSyncBadgeState('success');
      void queryClient.invalidateQueries({ queryKey: factoryQueryKeys.batchPrRuns });
      pushToast(
        'success',
        `Batch PR run synced · ${created.recipeId}`,
        `${created.repos.length} repo${created.repos.length === 1 ? '' : 's'} persisted to factory-server`,
      );
    },
    onError: (_err, variables) => {
      setSyncBadgeState('error');
      pushToast(
        'info',
        `Opened ${variables.repos.length} local dry-run PR${variables.repos.length === 1 ? '' : 's'}`,
        `${variables.recipeId} cached (factory-server offline)`,
      );
    },
  });

  useEffect(() => {
    return () => {
      for (const id of timersRef.current) {
        window.clearTimeout(id);
      }
      timersRef.current = [];
    };
  }, []);

  const activeRecipe = useMemo(() => {
    return recipes.find((r) => r.id === activeRecipeId) ?? recipes[0];
  }, [recipes, activeRecipeId]);

  const checkedIds = useMemo(() => {
    return checkedByRecipe[activeRecipeId] ?? [];
  }, [checkedByRecipe, activeRecipeId]);

  const previewRepo: BatchTargetRepo | undefined = useMemo(() => {
    if (!activeRecipe) return undefined;
    const preferredId = previewAppByRecipe[activeRecipe.id];
    return activeRecipe.repos.find((r) => r.appId === preferredId) ?? activeRecipe.repos[0];
  }, [activeRecipe, previewAppByRecipe]);

  const repoSelectOptions = useMemo(
    () =>
      (activeRecipe?.repos ?? []).map((r) => ({
        value: r.appId,
        label: `${r.appId} (${r.repoName})`,
      })),
    [activeRecipe],
  );

  if (!activeRecipe || !previewRepo) {
    return null;
  }

  const readyRepos = activeRecipe.repos.filter((r) => r.status === 'ready');
  const eligibleCheckedIds = checkedIds.filter((id) => readyRepos.some((r) => r.appId === id));
  const isBusy = busyOpeningCount !== null;

  const handleToggleRepo = (appId: string) => {
    if (isBusy) return;
    setCheckedByRecipe((prev) => {
      const current = prev[activeRecipe.id] ?? [];
      const exists = current.includes(appId);
      const next = exists ? current.filter((id) => id !== appId) : [...current, appId];
      return { ...prev, [activeRecipe.id]: next };
    });
  };

  const handleSelectAll = () => {
    if (isBusy) return;
    setCheckedByRecipe((prev) => ({
      ...prev,
      [activeRecipe.id]: readyRepos.map((r) => r.appId),
    }));
  };

  const handleSelectNone = () => {
    if (isBusy) return;
    setCheckedByRecipe((prev) => ({
      ...prev,
      [activeRecipe.id]: [],
    }));
  };

  const handleOpenBatchPrs = () => {
    if (isBusy || eligibleCheckedIds.length === 0) return;

    const targetRecipeId = activeRecipe.id;
    const targetRecipeName = activeRecipe.name;
    const targetRepos = activeRecipe.repos.filter(
      (repo) => repo.status === 'ready' && eligibleCheckedIds.includes(repo.appId),
    );
    if (targetRepos.length === 0) return;

    const startPrNum = nextPrNumber;
    const openedRecords: OpenedPrRecord[] = targetRepos.map((repo, idx) => ({
      appId: repo.appId,
      repoName: repo.repoName,
      prNumber: startPrNum + idx,
      branchName: repo.branchName,
    }));
    setNextPrNumber((prev) => prev + openedRecords.length);

    const syncToServer = () => {
      syncBatchRunMutation.mutate({
        recipeId: targetRecipeId,
        repos: openedRecords.map((r) => r.appId),
        mode: 'dry-run',
        prUrls: [],
      });
    };

    if (prefersReducedMotion) {
      const prMap = new Map(openedRecords.map((r) => [r.appId, r.prNumber]));
      setRecipes((prev) =>
        prev.map((recipe) =>
          recipe.id !== targetRecipeId
            ? recipe
            : {
                ...recipe,
                repos: recipe.repos.map((repo) => {
                  const prNum = prMap.get(repo.appId);
                  return prNum !== undefined
                    ? { ...repo, status: 'pr-open', prNumber: prNum }
                    : repo;
                }),
              },
        ),
      );
      setCheckedByRecipe((prev) => ({ ...prev, [targetRecipeId]: [] }));
      setLastBatchResult({ recipeName: targetRecipeName, records: openedRecords });
      syncToServer();
      return;
    }

    setBusyOpeningCount(openedRecords.length);
    const baseDelay = 480;

    openedRecords.forEach((record, idx) => {
      const timerId = window.setTimeout(
        () => {
          setRecipes((prev) =>
            prev.map((recipe) =>
              recipe.id !== targetRecipeId
                ? recipe
                : {
                    ...recipe,
                    repos: recipe.repos.map((repo) =>
                      repo.appId === record.appId
                        ? { ...repo, status: 'pr-open', prNumber: record.prNumber }
                        : repo,
                    ),
                  },
            ),
          );
          setCheckedByRecipe((prev) => ({
            ...prev,
            [targetRecipeId]: (prev[targetRecipeId] ?? []).filter((id) => id !== record.appId),
          }));

          if (idx === openedRecords.length - 1) {
            setBusyOpeningCount(null);
            setLastBatchResult({
              recipeName: targetRecipeName,
              records: openedRecords,
            });
            syncToServer();
          }
        },
        baseDelay + idx * 60,
      );
      timersRef.current.push(timerId);
    });
  };

  const handleRepoRowKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    const total = activeRecipe.repos.length;
    if (total === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const nextIdx = (idx + 1) % total;
      const nextRepo = activeRecipe.repos[nextIdx];
      if (nextRepo) {
        setPreviewAppByRecipe((prev) => ({ ...prev, [activeRecipe.id]: nextRepo.appId }));
        repoRowRefs.current[nextIdx]?.focus();
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prevIdx = (idx - 1 + total) % total;
      const prevRepo = activeRecipe.repos[prevIdx];
      if (prevRepo) {
        setPreviewAppByRecipe((prev) => ({ ...prev, [activeRecipe.id]: prevRepo.appId }));
        repoRowRefs.current[prevIdx]?.focus();
      }
    } else if (e.key === 'Home') {
      e.preventDefault();
      const firstRepo = activeRecipe.repos[0];
      if (firstRepo) {
        setPreviewAppByRecipe((prev) => ({ ...prev, [activeRecipe.id]: firstRepo.appId }));
        repoRowRefs.current[0]?.focus();
      }
    } else if (e.key === 'End') {
      e.preventDefault();
      const lastIdx = total - 1;
      const lastRepo = activeRecipe.repos[lastIdx];
      if (lastRepo) {
        setPreviewAppByRecipe((prev) => ({ ...prev, [activeRecipe.id]: lastRepo.appId }));
        repoRowRefs.current[lastIdx]?.focus();
      }
    }
  };

  const totalOpenCount = activeRecipe.repos.filter((r) => r.status === 'pr-open').length;
  const totalMergedCount = activeRecipe.repos.filter((r) => r.status === 'merged').length;

  const diffTimelineEdits = useMemo<DiffEdit[]>(() => {
    const fileBase = activeRecipe.targetFile.split('/').pop() ?? activeRecipe.targetFile;
    return activeRecipe.repos.map((repo, idx) => ({
      at: (idx + 1) * 14,
      file: `${repo.repoName}/${fileBase}`,
      added: Math.max(1, repo.additions),
      removed: repo.deletions,
      diff: repo.diffLines
        .filter((l) => l.type !== 'hunk')
        .slice(0, 6)
        .map((l) => ({
          kind: l.type === 'add' ? 'add' : l.type === 'del' ? 'del' : 'ctx',
          text: l.content,
        })),
    }));
  }, [activeRecipe]);

  return (
    <section className="marlow-page" aria-label="Deterministic Batch Pull Requests">
      {/* Marlow Breadcrumbs */}
      <div className="marlow-crumbs">
        <Link to="/">Workspace</Link>
        <span className="marlow-crumbs-sep">›</span>
        <span>Batch PRs</span>
        <span className="marlow-crumbs-sep">›</span>
        <span className="marlow-crumbs-cur">{activeRecipe.name}</span>
      </div>

      {/* Marlow Title + Primary CTA Row */}
      <div className="marlow-title-row">
        <h1 className="marlow-h1">
          <span>Batch PR Campaign:</span>
          <span className="marlow-h1-scope">{activeRecipe.name}</span>
        </h1>

        <div className="marlow-actions">
          <button
            type="button"
            disabled={eligibleCheckedIds.length === 0 || isBusy}
            aria-busy={isBusy || undefined}
            onClick={handleOpenBatchPrs}
            className="btn-primary"
          >
            {isBusy && busyOpeningCount !== null ? (
              <ShimmerText duration={0.9}>
                Opening {busyOpeningCount} PR{busyOpeningCount === 1 ? '' : 's'}…
              </ShimmerText>
            ) : readyRepos.length === 0 ? (
              <>
                <CheckCircle size={15} weight="fill" />
                <span>All PRs Open</span>
              </>
            ) : eligibleCheckedIds.length === 0 ? (
              <>
                <GitPullRequest size={15} weight="bold" />
                <span>Select Repos</span>
              </>
            ) : (
              <>
                <GitPullRequest size={15} weight="bold" />
                <span className="tabular-nums">
                  Open <NumberTicker value={eligibleCheckedIds.length} duration={200} /> Batch PR
                  {eligibleCheckedIds.length === 1 ? '' : 's'}
                </span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Marlow Metadata Strip */}
      <div className="marlow-meta">
        <span className="marlow-meta-strong">{activeRecipe.wpRef}</span>
        <span>Target File: {activeRecipe.targetFile}</span>
        <span>agent-kit: v{activeRecipe.agentKitVersion}</span>
        <span>
          PRs: <NumberTicker value={totalOpenCount} duration={200} /> open ·{' '}
          <NumberTicker value={totalMergedCount} duration={200} /> merged
        </span>
        <MultiStateBadge
          state={isBusy ? 'processing' : syncBadgeState}
          labels={{
            idle: 'Dry-run ready',
            processing: 'Syncing run…',
            success: 'Run persisted',
            error: 'Local dry-run',
          }}
        />
      </div>

      {/* Marlow Underline Recipe Tabs (gliding spring indicator) */}
      <div className="mt-4">
        <SegmentedControl<typeof activeRecipe.id>
          variant="underline"
          kind="tabs"
          size="md"
          value={activeRecipe.id}
          onChange={setActiveRecipeId}
          aria-label="Deterministic recipes"
          options={recipes.map((recipe): SegmentOption<typeof activeRecipe.id> => {
            const readyCount = recipe.repos.filter((r) => r.status === 'ready').length;
            const openCount = recipe.repos.filter((r) => r.status === 'pr-open').length;
            return {
              value: recipe.id,
              label: <span className="font-mono text-[13.5px]">{recipe.name}</span>,
              count: readyCount > 0 ? readyCount : `${openCount} open`,
            };
          })}
        />
      </div>

      {/* Crisp Marlow Card Hosting Target Repos + Unified Diff Viewer */}
      <div className="marlow-card mt-4 grid flex-1 grid-cols-1 xl:grid-cols-[316px_minmax(0,1fr)]">
        {/* LEFT PANE: Recipe Summary + Checkable Target Repos */}
        <aside
          className="flex flex-col min-h-0 overflow-y-auto border-b xl:border-b-0 xl:border-r"
          style={{
            borderColor: 'var(--border-hairline)',
            background: 'var(--bg-surface)',
          }}
        >
          <div
            className="px-4 py-3 text-[12.5px] leading-[1.45]"
            style={{
              borderBottom: '1px solid var(--border-hairline)',
              background: 'var(--bg-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            {activeRecipe.summary}
          </div>

          <div
            className="flex items-center justify-between gap-2 px-4 py-2 shrink-0"
            style={{
              borderBottom: '1px solid var(--border-hairline)',
              background: 'var(--bg-surface)',
            }}
          >
            <span
              className="text-[12px] font-semibold tabular-nums"
              style={{ color: 'var(--text-tertiary)' }}
            >
              Repositories (<NumberTicker value={eligibleCheckedIds.length} duration={200} />/
              {activeRecipe.repos.length})
            </span>

            <div className="flex items-center gap-1 text-[12px]">
              <button
                type="button"
                onClick={handleSelectAll}
                disabled={readyRepos.length === 0 || isBusy}
                className="chip h-6 rounded-[5px] px-2 font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                style={{ color: 'var(--accent-text)' }}
              >
                All
              </button>
              <button
                type="button"
                onClick={handleSelectNone}
                disabled={eligibleCheckedIds.length === 0 || isBusy}
                className="chip h-6 rounded-[5px] px-2 font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Clear
              </button>
            </div>
          </div>

          <div role="group" aria-label="Target repositories" className="flex-1">
            {activeRecipe.repos.map((repo, idx) => {
              const isChecked = eligibleCheckedIds.includes(repo.appId);
              const isPreviewed = repo.appId === previewRepo.appId;
              const isReady = repo.status === 'ready';
              const badgeKey = `${repo.status}-${repo.prNumber ?? 'diff'}`;

              return (
                <div
                  key={repo.appId}
                  data-selected={isPreviewed || undefined}
                  className="row-item flex items-center gap-2.5 px-4 py-3 text-[13px]"
                  style={{
                    borderBottom: '1px solid var(--border-hairline)',
                  }}
                >
                  <CheckboxField
                    checked={isChecked}
                    disabled={!isReady || isBusy}
                    ariaLabel={`Select ${repo.appId} ${repo.repoName} for batch PR`}
                    onCheckedChange={() => handleToggleRepo(repo.appId)}
                    className="shrink-0"
                  />

                  <button
                    type="button"
                    ref={(el) => {
                      repoRowRefs.current[idx] = el;
                    }}
                    aria-current={isPreviewed ? 'true' : undefined}
                    aria-label={`Preview diff for ${repo.appId} ${repo.repoName}`}
                    onClick={() =>
                      setPreviewAppByRecipe((prev) => ({
                        ...prev,
                        [activeRecipe.id]: repo.appId,
                      }))
                    }
                    onKeyDown={(e) => handleRepoRowKeyDown(e, idx)}
                    className="flex flex-1 min-w-0 items-center justify-between gap-2 text-left bg-transparent border-0 p-0 cursor-pointer"
                  >
                    <span className="min-w-0 truncate">
                      <span
                        className="tabular-nums mr-1.5 font-mono"
                        style={{
                          color: 'var(--text-primary)',
                          fontWeight: isPreviewed ? 600 : 500,
                        }}
                      >
                        {repo.appId}
                      </span>
                      <span style={{ color: 'var(--text-secondary)' }}>{repo.repoName}</span>
                    </span>

                    <span className="shrink-0 flex items-center gap-1.5">
                      <BlurCrossfade id={badgeKey} as="span" duration={180} blur={2} morph="none">
                        {repo.status === 'pr-open' && repo.prNumber ? (
                          <span
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[5px] text-[11px] font-mono tabular-nums"
                            style={{
                              background: 'var(--accent-soft)',
                              color: 'var(--accent-text)',
                              border: '1px solid var(--accent-border)',
                            }}
                          >
                            <GitPullRequest size={11} />#{repo.prNumber}
                          </span>
                        ) : repo.status === 'merged' && repo.prNumber ? (
                          <span
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[5px] text-[11px] font-medium tabular-nums"
                            style={{
                              background: 'var(--emerald-soft)',
                              color: 'var(--emerald-text)',
                              border: '1px solid var(--signal-ok-line)',
                            }}
                          >
                            <span className="font-mono">#{repo.prNumber}</span> Merged
                          </span>
                        ) : (
                          <span className="text-[11.5px] font-mono tabular-nums">
                            <span style={{ color: 'var(--emerald-text)' }}>+{repo.additions}</span>{' '}
                            <span style={{ color: 'var(--rose-text)' }}>-{repo.deletions}</span>
                          </span>
                        )}
                      </BlurCrossfade>
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        </aside>

        {/* RIGHT PANE: Unified Diff Viewer */}
        <div
          className="flex flex-col min-h-0 overflow-hidden"
          style={{ background: 'var(--bg-surface)' }}
        >
          {/* Diff Header */}
          <div
            className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 shrink-0"
            style={{
              borderBottom: '1px solid var(--border-hairline)',
              background: 'var(--bg-subtle)',
            }}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="shrink-0 inline-flex" style={{ color: 'var(--text-secondary)' }}>
                <FileCode size={16} />
              </span>
              <span
                className="text-[12.5px] font-semibold truncate font-mono"
                title={activeRecipe.targetFile}
                style={{ color: 'var(--text-primary)' }}
              >
                {activeRecipe.targetFile}
              </span>
              <span style={{ color: 'var(--text-tertiary)' }}>·</span>
              <div className="flex items-center gap-1.5 shrink-0">
                <span
                  className="text-[12px] whitespace-nowrap"
                  style={{ color: 'var(--text-tertiary)' }}
                >
                  Preview:
                </span>
                <SelectField<string>
                  ariaLabel="Preview repository diff"
                  size="sm"
                  mono
                  value={previewRepo.appId}
                  options={repoSelectOptions}
                  onChange={(nextAppId) =>
                    setPreviewAppByRecipe((prev) => ({
                      ...prev,
                      [activeRecipe.id]: nextAppId,
                    }))
                  }
                  triggerClassName="max-w-[310px]"
                />
              </div>
            </div>

            <span
              className="inline-flex items-center gap-1.5 text-[11.5px] font-mono px-2.5 py-1 rounded-[5px]"
              style={{
                color: 'var(--text-secondary)',
                background: 'var(--bg-surface)',
                border: '1px solid var(--border-hairline)',
              }}
            >
              <GitBranch size={12} />
              {previewRepo.branchName}
            </span>
          </div>

          {/* Interactive Diff Timeline (edit-by-edit line addition/removal chart across target repos) */}
          <div
            className="px-4 py-3 shrink-0"
            style={{
              borderBottom: '1px solid var(--border-hairline)',
              background: 'var(--bg-subtle)',
            }}
          >
            <DiffTimeline
              agent={{ id: activeRecipe.id, name: `agent-kit v${activeRecipe.agentKitVersion}` }}
              context={`${activeRecipe.name} · ${activeRecipe.repos.length} repos`}
              edits={diffTimelineEdits}
              live={isBusy}
              maxRows={5}
            />
          </div>

          {/* Confirmation / PR Tracking Bar */}
        <AnimatePresence initial={false}>
          {lastBatchResult && lastBatchResult.records.length > 0 && (
            <motion.div
              key={`${lastBatchResult.recipeName}-${lastBatchResult.records[0]?.prNumber ?? 0}`}
              initial={prefersReducedMotion ? { opacity: 1 } : { height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
              transition={
                prefersReducedMotion ? { duration: 0 } : { duration: 0.16, ease: EASE_CALM }
              }
              style={{ overflow: 'clip' }}
              className="shrink-0"
            >
              <div
                className="flex items-center justify-between gap-3 px-4 py-2 text-[12px]"
                style={{
                  background: 'var(--emerald-soft)',
                  borderBottom: '1px solid var(--signal-ok-line)',
                  color: 'var(--emerald-text)',
                }}
              >
                <div className="flex items-center gap-2 min-w-0 flex-wrap">
                  <span className="shrink-0 inline-flex">
                    <CheckCircle size={15} weight="fill" />
                  </span>
                  <span className="font-medium">
                    Opened {lastBatchResult.records.length} Batch PR
                    {lastBatchResult.records.length === 1 ? '' : 's'} for{' '}
                    <span className="font-mono">{lastBatchResult.recipeName}</span>:
                  </span>
                  <span className="tabular-nums truncate font-mono">
                    {lastBatchResult.records.map((r) => `#${r.prNumber} (${r.appId})`).join(' · ')}
                  </span>
                </div>
                <button
                  type="button"
                  aria-label="Dismiss confirmation"
                  onClick={() => setLastBatchResult(null)}
                  className="btn-ghost h-6 w-6 p-0 border-0 shrink-0"
                  style={{ color: 'var(--emerald-text)' }}
                >
                  <X size={13} />
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Unified Diff Body — WCAG AA hue-tinted gutter ink */}
        <div className="flex-1 overflow-auto py-3 text-[12px] leading-[1.65] font-mono">
          <BlurCrossfade
            id={`${activeRecipe.id}:${previewRepo.appId}`}
            duration={140}
            blur={2}
            morph="none"
          >
            {previewRepo.diffLines.map((line, idx) => {
              if (line.type === 'hunk') {
                return (
                  <div
                    key={idx}
                    className="px-4 py-1 mb-1 text-[11px]"
                    style={{
                      background: 'var(--accent-soft)',
                      color: 'var(--accent-text)',
                    }}
                  >
                    {line.content}
                  </div>
                );
              }

              const isAdd = line.type === 'add';
              const isDel = line.type === 'del';

              const rowBg = isAdd
                ? 'var(--diff-add-bg)'
                : isDel
                  ? 'var(--diff-del-bg)'
                  : 'transparent';
              const rowColor = isAdd
                ? 'var(--diff-add-text)'
                : isDel
                  ? 'var(--diff-del-text)'
                  : 'var(--text-secondary)';
              const gutterBg = isAdd
                ? 'var(--diff-add-gutter)'
                : isDel
                  ? 'var(--diff-del-gutter)'
                  : 'transparent';
              const gutterInk = isAdd
                ? 'var(--diff-add-gutter-ink)'
                : isDel
                  ? 'var(--diff-del-gutter-ink)'
                  : 'var(--text-tertiary)';
              const sign = isAdd ? '+' : isDel ? '-' : ' ';

              return (
                <div
                  key={idx}
                  className="grid pr-4"
                  style={{
                    gridTemplateColumns: '42px 42px 22px 1fr',
                    background: rowBg,
                    color: rowColor,
                  }}
                >
                  <span
                    className="text-right pr-2.5 select-none tabular-nums"
                    style={{
                      background: gutterBg,
                      color: gutterInk,
                    }}
                  >
                    {line.oldLine ?? ''}
                  </span>
                  <span
                    className="text-right pr-2.5 select-none tabular-nums"
                    style={{
                      background: gutterBg,
                      color: gutterInk,
                    }}
                  >
                    {line.newLine ?? ''}
                  </span>
                  <span className="text-center select-none">{sign}</span>
                  <span className="whitespace-pre">{line.content}</span>
                </div>
              );
            })}
          </BlurCrossfade>
        </div>

        {/* Bottom Safety & Tracking Strip */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-[11.5px] shrink-0"
          style={{
            borderTop: '1px solid var(--border-hairline)',
            background: 'var(--bg-subtle)',
            color: 'var(--text-secondary)',
          }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <ShieldCheck size={14} color="var(--emerald)" />
            <span className="truncate">
              Deterministic template only (<span className="font-mono">{activeRecipe.wpRef}</span>)
              · Never pushes directly to default branch
            </span>
          </div>
          <div
            className="flex items-center gap-2 font-mono tabular-nums"
            style={{ color: 'var(--text-tertiary)' }}
          >
            <span>{previewRepo.ghePath}</span>
            <span>·</span>
            <span>
              <NumberTicker value={totalOpenCount} duration={200} /> open /{' '}
              <NumberTicker value={totalMergedCount} duration={200} /> merged
            </span>
          </div>
        </div>
        </div>
      </div>
    </section>
  );
}

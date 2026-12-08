import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import {
  ArrowRight,
  CaretRight,
  ChartBar,
  CheckCircle,
  FileCode,
  GitBranch,
  GitPullRequest,
  LockSimple,
  ShieldCheck,
} from '@phosphor-icons/react';
import { CheckboxField } from '../components/ui/Primitives';
import { BlurCrossfade } from '../components/uipros/blur-crossfade';
import { DiffTimeline, type DiffEdit } from '../components/uipros/diff-timeline-clean';
import { MultiStateBadge } from '../components/uipros/multi-state-badge';
import { NumberTicker } from '../components/uipros/number-ticker';
import { SegmentedControl, type SegmentOption } from '../components/uipros/segmented-control-clean';
import { ShimmerText } from '../components/uipros/shimmer-loader';
import { Loading, Skeleton } from '../components/uipros/skeleton-clean';

import { type BatchTargetRepo } from '../data/executionData';
import { useFactory } from '../data/store';
import { factoryQueryKeys, postBatchPrRun } from '../lib/factoryApi';

export function BatchPRsPage() {
  const search = useSearch({ from: '/batch-prs' });
  const navigate = useNavigate({ from: '/batch-prs' });
  const queryClient = useQueryClient();
  const {
    batchRecipes: recipes,
    onboardingApps,
    decisionQueue,
    recordBatchPrDryRun,
    activeBatchRecipeId: activeRecipeId,
    setActiveBatchRecipeId: setActiveRecipeId,
    checkedBatchReposByRecipe: checkedByRecipe,
    setCheckedBatchReposByRecipe: setCheckedByRecipe,
    previewBatchAppByRecipe: previewAppByRecipe,
    setPreviewBatchAppByRecipe: setPreviewAppByRecipe,

    pushToast,
  } = useFactory();
  const [expandedByRecipe, setExpandedByRecipe] = useState<Record<string, boolean>>({});
  const repoRowRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const batchPreview = useMutation({
    mutationFn: async ({ recipeId, appIds }: { recipeId: string; appIds: string[] }) => {
      await recordBatchPrDryRun(recipeId, appIds);
      return postBatchPrRun({ recipeId, repos: appIds, mode: 'dry-run', prUrls: [] });
    },
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: factoryQueryKeys.batchPrRuns });
      pushToast(
        'success',
        `Batch PR run synced · ${created.recipeId}`,
        `${created.repos.length} repo${created.repos.length === 1 ? '' : 's'} persisted to factory-server`,
      );
    },
    onError: (_err, variables) => {
      pushToast(
        'info',
        'Batch preview sync unavailable',
        `${variables.recipeId} · Check local preview timestamps`,
      );
    },
  });

  const activeRecipe =
    recipes.find((r) => r.id === (search.recipe ?? activeRecipeId)) ?? recipes[0];
  const previewRepo =
    activeRecipe?.repos.find(
      (r) => r.appId === (search.repo ?? previewAppByRecipe[activeRecipe.id]),
    ) ?? activeRecipe?.repos[0];
  const recipeId = activeRecipe?.id;
  const repoId = previewRepo?.appId;
  useEffect(() => {
    if (!recipeId || !repoId) return;
    if (activeRecipeId !== recipeId) setActiveRecipeId(recipeId);
    if (previewAppByRecipe[recipeId] !== repoId)
      setPreviewAppByRecipe((prev) => ({ ...prev, [recipeId]: repoId }));
    if (search.recipe !== recipeId || search.repo !== repoId) {
      void navigate({
        search: (prev) => ({ ...prev, recipe: recipeId, repo: repoId }),
        replace: true,
      });
    }
  }, [
    recipeId,
    repoId,
    activeRecipeId,
    previewAppByRecipe,
    setActiveRecipeId,
    setPreviewAppByRecipe,
    search.recipe,
    search.repo,
    navigate,
  ]);
  const selectRepo = (repo: string) =>
    void navigate({ search: (prev) => ({ ...prev, recipe: recipeId, repo }), replace: true });

  const diffTimelineEdits = useMemo<DiffEdit[]>(() => {
    if (!activeRecipe) return [];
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

  if (!activeRecipe || !previewRepo) return null;

  const blockedReasons = (repo: BatchTargetRepo) => {
    const reasons: string[] = [];
    const app = onboardingApps.find((a) => a.id === repo.appId);
    if (!app) reasons.push('Onboarding record unavailable');
    else if (app.steps.some((step) => step.status !== 'completed'))
      reasons.push('Onboarding incomplete');
    for (const gate of decisionQueue.filter(
      (d) => d.unitId === repo.appId && d.status !== 'APPROVED',
    )) {
      reasons.push(
        `${gate.severity.toLowerCase()} risk · ${gate.title} (${gate.status.toLowerCase()})`,
      );
    }
    return reasons.join(' · ');
  };
  const readyRepos = activeRecipe.repos.filter(
    (repo) => repo.status === 'ready' && !blockedReasons(repo),
  );
  const checkedIds = checkedByRecipe[activeRecipe.id] ?? [];
  const eligibleCheckedIds = readyRepos
    .filter((r) => checkedIds.includes(r.appId))
    .map((r) => r.appId);
  const isBusy = batchPreview.isPending && batchPreview.variables.recipeId === recipeId;
  const timelineExpanded =
    expandedByRecipe[activeRecipe.id] ?? activeRecipe.repos.some((r) => !!r.lastDryRunAt);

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

  const handlePreview = () => {
    if (batchPreview.isPending || !eligibleCheckedIds.length) return;
    setExpandedByRecipe((prev) => ({ ...prev, [activeRecipe.id]: true }));
    batchPreview.mutate({ recipeId: activeRecipe.id, appIds: eligibleCheckedIds });
  };

  const handleRepoRowKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    const total = activeRecipe.repos.length;
    if (total === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const nextIdx = (idx + 1) % total;
      const nextRepo = activeRecipe.repos[nextIdx];
      if (nextRepo) {
        selectRepo(nextRepo.appId);
        repoRowRefs.current[nextIdx]?.focus();
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prevIdx = (idx - 1 + total) % total;
      const prevRepo = activeRecipe.repos[prevIdx];
      if (prevRepo) {
        selectRepo(prevRepo.appId);
        repoRowRefs.current[prevIdx]?.focus();
      }
    } else if (e.key === 'Home') {
      e.preventDefault();
      const firstRepo = activeRecipe.repos[0];
      if (firstRepo) {
        selectRepo(firstRepo.appId);
        repoRowRefs.current[0]?.focus();
      }
    } else if (e.key === 'End') {
      e.preventDefault();
      const lastIdx = total - 1;
      const lastRepo = activeRecipe.repos[lastIdx];
      if (lastRepo) {
        selectRepo(lastRepo.appId);
        repoRowRefs.current[lastIdx]?.focus();
      }
    }
  };

  const totalOpenCount = activeRecipe.repos.filter((r) => r.status === 'pr-open').length;
  const totalMergedCount = activeRecipe.repos.filter((r) => r.status === 'merged').length;

  return (
    <section className="field-page" aria-label="Deterministic Batch Pull Requests">
      {/* Flush Architectural Header Band */}
      <header className="field-header-band">
        <div className="min-w-0">
          <h1 className="field-h1">
            <span>Batch PR Campaign</span>
            <span className="field-h1-sub font-mono text-[20px]">{activeRecipe.name}</span>
          </h1>
          <p className="field-lead font-mono text-[12px]">
            {activeRecipe.wpRef} · {activeRecipe.targetFile} · agent-kit v
            {activeRecipe.agentKitVersion}
          </p>
        </div>

        <div className="field-actions">
          <div className="field-oled" aria-label="Pull request counts">
            <span className="tabular-nums">
              <NumberTicker value={totalOpenCount} duration={200} /> OPEN
            </span>
            <span style={{ opacity: 0.35 }}>/</span>
            <span className="tabular-nums" style={{ color: 'var(--oled-emerald)' }}>
              <NumberTicker value={totalMergedCount} duration={200} /> MERGED
            </span>
          </div>

          <MultiStateBadge
            state={
              batchPreview.variables?.recipeId !== recipeId
                ? 'idle'
                : isBusy
                  ? 'processing'
                  : batchPreview.isSuccess
                    ? 'success'
                    : batchPreview.isError
                      ? 'error'
                      : 'idle'
            }
            labels={{
              idle: 'Dry-run ready',
              processing: 'Syncing run…',
              success: 'Run persisted',
              error: 'Local dry-run',
            }}
          />

          <button
            type="button"
            disabled={eligibleCheckedIds.length === 0 || batchPreview.isPending}
            aria-busy={isBusy || undefined}
            onClick={handlePreview}
            className="btn-primary"
          >
            {isBusy ? (
              <ShimmerText duration={0.9}>Recording preview…</ShimmerText>
            ) : readyRepos.length === 0 ? (
              <>
                <CheckCircle size={15} weight="fill" />
                <span>No eligible repos</span>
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
                  Preview {eligibleCheckedIds.length} Batch PR
                  {eligibleCheckedIds.length === 1 ? '' : 's'} (Dry-Run)
                </span>
              </>
            )}
          </button>
        </div>
      </header>

      {/* Flush Recipe Tabs Sub-Bar */}
      <div className="field-subbar">
        <div className="overflow-x-auto min-w-0">
          <SegmentedControl<typeof activeRecipe.id>
            variant="underline"
            kind="tabs"
            size="md"
            value={activeRecipe.id}
            onChange={(recipe) =>
              void navigate({
                search: (prev) => ({ ...prev, recipe, repo: previewAppByRecipe[recipe] }),
                replace: true,
              })
            }
            aria-label="Deterministic recipes"
            options={recipes.map((recipe): SegmentOption<typeof activeRecipe.id> => {
              const readyCount = recipe.repos.filter(
                (r) => r.status === 'ready' && !blockedReasons(r),
              ).length;
              const openCount = recipe.repos.filter((r) => r.status === 'pr-open').length;
              return {
                value: recipe.id,
                label: <span className="font-mono text-[13px]">{recipe.name}</span>,
                count: readyCount > 0 ? readyCount : `${openCount} open`,
              };
            })}
          />
        </div>

        <span
          className="hidden lg:inline text-[12px] truncate max-w-[460px]"
          style={{ color: 'var(--text-secondary)' }}
        >
          {activeRecipe.summary}
        </span>
      </div>

      {/* Edge-to-Edge Target Repos + Unified Diff Workbench */}
      <div className="grid flex-1 min-h-0 grid-cols-1 lg:grid-cols-[332px_minmax(0,1fr)]">
        {/* LEFT PANE: Recipe Summary + Checkable Target Repos */}
        <aside
          className="flex flex-col min-h-0 overflow-y-auto max-h-[300px] lg:max-h-none border-b lg:border-b-0 lg:border-r"
          style={{
            borderColor: 'var(--border-hairline)',
            background: 'var(--bg-surface)',
          }}
        >
          <div
            className="lg:hidden px-5 py-3 text-[12.5px] leading-[1.45]"
            style={{
              borderBottom: '1px solid var(--border-hairline)',
              background: 'var(--bg-paper)',
              color: 'var(--text-secondary)',
            }}
          >
            {activeRecipe.summary}
          </div>

          <div
            className="flex items-center justify-between gap-2 px-5 py-2.5 shrink-0"
            style={{
              borderBottom: '1px solid var(--border-hairline)',
              background: 'var(--bg-paper)',
            }}
          >
            <span
              className="text-[12px] font-medium tabular-nums"
              style={{ color: 'var(--text-secondary)' }}
            >
              Repositories (<NumberTicker value={eligibleCheckedIds.length} duration={200} />/
              {activeRecipe.repos.length})
            </span>

            <div className="flex items-center gap-1 text-[12px]">
              <button
                type="button"
                onClick={handleSelectAll}
                disabled={readyRepos.length === 0 || isBusy}
                className="chip h-6 rounded-[2px] px-2 font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                style={{ color: 'var(--accent-text)' }}
              >
                All
              </button>
              <button
                type="button"
                onClick={handleSelectNone}
                disabled={eligibleCheckedIds.length === 0 || isBusy}
                className="chip h-6 rounded-[2px] px-2 font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Clear
              </button>
            </div>
          </div>

          <div role="group" aria-label="Target repositories" className="flex-1">
            {activeRecipe.repos.map((repo, idx) => {
              const isChecked = eligibleCheckedIds.includes(repo.appId);
              const isPreviewed = repo.appId === previewRepo.appId;
              const reason = repo.status === 'ready' ? blockedReasons(repo) : '';
              const isReady = repo.status === 'ready' && !reason;
              const isMerged = repo.status === 'merged';
              const badgeKey = `${repo.status}-${repo.prNumber ?? 'diff'}`;

              return (
                <div
                  title={reason || undefined}
                  key={repo.appId}
                  data-selected={isPreviewed || undefined}
                  className="row-item flex items-center gap-2.5 px-5 py-3 text-[13px]"
                  style={{
                    borderBottom: '1px solid var(--border-hairline)',
                    opacity: isMerged && !isPreviewed ? 0.72 : 1,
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
                    onClick={() => selectRepo(repo.appId)}
                    onKeyDown={(e) => handleRepoRowKeyDown(e, idx)}
                    className="flex flex-1 min-w-0 items-center justify-between gap-2 text-left bg-transparent border-0 p-0 cursor-pointer"
                  >
                    <span className="min-w-0 truncate">
                      <span
                        className="tabular-nums mr-1.5 font-mono text-[12.5px]"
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
                      {isBusy && isChecked && isReady ? (
                        <Skeleton width={56} height={18} radius={2} />
                      ) : (
                        <BlurCrossfade id={badgeKey} as="span" duration={180} blur={2} morph="none">
                          {reason ? (
                            <span className="text-xs">Blocked</span>
                          ) : repo.status === 'pr-open' && repo.prNumber ? (
                            <span
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[2px] text-[11px] font-mono tabular-nums"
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
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[2px] text-[11px] font-medium tabular-nums"
                              style={{
                                background: 'var(--bg-subtle)',
                                color: 'var(--emerald-text)',
                                border: '1px solid var(--border-hairline)',
                              }}
                            >
                              <span className="font-mono">#{repo.prNumber}</span> Merged
                            </span>
                          ) : (
                            <span className="text-[11.5px] font-mono tabular-nums">
                              <span style={{ color: 'var(--emerald-text)' }}>
                                +{repo.additions}
                              </span>{' '}
                              <span style={{ color: 'var(--rose-text)' }}>-{repo.deletions}</span>
                            </span>
                          )}
                        </BlurCrossfade>
                      )}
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
            className="flex flex-wrap items-center justify-between gap-3 px-6 py-3 shrink-0"
            style={{
              borderBottom: '1px solid var(--border-hairline)',
              background: 'var(--bg-paper)',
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
              <span className="text-xs">{previewRepo.appId}</span>
            </div>

            <span
              className="inline-flex items-center gap-1.5 text-[11.5px] font-mono px-2.5 py-1 rounded-[2px]"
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

          {previewRepo.status === 'ready' && blockedReasons(previewRepo) && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 px-6 py-2.5 text-[12.5px] shrink-0"
              style={{
                background: 'var(--rose-soft)',
                borderBottom: '1px solid var(--signal-danger-line)',
                color: 'var(--rose-text)',
              }}
            >
              <div className="flex items-center gap-2 min-w-0">
                <LockSimple size={14} weight="bold" className="shrink-0" />
                <span className="font-semibold shrink-0">Blocked</span>
                <span className="truncate">{blockedReasons(previewRepo)}</span>
              </div>
              <Link
                to="/signoff"
                className="inline-flex shrink-0 items-center gap-1 font-semibold text-[12px] no-underline hover:underline"
                style={{ color: 'var(--rose-text)' }}
              >
                <span>Resolve in Sign-Off</span>
                <ArrowRight size={12} weight="bold" />
              </Link>
            </div>
          )}
          {previewRepo.lastDryRunAt && (
            <div
              className="flex items-center gap-2 px-6 py-2 text-[12px] shrink-0"
              style={{
                background: 'var(--emerald-soft)',
                borderBottom: '1px solid var(--signal-ok-line)',
                color: 'var(--emerald-text)',
              }}
            >
              <CheckCircle size={14} weight="fill" className="shrink-0" />
              <span className="font-medium">Dry-run preview recorded</span>
              <span aria-hidden="true">·</span>
              <time dateTime={previewRepo.lastDryRunAt} className="font-mono-tabular">
                {new Date(previewRepo.lastDryRunAt).toLocaleString()}
              </time>
            </div>
          )}
          {/* Flush Hairline Diff Timeline Accordion */}
          <div
            className="field-diff-timeline shrink-0"
            style={{
              borderBottom: '1px solid var(--border-hairline)',
              background: 'var(--bg-paper)',
            }}
          >
            <button
              type="button"
              aria-expanded={timelineExpanded}
              className="flex w-full items-center justify-between gap-3 px-6 py-2.5 text-left cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
              onClick={() =>
                setExpandedByRecipe((prev) => ({ ...prev, [activeRecipe.id]: !timelineExpanded }))
              }
            >
              <div className="flex items-center gap-2 text-[12.5px] min-w-0">
                <CaretRight
                  size={13}
                  weight="bold"
                  className="shrink-0 transition-transform duration-150"
                  style={{
                    color: 'var(--text-tertiary)',
                    transform: timelineExpanded ? 'rotate(90deg)' : 'rotate(0deg)',
                  }}
                />
                <ChartBar size={14} weight="duotone" style={{ color: 'var(--accent-text)' }} />
                <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                  Recipe Diff Timeline
                </span>
                <span className="font-mono-tabular text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
                  {activeRecipe.repos.length} repos · {readyRepos.length} eligible ·{' '}
                  {activeRecipe.repos.filter((r) => r.status === 'ready' && Boolean(blockedReasons(r))).length}{' '}
                  blocked
                </span>
              </div>
              <span
                className="shrink-0 text-[11.5px] font-medium"
                style={{ color: 'var(--accent-text)' }}
              >
                {timelineExpanded ? 'Collapse' : 'Expand'}
              </span>
            </button>
            {timelineExpanded && (
              <div className="px-6 pb-3 pt-1">
                <DiffTimeline
                  agent={{ id: activeRecipe.id, name: `agent-kit v${activeRecipe.agentKitVersion}` }}
                  context={`${activeRecipe.name} · ${activeRecipe.repos.length} repos`}
                  edits={diffTimelineEdits}
                  live={isBusy}
                  maxRows={3}
                />
              </div>
            )}
          </div>

          {/* Unified Diff Body — WCAG AA hue-tinted gutter ink */}
          <div className="flex-1 overflow-auto py-3 text-[12px] leading-[1.68] font-mono">
            {isBusy ? (
              <Loading label="Loading unified diff preview" className="px-6 py-2 space-y-2.5">
                <Skeleton width={260} height={16} radius={2} />
                {[58, 72, 84, 66, 48, 78, 62, 70, 52, 68].map((w, idx) => (
                  <div key={idx} className="flex items-center gap-4">
                    <Skeleton width={28} height={11} radius={2} />
                    <Skeleton width={28} height={11} radius={2} />
                    <Skeleton width={`${w}%`} height={12} radius={2} />
                  </div>
                ))}
              </Loading>
            ) : (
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
                        className="px-6 py-1 mb-1 text-[11.5px]"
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
                      className="grid pr-6"
                      style={{
                        gridTemplateColumns: '48px 48px 24px 1fr',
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
            )}
          </div>

          {/* Bottom Safety & Tracking Strip */}
          <div
            className="flex flex-wrap items-center justify-between gap-2 px-6 py-2.5 text-[11.5px] shrink-0"
            style={{
              borderTop: '1px solid var(--border-hairline)',
              background: 'var(--bg-paper)',
              color: 'var(--text-secondary)',
            }}
          >
            <div className="flex items-center gap-2 min-w-0">
              <ShieldCheck size={14} color="var(--emerald)" />
              <span className="truncate">
                Deterministic template only (<span className="font-mono">{activeRecipe.wpRef}</span>
                ) · Never pushes directly to default branch
              </span>
            </div>
            <div
              className="flex items-center gap-2 font-mono tabular-nums"
              style={{ color: 'var(--text-secondary)' }}
            >
              <span>{previewRepo.ghePath}</span>
              <span style={{ color: 'var(--text-tertiary)' }}>·</span>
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

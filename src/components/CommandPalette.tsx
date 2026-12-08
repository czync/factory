import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Cube,
  Database,
  FileCode,
  GitPullRequest,
  Graph,
  Lightning,
  MagnifyingGlass,
  MapTrifold,
  Moon,
  ShieldCheck,
  Stack,
  Sun,
  X,
  type Icon as PhosphorIcon,
} from '@phosphor-icons/react';
import {
  CODEGRAPH_NODES,
  MIGRATION_WAVES,
  ROADMAP_TIMELINE_MONTHS,
  TARGET_CUTOVER_MONTH,
} from '@/data/factoryWorkspaceData';
import type { BatchRecipeId } from '@/data/executionData';
import { useFactory } from '@/data/store';
import { EASE_CALM, SPRING_INDICATOR } from '@/lib/motion';
import type { FactoryTheme } from './AppShell';
import { Kbd } from './ui/Primitives';
import { HighlightMatch } from './uipros/highlight-match';

export interface CommandPaletteProps {
  theme: FactoryTheme;
  onToggleTheme: () => void;
}

type RouteTarget = '/' | '/codegraph' | '/onboarding' | '/batch-prs' | '/signoff';

type CommandAction =
  | { kind: 'route'; to: RouteTarget }
  | { kind: 'wave'; waveId: string }
  | { kind: 'codegraph'; nodeId: string }
  | { kind: 'theme' }
  | { kind: 'inspect'; unitId: string }
  | { kind: 'onboarding'; appId: string }
  | { kind: 'recipe'; recipeId: BatchRecipeId };

type CommandGroup =
  | 'Workspace'
  | 'Applications'
  | 'Waves'
  | 'Recipes'
  | 'Sybase Tables'
  | 'Appearance';

interface CommandItem {
  id: string;
  group: CommandGroup;
  title: string;
  subtitle: string;
  shortcut?: string;
  badge?: string;
  digitKey?: '1' | '2' | '3' | '4' | '5';
  goLetter?: 'r' | 'c' | 'o' | 'b' | 's';
  keywords: string;
  icon: PhosphorIcon;
  featured?: boolean;
  action: CommandAction;
}

const TIMELINE_START_MONTH = ROADMAP_TIMELINE_MONTHS[0]?.month ?? 2;

const PALETTE_FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function paletteFocusable(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(PALETTE_FOCUSABLE)).filter((el) => {
    if (el.getAttribute('aria-hidden') === 'true' || el.tabIndex < 0) return false;
    const style = window.getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden';
  });
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable;
}

export function CommandPalette({ theme, onToggleTheme }: CommandPaletteProps) {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const {
    cmdPaletteOpen,
    setCmdPaletteOpen,
    openInspector,
    closeInspector,
    units,
    onboardingApps,
    batchRecipes,
    setFocusedRoadmapWaveId,
    setSelectedCodeGraphNodeId,
    setSelectedOnboardingAppId,
    setActiveBatchRecipeId,
  } = useFactory();
  const navigate = useNavigate();

  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const lastFocusedRef = useRef<HTMLElement | null>(null);
  const closingRef = useRef(false);
  const openStateRef = useRef(cmdPaletteOpen);
  const queryRef = useRef('');
  const gChordTimerRef = useRef<number | null>(null);
  const gChordPendingRef = useRef(false);

  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const listboxId = useId();

  useEffect(() => {
    openStateRef.current = cmdPaletteOpen;
  }, [cmdPaletteOpen]);

  useEffect(() => {
    queryRef.current = query;
  }, [query]);

  useEffect(() => {
    return () => {
      if (gChordTimerRef.current !== null) {
        window.clearTimeout(gChordTimerRef.current);
      }
    };
  }, []);

  const allCommands = useMemo<CommandItem[]>(() => {
    const workspaceItems: CommandItem[] = [
      {
        id: 'route-roadmap',
        group: 'Workspace',
        title: 'Go to Roadmap',
        subtitle: `M${TIMELINE_START_MONTH}–M${TARGET_CUTOVER_MONTH} Wave timeline & milestones`,
        shortcut: 'mod+1',
        digitKey: '1',
        goLetter: 'r',
        keywords: 'roadmap waves timeline schedule gantt cutover',
        icon: MapTrifold,
        featured: true,
        action: { kind: 'route', to: '/' },
      },
      {
        id: 'route-codegraph',
        group: 'Workspace',
        title: 'Go to CodeGraph',
        subtitle: 'Shared Sybase locks & OpenWiki claims',
        shortcut: 'mod+2',
        digitKey: '2',
        goLetter: 'c',
        keywords: 'codegraph graph openwiki sybase mda dependencies ast',
        icon: Graph,
        featured: true,
        action: { kind: 'route', to: '/codegraph' },
      },
      {
        id: 'route-onboarding',
        group: 'Workspace',
        title: 'Go to Onboarding',
        subtitle: 'Portal autofill & GHE / Harness API',
        shortcut: 'mod+3',
        digitKey: '3',
        goLetter: 'o',
        keywords: 'onboarding autofill playwright cdp sailpoint cyberark harness ghe',
        icon: Lightning,
        featured: true,
        action: { kind: 'route', to: '/onboarding' },
      },
      {
        id: 'route-batch-prs',
        group: 'Workspace',
        title: 'Go to Batch PRs',
        subtitle: 'Deterministic mechanical PR recipes',
        shortcut: 'mod+4',
        digitKey: '4',
        goLetter: 'b',
        keywords: 'batch prs recipes diff harness dockerfile vault',
        icon: GitPullRequest,
        featured: true,
        action: { kind: 'route', to: '/batch-prs' },
      },
      {
        id: 'route-signoff',
        group: 'Workspace',
        title: 'Go to Sign-Off',
        subtitle: 'Standards & Human SME approval gates',
        shortcut: 'mod+5',
        digitKey: '5',
        goLetter: 's',
        keywords: 'signoff standards review sme approval audit ledger',
        icon: ShieldCheck,
        featured: true,
        action: { kind: 'route', to: '/signoff' },
      },
    ];

    const seenAppCodes = new Set<string>();
    const featuredIds = new Set(['APP-012', 'APP-019', 'APP-MOD-01A']);
    const appItems: CommandItem[] = [];

    const onboardById = new Map(onboardingApps.map((app) => [app.id, app]));
    for (const unit of units) {
      seenAppCodes.add(unit.code);
      const onboard =
        onboardById.get(unit.code) ?? onboardById.get(unit.id) ?? onboardById.get(unit.appId);
      const slug = (unit as { slug?: string }).slug;
      const graphName = CODEGRAPH_NODES.find((node) => node.code === unit.code)?.name;
      appItems.push({
        id: `inspect-${unit.id}`,
        group: 'Applications',
        title: `${unit.code} · ${unit.name}`,
        subtitle: `Open App Inspector · ${unit.wave} · ${unit.disposition}`,
        badge: 'Inspect',
        keywords: [
          'app',
          'inspect',
          'drawer',
          unit.id,
          unit.code,
          unit.name,
          unit.wave,
          unit.jiraKey,
          unit.disposition,
          onboard?.name,
          onboard?.derivedParams.gheRepo,
          graphName,
          slug,
        ]
          .filter(Boolean)
          .join(' '),
        icon: Cube,
        featured: featuredIds.has(unit.code),
        action: { kind: 'inspect', unitId: unit.id },
      });
    }

    for (const app of onboardingApps) {
      if (seenAppCodes.has(app.id)) continue;
      seenAppCodes.add(app.id);
      appItems.push({
        id: `onboard-${app.id}`,
        group: 'Applications',
        title: `${app.id} · ${app.name}`,
        subtitle: `Open in Onboarding · ${app.wave} · ${app.track}`,
        badge: 'Onboard',
        keywords: `app onboarding ${app.id} ${app.name} ${app.wave} ${app.derivedParams.gheRepo}`,
        icon: Lightning,
        featured: false,
        action: { kind: 'onboarding', appId: app.id },
      });
    }

    const waveItems: CommandItem[] = MIGRATION_WAVES.map((wave) => ({
      id: `wave-${wave.id}`,
      group: 'Waves',
      title: `${wave.id} · ${wave.title}`,
      subtitle: `${wave.evidenceSummary} · Target ${wave.targetMonthLabel}`,
      badge: `${wave.progress}%`,
      keywords: `wave roadmap ${wave.id} ${wave.title} ${wave.dbLockTables.join(' ')} ${wave.evidenceSummary}`,
      icon: Stack,
      featured: false,
      action: { kind: 'wave', waveId: wave.id },
    }));

    const recipeItems: CommandItem[] = batchRecipes.map((recipe) => ({
      id: `recipe-${recipe.id}`,
      group: 'Recipes',
      title: recipe.name,
      subtitle: `${recipe.targetFile} · ${recipe.summary}`,
      badge: recipe.wpRef,
      keywords: `recipe batch pr ${recipe.id} ${recipe.name} ${recipe.targetFile} ${recipe.summary}`,
      icon: FileCode,
      featured: false,
      action: { kind: 'recipe', recipeId: recipe.id },
    }));

    const sybaseItems: CommandItem[] = CODEGRAPH_NODES.filter(
      (node) => node.kind === 'sybase_table',
    ).map((node) => ({
      id: `sybase-${node.id}`,
      group: 'Sybase Tables',
      title: node.name,
      subtitle: `${node.subtitle} · ${node.runtimeAudit}`,
      badge: node.wave,
      keywords: `sybase table mda lock database ${node.name} ${node.sharedTable} ${node.wave}`,
      icon: Database,
      featured: false,
      action: { kind: 'codegraph', nodeId: node.name },
    }));

    const appearanceItems: CommandItem[] = [
      {
        id: 'toggle-theme',
        group: 'Appearance',
        title:
          theme === 'dark'
            ? 'Switch to Mineral Daylight Theme'
            : 'Switch to Obsidian Dark Theme',
        subtitle: 'Toggle Mineral Light / Obsidian Dark appearance',
        shortcut: 'shift+mod+L',
        keywords: 'theme dark light mineral obsidian appearance color mode',
        icon: theme === 'dark' ? Sun : Moon,
        featured: true,
        action: { kind: 'theme' },
      },
    ];

    return [
      ...workspaceItems,
      ...appItems,
      ...waveItems,
      ...recipeItems,
      ...sybaseItems,
      ...appearanceItems,
    ];
  }, [batchRecipes, onboardingApps, theme, units]);

  const closePalette = useCallback(
    (restoreFocus = true) => {
      closingRef.current = true;
      setQuery('');
      setActiveIndex(0);
      setCmdPaletteOpen(false);
      if (restoreFocus) {
        const prev = lastFocusedRef.current;
        if (prev && typeof prev.focus === 'function' && document.contains(prev)) {
          window.requestAnimationFrame(() => {
            prev.focus();
          });
        }
      }
    },
    [setCmdPaletteOpen],
  );

  const executeItem = useCallback(
    (item: CommandItem) => {
      closePalette(item.action.kind === 'theme');
      switch (item.action.kind) {
        case 'theme':
          onToggleTheme();
          break;
        case 'route':
          closeInspector();
          void navigate({ to: item.action.to });
          break;
        case 'wave':
          closeInspector();
          setFocusedRoadmapWaveId(item.action.waveId);
          void navigate({ to: '/' });
          break;
        case 'codegraph':
          closeInspector();
          setSelectedCodeGraphNodeId(item.action.nodeId);
          void navigate({ to: '/codegraph' });
          break;
        case 'inspect':
          openInspector(item.action.unitId, 'trace');
          break;
        case 'onboarding':
          closeInspector();
          setSelectedOnboardingAppId(item.action.appId);
          void navigate({ to: '/onboarding' });
          break;
        case 'recipe':
          closeInspector();
          setActiveBatchRecipeId(item.action.recipeId);
          void navigate({ to: '/batch-prs' });
          break;
      }
    },
    [
      closeInspector,
      closePalette,
      navigate,
      onToggleTheme,
      openInspector,
      setActiveBatchRecipeId,
      setFocusedRoadmapWaveId,
      setSelectedCodeGraphNodeId,
      setSelectedOnboardingAppId,
    ],
  );

  // Capture focus origin & focus combobox input when opened
  useEffect(() => {
    if (!cmdPaletteOpen) return;
    closingRef.current = false;
    const opener = document.activeElement;
    if (opener instanceof HTMLElement && opener !== inputRef.current) {
      lastFocusedRef.current = opener;
    }
    const id = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(id);
  }, [cmdPaletteOpen]);

  // Global keyboard shortcuts: ⌘K, '/', Escape, ⌘1–⌘5 / ⇧⌘L, and 1–5 / T / G+letter when closed
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      const lower = e.key.toLowerCase();

      if ((e.metaKey || e.ctrlKey) && lower === 'k') {
        e.preventDefault();
        if (openStateRef.current) {
          closePalette(true);
        } else {
          setQuery('');
          setActiveIndex(0);
          setCmdPaletteOpen(true);
        }
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.shiftKey && lower === 'l') {
        const themeCmd = allCommands.find((c) => c.id === 'toggle-theme');
        if (themeCmd) {
          e.preventDefault();
          executeItem(themeCmd);
        }
        return;
      }

      if (openStateRef.current) {
        if (e.metaKey || e.ctrlKey || e.altKey) {
          if (e.key >= '1' && e.key <= '5') {
            const match = allCommands.find((c) => c.digitKey === e.key);
            if (match) {
              e.preventDefault();
              executeItem(match);
              return;
            }
          }
        }

        if (e.key === 'Escape') {
          e.preventDefault();
          if (queryRef.current.length > 0) {
            setQuery('');
            setActiveIndex(0);
          } else {
            closePalette(true);
          }
        }
        return;
      }

      if (isEditableElement(e.target) || e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }

      if (e.key === '/') {
        e.preventDefault();
        setQuery('');
        setActiveIndex(0);
        setCmdPaletteOpen(true);
        return;
      }

      if (gChordPendingRef.current) {
        gChordPendingRef.current = false;
        if (gChordTimerRef.current !== null) {
          window.clearTimeout(gChordTimerRef.current);
          gChordTimerRef.current = null;
        }
        const chordMatch = allCommands.find((c) => c.goLetter === lower);
        if (chordMatch) {
          e.preventDefault();
          executeItem(chordMatch);
          return;
        }
      }

      if (lower === 'g') {
        gChordPendingRef.current = true;
        if (gChordTimerRef.current !== null) {
          window.clearTimeout(gChordTimerRef.current);
        }
        gChordTimerRef.current = window.setTimeout(() => {
          gChordPendingRef.current = false;
          gChordTimerRef.current = null;
        }, 900);
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [allCommands, closePalette, executeItem, setCmdPaletteOpen]);

  const filteredCommands = useMemo(() => {
    const raw = query.trim().toLowerCase();
    if (!raw) {
      return allCommands.filter((item) => item.featured);
    }
    const terms = raw.split(/\s+/).filter(Boolean);
    return allCommands.filter((item) => {
      const haystack =
        `${item.title} ${item.subtitle} ${item.keywords} ${item.group}`.toLowerCase();
      return terms.every((term) => haystack.includes(term));
    });
  }, [allCommands, query]);

  const groupedSections = useMemo(() => {
    const groups: Array<{
      label: CommandGroup;
      items: Array<{ item: CommandItem; flatIdx: number }>;
    }> = [];
    filteredCommands.forEach((item, flatIdx) => {
      const existing = groups.find((g) => g.label === item.group);
      if (existing) {
        existing.items.push({ item, flatIdx });
      } else {
        groups.push({ label: item.group, items: [{ item, flatIdx }] });
      }
    });
    return groups;
  }, [filteredCommands]);

  const clampedIndex =
    filteredCommands.length > 0 ? Math.min(activeIndex, filteredCommands.length - 1) : -1;
  const activeItem = clampedIndex >= 0 ? filteredCommands[clampedIndex] : undefined;

  // Tab / Shift+Tab stay inside the dialog for every result count, including zero.
  useEffect(() => {
    if (!cmdPaletteOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const root = dialogRef.current;
      if (!root) return;
      e.preventDefault();
      e.stopPropagation();
      const focusables = paletteFocusable(root);
      if (focusables.length === 0) {
        inputRef.current?.focus();
        return;
      }
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const inside = active != null && root.contains(active);
      if (inside && active === inputRef.current && groupedSections.length > 1 && !e.shiftKey) {
        const currentGroupIdx = groupedSections.findIndex((group) =>
          group.items.some((entry) => entry.flatIdx === clampedIndex),
        );
        const nextGroup = groupedSections[(currentGroupIdx + 1) % groupedSections.length];
        const firstInNext = nextGroup?.items[0];
        if (firstInNext) {
          setActiveIndex(firstInNext.flatIdx);
          itemRefs.current[firstInNext.flatIdx]?.scrollIntoView({ block: 'nearest' });
        }
        inputRef.current?.focus();
        return;
      }
      const idx = active ? focusables.indexOf(active) : -1;
      const nextIndex = e.shiftKey
        ? idx <= 0
          ? focusables.length - 1
          : idx - 1
        : idx < 0 || idx >= focusables.length - 1
          ? 0
          : idx + 1;
      focusables[nextIndex]?.focus();
    };
    const onFocusIn = (e: FocusEvent) => {
      if (closingRef.current) return;
      const root = dialogRef.current;
      if (!root) return;
      if (e.target instanceof Node && !root.contains(e.target)) {
        inputRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('focusin', onFocusIn);
    };
  }, [clampedIndex, cmdPaletteOpen, groupedSections]);

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const total = filteredCommands.length;

    if (!e.metaKey && !e.ctrlKey && !e.altKey && query.length === 0) {
      if (e.key >= '1' && e.key <= '5') {
        const match = allCommands.find((c) => c.digitKey === e.key);
        if (match) {
          e.preventDefault();
          executeItem(match);
          return;
        }
      }
      if (e.key === 'T' && e.shiftKey) {
        const themeCmd = allCommands.find((c) => c.id === 'toggle-theme');
        if (themeCmd) {
          e.preventDefault();
          executeItem(themeCmd);
          return;
        }
      }
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (query.length > 0) {
        setQuery('');
        setActiveIndex(0);
      } else {
        closePalette(true);
      }
      return;
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      return;
    }

    if (total === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = (clampedIndex + 1) % total;
      setActiveIndex(next);
      itemRefs.current[next]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = (clampedIndex - 1 + total) % total;
      setActiveIndex(prev);
      itemRefs.current[prev]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActiveIndex(0);
      itemRefs.current[0]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'End') {
      e.preventDefault();
      const last = total - 1;
      setActiveIndex(last);
      itemRefs.current[last]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && activeItem) {
      e.preventDefault();
      executeItem(activeItem);
    }
  };

  return (
    <AnimatePresence>
      {cmdPaletteOpen && (
        <motion.div
          key="cmd-backdrop"
          className="cmd-backdrop"
          role="presentation"
          initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0 }}
          transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.12, ease: EASE_CALM }}
          onMouseDown={(e: React.MouseEvent<HTMLDivElement>) => {
            if (e.target === e.currentTarget) {
              closePalette(true);
            }
          }}
        >
          <motion.div
            key="cmd-dialog"
            ref={dialogRef}
            className="cmd-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Command palette"
            initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.98, y: -4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.98, y: -2 }}
            transition={
              prefersReducedMotion ? { duration: 0 } : { duration: 0.14, ease: EASE_CALM }
            }
          >
            <div className="cmd-input-wrap">
              <MagnifyingGlass size={15} weight="regular" color="var(--text-secondary)" />
              <input
                ref={inputRef}
                type="text"
                className="cmd-input"
                role="combobox"
                aria-expanded={cmdPaletteOpen}
                aria-controls={listboxId}
                aria-autocomplete="list"
                aria-activedescendant={activeItem ? `cmd-opt-${activeItem.id}` : undefined}
                placeholder="Search apps, waves, recipes, Sybase tables, or views..."
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveIndex(0);
                }}
                onKeyDown={handleInputKeyDown}
              />
              <button
                type="button"
                onClick={() => closePalette(true)}
                aria-label="Close command palette"
                title="Close (Esc)"
                className="inline-flex items-center gap-1.5 rounded-[5px] px-1.5 py-1 border-0 bg-transparent cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
                style={{ color: 'var(--text-secondary)' }}
              >
                <Kbd shortcut="esc" />
                <X size={14} weight="bold" />
              </button>
            </div>

            <div id={listboxId} role="listbox" aria-label="Commands" className="cmd-list">
              {filteredCommands.length === 0 ? (
                <div
                  className="px-4 py-8 text-center text-[12.5px]"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  No matching commands or entities for &ldquo;{query}&rdquo;
                </div>
              ) : (
                groupedSections.map((section) => (
                  <div key={section.label} role="group" aria-label={section.label}>
                    <div className="cmd-group-label">{section.label}</div>
                    {section.items.map(({ item, flatIdx }) => {
                      const selected = flatIdx === clampedIndex;
                      const IconComponent = item.icon;
                      return (
                        <button
                          key={item.id}
                          id={`cmd-opt-${item.id}`}
                          ref={(el) => {
                            itemRefs.current[flatIdx] = el;
                          }}
                          type="button"
                          role="option"
                          tabIndex={-1}
                          aria-selected={selected}
                          className={`cmd-item${selected ? ' selected' : ''}`}
                          onMouseEnter={() => setActiveIndex(flatIdx)}
                          onClick={() => executeItem(item)}
                        >
                          {selected && (
                            <motion.span
                              layoutId={prefersReducedMotion ? undefined : 'cmd-active'}
                              transition={prefersReducedMotion ? { duration: 0 } : SPRING_INDICATOR}
                              aria-hidden="true"
                              className="pointer-events-none absolute inset-0 rounded-[3px]"
                              style={{ background: 'var(--bg-active)' }}
                            />
                          )}
                          <span className="cmd-item-left">
                            <IconComponent
                              size={15}
                              weight={selected ? 'duotone' : 'regular'}
                              color={selected ? 'var(--accent-text)' : 'var(--text-secondary)'}
                            />
                            <span className="cmd-item-title">
                              <HighlightMatch text={item.title} query={query} />
                            </span>
                            <span className="cmd-item-sub">
                              <HighlightMatch text={item.subtitle} query={query} />
                            </span>
                          </span>
                          <span className="relative z-[1] shrink-0">
                            {item.shortcut ? (
                              <Kbd shortcut={item.shortcut} />
                            ) : item.badge ? (
                              <span
                                className="inline-flex items-center rounded-[2px] px-1.5 py-0.5 text-[11px] font-medium"
                                style={{
                                  background: 'var(--bg-subtle)',
                                  border: '1px solid var(--border-hairline)',
                                  color: 'var(--text-secondary)',
                                }}
                              >
                                {item.badge}
                              </span>
                            ) : null}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ))
              )}
            </div>

            <div className="cmd-footer">
              <span>
                Navigate <Kbd shortcut="up" /> <Kbd shortcut="down" /> · Section{' '}
                <Kbd shortcut="tab" /> · Run <Kbd shortcut="enter" />
              </span>
              <span>
                Theme <Kbd shortcut="shift+mod+L" />
              </span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

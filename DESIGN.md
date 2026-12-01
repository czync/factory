# factory — Linear / Raycast Design System

## 1. Visual Direction

- **Aesthetic**: Linear / Raycast precision developer workbench — zero card clutter, 1px hairline borders, subtle inner highlights, dense tabular data, and calm motion.
- **Language**: 100% English UI across navigation, labels, status indicators, and command palette.
- **Themes**: Dual-theme token system controlled via `<html data-theme="dark | light">` and persisted in `localStorage` under `factory-theme` (default: `dark`).

## 2. Color Tokens (`src/index.css`)

### Obsidian Dark (`[data-theme="dark"]`, Default)

- **Surfaces**: `--bg-canvas: #090a0c`, `--bg-sidebar: #0d0e11`, `--bg-surface: #121418`, `--bg-elevated: #17191f`
- **Interactive**: `--bg-hover: rgba(255,255,255,0.045)`, `--bg-active: rgba(255,255,255,0.075)`, `--bg-subtle: rgba(255,255,255,0.025)`
- **Borders & Highlights**: `--border-hairline: rgba(255,255,255,0.075)`, `--border-strong: rgba(255,255,255,0.13)`, `--inner-highlight: inset 0 1px 0 rgba(255,255,255,0.04)`
- **Text**: `--text-primary: #eceef2`, `--text-secondary: #8c92a0`, `--text-tertiary: #5a606e`
- **Accent**: `--accent: #5e6ad2`, `--accent-soft: rgba(94,106,210,0.14)`, `--accent-border: rgba(94,106,210,0.36)`, `--accent-text: #8c98f8`
- **Semantics**: `--emerald: #34d399`, `--amber: #f59e0b`, `--rose: #f87171`

### Porcelain Light (`[data-theme="light"]`)

- **Surfaces**: `--bg-canvas: #f5f6f8`, `--bg-sidebar: #f8f9fb`, `--bg-surface: #ffffff`, `--bg-elevated: #ffffff`
- **Interactive**: `--bg-hover: rgba(15,23,42,0.04)`, `--bg-active: rgba(15,23,42,0.068)`, `--bg-subtle: rgba(15,23,42,0.022)`
- **Borders & Highlights**: `--border-hairline: rgba(15,23,42,0.085)`, `--border-strong: rgba(15,23,42,0.15)`, `--inner-highlight: inset 0 1px 0 rgba(255,255,255,0.9)`
- **Text**: `--text-primary: #111318`, `--text-secondary: #5c6370`, `--text-tertiary: #8c94a3`
- **Accent**: `--accent: #4f5bd5`, `--accent-soft: rgba(79,91,213,0.09)`, `--accent-border: rgba(79,91,213,0.28)`, `--accent-text: #434ec6`
- **Semantics**: `--emerald: #059669`, `--amber: #d97706`, `--rose: #dc2626`

### Specialized Surfaces

- **Diff gutters**: `--diff-add-bg`, `--diff-add-gutter`, `--diff-add-text`, `--diff-del-bg`, `--diff-del-gutter`, `--diff-del-text`
- **Keyboard caps**: `--kbd-bg`, `--kbd-border`, `--kbd-shadow`
- **CodeGraph canvas**: `--graph-grid`, `--graph-edge`, `--graph-node-bg`
- **Legacy aliases**: `--ink`, `--ink-secondary`, `--line`, `--line-strong`, `--signal-ok`, `--signal-warn`, `--signal-danger` remain mapped so `StandardsReviewPage` and shared primitives stay crisp in both themes.

## 3. Typography & Icons

- **Sans**: `Geist Variable` / `Inter`, `13px` base, `line-height: 1.45`, `-0.011em` tracking, OpenType `cv02/cv03/cv04/cv11`.
- **Mono**: `Geist Mono Variable` / `JetBrains Mono` with `font-variant-numeric: tabular-nums` for metrics, hashes, PR numbers, and terminal output.
- **Icons**: `@phosphor-icons/react` (`regular` default, `duotone` for active navigation & selected states).

## 4. Application Shell & Navigation

- **Layout**: Full-bleed `232px` left sidebar + inset `workspace-sheet` (`10px` radius, `1px` hairline border) with a `46px` route topbar.
- **Routes**:
  - `/` — **Roadmap** (`RoadmapPage`)
  - `/codegraph` — **CodeGraph** (`CodeGraphPage`)
  - `/onboarding` — **Onboarding** (`OnboardingPage`)
  - `/batch-prs` — **Batch PRs** (`BatchPRsPage`)
  - `/signoff` — **Sign-Off** (`StandardsReviewPage`)
- **Command Palette (`⌘K`)**: Raycast-style centered overlay supporting keyboard navigation (`↑`/`↓`/`↵`/`Esc`), jumping across all 5 workspaces, and toggling Dark/Light theme.

# FACTORY — Marlow Daylight Ocean Design System

## 1. Visual Direction

- **Aesthetic**: Marlow enterprise audit & analytics precision — crisp white masthead and dual-rail navigation over a cool daylight slate canvas (`#f1f3f4`), deep ocean blue (`#175d8c`) primary emphasis, strict alignment axes, zero decorative badge noise, and calm tabular clarity.
- **Language**: 100% English UI across navigation, breadcrumbs, audit statistics, and command palette.
- **Themes**: Dual-theme token system controlled via `<html data-theme="light | dark">` and persisted in `localStorage` under `factory-theme-marlow` (default: `light`).

## 2. Color Tokens (`src/index.css`)

### Marlow Daylight Ocean (`[data-theme="light"]`, Default)

- **Surfaces**: `--bg-canvas: #f1f3f4`, `--bg-sidebar: #ffffff`, `--bg-surface: #ffffff`, `--bg-subtle: #f5f6f7`
- **Interactive**: `--bg-hover: #f5f6f7`, `--bg-active: #e8ebed`
- **Borders**: `--border-hairline: #dfe2e4`, `--line-subtle: #eaecee`, `--border-strong: #c9ced2`
- **Text**: `--text-primary: #191c1f`, `--text-secondary: #555b61`, `--text-tertiary: #63696e` (WCAG AA ≥ 4.5:1 across all surfaces)
- **Accent**: `--accent: #175d8c`, `--accent-hover: #12496e`, `--accent-soft: #e6eef4`, `--accent-border: rgba(23,93,140,0.28)`
- **Semantics**: `--emerald: #2f7d55`, `--amber: #a86a1f`, `--rose: #b83b3b`

### Marlow Deep Ocean Slate (`[data-theme="dark"]`)

- **Surfaces**: `--bg-canvas: #0e1318`, `--bg-sidebar: #141a21`, `--bg-surface: #141a21`, `--bg-elevated: #1a222b`
- **Interactive**: `--bg-hover: #1c242e`, `--bg-active: #232e3b`, `--bg-subtle: #182028`
- **Borders**: `--border-hairline: #26313d`, `--border-strong: #354353`
- **Text**: `--text-primary: #ecf0f4`, `--text-secondary: #a2aeb9`, `--text-tertiary: #8794a1`
- **Accent**: `--accent: #2c84be`, `--accent-hover: #3893cf`, `--accent-soft: rgba(44,132,190,0.16)`, `--accent-text: #6bb8eb`
- **Semantics**: `--emerald: #38a873`, `--amber: #d99438`, `--rose: #e06363`

## 3. Typography & Icons

- **Sans**: `Geist Variable` / `Inter`, `14px` base, `line-height: 1.45`, `-0.008em` tracking, `26px` bold page headings (`-0.028em`), `28px` tabular stat metrics.
- **Mono**: `Geist Mono Variable` / `JetBrains Mono` with `font-variant-numeric: tabular-nums` for metrics, hashes, PR numbers, and terminal output.
- **Icons**: `@phosphor-icons/react` (`regular` default, `duotone` for active product rail & selected items).

## 4. Application Shell & Page Anatomy

- **Masthead (`49px`)**: Full-width white top bar with geometric `FACTORY` logo on the left, `448px` split search bar (`⌘K`) in the center, and single live MCP status, Portals link, theme toggle, and engineer avatar on the right.
- **Product Rail (`72px`)**: Flush left icon-and-label rail (`Roadmap`, `CodeGraph`, `Onboard`, `Batch PRs`, `Sign-Off`, `Portals`) with `#e8ebed` active pill and `#175d8c` icon highlight.
- **Collapsible Section Sidebar (`216px`)**: Context-aware secondary navigation with a strict `8px` inner alignment axis across section heading, group titles, and links, plus a circular `26px` collapse/expand button on the border.
- **Page Header Anatomy**: Breadcrumbs (`Workspace › Module › View`), `26px` bold page title with accent scope + right-aligned action buttons, horizontal metadata strip, `2.5px` ocean-blue underline tabs, view toggle (`Tile` / `Timeline` / `Graph`), and `12px`-radius bordered white panels on `#f1f3f4` canvas.

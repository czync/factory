---
name: FACTORY — Architectural Field Instrument
description: Continuous architectural field instrument for regulated cloud migration — hairline-divided mineral paper plates, sculptural light-weight tabular numerals, and surgical four-ink operational telemetry.
colors:
  machined-obsidian: "#141518"
  obsidian-hover: "#272930"
  mineral-canvas: "#f4f3ef"
  mineral-paper: "#faf9f6"
  focal-white: "#ffffff"
  mineral-subtle: "#efeee9"
  mineral-active: "#e7e5de"
  hairline-rule: "#dfddd6"
  rule-subtle: "#ebe9e2"
  strong-rule: "#c4c1b7"
  slate-secondary: "#50535a"
  slate-tertiary: "#61646c"
  cobalt-signal: "#164ec4"
  cobalt-soft: "#eef3fc"
  vermilion-signal: "#b93221"
  vermilion-ink: "#9d291a"
  vermilion-soft: "#fdf1ef"
  pine-parity: "#146c43"
  pine-ink: "#115c39"
  pine-soft: "#ecf6f1"
  ochre-gate: "#9a5506"
  ochre-ink: "#854905"
  ochre-soft: "#fbf4e8"
  oled-border: "#2a2d35"
  oled-ink: "#f1efe9"
  oled-muted: "#9da2ae"
  oled-emerald: "#3ec986"
  dark-canvas: "#0c0e11"
  dark-paper: "#111418"
  dark-surface: "#15181e"
  dark-elevated: "#191d25"
  dark-hover: "#1d222b"
  dark-active: "#242a35"
  dark-hairline: "#242933"
  dark-strong-rule: "#353c4a"
  dark-oled-bg: "#08090c"
  dark-bone-ink: "#edeae2"
  dark-btn-ink: "#0e1013"
  dark-slate-secondary: "#a4a9b3"
  dark-slate-tertiary: "#8d93a0"
  dark-cobalt-signal: "#5e97ff"
  dark-cobalt-ink: "#7fb0ff"
  dark-vermilion-signal: "#f06a59"
  dark-vermilion-ink: "#f68a7d"
  dark-pine-ink: "#5cd89c"
  dark-ochre-gate: "#c67f32"
  dark-ochre-ink: "#dfa15c"
typography:
  display:
    fontFamily: "Geist Variable, Geist, -apple-system, BlinkMacSystemFont, Segoe UI, Inter, Roboto, sans-serif"
    fontSize: "38px"
    fontWeight: 300
    lineHeight: 1
    letterSpacing: "-0.035em"
    fontFeature: "tnum"
  headline:
    fontFamily: "Geist Variable, Geist, -apple-system, BlinkMacSystemFont, Segoe UI, Inter, Roboto, sans-serif"
    fontSize: "26px"
    fontWeight: 450
    lineHeight: 1.12
    letterSpacing: "-0.03em"
  title:
    fontFamily: "Geist Variable, Geist, -apple-system, BlinkMacSystemFont, Segoe UI, Inter, Roboto, sans-serif"
    fontSize: "16px"
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: "-0.02em"
  body:
    fontFamily: "Geist Variable, Geist, -apple-system, BlinkMacSystemFont, Segoe UI, Inter, Roboto, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "-0.004em"
    fontFeature: "cv02, cv03, cv04, cv11"
  label:
    fontFamily: "Geist Variable, Geist, -apple-system, BlinkMacSystemFont, Segoe UI, Inter, Roboto, sans-serif"
    fontSize: "13px"
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: "-0.005em"
  mono:
    fontFamily: "Geist Mono Variable, JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
    fontSize: "12px"
    fontWeight: 500
    lineHeight: 1.5
    letterSpacing: "-0.015em"
    fontFeature: "tnum"
  brand:
    fontFamily: "Geist Variable, Geist, -apple-system, BlinkMacSystemFont, Segoe UI, Inter, Roboto, sans-serif"
    fontSize: "13.5px"
    fontWeight: 700
    lineHeight: 1
    letterSpacing: "0.14em"
rounded:
  none: "0px"
  xs: "2px"
  sm: "3px"
  md: "4px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "14px"
  lg: "20px"
  xl: "28px"
  masthead-height: "52px"
  subbar-height: "42px"
  control-height: "34px"
  control-compact: "30px"
components:
  button-primary:
    backgroundColor: "{colors.machined-obsidian}"
    textColor: "{colors.mineral-paper}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "0 15px"
    height: "34px"
  button-primary-hover:
    backgroundColor: "{colors.obsidian-hover}"
    textColor: "{colors.mineral-paper}"
  button-secondary:
    backgroundColor: "{colors.focal-white}"
    textColor: "{colors.machined-obsidian}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "0 13px"
    height: "34px"
  button-secondary-hover:
    backgroundColor: "{colors.mineral-subtle}"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.slate-secondary}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "0 11px"
    height: "32px"
  button-danger:
    backgroundColor: "{colors.vermilion-soft}"
    textColor: "{colors.vermilion-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "0 12px"
    height: "32px"
  button-danger-hover:
    backgroundColor: "{colors.vermilion-signal}"
    textColor: "{colors.focal-white}"
  oled-capsule:
    backgroundColor: "{colors.machined-obsidian}"
    textColor: "{colors.oled-ink}"
    typography: "{typography.mono}"
    rounded: "{rounded.sm}"
    padding: "0 11px"
    height: "30px"
  masthead-nav:
    backgroundColor: "{colors.focal-white}"
    textColor: "{colors.slate-secondary}"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    padding: "0 28px"
    height: "52px"
  ledger-cell:
    backgroundColor: "{colors.focal-white}"
    textColor: "{colors.machined-obsidian}"
    typography: "{typography.display}"
    rounded: "{rounded.none}"
    padding: "18px 28px"
  row-item-selected:
    backgroundColor: "{colors.mineral-active}"
    textColor: "{colors.machined-obsidian}"
    padding: "12px 20px"
  filter-chip:
    backgroundColor: "transparent"
    textColor: "{colors.slate-secondary}"
    typography: "{typography.mono}"
    rounded: "{rounded.xs}"
    padding: "0 8px"
    height: "24px"
  filter-chip-active:
    backgroundColor: "{colors.focal-white}"
    textColor: "{colors.machined-obsidian}"
  input-field:
    backgroundColor: "{colors.focal-white}"
    textColor: "{colors.machined-obsidian}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "0 10px"
    height: "32px"
  badge-semantic:
    backgroundColor: "{colors.vermilion-soft}"
    textColor: "{colors.vermilion-ink}"
    typography: "{typography.mono}"
    rounded: "{rounded.xs}"
    padding: "2px 6px"
  checkbox-checked:
    backgroundColor: "{colors.machined-obsidian}"
    textColor: "{colors.mineral-paper}"
    rounded: "{rounded.xs}"
    size: "16px"
---

# Design System: FACTORY — Architectural Field Instrument

## Overview

**Creative North Star: "The Architectural Field Instrument"**

FACTORY operates as a continuous, full-width engineering instrument sheet rather than a boxed enterprise dashboard. Across all five Migration Factory control-plane workspaces (`Roadmap`, `CodeGraph`, `Onboarding`, `Batch PRs`, and `Sign-Off`), every page unfolds across warm mineral paper plates divided strictly by crisp `1px` structural hairlines and grounded by a single `1px` ink rule beneath the page header. Visual hierarchy is earned through sculptural light-weight (`300`) `38px` tabular telemetry numerals, disciplined monochrome negative space, and surgical single-hue operational signals — never through decorative containers or chrome weight.

The system explicitly rejects double-sidebar enterprise navigation chrome, rounded KPI cards floating over gray backgrounds, decorative eyebrow kickers, and marketing pills. A single airy `52px` top masthead carries the entire shell, yielding 100% horizontal viewport width to synchronized wave timelines, AST/Sybase dependency canvases, onboarding pipelines, unified code diffs, and human governance gates. Dual themes share exact structural geometry and contrast discipline: **Mineral Daylight** is the default light surface, paired with an **Obsidian Dark** twin activated via `[data-theme="dark"]` or the `?theme=dark` URL parameter and persisted in `localStorage`.

Static architectural planes remain completely matte, flat, and still. Kinetic feedback is reserved strictly for physical state changes — spring-detent indicators on navigation and segmented controls, spring-drawn checkmarks, interactive burn-up and caliper scrubbers, press-and-hold confirmation sweeps for irreversible SME approvals, and smooth slide-over drawer transitions. Legacy external-portal sandboxes (`/mock-portals/*`, `/ng/*`) remain outside this design system.

**Key Characteristics:**
- Full-width no-sidebar shell anchored by a single-row `52px` masthead and flush `28px` desktop horizontal gutters.
- Dual-theme monochrome foundation: **Mineral Daylight** (`#f4f3ef` canvas / `#faf9f6` paper / `#ffffff` focal plane) and **Obsidian Dark** (`#0c0e11` / `#111418` / `#15181e`).
- Sculptural `38px` light-weight (`300`) Geist Variable tabular numerals set directly inside hairline-divided ledger cells with zero boxed KPI chrome.
- Four strict operational inks — Cobalt execution, Vermilion Sybase lock and `NOW` cursor, Pine WP-00 parity, and Muted Ochre pending gates — with zero bright signal yellow.
- Signature instrument hardware touches: recessed obsidian OLED status capsules, `45°` vermilion diagonal SVG hatching on Sybase-blocked waves, `2px` flush left datum active row selection, and vernier graduation calipers.

## Colors

A 95% monochrome architectural palette built on warm mineral neutrals (or deep obsidian slate in dark mode), punctuated exclusively by four high-contrast WCAG AA semantic instrument inks.

### Primary
- **Machined Obsidian** (`#141518` light): Primary body ink, header-terminating `1px` ink rule, primary button mass, checked checkbox fill, active navigation underline, and recessed OLED capsule surface. Transitions to **Obsidian Hover** (`#272930`) on primary button hover.
- **Dark Bone Ink** (`#edeae2` dark): Primary body ink and inverted high-contrast primary button fill in Obsidian Dark (`[data-theme="dark"]`), paired with **Dark Button Ink** (`#0e1013`) label text and pure white (`#ffffff`) hover elevation.

### Secondary
- **Cobalt Signal** (`#164ec4` light / `#5e97ff` dark; text `#164ec4` light / `#7fb0ff` dark; soft wash `#eef3fc` light / `rgba(94, 151, 255, 0.13)` dark): Active execution trajectories, Cutover Burn-Up actual curve, keyboard `:focus-visible` outlines (`2px` solid), active onboarding step indicators, open PR badges, and CodeGraph application nodes.

### Tertiary
- **Vermilion Signal** (`#b93221` light / `#f06a59` dark; high-contrast text `#9d291a` light / `#f68a7d` dark; soft wash `#fdf1ef` light / `rgba(240, 106, 89, 0.13)` dark): Current-month `M04 NOW` timeline cursor, Sybase shared-table write-lock blocks and `45°` diagonal wave hatching, blast-radius graph edges, diff deletions, high-risk approval badges, danger actions, and the calibration dot in the `FACTORY` brand mark.
- **Pine Parity** (`#146c43` light / `#3ec986` dark; text `#115c39` light / `#5cd89c` dark; soft wash `#ecf6f1` light / `rgba(62, 201, 134, 0.13)` dark): Verified WP-00 golden-baseline parity, completed migration waves, live `factory-server` connectivity indicators, hold-to-confirm approval sweep fill, and unified diff additions.
- **Muted Ochre Gate** (`#9a5506` light / `#c67f32` dark; text `#854905` light / `#dfa15c` dark; soft wash `#fbf4e8` light / `rgba(198, 127, 50, 0.14)` dark): Pending human SME sign-off counts, open governance approval gates, Sybase table nodes on CodeGraph, and decommission/retire track segments.

### Neutral
- **Mineral Daylight Surfaces** (default `:root` / `[data-theme="light"]`): **Mineral Canvas** (`#f4f3ef`) outer shell and keyboard cap background; **Mineral Paper** (`#faf9f6`) header band, subbar, queue panes, and sticky table headers; **Focal White** (`#ffffff`) primary workspace sheets, telemetry ledger, and overlays; **Mineral Subtle** (`#efeee9`) hover wash and segmented tracks; **Mineral Active** (`#e7e5de`) selected row wash.
- **Mineral Daylight Rules & Inks**: **Hairline Rule** (`#dfddd6`) primary `1px` grid dividers; **Subtle Rule** (`#ebe9e2`) interior Gantt gridlines and chart ticks; **Strong Rule** (`#c4c1b7`) interactive control borders and M22 baseline dashed line; **Slate Secondary** (`#50535a`) secondary copy and inactive links; **Slate Tertiary** (`#61646c`) metadata, axis ticks, and stat units (all ≥ 4.5:1 WCAG AA).
- **Obsidian Dark Twin** (`[data-theme="dark"]` / `?theme=dark`): **Dark Canvas** (`#0c0e11`), **Dark Paper** (`#111418`), **Dark Surface** (`#15181e`), **Dark Elevated** (`#191d25`), **Dark Hover** (`#1d222b`), **Dark Active** (`#242a35`), **Dark Hairline** (`#242933`), **Dark Strong Rule** (`#353c4a`), **Dark Slate Secondary** (`#a4a9b3`), and **Dark Slate Tertiary** (`#8d93a0`).
- **Recessed OLED Hardware Surfaces**: **Machined Obsidian** (`#141518` light) / **Dark OLED Background** (`#08090c` dark) recessed capsule and trace console plane with **OLED Border** (`#2a2d35` light / `#252b36` dark), **OLED Ink** (`#f1efe9` light / `#edeae2` dark), **OLED Muted** (`#9da2ae` light / `#8d93a0` dark), and **OLED Emerald** (`#3ec986`) live status dot.

### Named Rules
**The 95% Monochrome Architecture Rule.** Primary surfaces, borders, headers, and action buttons stay strictly within warm mineral neutrals and obsidian ink (or obsidian slate and bone ink in dark mode). Color never fills whole panels or decorates chrome; it appears only as surgical dots, thin strokes, hatched lock patterns, and small semantic text readouts.

**The Zero Signal-Yellow Rule.** Warning and pending-gate states use Muted Ochre (`#9a5506` light / `#c67f32` dark) rather than bright or saturated signal yellow (`#eab308` / `#fbbf24`), preserving architectural warmth and ≥ 4.5:1 text contrast on both daylight paper and obsidian dark planes.

**The Four-Ink Instrument Rule.** Each chromatic hue owns a single unambiguous operational meaning: Cobalt = active execution, Vermilion = `NOW` cursor or Sybase/danger block, Pine = verified parity or live health, Ochre = human sign-off gate. Never reassign or invent a fifth accent hue.

## Typography

**Display Font:** Geist Variable (`'Geist Variable', 'Geist', -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, Roboto, sans-serif`)
**Body Font:** Geist Variable (`'Geist Variable', 'Geist', -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, Roboto, sans-serif`)
**Label/Mono Font:** Geist Mono Variable (`'Geist Mono Variable', 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`)

**Character:** Swiss-precision engineering clarity. Geist Variable carries crisp humanist legibility at body sizes (`14px`) with OpenType alternates (`cv02`, `cv03`, `cv04`, `cv11`) while thinning to an architectural, instrument-dial light weight (`300`) at `38px` for dominant tabular metrics. Geist Mono Variable anchors every deterministic engineering identifier — application codes, SHA-256 hashes, CLI flags, PR numbers, and chart axes — in strict `tabular-nums` alignment.

### Hierarchy
- **Display** (`300` light, `38px`, line-height `1`, letter-spacing `-0.035em`, `tabular-nums`): Dominant program telemetry readouts inside hairline-divided ledger cells (`M04`, `29`, `37%`, `05`) and audit matrix totals. Paired with inline `13.5px` weight `400` tertiary units (`/ M24 target`, `/ 78 apps`).
- **Headline** (`450` regular-medium, `26px`, line-height `1.12`, letter-spacing `-0.03em`): Single-line workspace page titles (`Custody & Core Cutover`, `CodeGraph`, `Onboarding`, `Batch PR Campaign`, `Governance & Sign-Off`), optionally followed by a weight `400` secondary scope subtitle.
- **Title** (`600` semibold, `14px–17px`, line-height `1.35`, letter-spacing `-0.02em`): Analytical section headers (`Cutover Burn-Up`, `Portfolio Caliper`), workbench detail headings, drawer titles (`14px`), and modal titles (`16px`).
- **Body** (`400` regular, `14px` default / `13px` lead & table cells, line-height `1.5`, letter-spacing `-0.004em`): Workspace lead copy (max `88ch`, `text-wrap: pretty`), table cells, rule specifications, and inspector prose.
- **Label** (`500` medium / `600` active, `12px–13.5px`, line-height `1.4`, letter-spacing `-0.005em`): Masthead links (`13.5px`), button copy (`13px`), segmented controls (`12.5px–13.5px`), table column headers (`12px`), and row titles (`12.5px–13.5px`).
- **Mono** (`500` medium, `11px–12.5px`, line-height `1.5–1.68`, letter-spacing `-0.015em`, `tabular-nums`): App codes (`APP-012`), wave IDs (`W0–W4`), timestamps, CLI commands, unified diffs (`12px` / `1.68`), keyboard shortcuts (`11px`), and chart axis ticks (`10.5px–11px`).
- **Brand** (`700` bold, `13.5px`, line-height `1`, letter-spacing `0.14em`): Uppercase `FACTORY` masthead wordmark paired with the `22px` machined square icon.

### Named Rules
**The Sculptural Readout Rule.** Primary operational metrics are always rendered at `38px` in Geist Variable weight `300` with `tabular-nums` directly on hairline-divided ledger planes — never bolded (`700`) and never boxed inside floating KPI cards.

**The Monospace Telemetry Rule.** Geist Mono Variable with `tabular-nums` is reserved exclusively for machine identifiers, counts, percentages, code diffs, CLI snippets, timestamps, and chart scales; natural-language headings, labels, and explanatory copy remain strictly in Geist Variable.

## Layout

Migration Factory uses a full-viewport (`100dvh`), zero-sidebar continuous sheet layout. External navigation sidebars and nested card wrappers are eliminated so every workspace owns the full horizontal monitor width.

- **Single-Row Masthead (`52px`)**: Full-width surface divided into a 3-column grid (`1fr auto 1fr`) with `28px` horizontal padding (`16px` at `≤ 960px`). Brand mark sits left, the five primary workspace links sit centered with `28px` gaps, and compact utilities sit right with `8px` gaps. At `≤ 960px`, the center nav collapses into a left-anchored `264px` slide-over drawer.
- **Flush Page Header Band**: `22px 28px 18px` padding (`16px` inline at `≤ 960px`) on Mineral Paper (`#faf9f6` / `#111418`), aligning the `26px` title and lead sentence left against view switchers, OLED capsules, and a single primary action button right, terminated cleanly by a `1px` full-bleed ink rule (`#141518` light / `#ebe8e0` dark).
- **Hairline-Divided Telemetry Ledger**: Full-bleed 4-column CSS grid (`repeat(4, minmax(0, 1fr))`) separated strictly by `1px` vertical and bottom hairline dividers, with `18px 28px` cell padding (`16px` at `≤ 960px`). Collapses to 2 columns at `≤ 1120px` and 1 column at `≤ 640px`.
- **Analytical Band**: Asymmetric 2-column grid (`minmax(0, 1.56fr) minmax(0, 1fr)` at `≥ 1280px`, stacking vertically below) pairing the Cutover Burn-Up on Focal White (`#ffffff` / `#15181e`) with the Vernier Portfolio Caliper on Mineral Paper (`#faf9f6` / `#111418`), separated by a single `1px` hairline rule.
- **Filter & Tab Sub-Bar (`42px` min-height)**: Flush strip on Mineral Paper (`0 28px` padding, `0 16px` at `≤ 960px`) holding hairline underline tabs on the left and quiet contextual chips or counts on the right.
- **Edge-to-Edge Workbenches**: Execution workspaces split directly across the viewport with `1px` vertical hairlines and zero outer margins: `316px` queue rail + `1fr` pipeline on Onboarding, `332px` repo selector + `1fr` diff viewer on Batch PRs, `336px` sign-off queue + `1fr` workbench on Sign-Off, `1fr` dot-grid canvas + `396px` entity inspector on CodeGraph, and a `360px` sticky label rail (`184px` at `≤ 768px`) + `1fr` synchronized Gantt track on Roadmap.
- **Responsive Breakpoints**: `640px` (mobile 1-column ledger & compact subbar), `768px` (narrow `184px` Gantt label rail), `960px` (mobile drawer trigger, `16px` gutters), `1024px` (shows `RunningNow` task trigger), `1120px` (2-column ledger), `1280px` (activates multi-column split workbenches and live status text label).

## Elevation & Depth

This system is **flat by default**. Structural hierarchy on workspace planes relies exclusively on subtle mineral-paper tonal stepping (`#f4f3ef` canvas → `#faf9f6` paper → `#ffffff` focal sheet; dark `#0c0e11` → `#111418` → `#15181e`) and `1px` hairline or ink dividers — never on resting card drop shadows (`box-shadow: none`). Real elevation is reserved strictly for transient floating overlays that interrupt the sheet.

### Shadow Vocabulary
- **Popover / Dialog / Toast — Light** (`box-shadow: 0 18px 40px -14px rgba(20, 21, 24, 0.18), 0 2px 6px rgba(20, 21, 24, 0.06)`): Command palette (`⌘K`), select popups, `RunningNow` task panel, audit dialogs, and bottom-right toast notices on Mineral Daylight.
- **Popover / Dialog / Toast — Dark** (`box-shadow: 0 24px 56px -12px rgba(0, 0, 0, 0.72), 0 0 0 1px rgba(255, 255, 255, 0.05)`): Floating overlays on Obsidian Dark, adding a subtle `5%` white rim for crisp edge separation.
- **Slide-Over Drawer — Light / Dark** (`box-shadow: -14px 0 36px -8px rgba(20, 21, 24, 0.14)` light / `-16px 0 42px rgba(0, 0, 0, 0.62)` dark): Cast along the leading edge of the full-height right `AppInspectorDrawer` over a blurred scrim (`rgba(20, 21, 24, 0.36)` light / `rgba(4, 6, 9, 0.68)` dark, `backdrop-filter: blur(2px–4px)`).
- **Keyboard Keycap** (`box-shadow: 0 1px 0 rgba(20, 21, 24, 0.08)` light / `0 1px 0 rgba(0, 0, 0, 0.45)` dark): Subtle `1px` lower bezel beneath monospace `<kbd>` badges.
- **Active Row Left Datum** (`box-shadow: inset 2px 0 0 var(--text-primary)`): Flush `2px` inner ink bar marking the active item in queue lists, repo lists, and sign-off selectors without shifting layout geometry.

### Named Rules
**The Matte-Plane Rule.** Static workspace planes, ledgers, tables, and panels stay completely matte and shadowless at rest (`box-shadow: none`). Shadows appear exclusively on transient floating surfaces (dialogs, command palette, popovers, drawers, toasts) that layer above a scrim or viewport edge.

## Shapes

Sharp, machined architectural geometry anchors every surface and control, contrasting crisp `0px–4px` rectilinear corners against `6px–7px` circular status dots.

- **Zero Radius (`0px`)**: Full-width masthead, page header bands, telemetry ledger cells, underline tab bars and `2px` active indicator bars, sticky data tables, vernier caliper measuring track, and flush slide-over drawers.
- **Micro Radius (`2px`)**: Semantic badges, filter chips, checkboxes (`16×16px`), keyboard keycaps (`19px` height), Gantt wave and app unit bars (`28px` height), CodeGraph badges, tooltips, command palette items, and scrollbars.
- **Control Radius (`3px`)**: Primary, secondary, ghost, and danger buttons; text inputs; select triggers and popups; `⌘K` search button; `30px` icon buttons; `28px` square avatar; recessed OLED capsules; architectural plates; and the `FACTORY` square emblem (`rx="3"`).
- **Overlay Radius (`4px`)**: Command palette modal (`580px`), centered audit dialog popups, `RunningNow` popover, and toast notifications.
- **Full Circle (`999px`)**: Strictly reserved for `6px–7px` semantic status dots (`StatusDot`, live server indicator, OLED heartbeat, burn-up active node markers).
- **Signature Instrument Graphics**:
  - **Sybase-Blocked Diagonal Hatching**: `45°` rotated `8×8px` SVG pattern (`userSpaceOnUse`) drawing `2.4px` vermilion lines at `0.45` opacity over a focal surface fill framed by a `1px` solid vermilion border, with opaque surface backing behind labels for legibility.
  - **Vernier Portfolio Caliper**: `24px`-tall segmented measuring bar framed by a `1px` ink top edge and `1px` strong bottom edge above a 21-tick hairline graduation scale (`7px` major ticks every 25%, `4px` minor ticks every 5%).
  - **CodeGraph Dot Grid**: `20×20px` `1px` radial-dot drafting paper behind orthogonal-column AST and Sybase dependency nodes.

### Named Rules
**The Sharp-Datum Rule.** Structural planes and interactive controls never exceed `4px` corner radius (`0px` for bands and ledgers, `2px–3px` for controls and plates, `4px` for floating overlays). Full `999px` rounding is limited strictly to `6px–7px` status dots — never pills, tags, or buttons.

## Components

Every component feels like a calibrated physical control: crisp `1px` boundaries, `3px` machined corners, immediate hover contrast, and subtle spring-physics tactile feedback (`scale(0.975)` via `SPRING_TACTILE`, `stiffness: 520, damping: 36, mass: 0.7`) while honoring `prefers-reduced-motion`.

### Buttons
- **Shape:** Crisp machined rectangle (`3px` radius); `34px` height for primary/secondary header actions, `32px` for ghost/danger actions, and `24px`/`28px`/`32px` (`xs`/`sm`/`md`) for compact primitive variants.
- **Primary:** Machined Obsidian fill (`#141518` light / `#edeae2` dark) with Mineral Paper (`#faf9f6`) / Dark Button Ink (`#0e1013`) label, `0 15px` padding, `13px` weight `500`. Transitions smoothly (`140ms`) to `#272930` (light) / `#ffffff` (dark) on hover; disabled drops to subtle active fill and tertiary ink.
- **Secondary:** Focal surface fill (`#ffffff` / `#15181e`) with `1px` strong rule border (`#c4c1b7` / `#353c4a`), primary ink text, `0 13px` padding; hovers to subtle wash (`#efeee9` / `#1d222b`) and stronger border.
- **Ghost:** Transparent fill, secondary ink, `0 11px` padding; hovers to subtle wash and primary ink.
- **Danger Compact:** Vermilion soft wash (`#fdf1ef` / `rgba(240,106,89,0.13)`), `1px` vermilion border, high-contrast vermilion ink (`#9d291a` / `#f68a7d`); hovers to solid vermilion fill (`#b93221` / `#f06a59`) with `#ffffff` text.
- **Hold-to-Confirm Gate (`28px` height):** Primary obsidian button reserved for high-impact SME rule and approval sign-offs; holding pointer or `Enter`/`Space` for `1.05s` (`0.35s` under reduced motion) sweeps an inverted Pine Parity (`#146c43` / `#3ec986`) clip-path layer across the label before committing.

### Chips & Semantic Badges
- **Filter Chip (`24px` height):** Transparent rest state with `2px` radius, `0 8px` padding, and `11.5px–12px` Geist Mono text. Active state switches to focal surface fill (`#ffffff` / `#15181e`), `1px` strong rule border, primary ink, and weight `600`.
- **Semantic Badge:** Inline `2px` radius tag (`2px 6px` padding, `11px` weight `500`, optional mono) tinted strictly from the four semantic soft washes, `1px` translucent matching borders, and AA-verified semantic text inks.
- **StatusDot:** `7px` circular indicator paired with `12px` medium label and optional `11.5px` secondary sublabel; supports a slow `2.4s` expanding hairline ring pulse for live states.

### Hairline Ledgers, Plates & Selectable Rows
- **Telemetry Ledger:** Full-width 4-column grid (`#ffffff` / `#15181e`) with `1px` interior vertical rules and `18px 28px` padding. Each cell opens with a `7px` status dot + `12.5px` metric title left and tabular variance readout right, anchors a `38px` weight `300` Geist Variable figure with inline `13.5px` unit, and closes with a `12.5px` factual explanation line.
- **Architectural Plate:** Flat `1px` hairline-bordered container (`3px` radius, focal surface fill, zero drop shadow) used sparingly for inline rule specs, evidence tables, and disclosure blocks.
- **Selectable Queue Row:** Full-bleed row divided by `1px` bottom hairlines; hovers to subtle wash (`#efeee9` / `#1d222b`). Active selection applies active wash (`#e7e5de` / `#242a35`) paired with a crisp `inset 2px 0 0` left datum line in primary ink. Completed items gently recede (`0.62–0.72` opacity) until selected.

### Inputs, Selects & Checkboxes
- **Text Input:** `32px` height, `3px` radius, focal surface fill, `1px` strong rule border, `0 10px` padding, `12.5px–13px` Geist Variable text, vermilion text caret (`#b93221` / `#f06a59`), and `2px` solid Cobalt `:focus-visible` outline (`2px` offset).
- **SelectField (Base UI):** `32px` (`sm`) or `34px` (`md`) trigger matching secondary button geometry with trailing up/down caret; opens a `3px`-radius elevated popup (`4px` inner padding, popover shadow) with `2px`-radius highlighted items and cobalt check indicator.
- **CheckboxField (Base UI):** `16×16px` square (`2px` radius, `1px` strong rule border); transitions to solid primary ink fill on checked/indeterminate states and draws its `1.75px` SVG checkmark via `SPRING_CHECK` (`bounce: 0, duration: 0.24s`).

### Navigation
- **Masthead (`52px` height):** Left zone holds the `22×22px` `FACTORY` square emblem (obsidian frame, paper `F`-stem, `3×3px` vermilion calibration square) and tracked `FACTORY` wordmark. Center zone displays five quiet workspace links (`Roadmap`, `CodeGraph`, `Onboarding`, `Batch PRs`, `Sign-Off`) at `13.5px` weight `500` (`600` active), with a `2px` bottom ink datum gliding via `SPRING_INDICATOR` (`stiffness: 460, damping: 34`) and a single monospace ochre counter strictly on `Sign-Off` when gates are pending. Right zone carries a `30px` `⌘K` search trigger, `RunningNow` active-task popover (`≥ 1024px`), live/snapshot status dot, `30px` theme toggle icon button, and `28px` square monospace engineer avatar.
- **Underline & Tray Segmented Controls:** Flush subbar tabs use a `2px` bottom primary-ink indicator bar (`24px` gap); header view switchers use a compact `3px`-radius subtle tray (`inset 0 0 0 1px` hairline) with a focal-surface active thumb.

### Recessed OLED Telemetry Capsule
- **Style:** `30px` height (`3px` radius, `0 11px` padding) machined hardware readout inset into light or dark headers using `#141518` (light) / `#08090c` (dark) background, `1px` dark steel border (`#2a2d35` / `#252b36`), `#f1efe9` / `#edeae2` Geist Mono tabular ink (`11.5px`), `#9da2ae` / `#8d93a0` muted secondary details, and a `6px` `#3ec986` live indicator dot.
- **Usage:** Displays live operational telemetry that must stay unmistakably distinct from prose — Onboarding dry-run & CDP port state (`DRY-RUN · CDP :9222`), Batch PR live open/merged counts (`0 OPEN / 2 MERGED`), and the recessed full-width Live Dry-Run Trace console at the base of the Onboarding workbench.

### Sybase-Blocked Hatched Wave Bar & Vernier Caliper
- **Wave Schedule Bars (`28px` height, `2px` radius):** Positioned along the synchronized `M2–M24` timeline crossed by a continuous `1.5px` vermilion `M04 NOW` rule and a `1px` dashed `M22` baseline rule. On-track and active waves render in solid semantic fills (Pine, Cobalt, secondary ink) with a `2px` bottom completion hairline; completed waves (`≥ 80%`) recede to `0.64` opacity when collapsed. Sybase-blocked waves render on a focal white/dark surface framed by a `1px` solid vermilion border and filled with `45°` vermilion diagonal SVG hatching, with solid surface backing behind the bar title and metric.
- **Vernier Portfolio Caliper & Burn-Up:** The `24px` segmented bar highlights a single disposition or status slice on hover/focus (dimming siblings to `0.25` opacity) and synchronizes with hairline-underlined breakdown rows below its 21-tick graduation scale. Beside it, the hybrid SVG/HTML Cutover Burn-Up plots the solid `2.2px` Cobalt actual curve against the dashed `1.5px` M22 baseline with crisp non-scaling `11px` HTML axis ticks and a full-width keyboard/pointer milestone scrubber.

### Overlays, Command Palette & Slide-Over Drawer
- **`⌘K` Command Palette:** `580px` max-width (`92vw`) centered overlay offset `13vh` from top over a `4px` blurred scrim; `4px` radius, strong border, popover shadow, `14px` borderless search field, mono group headers, keyboard-navigable rows, and a Mineral Paper shortcut footer.
- **Slide-Over App Inspector Drawer:** Flush right edge (`0px` radius, `560px–620px` width, `100svh` height, `1px` leading strong rule, drawer shadow) animated via spring physics (`stiffness: 420, damping: 38, mass: 0.85`), containing `HairlineTabs` (`Trace`, `Knowledge`, `Dependencies`, `Commands`) and monospace `CopyCommandBar` blocks.

## Do's and Don'ts

### Do:
- **Do** build every workspace as a full-width continuous architectural sheet divided by `1px` hairline rules (`#dfddd6` light / `#242933` dark) and anchored by a `1px` ink header boundary (`#141518` light / `#ebe8e0` dark).
- **Do** render primary KPI and telemetry numerals at `38px` in Geist Variable weight `300` with `tabular-nums` directly inside hairline-divided ledger cells.
- **Do** use Muted Ochre (`#9a5506` light / `#c67f32` dark) for pending human gates and warning telemetry, keeping all semantic inks ≥ 4.5:1 WCAG AA across both Mineral Daylight and Obsidian Dark.
- **Do** reserve recessed obsidian OLED capsules (`#141518` light / `#08090c` dark) for hardware-like operational readouts (dry-run mode, CDP ports, live PR counters, and execution trace consoles).
- **Do** mark Sybase-blocked migration waves with `45°` vermilion diagonal SVG hatching and mark selected queue rows with a flush `inset 2px 0 0` left datum line.
- **Do** guard irreversible human sign-off approvals with the `1.05s` Hold-to-Confirm sweep control and clearly label all simulated onboarding and batch PR runs as dry-run previews.

### Don't:
- **Don't** introduce external product rails, collapsible navigation sidebars, or nested floating KPI cards with drop shadows on resting workspace planes.
- **Don't** add eyebrow kickers above page headings, uppercase subtitle pills, or decorative status badges that repeat text already stated in the row.
- **Don't** use bright or neon signal yellow (`#eab308`, `#fbbf24`, `#facc15`) anywhere in light or dark themes — use Muted Ochre tokens instead.
- **Don't** exceed `4px` corner radius on buttons, inputs, plates, or overlays, or apply `999px` pill rounding to anything other than `6px–7px` status dots.
- **Don't** apply continuous idle animations, floating hover lifts, or ambient shadows to static architectural planes; restrict motion to real state transitions and always respect `prefers-reduced-motion`.
- **Don't** leak real employer names or internal corporate domains into examples, tokens, or prose; keep all identifiers strictly on `Migration Factory` / `custody.internal`.

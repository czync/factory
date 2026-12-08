# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Primary users are the Migration Architecture Tech Lead and DevOps / Platform Engineers executing a regulated 24-month, 78-application cloud migration and data-center exit program. They operate the console on desktop monitors during daily engineering execution (dependency audits, onboarding runs, deterministic batch PR campaigns, SME rule and approval sign-offs) as well as during program cadence reviews (wave schedule and cutover readiness).

## Product Purpose

Migration Factory is the deterministic production system and delivery control plane for regulated enterprise cloud migration. It turns ad-hoc legacy migration work into verifiable, repeatable engineering loops across five equally important workspaces:

1. **Roadmap (`/`)**: Portfolio-wide wave schedule (`W0`–`W4`, `M2`–`M24`), cutover burn-up against planned baseline, plan-vs-actual variance, Sybase shared-table lock visibility, and per-application unit inspection.
2. **CodeGraph (`/codegraph`)**: Cross-validated AST static call graph + Sybase runtime MDA audit graph, blast-radius analysis, shared table lock tracking, and OpenWiki grounded claim provenance.
3. **Onboarding (`/onboarding`)**: Parameter-derived application onboarding pipeline across GHE API, Harness API, and Portal Autofill (SailPoint, CyberArk, ServiceNow) with dry-run previews, live execution logs, CLI parity, and Zero-CDP fallback tools (Clipboard Stepper, Bookmarklet, ServiceNow URL).
4. **Batch PRs (`/batch-prs`)**: Horizontal transformation campaign workbench applying versioned deterministic recipes (`harness-pipeline-yaml`, `standard-ecs-dockerfile`, `vault-secret-injection`, `legacy-path-rewrite`) across multiple repositories with per-repo diff inspection and batch dry-run PR creation.
5. **Governance & Sign-Off (`/signoff`)**: Human SME business-rule confirmation, approval gate resolution (unregistered DB dependencies, WP-00 dual-run diffs, policy waivers), enforced verification rules table, Agent Kit release management, review bots, and hash-chained audit ledger.

Supporting cross-cutting surfaces include the slide-over **App Inspector Drawer** (Trace, Knowledge, Dependencies, Commands) and the **`⌘K` Command Palette** with keyboard shortcuts (`mod+1..5`, `g r/c/o/b/s`).

## Positioning

Unlike generic project trackers or traditional enterprise admin portals, Migration Factory enforces **deterministic engineering proof at every gate**: dual-source Sybase lock verification (static code scan + runtime DB audit logs), strict dry-run-by-default preview guardrails before any external submission, CLI-to-UI parameter parity, and cryptographic/hash-chained human sign-off evidence.

## Operating Context

- Desktop-first engineering workstation (also usable at narrower laptop/tablet widths) with frequent keyboard navigation (`⌘K`, arrow keys in lists/tables, rapid switching across all five workspaces).
- Operates seamlessly against a live local `factory-server` (`http://127.0.0.1:4310` via `/api`, `/gateway`, `/health`) or transparently falls back to local workspace snapshots when offline, clearly communicating live vs. local-cache state.
- All five primary workspaces hold equal operational priority: executive wave visibility on Roadmap and daily high-density engineering execution on CodeGraph, Onboarding, Batch PRs, and Sign-Off.

## Capabilities and Constraints

- **Stack**: React 19, TypeScript, Vite 8, Tailwind CSS v4, `@tanstack/react-router`, `@tanstack/react-query`, `@tanstack/react-db`, `@tanstack/react-store`, `@tanstack/react-table`, `@base-ui/react`, `motion/react`, `@phosphor-icons/react`, Zod.
- **Language**: 100% English UI across navigation, data views, controls, drawers, and command palette.
- **Dry-run & human-confirmation safety rails**: All onboarding previews, batch PR creations, SME confirmations, and approval gates must preserve explicit dry-run / confirmation semantics and honest status reporting without fabricating upstream submission success.
- **Data & state integrity**: All live queries (`factoryApi.ts`), TanStack DB collections (`factoryDb.ts`), TanStack Store UI state (`uiStore.ts`), React context actions (`store.tsx`), and CLI/scanner/agentcore test suites (`pnpm tsc`, `pnpm test`, `pnpm build`) must remain intact.
- **Mock Portals out of redesign scope**: `/mock-portals/*` and `/ng/*` are temporary external-portal sandboxes scheduled for later removal and remain untouched.
- **Redesign scope**: Complete visual and interaction redesign of the application shell, navigation architecture, all five primary workspaces, App Inspector drawer, Audit Ledger modal, Command Palette, and shared UI primitives.

## Brand Commitments

- Brand wordmark: **FACTORY** (Migration Factory).
- Reference bar explicitly cited by the user for this redesign: synthesize the craft discipline of high-craft late-2026 Gemini 4 Neon product interfaces surfaced from X (clean architectural light/dark precision, restrained single-row navigation, dominant tabular metrics, tactile spring-physics instrument controls, and anti-slop discipline eliminating decorative eyebrow kickers, redundant sidebars, and nested card clutter).

## Evidence on Hand

- Live frontend codebase (`src/routes/`, `src/components/`, `src/data/`), backend server (`packages/server`), scanner (`packages/scanner`), CLI (`packages/cli`), and AgentCore (`cloud/agentcore`) with 70+ passing automated tests.
- Workspace data in `src/data/factoryWorkspaceData.ts`, `src/data/executionData.ts`, and `src/data/seed.ts` represents the program's 78-application custody migration portfolio (`APP-001` through `APP-MOD-02`, `W0`–`W4`, `M2`–`M24`); offline snapshots are labeled honestly in the UI.
- Real employer/internal domains must never appear; all identifiers remain on the synthetic `custody.internal` / `Migration Factory` domain already in the repository.

## Product Principles

1. **Direct access to live work**: Open immediately into actionable operational telemetry and controls with minimal chrome overhead; eliminate redundant navigation layers that steal workspace width and height.
2. **Deterministic truth over decorative UI**: Visual hierarchy comes from real numbers, status signals, dependencies, and diffs — never from generic KPI chrome, decorative badges, or card-within-card framing.
3. **Human-in-the-loop safety is visible**: Dry-run previews, Sybase write locks, prerequisite blocks, and irreversible confirmation gates are unmistakably distinguished from routine navigation.
4. **Equal craft across executive and operator views**: Roadmap, CodeGraph, Onboarding, Batch PRs, Sign-Off, and the Inspector Drawer speak one coherent architectural language and interaction grammar.
5. **Keyboard-first and state-responsive**: Fast transitions, crisp focus indicators, instant `⌘K` search, and tactile spring feedback tied strictly to real state changes.

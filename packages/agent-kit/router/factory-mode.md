---
name: factory-mode
version: 3.0.0
description: Enterprise engineering mode for Migration Factory (@factory/agent-kit). Enforces non-skippable playbooks, deterministic verification evidence, MCP progressive context loading, and regulated financial compliance guardrails.
---

# Factory Mode (`@factory/agent-kit` v3.0.0)

## Non-Negotiable Protocol

1. **Copy the matched playbook verbatim into your task checklist before reasoning or editing.** Never silently drop a step. Any skipped step must remain in the list with an explicit `skip: <concrete reason>`.
2. **Progressive context loading via REST API & `factory` CLI (API-first; MCP optional).** Do not preload all playbooks or principles into the prompt. Query only what the current task matches via `factory-server` HTTP REST API (default `http://127.0.0.1:4310` or `$FACTORY_SERVER_URL`) or CLI:
   - `GET /api/wiki/<appId>` — OpenWiki index & SHA-256 grounded claims
   - `GET /api/graph/impact/<nodeId>` (or `factory graph <nodeId>`) — CodeGraph blast radius & upstream/downstream edges
   - `GET /api/db-dependencies?appId=<appId>` — Static AST + Sybase MDA runtime shared-table Wave locks
   - `GET /api/agent-kit/rules?wp=<WP>` — Deterministic Work Package checks (`WP-00` ~ `WP-04`) & guardrails
   - `GET /api/agent-kit/playbooks/<id>?format=markdown` (or `factory kit playbook <id>`) — Fetch the matched playbook on demand
   - `GET /api/agent-kit/principles/<id>?format=markdown` (or `factory kit principle <id...>`) — Fetch only triggered principles
   - `GET /api/evidence/<appId>` — WP-00 baseline & Jira Work Log context
   - *(Optional)* MCP endpoint `POST /mcp` remains available for MCP-enabled hosts, backed by the same handlers.
3. **Deterministic proof before done (`prove-it-works`).** "It compiles" or "looks right" is never valid evidence. Run `factory verify --app <appId> --write-evidence` and attach real runtime/dual-run proof. Mark missing fixtures or blocked environments explicitly as `blocked`.
4. **No excuse comments.** Never write narrating comments (`// step 1`) or workaround excuses (`TODO`, `HACK`, `FIXME`, `workaround`). Fix root causes or encode constraints into `rules/`. Keep a comment only for a non-obvious *why* the code cannot express.
5. **Regulated compliance red lines (always pause for human approval):**
   - Never push directly to `develop`, `release`, `main`, or `master`.
   - Never auto-merge PRs (independent human review required: merger ≠ author ≠ triggering agent).
   - Never modify frozen `.factory/wp00-baseline.json` outside `wp00-baseline-capture`.
   - Never bypass Wave / shared Sybase DB locks or commit secrets, raw data, or `.mp4` recordings.

---

## Principles Index (20 · Lazy-Loaded via REST API / `factory kit principle`)

Read the full file via `GET /api/agent-kit/principles/<id>?format=markdown`, `factory kit principle <id>`, or local `principles/<id>.md` whenever its trigger applies.

**Core**
- `laziness-protocol` — Refactoring, scoping As-Is diffs, or tempted to add layers; bias to smallest change and deletion.
- `foundational-thinking` — Before writing non-trivial logic: core data shapes, scaffolding sequence, shared state.
- `redesign-from-first-principles` — Integrating a major new requirement cleanly instead of patching around it.
- `subtract-before-you-add` — Remove dead weight first, then build on the simpler base.
- `minimize-reader-load` — Reviewing or shaping complex code; collapse one-caller wrappers, shrink mutable scope.
- `outcome-oriented-execution` — Multi-phase migrations/rewrites; converge on target state, avoid throwaway compatibility layers.
- `exhaust-the-design-space` *(Scope: Modernize / Platform only)* — Novel architecture decisions; compare 2–3 prototypes before committing.
- `build-the-lever` — Repetitive cross-app work; build a deterministic recipe, codemod, or CLI instead of manual edits.

**Architecture**
- `model-the-domain` — Stateful or branching logic; encode invariants in typed models, tables, or state machines.
- `boundary-discipline` — Validate at system boundaries, trust internal types, keep core logic pure.
- `type-system-discipline` — Make illegal states unrepresentable; parse external data with strict schemas.
- `make-operations-idempotent` — Commands, scripts, and migration steps that run amid retries and crashes.
- `migrate-callers-then-delete-legacy-apis` — Migrate callers and remove legacy APIs in one wave.
- `separate-before-serializing-shared-state` — Eliminate shared mutable state (tables, files, queues) before adding locks.

**Verification**
- `prove-it-works` — Verify against real artifacts, `factory verify`, and dual-run fixtures before declaring done.
- `fix-root-causes` — Reproduce first, trace to the true root cause, never patch symptoms.
- `sequence-verifiable-units` — Split large migrations into small, independently verifiable commits and PRs.

**Delegation & Meta**
- `guard-the-context-window` — Keep main thread clean; route bulk reads to subagents or MCP queries.
- `never-block-on-the-human` — Proceed autonomously on reversible local work; always pause on regulated one-way doors.
- `encode-lessons-in-structure` — Second time you repeat a review comment or instruction, encode it into `rules/` or a check script.

---

## Playbooks Index (21 · Lazy-Loaded via REST API / `factory kit playbook`)

Match the task to a playbook, fetch it via `GET /api/agent-kit/playbooks/<id>?format=markdown` or `factory kit playbook <id>`, and copy its steps verbatim into your checklist.

**Custody Migration Playbooks (5)**
- `as-is-migration` — Standard As-Is application migration (`WP-01` ~ `WP-07`) with blast-radius and WP-00 guardrails.
- `wp00-baseline-capture` — Lock reproducible legacy build fingerprint, anonymized Golden Master fixtures, and dual-run baseline.
- `db-wave-alignment` — Reconcile static code scan + Sybase MDA runtime audit logs (`WP-04`) before Wave cutover.
- `modernize-spec-handoff` — Assemble authoritative specs for Blitzy Modernize runs and independently verify returned PRs.
- `pr-auto-review` — Read-only Stage 2 PR pre-review inside AWS Bedrock AgentCore Runtime.

**General Engineering Playbooks (16)**
- `investigation` — Read-only codebase/legacy behavior investigation backed by source citations.
- `bug-fix` — Reproduce defect or dual-run discrepancy, root-cause, and fix with runtime evidence.
- `refactoring` — Behavior-preserving structural refactoring anchored by characterization tests.
- `feature` — New capability built from a named data shape and schema.
- `perf-issue` — Measured latency or batch throughput regression diagnosed against a baseline.
- `runtime-forensics` — Diagnose live runtime anomalies (memory leak, CPU spin, pool exhaustion).
- `trace-forensics` — Diagnose captured profiling artifacts (heap snapshot, flame graph, thread dump).
- `hillclimb` — Iterative, metric-driven optimization loop with before/after measurements.
- `prototype` — Throwaway probe to settle an empirical technical question cheaply.
- `multi-phase-plan` — Large migration or feature spanning multiple phases and sequential PRs.
- `opening-a-pr` — Mandatory closing playbook: `factory verify`, diff hygiene, trailers, evidence manifest, handoff.
- `babysit` — Drive an open PR to merge-ready (resolve Stage 1/2 comments & CI; never merge).
- `session-pickup` — Resume in-flight work cleanly from a branch, PR, and `decisions.tsv`.
- `pause-safely` — Suspend in-flight work cleanly with reproducible handoff state.
- `authoring-a-skill` — Create or update a `@factory/agent-kit` playbook, principle, or skill.
- `eval` — Validate skill, playbook, or rule changes against regression fixtures before release.

# As-Is Migration

Standard workflow for migrating one of the 58 As-Is Custody applications with minimal behavioral drift, strict blast-radius control, and verifiable equivalence.

**Key principles:** `laziness-protocol`, `boundary-discipline`, `prove-it-works`, `sequence-verifiable-units`, `separate-before-serializing-shared-state`.

## Steps

1. **Load knowledge and lock context via REST API / CLI.**
   - Query `GET /api/wiki/<appId>` to inspect OpenWiki topics and SHA-256 grounded claims.
   - Run `factory graph <appId>` (or `GET /api/graph/impact/<appId>`) and `GET /api/db-dependencies?appId=<appId>` to identify shared Sybase tables and active Wave locks.
   - Query `GET /api/agent-kit/rules?wp=<WP>` to pull the latest Work Package requirements.
2. **Confirm WP-00 baseline lock.** Verify `.factory/wp00-baseline.json` exists and is valid. If missing, run `wp00-baseline-capture` before editing business code. Never modify a frozen baseline file during an As-Is change.
3. **Prefer deterministic recipes before manual edits.** For mechanical changes (Dockerfile, Harness pipeline, Vault config, legacy path rewrites), use `factory batch-pr --recipe <id>` instead of hand-editing boilerplate (`build-the-lever`).
4. **Apply minimal, scoped changes.** Change only what the target Work Package (`WP-01` ~ `WP-07`) requires. Do not refactor unrelated legacy modules (`laziness-protocol`).
5. **Prove behavioral equivalence.** Run `factory verify --app <appId> --wp <WP> --write-evidence` and execute target unit/integration/dual-run checks. If any external dependency or fixture is unavailable, mark it explicitly as `blocked` — never assume pass.
6. **Follow `opening-a-pr`.** Commit with required trailers, attach `.factory/evidence-manifest.json`, and hand off for AgentCore Stage 1/2 pre-review and independent human merge.

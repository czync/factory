# PR Auto Review (AgentCore Stage 2 · Read-Only)

Executed inside AWS Bedrock AgentCore Runtime (Firecracker MicroVM · VPC Mode) under Cedar `READ_ONLY_PR_COMMENT` policy. Evaluates both Copilot Squad and Blitzy PRs without ever pushing or merging.

**Key principles:** `prove-it-works`, `fix-root-causes`, `boundary-discipline`, `minimize-reader-load`.

## Steps

1. **Gate on Stage 1 first.** Confirm Stage 1 (`factory verify` using the exact same Artifactory `@factory/agent-kit` version) passed. If Stage 1 failed, emit structured remediation comments and stop without burning LLM tokens. Only newly added diff lines trigger `GUARD-SECRET` so legacy untouched lines do not force As-Is scope creep.
2. **Enforce convergence before invoking the LLM (max 3 rounds).**
   - **Round 1:** Review the full prioritized diff (`baseSha..headSha`, skipping lockfiles/generated artifacts and prioritizing CI/Harness/Dockerfile/COBOL/SQL). Group recurring defects by **class of bug** so the author can fix all occurrences in one pass.
   - **Rounds 2–3:** Switch to **incremental re-review** (`previousReviewedHeadSha..headSha`) with open findings from prior rounds. Never re-report findings already recorded as `dismissed_fp`, `intentional`, or `pre_existing`.
   - **Round > 3:** Hard circuit-breaker — skip Stage 2 LLM and emit `CONVERGENCE_LIMIT_REACHED` (`escalatedToHuman: true`) so an engineer reassesses the approach instead of allowing infinite agent-to-agent loops.
3. **Load targeted context via `factory-server` REST API (or Gateway MCP) + repo `.factory/REVIEW.md`.**
   - Query `knowledge_graph_impact`, `knowledge_index_read`, `factory_db_dependencies`, `agentkit_rules` (all WPs), `agentkit_playbook` (`pr-auto-review`), and `pr_evidence_context`.
   - Load optional repo-local `.factory/REVIEW.md` (or `REVIEW.md`) plus PR intent (`prTitle` / `prBody` testing & rollback plan).
4. **Classify risk tier (`quick` / `standard` / `deep`) and run focused read-only checks:**
   - **`quick`** (small docs/config PRs): fast regression & intent pass, zero nitpicks.
   - **`standard`** (routine As-Is PRs): single-pass semantic, blast-radius, security, and evidence review.
   - **`deep`** (Blitzy PRs, >1,000 added lines, >25 files, shared Sybase tables, or `.github/workflows` / `.harness` / `Dockerfile` / COBOL / SQL / auth-vault paths): full multi-domain pass **plus** an independent false-positive verifier pass over candidate `HIGH`/`CRITICAL` findings with exact source snippets.
   - Four explicit review lenses: **Blast-Radius**, **Migration-Semantics**, **Security Review (`SECURITY_REVIEW`)**, and **Contract & Evidence (`WP-00` / `runtime-verify.json`)**.
5. **Separate `introduced` vs `pre_existing` and filter noise ruthlessly.**
   - Every finding carries `origin: "introduced" | "pre_existing"`, `actionability: "blocking" | "nit" | "info"`, and a deterministic `fingerprint`.
   - Only `introduced` blocking findings (`HIGH`/`CRITICAL`, or `MEDIUM+` `SECURITY_REVIEW`) override the verdict to `CHANGES_REQUESTED`. `pre_existing` findings are surfaced as non-blocking tech debt so As-Is PRs stay atomic.
   - Record human dispositions (`fixed`, `dismissed_fp`, `intentional`, `ignored`) via `POST /api/agentcore/reviews/:reviewId/findings/:fingerprint/disposition` to feed noise metrics (`GET /api/agentcore/reviews/metrics`) and suppress repeat false positives.
6. **Post structured 30-second human review packet.** Output Risk Tier, Round/Diff Scope, a concise 30-second Change Explainer (changed slice, affected COBOL/SQL/shared tables, rollback path), Stage 1 + Runtime Verify + verified findings (or explicit "No blocking issues found"). Leave final merge strictly to independent human approval (Low/Medium = 1 human; High = 2 humans including SME/DBA; GHE branch protection must dismiss stale approvals on new commits).

# PR Auto Review (AgentCore Stage 2 · Read-Only)

Executed inside AWS Bedrock AgentCore Runtime (Firecracker MicroVM · VPC Mode) under Cedar `READ_ONLY_PR_COMMENT` policy. Evaluates both Copilot Squad and Blitzy PRs without ever pushing or merging.

**Key principles:** `prove-it-works`, `fix-root-causes`, `boundary-discipline`, `minimize-reader-load`.

## Steps

1. **Gate on Stage 1 first.** Confirm Stage 1 (`factory verify` using the exact same Artifactory `@factory/agent-kit` version) passed. If Stage 1 failed, emit structured remediation comments and stop without burning LLM tokens.
2. **Load targeted context via `factory-server` REST API (or optional Gateway MCP).**
   - Query `GET /api/graph/impact/<nodeId>` on changed files/symbols to compute blast radius.
   - Query `GET /api/wiki/<appId>` and `GET /api/db-dependencies?appId=<appId>` for semantic and shared-table context.
   - Query `GET /api/evidence/<appId>` to inspect `WP-00` baseline status and Jira Work Log.
3. **Run three focused read-only checks:**
   - **Blast-Radius Check:** Flag out-of-scope refactors in As-Is PRs or unapproved touches to frozen `.factory/wp00-baseline.json`.
   - **Migration-Semantics Check:** Flag subtle Sybase-to-Oracle SQL, Solaris-to-Linux path/shell, charset, or COBOL/JIL behavioral hazards backed by concrete line citations.
   - **Contract & Evidence Check:** Verify `.factory/evidence-manifest.json` (`evidence_sha256`), Commit Trailers, and external `WP-00` dual-run proof.
4. **Filter noise ruthlessly.** Report only issues backed by concrete code lines, graph edges, or reproducible check output. Never file stylistic nitpicks already governed by linters.
5. **Post structured PR comment and commit status.** Output a concise 30-second human review packet (Stage 1 status, WP-00 parity, blast radius, actionable findings) and leave final merge strictly to an independent human reviewer.

# Babysit a PR

Drive an open PR to merge-ready: resolve conflicts, triage AgentCore PR Auto Reviewer and human comments, and get Harness CI green. Never merge the PR yourself.

## Steps

1. **Inspect PR state.** Check branch divergence, Harness CI status, AgentCore PR Auto Reviewer comments (Stage 1 deterministic + Stage 2 knowledge-augmented), and human review threads.
2. **Resolve Stage 1 deterministic failures first.** Run `factory verify --app <appId> --write-evidence` locally. Stage 1 failures (forbidden patterns, missing trailers, schema drift, diff guard violations) are hard blockers; fix root causes before touching Stage 2 comments.
3. **Triage Stage 2 & automated review comments skeptically.** Automated reviewers catch real defects and also produce false positives. For each comment:
   - Verify against actual source code, `GET /api/graph/impact/<nodeId>` (or `factory graph <nodeId>`), and `GET /api/db-dependencies?appId=<appId>`.
   - Classify as **Fix** (real bug, SQL/OS semantic hazard, or blast-radius breach), **Dismiss** (false positive with concrete evidence from code/claims), or **Ask** (genuine business/SME ambiguity).
4. **Apply fixes in verifiable units.** Fix each confirmed issue at its root cause, re-run tests and `factory verify --app <appId> --write-evidence`, and push clean commits with valid trailers.
5. **Check for crystallization opportunities.** If a failure moved from `Red → Green` due to a recurring legacy pattern (e.g., Sybase syntax, Solaris path, JIL quirk), note it for `skills/reflect-crystallize.md` so it can be encoded into `rules/` in a follow-up `@factory/agent-kit` PR.
6. **Report merge-ready evidence.** Present the updated evidence summary (CI green, `evidence-manifest.json` SHA-256, resolved/dismissed threads, remaining human sign-offs) and pause for independent human approval and merge.

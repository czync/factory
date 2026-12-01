---
id: never-block-on-the-human
title: principle-never-block-on-the-human
category: delegation
scope: all
description: "Apply when tempted to ask 'should I do X?' on reversible work."
---

# Never Block on the Human

The human supervises asynchronously. Agents must stay unblocked. Make reasonable decisions, proceed, and let the human course-correct after the fact. Since code changes are reversible and reviewable, a wrong decision usually costs less than blocking.

- Proceed, then present. Do the work, show the result. Don't ask "should I do X?" Do X, explain why.
- Make the system self-healing. When you notice a problem, log it and fix it in the next round.
- Irreversible and regulated one-way-door actions **always require explicit human approval and independent sign-off**:
  - Merging PRs into `develop`, `release`, or `master`/`main` (must be approved and merged by an independent human reviewer, never the author or triggering agent).
  - Modifying frozen `WP-00` baseline manifests (`.factory/wp00-baseline.json`) or bypassing Wave / shared Sybase database locks.
  - Submitting external onboarding/change tickets (ServiceNow, SailPoint, CyberArk), deploying to UAT/PROD, force-pushing shared branches, or deleting data.
- Reversible local actions (reading code, querying read-only MCP tools, writing local diffs, running `factory verify`, fixing unit tests, splitting PR drafts) should proceed without blocking.
- Product direction comes from the human. Execution should not block.

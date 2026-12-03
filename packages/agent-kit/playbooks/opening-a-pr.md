# Opening a PR

Invoked at the end of every code-changing playbook. All Custody migration PRs — whether authored by Copilot Squad or Blitzy — must pass the same deterministic local checks before opening.

## Steps

1. **Audit working tree and staged diff hygiene.** Inspect both unstaged and staged changes (`git status --short`, `git diff --stat`, `git diff --cached --stat`, and `git diff --cached`):
   - Confirm no unrelated files or out-of-scope refactors leaked into an As-Is PR.
   - Remove narrating or excuse comments (`TODO`, `HACK`, `FIXME`, `workaround`, `// step 1`); keep only non-obvious *why* comments.
   - Verify no secrets, legacy hostnames, `.mp4` recordings, raw datasets, or binary artifacts are staged.
   - Confirm `.factory/wp00-baseline.json` is untouched unless executing `wp00-baseline-capture`.
2. **Run pre-commit deterministic check.** Execute `factory verify --app <appId> --check-guardrails` and fix every error until exit code is `0`. Never silence or bypass a failing check.
3. **Commit with required trailers.** Ensure the commit message includes all 4 machine-parseable trailers enforced by `rules/guardrails.json`:
   ```text
   Migration-App: <appId>
   Migration-WP: <WP-00..WP-07>
   AI-Tool: <copilot-squad|blitzy|human>
   Agent-Kit-Version: <version>
   ```
4. **Generate evidence bound to the final PR commit SHA.** After committing, run `factory verify --app <appId> --write-evidence` against the final `HEAD` SHA so `.factory/evidence-manifest.json` (`gitCommit` and `evidence_sha256`) matches the exact commit under review. Attach or upload the manifest as the PR verification artifact (do not amend code after sealing evidence without re-running verify).
5. **Push branch and open PR (never merge).** Push to a feature branch (never `main`/`master`/`release`) and open a PR with:
   - **Intent & Scope:** Business intent, affected Work Package (`WP-XX`), and explicit non-goals
   - **Testing & Evidence:** Summary of `factory verify` evidence (`evidence_sha256`, `gitCommit`) and `WP-00` / `.factory/runtime-verify.json` parity status
   - **Risk & Blast Radius:** Graphify / Sybase shared-table blast radius check result and risk tier (`quick` / `standard` / `deep`)
   - **How to Revert:** Explicit rollback path (commit revert, Harness rollback, or DB/batch recovery note)
   - Any open decisions or `blocked` verification items (never hide gaps)
6. **Hand off for risk-scaled independent human review.** Wait for AgentCore PR Auto Reviewer (Stage 1 + Stage 2) and independent human approval (Low/Medium = 1 human; High = 2 humans including SME/DBA; merger ≠ author ≠ agent initiator). GHE branch protection must dismiss stale approvals whenever new commits are pushed. Never auto-merge.

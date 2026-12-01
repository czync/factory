# Authoring or Modifying a Kit Asset

Workflow for adding or updating a playbook, principle, skill, or deterministic rule inside `@factory/agent-kit`.

**You own the asset's precision.** Agent-facing prose has a higher bar than human prose; vague sentences become brittle instructions.

## Steps

1. **Apply `encode-lessons-in-structure` first.** Before adding Markdown prose, verify whether the constraint belongs in `rules/work-packages.json`, `rules/guardrails.json`, `schemas/*.schema.json`, or `packages/cli` instead.
2. **Follow `@factory/agent-kit` conventions:**
   - `skills/*.md` and `principles/*.md` must include YAML frontmatter (`id`, `name`/`title`, `description`).
   - `playbooks/*.md` must contain numbered, verifiable steps and never reference host-specific private tools or auto-merge actions.
   - Register any new playbook or principle in `packages/agent-kit/manifest.json` and `packages/agent-kit/router/factory-mode.md`.
3. **Validate integrity locally.**
   - Confirm every file referenced in `manifest.json` and `router/factory-mode.md` exists.
   - Run `pnpm tsc && pnpm lint && pnpm factory kit sync --dry-run`.
   - Verify REST API and CLI consumption (`factory kit playbook <id> --offline` / `factory kit principle <id> --offline`).
4. **Run `opening-a-pr`.** Commit with required trailers and hand off for independent human review.

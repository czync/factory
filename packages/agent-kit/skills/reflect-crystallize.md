---
id: reflect-crystallize
name: Reflect & Crystallize
description: Promote Red-to-Green migration fixes into deterministic rules, schemas, or batch recipes in @factory/agent-kit.
---

# Reflect & Crystallize (`Red → Green` Rule Promotion)

Triggered after a PR transitions from `Red → Green` (Stage 1/2 rejection, Harness CI failure, or human review correction) to prevent the same defect from recurring across the 78 Custody applications.

## Steps

1. **Classify the root cause.** Determine whether the issue was caused by a missing deterministic check, a schema gap, a reusable migration recipe, or an ambiguous playbook step.
2. **Apply `encode-lessons-in-structure` (bottom-up priority):**
   - **Priority 1 (Deterministic Rule):** Can it be caught statically in `rules/work-packages.json`, `rules/guardrails.json`, or `packages/scanner`? If yes, add a rule with an explicit `remediation` guide.
   - **Priority 2 (Schema Contract):** Can it be prevented by tightening `schemas/*.schema.json`? If yes, update the schema.
   - **Priority 3 (Batch Recipe):** Is it a mechanical fix applicable to 3+ apps? If yes, add a template/recipe in `manifest.json`.
   - **Priority 4 (Playbook / Principle Text):** Only if machine verification is impossible, update the minimal lines in `playbooks/` or `principles/`.
3. **Open a `@factory/agent-kit` PR.** Never hot-edit local copies in target repositories. Submit the change to `@factory/agent-kit`, add a regression case under `evals/`, bump SemVer, and publish via Artifactory.

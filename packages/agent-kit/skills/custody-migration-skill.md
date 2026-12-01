---
id: custody-migration-skill
name: Custody Cloud Migration Skill
description: Entry skill delegating Custody application migration tasks to factory-mode via REST API and CLI.
---

# Custody Cloud Migration Skill (`@factory/agent-kit` v3.0.0)

This skill delegates to **`router/factory-mode.md`** (`factory-mode`).

When modifying any of the 78 Custody applications, follow `factory-mode` strictly using the `factory-server` REST API and CLI (MCP `/mcp` remains available as an optional transport):

1. Query `GET /api/wiki/<appId>` to load the OpenWiki index and inspect SHA-256 verified grounded claims.
2. Run `factory graph <nodeId>` (or `GET /api/graph/impact/<nodeId>`) and `GET /api/db-dependencies?appId=<appId>` to verify shared Sybase tables and Wave locks.
3. Query `GET /api/agent-kit/rules?wp=<WP>` to fetch the latest Work Package requirements and deterministic guardrails.
4. Run `factory kit playbook <id>` (or `GET /api/agent-kit/playbooks/<id>?format=markdown`) and copy its steps verbatim into your checklist.
5. Never push directly to `main`, `master`, or `release`, and never auto-merge. Use `factory batch-pr` for mechanical templates and `factory verify --app <appId> --write-evidence` before opening a PR.

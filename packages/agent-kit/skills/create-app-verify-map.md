---
id: create-app-verify-map
name: Create Application Verification Map
description: Build and validate a reusable per-application verification map (.factory/verify-map.md) for Custody workloads.
---

# Create Application Verification Map

Build a reusable, per-application Verification Map (`.factory/verify-map.md`) so agents do not write ad-hoc, throwaway verification scripts on every task.

## Steps

1. **Enumerate all entry points.** List every externally observable surface of the application: AutoSys JIL batch jobs, MQ queues, REST/SOAP endpoints, CLI commands, and Sybase stored procedures.
2. **Document deterministic verification steps.** For each entry point, record:
   - Exact command or trigger to run in an isolated environment
   - Required seed data or `WP-00` Golden Master fixture reference (S3 URI, never committed to Git)
   - Expected observable output (exit code, table diff, stdout/stderr, response payload)
   - Known gotchas (charset, Solaris/Linux env vars, timezone, Vault mount path)
3. **Run the full loop once.** A Verification Map is only a draft until every documented entry point completes `setup → execute → capture evidence → cleanup` end to end.
4. **Keep it fresh.** Re-run and update `.factory/verify-map.md` whenever a PR alters entry points or job schedules.

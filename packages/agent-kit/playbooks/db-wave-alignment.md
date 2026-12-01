# Database & Wave Lock Alignment (WP-04)

Cross-verify static code references against Sybase MDA runtime audit logs so no application cuts over before its upstream shared tables are migrated.

**Key principles:** `separate-before-serializing-shared-state`, `boundary-discipline`, `prove-it-works`.

## Steps

1. **Query dual-source ledger via REST API / CLI.** Call `GET /api/db-dependencies?appId=<appId>` and `GET /api/graph/impact/<appId>` (or `factory graph <appId>`).
2. **Run local static scan.** Execute `factory graph <appId>` / `factory scan` to extract COBOL, SQL, and AutoSys JIL table read/write references.
3. **Reconcile discrepancies.** Compare static hits against Sybase MDA runtime audit logs (`CODE_STATIC | DB_RUNTIME_LOG | BOTH | HUMAN_CONFIRMED`). Investigate every mismatch (dynamic SQL, dead code, stored procedure indirection).
4. **Enforce Wave ordering ("Data first, App second").** Verify every upstream shared table is either migrated in an **earlier Wave**, or — if scheduled in the **same Wave** — has verified status `READY`/`MIGRATED` (or an explicit cutover runbook dependency ensuring the table migrates and passes dual-run before the application cuts over). Flag any `Wave-Unknown` or unsequenced same-Wave table dependency as a hard blocker.
5. **Record alignment evidence.** Write verified alignment output to `.factory/wp04-db-alignment.json` and run `factory verify --app <appId> --wp WP-04 --write-evidence`.

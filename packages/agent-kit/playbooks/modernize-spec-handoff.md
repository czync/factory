# Modernize Spec Handoff (Blitzy)

Prepare authoritative migration specs for black-box Modernize execution (Blitzy) and rigorously verify returned PRs against Factory ground truth.

**Key principles:** `model-the-domain`, `prove-it-works`, `boundary-discipline`, `outcome-oriented-execution`.

## Steps

1. **Assemble authoritative input spec.** Pull `GET /api/wiki/<appId>`, `GET /api/db-dependencies?appId=<appId>`, `GET /api/evidence/<appId>`, and SME-confirmed business rules from Factory Control Plane.
2. **Define falsifiable acceptance criteria.** Every handoff spec must specify: target architecture, non-negotiable invariants, frozen `WP-00` Golden Master fixtures, and required `.factory/evidence-manifest.json` fields.
3. **Verify returned PR independently (zero self-attestation).** Never trust a black-box PR description alone:
   - Run `factory verify --app <appId> --write-evidence` (Stage 1 deterministic gate).
   - Verify `WP-00` dual-run parity (`parityPassed: true`, zero unexplained diff clusters).
   - Check `decisions.tsv` for unresolved tradeoffs or `blocked` items.
4. **Capture long-lived team knowledge.** Once the modernized PR passes verification and is merged by an independent human reviewer, trigger Knowledge Builder (Graphify + OpenWiki) so the team owns 100% of the post-migration knowledge graph.

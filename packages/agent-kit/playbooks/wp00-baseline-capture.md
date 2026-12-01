# WP-00 Baseline Capture

Lock a reproducible legacy build fingerprint, anonymized Golden Master sample dataset, and dual-run equivalence baseline before touching application code.

**Key principles:** `prove-it-works`, `make-operations-idempotent`, `encode-lessons-in-structure`.

## Steps

1. **Verify legacy build reproducibility.** Inventory floating dependencies and archive approved artifacts to Artifactory. Record deterministic build fingerprint SHA-256.
2. **Capture representative business fixtures.** Sample batch pre/post table snapshots, online/MQ payloads, or Sybase stored procedure invocations covering happy paths and edge cases.
3. **Anonymize and store out-of-repo.** Apply deterministic format-preserving masking and upload Golden Master datasets to controlled S3 (Object Lock). Never commit raw datasets, credentials, or `.mp4` recordings to Git.
4. **Seal `.factory/wp00-baseline.json`.** Run `factory verify --init-baseline --app <appId> --golden-master-report <report.json>` and validate against `schemas/wp00-baseline.schema.json`.
5. **Verify idempotency and parity.** Re-run the baseline comparator against the legacy binary to confirm zero noise / zero unexpected diff clusters before unlocking downstream `WP-01` ~ `WP-07` work.

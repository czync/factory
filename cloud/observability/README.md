# Day-1 Multi-Account Observability & Golden Base Images

Day-1 IaC modules, OTel/Sloth configs, and 3-tier Golden Base Docker Images designed for **Migration Factory** onboarding across multi-account AWS ECS workloads (Java / .NET / legacy C++) + RDS for Oracle (migrating from Sybase) + Corporate Splunk.

## Structure

```text
cloud/observability/
├── terraform/modules/
│   ├── observability-hub/              # Deploy once in the central Hub observability account
│   ├── observability-spoke-baseline/   # Factory deploys once per business AWS account
│   └── ecs-service-observability/      # Factory embeds in EVERY ECS service (schema-enforced)
├── configs/
│   ├── otel-collector-ecs.yaml         # Shared ADOT config: AMP + X-Ray + Splunk HEC + Hub Error Mirror + Wide Events
│   └── sloth-slo-template.yaml         # Multi-window burn-rate SLO template compiled in CI
└── docker/
    ├── base-java/Dockerfile            # Tier 1: OTel Java Agent + Pyroscope + JFR ring buffer + OOM hook
    ├── base-dotnet/Dockerfile          # Tier 2: OTel .NET CLR auto-instrumentation + crash minidump
    ├── base-cpp/Dockerfile             # Tier 3: Legacy C++ core dump capture + build commit metadata
    └── diag-sidecar/                   # Zero-privilege snapshot shipper (/var/diag -> Hub S3, no CAP_SYS_PTRACE)
```

## Factory Day-1 Onboarding Order

1. **Hub Account (Once per env)**: Apply `terraform/modules/observability-hub` to create central AMP, CloudWatch OAM Sink, Diag S3 store (7d/14d TTL), DynamoDB Change Ledger, EventBridge Alerts Bus, and Hub Investigator Read-Only Role.
2. **Spoke Business Account (Once per app account)**: Apply `terraform/modules/observability-spoke-baseline` to link CloudWatch OAM, forward CloudWatch Alarms to Hub EventBridge, provision the Path B1 cross-account Read-Only AssumeRole (zero write / zero sensitive data), and publish `otel-collector-ecs.yaml` to SSM Parameter Store.
3. **Every Migrated ECS Service**:
   - Build app container `FROM` the matching Golden Base Image (`base-java`, `base-dotnet`, or `base-cpp`) via Factory's `standard-ecs-dockerfile` batch recipe.
   - Include `terraform/modules/ecs-service-observability` in the service's Terraform to enforce canonical tags, attach least-privilege telemetry IAM, wire ADOT + Diag Sidecars, and register baseline alarms.
   - Compile `slo.yaml` with `sloth generate` in CI and publish the generated rule group to Hub AMP.

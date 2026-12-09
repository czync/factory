# KeepHQ Alert Correlation & Routing Workflows

Declarative YAML workflows for self-hosted **KeepHQ** running in the central Hub observability account:

1. `01-correlate-and-investigate.yaml`: Receives deduplicated alerts from **Hub AMP (Sloth SLO)** and **Spoke CloudWatch Alarms (via Hub EventBridge)**, correlates cascading alerts sharing the same `(service_name, env, rds_instance_id)` window, and triggers the read-only **Sherlock Investigation Agent** within 60 seconds.
2. `02-route-teams-and-servicenow.yaml`: Routes the evidence-backed RCA report from Sherlock to:
   - **Microsoft Teams (Workflows Webhook)** for all severities (`critical` & `warning`) — primary human-in-the-loop control center.
   - **ServiceNow** strictly for deduplicated `critical` (`p0`/`p1`) incidents — creates/updates incident with RCA evidence and never auto-closes on recovery (appends work note only for human verification).

> Note: Microsoft deprecated legacy O365 Incoming Webhook Connectors. Always configure the Teams provider with a **Teams Workflows Webhook** URL stored in AWS Secrets Manager.

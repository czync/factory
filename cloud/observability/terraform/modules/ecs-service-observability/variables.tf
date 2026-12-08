# === Mandatory Canonical Metadata Schema (Enforced at terraform plan time) ===

variable "service_name" {
  type        = string
  description = "Canonical lowercase kebab-case service name (must match Factory registry)."
  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{2,48}$", var.service_name))
    error_message = "service_name must be lowercase kebab-case (3-49 chars, e.g. custody-order-settlement)."
  }
}

variable "domain" {
  type        = string
  description = "Business domain identifier (e.g. core-custody, settlement, pricing)."
  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,32}$", var.domain))
    error_message = "domain must be lowercase kebab-case."
  }
}

variable "env" {
  type = string
  validation {
    condition     = contains(["dev", "qa", "uat", "prod"], var.env)
    error_message = "env must be one of: dev, qa, uat, prod."
  }
}

variable "tier" {
  type        = string
  description = "Service criticality tier governing SLO targets and ServiceNow escalation."
  validation {
    condition     = contains(["p0", "p1", "p2"], var.tier)
    error_message = "tier must be one of: p0, p1, p2."
  }
}

variable "owner_team" {
  type        = string
  description = "Owning engineering / DevOps team name (maps to ServiceNow assignment group & Teams channel)."
  validation {
    condition     = length(trimspace(var.owner_team)) >= 2
    error_message = "owner_team must not be empty."
  }
}

variable "runtime_lang" {
  type        = string
  description = "Primary container runtime language selecting the Golden Base Image instrumentation."
  validation {
    condition     = contains(["java", "dotnet", "cpp"], var.runtime_lang)
    error_message = "runtime_lang must be one of: java, dotnet, cpp."
  }
}

variable "db_engine" {
  type        = string
  description = "Primary backing database engine (tracks Sybase -> Oracle migration)."
  validation {
    condition     = contains(["sybase", "oracle", "none"], var.db_engine)
    error_message = "db_engine must be one of: sybase, oracle, none."
  }
}

variable "app_tier_mode" {
  type        = string
  default     = "zero-code-legacy"
  description = "zero-code-legacy (58 unmodified apps, 5 external surfaces) or modernized-diag (8 apps exposing /internal/diag/*)."
  validation {
    condition     = contains(["zero-code-legacy", "modernized-diag"], var.app_tier_mode)
    error_message = "app_tier_mode must be either zero-code-legacy or modernized-diag."
  }
}

# === ECS / RDS / Hub Wiring ===

variable "ecs_cluster_name" {
  type = string
}

variable "ecs_service_name" {
  type = string
}

variable "ecs_task_role_name" {
  type        = string
  description = "Name of the ECS Task Role to attach least-privilege Hub telemetry egress policy."
}

variable "rds_instance_id" {
  type        = string
  default     = ""
  description = "Optional RDS for Oracle DBInstanceIdentifier associated with this service."
}

variable "hub_amp_workspace_arn" {
  type = string
}

variable "hub_diag_store_bucket_name" {
  type = string
}

variable "hub_diag_store_bucket_arn" {
  type = string
}

variable "spoke_otel_config_ssm_arn" {
  type = string
}

variable "splunk_hec_token_secret_arn" {
  type = string
}

variable "otel_collector_image" {
  type    = string
  default = "public.ecr.aws/aws-observability/aws-otel-collector:v0.41.2"
}

variable "diag_sidecar_image" {
  type        = string
  description = "Internal ECR URI for the zero-privilege diagnostic snapshot shipper sidecar."
}

variable "pyroscope_server_address" {
  type        = string
  default     = ""
  description = "Optional Hub Pyroscope internal endpoint (e.g. http://pyroscope.obs.custody.internal:4040)."
}

variable "java_custom_otel_methods" {
  type        = string
  default     = ""
  description = "Optional zero-code OTel Java method tracing spec (e.g. com.custody.pricing.Engine[calculate])."
}

variable "extra_tags" {
  type    = map(string)
  default = {}
}

variable "name_prefix" {
  type    = string
  default = "obs"
}

variable "env" {
  type = string
  validation {
    condition     = contains(["dev", "qa", "uat", "prod"], var.env)
    error_message = "env must be one of: dev, qa, uat, prod."
  }
}

variable "aws_org_id" {
  type        = string
  description = "AWS Organizations ID (o-xxxxxxxxxx)."
}

variable "hub_oam_sink_arn" {
  type        = string
  description = "Hub CloudWatch OAM Sink ARN."
}

variable "hub_alerts_event_bus_arn" {
  type        = string
  description = "Hub EventBridge alerts bus ARN."
}

variable "hub_investigator_role_arn" {
  type        = string
  description = "Hub Investigation Agent IAM role ARN."
}

variable "hub_amp_remote_write_url" {
  type        = string
  description = "Hub AMP Remote Write URL."
}

variable "hub_diag_store_bucket_name" {
  type        = string
  description = "Hub S3 bucket name for error-only log mirror and diagnostic summaries."
}

variable "spoke_readonly_role_name" {
  type    = string
  default = "obs-spoke-investigator-readonly"
}

variable "assume_role_external_id" {
  type        = string
  sensitive   = true
  description = "ExternalId required when Hub investigator assumes the Spoke read-only role."
}

variable "splunk_hec_url" {
  type        = string
  description = "Corporate Splunk HEC endpoint URL for 100% full log delivery."
}

variable "splunk_default_index" {
  type        = string
  default     = "custody_app_logs"
  description = "Default Splunk index for application logs."
}

variable "otel_config_template_path" {
  type        = string
  description = "Path to otel-collector-ecs.yaml template."
}

variable "business_landing_bucket_arns" {
  type        = list(string)
  default     = []
  description = "Optional S3 landing bucket ARNs where Path B1 is allowed ListBucket metadata checks (never GetObject)."
}

variable "extra_tags" {
  type    = map(string)
  default = {}
}

variable "name_prefix" {
  type        = string
  default     = "obs"
  description = "Resource naming prefix for central observability resources."
}

variable "env" {
  type        = string
  description = "Environment identifier (dev, qa, uat, prod)."
  validation {
    condition     = contains(["dev", "qa", "uat", "prod"], var.env)
    error_message = "env must be one of: dev, qa, uat, prod."
  }
}

variable "aws_org_id" {
  type        = string
  description = "AWS Organizations ID (o-xxxxxxxxxx) used to restrict cross-account access."
  validation {
    condition     = can(regex("^o-[a-z0-9]{10,32}$", var.aws_org_id))
    error_message = "aws_org_id must match AWS Organizations ID format (o-xxxxxxxxxx)."
  }
}

variable "spoke_readonly_role_name" {
  type        = string
  default     = "obs-spoke-investigator-readonly"
  description = "Standardized read-only IAM role name deployed in every spoke business account."
}

variable "error_log_retention_days" {
  type        = number
  default     = 7
  description = "Retention period (days) for hub-side error-only log mirror."
}

variable "diag_snapshot_retention_days" {
  type        = number
  default     = 14
  description = "Retention period (days) for JFR/OOM/CoreDump text summaries."
}

variable "extra_tags" {
  type        = map(string)
  default     = {}
  description = "Optional extra AWS resource tags."
}

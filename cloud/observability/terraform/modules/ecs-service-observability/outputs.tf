output "standard_tags" {
  value       = local.standard_tags
  description = "Canonical AWS resource tags enforced by Migration Factory."
}

output "app_otel_env_vars" {
  value       = local.app_otel_env_vars
  description = "Standardized OTel / Pyroscope / JFR / .NET / C++ environment variables to merge into the primary ECS app container."
}

output "app_diag_mount_point" {
  value       = local.diag_mount_point
  description = "Mount point (/var/diag) to add to the primary ECS app container for zero-privilege snapshot sharing."
}

output "diag_volume" {
  value       = local.diag_volume
  description = "ECS task ephemeral volume definition to include in aws_ecs_task_definition."
}

output "sidecar_container_definitions" {
  value       = [local.otel_sidecar_container, local.diag_sidecar_container]
  description = "Standardized ADOT OTel Collector + Zero-Privilege Diag Sidecar container definitions to append to ECS Task Definition."
}

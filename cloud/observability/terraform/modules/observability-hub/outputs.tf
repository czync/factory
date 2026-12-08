output "hub_account_id" {
  value       = data.aws_caller_identity.current.account_id
  description = "Hub observability AWS Account ID."
}

output "amp_workspace_id" {
  value       = aws_prometheus_workspace.hub.id
  description = "Central Amazon Managed Prometheus workspace ID."
}

output "amp_workspace_arn" {
  value       = aws_prometheus_workspace.hub.arn
  description = "Central Amazon Managed Prometheus workspace ARN."
}

output "amp_remote_write_url" {
  value       = "${aws_prometheus_workspace.hub.prometheus_endpoint}api/v1/remote_write"
  description = "Central AMP SigV4 Remote Write endpoint URL."
}

output "oam_sink_arn" {
  value       = aws_oam_sink.hub.arn
  description = "Central CloudWatch OAM Sink ARN for Spoke account linking."
}

output "diag_store_bucket_name" {
  value       = aws_s3_bucket.diag_store.id
  description = "Central S3 bucket for error-only log mirror and diagnostic summaries."
}

output "diag_store_bucket_arn" {
  value       = aws_s3_bucket.diag_store.arn
  description = "Central S3 bucket ARN."
}

output "change_ledger_table_name" {
  value       = aws_dynamodb_table.change_ledger.name
  description = "Central DynamoDB change ledger table name."
}

output "alerts_event_bus_arn" {
  value       = aws_cloudwatch_event_bus.alerts.arn
  description = "Central EventBridge bus ARN receiving spoke CloudWatch alarms."
}

output "hub_investigator_role_arn" {
  value       = aws_iam_role.hub_investigator.arn
  description = "Hub Investigation Agent IAM role ARN allowed to assume spoke read-only roles."
}

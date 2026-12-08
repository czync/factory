output "spoke_investigator_readonly_role_arn" {
  value       = aws_iam_role.spoke_investigator_readonly.arn
  description = "Cross-account Path B1 read-only IAM role ARN for this business account."
}

output "otel_config_ssm_parameter_arn" {
  value       = aws_ssm_parameter.otel_collector_config.arn
  description = "SSM Parameter ARN holding the standard ADOT/OTel Collector config."
}

output "otel_config_ssm_parameter_name" {
  value       = aws_ssm_parameter.otel_collector_config.name
  description = "SSM Parameter name holding the standard ADOT/OTel Collector config."
}

output "oam_link_arn" {
  value       = aws_oam_link.to_hub.arn
  description = "CloudWatch OAM Link ARN connecting this spoke to the central hub."
}

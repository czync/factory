terraform {
  required_version = ">= 1.6.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = ">= 5.50.0"
    }
  }
}

data "aws_caller_identity" "current" {}
data "aws_region" "current" {}

locals {
  common_tags = merge(
    {
      ManagedBy = "migration-factory"
      Layer     = "observability-spoke-baseline"
      Env       = var.env
    },
    var.extra_tags
  )
}

# 1. CloudWatch OAM Link — Streams X-Ray traces, CloudWatch metrics & RDS insights to Hub natively
resource "aws_oam_link" "to_hub" {
  label_template  = "$AccountName"
  sink_identifier = var.hub_oam_sink_arn
  resource_types = [
    "AWS::CloudWatch::Metric",
    "AWS::Logs::LogGroup",
    "AWS::XRay::Trace",
    "AWS::ApplicationInsights::Application"
  ]
  tags = local.common_tags
}

# 2. EventBridge Forwarding Rule — Sends all CloudWatch Alarm state changes to Hub EventBridge → KeepHQ
resource "aws_iam_role" "eventbridge_forwarder" {
  name = "${var.name_prefix}-${var.env}-eb-to-hub-role"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "events.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
  tags = local.common_tags
}

resource "aws_iam_role_policy" "eventbridge_forwarder" {
  name = "put-events-to-hub"
  role = aws_iam_role.eventbridge_forwarder.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = "events:PutEvents"
      Resource = var.hub_alerts_event_bus_arn
    }]
  })
}

resource "aws_cloudwatch_event_rule" "cw_alarms_to_hub" {
  name        = "${var.name_prefix}-${var.env}-cw-alarms-to-hub"
  description = "Forward all CloudWatch Alarm state changes to central observability hub."
  event_pattern = jsonencode({
    source      = ["aws.cloudwatch"]
    detail-type = ["CloudWatch Alarm State Change"]
  })
  tags = local.common_tags
}

resource "aws_cloudwatch_event_target" "cw_alarms_to_hub" {
  rule      = aws_cloudwatch_event_rule.cw_alarms_to_hub.name
  target_id = "hub-alerts-bus"
  arn       = var.hub_alerts_event_bus_arn
  role_arn  = aws_iam_role.eventbridge_forwarder.arn
}

# 3. Path B1 Cross-Account Read-Only Investigator Role
# Strictly READ-ONLY: Infra + RDS Performance Insights + Business Workflow Metadata (SQS/StepFn/Batch/S3 metadata/AppConfig).
# ZERO write permissions, ZERO business S3 object reads, ZERO Secrets Manager reads.
resource "aws_iam_role" "spoke_investigator_readonly" {
  name                 = var.spoke_readonly_role_name
  max_session_duration = 3600

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Principal = {
          AWS = var.hub_investigator_role_arn
        }
        Action = "sts:AssumeRole"
        Condition = {
          StringEquals = {
            "sts:ExternalId"     = var.assume_role_external_id
            "aws:PrincipalOrgID" = var.aws_org_id
          }
        }
      }
    ]
  })
  tags = local.common_tags
}

resource "aws_iam_role_policy" "spoke_investigator_b1_readonly" {
  name = "path-b1-infra-and-business-metadata-readonly"
  role = aws_iam_role.spoke_investigator_readonly.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = concat(
      [
        {
          Sid    = "InfraRuntimeAndTopologyReadOnly"
          Effect = "Allow"
          Action = [
            "ecs:DescribeClusters",
            "ecs:DescribeServices",
            "ecs:DescribeTasks",
            "ecs:DescribeTaskDefinition",
            "ecs:ListClusters",
            "ecs:ListServices",
            "ecs:ListTasks",
            "elasticloadbalancing:DescribeLoadBalancers",
            "elasticloadbalancing:DescribeTargetGroups",
            "elasticloadbalancing:DescribeTargetHealth",
            "tag:GetResources",
            "resource-explorer-2:Search",
            "cloudtrail:LookupEvents"
          ]
          Resource = "*"
        },
        {
          Sid    = "RDSAndOracleDatabaseInsightsReadOnly"
          Effect = "Allow"
          Action = [
            "rds:DescribeDBInstances",
            "rds:DescribeDBClusters",
            "rds:DescribeEvents",
            "rds:DescribeDBParameters",
            "pi:DescribeDimensionKeys",
            "pi:GetResourceMetrics",
            "pi:GetDimensionKeyDetails",
            "pi:ListAvailableResourceMetrics",
            "pi:ListAvailableResourceDimensions"
          ]
          Resource = "*"
        },
        {
          Sid    = "BusinessWorkflowQueuesAndBatchReadOnly"
          Effect = "Allow"
          Action = [
            "sqs:ListQueues",
            "sqs:GetQueueAttributes",
            "states:ListStateMachines",
            "states:ListExecutions",
            "states:DescribeExecution",
            "states:GetExecutionHistory",
            "batch:ListJobs",
            "batch:DescribeJobs",
            "appconfig:ListApplications",
            "appconfig:ListEnvironments",
            "appconfig:ListDeployments",
            "appconfig:GetDeployment"
          ]
          Resource = "*"
        }
      ],
      length(var.business_landing_bucket_arns) > 0 ? [
        {
          Sid      = "BusinessLandingS3MetadataOnlyNoObjectRead"
          Effect   = "Allow"
          Action   = ["s3:ListBucket"]
          Resource = var.business_landing_bucket_arns
        }
      ] : []
    )
  })
}

# 4. Shared OTel Collector Config in SSM Parameter Store (consumed by all ECS ADOT sidecars in this account)
resource "aws_ssm_parameter" "otel_collector_config" {
  name        = "/${var.name_prefix}/${var.env}/otel-collector-config"
  description = "Standard ADOT/OTel Collector config for ECS sidecars in this spoke account."
  type        = "String"
  value = templatefile(var.otel_config_template_path, {
    aws_region           = data.aws_region.current.name
    amp_remote_write_url = var.hub_amp_remote_write_url
    splunk_hec_url       = var.splunk_hec_url
    splunk_index         = var.splunk_default_index
    hub_diag_bucket      = var.hub_diag_store_bucket_name
    account_id           = data.aws_caller_identity.current.account_id
    env                  = var.env
  })
  tags = local.common_tags
}

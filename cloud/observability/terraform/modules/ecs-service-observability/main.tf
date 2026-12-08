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

# 1. IAM Policy attached to the ECS Task Role: allows OTel Sidecar + Diag Sidecar to push telemetry to Hub
resource "aws_iam_policy" "ecs_task_observability" {
  name        = "obs-${var.env}-${var.service_name}-task-policy"
  description = "Least-privilege telemetry egress for ${var.service_name} (Hub AMP, X-Ray, Hub S3 diag store)."

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "HubAMPRemoteWrite"
        Effect = "Allow"
        Action = [
          "aps:RemoteWrite",
          "aps:GetSeries",
          "aps:GetLabels",
          "aps:GetMetricMetadata"
        ]
        Resource = var.hub_amp_workspace_arn
      },
      {
        Sid    = "XRayAndCloudWatchOAMTraces"
        Effect = "Allow"
        Action = [
          "xray:PutTraceSegments",
          "xray:PutTelemetryRecords",
          "xray:GetSamplingRules",
          "xray:GetSamplingTargets"
        ]
        Resource = "*"
      },
      {
        Sid    = "HubDiagStorePutObjectOnly"
        Effect = "Allow"
        Action = ["s3:PutObject"]
        Resource = [
          "${var.hub_diag_store_bucket_arn}/error-logs/${var.env}/${var.service_name}/*",
          "${var.hub_diag_store_bucket_arn}/diag-snapshots/${var.env}/${var.service_name}/*"
        ]
      }
    ]
  })

  tags = local.standard_tags
}

resource "aws_iam_role_policy_attachment" "ecs_task_observability" {
  role       = var.ecs_task_role_name
  policy_arn = aws_iam_policy.ecs_task_observability.arn
}

# 2. Baseline CloudWatch Alarms (forwarded automatically to Hub EventBridge → KeepHQ)
resource "aws_cloudwatch_metric_alarm" "ecs_zero_running_tasks" {
  alarm_name          = "${var.env}-${var.service_name}-ecs-zero-running-tasks"
  alarm_description   = "CRITICAL: ${var.service_name} has zero running ECS tasks."
  comparison_operator = "LessThanThreshold"
  evaluation_periods  = 2
  metric_name         = "RunningTaskCount"
  namespace           = "ECS/ContainerInsights"
  period              = 60
  statistic           = "Minimum"
  threshold           = 1
  treat_missing_data  = "breaching"

  dimensions = {
    ClusterName = var.ecs_cluster_name
    ServiceName = var.ecs_service_name
  }

  tags = merge(local.standard_tags, { Severity = "critical", Signal = "availability" })
}

resource "aws_cloudwatch_metric_alarm" "ecs_memory_high" {
  alarm_name          = "${var.env}-${var.service_name}-ecs-memory-high"
  alarm_description   = "WARNING: ${var.service_name} ECS memory utilization exceeded 85%."
  comparison_operator = "GreaterThanThreshold"
  evaluation_periods  = 3
  metric_name         = "MemoryUtilization"
  namespace           = "AWS/ECS"
  period              = 60
  statistic           = "Average"
  threshold           = 85
  treat_missing_data  = "notBreaching"

  dimensions = {
    ClusterName = var.ecs_cluster_name
    ServiceName = var.ecs_service_name
  }

  tags = merge(local.standard_tags, { Severity = "warning", Signal = "saturation" })
}

resource "aws_cloudwatch_metric_alarm" "rds_oracle_cpu_high" {
  count               = var.rds_instance_id != "" ? 1 : 0
  alarm_name          = "${var.env}-${var.service_name}-rds-cpu-high"
  alarm_description   = "CRITICAL: RDS ${var.rds_instance_id} (${var.db_engine}) CPU > 85%."
  comparison_operator = "GreaterThanThreshold"
  evaluation_periods  = 3
  metric_name         = "CPUUtilization"
  namespace           = "AWS/RDS"
  period              = 60
  statistic           = "Average"
  threshold           = 85

  dimensions = {
    DBInstanceIdentifier = var.rds_instance_id
  }

  tags = merge(local.standard_tags, { Severity = "critical", Signal = "db_saturation" })
}

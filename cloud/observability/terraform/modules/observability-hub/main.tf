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
      Layer     = "observability-hub"
      Env       = var.env
    },
    var.extra_tags
  )
}

# 1. Amazon Managed Prometheus (AMP) — Central Metrics & Sloth SLO Rule Engine
resource "aws_prometheus_workspace" "hub" {
  alias = "${var.name_prefix}-${var.env}-amp"
  tags  = local.common_tags
}

# 2. CloudWatch Cross-Account Observability (OAM) Sink
# Aggregates X-Ray traces/service maps, CloudWatch metrics & RDS Database Insights from all spoke accounts.
resource "aws_oam_sink" "hub" {
  name = "${var.name_prefix}-${var.env}-oam-sink"
  tags = local.common_tags
}

resource "aws_oam_sink_policy" "hub" {
  sink_identifier = aws_oam_sink.hub.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect    = "Allow"
        Principal = "*"
        Action = [
          "oam:CreateLink",
          "oam:UpdateLink"
        ]
        Resource = "*"
        Condition = {
          StringEquals = {
            "aws:PrincipalOrgID" = var.aws_org_id
          }
          "ForAllValues:StringEquals" = {
            "oam:ResourceTypes" = [
              "AWS::CloudWatch::Metric",
              "AWS::Logs::LogGroup",
              "AWS::XRay::Trace",
              "AWS::ApplicationInsights::Application"
            ]
          }
        }
      }
    ]
  })
}

# 3. Central S3 Bucket — Error-Only Log Mirror (7d TTL) + OOM/JFR/CoreDump Text Summaries
resource "aws_s3_bucket" "diag_store" {
  bucket = "${var.name_prefix}-${var.env}-diag-store-${data.aws_caller_identity.current.account_id}"
  tags   = local.common_tags
}

resource "aws_s3_bucket_public_access_block" "diag_store" {
  bucket                  = aws_s3_bucket.diag_store.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "diag_store" {
  bucket = aws_s3_bucket.diag_store.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "diag_store" {
  bucket = aws_s3_bucket.diag_store.id

  rule {
    id     = "expire-error-logs-7d"
    status = "Enabled"
    filter {
      prefix = "error-logs/"
    }
    expiration {
      days = var.error_log_retention_days
    }
  }

  rule {
    id     = "expire-diag-snapshots-14d"
    status = "Enabled"
    filter {
      prefix = "diag-snapshots/"
    }
    expiration {
      days = var.diag_snapshot_retention_days
    }
  }
}

resource "aws_s3_bucket_policy" "diag_store_org_write" {
  bucket = aws_s3_bucket.diag_store.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "AllowOrgSpokesPutDiagArtifacts"
        Effect    = "Allow"
        Principal = "*"
        Action    = ["s3:PutObject"]
        Resource = [
          "${aws_s3_bucket.diag_store.arn}/error-logs/*",
          "${aws_s3_bucket.diag_store.arn}/diag-snapshots/*"
        ]
        Condition = {
          StringEquals = {
            "aws:PrincipalOrgID" = var.aws_org_id
          }
          Bool = {
            "aws:SecureTransport" = "true"
          }
        }
      }
    ]
  })
}

# 4. Central Change Ledger (DynamoDB) — Records every Harness / Terraform deployment for the Investigation Agent
resource "aws_dynamodb_table" "change_ledger" {
  name         = "${var.name_prefix}-${var.env}-change-ledger"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "service_name"
  range_key    = "deployed_at"

  attribute {
    name = "service_name"
    type = "S"
  }

  attribute {
    name = "deployed_at"
    type = "S"
  }

  ttl {
    attribute_name = "expires_at"
    enabled        = true
  }

  tags = local.common_tags
}

# 5. Central EventBridge Bus — Receives CloudWatch Alarm state changes from all Spoke accounts → KeepHQ
resource "aws_cloudwatch_event_bus" "alerts" {
  name = "${var.name_prefix}-${var.env}-alerts-bus"
  tags = local.common_tags
}

resource "aws_cloudwatch_event_bus_policy" "alerts_org_put" {
  event_bus_name = aws_cloudwatch_event_bus.alerts.name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "AllowOrgSpokesPutAlarmEvents"
        Effect    = "Allow"
        Principal = "*"
        Action    = "events:PutEvents"
        Resource  = aws_cloudwatch_event_bus.alerts.arn
        Condition = {
          StringEquals = {
            "aws:PrincipalOrgID" = var.aws_org_id
          }
        }
      }
    ]
  })
}

# 6. Hub Investigation Agent Execution Role (Strictly Read-Only; assumes Spoke read-only roles on demand)
resource "aws_iam_role" "hub_investigator" {
  name = "${var.name_prefix}-${var.env}-hub-investigator-role"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect    = "Allow"
        Principal = { Service = "ecs-tasks.amazonaws.com" }
        Action    = "sts:AssumeRole"
      }
    ]
  })
  tags = local.common_tags
}

resource "aws_iam_role_policy" "hub_investigator_readonly" {
  name = "hub-investigator-readonly"
  role = aws_iam_role.hub_investigator.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "AssumeSpokeReadOnlyRoles"
        Effect = "Allow"
        Action = "sts:AssumeRole"
        Resource = "arn:aws:iam::*:role/${var.spoke_readonly_role_name}"
        Condition = {
          StringEquals = {
            "aws:ResourceOrgID" = var.aws_org_id
          }
        }
      },
      {
        Sid    = "QueryHubAMPAndOAM"
        Effect = "Allow"
        Action = [
          "aps:QueryMetrics",
          "aps:GetSeries",
          "aps:GetLabels",
          "aps:GetMetricMetadata",
          "cloudwatch:GetMetricData",
          "cloudwatch:ListMetrics",
          "xray:GetServiceGraph",
          "xray:GetTraceSummaries",
          "xray:BatchGetTraces"
        ]
        Resource = "*"
      },
      {
        Sid    = "ReadDiagStoreAndChangeLedger"
        Effect = "Allow"
        Action = [
          "s3:GetObject",
          "s3:ListBucket",
          "dynamodb:Query",
          "dynamodb:GetItem"
        ]
        Resource = [
          aws_s3_bucket.diag_store.arn,
          "${aws_s3_bucket.diag_store.arn}/*",
          aws_dynamodb_table.change_ledger.arn
        ]
      }
    ]
  })
}

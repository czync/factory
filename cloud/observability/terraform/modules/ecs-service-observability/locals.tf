locals {
  # Enforced canonical tags shared across AWS, OTel, AMP, Splunk, KeepHQ, and ServiceNow
  standard_tags = merge(
    {
      ManagedBy    = "migration-factory"
      Service      = var.service_name
      Domain       = var.domain
      Env          = var.env
      Tier         = var.tier
      OwnerTeam    = var.owner_team
      RuntimeLang  = var.runtime_lang
      DbEngine     = var.db_engine
      AppTierMode  = var.app_tier_mode
    },
    var.extra_tags
  )

  otel_resource_attributes = join(",", [
    "service.name=${var.service_name}",
    "service.namespace=${var.domain}",
    "deployment.environment=${var.env}",
    "service.tier=${var.tier}",
    "owner.team=${var.owner_team}",
    "runtime.lang=${var.runtime_lang}",
    "db.engine=${var.db_engine}",
    "cloud.account.id=${data.aws_caller_identity.current.account_id}"
  ])

  # Base OTel environment variables injected into EVERY app container
  base_otel_env = [
    { name = "OTEL_SERVICE_NAME", value = var.service_name },
    { name = "OTEL_RESOURCE_ATTRIBUTES", value = local.otel_resource_attributes },
    { name = "OTEL_EXPORTER_OTLP_ENDPOINT", value = "http://127.0.0.1:4317" },
    { name = "OTEL_EXPORTER_OTLP_PROTOCOL", value = "grpc" },
    { name = "OTEL_METRICS_EXPORTER", value = "otlp" },
    { name = "OTEL_TRACES_EXPORTER", value = "otlp" },
    { name = "OTEL_LOGS_EXPORTER", value = "otlp" },
    { name = "DIAG_SHARED_DIR", value = "/var/diag" }
  ]

  # Language-specific zero-code instrumentation overrides (Java / .NET / C++)
  lang_specific_env = {
    java = concat(
      [
        {
          name  = "JAVA_TOOL_OPTIONS"
          value = join(" ", compact([
            "-javaagent:/opt/obs/opentelemetry-javaagent.jar",
            var.pyroscope_server_address != "" ? "-javaagent:/opt/obs/pyroscope.jar" : "",
            "-XX:StartFlightRecording=name=continuous,settings=default,maxage=6h,maxsize=256m,disk=true,dumponexit=true,filename=/var/diag/app-exit.jfr",
            "-XX:+HeapDumpOnOutOfMemoryError",
            "-XX:HeapDumpPath=/var/diag/oom.hprof",
            var.java_custom_otel_methods != "" ? "-Dotel.instrumentation.methods.include=${var.java_custom_otel_methods}" : ""
          ]))
        },
        { name = "OTEL_INSTRUMENTATION_JDBC_STATEMENT_SANITIZER_ENABLED", value = "true" },
        { name = "OTEL_INSTRUMENTATION_COMMON_DB_STATEMENT_SANITIZER_ENABLED", value = "true" },
        { name = "PYROSCOPE_APPLICATION_NAME", value = "${var.env}.${var.service_name}" },
        { name = "PYROSCOPE_SERVER_ADDRESS", value = var.pyroscope_server_address }
      ]
    )
    dotnet = [
      { name = "CORECLR_ENABLE_PROFILING", value = "1" },
      { name = "CORECLR_PROFILER", value = "{918728DD-259F-4A6A-AC2B-B85E1B658318}" },
      { name = "CORECLR_PROFILER_PATH", value = "/opt/obs/otel-dotnet/linux-x64/OpenTelemetry.AutoInstrumentation.Native.so" },
      { name = "DOTNET_STARTUP_HOOKS", value = "/opt/obs/otel-dotnet/net/OpenTelemetry.AutoInstrumentation.StartupHook.dll" },
      { name = "DOTNET_ADDITIONAL_DEPS", value = "/opt/obs/otel-dotnet/AdditionalDeps" },
      { name = "DOTNET_SHARED_STORE", value = "/opt/obs/otel-dotnet/store" },
      { name = "DOTNET_DbgEnableMiniDump", value = "1" },
      { name = "DOTNET_DbgMiniDumpName", value = "/var/diag/dotnet-crash.%p.dmp" }
    ]
    cpp = [
      { name = "OBS_CORE_DUMP_DIR", value = "/var/diag" },
      { name = "OBS_SERVICE_NAME", value = var.service_name }
    ]
  }

  app_otel_env_vars = concat(local.base_otel_env, lookup(local.lang_specific_env, var.runtime_lang, []))

  # Shared ephemeral volume between App container and Zero-Privilege Diag Sidecar
  diag_volume = {
    name = "diag-shared"
  }

  diag_mount_point = {
    sourceVolume  = "diag-shared"
    containerPath = "/var/diag"
    readOnly      = false
  }

  # Standard Sidecar 1: ADOT / OpenTelemetry Collector (pulls config from Spoke SSM Parameter Store)
  otel_sidecar_container = {
    name      = "otel-collector"
    image     = var.otel_collector_image
    essential = true
    cpu       = 128
    memory    = 256
    portMappings = [
      { containerPort = 4317, protocol = "tcp" },
      { containerPort = 4318, protocol = "tcp" }
    ]
    secrets = [
      {
        name      = "AOT_CONFIG_CONTENT"
        valueFrom = var.spoke_otel_config_ssm_arn
      },
      {
        name      = "SPLUNK_HEC_TOKEN"
        valueFrom = var.splunk_hec_token_secret_arn
      }
    ]
    environment = [
      { name = "SERVICE_NAME", value = var.service_name },
      { name = "DEPLOY_ENV", value = var.env },
      { name = "AWS_REGION", value = data.aws_region.current.name }
    ]
  }

  # Standard Sidecar 2: Zero-Privilege Diagnostic Snapshot Shipper (no CAP_SYS_PTRACE required)
  diag_sidecar_container = {
    name        = "diag-sidecar"
    image       = var.diag_sidecar_image
    essential   = false
    cpu         = 64
    memory      = 128
    mountPoints = [local.diag_mount_point]
    environment = [
      { name = "DIAG_SHARED_DIR", value = "/var/diag" },
      { name = "HUB_DIAG_BUCKET", value = var.hub_diag_store_bucket_name },
      { name = "SERVICE_NAME", value = var.service_name },
      { name = "DEPLOY_ENV", value = var.env },
      { name = "RUNTIME_LANG", value = var.runtime_lang }
    ]
  }
}

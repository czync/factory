# Tier 2 Golden Base Image: .NET 8 Linux (ECS Fargate / EC2)
# Zero-code instrumentation pre-baked for Migration Factory Day-1 onboarding:
#   - OpenTelemetry .NET Auto-Instrumentation (CLR Profiler env injection)
#   - Crash minidump directed to shared /var/diag volume for zero-privilege Diag Sidecar
#
# Note: Legacy Windows .NET Framework apps must use a dedicated Windows container / EC2 baseline.

FROM mcr.microsoft.com/dotnet/aspnet:8.0-jammy

ARG OTEL_DOTNET_VERSION=1.9.0
ARG OTEL_DOTNET_URL="https://github.com/open-telemetry/opentelemetry-dotnet-instrumentation/releases/download/v${OTEL_DOTNET_VERSION}/opentelemetry-dotnet-instrumentation-linux-glibc-x64.zip"

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl unzip \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /opt/obs/otel-dotnet /var/diag /app \
    && curl -fsSL "${OTEL_DOTNET_URL}" -o /tmp/otel-dotnet.zip \
    && unzip -q /tmp/otel-dotnet.zip -d /opt/obs/otel-dotnet \
    && rm -f /tmp/otel-dotnet.zip \
    && groupadd -g 1000 appuser \
    && useradd -u 1000 -g 1000 -m -s /bin/bash appuser \
    && chown -R appuser:appuser /opt/obs /var/diag /app

# Pre-wired CLR Profiler zero-code auto-instrumentation
ENV CORECLR_ENABLE_PROFILING="1" \
    CORECLR_PROFILER="{918728DD-259F-4A6A-AC2B-B85E1B658318}" \
    CORECLR_PROFILER_PATH="/opt/obs/otel-dotnet/linux-x64/OpenTelemetry.AutoInstrumentation.Native.so" \
    DOTNET_STARTUP_HOOKS="/opt/obs/otel-dotnet/net/OpenTelemetry.AutoInstrumentation.StartupHook.dll" \
    DOTNET_ADDITIONAL_DEPS="/opt/obs/otel-dotnet/AdditionalDeps" \
    DOTNET_SHARED_STORE="/opt/obs/otel-dotnet/store" \
    OTEL_EXPORTER_OTLP_ENDPOINT="http://127.0.0.1:4318" \
    OTEL_EXPORTER_OTLP_PROTOCOL="http/protobuf" \
    DOTNET_DbgEnableMiniDump="1" \
    DOTNET_DbgMiniDumpType="2" \
    DOTNET_DbgMiniDumpName="/var/diag/dotnet-crash.%p.dmp"

USER appuser
WORKDIR /app

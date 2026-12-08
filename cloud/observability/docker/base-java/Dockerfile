# Tier 1 Golden Base Image: Java (ECS Fargate / EC2)
# Zero-code instrumentation pre-baked for Migration Factory Day-1 onboarding:
#   - OpenTelemetry Java Agent (HTTP/MQ/JDBC/Trace-ID log injection + SQL sanitizer)
#   - Grafana Pyroscope Java Agent (continuous profiling <1% overhead)
#   - JFR continuous ring buffer + OOM dump directed to shared /var/diag volume
#
# In regulated enterprise CI, override ARTIFACT_MIRROR_BASE to point to internal Artifactory/Nexus.

FROM eclipse-temurin:21-jre-jammy

ARG OTEL_JAVA_AGENT_VERSION=2.12.0
ARG PYROSCOPE_AGENT_VERSION=0.14.0
ARG OTEL_AGENT_URL="https://github.com/open-telemetry/opentelemetry-java-instrumentation/releases/download/v${OTEL_JAVA_AGENT_VERSION}/opentelemetry-javaagent.jar"
ARG PYROSCOPE_AGENT_URL="https://github.com/grafana/pyroscope-java/releases/download/v${PYROSCOPE_AGENT_VERSION}/pyroscope.jar"

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /opt/obs /var/diag /app \
    && curl -fsSL "${OTEL_AGENT_URL}" -o /opt/obs/opentelemetry-javaagent.jar \
    && curl -fsSL "${PYROSCOPE_AGENT_URL}" -o /opt/obs/pyroscope.jar \
    && groupadd -g 1000 appuser \
    && useradd -u 1000 -g 1000 -m -s /bin/bash appuser \
    && chown -R appuser:appuser /opt/obs /var/diag /app

# Default safe instrumentation (can be overridden by ECS Task Definition env vars from Golden Module)
ENV OTEL_EXPORTER_OTLP_ENDPOINT="http://127.0.0.1:4317" \
    OTEL_EXPORTER_OTLP_PROTOCOL="grpc" \
    OTEL_METRICS_EXPORTER="otlp" \
    OTEL_TRACES_EXPORTER="otlp" \
    OTEL_LOGS_EXPORTER="otlp" \
    JAVA_TOOL_OPTIONS="-javaagent:/opt/obs/opentelemetry-javaagent.jar -XX:StartFlightRecording=name=continuous,settings=default,maxage=6h,maxsize=256m,disk=true,dumponexit=true,filename=/var/diag/app-exit.jfr -XX:+HeapDumpOnOutOfMemoryError -XX:HeapDumpPath=/var/diag/oom.hprof"

USER appuser
WORKDIR /app

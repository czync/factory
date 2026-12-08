# Zero-Privilege Diagnostic Snapshot Shipper Sidecar (ECS Fargate & EC2 compatible)
# Requires NO CAP_SYS_PTRACE and NO shared PID namespace.
# Shares /var/diag ephemeral volume with the primary app container:
#   - Watches for JFR / OOM (.jfr, .hprof), .NET crash dumps (.dmp), C++ core dumps (core*, *.meta.json)
#   - Extracts lightweight plain-text summaries (e.g. gdb backtrace / metadata JSON) for the AI Investigation Agent
#   - Uploads summaries + raw artifacts to Hub S3 diag-store (14d TTL) before container termination/restart

FROM debian:bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl gdb jq awscli \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /var/diag /opt/diag-sidecar \
    && groupadd -g 1000 appuser \
    && useradd -u 1000 -g 1000 -m -s /bin/bash appuser \
    && chown -R appuser:appuser /var/diag /opt/diag-sidecar

COPY --chown=appuser:appuser watch-and-ship.sh /opt/diag-sidecar/watch-and-ship.sh
RUN chmod +x /opt/diag-sidecar/watch-and-ship.sh

USER appuser
WORKDIR /opt/diag-sidecar
ENTRYPOINT ["/opt/diag-sidecar/watch-and-ship.sh"]

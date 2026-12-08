# Tier 3 Golden Base Image: Legacy C++ Runtime (ECS Fargate / EC2)
# Zero-code black-box observability strategy:
#   - Captures crash core dumps into shared /var/diag volume (parsed offline by Diag Sidecar via gdb)
#   - Paired with boundary Envoy / OTel sidecar in ECS Task for wire-level RED metrics & Phase 1 Wide Events
#   - Preserves build commit metadata so the Investigation Agent maps gdb backtraces to read-only Git source

FROM debian:bookworm-slim

ARG GIT_COMMIT="unknown"
ARG APP_BINARY_PATH="/app/service"

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates libstdc++6 \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /var/diag /app \
    && groupadd -g 1000 appuser \
    && useradd -u 1000 -g 1000 -m -s /bin/bash appuser \
    && chown -R appuser:appuser /var/diag /app

# Metadata consumed by Diag Sidecar when extracting crash backtraces
LABEL org.opencontainers.image.revision="${GIT_COMMIT}" \
      com.custody.obs.runtime="cpp"

ENV OBS_CORE_DUMP_DIR="/var/diag" \
    OBS_GIT_COMMIT="${GIT_COMMIT}" \
    OBS_APP_BINARY_PATH="${APP_BINARY_PATH}"

# Wrapper entrypoint enables core dumps and copies crash metadata on abnormal exit
COPY --chown=appuser:appuser <<'EOF' /usr/local/bin/obs-cpp-entrypoint.sh
#!/usr/bin/env bash
set -uo pipefail
ulimit -c unlimited || true
"$@"
EXIT_CODE=$?
if [ "$EXIT_CODE" -ne 0 ]; then
  TS="$(date -u +%Y%m%dT%H%M%SZ)"
  printf '{"timestamp":"%s","exit_code":%d,"git_commit":"%s","binary":"%s"}\n' \
    "$TS" "$EXIT_CODE" "${OBS_GIT_COMMIT:-unknown}" "${OBS_APP_BINARY_PATH:-unknown}" \
    > "${OBS_CORE_DUMP_DIR:-/var/diag}/cpp-exit-${TS}.meta.json"
fi
exit "$EXIT_CODE"
EOF

RUN chmod +x /usr/local/bin/obs-cpp-entrypoint.sh

USER appuser
WORKDIR /app
ENTRYPOINT ["/usr/local/bin/obs-cpp-entrypoint.sh"]

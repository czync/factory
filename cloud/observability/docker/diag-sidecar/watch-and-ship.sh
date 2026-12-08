#!/usr/bin/env bash
set -euo pipefail

DIAG_DIR="${DIAG_SHARED_DIR:-/var/diag}"
BUCKET="${HUB_DIAG_BUCKET:?HUB_DIAG_BUCKET is required}"
SERVICE="${SERVICE_NAME:-unknown-service}"
ENV_NAME="${DEPLOY_ENV:-dev}"
LANG="${RUNTIME_LANG:-java}"
POLL_INTERVAL="${DIAG_POLL_INTERVAL_SEC:-15}"

echo "[diag-sidecar] watching ${DIAG_DIR} for service=${SERVICE} env=${ENV_NAME} lang=${LANG}"

ship_file() {
  local filepath="$1"
  local filename
  filename="$(basename "$filepath")"
  local ts
  ts="$(date -u +%Y%m%dT%H%M%SZ)"
  local s3_prefix="s3://${BUCKET}/diag-snapshots/${ENV_NAME}/${SERVICE}/${ts}"

  # For C++ core dumps, extract plain-text gdb backtrace summary so Investigation Agent can read it directly
  if [[ "$LANG" == "cpp" && "$filename" == core* && -x "${OBS_APP_BINARY_PATH:-}" ]]; then
    local bt_file="/tmp/${filename}.backtrace.txt"
    gdb -batch -ex "thread apply all bt" "${OBS_APP_BINARY_PATH}" "$filepath" > "$bt_file" 2>&1 || true
    aws s3 cp "$bt_file" "${s3_prefix}/${filename}.backtrace.txt" --sse AES256 || true
    rm -f "$bt_file"
  fi

  # Generate lightweight manifest JSON for the Investigation Agent
  local summary_file="/tmp/${filename}.summary.json"
  jq -n \
    --arg service "$SERVICE" \
    --arg env "$ENV_NAME" \
    --arg lang "$LANG" \
    --arg file "$filename" \
    --arg ts "$ts" \
    --arg size "$(stat -c%s "$filepath" 2>/dev/null || echo 0)" \
    '{service: $service, env: $env, runtime_lang: $lang, artifact: $file, captured_at: $ts, size_bytes: ($size | tonumber)}' \
    > "$summary_file"

  aws s3 cp "$summary_file" "${s3_prefix}/${filename}.summary.json" --sse AES256 || true
  aws s3 cp "$filepath" "${s3_prefix}/${filename}" --sse AES256 || true

  rm -f "$summary_file" "$filepath"
  echo "[diag-sidecar] shipped ${filename} -> ${s3_prefix}/"
}

flush_all() {
  find "$DIAG_DIR" -maxdepth 1 -type f \( -name "*.jfr" -o -name "*.hprof" -o -name "*.dmp" -o -name "core*" -o -name "*.meta.json" \) -print0 2>/dev/null \
    | while IFS= read -r -d '' f; do
        ship_file "$f"
      done
}

# Ensure final flush on SIGTERM (when ECS stops the task after app crash/OOM)
trap 'echo "[diag-sidecar] SIGTERM received, flushing snapshots..."; flush_all; exit 0' SIGTERM SIGINT

while true; do
  flush_all
  sleep "$POLL_INTERVAL"
done

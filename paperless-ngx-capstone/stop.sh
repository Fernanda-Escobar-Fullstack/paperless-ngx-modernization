#!/usr/bin/env bash
# Stop the locally started React process and Docker services. Preserve volumes.
set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"
PID_FILE="$ROOT/.runtime/react.pid"
COMPOSE=(docker compose -f docker-compose.yml -f docker-compose.override.yml -f docker-compose.observability.yml --profile observability)

if [[ -f "$PID_FILE" ]]; then
  pid="$(cat "$PID_FILE")"
  if [[ "$pid" =~ ^[0-9]+$ ]] && kill -0 "$pid" 2>/dev/null; then
    # Avoid killing a reused PID or an unrelated process.
    command_line="$(ps -p "$pid" -o args= 2>/dev/null || true)"
    if [[ "$command_line" == *'npm run dev'* || "$command_line" == *'vite'* ]]; then
      echo 'Stopping React (Vite)...'
      kill -TERM -- "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null || true
    else
      echo 'React PID does not match an expected development process; leaving it untouched.'
    fi
  fi
  rm -f "$PID_FILE"
fi

echo 'Stopping Docker services (data and volumes will be preserved)...'
"${COMPOSE[@]}" stop
printf '\nLocal stack stopped. No volumes were removed.\n'

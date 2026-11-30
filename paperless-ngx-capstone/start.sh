#!/usr/bin/env bash
# Start the integrated backend, observability stack and, optionally, React UI.
set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"
RUNTIME="$ROOT/.runtime"
mkdir -p "$RUNTIME"
COMPOSE=(docker compose -f docker-compose.yml -f docker-compose.override.yml -f docker-compose.observability.yml --profile observability)

BUILD=false
START_UI=true
for argument in "$@"; do
  case "$argument" in
    --build) BUILD=true ;;
    --backend-only) START_UI=false ;;
    --with-ui) START_UI=true ;;
    -h|--help)
      echo 'Usage: ./start.sh [--build] [--backend-only | --with-ui]'
      exit 0 ;;
    *) echo "ERROR: Unknown option: $argument" >&2; exit 2 ;;
  esac
done

for file in .env IAM/.env services/ocr/.env ACL/OCR/.env; do
  if [[ ! -f "$file" ]]; then
    echo "ERROR: Missing $file. The script never creates or edits private .env files." >&2
    exit 1
  fi
done

for command in docker curl awk; do
  command -v "$command" >/dev/null || { echo "ERROR: Missing $command." >&2; exit 1; }
done
if ! docker info >/dev/null 2>&1; then
  echo 'ERROR: Docker daemon is unavailable.' >&2
  exit 1
fi

# Read just the requested setting; never source (execute) or print secrets.
env_value() {
  local file="$1" key="$2" fallback="$3" value
  value="$(awk -F= -v k="$key" '$1 ~ "^[[:space:]]*" k "[[:space:]]*$" {sub(/^[^=]*=/, ""); sub(/^[[:space:]]+/, ""); sub(/[[:space:]]+$/, ""); first=substr($0,1,1); last=substr($0,length($0),1); if ((first=="\"" && last=="\"") || (first==sprintf("%c",39) && last==sprintf("%c",39))) $0=substr($0,2,length($0)-2); print; exit}' "$file")"
  printf '%s' "${value:-$fallback}"
}

KEYCLOAK_PORT="$(env_value IAM/.env KEYCLOAK_PORT 8080)"
OCR_PORT="${CODEFORCES_OCR_PORT_OVERRIDE:-$(env_value services/ocr/.env OCR_HOST_PORT 8003)}"
UI_PORT="${CODEFORCES_UI_PORT:-5173}"
GRAFANA_PORT="$(env_value .env GRAFANA_HOST_PORT 3000)"
UI_DIR="${CODEFORCES_UI_DIR:-$ROOT/../paperless-ui}"

for port in "$KEYCLOAK_PORT" "$OCR_PORT" "$UI_PORT" "$GRAFANA_PORT"; do
  if [[ ! "$port" =~ ^[0-9]+$ ]] || (( 10#$port < 1 || 10#$port > 65535 )); then
    echo "ERROR: Invalid port: $port" >&2; exit 1
  fi
done

# Catch the known host-port conflict before a lengthy rebuild when possible.
if [[ "$OCR_PORT" == "$KEYCLOAK_PORT" || "$OCR_PORT" == 8085 ]]; then
  echo "ERROR: OCR_HOST_PORT=$OCR_PORT conflicts with another stack port." >&2
  echo 'Update the port in your private .env manually; this script will not edit it.' >&2
  exit 1
fi

# An optional shell-only override avoids modifying private .env values.
if [[ -n "${CODEFORCES_OCR_PORT_OVERRIDE:-}" ]]; then
  export OCR_HOST_PORT="$CODEFORCES_OCR_PORT_OVERRIDE"
  echo "Using temporary OCR host port override: $OCR_HOST_PORT"
fi

"${COMPOSE[@]}" config --quiet

echo 'Starting backend and observability services...'
if [[ "$BUILD" == true ]]; then
  "${COMPOSE[@]}" up -d --build
else
  "${COMPOSE[@]}" up -d
fi

wait_http() {
  local name="$1" url="$2" attempts="${3:-50}"
  echo "Waiting for $name..."
  for ((attempt=1; attempt<=attempts; attempt++)); do
    if curl --fail --silent --show-error --max-time 3 "$url" >/dev/null 2>&1; then
      echo "OK: $name"
      return 0
    fi
    sleep 2
  done
  echo "ERROR: $name did not respond at $url" >&2
  "${COMPOSE[@]}" ps
  return 1
}

wait_http 'Keycloak' "http://127.0.0.1:$KEYCLOAK_PORT/realms/paperless/.well-known/openid-configuration"
echo 'Applying idempotent Keycloak realm/client configuration (including React redirect URIs)...'
"${COMPOSE[@]}" --profile setup run --rm keycloak-setup
printf '%s\n' "$OCR_PORT" > "$RUNTIME/ocr-port"
wait_http 'OCR readiness'  "http://127.0.0.1:$OCR_PORT/health/ready"
wait_http 'Kong gateway' 'http://127.0.0.1:8085/healthz'
wait_http 'Grafana' "http://127.0.0.1:$GRAFANA_PORT/api/health"

if [[ "$START_UI" == true ]]; then
  if [[ ! -f "$UI_DIR/package.json" ]]; then
    echo "ERROR: React project not found: $UI_DIR" >&2
    echo 'Place paperless-ui next to paperless-ngx-capstone, set CODEFORCES_UI_DIR, or use --backend-only.' >&2
    exit 1
  fi
  command -v npm >/dev/null || { echo 'ERROR: npm is required for React.' >&2; exit 1; }
  if [[ ! -d "$UI_DIR/node_modules" ]]; then
    echo 'Installing React dependencies...'
    if [[ -f "$UI_DIR/package-lock.json" ]]; then
      (cd "$UI_DIR" && npm ci --no-audit --no-fund)
    else
      (cd "$UI_DIR" && npm install --no-audit --no-fund)
    fi
  fi
  if ! curl -fsS --max-time 3 "http://127.0.0.1:$UI_PORT/" >/dev/null 2>&1; then
    if [[ -f "$RUNTIME/react.pid" ]] && kill -0 "$(cat "$RUNTIME/react.pid")" 2>/dev/null; then
      echo 'React was already started by this script.'
    else
      command -v setsid >/dev/null || { echo 'ERROR: setsid is required.' >&2; exit 1; }
      echo 'Starting React (Vite)...'
      (
        cd "$UI_DIR"
        nohup setsid npm run dev -- --host 127.0.0.1 --port "$UI_PORT" --strictPort \
          > "$RUNTIME/react.log" 2>&1 < /dev/null &
        echo $! > "$RUNTIME/react.pid"
      )
    fi
    wait_http 'React UI' "http://127.0.0.1:$UI_PORT/" 40
  else
    echo "OK: React already responds on port $UI_PORT."
  fi
fi

printf '\nLocal services:\n  React:     http://localhost:%s\n  Keycloak:  http://localhost:%s\n  Kong:      http://localhost:8085\n  OCR:       http://localhost:%s\n  Scalar:    http://localhost:%s/scalar (development only)\n  Grafana:   http://localhost:%s\n\n' \
  "$UI_PORT" "$KEYCLOAK_PORT" "$OCR_PORT" "$OCR_PORT" "$GRAFANA_PORT"
"${COMPOSE[@]}" ps
echo 'Use ./check.sh to inspect status. Use ./stop.sh to stop services without deleting volumes.'

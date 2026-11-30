#!/usr/bin/env bash
# Local health checks. No tokens, credentials, or .env contents are printed.
set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"
COMPOSE=(docker compose -f docker-compose.yml -f docker-compose.override.yml -f docker-compose.observability.yml --profile observability)
FAILURES=0
SHOW_LOGS=false
case "${1:-}" in
  '') ;;
  --logs) SHOW_LOGS=true ;;
  -h|--help) echo 'Usage: ./check.sh [--logs]'; exit 0 ;;
  *) echo "ERROR: Unknown option: $1" >&2; exit 2 ;;
esac

for command in docker curl awk; do
  command -v "$command" >/dev/null || { echo "ERROR: Missing $command." >&2; exit 1; }
done

env_value() {
  local file="$1" key="$2" fallback="$3" value=''
  if [[ -f "$file" ]]; then
    value="$(awk -F= -v k="$key" '$1 ~ "^[[:space:]]*" k "[[:space:]]*$" {sub(/^[^=]*=/, ""); sub(/^[[:space:]]+/, ""); sub(/[[:space:]]+$/, ""); first=substr($0,1,1); last=substr($0,length($0),1); if ((first=="\"" && last=="\"") || (first==sprintf("%c",39) && last==sprintf("%c",39))) $0=substr($0,2,length($0)-2); print; exit}' "$file")"
  fi
  printf '%s' "${value:-$fallback}"
}

KEYCLOAK_PORT="$(env_value IAM/.env KEYCLOAK_PORT 8080)"
OCR_PORT="${CODEFORCES_OCR_PORT_OVERRIDE:-$(env_value services/ocr/.env OCR_HOST_PORT 8003)}"
if [[ -z "${CODEFORCES_OCR_PORT_OVERRIDE:-}" && -f .runtime/ocr-port ]]; then
  OCR_PORT="$(cat .runtime/ocr-port)"
fi
UI_PORT="${CODEFORCES_UI_PORT:-5173}"
GRAFANA_PORT="$(env_value .env GRAFANA_HOST_PORT 3000)"

check_http() {
  local name="$1" url="$2"
  if curl --fail --silent --max-time 5 "$url" >/dev/null 2>&1; then
    printf 'PASS  %-22s %s\n' "$name" "$url"
  else
    printf 'FAIL  %-22s %s\n' "$name" "$url"
    FAILURES=$((FAILURES + 1))
  fi
}

printf '=== Docker services ===\n'
if ! "${COMPOSE[@]}" ps; then
  echo 'FAIL: Docker Compose is unavailable.'
  exit 1
fi

printf '\n=== Local endpoints ===\n'
check_http 'Keycloak discovery' "http://127.0.0.1:$KEYCLOAK_PORT/realms/paperless/.well-known/openid-configuration"
check_http 'OCR liveness' "http://127.0.0.1:$OCR_PORT/health/live"
check_http 'OCR readiness' "http://127.0.0.1:$OCR_PORT/health/ready"
check_http 'Kong gateway' 'http://127.0.0.1:8085/healthz'
check_http 'React frontend' "http://127.0.0.1:$UI_PORT/"
check_http 'Grafana health' "http://127.0.0.1:$GRAFANA_PORT/api/health"

printf '\n=== Paperless provisioning permissions ===\n'
if "${COMPOSE[@]}" exec -T webserver python manage.py shell -c '
from django.contrib.auth import get_user_model
User = get_user_model()
user = User.objects.get(username="service-account-codeforce-paperless-user-provisioner")
expected = {"view_user", "add_user", "change_user"}
assigned = set(user.user_permissions.filter(codename__in=expected).values_list("codename", flat=True))
if expected - assigned or not user.is_staff or not user.is_superuser:
    raise SystemExit(1)
print("PASS: Service account matches the currently configured staff/superuser provisioning model and required permissions.")
'; then
  :
else
  echo 'FAIL: Provisioner permissions or Paperless availability.'
  FAILURES=$((FAILURES + 1))
fi

if [[ "$SHOW_LOGS" == true ]]; then
  echo
  echo '=== Recent OCR diagnostic events (review before sharing) ==='
  "${COMPOSE[@]}" logs --tail=80 ocr-service ocr-control ocr-worker 2>/dev/null \
    | grep -E 'OCR_JOB_|OCR_STAGE_|OCR_REQUEST_FAILED|OCR_ENGINE_NONZERO_EXIT' \
    | tail -n 30 || true
fi

printf '\nChecks failed: %s\n' "$FAILURES"
if (( FAILURES > 0 )); then exit 1; fi

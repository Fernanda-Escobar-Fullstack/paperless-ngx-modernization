#!/usr/bin/env bash
set -euo pipefail

API_URL="${OCR_API_URL:-http://127.0.0.1:8000}"
working_directory="$(mktemp -d)"

cleanup() {
    rm -rf "$working_directory"
}
trap cleanup EXIT

check_endpoint() {
    local path="$1"
    local output_file="$2"
    local http_status

    echo "GET /$path"

    http_status="$(
        curl \
            --silent \
            --show-error \
            --output "$output_file" \
            --write-out '%{http_code}' \
            "$API_URL/$path"
    )"

    if [[ "$http_status" != "200" ]]; then
        echo "FAIL: /$path returned HTTP $http_status; expected HTTP 200." >&2
        cat "$output_file" >&2
        exit 1
    fi

    if ! grep -Eq '"status"[[:space:]]*:[[:space:]]*"ok"' "$output_file"; then
        echo "FAIL: /$path did not return status ok." >&2
        cat "$output_file" >&2
        exit 1
    fi
}

check_endpoint "health/live" "$working_directory/live.json"
check_endpoint "health/ready" "$working_directory/ready.json"

if ! grep -Eq '"broker"[[:space:]]*:[[:space:]]*"ok"' "$working_directory/ready.json"; then
    echo "FAIL: /health/ready did not report broker as ok." >&2
    cat "$working_directory/ready.json" >&2
    exit 1
fi

if ! grep -Eq '"objectStorage"[[:space:]]*:[[:space:]]*"ok"' "$working_directory/ready.json"; then
    echo "FAIL: /health/ready did not report objectStorage as ok." >&2
    cat "$working_directory/ready.json" >&2
    exit 1
fi

echo "PASS: liveness=200, readiness=200, broker=ok, objectStorage=ok."

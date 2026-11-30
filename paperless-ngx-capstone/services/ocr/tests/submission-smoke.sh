#!/usr/bin/env bash
set -euo pipefail

base_url="${OCR_BASE_URL:-http://127.0.0.1:8000}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# The first checks do not need Keycloak; correlation is validated before auth.
status="$(curl -sS -o "$work/invalid.json" -w '%{http_code}' -H 'X-Correlation-ID: bad!' -X POST "$base_url/v1/ocr/jobs")"
python3 - "$work/invalid.json" "$status" <<'PYTEST'
import json, sys
assert sys.argv[2] == '400', f'expected 400, got {sys.argv[2]}'
problem = json.load(open(sys.argv[1]))
assert problem['code'] == 'INVALID_CORRELATION_ID'
assert problem['status'] == 400
print('PASS: Invalid correlation ID -> 400 Problem')
PYTEST

status="$(curl -sS -o "$work/noauth.json" -w '%{http_code}' -H 'X-Correlation-ID: corr-test-123456' -X POST "$base_url/v1/ocr/jobs")"
python3 - "$work/noauth.json" "$status" <<'PYTEST'
import json, sys
assert sys.argv[2] == '401', f'expected 401, got {sys.argv[2]}'
assert json.load(open(sys.argv[1]))['code'] == 'UNAUTHENTICATED'
print('PASS: Missing bearer token -> 401 Problem')
PYTEST

if [[ -z "${OCR_TEST_TOKEN:-}" ]]; then
  echo 'SKIP: Set OCR_TEST_TOKEN to a REAL Keycloak access token with ocr:extract for authenticated checks.'
  exit 0
fi

# Use a valid PDF, so the worker can process it.
python3 "$(dirname "$0")/create-test-pdf.py" "$work/sample.pdf"
corr='corr-smoke-12345678'
key="smoke-$(date +%s)-$$"
request=( -sS -D "$work/headers.txt" -o "$work/job.json" -w '%{http_code}'
  -H "Authorization: Bearer $OCR_TEST_TOKEN" -H "X-Correlation-ID: $corr"
  -H "Idempotency-Key: $key" -F "file=@$work/sample.pdf;type=application/pdf"
  -F 'clientReference=smoke-client' -F 'options={"languages":["eng"],"mode":"skip"};type=application/json'
  "$base_url/v1/ocr/jobs" )
status="$(curl "${request[@]}")"
python3 - "$work/job.json" "$work/headers.txt" "$status" "$corr" <<'PYTEST'
import json, sys
body=json.load(open(sys.argv[1]))
headers=open(sys.argv[2]).read().lower()
assert sys.argv[3] == '202', f'expected 202, got {sys.argv[3]}: {body}'
assert body['status'] == 'queued' and body['attempts'] == 0
assert body['source']['kind'] == 'upload' and body['source']['mimeType'] == 'application/pdf'
assert body['options']['languages'] == ['eng']
assert ('x-correlation-id: ' + sys.argv[4]).lower() in headers
assert '/v1/ocr/jobs/' + body['jobId'] in headers
print('PASS: Multipart upload -> 202, OcrJob, Location, correlation')
PYTEST

status="$(curl -sS -D "$work/replay.headers" -o "$work/replay.json" -w '%{http_code}' \
  -H "Authorization: Bearer $OCR_TEST_TOKEN" -H "X-Correlation-ID: $corr" \
  -H "Idempotency-Key: $key" \
  -F "file=@$work/sample.pdf;type=application/pdf" -F 'clientReference=smoke-client' \
  -F 'options={"languages":["eng"],"mode":"skip"};type=application/json' "$base_url/v1/ocr/jobs")"
python3 - "$work/job.json" "$work/replay.json" "$work/replay.headers" "$status" <<'PYTEST'
import json,sys
assert sys.argv[4] == '202'
assert json.load(open(sys.argv[1]))['jobId'] == json.load(open(sys.argv[2]))['jobId']
assert 'idempotent-replayed: true' in open(sys.argv[3]).read().lower()
print('PASS: Same request + key -> original job')
PYTEST

status="$(curl -sS -o "$work/conflict.json" -w '%{http_code}' \
  -H "Authorization: Bearer $OCR_TEST_TOKEN" -H "X-Correlation-ID: $corr" -H "Idempotency-Key: $key" \
  -F "file=@$work/sample.pdf;type=application/pdf" -F 'clientReference=changed' "$base_url/v1/ocr/jobs")"
python3 - "$work/conflict.json" "$status" <<'PYTEST'
import json,sys
assert sys.argv[2] == '422'
assert json.load(open(sys.argv[1]))['code'] == 'IDEMPOTENCY_KEY_REUSED'
print('PASS: Same key + changed request -> 422')
PYTEST

status="$(curl -sS -o "$work/reference.json" -w '%{http_code}' \
  -H "Authorization: Bearer $OCR_TEST_TOKEN" -H "X-Correlation-ID: $corr" -H 'Content-Type: application/json' \
  --data '{"source":{"storageUri":"s3://paperless-inbox/test.pdf","mimeType":"application/pdf"},"options":{"languages":["spa"]}}' \
  "$base_url/v1/ocr/jobs")"
python3 - "$work/reference.json" "$status" <<'PYTEST'
import json,sys
assert sys.argv[2] == '202'
assert json.load(open(sys.argv[1]))['source']['kind'] == 'reference'
print('PASS: JSON storage reference -> 202')
PYTEST

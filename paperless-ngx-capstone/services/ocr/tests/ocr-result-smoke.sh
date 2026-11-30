#!/usr/bin/env bash
set -euo pipefail

if [[ -z "${OCR_TEST_TOKEN:-}" || -z "${OCR_TEST_READ_TOKEN:-}" ]]; then
  echo 'Set OCR_TEST_TOKEN (ocr:extract) and OCR_TEST_READ_TOKEN (ocr:job-read).'
  exit 1
fi
base_url="${OCR_BASE_URL:-http://127.0.0.1:8000}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
python3 "$(dirname "$0")/create-test-pdf.py" "$work/sample.pdf"
correlation_id="ocr-smoke-$(date +%s)-$$"
response="$(curl -fsS -H "Authorization: Bearer $OCR_TEST_TOKEN" \
  -H "X-Correlation-ID: $correlation_id" \
  -F "file=@$work/sample.pdf;type=application/pdf" "$base_url/v1/ocr/jobs")"
job_id="$(python3 -c 'import json,sys;print(json.load(sys.stdin)["jobId"])' <<< "$response")"
echo "Created OCR job: $job_id"
for attempt in $(seq 1 40); do
  status_response="$(curl -fsS -H "Authorization: Bearer $OCR_TEST_READ_TOKEN" \
    -H "X-Correlation-ID: $correlation_id" \
    "$base_url/v1/ocr/jobs/$job_id")"
  status="$(python3 -c 'import json,sys;print(json.load(sys.stdin)["status"])' <<< "$status_response")"
  echo "Job status: $status"
  if [[ "$status" == "failed" ]]; then
    echo "$status_response"
    exit 1
  fi
  if [[ "$status" == "succeeded" ]]; then
    result="$(curl -fsS -H "Authorization: Bearer $OCR_TEST_READ_TOKEN" \
      -H "X-Correlation-ID: $correlation_id" \
      "$base_url/v1/ocr/jobs/$job_id/result")"
    python3 -c 'import json,sys;result=json.load(sys.stdin);assert "Hello OCR test" in result["text"];assert result["pageCount"] == 1;print("PASS: text and page count")' <<< "$result"
    exit 0
  fi
  sleep 3
done
echo 'OCR job did not finish in time.'
exit 1

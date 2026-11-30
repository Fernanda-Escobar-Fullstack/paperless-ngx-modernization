# OCR Microservice — Run and Test Guide through US-08.3

This document explains how to start and validate the OCR microservice work implemented through User Story US-08.3. Its purpose is to help any team member repeat the local test, understand which component participates in each step, and recognize when the complete flow is working correctly.

> This is a local development implementation. Use only synthetic documents or files that contain no personal information when testing it.

## What is currently implemented?

The available flow receives a document through a protected API, creates an asynchronous job, processes the file in the background, and allows the caller to list and filter jobs, cancel active work, inspect status, and retrieve the extracted text and generated PDF.

| Component | Responsibility |
| --- | --- |
| Public `.NET 8` API | Validates the JWT, headers, file size, media type, and options, and then creates the OCR job. |
| Internal Python API | Stores the metadata and file in private storage and publishes the task. |
| Celery | Runs document processing outside the HTTP request, retries transient OCR errors with bounded backoff, and recovers duplicate deliveries after the active worker releases its lock. |
| OCRmyPDF and Tesseract | Recognize the text and generate a searchable PDF. |
| Redis | Maintains the queue, job states, idempotency records, lock leases, and temporary results. |
| Keycloak | Issues JWTs and provides the `ocr:extract`, `ocr:job-read`, and `ocr:job-cancel` roles. |

The flow validated by this guide is:

```text
Client
  -> Keycloak: requests a token
  -> OCR API: uploads the document
  -> Internal API: registers the job
  -> Redis/Celery: queues and executes the task
  -> OCRmyPDF/Tesseract: processes the file
  -> OCR API: returns the status, text, and resulting PDF
```

The OCR API is exposed at `http://127.0.0.1:8003` in the local Compose configuration. Redis and the internal API do not publish ports to the host machine.

Transient failures marked retryable are attempted up to two additional times by default, with 5- and 10-second delays. Configure `OCR_TASK_MAX_RETRIES`, `OCR_TASK_RETRY_BASE_SECONDS`, and `OCR_TASK_RETRY_MAX_SECONDS` in `services/ocr/.env` to change these limits. Non-retryable or exhausted failures are saved as terminal job failures. Unexpected worker loss is recovered by redelivery; the next worker waits for the previous lock lease to expire if it cannot release it cleanly.

Readiness verifies the job-state Redis database, Celery broker Redis database, write access to the private job volume, and a responding Celery worker. It does not mean that OCR has a redundant broker, replicated file storage, or a high-availability deployment.

## Requirements

- Docker with Docker Compose.
- `curl`, `python3`, and the `file` command available in the terminal.
- Configured local `IAM/.env` and `services/ocr/.env` files.
- Port `8080` available for Keycloak and port `8000` available for OCR.

If the `.env` files do not exist yet, create them from their examples:

```bash
cd /home/university/paperless-ngx

test -f IAM/.env || cp IAM/.env.example IAM/.env
test -f services/ocr/.env || cp services/ocr/.env.example services/ocr/.env
```

Complete the empty values locally afterward. Passwords, secrets, tokens, and `.env` files must never be copied into this README or committed to the repository. Use the following command to generate random local values:

```bash
openssl rand -hex 24
```

## 1. Start and validate the stack

OCR depends on Keycloak to validate the JWT signature, issuer, audience, and roles. The supported local topology is the unified Compose stack at the repository root: it starts IAM, OCR and the OCR ACL on the same Docker network, so Keycloak is reachable as `http://keycloak:8080`.

```bash
cd /home/university/paperless-ngx

docker compose up -d --build
docker compose --profile setup run --rm keycloak-setup
docker compose --profile test run --build --rm keycloak-test
```

The `keycloak-test` container requests real tokens and verifies:

- the RS256 signature;
- the correct `issuer` and `audience`;
- the expiration time;
- the client roles;
- rejection of a modified signature.

## 2. Start the OCR microservice

The OCR service is part of the same unified stack and is published on `127.0.0.1:${OCR_HOST_PORT}` (default `8000`). Wait for readiness before running the health check:

```bash
until curl -fsS http://127.0.0.1:8000/health/ready >/dev/null; do
  echo "Waiting for OCR to finish starting..."
  sleep 2
done

bash services/ocr/tests/health-check.sh
```

The correct result is HTTP `200` from both endpoints:

- `/health/live`: confirms that the API process is alive.
- `/health/ready`: confirms that the API can also communicate with Redis and the worker storage.

If the service does not become ready, inspect the logs without printing tokens or secrets:

```bash
docker compose logs --tail=100 ocr-service ocr-control ocr-worker redis
```

## 3. Temporarily enable result access for testing

The `codeforce-paperless-ocr-worker` technical client normally follows the principle of least privilege and has only `ocr:extract`. An end-to-end manual test must also read the job status and result, so this step temporarily grants `ocr:job-read`.

This is a local permission change for testing. Step 8 reverses it.

```bash
docker compose \
  --env-file /home/university/paperless-ngx/IAM/.env \
  -f /home/university/paperless-ngx/IAM/docker-compose.yml \
  --profile setup run --rm \
  --entrypoint /bin/bash keycloak-setup -lc '
KCADM=/opt/keycloak/bin/kcadm.sh
CFG=/tmp/manual-ocr-test.config

"$KCADM" config credentials \
  --config "$CFG" \
  --server "$KEYCLOAK_INTERNAL_URL" \
  --realm master \
  --user "$KEYCLOAK_PERMANENT_ADMIN_USERNAME" \
  --password "$KEYCLOAK_ADMIN_PASSWORD" >/dev/null

CLIENT_UUID=$("$KCADM" get clients \
  --config "$CFG" -r "$KEYCLOAK_REALM" \
  -q clientId=codeforce-paperless-ocr-worker \
  --fields id --format csv --noquotes)

USER_ID=$("$KCADM" get "clients/$CLIENT_UUID/service-account-user" \
  --config "$CFG" -r "$KEYCLOAK_REALM" \
  --fields id --format csv --noquotes)

"$KCADM" add-roles \
  --config "$CFG" -r "$KEYCLOAK_REALM" \
  --uid "$USER_ID" \
  --cclientid ocr-api \
  --rolename ocr:job-read

echo "Temporary ocr:job-read permission added."
'
```

## 4. Obtain a test JWT

The token is obtained with the Client Credentials flow. The client secret is read from the local `.env` file, sent directly to Keycloak, and never printed to the terminal. Run the complete block in the same terminal that will run the tests:

```bash
cd /home/university/paperless-ngx/services/ocr

set -a
source /home/university/paperless-ngx/IAM/.env
set +a

export OCR_TEST_TOKEN="$(
  curl -fsS \
    -X POST http://localhost:8080/realms/paperless/protocol/openid-connect/token \
    -H 'Content-Type: application/x-www-form-urlencoded' \
    --data-urlencode 'grant_type=client_credentials' \
    --data-urlencode 'client_id=codeforce-paperless-ocr-worker' \
    --data-urlencode "client_secret=$KEYCLOAK_OCR_SERVICE_CLIENT_SECRET" |
  python3 -c 'import json,sys; print(json.load(sys.stdin)["access_token"])'
)"

export OCR_TEST_READ_TOKEN="$OCR_TEST_TOKEN"

if [ -n "$OCR_TEST_TOKEN" ]; then
  echo "Token obtained successfully."
else
  echo "ERROR: The token could not be obtained."
fi
```

Do not run `echo "$OCR_TEST_TOKEN"`. It is still a credential even though it has a short lifetime.

## 5. Run the smoke tests

```bash
cd /home/university/paperless-ngx/services/ocr

bash tests/submission-smoke.sh
bash tests/ocr-result-smoke.sh
```

These tests verify:

- invalid correlation ID → HTTP `400`;
- request without a token → HTTP `401`;
- valid multipart upload → HTTP `202`;
- repeated identical request with the same key → same job;
- reuse of the key with different content → HTTP `422`;
- contractual acceptance of an S3 reference;
- creation, polling, and completion of an OCR job;
- extracted text and page count.

A successful execution finishes with `PASS` messages, including:

```text
PASS: Multipart upload -> 202, OcrJob, Location, correlation
PASS: Same request + key -> original job
PASS: Same key + changed request -> 422
PASS: JSON storage reference -> 202
Created OCR job: ...
Job status: queued
Job status: processing
Job status: succeeded
PASS: text and page count
```

The S3 reference test confirms that the request is accepted; it does not confirm that the object can be retrieved. Processing a real S3 object requires an allowed bucket and configured credentials.

## 6. Upload a document and inspect the result

The following function detects the media type, uploads the file, waits for the result, displays the recognized text, and downloads the searchable PDF into `/tmp`.

Paste the complete block into the same terminal where `OCR_TEST_TOKEN` and `OCR_TEST_READ_TOKEN` are still defined:

```bash
test_file() {
  FILE_PATH="$1"

  if [ ! -f "$FILE_PATH" ]; then
    echo "ERROR: The file does not exist: $FILE_PATH"
    return 1
  fi

  MIME_TYPE="$(file --brief --mime-type "$FILE_PATH")"
  CORRELATION_ID="manual-$(date +%s)-$RANDOM"
  IDEMPOTENCY_KEY="manual-$(date +%s%N)-$RANDOM"

  echo "Uploading: $FILE_PATH"
  echo "Detected media type: $MIME_TYPE"

  RESPONSE="$(
    curl -fsS \
      -X POST http://127.0.0.1:8000/v1/ocr/jobs \
      -H "Authorization: Bearer $OCR_TEST_TOKEN" \
      -H "X-Correlation-ID: $CORRELATION_ID" \
      -H "Idempotency-Key: $IDEMPOTENCY_KEY" \
      -F "file=@$FILE_PATH;type=$MIME_TYPE" \
      -F 'options={"languages":["eng","spa"],"mode":"skip"};type=application/json'
  )"

  JOB_ID="$(
    printf '%s' "$RESPONSE" |
      python3 -c 'import json,sys; print(json.load(sys.stdin)["jobId"])'
  )"

  echo "Created job: $JOB_ID"

  for ATTEMPT in $(seq 1 60); do
    STATUS_RESPONSE="$(
      curl -fsS \
        -H "Authorization: Bearer $OCR_TEST_READ_TOKEN" \
        -H "X-Correlation-ID: $CORRELATION_ID" \
        "http://127.0.0.1:8000/v1/ocr/jobs/$JOB_ID"
    )"

    JOB_STATUS="$(
      printf '%s' "$STATUS_RESPONSE" |
        python3 -c 'import json,sys; print(json.load(sys.stdin)["status"])'
    )"

    echo "Job status: $JOB_STATUS"

    if [ "$JOB_STATUS" = "failed" ]; then
      printf '%s' "$STATUS_RESPONSE" | python3 -m json.tool
      return 1
    fi

    if [ "$JOB_STATUS" = "succeeded" ]; then
      break
    fi

    sleep 3
  done

  if [ "$JOB_STATUS" != "succeeded" ]; then
    echo "ERROR: Processing did not finish before the timeout."
    return 1
  fi

  RESULT="$(
    curl -fsS \
      -H "Authorization: Bearer $OCR_TEST_READ_TOKEN" \
      -H "X-Correlation-ID: $CORRELATION_ID" \
      "http://127.0.0.1:8000/v1/ocr/jobs/$JOB_ID/result"
  )"

  echo
  echo "COMPLETE RESULT:"
  printf '%s' "$RESULT" | python3 -m json.tool

  ARTIFACT_PATH="$(
    printf '%s' "$RESULT" |
      python3 -c 'import json,sys; a=json.load(sys.stdin).get("artifact"); print(a.get("href", "") if a else "")'
  )"

  if [ -n "$ARTIFACT_PATH" ]; then
    OUTPUT_FILE="/tmp/ocr-$JOB_ID.pdf"

    curl -fsS \
      -H "Authorization: Bearer $OCR_TEST_READ_TOKEN" \
      -H "X-Correlation-ID: $CORRELATION_ID" \
      "http://127.0.0.1:8000$ARTIFACT_PATH" \
      -o "$OUTPUT_FILE"

    echo
    echo "Processed PDF downloaded to: $OUTPUT_FILE"
    sha256sum "$OUTPUT_FILE"
  fi
}

test_file "/home/university/paperless-ngx/services/ocr/ocr-test-document.pdf"
```

Expected states:

- `queued`: the job is waiting for the worker in Redis;
- `processing`: Celery and the OCR engine are processing it;
- `succeeded`: the text and artifact are available;
- `failed`: a controlled error occurred and the response contains a safe error code.

Run the function again with synthetic files or files that contain no personal information to validate the other supported formats:

```bash
test_file "/path/to/document.pdf"
test_file "/path/to/image.jpg"
test_file "/path/to/image.png"
test_file "/path/to/image.tiff"
test_file "/path/to/image.webp"
test_file "/path/to/image.bmp"
test_file "/path/to/image.gif"
```

The currently supported formats are PDF, JPEG, PNG, TIFF, WebP, BMP, and GIF, with a maximum size of 50 MiB per file. The installed language packs are English (`eng`) and Spanish (`spa`). If the token expires during a long session, repeat step 4 to obtain a new one.

## 7. Additional technical tests

Build and test the .NET application layer:

```bash
cd /home/university/paperless-ngx/services/ocr

dotnet build src/OcrService.Api/OcrService.Api.csproj --maxcpucount:1
dotnet test tests/OcrService.Application.Tests/OcrService.Application.Tests.csproj \
  --maxcpucount:1
```

Run the worker unit tests when `pytest` is installed in the local environment:

```bash
cd /home/university/paperless-ngx/services/ocr

PYTHONPATH=. python3 -m pytest tests/worker/
```

These checks serve a different purpose from the manual upload. Unit tests validate isolated rules, while uploading a document demonstrates the real integration among the API, authentication, Redis, Celery, and the OCR engine.

## 8. Remove the temporary permission and clean the terminal

After testing, remove `ocr:job-read` from the technical client to restore the principle of least privilege:

```bash
docker compose \
  --env-file /home/university/paperless-ngx/IAM/.env \
  -f /home/university/paperless-ngx/IAM/docker-compose.yml \
  --profile setup run --rm \
  --entrypoint /bin/bash keycloak-setup -lc '
KCADM=/opt/keycloak/bin/kcadm.sh
CFG=/tmp/manual-ocr-test.config

"$KCADM" config credentials \
  --config "$CFG" \
  --server "$KEYCLOAK_INTERNAL_URL" \
  --realm master \
  --user "$KEYCLOAK_PERMANENT_ADMIN_USERNAME" \
  --password "$KEYCLOAK_ADMIN_PASSWORD" >/dev/null

CLIENT_UUID=$("$KCADM" get clients \
  --config "$CFG" -r "$KEYCLOAK_REALM" \
  -q clientId=codeforce-paperless-ocr-worker \
  --fields id --format csv --noquotes)

USER_ID=$("$KCADM" get "clients/$CLIENT_UUID/service-account-user" \
  --config "$CFG" -r "$KEYCLOAK_REALM" \
  --fields id --format csv --noquotes)

"$KCADM" remove-roles \
  --config "$CFG" -r "$KEYCLOAK_REALM" \
  --uid "$USER_ID" \
  --cclientid ocr-api \
  --rolename ocr:job-read

echo "Temporary ocr:job-read permission removed."
'
```

Remove sensitive variables from the current terminal session afterward:

```bash
unset OCR_TOKEN OCR_TEST_TOKEN OCR_TEST_READ_TOKEN
unset KEYCLOAK_ADMIN_PASSWORD KEYCLOAK_DB_PASSWORD
unset KEYCLOAK_OCR_SERVICE_CLIENT_SECRET KEYCLOAK_SEARCH_SERVICE_CLIENT_SECRET
```

A JWT issued before the role is removed may remain valid until it expires, which takes approximately five minutes in the local configuration. Newly issued tokens will no longer include `ocr:job-read`.

## 9. Stop the services

Stopping the containers does not delete volumes or persisted results:

```bash
cd /home/university/paperless-ngx/services/ocr
docker compose down

cd /home/university/paperless-ngx/IAM
docker compose down
```

Do not add `-v` unless the team explicitly authorizes the deletion of local Redis and PostgreSQL data.

## Applied security controls

- The API requires a JWT with a valid signature, issuer, and audience.
- Each operation requires the exact role defined by the contract.
- `ocr:extract` allows job creation; `ocr:job-read` allows access to job states and results.
- The upload limit is 50 MiB, and only known media types are accepted.
- `X-Correlation-ID` allows a request to be traced across components without logging document content.
- `Idempotency-Key` prevents duplicate jobs when the same upload is retried.
- The internal API uses a separate key and remains inside the Docker network.
- The worker builds command argument lists without executing filenames through a shell.

## Current scope and known limitations

- This configuration is intended for local development with a single worker.
- Job listing and cancellation are implemented in the public API.
- An S3 reference is processed only when an allowed bucket and credentials are configured.
- There is no automatic cleanup policy for persisted files yet.
- The local stack runs one worker; horizontal scaling is not configured or validated.
- Retries cover only failures explicitly marked transient; deterministic OCR and document errors are terminal.
- The integrated root Compose flow connects Paperless through Kong and the OCR ACL to this microservice; this guide's direct OCR checks are still useful for isolating service failures.
- HEIC remains a legacy-local parser format: Paperless' Azure-compatible remote parser does not send it to the ACL, and the OCR service does not accept it yet.
- Forced-OCR fallback, rotation threshold, pixel limit, and color-conversion strategy are represented by typed OCR Jobs options. Arbitrary OCR user arguments remain intentionally unsupported because they would bypass contract validation and resource controls.
- The verified parity matrix, including implemented behaviors and explicit exclusions, is in `docs/analysis/ocr-monolith-to-microservice-mapping.md`.

The public contract that guides this implementation is located at `docs/api/contracts/ocr/v1/openapi.yaml`. IAM decisions are documented in `IAM/README.md`.

For local demonstrations, the OCR API serves that same contract through Scalar at
`http://localhost:8003/scalar` when started with the Compose configuration. The
raw OpenAPI YAML is available at `http://localhost:8003/openapi/v1.yaml`. Both
routes are enabled only in the Compose development environment; the document is
mounted read-only from the repository contract so the API reference does not
introduce a second, generated contract.

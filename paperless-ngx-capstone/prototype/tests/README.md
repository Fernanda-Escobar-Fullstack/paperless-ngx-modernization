# Contract and E2E tests

This prototype uses Playwright to verify the integrated browser flow across the modern UI, Keycloak, Kong, Paperless, the OCR ACL/microservice, the Search ACL, Redis Streams, and Search. It does not modify or import code from the legacy monolith.

## What the suite verifies

1. **Authentication and authorization:** the UI signs in through Keycloak; anonymous Search and OCR job requests through Kong receive `401` and return the supplied `X-Correlation-ID`.
2. **Paperless document lifecycle:** the UI uploads a generated synthetic PNG with a unique reference. Paperless processes it through its configured OCR route, its detail page displays recognized text, Search returns the document to its owner, and deletion through the UI removes it from Paperless and eventually from Search.
3. **Direct OCR microservice:** a permitted user submits a synthetic image to the OCR job API, the UI polls the asynchronous job to completion, displays the recognized text, and downloads the searchable PDF artifact. This path does not add a document to Paperless.

The direct OCR success scenario requires the test Keycloak user to have both `ocr:extract` and `ocr:job-read`. These roles are deliberately not assigned automatically to every user. If either role is absent, Playwright reports the positive OCR scenario as skipped with the missing role requirement; anonymous OCR denial still runs.

The Paperless lifecycle scenario deletes only its own synthetic document through the UI and verifies Search de-indexing. If an earlier assertion fails, its `finally` cleanup attempts to delete that same document through Paperless. The fixtures are generated in memory; no personal files are used. A failed upload before the document ID is known cannot trigger cleanup, so check Paperless for the unique `capstone-E2E...` filename if the test is interrupted.

## Test observability

The reporter and `results/observability.jsonl` record structured events with phase durations, upstream name, sanitized route, HTTP status, response latency, correlation ID, error counts, mean latency, and p95 latency. Query strings, request/response bodies, tokens, credentials, and document content are excluded. The HTML report is written to `results/report/`, each test attaches an `e2e-observability.json` summary, and `results/summary.md` provides a short readable report separated by scenario.

The Markdown summary includes a run overview, separate sections for the Paperless document lifecycle, direct OCR job lifecycle, and anonymous Search/OCR authorization, the user-visible flow phases, per-upstream request counts/status codes, mean and p95 latency, and expected versus unexpected errors. It is regenerated after each run, including a failed run when Playwright has emitted scenario summaries.

Playwright traces, screenshots, and video are disabled because browser traces can retain bearer headers. On failure, use the structured events and the relevant service's Compose logs, correlating with `X-Correlation-ID` where available. Do not copy Keycloak credentials or access tokens into logs or artifacts.

## Run using Docker Compose

The root Compose stack already defines the microservices and databases. The overlay `docker-compose.e2e.yml` adds the built React UI and a Playwright runner; the test-only services have no published ports. Keeping this overlay separate avoids changing the normal stack. The runner creates loopback proxies inside its container so the browser uses the existing local callback origins `localhost:5173`, Keycloak `localhost:8080`, and Kong `localhost:8085` without changing Keycloak configuration.

Requirements:

- Docker Compose v2 with the root `.env` and IAM/service environment files configured as described in the root README.
- The separate React UI checkout at `paperless-ui/` (its `Dockerfile` is used by the E2E profile).
- A local Keycloak user that can sign in, upload documents, see its OCR text, search its documents, and delete the synthetic test document. Prefer a dedicated development account with only the permissions needed by these checks.
- To run the positive direct OCR scenario, assign the same test user the client roles `ocr:extract` and `ocr:job-read` for `ocr-api`; the test never changes Keycloak permissions.
- The Keycloak client must allow `http://localhost:5173/`, and the active Kong setup must allow the same browser origin.
- At least 4 GB of free memory for Elasticsearch, Paperless, OCR, and Search together; more is recommended for a smoother run.

The Docker Compose runner is non-interactive by default. For this mode, provide a dedicated test account through the current PowerShell session; the credentials are not written to an `.env` file:

```powershell
$env:E2E_KEYCLOAK_USERNAME = Read-Host "E2E Keycloak username"
$securePassword = Read-Host "E2E Keycloak password" -AsSecureString
$env:E2E_KEYCLOAK_PASSWORD = (New-Object System.Management.Automation.PSCredential('e2e', $securePassword)).GetNetworkCredential().Password
docker compose -f docker-compose.yml -f prototype/tests/docker-compose.e2e.yml --profile e2e run --build --rm e2e-runner
Remove-Item Env:E2E_KEYCLOAK_USERNAME, Env:E2E_KEYCLOAK_PASSWORD
```

The first run builds the React UI and Playwright images, then starts the required integrated services. It can take several minutes, especially while Elasticsearch becomes healthy. The E2E command exits with the Playwright result; test services started as dependencies may remain running. Stop the stack with `docker compose down` when the demo environment is no longer needed. The test does not prune volumes.

Artifacts are written locally to `prototype/tests/results/`, which is ignored by Git. Review `results/summary.md` for the scenario-by-scenario metrics, `results/report/index.html` for Playwright details, and `results/observability.jsonl` for structured events. The summary intentionally excludes correlation IDs and request data; still review artifacts before sharing them.

## Run Playwright from the host

When the backend is running in the `codeforce` VM, start the backend services and an SSH tunnel for ports 8080 and 8085. Run Playwright on the host; its managed web server starts the local React UI with real authentication and API URLs set for the tunnel. This keeps the browser callback at `localhost:5173` and sends credentials only through the encrypted SSH tunnel to Keycloak.

From PowerShell, start the tunnel in its own terminal (the exact gcloud flag syntax depends on the installed Cloud SDK):

```powershell
gcloud compute ssh codeforce --zone=us-central1-c --project=codeforce-510303 --ssh-flag="-L 8080:127.0.0.1:8080" --ssh-flag="-L 8085:127.0.0.1:8085" --ssh-flag="-N"
```

Run from the test directory. `npm run test:e2e` asks for a Keycloak test username and password when they are not already present in the environment; password input is hidden. The values are passed only to the Playwright process and are not written to files or logs:

```powershell
Set-Location C:\Users\DAVID\Desktop\paperless-ngx\prototype\tests
npm ci
npx playwright install chromium
npm run test:e2e
```

For CI or other non-interactive runs, set `E2E_KEYCLOAK_USERNAME` and `E2E_KEYCLOAK_PASSWORD` in the CI secret store. For a backend already running locally, the same instructions apply without the SSH tunnel. To use a UI server that is already running, set `E2E_MANAGED_UI=false`.

When the integrated services are already running locally, install the pinned tool once and run the suite from this directory:

```powershell
Set-Location C:\Users\DAVID\Desktop\paperless-ngx\prototype\tests
npm ci
npx playwright install chromium
npm run test:e2e
```

The host-run mode expects the React UI at `http://localhost:5173`, Keycloak at `http://localhost:8080`, and Kong at `http://localhost:8085`. If needed, start the UI from its own checkout with real authentication enabled and demo mode disabled. The E2E runner prompts interactively for credentials unless the two `E2E_KEYCLOAK_*` variables are already set.

## Expected acceptance results

- The anonymous Search request returns `401` with `application/problem+json` and an echoed correlation ID.
- The authenticated upload finishes as a Paperless task; recognized text contains the generated unique reference.
- Search eventually returns the document, and after UI deletion it eventually stops returning that document.
- A permitted direct OCR job reaches `succeeded`, its text contains the synthetic reference, and the downloaded artifact is a PDF.
- Test-created Paperless data is removed after assertions, and structured latency/error metrics are attached to the Playwright report.

The Search ACL uses periodic Paperless snapshot polling. Search visibility is therefore eventually consistent; the E2E assertion allows up to five minutes for indexing. A timeout should be diagnosed using Search ACL, Redis, Search, and Elasticsearch logs rather than treated as an immediate UI failure.

# Integration Testing Lab

This lab validates the two integration boundaries currently implemented in the project:

1. **Angular UI ↔ Paperless API:** the extracted UI communicates with the Paperless instance in the integrated Docker Compose stack through Kong and Keycloak.
2. **Paperless-compatible client ↔ Kong ↔ OCR ACL ↔ OCR service:** the test submits a synthetic PDF to the ACL's Azure-compatible endpoint and validates acceptance, polling, the OCR result, and the output PDF.

The tests are isolated in this directory. They do not modify the monolith or require contract changes. Coverage is limited to the endpoints in these flows; Paperless exposes many other endpoints that are not covered here.

## Architecture and approach

```text
Browser / Playwright
  └─ Extracted Angular UI (UI/)
       └─ Local Kong (:8085)
            └─ Paperless in the integrated Docker Compose stack

Test client / Playwright
  └─ Local Kong (:8085)
       └─ OCR ACL (Azure compatibility)
            └─ OCR service + worker + Redis
```

The first flow validates the Angular UI against the Paperless instance in the integrated Compose stack, using Keycloak authentication and routing through Kong. Playwright opens a browser window for sign-in; it does not save the password. The test creates a random tag and deletes it at the end. To validate handling of an HTTP `500`, Playwright injects a failed response in the browser without causing an error in the persistent Paperless service.

The OCR flow requires the integrated stack to be running. It uses `services/ocr/ocr-test-document.pdf`, a synthetic repository fixture. The generated OCR job follows the service's normal retention policy; the service does not currently expose a job deletion operation.

## Coverage

| Component | Scenario | Expected result |
|---|---|---|
| UI → Paperless API | List documents | `200`; valid `count`, `results`, types, and basic fields |
| UI → Paperless API | List saved views used by the dashboard | `200`; valid collection and basic types |
| UI → Paperless API | Create a test tag | `201`; valid tag schema |
| UI → Paperless API | Delete the created tag | `204`; the test-created resource is deleted in `finally` |
| UI → Paperless API | Invalid tag payload | `400`; JSON validation errors |
| UI → Paperless API | Request without a Bearer token | `401` |
| UI → Paperless API | Nonexistent document | `404`; JSON error response |
| UI → Paperless API | Injected backend error in the browser | `500`; the UI remains usable and produces no unhandled JavaScript error |
| Kong → OCR ACL | Missing API key | `401`; Azure-style `error.code/message` schema |
| Kong → OCR ACL | Invalid API key | `401`; Azure-style error schema |
| Kong → OCR ACL | Missing or invalid API version | `400`; Azure-style error schema |
| Kong → OCR ACL | Malformed JSON, missing/remote source, invalid or empty Base64 | `400`; Azure-style error schema |
| Kong → OCR ACL | Unknown operation or model | `404`; Azure-style error schema |
| Kong → OCR ACL | Unsupported document format | `415`; Azure-style error schema |
| Kong → OCR ACL | Polling/PDF request without an API key | `401`; Azure-style error schema |
| Kong → OCR ACL | Invalid version/model or expired/missing result job | `400` / `404`; Azure-style error schema |
| OCR ACL → OCR | Synthetic PDF accepted | `202`; `Operation-Location` and `running` status |
| OCR ACL → OCR | Poll until completion | `200`; Azure-compatible OCR result schema |
| OCR ACL → OCR | Download searchable PDF | `200`; `application/pdf` and `%PDF-` signature |

For OCR, job submission returns `202` and polling returns `200`. The ACL does not use `201` or `204`; those statuses apply to the Paperless tag lifecycle instead.

## Acceptance criteria

- Covered flows return the expected HTTP statuses and response bodies match the fields, types, and formats asserted by the tests.
- The UI remains usable after the injected `500` and produces no unhandled JavaScript error.
- The synthetic Paperless tag is deleted even if an assertion after creation fails.
- The ACL/OCR flow uses the repository's synthetic PDF and validates `Operation-Location`, final status, correlation, and the downloaded PDF.
- The password is entered directly in the local Keycloak page and is not saved or printed. Browser session state is stored under `test-results/`, which is excluded from Git; do not share it.
- The UI test creates and deletes a synthetic Paperless tag in `finally`; it does not upload documents or require monolith code changes.

## Requirements

- The integrated Docker Compose stack with Keycloak, Kong, Paperless, OCR ACL, and OCR worker running.
- The local Angular extraction in `UI/` with its Node dependencies installed.
- A Keycloak account that can access Paperless and has permission to create and delete tags.
- Node/npm, the lab's Playwright package, and Chromium.

The OCR test only accepts local destinations (`localhost`, `127.0.0.1`, or `::1`) to reduce the risk of sending the test document to a remote service.

## Running the tests

### Angular UI ↔ integrated backend

This no longer requires `uv` or syncing the monolith's Python dependencies. Start the integrated Compose stack from the repository root. Then install Playwright once from PowerShell:

```powershell
Set-Location C:\Users\DAVID\Desktop\paperless-ngx\labs\integration-testing
npm install
npx playwright install chromium
```

Run the UI suite from the same directory:

```powershell
npm run test:ui
```

Playwright starts `ng serve` at `http://localhost:4200` if no UI is already running. A Chromium window opens for Keycloak sign-in and the “Continue to Paperless” step. Playwright then stores only the local browser session state in `test-results/` and runs tests against `http://localhost:8085/api/`.

### Kong ↔ ACL ↔ real OCR service

With the integrated Compose stack running and the API key configured locally, run this from the lab directory:

```powershell
$env:OCR_ACL_BASE_URL = "http://localhost:8085"
# Set OCR_ACL_API_KEY in this session without printing it.
Set-Location C:\Users\DAVID\Desktop\paperless-ngx\labs\integration-testing
npm run test:ocr
```

`OCR_ACL_API_KEY` is required only for the authenticated OCR checks and must match the local ACL value configured as `OCR_ACL_MONOLITH_API_KEY`.

The tests do not read `.env` files or print credentials. Authenticated OCR calls suppress connection details in errors, and this suite disables traces to avoid saving the API key header. The UI suite creates and deletes a temporary tag. The OCR flow creates a job from the synthetic PDF; it does not create a Paperless document.

## Contracts and validation

- The covered Paperless response shapes are based on the existing endpoints, serializers, and responses consumed by the UI. Paperless does not have one local versioned contract covering all these routes.
- The OCR facade is validated against the Azure-compatible contract described in `ACL/README.md` and implemented in `ACL/OCR/Endpoints/AzureCompatibilityEndpoints.cs`.
- `docs/api/contracts/ocr/v1/openapi.yaml` describes the OCR jobs API. This lab enters through the ACL and validates the observable mapping to the format expected by Paperless.
- A `500` is not forced in persistent services; it is simulated at the browser HTTP layer. For OCR, `422`, `502`, and `504` depend on OCR engine errors or service availability and are not injected into the real stack by this suite. `413` is also omitted because testing it would require sending a payload larger than 50 MiB just to verify the limit. A terminal failure of an accepted job is represented by Azure-compatible `failed` status during polling, not by a later HTTP `422`.

## Results and evidence

The execution matrix, observed results, and limitations are maintained in [RESULTS.md](RESULTS.md). It distinguishes test discovery from functional execution and records failed or pending cases as well.

The latest run summaries and per-test console output are transcribed in [RESULTS.md](RESULTS.md), so the results can be reviewed without opening screenshots. Screenshots are also available in [`evidence/`](evidence/): [OCR suite](evidence/ocr-test.png) and [UI suite](evidence/ui-test.png). The recorded results are 6/6 OCR tests and 7/7 UI tests.

To generate local evidence after running the UI suite:

```powershell
npx playwright test --config playwright.ui.config.ts --reporter=list,html
```

The Playwright HTML report is additional evidence; review and redact sensitive data before sharing screenshots or traces.

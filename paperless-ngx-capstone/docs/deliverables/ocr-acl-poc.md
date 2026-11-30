# Decision Record — OCR ACL PoC (.NET)

> **Status update (2026-10-31).** The mock OCR (`ocr_service_mock/`), the
> mock-based Compose stack (`compose.ocr-poc.yml`), and the synthetic
> `paperless_stub/` caller were removed after the ACL was connected to the real
> `services/ocr`. The Paperless monolith remains unchanged and is not part of
> the current stack. Commands and references below are historical; use
> [OCR ACL Integration with the Real OCR Service](ocr-acl-integration.md) for
> the current flow.

---

## Table of Contents

1. [PoC Status and Scope](#1-poc-status-and-scope)
2. [Technical Decisions Adopted](#2-technical-decisions-adopted)
3. [PoC Findings and Results](#3-poc-findings-and-results)
4. [Limitations Detected and Next Steps](#4-limitations-detected-and-next-steps)
5. [Architectural Adjustments After the PoC](#5-architectural-adjustments-after-the-poc)
6. [Identified Risks and Proposed Mitigation Strategies](#6-identified-risks-and-proposed-mitigation-strategies)
7. [Annexes](#7-annexes)

---

## 1. PoC Status and Scope

This PoC exercises the integration boundary between a Paperless-style caller and the OCR Jobs API using a synthetic document. It demonstrates:

- request translation (legacy parser call shape → OCR Jobs contract),
- job submission and polling,
- result translation (OCR result → legacy parser getter values),
- archive transfer with integrity verification,
- rejection of an unsupported media type.

**What the PoC is not.** The mock OCR implementation does not run Tesseract or OCRmyPDF and does not store Paperless documents. The caller is a C# contract stub, not the Paperless-ngx Python parser, so this is not an end-to-end monolith integration.

### 1.1 Solution composition

The solution contains three projects because the PoC runs three separate processes:

| Project | Role | Production deliverable? |
|---|---|---|
| `OcrAcl.Api` | The ACL under evaluation (single deployable ASP.NET Core project). | Candidate (subject to team approval) |
| `OcrService.Mock` | Test double for the OCR service. Extracts text markers from a synthetic PDF; does not perform OCR. | No |
| `Paperless.Stub` | Synthetic HTTP caller that simulates the legacy parser's inputs and consumes getter-shaped results. | No |

### 1.2 Keep and defer

**Keep** (the pieces needed to demonstrate the minimum integration path): domain DTOs, Facade, translators, HTTP adapter, temporary artifact handoff, OCR service mock, and caller stub.

**Defer** (rollout/resilience concerns beyond the PoC acceptance criteria):

- **Canary routing and shadow comparison** — rollout mechanism; not required to validate the integration shape.
- **Circuit breaker** — resilience pattern; behavior under real OCR service failure needs separate design.
- **Metrics sink** — observability; no metrics endpoint or structured counters in the PoC.
- **Legacy-parser fallback** — a .NET process cannot directly instantiate Paperless's Python parser; any fallback requires an explicitly designed cross-process integration.

---

## 2. Technical Decisions Adopted

Each entry distinguishes between what was demonstrated and what still requires team approval.

| # | Decision | Rationale | Status |
|---|---|---|---|
| DT-01 | Implement the ACL as an ASP.NET Core HTTP service with `Domain`, `Application` (Facade + Translators + Ports) and `Adapters` layers, all in a single deployable project (`OcrAcl.Api`). | Keeps the legacy parser boundary separate from the OCR service contract and its transport details. Responsibilities are grouped by role rather than split into a separate class-library project. Allows replacing the adapter without changing translation logic or domain models. | Demonstrated in the PoC; production technology decision requires team approval. |
| DT-02 | Keep the OCR service interaction asynchronous (`POST /v1/ocr/jobs` → poll status → fetch result/artifact), while the ACL presents a **synchronous** parse operation to its caller. | Preserves the existing jobs contract and hides polling from a synchronous caller. The Facade coordinates submission, polling, translation and artifact retrieval as a single opaque operation. | Demonstrated against the mock; production behavior and timeout policy require review. |
| DT-03 | Model the Tesseract parser's `ParserContext`, `parse()` inputs and post-parse getter values in the HTTP boundary. Leave thumbnail generation and date-parser fallback in Paperless. | The ACL HTTP operation combines `configure()` and `parse()` inputs because HTTP is stateless. `get_date()` returns `null`, matching the legacy Tesseract parser; the Paperless consumer's existing date fallback remains responsible. Neither the OCR Jobs API nor the ACL generates thumbnails. | Implemented in the PoC contract simulator; no real Paperless worker integration yet. |
| DT-04 | Use a .NET caller stub (`Paperless.Stub`) and a .NET OCR mock (`OcrService.Mock`) with synthetic content. The stub owns its HTTP DTOs and depends only on the public HTTP shape, not on ACL implementation types. | Exercises the integration boundary without changing Paperless or running a real OCR engine. Validates the boundary shape without adding a Python adapter to the monolith. | PoC-only test arrangement; not a production service to deploy. |
| DT-05 | Transfer the searchable PDF archive through an ACL artifact URL (`/internal/ocr/artifacts/{id}`) and verify its size and SHA-256 before returning it to the caller. | A filesystem path inside the ACL container is not a valid path in the caller's container. Integrity verification prevents delivering corrupted or truncated archives. | Demonstrated in the PoC; storage and retention behavior need production design. |
| DT-06 | Remove the `OcrAcl.Core` class library from the plan. | It added a project boundary without a reusable production component and created unnecessary DTO coupling between the ACL and the stub. | Decided during the PoC; recorded for traceability. |
| DT-07 | Propagate and preserve `X-Correlation-ID` through the full chain: stub → ACL → OCR service. The ACL generates a UUID if the header is absent or invalid. | Enables distributed tracing and log correlation across all services. Aligned with the correlation ID policy in `docs/api/contracts/contracts.md`. | Implemented in `Program.cs`; gateway-level enforcement and strict format validation are pending. |
| DT-08 | Validate the document MIME type explicitly in `PaperlessRequestTranslator` against a declared supported set (PDF, JPEG, PNG, TIFF, GIF, BMP, WebP, HEIC). | Early validation prevents submitting unsupported documents to the OCR service and enables a clear `422 Unprocessable Entity` response before any job is submitted. | Implemented and validated in the smoke test (PASS). |

---

## 3. PoC Findings and Results

### 3.1 Build

The .NET solution (`OcrAcl.Poc.sln`) built successfully with **zero warnings and zero errors**:

```powershell
dotnet build OcrAcl.Poc.sln --no-restore --maxcpucount:1
```

All three projects — `OcrAcl.Api`, `OcrService.Mock` and `Paperless.Stub` — compiled without circular dependencies.

### 3.2 Loopback smoke run — five PASS results

The loopback smoke flow was executed with the mock and the ACL as local .NET processes:

| Scenario | Result | Description |
|---|---|---|
| Parser contract mapping | **PASS** | `ParserContext`, `parse()` arguments, and text / date / page-count / archive getters match the legacy Tesseract boundary. |
| OCR job lifecycle | **PASS** | Job submission, polling, result translation and artifact retrieval completed end-to-end. |
| `produce_archive=false` + GIF | **PASS** | The ACL omitted the archive when `produce_archive=false` and accepted a GIF input, returning `pageCount: null` (matching legacy Tesseract behavior for non-PDFs). |
| Unsupported media type rejection | **PASS** | `application/octet-stream` was rejected with `422 Unprocessable Entity` before job submission. |
| Controlled OCR failure | **PASS** | A simulated OCR service failure was translated into a controlled `502 Bad Gateway` response. |

The smoke run uses only synthetic bytes and removes its temporary output file. It validates boundary and translation behavior, **not** OCR quality or performance.

### Validation

![ACL-PASS](https://res.cloudinary.com/cardonagarciadavid11/image/upload/v1792276607/ACL-TEST_saludk.png)

### 3.3 Docker Compose validation

```powershell
docker compose --profile test -f compose.ocr-poc.yml config --quiet
```

Result: **passed** (configuration is valid).

Starting the Compose containers was attempted, but Docker Desktop's Linux Engine named pipe returned `permission denied`. Image build and container startup therefore remain **unverified** in this environment.

### 3.4 IAM verification status

The smoke run uses an opaque synthetic bearer value (`OCR_SERVICE_TOKEN`). It does **not** obtain or validate a Keycloak JWT, issuer, audience, signature, expiration or roles. The mock's token comparison is a test double and must not be presented as JWT validation or a production authorization implementation.

### 3.5 Compatibility with the legacy Tesseract parser

Verified against `paperless-ngx-legacy/src/paperless/parsers/__init__.py`, `src/paperless/parsers/tesseract.py`, and the consumer call site in `src/documents/consumer.py`:

| Legacy parser operation / value | PoC boundary behavior |
|---|---|
| `configure(ParserContext(mailrule_id))` | The request accepts `context.mailRuleId`. Tesseract's `configure()` is currently a no-op, so this context is not forwarded to the OCR service. |
| `parse(document_path, mime_type, *, produce_archive=True)` | Sends file bytes and original filename as multipart, the detected MIME type as the part content type, and `produceArchive` as a separate field (default `true`, matching the parser signature). The monolith filesystem path is not sent because it is not accessible inside the ACL container. |
| `get_text()` | Returned as `text`; the synthetic OCR mock supplies deterministic marker text. |
| `get_date()` | Returned as `date: null`, matching the legacy Tesseract parser. The Paperless consumer's date-parser fallback remains responsible for extraction. |
| `get_archive_path()` | Returned as an HTTP `archivePath` reference when requested and available, or `null`. The caller must download it into its own approved storage workflow. |
| `get_page_count(document_path, mime_type)` | Returns the OCR result page count for PDFs and `null` for non-PDFs, matching Tesseract behavior. |
| `get_thumbnail(document_path, mime_type)` | Remains owned by Paperless. Neither the OCR Jobs API nor the ACL generates thumbnails. |
| `ParseError` | Simulated OCR failures → `502 Bad Gateway`. Invalid parser-boundary input is rejected with `422` before job submission. |

This validates the boundary shape without adding a Python adapter to the monolith. It does **not** prove that the real Paperless worker invokes this endpoint.

### 3.6 Validated project structure

```text
ACL/OCR/
├── Adapters/
│   ├── InMemoryArtifactStore.cs       # PoC-only artifact handoff (in-memory)
│   └── OcrServiceAdapter.cs           # HTTP client for the OCR Jobs lifecycle
├── Application/
│   ├── Facade/OcrFacade.cs            # Coordinates the synchronous parse workflow
│   ├── Ports/OcrServicePort.cs        # Application-facing ports (IOcrServicePort, IArtifactStore)
│   └── Translators/PaperlessTranslators.cs  # Request/result mapping + JSON wire translation
├── Domain/Contracts.cs                # Parse / job / result models + domain exceptions
├── Program.cs                         # HTTP composition, endpoints, configuration
└── OcrAcl.Api.csproj
```

`ACL/Search/` is reserved for a future Search adapter; it is not implemented
as part of this OCR deliverable.

---

## 4. Limitations Detected and Next Steps

### 4.1 Limitations

| # | Limitation | Potential impact |
|---|---|---|
| L-01 | The real Paperless worker is not connected; the demonstrated caller is a C# contract stub. | The integration may not preserve worker lifecycle, local-file/storage handling, error handling or operational behavior. |
| L-02 | The ACL blocks synchronously while the OCR job is processed (polling loop). | Long OCR jobs may exceed caller, proxy or platform timeouts and tie up request capacity. |
| L-03 | Mock authentication is an opaque bearer string comparison, not JWT validation. | The PoC provides no evidence of production IAM enforcement. |
| L-04 | Mock jobs and artifacts are held in memory (`InMemoryArtifactStore`, `ConcurrentDictionary`). | Data is lost on restart; no retention, expiry or multi-instance behavior. |
| L-05 | OCR output is simulated; no real OCR engine is invoked. | Accuracy, throughput, supported document formats and resource usage remain unknown. |
| L-06 | The archive URL is an in-process PoC handoff; archive generation may occur even when unused. | Production storage access, authorization, cleanup and unnecessary work are unresolved. |
| L-07 | `produce_archive` has no exact counterpart in the OCR Jobs contract options. | The OCR service may still create an artifact even when the parser did not request one; avoiding that work requires a future contract change. |
| L-08 | Paperless parser methods use local paths and in-process state; the ACL is stateless HTTP. | Returning an ACL URL does not copy the archive into Paperless storage or provide the exact local-path lifecycle. |
| L-09 | Docker Compose container startup was not verified (`permission denied` on the Linux Engine named pipe). | Containerized behavior and inter-service network resolution are unconfirmed in this environment. |
| L-10 | The current Keycloak setup grants the OCR worker `ocr:extract` only. The ACL requires both `ocr:extract` (submission) and `ocr:job-read` (polling/results). | The ACL service account lacks the minimum permissions for the full async job lifecycle against the real OCR API. |

### 4.1.1 Resolved by the integration increment

- **L-03 / R-03**: replaced the opaque mock token with Keycloak
  `client_credentials` token acquisition and real JWT validation by the OCR
  service.
- **L-10 / R-09**: added the dedicated `codeforce-paperless-ocr-acl` service
  account with `ocr:extract` and `ocr:job-read`, plus the `ocr-api` audience
  mapper.
- **DT-07**: `X-Correlation-ID` is now propagated on submission, polling,
  result and artifact requests.

See [OCR ACL Integration with the Real OCR Service](ocr-acl-integration.md).

### 4.2 Next steps (prioritized)

1. Review and approve or amend the architectural proposals in this record; create an ADR only after the team accepts a lasting architectural decision.
2. Review and approve the field-by-field mapping in this record against the OCR OpenAPI contract.
3. Define and agree on how the Python Paperless worker invokes the external .NET ACL, and on the HTTP / timeout / error contract between them.
4. Replace the mock bearer comparison with Keycloak token acquisition and full JWT validation (signature/JWKS, issuer, audience, expiration, least-privilege roles) for the intended deployment topology.
5. Define artifact persistence/retention and verify failure, timeout, retry and cancellation semantics.
6. Run the documented Compose smoke flow in an environment with a functioning Docker Desktop Linux Engine and capture the containerized result in the merge request or team wiki.
7. Grant the ACL service account both `ocr:extract` and `ocr:job-read` in the Keycloak client/realm.

---

## 5. Architectural Adjustments After the PoC

### 5.1 Confirmed adjustments

The demonstrated flow adds an HTTP ACL boundary between the Paperless caller and the OCR Jobs API. The ACL owns request/result translation, job polling and artifact handoff; the OCR service remains behind its asynchronous job contract. This makes the caller-facing operation synchronous while ACL-to-OCR communication remains asynchronous request/polling over HTTP. It does not use a message broker.

**a) `OcrAcl.Core` class library removed.** It added a project boundary without a reusable production component and caused unnecessary DTO coupling between the ACL and the stub. Domain responsibilities were consolidated into `OcrAcl.Api/Domain/Contracts.cs` within the single deployable project.

**b) Stub depends only on the public HTTP shape.** `Paperless.Stub` owns its own HTTP DTOs and does not reference any ACL implementation type, so it validates the public contract without being affected by internal refactors.

**c) Explicit responsibility boundary between Paperless and the ACL.**

| Responsibility | Owner | Notes |
|---|---|---|
| Thumbnail generation | Paperless (monolith) | Outside the OCR Jobs contract; the ACL does not generate thumbnails. |
| Date-parser fallback | Paperless (monolith) | `get_date()` returns `null`; the Paperless consumer applies its existing fallback logic. |
| Async job polling | ACL (`OcrServiceAdapter.WaitForCompletionAsync`) | The caller receives a synchronous result; polling complexity is encapsulated in the ACL. |
| Archive integrity verification | ACL (`DownloadArtifactAsync` — SHA-256 + size check) | Verified before returning the archive to the caller. |
| Persistent archive storage | **Pending design** | `InMemoryArtifactStore` is PoC-only; an approved shared storage design is required for production. |
| `X-Correlation-ID` generation | ACL (when absent from caller) | The ACL generates a UUID if the header is absent or invalid; echoed in all responses. |

**d) Internal endpoint `POST /internal/ocr/parse` is PoC-scoped.** It is not an addition to the OCR service's public OpenAPI; it is an internal ACL boundary specific to this PoC. Any production contract must be separately approved.

**e) Open questions for the next integration phase.** Before claiming end-to-end integration, the team must define and approve:

- how the Python Paperless worker invokes the external .NET ACL;
- how the returned archive is stored and what the local-path lifecycle looks like on the monolith side;
- how correlation IDs and user/document authorization context propagate across the boundary;
- how the ACL's synchronous wait fits the caller's timeout budget.

### 5.2 Demonstrated flow

```mermaid
sequenceDiagram
    participant P as Paperless stub
    participant F as .NET ACL Facade
    participant A as OCR HTTP Adapter
    participant O as .NET OCR service mock
    P->>F: multipart file + ParserContext + produce_archive
    F->>A: file + configured OCR service options
    A->>O: POST /v1/ocr/jobs (Bearer + multipart)
    O-->>A: 202 Accepted + jobId
    loop until terminal status or timeout
        A->>O: GET /v1/ocr/jobs/{jobId}
        O-->>A: status
    end
    A->>O: GET /v1/ocr/jobs/{jobId}/result
    O-->>A: text + page count + artifact metadata
    A->>O: GET /v1/ocr/jobs/{jobId}/result/artifact
    O-->>A: searchable PDF bytes
    F-->>P: text/date/archive URL/page count (legacy parser result getters)
    P->>F: GET artifact reference
    F-->>P: verified PDF bytes
```

Component responsibilities:

- **Facade:** coordinates the parse operation and hides job polling from the caller.
- **Translator:** maps the legacy parser call shape to the OCR Jobs contract, validates service responses, and maps results to the values exposed by the legacy parser getters.
- **Adapter:** uses `HttpClient` for the OpenAPI job lifecycle and verifies the downloaded artifact size and SHA-256.
- **OCR mock:** implements the subset of the existing asynchronous OpenAPI contract used by this PoC.
- **Paperless stub:** a contract simulator, not the Paperless-ngx Python parser.

Response shape of `POST /internal/ocr/parse`:

```text
200 OK  { requestId, text, date: null, archivePath, archiveSha256, pageCount }
X-Correlation-ID: <uuid>
```

### 5.3 What the PoC does NOT authorize

- Any change to the monolith, the OCR service's public OpenAPI, or the approved service boundaries.
- End-to-end integration with the real Paperless-ngx worker.
- Deployment to any shared or production environment.

---

## 6. Identified Risks and Proposed Mitigation Strategies

| # | Risk | Likelihood | Impact | Proposed mitigation |
|---|---|---|---|---|
| R-01 | **Real Paperless worker not connected** — the demonstrated caller is a C# stub, not the Python parser. | High | High | Review the field/getter mapping with the team; implement and review an approved cross-process caller adapter; run synthetic end-to-end tests before claiming integration. |
| R-02 | **Synchronous timeout under long OCR jobs** — the ACL blocks while the job is processed; long jobs may exceed caller, proxy or platform timeouts. | Medium | High | Agree timeout budgets across caller, gateway, ACL and OCR service; test timeout/cancellation behavior; consider a durable asynchronous caller workflow if synchronous waiting is unsuitable. |
| R-03 | **No real IAM enforcement** — mock authentication is an opaque bearer comparison, not JWT validation. | High | Critical | Before connecting services, acquire tokens from Keycloak and validate signature/JWKS, issuer, audience, expiration and least-privilege roles at the protected service boundary. The ACL service account needs `ocr:extract` and `ocr:job-read`. |
| R-04 | **In-memory job and artifact storage** — data is lost on restart; no retention or multi-instance behavior. | Certain (PoC-only) | High in production | Define durable job ownership and artifact storage/retention in the OCR service design before any production use. |
| R-05 | **OCR quality unknown** — the mock extracts synthetic text markers; no real OCR engine is invoked. | Certain (PoC-only) | Medium | Validate accuracy, throughput, supported formats and resource usage in a separate OCR-service test using approved synthetic fixtures. |
| R-06 | **ACL artifact URL ≠ Paperless local path** — returning a URL does not copy the archive into Paperless storage or provide the exact local-path lifecycle. | High | High | Implement a reviewed monolith-side adapter that downloads the archive and exposes the expected parser getter behavior; keep the local file lifecycle in the monolith. |
| R-07 | **`produce_archive` has no exact OCR Jobs counterpart** — the OCR service may create an artifact even when the parser did not request one. | Medium | Low–Medium | Keep thumbnail/date fallback in Paperless; have the ACL avoid downloading or returning unrequested archives; review whether the OCR contract needs an explicit archive-generation option before production integration. |
| R-08 | **Containerized smoke run not verified** — Docker Desktop Linux Engine returned `permission denied`; image build and container startup are unconfirmed. | Known | Medium | Run the Compose smoke flow in an environment with a functioning Linux Engine; capture the containerized result in the MR or team wiki. |
| R-09 | **Keycloak roles insufficient for the ACL** — only `ocr:extract` is granted to the OCR worker; the ACL requires `ocr:extract` + `ocr:job-read`. | High | High | Grant the ACL service account both roles in the Keycloak client/realm before connecting to the real OCR API. |
| R-10 | **No automated contract tests** — the smoke run is manual; `tests/contracts/` contains no automated tests for the ACL HTTP boundary. | High | Medium | Implement automated contract tests covering `POST /internal/ocr/parse` and `GET /internal/ocr/artifacts/{id}` to catch shape regressions on future changes. |

---

## 7. Annexes

### 7.1 Local run (PowerShell) — historical

> This mock-based stack was removed. The current end-to-end flow is documented
> in [OCR ACL Integration with the Real OCR Service](ocr-acl-integration.md).

The token below is generated for the local mock, held only in the shell, and is **not** a Keycloak JWT. The mock compares the bearer value to this configured test value; this does not validate production IAM.

```powershell
$env:OCR_SERVICE_TOKEN = [guid]::NewGuid().ToString('N')
docker compose -f compose.ocr-poc.yml up --build -d
docker compose --profile test -f compose.ocr-poc.yml run --build --rm paperless-stub
docker compose -f compose.ocr-poc.yml down
Remove-Item Env:OCR_SERVICE_TOKEN
```

The smoke run should print five `PASS` lines covering parser-contract mapping, job polling/artifact handoff, archive suppression and GIF support, unsupported-media rejection, and controlled service-failure handling. It uses only synthetic bytes and removes its temporary output file.

`OCR_LANGUAGES`, `OCR_MODE`, `OCR_DESKEW` and `OCR_ROTATE_PAGES` configure the downstream OCR service request and are not Paperless parser arguments. The ACL defaults them to `eng`, `skip`, `true` and `true` for the PoC.

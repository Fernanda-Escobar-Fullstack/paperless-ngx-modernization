# OCR Microservice Architecture

## Purpose

This document explains the current architecture of the OCR microservice. It also shows the future connection with Paperless-ngx. The current system and the future plan are different, so this document shows them in separate sections.

## 1. Current runtime architecture

The OCR microservice has a public .NET API and a private Python processing part. Redis connects the private services and keeps temporary job data.

```mermaid
flowchart LR
    C["API client"]
    K["Keycloak"]
    API["Public OCR API<br/>.NET 8"]
    CTRL["Private control API<br/>FastAPI"]
    R[("Redis")]
    W["Celery worker"]
    E["OCRmyPDF<br/>Tesseract"]
    F[("Private file volume")]

    C -->|"Client Credentials"| K
    K -->|"Signed JWT"| C
    C -->|"Document + JWT"| API
    API -->|"Internal HTTP + private key"| CTRL
    CTRL -->|"Job state"| R
    CTRL -->|"Input file"| F
    CTRL -->|"Queue task"| R
    R --> W
    W --> E
    W --> F
    W -->|"Status and result"| R
    API -->|"Read status/result"| CTRL
```

Only the .NET API is public in the local environment. It listens on `127.0.0.1:8000`. The control API, Redis, worker, and file volume stay inside Docker networks.

### Main responsibilities

| Part | Responsibility |
| --- | --- |
| Public OCR API | Receives requests, validates JWTs, roles, headers, files, and OCR options. |
| Control API | Creates jobs, keeps caller ownership, stores files, and sends Celery tasks. |
| Redis | Works as the Celery broker and temporary job/result store. |
| Celery worker | Runs document processing outside the HTTP request. |
| OCR engine | Uses OCRmyPDF and Tesseract to create text and searchable PDF files. |
| File volume | Keeps private input and output files used by the worker. |
| Keycloak | Issues signed tokens for the `ocr-api` audience. |

## 2. Request and processing flow

```mermaid
sequenceDiagram
    participant Client
    participant IAM as Keycloak
    participant API as .NET OCR API
    participant Control as Python Control API
    participant Redis
    participant Worker as Celery Worker
    participant Engine as OCR Engine

    Client->>IAM: Request access token
    IAM-->>Client: JWT
    Client->>API: POST /v1/ocr/jobs
    API->>API: Validate token, role, file, and options
    API->>Control: Submit metadata and optional file
    Control->>Redis: Save queued job
    Control->>Redis: Publish Celery task
    Control-->>API: Job accepted
    API-->>Client: 202 Accepted + jobId
    Redis->>Worker: Deliver task
    Worker->>Engine: Run OCR
    Engine-->>Worker: Text and searchable PDF
    Worker->>Redis: Save final status and result
    Client->>API: GET job status/result
    API->>Control: Read caller-owned job
    Control->>Redis: Read job/result
    Control-->>API: Job/result
    API-->>Client: 200 OK
```

The `202 Accepted` response means that the job entered the queue. It does not mean that OCR already finished. The client must check the job status until it becomes `succeeded` or `failed`.

## 3. Clean Architecture in the .NET API

```mermaid
flowchart TD
    API["OcrService.Api<br/>HTTP, authentication, validation"]
    APP["OcrService.Application<br/>use cases and ports"]
    DOM["OcrService.Domain<br/>job models"]
    INF["OcrService.Infrastructure<br/>worker client and readiness"]

    API --> APP
    API --> INF
    APP --> DOM
    INF --> APP
```

The project references follow these rules:

- `OcrService.Api` uses Application and Infrastructure.
- `OcrService.Application` uses Domain.
- `OcrService.Infrastructure` uses Application.
- `OcrService.Domain` does not depend on the other layers.

The Python worker is outside the .NET project layers. The .NET API communicates with it through a private HTTP boundary. This keeps HTTP security separate from OCR tool execution.

## 4. Security boundaries

- Keycloak signs the access tokens.
- The .NET API validates the signature, issuer, audience, lifetime, and required role.
- `ocr:extract` allows a caller to create a job.
- `ocr:job-read` allows a caller to read a job and its result.
- A normal caller can read only jobs created with the same token identity.
- The .NET API uses `OCR_INTERNAL_KEY` to call the private control API.
- The private services are not exposed on host ports.
- Uploaded files are checked by size, declared MIME type, and file signature.

## 5. Storage and job life cycle

Redis stores job metadata and results for the local implementation. Celery also uses Redis as its broker. Redis uses append-only persistence in the Docker volume.

The private file volume stores documents while they are processed. The worker removes the input after a terminal result. A successful job can keep a searchable PDF artifact. Result metadata has a seven-day expiration.

The job states are:

```text
queued -> processing -> succeeded
                     -> failed
```

## 6. Future Paperless-ngx integration

The complete Paperless integration is not connected yet.

```mermaid
flowchart LR
    P["Paperless-ngx monolith"]
    A["Anti-Corruption Layer"]
    G["API Gateway"]
    O["OCR microservice"]

    P -->|Azure-compatible OCR request| G
    G -->|API key route| A
    A -->|service JWT and OCR Jobs contract| O
```

The integration follows the Strangler Fig pattern. Paperless keeps its current consumption workflow and calls the Azure-compatible endpoint through Kong. The .NET ACL translates that request into the OCR Jobs contract, obtains its own Keycloak service token, and polls the asynchronous job API. The root Compose stack wires Paperless, Kong, ACL, and the OCR microservice together.

## 7. Current limits

- The local setup uses one Celery worker.
- Job listing and cancellation are implemented by the public API.
- S3 input needs an allowed bucket and credentials.
- Automatic cleanup of all stored output files is not implemented.
- Retries are bounded and apply only to failures marked transient.
- The local stack uses a single Redis instance and local volumes; it does not provide high availability or shared durable artifact storage.

## Sources in this repository

- `services/ocr/docker-compose.yml`
- `services/ocr/src/`
- `services/ocr/worker/`
- `docs/api/contracts/ocr/v1/openapi.yaml`
- `docs/deliverables/ocr-acl-poc.md`

# OCR Microservice Tech Stack

## Purpose

This document explains the technologies used by the OCR microservice. It describes the current implementation, not only a future plan.

## 1. Public API

| Technology | Why we use it | Main location |
| --- | --- | --- |
| C# | Main language for the public API and application rules. | `services/ocr/src/**/*.cs` |
| .NET 8 | Runtime and build target for the four .NET projects. | `services/ocr/src/*/*.csproj` |
| ASP.NET Core Minimal API | Provides HTTP routes with a small amount of setup. | `services/ocr/src/OcrService.Api/Program.cs` |
| JWT Bearer authentication | Validates signed Keycloak tokens and protects OCR operations. | `services/ocr/src/OcrService.Api/Security/` |
| Clean Architecture | Separates HTTP, use cases, domain models, and infrastructure. | `services/ocr/src/` |

The .NET solution has four projects:

- **API:** HTTP endpoints, authentication, request parsing, and error responses.
- **Application:** use cases, validation rules, and interfaces.
- **Domain:** OCR job and result models.
- **Infrastructure:** private worker client and readiness checks.

The API uses the `Microsoft.AspNetCore.Authentication.JwtBearer` package. It checks the Keycloak issuer, `ocr-api` audience, token lifetime, RS256 signature, and client roles.

## 2. Private processing services

| Technology | Why we use it | Main location |
| --- | --- | --- |
| Python 3.12 | Language used by the private control API and worker. | `services/ocr/worker/Dockerfile` |
| FastAPI | Provides the private job intake and result endpoints. | `services/ocr/worker/control.py` |
| Uvicorn | Runs the private FastAPI service. | `services/ocr/docker-compose.yml` |
| Celery | Executes OCR work outside the public HTTP request. | `services/ocr/worker/tasks.py` |
| Redis 7 | Works as the Celery broker and temporary job/result store. | `services/ocr/docker-compose.yml` |
| Boto3 | Reads an optional document from an allowed S3 bucket. | `services/ocr/worker/engine.py` |

The control API and Celery worker are private. They do not publish ports to the host machine. The public .NET API calls the control API with a private internal key.

## 3. OCR tools

| Tool | Purpose |
| --- | --- |
| OCRmyPDF | Runs the OCR pipeline and creates a searchable PDF. |
| Tesseract | Recognizes text in document images. |
| English language pack | Supports `eng` OCR requests. |
| Spanish language pack | Supports `spa` OCR requests. |
| Poppler tools | Extract PDF text and count PDF pages. |
| Unpaper | Supports image cleanup used by OCRmyPDF. |

The worker calls these tools with an argument list. It does not build a shell command from the document filename. This lowers command injection risk.

## 4. Containers and local infrastructure

| Technology | Purpose |
| --- | --- |
| Docker | Builds isolated images for the .NET API and Python worker. |
| Docker Compose | Starts the API, control service, worker, and Redis together. |
| Docker named volumes | Keep Redis data and private OCR files between normal restarts. |
| Environment variables | Provide local configuration without adding secrets to code. |

The OCR API also joins the IAM Docker network. It uses the internal Keycloak address for metadata while still checking the public token issuer.

## 5. API contract and data formats

| Technology | Purpose |
| --- | --- |
| OpenAPI 3.1 | Defines the versioned public OCR contract. |
| JSON | Represents job metadata, status, results, and errors. |
| Multipart form data | Uploads a local document and OCR options. |
| Problem JSON | Returns safe and consistent API error information. |
| JWT | Carries the caller identity, audience, and OCR roles. |

The official OCR contract is `docs/api/contracts/ocr/v1/openapi.yaml`. The service documentation must not create a second competing contract.

## 6. Testing tools

| Tool | Purpose |
| --- | --- |
| xUnit | Tests .NET application behavior. |
| pytest | Tests Python worker behavior. |
| Bash and curl | Run health checks and end-to-end smoke tests. |
| Docker Compose | Runs integration tests with real local services. |
| Synthetic documents | Test OCR without personal or production information. |

The main test locations are:

```text
services/ocr/tests/OcrService.Application.Tests/
services/ocr/tests/worker/
services/ocr/tests/health-check.sh
services/ocr/tests/submission-smoke.sh
services/ocr/tests/ocr-result-smoke.sh
```

## 7. Why this stack fits the project

The .NET API keeps the public contract and security rules in a strongly typed application. Python gives the worker direct access to common OCR and background processing tools. Redis and Celery support an asynchronous job flow, so a long OCR task does not keep the original HTTP request open.

This mixed stack adds more containers and two programming languages. The team must maintain a clear private boundary between them. The current design uses a small internal HTTP API and a private key for that boundary.

## 8. Technologies not used as full solutions yet

- There is no dedicated OCR relational database.
- There is no complete cloud object storage service for local uploads.
- S3 is optional and only works with an allowed bucket and credentials.
- There is no Kubernetes deployment.
- There is no horizontal worker scaling in the local setup.
- There is no complete distributed tracing system yet.
- There is no full automatic retry policy for every failed OCR task.

New technologies should be added only after the team understands the need and approves the architectural effect.

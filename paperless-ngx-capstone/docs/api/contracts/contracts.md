# Paperless-ngx API Contracts

## Files

- `contracts/common/v1/components.yaml` — shared schemas, headers, security scheme, and error responses.
- `contracts/ocr/v1/openapi.yaml` — asynchronous OCR jobs and results.
- `contracts/search/v1/openapi.yaml` — public search and internal index-management operations.

## Security and Keycloak

Clients send Keycloak access tokens as `Authorization: Bearer <access_token>`. The gateway and services must validate the token signature, trusted `iss`, `exp`, and intended `aud`; a valid JWT alone does not grant document access. The OpenAPI `bearerAuth` scheme describes token transport, not runtime validation.

The custom `x-required-roles` extension documents the minimum Keycloak client role for each operation. It is a project convention and is not enforced by OpenAPI tooling itself. Backend and gateway policy must enforce it.

| Client role | Purpose |
|---|---|
| `ocr:extract` | Submit OCR jobs |
| `ocr:job-read` | Read/list OCR jobs and results |
| `ocr:job-cancel` | Cancel an OCR job |
| `ocr:admin` | Administrative OCR visibility/actions; assign with the relevant read role where required |
| `search:read` | Search, suggestions, similar documents |
| `search:index-write` | Upsert indexed documents |
| `search:index-delete` | Delete indexed documents / write tombstones |
| `search:index-read` | Read index operation status |
| `search:admin` | Start administrative index rebuilds |

Use separate Keycloak clients/service accounts for internal service-to-service traffic and grant least privilege. Do not expose internal index-management routes through the public gateway. Configure token audience and role mappers explicitly, then inspect a real access token before implementing claims parsing.

A role authorizes an operation, not every document. Search must enforce document-level ACL visibility. Monolith user/group IDs are canonical application IDs and must be mapped to authenticated Keycloak identities in the ACL integration layer; do not assume the JWT `sub` equals a monolith numeric ID. The Search ACL owns a durable per-document synchronization version because Paperless does not expose a monotonically increasing revision counter; its outbox publishes versioned CloudEvents to the Search Redis Stream.

## Correlation ID policy

- Clients should send `X-Correlation-ID` on every request. Values must match `^[A-Za-z0-9._:-]+$` and contain 8–128 characters.
- At the public boundary, the gateway preserves a valid supplied value; if absent, it generates a new value. An invalid supplied value is rejected with `400 INVALID_CORRELATION_ID`.
- Before forwarding, the gateway supplies the header. Search and other services that use the shared required `CorrelationId` parameter must reject missing or invalid values with `400`.
- **OCR exception (US-08.4):** the OCR service itself generates `X-Correlation-ID` when it is absent (including direct calls). A supplied malformed or duplicated value returns `400 INVALID_CORRELATION_ID`. OCR operations use their own optional `OcrCorrelationId` parameter, without changing the shared component.
- Every non-health response, including errors and `204`, returns `X-Correlation-ID`. Health probes are the explicit exception.
- Propagate the same value into structured logs, distributed traces where applicable, and asynchronous message headers/metadata (`ocr.job.completed`, `ocr.job.failed`, and document-indexing events). Never use it as an authentication or authorization claim.

## Pagination and dates

List/search responses use `{ "items": [...], "pagination": { "page", "pageSize", "totalItems", "totalPages" } }`. `created` is a calendar date (`format: date`, `YYYY-MM-DD`) and is used consistently by index payloads, search results, and date filters. `createdAt`/`updatedAt` remain timestamps (`date-time`).

## Gateway route alignment

`x-gateway` is the source metadata for route configuration. The gateway must route public routes only; internal index-management routes must be available only on the private service network or an explicitly protected internal route. Body limits include serialization/multipart overhead and must exceed the payload's documented content limit.

| Service operation | Route ID | Exposure | Timeout | Max body |
|---|---|---:|---:|---:|
| `POST /v1/ocr/jobs` | `ocr-create-job` | public | 60000 ms | 55 MiB |
| `GET /v1/ocr/jobs` | `ocr-list-jobs` | public | 10000 ms | 1 MiB |
| `GET /v1/ocr/jobs/{jobId}` | `ocr-get-job` | public | 10000 ms | 1 MiB |
| `POST /v1/ocr/jobs/{jobId}/cancel` | `ocr-cancel-job` | public | 10000 ms | 1 MiB |
| `GET /v1/ocr/jobs/{jobId}/result` | `ocr-get-result` | public | 15000 ms | 1 MiB |
| `GET /v1/ocr/jobs/{jobId}/result/artifact` | `ocr-download-artifact` | public | 120000 ms | 1 MiB |
| `GET /v1/search/documents` | `search-documents` | public | 10000 ms | 1 MiB |
| `GET /v1/search/documents/suggestions` | `search-suggestions` | public | 5000 ms | 1 MiB |
| `GET /v1/search/documents/{documentId}/similar` | `search-similar` | public | 10000 ms | 1 MiB |
| `PUT /v1/search/index/documents/{documentId}` | `search-index-upsert` | internal | 30000 ms | 11 MiB |
| `DELETE /v1/search/index/documents/{documentId}` | `search-index-delete` | internal | 10000 ms | 1 MiB |
| `POST /v1/search/index/rebuild` | `search-index-rebuild` | internal | 10000 ms | 1 MiB |
| `GET /v1/search/index/operations/{operationId}` | `search-index-operation` | internal | 10000 ms | 1 MiB |

Health probes use `x-gateway.exposure: none` in both contracts and are not routed through the gateway.

## Error code catalog

Common codes are defined in `components.yaml#/components/schemas/CommonErrorCode`. Service-specific codes remain allowed by `Problem.code` and must be documented near the relevant operation/schema. Current documented examples include:

- Shared: `INVALID_CORRELATION_ID`, `INVALID_PARAMETER`, `INVALID_REQUEST`, `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `PAYLOAD_TOO_LARGE`, `UNSUPPORTED_MEDIA_TYPE`, `VALIDATION_ERROR`, `RATE_LIMIT_EXCEEDED`, `INTERNAL_ERROR`, `SERVICE_UNAVAILABLE`.
- OCR: `IDEMPOTENCY_KEY_REUSED`, `IDEMPOTENCY_REQUEST_IN_PROGRESS`, `OCR_JOB_ALREADY_FINISHED`, `OCR_JOB_NOT_SUCCEEDED`, `RESULT_EXPIRED`, `OCR_ENGINE_ERROR`, `OCR_UNREADABLE_DOCUMENT`, `OCR_ENCRYPTED_DOCUMENT`, `OCR_TIMEOUT`, `OCR_SOURCE_NOT_FOUND`.
- Search/indexing: `STALE_VERSION`, `IDEMPOTENCY_KEY_REUSED`, `INVALID_DOCUMENT_METADATA`, `INDEX_OPERATION_FAILED`.

Return `application/problem+json` for API errors, with HTTP status and body `status` kept consistent. `Retry-After` expresses the delay before retrying after throttling/service unavailability, and the recommended polling delay for asynchronous jobs.

## Versioning and review checklist

- Versioned resource paths use `/v1`; incompatible changes require `/v2`. Additive, backward-compatible fields may be added to `/v1`.
- Keep shared component references relative and valid.
- Confirm every non-health response returns `X-Correlation-ID`. For request parameters, require it for Search and the other shared-contract operations; OCR uses the optional `OcrCorrelationId` parameter and generates a value when absent.
- Confirm every protected operation uses `bearerAuth` and declares `x-required-roles`.
- Confirm public/internal gateway exposure, timeout, body limit, and route ID match deployment configuration.
- Run OpenAPI lint and reference resolution for all three YAML files before merging.
- Review contracts with both service implementers and record approval in the US-07 Merge Request.

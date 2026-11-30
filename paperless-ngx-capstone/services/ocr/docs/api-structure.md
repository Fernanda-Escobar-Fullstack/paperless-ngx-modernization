# OCR Service API Structure

## Purpose

This document explains the OCR API implemented in the current repository. The OpenAPI contract remains the authoritative source.

The official source of truth is:

```text
docs/api/contracts/ocr/v1/openapi.yaml
```

This page is an easy guide. It does not replace the OpenAPI contract.

## 1. Base address

The direct local address is:

```text
http://127.0.0.1:8000
```

Only the public .NET API is exposed on this address. The Python control API and Redis stay private inside Docker.

## 2. Implemented routes

| Method | Route | Required role | Purpose |
| --- | --- | --- | --- |
| `POST` | `/v1/ocr/jobs` | `ocr:extract` | Create an OCR job from an upload or S3 reference. |
| `GET` | `/v1/ocr/jobs` | `ocr:job-read` | List the caller's jobs with filters and pagination. |
| `GET` | `/v1/ocr/jobs/{jobId}` | `ocr:job-read` | Read the current job state. |
| `POST` | `/v1/ocr/jobs/{jobId}/cancel` | `ocr:job-cancel` | Cancel a queued or processing job. |
| `GET` | `/v1/ocr/jobs/{jobId}/result` | `ocr:job-read` | Read the text and result metadata. |
| `GET` | `/v1/ocr/jobs/{jobId}/result/artifact` | `ocr:job-read` | Download the searchable PDF. |
| `GET` | `/health/live` | None | Check that the API process can respond. |
| `GET` | `/health/ready` | None | Check job-state Redis, broker Redis, private file storage, and at least one responding Celery worker. |

The health endpoints do not require a JWT or correlation ID.

## 3. Create a job

### Multipart upload

The request uses `multipart/form-data`.

| Field | Required | Description |
| --- | --- | --- |
| `file` | Yes | One document file, up to 50 MiB. |
| `documentId` | No | Positive Paperless document ID. |
| `clientReference` | No | Client value with a maximum of 128 characters. |
| `options` | No | JSON object with OCR options. |

Supported media types:

- `application/pdf`
- `image/jpeg`
- `image/png`
- `image/tiff`
- `image/webp`
- `image/bmp`
- `image/gif`

The API checks both the declared media type and the file signature. A renamed file with the wrong content is rejected.

Example:

```bash
curl -i -X POST http://127.0.0.1:8000/v1/ocr/jobs \
  -H "Authorization: Bearer $OCR_TEST_TOKEN" \
  -H 'X-Correlation-ID: example-correlation-1234' \
  -H 'Idempotency-Key: example-upload-1234' \
  -F 'file=@sample.pdf;type=application/pdf' \
  -F 'options={"languages":["eng"],"mode":"skip"};type=application/json'
```

### S3 reference

The same route also accepts `application/json` with an S3 source:

```json
{
  "source": {
    "storageUri": "s3://allowed-bucket/document.pdf",
    "mimeType": "application/pdf"
  },
  "options": {
    "languages": ["eng"]
  }
}
```

The worker only reads buckets listed in `OCR_ALLOWED_S3_BUCKETS`. It also needs valid local AWS or S3-compatible credentials. Arbitrary HTTP URLs are not accepted by the worker.

### Successful response

A valid request returns `202 Accepted`, a `Location` header, and an OCR job body.

```json
{
  "jobId": "0b8d3f0e-6a1c-4c58-9d54-0f3b1c1a7e22",
  "status": "queued",
  "source": {
    "kind": "upload",
    "filename": "sample.pdf",
    "mimeType": "application/pdf"
  },
  "attempts": 0,
  "createdAt": "2026-10-27T15:04:05Z"
}
```

`202 Accepted` means the job was queued. It does not mean OCR is complete.

## 4. OCR options

| Option | Description |
| --- | --- |
| `languages` | One to five different Tesseract language codes. Default: `eng`. |
| `mode` | `auto`, `off`, `skip`, `redo`, `force`, or `skip_noarchive`. `auto` follows Paperless born-digital detection; `off` does not run OCR, returns existing PDF text when available, and can optionally create a rendition. |
| `produceArchive` | Retain/publish the generated PDF artifact. Default: `true`; `false` suppresses the artifact while preserving the text result. |
| `outputType` | `pdf`, `pdfa`, `pdfa-1`, `pdfa-2`, or `pdfa-3`. |
| `clean` | `none`, `clean`, or `clean-final`. |
| `deskew` | Correct page alignment when `true`. |
| `rotatePages` | Detect and correct page rotation when `true`. |
| `pages` | Optional page list or range. |
| `imageDpi` | Fallback image DPI from 72 to 1200 when metadata is missing or unusable. Embedded DPI takes precedence; without either, the worker estimates DPI from A4 width and falls back to 300 for impractical estimates. |

Unknown option fields are rejected. The local worker image currently includes English and Spanish Tesseract language packs.

## 5. Important headers

| Header | Behavior |
| --- | --- |
| `Authorization` | Requires a valid Bearer JWT for protected operations. |
| `X-Correlation-ID` | Uses 8 to 128 allowed characters. The API generates one when it is missing and rejects an invalid supplied value. |
| `Idempotency-Key` | Optional key that makes the same submission safely repeatable. |
| `traceparent` | Optional tracing header. The API validates its basic size but complete distributed tracing is not implemented. |

If the same caller sends the same body and idempotency key again, the API returns the original job and adds `Idempotent-Replayed: true`. If the body is different, the API returns `422 IDEMPOTENCY_KEY_REUSED`.

## 6. Read job state

```bash
curl -H "Authorization: Bearer $OCR_TEST_READ_TOKEN" \
  -H 'X-Correlation-ID: example-correlation-1234' \
  "http://127.0.0.1:8000/v1/ocr/jobs/$JOB_ID"
```

Possible states are:

- `queued`
- `processing`
- `succeeded`
- `failed`

When a job is still queued or processing, the API sends `Retry-After: 3` as a polling suggestion.

The token identity owns the created job. A normal caller cannot read another caller's job. An authorized OCR administrator can have wider visibility.

## 7. Read the result and artifact

The result is available only after the job succeeds:

```bash
curl -H "Authorization: Bearer $OCR_TEST_READ_TOKEN" \
  -H 'X-Correlation-ID: example-correlation-1234' \
  "http://127.0.0.1:8000/v1/ocr/jobs/$JOB_ID/result"
```

The result can contain:

- extracted text;
- page count;
- client and document references;
- completion time;
- warnings;
- searchable PDF metadata and SHA-256 hash.

Download the artifact with:

```bash
curl -f \
  -H "Authorization: Bearer $OCR_TEST_READ_TOKEN" \
  -H 'X-Correlation-ID: example-correlation-1234' \
  "http://127.0.0.1:8000/v1/ocr/jobs/$JOB_ID/result/artifact" \
  -o ocr-result.pdf
```

Some modes can finish without an artifact. In that case the artifact route returns `404`.

## 8. Authentication and authorization

The API validates:

- RS256 signature;
- exact Keycloak issuer;
- `ocr-api` audience;
- token lifetime;
- caller identity in `sub`;
- required OCR client role.

A missing or invalid token returns `401`. A valid token without the required role returns `403`.

## 9. Main error responses

| HTTP code | Meaning in the implemented API |
| --- | --- |
| `400` | Invalid header or request syntax. |
| `401` | Missing or invalid JWT. |
| `403` | Required role is missing. |
| `404` | Job or artifact is not visible or does not exist. |
| `409` | Job result is not ready or idempotency acceptance is in progress. |
| `410` | Result or artifact expired. |
| `413` | File or form is too large. |
| `415` | Request or document media type is not supported. |
| `422` | Valid syntax but invalid document data or OCR options. |
| `500` | Unexpected internal error. |
| `503` | Worker, queue, storage, or another required dependency is unavailable. |

Errors use `application/problem+json` at the public boundary. The official contract also defines target responses such as `429`, but the direct OCR service does not currently include its own rate limiter.

## 10. Health routes

`GET /health/live` checks only that the API process can answer.

`GET /health/ready` calls the private worker health route. It returns:

- `200` when the broker and private file storage are ready;
- `503` when a required dependency is unavailable.

These endpoints are intentionally public for local and container health checks.

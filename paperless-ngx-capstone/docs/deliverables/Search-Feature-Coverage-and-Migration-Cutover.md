#  Search Feature Coverage and Migration Cutover

## Executive Summary

This document verifies feature coverage, API routing, document-level access control enforcement, and migration cutover behavior for the **Search microservice** (`services/search`) as part of **User Story US-24**.

With cutover active, the modernized Paperless-ngx frontend (`paperless-ui`) serves all in-scope search capabilities through **Kong Gateway** (`GET /v1/search/documents`) backed by the Search microservice and Elasticsearch, removing runtime dependency on the legacy monolith's Whoosh/PostgreSQL search for modernized users while preserving safe coexistence for legacy clients.

---

## 1. Legacy Search to Search Microservice API Mapping (AC1 & AC2)

### 1.1 Operation Mapping

| Legacy Paperless Feature | Legacy Monolith Endpoint | Modern Search API Endpoint (via Kong) | Status in Migration Scope |
| :--- | :--- | :--- | :--- |
| Full-text document search | `GET /api/documents/?query=...` | `GET /v1/search/documents?q=...` | **In Scope — Migrated** |
| Filtered document search | `GET /api/documents/?query=...&document_type__id=...` | `GET /v1/search/documents?q=...&documentTypeId=...` | **In Scope — Migrated** |
| Search autocomplete / suggestions | `GET /api/search/autocomplete/?term=...` | `GET /v1/search/documents/suggestions?q=...&limit=...` | **In Scope — API Ready** |
| More-like-this / similar documents | `GET /api/documents/?more_like_id={id}` | `GET /v1/search/documents/{documentId}/similar` | **In Scope — API Ready** |
| Compatibility aliases (Lab 6) | N/A | `GET /api/v1/search`, `GET /api/v1/suggest` | **Internal / Backward Compatibility** |
| Saved Views & Bulk Library CRUD | `GET /api/saved_views/`, `GET /api/documents/` (library listing) | Retained in Paperless monolith (`/api/...`) | **Out of Scope — Intentionally Retained** |

### 1.2 Filters, Pagination, Sorting, Suggestions & Visibility Mapping (AC2)

| Capability | Legacy Paperless Parameter / Behavior | Modern Search API Parameter / Behavior | Implementation Reference |
| :--- | :--- | :--- | :--- |
| **Full-text query** | `query` (Whoosh/PostgreSQL full-text) | `q` (Elasticsearch `multi_match` on `title` + OCR `content`, optional hybrid semantic ranking) | `services/search/src/application/dto/search-query.dto.ts` |
| **Document type filter** | `document_type__id=<id>` | `documentTypeId=<id>` | `SearchQueryDto.documentTypeId` |
| **Correspondent filter** | `correspondent__id=<id>` | `correspondentId=<id>` | `SearchQueryDto.correspondentId` |
| **Tag filter (multi-tag)** | `tags__id__all=<id1,id2>` | `tagIds=<id1>&tagIds=<id2>` (single `tagId` alias supported) | `SearchQueryDto.tagIds` |
| **Creation date range** | `created__date__gte`, `created__date__lte` | `createdAfter`, `createdBefore` (ISO `YYYY-MM-DD`; aliases `from`, `to`) | `SearchQueryDto.createdAfter` / `createdBefore` |
| **Pagination** | `page`, `page_size` → `{ count, next, previous, results }` | `page` (default `1`), `pageSize` (default `20`, max `100`) → `{ items, pagination: { page, pageSize, totalItems, totalPages, total } }` | `SearchDocumentsUseCase` |
| **Sorting** | `ordering` (`-score`, `-created`, `title`) | `ordering`: `relevance` (default, `_score desc`), `created` (`created desc`), `title` (`title.keyword asc`) | `ElasticsearchSearchEngineAdapter` |
| **Suggestions** | `GET /api/search/autocomplete/?term=...&limit=...` | `GET /v1/search/documents/suggestions?q=...&limit=...` (filtered to documents visible to caller) | `GetSuggestionsUseCase` |
| **Similar documents** | `GET /api/documents/?more_like_id={id}` | `GET /v1/search/documents/{documentId}/similar` (excludes source doc; returns `404` if caller lacks view access) | `GetSimilarDocumentsUseCase` |
| **Document visibility / ACLs** | Django ORM object-level permissions (`owner`, `view_users`, `view_groups`) | Search ACL polls Paperless and publishes canonical `ownerId`, `permissions.viewUserIds`, `permissions.viewGroupIds` via Redis Streams (`paperless.search.events`). Elasticsearch enforces mandatory `bool.filter` visibility clauses on every query; `canViewDocument()` enforces fail-closed visibility on similar-doc lookups. Deleted documents are tombstoned (`isDeleted: true`) and excluded. | `services/search/src/domain/document-visibility.ts`<br>`ACL/Search/Program.cs` |

---

## 2. Modern UI Cutover Through Kong Gateway (AC3)

Every search operation included in the migration scope is routed from the modernized React UI (`paperless-ui`) through **Kong Gateway** (`http://localhost:8085`) to the Search microservice:

1. **Frontend Default Route (`paperless-ui`)**:
   - `paperless-ui/src/lib/config.ts` defaults `searchBackend` to `'microservice'` (`VITE_SEARCH_BACKEND !== 'legacy'`) and sets `searchApi` to `http://localhost:8085/v1/search`.
   - `paperless-ui/src/services/search.ts` (`searchDocuments()`) sends `GET ${config.searchApi}/documents?${buildSearchParams(filters)}` with `q`, `page`, `pageSize`, `documentTypeId`, `correspondentId`, repeated `tagIds`, `createdAfter`, and `createdBefore`.
   - `paperless-ui/src/services/http.ts` attaches `Authorization: Bearer <keycloak_jwt>` and a per-request UUID `X-Correlation-ID`.
2. **Kong Gateway Routing & Zero-Trust Enforcement**:
   - `gateway/kong/integrated.yml.template` defines the `search` upstream (`http://search-service:8000`) with route `search-public` matching prefix `paths: [/v1/search/documents]` (`strip_path: false`, `methods: [GET, OPTIONS]`).
   - Because Kong uses prefix matching, `/v1/search/documents`, `/v1/search/documents/suggestions`, and `/v1/search/documents/{documentId}/similar` are all exposed through Kong under JWT protection.
   - Kong's `jwt` plugin + custom `codeforce-claims` Lua plugin (`gateway/plugins/codeforce-claims/handler.lua`) verify RS256 signature, issuer, audience (`search-api`), and role (`search:read`), then overwrite trusted identity headers (`X-User-Id`, `X-Authenticated-Username`, `X-Search-Role`) and clear any client-supplied group headers.
3. **Fail-Closed Service Guard**:
   - `services/search/src/presentation/guards/search-identity.guard.ts` rejects requests missing valid Kong identity headers (`401 Unauthorized`) or lacking `X-Search-Role: search:read` (`403 Forbidden`).

---

## 3. End-to-End Verification & Document Access Controls (AC4)

End-to-end verification is implemented at two complementary levels:

1. **Search Microservice E2E Suite (`services/search/test/`)**:
   - [`services/search/test/app.e2e-spec.ts`](../services/search/test/app.e2e-spec.ts):
     - Full document lifecycle (index → inspect → search → version conflict `409` → delete/tombstone → verify absence).
     - US-07 / US-24 contract verification for `/v1/search/documents`, `/v1/search/documents/suggestions`, and `/v1/search/documents/:documentId/similar`.
     - Combined filter verification (`correspondentId`, `documentTypeId`, multi-value `tagIds`, `createdAfter`, `createdBefore`).
     - Pagination (`page`, `pageSize`, `totalItems`, `totalPages`) and sorting (`ordering=title`, `ordering=created`).
     - Document-level access controls: verifies owner (`alice`) sees all owned documents, shared viewer (`bob`) sees only permitted documents, unauthorized user (`charlie`) receives empty results, empty suggestions, and `404` on similar-document lookups.
     - Fail-closed guard checks: missing/mismatched headers → `401`, wrong role → `403`.
     - Correlation ID generation, propagation, and RFC 7807 `ProblemDetails` error responses.
   - [`services/search/test/events.e2e-spec.ts`](../services/search/test/events.e2e-spec.ts):
     - Event ingestion (`document.upserted.v1`, `document.deleted.v1`, `ocr.job.completed.v1` canonical-sync acknowledgement), idempotency, and post-ingestion user isolation (`user 4` sees indexed document; unauthorized `user 999` does not).
2. **Integrated Browser E2E Suite (`prototype/tests/e2e/`)**:
   - [`prototype/tests/e2e/critical-flows.spec.ts`](../prototype/tests/e2e/critical-flows.spec.ts):
     - Verifies real browser login via Keycloak → synthetic document upload → Paperless OCR → Search ACL sync → UI search via Kong `/v1/search/documents` → UI deletion → Search de-indexing.
     - Verifies Kong rejects anonymous `/v1/search/documents` requests with `401` `application/problem+json` and echoed `X-Correlation-ID`.

### Local Validation Commands

```bash
# Search service lint, build, unit tests, and E2E suite (no external ES/Redis required)
cd services/search
npm run lint
npm run build
npm test
SEARCH_SEMANTIC_ENABLED=false npm run test:e2e
```

---

## 4. Behavior for Legacy UI and Remaining Legacy Clients (AC5)

During and after Search migration cutover, legacy clients continue to operate safely without breaking changes:

1. **Legacy Paperless UI & Native API Clients**:
   - The legacy Paperless-ngx monolith (`webserver`) retains its native search endpoints (`GET /api/documents/?query=...`, `GET /api/search/autocomplete/`, `GET /api/documents/?more_like_id=...`) behind Kong's `paperless` route (`/api`).
   - Any user or integration still accessing the legacy Paperless UI or native REST API continues to query the monolith's built-in Whoosh/PostgreSQL index transparently.
   - Paperless remains the canonical source of truth for all document writes, metadata updates, permissions, and deletions.
2. **Data Consistency During Coexistence**:
   - `search-acl` polls Paperless via Kong every `SEARCH_ACL_POLL_INTERVAL_SECONDS` (default: `30s`) and publishes canonical `document.upserted.v1` and `document.deleted.v1` CloudEvents to Redis Streams (`paperless.search.events`), which `search-service` consumes into Elasticsearch.
   - Because synchronization is asynchronous and unidirectional (Paperless → Search ACL → Redis → Elasticsearch), documents created or deleted by legacy clients become visible/removed in the modern Search microservice with eventual consistency (typically within one polling cycle).
3. **Zero-Code Rollback for the Modern UI (Branch by Abstraction)**:
   - If the Search microservice or Elasticsearch experiences an outage, operators can switch the modern UI back to monolith search without modifying application code by setting `VITE_SEARCH_BACKEND=legacy` in `paperless-ui`.
   - The `searchLegacyDocuments()` adapter (`paperless-ui/src/services/search.ts`) translates filters to Paperless native query parameters (`query`, `document_type__id`, `correspondent__id`, `tags__id__all`, `created__date__gte`, `created__date__lte`) and normalizes responses into the same `SearchResponse` contract.
   - Verified by 4/4 automated tests in `paperless-ui/src/test/backend-toggle.test.ts`.

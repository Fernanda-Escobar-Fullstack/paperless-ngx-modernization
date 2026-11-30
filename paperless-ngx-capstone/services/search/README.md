# Search Microservice (`services/search`)

Search microservice for Paperless-ngx, built with **NestJS**, **TypeScript**, and **Clean Architecture**.

This service is responsible for document indexing, full-text search, and type-ahead suggestions, isolating search engine infrastructure behind domain and application ports as specified in **ADR-002**, **US-11.2**, and **Week 6 Lab**.

---

## Architecture Overview

The codebase is organized into four distinct architectural layers:

```text
src/
├── domain/                  # Core business logic, entities, value objects
│   ├── entities/            # DocumentSearchResult, SuggestionItem
│   ├── repositories/
│   └── value-objects/
│
├── application/             # Use cases, DTOs, and ports
│   ├── dto/                 # SearchQueryDto, SearchResponseDto, SuggestQueryDto, SuggestResponseDto
│   ├── interfaces/          # SearchEnginePort, SearchFilters, SearchOptions
│   └── use-cases/           # SearchDocumentsUseCase, GetSuggestionsUseCase
│
├── infrastructure/          # External integrations, configuration, search engine adapters
│   ├── config/              # EnvironmentConfig
│   ├── messaging/
│   ├── persistence/
│   └── search-engine/       # ElasticsearchSearchEngineAdapter
│
├── presentation/            # Entry points, HTTP controllers, modules, health check
│   ├── controllers/         # SearchController
│   ├── health/              # HealthController
│   └── modules/             # SearchModule, HealthModule
│
├── app.module.ts            # Root application module with ConfigModule
└── main.ts                  # Application bootstrap and Swagger setup
```

---

## Getting Started

### Prerequisites

- Node.js >= 20 (tested on Node.js v24)
- npm >= 10

### Installation

```bash
npm install
```

### Environment Configuration

Copy the example environment file and adjust values as needed:

```bash
cp .env.example .env
```

Default variables:

| Variable | Description | Default |
|---|---|---|
| `NODE_ENV` | Application environment (`development`, `production`, `test`) | `development` |
| `PORT` | HTTP server port | `3001` |
| `SERVICE_NAME` | Microservice identifier | `search-microservice` |
| `API_PREFIX` | Global API route prefix | `api/v1` |
| `ELASTICSEARCH_NODE` | Elasticsearch endpoint URL | `https://localhost:9200` |
| `ELASTICSEARCH_INDEX` | Target document index name | `codeforce-db-poc-documents` |
| `ELASTICSEARCH_USERNAME`| Elasticsearch user | `elastic` |
| `ELASTICSEARCH_PASSWORD`| Elasticsearch password | *(empty)* |

---

## Running the Service

The root Compose runs Search as `search-service`, consumes the ACL's
`paperless.search.events` Redis stream, and persists the index in its private
Elasticsearch service. It does not publish the Search or Elasticsearch ports to
the host and is not attached to the general application network; use Kong for
the public Search route. Kong verifies the Keycloak JWT, `search-api` audience,
and `search:read` role, then replaces identity headers with values from the
verified token. The HTTP controller guard rejects requests without that trusted
gateway identity and role. The API applies per-document visibility filtering;
`search:read` alone does not grant access to every indexed document. In
production mode, demo
documents are disabled and indexing/search operations fail closed when
Elasticsearch is unavailable, so the consumer cannot acknowledge a successful
index operation that only changed process memory.

```bash
# Development mode with hot-reload
npm run start:dev

# Production build
npm run build

# Run production build
npm run start:prod
```

---

## Lexical and semantic search

The integrated Compose stack combines Elasticsearch BM25 with approximate
nearest-neighbor retrieval and Reciprocal Rank Fusion (RRF). Search runs the
lexical and vector queries in parallel and fuses their ranked results in the
application, so the feature works with the Elasticsearch Basic license used by
the VM. The lexical branch retains exact term matching, metadata filters and edge-ngram prefix matching;
the semantic branch uses the locally executed `Xenova/multilingual-e5-small`
ONNX model to embed OCR text and queries. The E5 input prefixes are `passage:`
for document chunks and `query:` for search text. Search applies document
ownership and view-permission filters independently to both branches before
fusion. Single-term queries use lexical and prefix matching, because short
terms such as product names are too ambiguous for semantic expansion. For
multi-term queries, Elasticsearch kNN applies the configurable raw cosine
similarity floor `SEARCH_SEMANTIC_MIN_SIMILARITY` (default `0.82`) before
results are fused.

OCR content is divided into overlapping passages and stored as nested
384-dimensional vectors in a versioned Elasticsearch index. For very long
documents, up to 256 passages are sampled across the whole text to bound index
growth; full text remains available to lexical search. The existing
lexical index remains as the migration source. The root Compose stack runs the
idempotent `search-index-migrate` job before starting Search or the Search ACL;
it copies existing documents and generates vectors, then Search consumes new
ACL events into the v2 index. The migration job reports progress using counts
only and records completion in the index mapping metadata.

The model weights are downloaded from Hugging Face on first use and cached in
the `search_model_cache` Docker volume. OCR text and query text remain inside
the Search container and Elasticsearch. The Search container requires outbound
network access for the initial model download; subsequent starts use the cache.
To change the model, choose a new versioned target index and run a backfill
before switching Search to it. Do not point Search at the legacy index after
cutover without first reconciling documents written since migration.

Search falls back to lexical-only retrieval if query embedding fails. During
indexing, embedding failure leaves the event unacknowledged for normal consumer
retry, preventing a document from being marked as fully indexed without its
semantic representation.

## API Endpoints & Swagger

Interactive Swagger/OpenAPI documentation is available at:
* **Swagger UI:** `http://localhost:3001/docs` (or `http://localhost:3001/api/v1/docs`)
* **OpenAPI Specification:** `http://localhost:3001/docs-json`

### Key Endpoints

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/health` | Service health check & liveness/readiness probes |
| `GET` | `/v1/search/documents` | Search documents visible to authenticated user (US-07 OpenAPI contract) |
| `GET` | `/v1/search/documents/suggestions` | Retrieve type-ahead suggestions for a partial query |
| `GET` | `/v1/search/documents/:documentId/similar` | Retrieve similar documents based on document ID |
| `PUT` | `/v1/search/documents/:documentId` | Upsert document into search index with version check |
| `DELETE` | `/v1/search/documents/:documentId` | Delete/tombstone document from search index |
| `GET` | `/v1/search/documents/:documentId` | Retrieve indexed document by ID |
| `POST` | `/v1/search/events/publish` | Publish CloudEvent to message broker |
| `POST` | `/v1/search/events/process` | Directly process document or OCR CloudEvent |
| `GET` | `/api/v1/search` | Search documents (backward-compatible legacy route) |
| `GET` | `/api/v1/suggest` | Retrieve suggestions (backward-compatible legacy route) |

#### Search Example (US-07 Contract)
```bash
curl "http://localhost:8085/v1/search/documents?q=invoice&documentTypeId=1&page=1&pageSize=20" \
  -H "Authorization: Bearer <keycloak-access-token>" \
  -H "X-Correlation-Id: test-corr-123"
```

#### Suggest Example
```bash
curl "http://localhost:8085/v1/search/documents/suggestions?q=inv&limit=5" \
  -H "Authorization: Bearer <keycloak-access-token>"
```

Do not call the container directly or supply `X-User-Id` / `X-Search-Role`
yourself. Kong validates the bearer token and overwrites those internal headers.

---

## Testing & Quality Assurance (US-11.7)

The Search Microservice includes a comprehensive automated test suite covering unit, API, integration, and error scenarios:

```bash
# Unit tests (domain, application use-cases, controllers, infrastructure)
npm test

# End-to-end / Integration tests (US-07 contract, lifecycle, event processing, DLQ)
npm run test:e2e

# Code coverage report
npm run test:cov

# Code linting (ESLint)
npm run lint

# Code formatting (Prettier)
npm run format
```

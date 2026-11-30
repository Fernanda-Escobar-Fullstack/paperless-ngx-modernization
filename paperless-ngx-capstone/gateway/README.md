# API Gateway (US-10.2)

Kong OSS 3.9 in DB-less mode in front of the OCR and Search public APIs. It validates Keycloak RS256 access tokens, assigns `X-Correlation-ID`, and rewrites Kong-generated errors to `application/problem+json`.

The source code of the legacy monolith remains unchanged. For the integrated local flow, Paperless' built-in `Remote-User` API authentication is enabled through environment configuration; Kong verifies the end-user JWT before replacing `Remote-User` with the signed `preferred_username` claim. Fine-grained document authorization remains with Paperless.

## What is in scope

| Public prefix | Upstream (local stubs) | Auth |
| --- | --- | --- |
| `GET/POST/OPTIONS /v1/ocr` | `ocr-service:8000` | JWT, `aud` must include `ocr-api` |
| `GET/OPTIONS /v1/search/documents` | `search-service:8000` | JWT, `aud` must include `search-api` |
| `GET /healthz` | Kong `request-termination` | None |

Index-management routes under `/v1/search/index` are not registered and return `404 NOT_FOUND`. Service health probes (`/health/live`, `/health/ready`) are not routed.

Browser-facing routes include `OPTIONS` so credentialed CORS preflight requests match the same Kong route before the browser sends an authenticated request. Add new browser-facing methods to both the CORS configuration and route method list.

## JWT validation decision

Kong OSS 3.9 with the bundled `jwt` plugin plus two small OSS plugins:

- `codeforce-gateway` (priority 100002) validates or generates `X-Correlation-ID` before JWT checks, and rewrites Kong-generated errors.
- `jwt` verifies RS256 signature, `exp`, and `kid` against credentials loaded from the realm JWKS.
- `codeforce-claims` (priority 900) verifies exact `iss`, per-route `aud`, and that `iat` is not in the future after a successful signature check.
- Bundled `correlation-id` (priority 100001 in 3.9) echoes the header to the client, so 401 responses still carry `X-Correlation-ID`.

The Enterprise `openid-connect` plugin is not used. A standalone validator service is not used: the route set is small and JWKS is synced into `kong.yml`.

## Error contract

Gateway-generated 4xx/5xx bodies follow `docs/api/contracts/common/v1/components.yaml` (`Problem`), not the provisional `{ "error": { ... } }` sketch. Upstream OCR/Search bodies are not rewritten.

| Situation | HTTP | `code` |
| --- | ---: | --- |
| Missing, invalid, expired, wrong `iss`, or wrong `aud` token | 401 | `UNAUTHENTICATED` |
| Invalid `X-Correlation-ID` | 400 | `INVALID_CORRELATION_ID` |
| No matching public route | 404 | `NOT_FOUND` |
| Upstream down, DNS failure, or timeout | 502/503/504 (some DNS resolver failures may return 500) | `SERVICE_UNAVAILABLE` |

`detail` distinguishes missing / invalid / expired / audience failures. Token revocation is not checked: a revoked token remains valid at Kong until `exp`.

## Integrated local Paperless + OCR path

The root `docker-compose.yml` starts a separate Kong instance on
`localhost:8085`. Its integrated configuration is rendered from Keycloak JWKS
by the `gateway-configure` one-shot container. `/api` is JWT protected and
forwards only the signed `preferred_username` as Paperless' `Remote-User`;
`/azure` handles the legacy analyze request, while `/documentintelligence`
handles Azure SDK polling and artifact requests; both use the API key checked
by the OCR ACL. The Keycloak UI client must
have the `paperless-api` audience mapper (the root realm export includes it;
run the realm setup step to apply it to an existing realm).

The development UI uses `http://localhost:8085/api/` for Paperless and
`http://localhost:8085/v1/search` for Search. Kong
reaches the integrated legacy Paperless webserver at `PAPERLESS_UPSTREAM_URL`
(default `http://webserver:8000`) over the Compose network. Paperless is not
published on a host port. Kong applies credentialed CORS to the exact local UI
origin `http://localhost:5173`, including preflight `OPTIONS` requests. After
changing the integrated Kong template, rebuild and rerun its one-shot
configurator with `docker compose up -d --build --force-recreate gateway-configure`;
rerun it after a Kong restart to load current JWKS and routes.
The standalone `gateway/docker-compose.yml` remains the isolated stub/test
stack described below.

The integrated template exposes `GET` and CORS preflight `OPTIONS` for
`/v1/search/documents` (including
suggestions and similar-document subpaths) to `search-service:8000`. Kong
validates the JWT signature, expiration, issuer and `search-api` audience, then
requires the `search:read` client role and returns `403` when it is absent. It
overwrites `X-User-Id`, `X-Authenticated-Username`, and `X-Search-Role` from
verified token claims; client-supplied identity and role headers are not
trusted. Search's HTTP controller has a guard for those propagated values and
uses the authenticated username for document visibility filtering. Kong is
the JWT verifier; Search does not independently parse the bearer token. The
Search service is reachable only over dedicated Compose networks shared with
Kong, its Redis stream, and Elasticsearch, so callers cannot bypass the
gateway through the general application network. The default Keycloak group
grants `search:read` to new UI users; rerun `keycloak-setup` and sign in again
after changing the realm configuration.

Document ingestion is independent of this query route: Search ACL polls
Paperless, persists synchronization state/outbox in PostgreSQL, publishes to
the `paperless.search.events` Redis Stream, and Search indexes those events in
Elasticsearch. Search ACL does not post documents to the public Search route.

## Local stack

Kong listens on `localhost:8000`. Keycloak stays on `localhost:8080`. Do not put both on port 8080.

### Integrated local Paperless + OCR path

The root `docker-compose.yml` starts a separate Kong instance on
`localhost:8085`. Its integrated configuration is rendered from Keycloak JWKS
by the `gateway-configure` one-shot container. `/api` is JWT protected and
forwards only the signed `preferred_username` as Paperless' `Remote-User`;
`/azure` handles the legacy analyze request, while `/documentintelligence`
handles Azure SDK polling and artifact requests; both use the API key checked
by the OCR ACL. The Keycloak UI client must
have the `paperless-api` audience mapper (the root realm export includes it;
run `keycloak-setup` to apply it to an existing realm).

The development UI uses `http://localhost:8085/api/` for Paperless and
`http://localhost:8085/v1/search` for Search. Kong
reaches the integrated legacy Paperless webserver at `PAPERLESS_UPSTREAM_URL`
(default `http://webserver:8000`) over the Compose network. Paperless is not
published on a host port. Kong applies credentialed CORS to the exact local UI
origin `http://localhost:5173`, including preflight `OPTIONS` requests. After
changing the integrated Kong template, rebuild and rerun its one-shot
configurator with `docker compose up -d --build --force-recreate gateway-configure`;
rerun it after a Kong restart to load current JWKS and routes.
The standalone `gateway/docker-compose.yml` remains the isolated stub/test
stack described below.

### Gateway tests (synthetic JWT, no Keycloak)

```powershell
cd gateway
docker compose up -d --build
docker compose --profile test run --build --rm gateway-test
```

These tests mint local RS256 tokens with the same `iss` / `aud` claims as the `paperless` realm. They do not read `IAM/.env` or change Keycloak.

### Integration smoke (live Keycloak → Kong)

1. Create `IAM/.env` if needed (`Copy-Item IAM\.env.example IAM\.env`) and set the database password, admin password, and both client secrets. Do not commit that file.
2. Start and configure Keycloak (does not recreate the realm):

```powershell
cd IAM
docker compose up -d
docker compose run --rm keycloak-setup
docker compose run --build --rm keycloak-test
```

`keycloak-test` already proves that the realm issues RS256 tokens with `ocr-api` / `search-api` audiences.

3. Start Kong and run the Keycloak smoke (loads JWKS into Kong, then calls OCR and Search with real tokens):

```powershell
cd ..\gateway
docker compose up -d --build
docker compose --profile keycloak run --build --rm keycloak-smoke
```

Expected: every step prints `PASS`, including OCR and Search `200` and a missing-token `401 UNAUTHENTICATED`. The script never prints access tokens or client secrets.

If local JWT verification fails because `aud` is not `ocr-api` / `search-api`, stop and record it as a Keycloak gap. Do not change the realm from this story unless that incompatibility is approved.

Manual checks after a successful smoke:

```powershell
curl http://localhost:8000/healthz
curl http://localhost:8080/realms/paperless/.well-known/openid-configuration
```

## Compatibility notes

See [docs/deliverables/us-10.2-keycloak-compatibility.md](../docs/deliverables/us-10.2-keycloak-compatibility.md) and [docs/decisions/0001-kong-oss-jwt-validation.md](../docs/decisions/0001-kong-oss-jwt-validation.md).

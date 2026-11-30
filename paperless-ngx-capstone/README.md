# Paperless-ngx Capstone

Incremental modernization of [Paperless-ngx](https://github.com/paperless-ngx/paperless-ngx) developed by the CodeForce team as an academic capstone project.

The project preserves Paperless-ngx as the document system of record while extracting OCR and Search into independently deployable services. Kong provides the browser-facing API boundary, Keycloak manages identity and access, and Anti-Corruption Layers (ACLs) isolate the legacy model from the new service contracts.

> This repository contains the modernization platform. The React frontend and the unmodified Paperless-ngx monolith are maintained as sibling projects for local integration.

## Architecture

```mermaid
flowchart LR
    U[User] --> UI[React UI]
    UI -->|OIDC + PKCE| KC[Keycloak]
    UI -->|Bearer JWT| K[Kong API Gateway]
    K --> P[Paperless-ngx legacy]
    K --> O[OCR service]
    K --> S[Search service]
    P --> OA[OCR ACL]
    OA --> O
    P --> SA[Search ACL]
    SA -->|Redis Streams| S
    S --> ES[(Elasticsearch)]
```

The modernization follows the **Strangler Fig** pattern:

- **Paperless-ngx legacy** remains authoritative for documents, metadata, tasks, and document-level permissions.
- **OCR ACL** translates Paperless' legacy remote-OCR protocol into the OCR service contract.
- **Search ACL** reads canonical Paperless snapshots, persists synchronization state, and publishes versioned events.
- **OCR service** processes supported documents and exposes asynchronous job and result APIs.
- **Search service** consumes indexing events and queries Elasticsearch through its public contract.
- **Kong** validates Keycloak access tokens, enforces route audiences and roles, and propagates correlation identifiers.
- **Keycloak** provides browser authentication, API audiences, client roles, and least-privilege service accounts.

Approved decisions, API contracts, implementation analysis, and current limitations are recorded under [`docs/`](docs/).

## Technology stack

| Area | Technologies |
| --- | --- |
| Legacy platform | Paperless-ngx, Python, Django, PostgreSQL |
| Services and ACLs | .NET 8, ASP.NET Core, Node.js, TypeScript, Python |
| Search and messaging | Elasticsearch, Redis Streams, PostgreSQL outbox |
| Identity and gateway | Keycloak, OAuth 2.0/OIDC with PKCE, JWT, Kong OSS |
| Observability | OpenTelemetry, Prometheus, Grafana, Loki, Tempo, Alloy |
| Delivery and validation | Docker Compose, GitLab CI, contract, integration, and end-to-end tests |

This capstone demonstrates practical experience with incremental modernization, service-boundary design, legacy integration, API contracts, asynchronous processing, authentication and authorization, containerized development, observability, and automated testing. It is a university team project and is presented as an educational implementation rather than a production-ready distribution of Paperless-ngx.

## Repository structure

```text
paperless-ngx-capstone/
|-- ACL/
|   |-- OCR/                  # Paperless-to-OCR adapter
|   `-- Search/               # Search synchronization, ledger and outbox
|-- IAM/                      # Keycloak realm, clients and user provisioner
|-- gateway/                  # Kong configuration and custom plugins
|-- services/
|   |-- ocr/                  # .NET OCR API and Python worker
|   `-- search/               # Node.js Search API and stream consumer
|-- observability/            # Prometheus, Grafana, Loki and Tempo stack
|-- docs/                     # Architecture, ADRs, contracts and deliverables
|-- prototype/                # End-to-end validation assets
|-- labs/                     # Isolated integration-testing material
|-- docker-compose.yml        # Integrated local backend
|-- start.sh                  # Safe local startup helper
|-- check.sh                  # Runtime health checks
`-- stop.sh                   # Non-destructive local shutdown helper
```

## Prerequisites

- Git
- Docker Engine with Docker Compose support for `include` and `!reset`
- Node.js and npm, when starting the separate React UI
- `curl` and `awk`, used by the local helper scripts

Keep the three projects as sibling directories:

```text
workspace/
|-- paperless-ngx-capstone/
|-- paperless-ui/
`-- paperless-ngx-legacy/
```

The integrated Compose model includes:

```text
../paperless-ngx-legacy/docker/compose/docker-compose.postgres-tika.yml
```

The helper script discovers the frontend at `../paperless-ui` by default. Neither sibling is copied into this repository.

## Local configuration

Create private environment files from the committed templates. Existing files must not be overwritten.

### Linux or macOS

```bash
cp .env.example .env
cp IAM/.env.example IAM/.env
cp services/ocr/.env.example services/ocr/.env
cp ACL/OCR/.env.example ACL/OCR/.env
cp ACL/Search/.env.example ACL/Search/.env
```

### PowerShell

```powershell
Copy-Item .env.example .env
Copy-Item IAM/.env.example IAM/.env
Copy-Item services/ocr/.env.example services/ocr/.env
Copy-Item ACL/OCR/.env.example ACL/OCR/.env
Copy-Item ACL/Search/.env.example ACL/Search/.env
```

Replace every placeholder with a unique local value. The most important settings include:

- Root `.env`: Paperless secret, OCR ACL API key, Search ACL database password, and Elasticsearch password.
- `IAM/.env`: Keycloak database/admin credentials and service-client secrets.
- `services/ocr/.env`: internal OCR key and Keycloak metadata.
- `ACL/OCR/.env`: OCR ACL client secret matching its Keycloak client.
- `ACL/Search/.env`: Search ACL runtime configuration.

Never commit these files or print their contents in logs.

## Run locally

From the repository root:

```bash
./start.sh --build
```

The script:

1. validates required tools and private configuration files;
2. validates the Compose model without printing interpolated values;
3. starts the integrated backend and observability profile;
4. applies the idempotent Keycloak realm and client configuration;
5. waits for Keycloak, OCR, Kong, and Grafana readiness;
6. starts the sibling React UI unless `--backend-only` is used.

Useful variants:

```bash
./start.sh                 # Start without rebuilding images
./start.sh --backend-only  # Start only the backend
./start.sh --with-ui       # Explicitly include the React UI
```

Default local endpoints:

| Component | Address |
| --- | --- |
| React UI | `http://localhost:5173` |
| Keycloak | `http://localhost:8080` |
| Kong Gateway | `http://localhost:8085` |
| OCR API | `http://localhost:8003` unless `OCR_HOST_PORT` is changed |
| OCR Scalar UI | `http://localhost:8003/scalar` in development |
| Grafana | `http://localhost:3000` unless `GRAFANA_HOST_PORT` is changed |

Paperless, Search, Elasticsearch, the ACLs, and internal provisioning services are not published directly for browser access. Kong is the intended API entry point.

## Validate

Run the non-secret health report:

```bash
./check.sh
```

Validate the Compose model separately when diagnosing configuration:

```bash
docker compose -f docker-compose.yml -f docker-compose.override.yml -f docker-compose.observability.yml --profile observability config --quiet
./check.sh
```

Component-specific tests and operational instructions are documented in:

- [OCR service](services/ocr/README.md)
- [Search service](services/search/README.md)
- [API Gateway](gateway/README.md)
- [Identity and access management](IAM/README.md)
- [ACL integration](ACL/README.md)
- [Observability](observability/README.md)
- [End-to-end prototype](prototype/tests/README.md)

## Stop locally

```bash
./stop.sh
```

This stops the React development process started by the helper and stops Compose services without deleting volumes. No project data is removed.

## Security notes

- Local `.env` files, tokens, private keys, production data, and personal documents must never be committed.
- Use only synthetic or anonymized documents for tests and demonstrations.
- The local self-registration and provisioning profile is intended for an isolated development machine, not a shared or public deployment.
- Paperless remains responsible for document-level authorization even after Kong validates the user token.
- Internal services must remain behind their designated Compose networks.

## Development workflow

Changes are made on story-specific branches and integrated through reviewed Merge Requests. Follow [`AGENTS.md`](AGENTS.md), [`docs/AI-Guidelines.md`](docs/AI-Guidelines.md), the approved ADRs, and the versioned API contracts before changing behavior or service boundaries.

## Attribution

Paperless-ngx is maintained by its upstream open-source contributors. This capstone integrates with an unchanged sibling checkout of the upstream monolith; the original project license and contributor history remain authoritative for that source.

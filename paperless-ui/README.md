# Paperless UI

React frontend for the CodeForce Paperless-ngx modernization capstone. It provides a focused document-management experience over the legacy Paperless API and the extracted OCR, Search, and observability capabilities exposed through Kong.

This is a university team project presented as an educational implementation and portfolio artifact. Paperless-ngx remains the source of truth for documents, metadata, tasks, and document-level permissions.

## Features

- Keycloak sign-in and registration using Authorization Code with PKCE.
- Dashboard with recent documents and direct access to the main workflows.
- Document library and inbox views with filtering and pagination.
- Document upload, preview, metadata editing, and deletion subject to Paperless permissions.
- Read-only organization catalogs for tags, document types, correspondents, storage paths, and custom fields.
- Full-text and semantic document search through the Search API.
- OCR job submission, status tracking, result inspection, and artifact download.
- Recent Paperless processing-task history.
- Role-protected operational dashboard backed by Prometheus through Kong.
- Demo mode and explicit feature/backend toggles for isolated UI review.

## Technology stack

| Area | Technologies |
| --- | --- |
| Application | React 19, TypeScript, React Router |
| Build and styling | Vite 7, Tailwind CSS 4 |
| Data and state | TanStack Query, React Context |
| Authentication | Keycloak JavaScript adapter, OAuth 2.0/OIDC, PKCE |
| UI components | Radix UI, Lucide React |
| Quality | ESLint, Vitest, Testing Library, Playwright |
| Delivery | Multi-stage Docker build, Nginx, GitLab CI |

The project demonstrates experience with typed frontend development, protected routing, API integration, token-based authentication, role-aware interfaces, asynchronous workflows, responsive design, testing, and containerized delivery.

## Application routes

| Route | Purpose |
| --- | --- |
| `/` | Authentication page or authenticated dashboard |
| `/documentos` | Paperless document library |
| `/bandeja` | Paperless inbox documents |
| `/documentos/:id` | Document details, preview, and permitted actions |
| `/buscar` | Search service interface |
| `/ocr` | OCR jobs and results |
| `/actividad` | Paperless processing-task history |
| `/organizacion/:resource` | Read-only Paperless catalogs |
| `/perfil` | Authenticated user profile |
| `/admin` | Role-protected monitoring dashboard |

## Project structure

```text
paperless-ui/
|-- public/                  # Static assets
|-- src/
|   |-- app/                 # Routing and application providers
|   |-- components/          # Reusable layout, UI, upload, and monitoring components
|   |-- features/            # Document-specific presentation components
|   |-- lib/                 # Runtime configuration and shared utilities
|   |-- pages/               # Route-level views
|   |-- providers/           # Authentication, theme, and upload state
|   |-- services/            # Paperless, OCR, Search, monitoring, and auth clients
|   |-- styles/              # Global and feature styles
|   |-- test/                # Vitest and Testing Library suites
|   `-- types/               # Shared TypeScript contracts
|-- e2e/                     # Playwright scenarios
|-- Dockerfile               # Production multi-stage image
|-- nginx.conf               # SPA fallback and health endpoint
`-- vite.config.ts           # Vite and Vitest configuration
```

## Prerequisites

- Node.js 24, matching the production build image
- npm
- The Paperless modernization backend when using real APIs

The integrated local backend exposes Keycloak on `http://localhost:8080` and Kong on `http://localhost:8085`. The UI development server runs on `http://localhost:5173`.

## Local configuration

Create a private local configuration from the committed example:

```bash
cp .env.example .env.local
```

PowerShell:

```powershell
Copy-Item .env.example .env.local
```

Default browser-facing configuration:

| Variable | Purpose | Default |
| --- | --- | --- |
| `VITE_DEMO_MODE` | Use local demonstration data | `false` |
| `VITE_AUTH_ENABLED` | Enable Keycloak authentication | `true` |
| `VITE_PAPERLESS_API_BASE` | Paperless API through Kong | `http://localhost:8085/api` |
| `VITE_SEARCH_API_BASE` | Search API through Kong | `http://localhost:8085/v1/search` |
| `VITE_OCR_API_BASE` | OCR API through Kong | `http://localhost:8085/v1/ocr` |
| `VITE_MONITORING_API_BASE` | Prometheus API through Kong | `http://localhost:8085/api/observability` |
| `VITE_GRAFANA_URL` | Browser-facing Grafana address | `http://localhost:3000` |
| `VITE_KEYCLOAK_URL` | Browser-facing Keycloak address | `http://localhost:8080` |
| `VITE_KEYCLOAK_REALM` | Keycloak realm | `paperless` |
| `VITE_KEYCLOAK_CLIENT_ID` | Public SPA client | `codeforce-paperless-ui` |

Optional controls supported by the application:

- `VITE_OCR_BACKEND=legacy` switches the OCR screen to the Paperless upload workflow; the microservice is the default.
- `VITE_SEARCH_BACKEND=legacy` uses native Paperless search; the Search microservice is the default.
- `VITE_FEATURE_OCR_ENABLED=false` or `VITE_FEATURE_SEARCH_ENABLED=false` disables the corresponding route.

All `VITE_*` values are included in the browser bundle. They must contain public configuration only, never passwords, client secrets, access tokens, or private keys.

## Run locally

Install the locked dependencies and start Vite:

```bash
npm ci
npm run dev
```

Open `http://localhost:5173`.

## Backend integration

The browser communicates with backend services only through Kong:

```text
React UI
  |-- Keycloak     http://localhost:8080
  `-- Kong         http://localhost:8085
        |-- /api                 Paperless and onboarding
        |-- /v1/search           Search service
        |-- /v1/ocr              OCR service
        `-- /api/observability   Approved Prometheus queries
```

The shared HTTP client adds the Keycloak bearer token and a correlation identifier to API requests. Kong validates tokens and route-specific audiences before forwarding trusted identity information. Backend authorization remains authoritative; hiding an action in the UI is not a security boundary.

## Available commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the Vite development server |
| `npm run lint` | Run ESLint |
| `npm run typecheck` | Run TypeScript checks without emitting files |
| `npm test` | Run the Vitest suite once |
| `npm run test:e2e` | Run Playwright scenarios |
| `npm run build` | Type-check and create the production bundle |
| `npm run preview` | Preview the generated bundle locally |

## Production image

The multi-stage [`Dockerfile`](Dockerfile) builds the static application with Node.js and serves it through Nginx on port `8080`. Nginx provides SPA history fallback and a lightweight `/healthz` endpoint.

```bash
docker build -t paperless-ui:local .
docker run --rm -p 5173:8080 paperless-ui:local
```

Vite configuration is embedded at build time. Configure the intended public Keycloak, Kong, and Grafana addresses before building an image for another environment.

## Security notes

- Never commit `.env`, `.env.local`, tokens, passwords, or private keys.
- The UI uses Keycloak Authorization Code with PKCE and does not handle user passwords.
- Access tokens are sent only to configured API addresses with browser credentials omitted.
- Monitoring requires the `monitoring:read` Keycloak client role.
- OCR actions are displayed according to the corresponding OCR client roles.

## Development workflow

Run linting, type checking, unit tests, and the production build before proposing changes. The GitLab pipeline also validates the Nginx image and Playwright scenarios. Changes are integrated through reviewed Merge Requests in the academic repository.

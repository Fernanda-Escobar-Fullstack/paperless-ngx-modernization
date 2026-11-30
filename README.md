# Paperless-ngx Modernization

An academic modernization project that extends Paperless-ngx with independently deployable OCR and Search services while preserving the existing document-management workflow.

The project demonstrates incremental legacy modernization with the Strangler Fig pattern, Anti-Corruption Layers, secure service boundaries, asynchronous processing, and end-to-end observability.

## Demo

[![Watch the Paperless-ngx modernization demo](media/paperless-demo-poster.jpg)](media/paperless-demo.webm)

**[Open the full workflow demo](media/paperless-demo.webm)**

The recording shows the integrated user journey: authenticated access, document upload, OCR processing, document results, and Search through the modern React interface.

## Repository structure

| Project | Purpose |
| --- | --- |
| [`paperless-ngx-capstone`](paperless-ngx-capstone/) | Modernization platform with OCR, Search, ACLs, IAM, gateway, Docker Compose, and observability |
| [`paperless-ui`](paperless-ui/) | React and TypeScript interface for authentication, documents, upload, OCR results, and Search |
| [`paperless-ngx-legacy`](paperless-ngx-legacy/) | Reference to the original upstream Paperless-ngx project, preserved with its original license and history |

## Architecture overview

The existing Paperless-ngx application remains the system of record for documents, metadata, and document-level permissions. New capabilities connect through explicit boundaries:

- **React UI** provides a single user-facing workflow.
- **Keycloak** manages authentication and service identities.
- **Kong** validates tokens and controls browser-facing API routes.
- **OCR ACL** translates the legacy parser interaction into an asynchronous OCR job contract.
- **OCR service** validates documents and processes them through a separate worker.
- **Search ACL** publishes versioned document changes.
- **Search service** consumes indexing events and queries Elasticsearch.

## Technology stack

- React, TypeScript, and Vite
- Python, .NET 8, ASP.NET Core, and Node.js
- PostgreSQL, Redis Streams, and Elasticsearch
- Keycloak, OAuth 2.0/OIDC, JWT, and Kong
- Docker Compose and GitLab CI/CD
- Prometheus, Grafana, Loki, Tempo, and Alertmanager

## Run locally

Clone this repository with its upstream legacy submodule:

```bash
git clone --recurse-submodules https://github.com/Fernanda-Escobar-Fullstack/paperless-ngx-modernization.git
cd paperless-ngx-modernization/paperless-ngx-capstone
```

Follow the configuration instructions in the [Capstone README](paperless-ngx-capstone/README.md), then run:

```bash
./start.sh --build
./check.sh
```

Stop the local environment without deleting its volumes:

```bash
./stop.sh
```

## Project context

This repository is a portfolio snapshot of a university team project. It focuses on practical experience with legacy modernization, service integration, API contracts, security, automated testing, CI/CD, and observability. Paperless-ngx remains the work of its upstream open-source contributors and retains its original license and attribution.

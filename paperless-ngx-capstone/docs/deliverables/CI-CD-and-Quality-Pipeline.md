# CI/CD and Quality Pipeline — US-27

## Purpose

The GitLab pipeline checks changes before they can be integrated, validates only the container images affected by a change, and publishes application images to the GitLab Container Registry only from the `Development` branch. Deployment to the demo VM remains a separate, manually triggered validation step.

## Pipeline layout

`.gitlab-ci.yml` is the single pipeline entry point. It includes reusable templates and component files under `.gitlab/ci/`:

| Stage | Validation |
| --- | --- |
| `lint` | Search lint, OCR worker lint, and CI YAML/include validation |
| `build` | Search, OCR API, ACLs, provisioner, and related component builds |
| `test` | Search unit tests, OCR application and API contract tests, OCR worker tests, and Gateway integration tests |
| `container-build` | Build affected Docker images without registry login or push |
| `security-scan` | Scan the exact image archives before registry publication and retain vulnerability/SBOM reports |
| `publish-images` | Build and push changed application images only from `Development` |
| `deployment-validation` | Protected manual E2E against the cloud demo |
| `monitoring` | Protected manual VM health-check script; Prometheus/Grafana monitoring runs separately through Compose |

Merge Request pipelines run the relevant component checks for changed paths. Branch pipelines validate pushed changes, and duplicate branch pipelines are suppressed when an open Merge Request exists. Publishing is restricted to `Development`; the SHA tag is used as the immutable deployment reference, alongside a branch convenience tag. A Merge Request does not publish images.

The frontend is maintained in the separate `paperless-ui` repository and has its own pipeline; its jobs are not part of this repository's GitLab pipeline.

## Container image security scanning

The root repository scans its custom OCR, Search, ACL, IAM provisioner, and Gateway images. The separate `paperless-ui` repository scans its frontend image. Each scan consumes the compressed archive from its matching build job, and publication loads that same archive only after the scan stage succeeds. Merge Request pipelines scan affected images without publishing; image publication remains restricted to `Development`. GitLab stores the container vulnerability report and CycloneDX SBOM as pipeline artifacts.

A scanner execution failure blocks publication. Vulnerability findings are reported for review but do not yet fail the pipeline by severity because the team has not approved a threshold or exception policy. Upstream images referenced by Compose are outside this image-build scan. See [GitLab Container Scanning](https://docs.gitlab.com/user/application_security/container_scanning/) for the archive-based scan behavior.

## Integration and deployment checks

The Gateway integration suite runs through the test profile in `gateway/docker-compose.yml`. The protected, manual `protected_cloud_demo_e2e` job connects to the demo VM through SSH forwarding and runs the Playwright scenarios in `prototype/tests`. Credentials and SSH material must be configured as protected CI variables; passwords and tokens are not written to logs.

The `cloud_demo_health_monitor` job runs `scripts/cloud/check_demo_health.py --registry` on the VM and records a health result. It is a lightweight script-based check, not a metrics platform. Prometheus and Grafana are deployed separately through the observability Compose overlay; this job remains a lightweight VM health check.

## Local validation

From the repository root, the CI configuration can be syntax-checked with:

```bash
python -m pip install PyYAML==6.0.2
python scripts/cloud/validate_ci_yaml.py
```

Component commands and cloud deployment/rollback steps are documented in [`prototype/ci-cd/README.md`](../../prototype/ci-cd/README.md) and [`docs/deployment/cloud-demo.md`](../deployment/cloud-demo.md).

## Acceptance criteria mapping

| US-27 criterion | Implementation |
| --- | --- |
| Applicable build, lint, unit, and contract checks | Component jobs under `.gitlab/ci/` |
| Controlled integration/E2E with protected credentials | Gateway integration job and protected manual cloud E2E job |
| Publish images only from `Development` | `publish-*` jobs in component pipelines |
| Immutable commit-based image tag | `$CI_COMMIT_SHA` tag in `.gitlab/ci/docker-image-template.yml` |
| Pull, health, and post-deployment test guidance | [`docs/deployment/cloud-demo.md`](../deployment/cloud-demo.md) |
| Rollback to previous image | Registry rollback procedure in the deployment guide |

## Validation status

This document describes the intended configuration in the current branch. It does not claim that GitLab executed the pipeline or that the current container builds have passed. Record actual CI job results in the Merge Request after the pipeline runs.

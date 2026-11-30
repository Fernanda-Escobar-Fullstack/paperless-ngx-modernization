# CI/CD Prototype

The GitLab CI configuration for this repository is maintained at the root in
`.gitlab-ci.yml`, with reusable templates and component jobs in `.gitlab/ci/`.
This folder is the activity entry point and runbook; it intentionally does not
define a second pipeline.

## Pipeline flow

1. Pushes and Merge Requests run the repository and component quality gates.
2. Docker validation builds affected images without pushing them.
3. Only the `Development` branch publishes changed application images to the
   GitLab Container Registry, tagged with the full commit SHA and a branch tag.
4. After deployment to the demo VM, protected manual jobs can run the Playwright
   E2E suite and the health-check script.

The frontend has a separate repository and its own pipeline.

## Local checks

Run these from the repository root, with the relevant toolchain installed:

```bash
python -m pip install PyYAML==6.0.2
python scripts/cloud/validate_ci_yaml.py

cd services/search
npm ci
npm run lint
npm run build
npm test -- --ci --maxWorkers=2
```

OCR, ACL, provisioner, worker, and Gateway commands are defined directly in the
corresponding `.gitlab/ci/` files. The cloud deployment, health-check, and
rollback runbook is in [`../../docs/deployment/cloud-demo.md`](../../docs/deployment/cloud-demo.md).

## CI variables and demo jobs

The cloud E2E job requires protected SSH variables and a protected Keycloak test
account. Keep credentials in GitLab CI/CD variables and never commit them or
include them in test output. The health-check job uses SSH to invoke
`scripts/cloud/check_demo_health.py --registry` on the VM. Both cloud jobs are
manual and are not substitutes for the normal build and test gates.

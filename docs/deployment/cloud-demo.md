# Local and Cloud Demo Environments

The repository's root Compose remains the local development path. A separate
checkout on the `codeforce` Compute Engine VM can run the same integrated stack
with independent databases, Redis streams, Elasticsearch index, and credentials.
The two environments do not share state.

## Cloud demo topology

The VM runs the existing root Compose stack, including Paperless, Keycloak, Kong,
OCR, Search ACL, Search, Elasticsearch, PostgreSQL, and Redis. Kong and Keycloak
bind to the VM loopback interface. The browser UI continues to run on the
developer computer and reaches those services through an SSH tunnel. This keeps
application ports off the public internet while preserving the local UI origin
and OIDC callback (`http://localhost:5173`).

The cloud environment has its own `.env` files and persistent volumes. Do not
copy local `.env` files, databases, document media, or user data into the demo.
The root `docker-compose.override.yml` supplies the generated root secret to
Paperless (overriding the legacy Compose development default) and keeps the
Paperless port unpublished; Kong remains its only host entry point. It also
connects Keycloak to the isolated provisioning network so the provisioner can
request its service token without exposing Keycloak publicly, and enables
Paperless API authentication through the identity header that Kong derives
from verified JWTs.

## Prepare credentials on a fresh cloud checkout

Create a source bundle on the development computer and copy it to the VM. The
bundle includes the application Compose contexts, the registry Compose overlay,
and the Paperless Compose definition; it excludes `.git`, real `.env` files,
the local React UI, and local Paperless data:

```powershell
python scripts/cloud/package_source.py
gcloud compute scp .runtime/cloud-demo-source.tar.gz `
  codeforce:/tmp/cloud-demo-source.tar.gz `
  --zone=us-central1-c --project=codeforce-510303
```

On the VM, extract the bundle under `/home/DAVID/codeforce-demo` so the two
directories stay as siblings, then work from
`/home/DAVID/codeforce-demo/paperless-ngx`:

```bash
mkdir -p /home/DAVID/codeforce-demo
tar -xzf /tmp/cloud-demo-source.tar.gz -C /home/DAVID/codeforce-demo
cd /home/DAVID/codeforce-demo/paperless-ngx
```

Then generate independent Cloud credentials:

```bash
python3 scripts/cloud/bootstrap_demo_env.py
```

The script reads only committed `.env.example` templates, creates independent
random secrets with mode `0600`, and refuses to overwrite existing `.env` files.
It never prints secret values. Keep those generated files private; back up the
cloud volumes and credentials before deleting or recreating the VM.

## Start the integrated stack from source

Use this flow for a fresh cloud checkout or when intentionally building from
source. For routine image updates after GitLab publishes a pipeline, use the
registry pull flow below instead.

```bash
docker compose up -d keycloak-db keycloak
docker compose run --rm keycloak-setup
docker compose up --build -d
docker compose ps
```

Run these commands from the cloud checkout. Keep the existing local checkout and
its Compose project separate so both environments can be started independently.

## Publish and pull application images

The root `.gitlab-ci.yml` is the entry point and includes quality gates,
deployment validation, the shared Docker image template, and domain publishing
jobs from `.gitlab/ci/`. Every branch push and Merge Request runs backend build,
test, and affected-container build gates. When a branch has an open MR, GitLab uses the MR pipeline
to avoid a duplicate branch pipeline. The exact `Development` branch is the
only branch that publishes images. Protect it and require merge requests so
publication happens after review and merge, never when an MR is merely opened.
A normal Development commit publishes only images whose
application or Docker build inputs changed. CI configuration changes alone do
not rebuild every image. Each published image receives the full commit SHA as
an immutable deployment tag and `development` as a moving convenience tag. Set
`PUBLISH_ALL_IMAGES=true` on Development only when intentionally seeding or
refreshing every image; it still cannot publish from another branch. The
separate `paperless-ui` repository runs lint, type-check, production build,
Vitest, and Playwright UI checks on every branch push and MR. It builds the Nginx
container during validation before the Development-only publishing job.

The root pipeline separates builds/lint from tests. It runs Search lint/build
and unit tests, OCR API build plus application/API contract tests, OCR worker
tests, .NET builds for both ACLs and the user provisioner, and Kong integration
tests with synthetic JWTs and stub upstreams. Before publishing, CI builds the
container images for the components whose image inputs changed; these checks
also run on MRs and never push to the registry. Every root pipeline parses its
CI YAML and verifies its local include paths.
The ACLs and provisioner currently have no dedicated test projects, so CI
compiles them but does not claim test coverage for them. The full authenticated
Playwright suite is a manual post-deployment check against the Cloud demo; it
uses a dedicated test account and creates/deletes synthetic data.

The release path is:

```text
Code/push -> lint and build -> unit/contract/integration tests -> MR review and merge
         -> Development image publish (commit SHA) -> manual VM update
         -> authenticated E2E smoke -> health/latency script -> users
```

The E2E and health stages are deliberate post-deployment checks. The health
script is the interim monitoring step; continuous Prometheus/Grafana collection
is not part of this change.

The local Compose workflow remains build-from-source. The checked-in
`.env.images.example` already contains the GitLab project paths and the
`development` tags. Copy it to `.env.images` on the VM; choose a commit SHA for
any image you need to pin or roll back independently. `.env.images` contains
image references, not application secrets, and should still stay out of Git.

Create a GitLab Deploy Token with only `read_registry` permission for the VM.
Prefer a group-level token that can read both the backend and UI projects. Log
in once on the VM with `docker login registry.gitlab.com`, entering the deploy
token username and token value when prompted. Do not put the token in `.env` or
`.env.images`.

On a fresh cloud checkout, prepare the image reference file without replacing
an existing one:

```bash
cp -n .env.images.example .env.images
chmod 600 .env.images
docker login registry.gitlab.com
```

Before the first image pull, confirm Docker Engine and Compose are available on
the VM:

```bash
docker version
docker compose version
docker system df
```

The image pipeline does not publish Compose files or runtime configuration.
When those files change, update the VM checkout/source bundle as well; routine
application-code changes only require pulling the newly tagged images.

### Deploy an immutable image set

Before the first rollback-capable update, ensure the currently running image
references are pinned to their own commit SHA. The example file starts with the
moving `development` alias, so copying that file alone would not preserve a
rollback version. The Docker images published by CI include the source SHA in
the `org.opencontainers.image.revision` label; for a running service, retrieve
it with:

```bash
container_id=$(docker compose --env-file .env --env-file .env.images \
  -f docker-compose.yml -f docker-compose.override.yml -f docker-compose.registry.yml \
  ps -q search-service)
image_id=$(docker inspect --format '{{.Image}}' "$container_id")
docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$image_id"
```

Use the corresponding running container for every image being deployed, and
set each active image variable to that SHA before saving the baseline. If an
image has no revision label, use a known-good commit from its successful
Development pipeline instead. Then save the pinned, currently working image
set. This file contains references only, not credentials:

```bash
cp .env.images .env.images.rollback
chmod 600 .env.images.rollback
```

Set only the image variables being updated in `.env.images` to the full commit
SHA shown by the successful Development pipeline. For example, pin
`SEARCH_SERVICE_IMAGE` to
`registry.gitlab.com/<group>/<project>/search-service:<full-commit-sha>`.
Keep the previous references in `.env.images.rollback` until validation passes.
This makes the deployed versions reproducible and avoids relying on the moving
`development` tag.

Pull and update the services from the cloud checkout:

```bash
docker compose \
  --env-file .env \
  --env-file .env.images \
  -f docker-compose.yml \
  -f docker-compose.override.yml \
  -f docker-compose.registry.yml \
  pull

docker compose \
  --env-file .env \
  --env-file .env.images \
  -f docker-compose.yml \
  -f docker-compose.override.yml \
  -f docker-compose.registry.yml \
  up -d --no-build
```

The registry overlay removes the build contexts so the VM cannot silently
rebuild application images. It includes the optional UI container on
`127.0.0.1:5173`; stop the local Vite server while using that container. Add
`-L 5173:127.0.0.1:5173` to the SSH tunnel alongside the Keycloak and Kong
forwards. For selective updates, pass only the changed service names to `pull`
and `up`.

### Health check, smoke test, and rollback

After updating the VM, run the health script from the repository root. It
checks Compose state, Kong, Keycloak discovery, OCR readiness, and Search
readiness; each result is emitted as a JSON line with latency and status. It
does not print credentials, tokens, or document content:

```bash
python3 scripts/cloud/check_demo_health.py --registry --attempts 18 --interval 10
```

The script performs 18 rounds with ten-second pauses by default; each round's
duration depends on the Compose and HTTP health probes. A successful run ends
with an `overall: healthy` record. If it fails, inspect the reported service
check and its Compose logs before continuing. To add the protected manual
`protected_cloud_demo_e2e` GitLab job to a Development pipeline, set
`RUN_CLOUD_DEMO_E2E=true` when starting that pipeline. After updating the VM,
run the job to validate sign-in, upload/OCR, Search, and cleanup through the
VM's UI and Kong routes. Once started, the job is a required result for that
pipeline.

Configure these GitLab CI/CD variables for that job. Protect them and scope
them to the `Development` branch or a protected environment; mark passwords as
masked and use **file-type** variables for the private key and pinned SSH host
keys:

| Variable | Type | Purpose |
| --- | --- | --- |
| `E2E_SSH_HOST` | Protected variable | VM's reachable SSH address |
| `E2E_SSH_USER` | Protected variable | SSH account on the VM |
| `E2E_SSH_PRIVATE_KEY` | Protected file variable | Key with access only to the demo VM |
| `E2E_SSH_KNOWN_HOSTS` | Protected file variable | Pre-verified host key entry; do not use runtime `ssh-keyscan` trust |
| `E2E_REMOTE_PROJECT_PATH` | Protected variable | VM checkout path, e.g. `/home/DAVID/codeforce-demo/paperless-ngx` |
| `E2E_KEYCLOAK_USERNAME` | Protected variable | Dedicated test account username |
| `E2E_KEYCLOAK_PASSWORD` | Protected, masked variable | Dedicated test account password |

Protect the `Development` branch so these variables are available to its job.
The GitLab runner must be able to reach the VM's SSH port. The E2E job forwards
only loopback ports 5173, 8080, and 8085 through SSH. It does not open
application ports publicly. After E2E passes, the `monitoring` stage offers a
manual health-check job that runs `check_demo_health.py` on the VM and records
JSON status/latency output in the job log. Update the VM checkout/source bundle
first so it contains the script version from the pipeline. Do not use a
personal account or real documents for these checks.

If a deployment fails its health or E2E check, restore the saved references and
recreate only the affected services:

```bash
cp .env.images.rollback .env.images
docker compose \
  --env-file .env --env-file .env.images \
  -f docker-compose.yml -f docker-compose.override.yml -f docker-compose.registry.yml \
  pull search-service search-acl ocr-service ocr-control ocr-worker ocr-acl paperless-user-provisioner gateway-configure kong paperless-ui
docker compose \
  --env-file .env --env-file .env.images \
  -f docker-compose.yml -f docker-compose.override.yml -f docker-compose.registry.yml \
  up -d --no-build search-service search-acl ocr-service ocr-control ocr-worker ocr-acl paperless-user-provisioner gateway-configure kong paperless-ui
python3 scripts/cloud/check_demo_health.py --registry
```

Remove service names from both Compose commands when they were not part of the
failed update. Never use `docker compose down -v` for rollback; it would remove
the demo data volumes. Keep `.env.images.rollback` until the new image set has
passed the checks, then replace it during the next planned deployment.

The publishing jobs use Docker-in-Docker. The GitLab runner assigned to these
pipelines must support that executor configuration; if it does not, configure
a compatible runner before expecting images to appear in the registry.

## Connect the local UI to the Cloud demo

Open a PowerShell window and keep this tunnel running while using the Cloud demo:

```powershell
gcloud compute ssh codeforce --zone=us-central1-c --project=codeforce-510303 -- `
  -L 8080:127.0.0.1:8080 `
  -L 8085:127.0.0.1:8085
```

The local UI can keep using its existing `localhost` Keycloak and Kong URLs. In
a second PowerShell window, start the UI as usual. Cloud Kong routes internally
to the Cloud Search service; Paperless, the ACL, Redis, and Elasticsearch all
communicate over the Compose network.

No firewall rule is needed for the application ports. Do not publish
Elasticsearch, Redis, PostgreSQL, Kong, or Keycloak directly to a public IP.

## Resource and data notes

- The `codeforce` VM currently has 16 GB RAM and a 40 GB balanced persistent
  boot disk. The disk is configured to be deleted with the VM; do not delete the
  instance without first making a separate backup.
- The VM has 2 shared vCPUs, so full-stack builds and OCR may take longer than
  on a dedicated multi-core host.
- Elasticsearch is capped at 2 GB in the current Compose configuration. Keep
  memory available for the operating system, Paperless, OCR, Keycloak, and the
  remaining services.
- Cloud data is independent from local data. Upload a synthetic demo document
  to the Cloud Paperless instance when validating the Cloud OCR and Search flow.

Stop the Cloud stack without deleting its data:

```bash
docker compose down
```

Do not use `docker compose down -v` unless intentional deletion of Cloud demo
data has been approved.

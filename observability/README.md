# Local observability stack

This optional Compose overlay adds Prometheus, Grafana, Loki, Grafana Alloy,
OpenTelemetry Collector, Tempo, cAdvisor and Node Exporter. It keeps monitoring
endpoints and data stores on internal Compose networks. Grafana binds only to
`127.0.0.1`; Prometheus, Loki, Tempo and the Collector have no published host
ports. Alloy reads Docker logs through the Docker socket, so only run it on a
host you control.

## Start

Set `GRAFANA_ADMIN_USER` and a unique `GRAFANA_ADMIN_PASSWORD` in the root
`.env`, then run:

```powershell
docker compose -f docker-compose.yml -f docker-compose.override.yml -f docker-compose.observability.yml --profile observability up -d --build
```

Open Grafana at `http://localhost:3000`. Log in with the configured credentials.
The provisioned CodeForce dashboard and Prometheus, Loki and Tempo datasources
are loaded automatically. To collect traces, the Compose overlay enables the
OpenTelemetry exporters in the applications and the Kong OpenTelemetry plugin.
The React dashboard is visible only to users whose Keycloak token contains the
`monitoring:read` role. Assign that role only to monitoring operators through
the Keycloak Admin Console; it is not granted to every new UI account. After
changing roles, sign out and back in to obtain a token with the updated claims.
The dashboard queries Prometheus only through Kong at `/api/observability`;
Prometheus itself has no host port.

## Alerting and email

The observability profile also starts Prometheus Alertmanager. Prometheus evaluates
the version-controlled rules in `prometheus/alert-rules.yml` and sends alert state
to Alertmanager. The initial rules notify when a monitored service/exporter remains
unreachable for one minute, host CPU stays above 85% for five minutes, or host
memory stays above 90% for five minutes. Firing and resolved alerts appear in the
CodeForce Grafana overview; Alertmanager emails both transitions to
`davidcardonagarcia2511@gmail.com` using the branded HTML template in
`alertmanager/templates/`.

Before starting the `observability` profile, create a Gmail App Password with
Google two-step verification enabled and save only that app password (without
spaces) to `./secrets/alertmanager-gmail-app-password`. Do not use the account's
normal password or commit the secret. The path can be changed with
`ALERTMANAGER_SMTP_PASSWORD_FILE` in the ignored root `.env`. Alertmanager reads it
from a Compose secret at runtime. On Linux hosts, make the file readable only by
Alertmanager's runtime UID (`65534`):

```sh
sudo chown 65534:65534 ./secrets/alertmanager-gmail-app-password
sudo chmod 400 ./secrets/alertmanager-gmail-app-password
```

The compose file does not publish Alertmanager's HTTP port; it remains on private
networks and uses the default network only for outbound SMTP.

For a safe delivery check, temporarily stop a monitored application service and
wait for the one-minute `for` interval plus the next scrape/evaluation. The email
should include the firing alert; after the service is restored, a resolved email
should follow. Avoid stopping Prometheus or Alertmanager during this test.
The alerts cannot notify if the VM hosting Prometheus and Alertmanager is itself
down; that requires an external monitor such as Google Cloud Monitoring.

## Data and retention

Prometheus uses the `observability_prometheus_data` named volume and defaults
to 7 days of retention, configurable with `PROMETHEUS_RETENTION`. Grafana uses
`observability_grafana_data`; Tempo uses `observability_tempo_data`; Tempo 3.x
uses its default trace retention. Loki stores centralized logs under
`./logs/loki` and defaults to 168 hours of retention, configurable with
`LOKI_RETENTION_PERIOD` (for example, `336h` for 14 days). Alloy keeps Docker log
read positions in `observability_alloy_data`. Do not commit log
contents; `logs/` is ignored by Git. On a Linux VM, prepare the Loki bind mount
from the repository root so its container user can write to it:

```sh
sudo mkdir -p logs/loki && sudo chown -R 10001:10001 logs/loki
```
Set `GRAFANA_ADMIN_USER` and `GRAFANA_ADMIN_PASSWORD` only in the ignored root
`.env`; use a unique password. On the demo VM, access Grafana through an SSH
tunnel instead of exposing port 3000. The OCR worker/control share a temporary
metrics volume for Celery multiprocess counters; those in-memory counters reset
when that volume is recreated.

The Grafana OCR panels read `ocr_jobs_submitted_total`, `ocr_jobs_total`,
`ocr_job_retries_total`, `ocr_job_duration_seconds`,
`ocr_queue_wait_duration_seconds`, `ocr_jobs_backlog`, and `ocr_worker_ready`.
Together they show submitted, succeeded, failed and cancelled jobs, retries,
processing and queue-wait p95, current backlog, and worker readiness.
Paperless's built-in OCR jobs are not included in these metrics. The root Compose
override delegates Paperless's Azure-compatible OCR calls through Kong's
`/azure` route to the OCR ACL; only jobs processed through this integration are
visible here. Existing Paperless documents are not reprocessed automatically.
When no OCR job has completed in the selected interval, the dashboard displays
zero rather than `No data`.

OCR runtime alerts use version-controlled thresholds: no ready worker for two
minutes is critical; backlog above 10 jobs for ten minutes is a warning; and a
failure ratio above 10% for ten minutes is a warning only after at least five
terminal jobs. These thresholds are intentionally conservative for the capstone
demo and should be reviewed against measured production-like workload before a
broader deployment.

## Troubleshooting

1. Check containers with `docker compose -f docker-compose.yml -f docker-compose.override.yml -f docker-compose.observability.yml --profile observability ps`.
2. In Prometheus, open **Status → Targets** and confirm the OCR, Search, ACL,
   Kong, container and host targets are `UP`.
3. Check a missing metrics endpoint from inside Prometheus, for example
   `docker compose ... exec prometheus wget -qO- http://search-service:8000/metrics`.
4. Check logs in Grafana Explore with `{service="search-service"}` or
   `{service="ocr-worker"}`. Alloy reads Docker stdout/stderr and writes to Loki.
5. Search traces in Tempo by `service.name`. Confirm the collector health at
   `http://otel-collector:13133` from an attached container.
6. Inspect service logs with `docker compose ... logs --since 10m <service>`.

For a safe failure signal, submit an unauthenticated Search request through
Kong. It should return `401` with `X-Correlation-ID`; use that ID to find the
gateway log entry and related trace. This validates an expected auth failure
without modifying documents or service state.

The test run should use synthetic documents. Never put bearer tokens, API keys,
passwords, full document content, or personal documents in log fields or labels.
For a safe request-tracing and error-investigation walkthrough, see
[the troubleshooting runbook](troubleshooting.md).

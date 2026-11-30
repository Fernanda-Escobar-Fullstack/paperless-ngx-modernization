# Observability troubleshooting runbook

This runbook uses synthetic requests only. It does not stop containers, change
documents, or expose Prometheus outside the Compose network.

## 1. Confirm the stack is ready

From the repository root, check the Compose profile and scrape targets:

```powershell
docker compose -f docker-compose.yml -f docker-compose.observability.yml --profile observability ps
```

Open Grafana through `http://localhost:3000` (or an SSH tunnel for the VM) and
check the provisioned **CodeForce | System overview** dashboard. In Prometheus,
verify that `kong`, `ocr-api`, `ocr-acl`, `ocr-control`, `search-api`, and
`search-acl` appear as scrape targets.

## 2. Produce a controlled application error

Use a synthetic search request with an invalid pagination value, for example
`page=0`, through the UI or the authorized Search endpoint. The API should
reject the input with its documented client-error response. Record the
response's `X-Correlation-ID`; do not copy an access token into notes or logs.

This is a validation failure, not a simulated outage. It checks that the
request's rejection can be inspected safely without stopping a service or
altering indexed documents.

## 3. Follow the request

In Grafana Explore, query Loki for the correlation ID and service label, for
example:

```logql
{service="search-service"} |= "<correlation-id>"
```

Then query Tempo for the trace ID from the matching span/log fields, or search
by `service.name=search-service` and the request time. Follow the parent spans
through Kong and Search ACL where those components participated in the request.
The Collector removes URL query strings and HTTP authorization/cookie
attributes before exporting traces; Alloy removes bearer credentials and URL
queries from log lines before storing them.

## 4. Interpret the dashboards

- A target `up=0` points to a scrape or service-connectivity problem; inspect
  Compose health and the service log before changing routing.
- A rise in 4xx is often client validation or authorization activity. Check
  correlation IDs and expected HTTP status before treating it as an outage.
- A rise in 5xx or p95 latency should be correlated with the matching trace and
  upstream span before retrying a document operation.
- OCR job counters are recorded for terminal success/failure. They use a
  temporary multiprocess metrics volume, so that counter history resets when
  the metrics volume is recreated; Prometheus retains its own scraped samples.

## 5. Capture a troubleshooting report

For a demo or issue, note the UTC time, scenario, expected and actual HTTP
status, sanitized correlation ID, affected service, relevant dashboard panel,
and trace outcome. Do not include document text, filenames containing personal
data, bearer tokens, passwords, API keys, or full request bodies.

# Executed PoC results

Executed (UTC): 2026-11-06T18:58:38.816230+00:00

Dataset SHA-256: `b7d3d8b8c6deb259848a34fb73ee6b76683baf1c511ab5da3e8c95952f660c53`

75 documents in each database.

| Case | Expected | PostgreSQL | Elasticsearch | Result |
|---|---:|---:|---:|---|
| Full-text invoice | 15 | 15 | 15 | PASS |
| Stemming invoices | 15 | 15 | 15 | PASS |
| Invoice and matching type | 15 | 15 | 15 | PASS |
| Invoice and incompatible type | 0 | 0 | 0 | PASS |
| Payment and finance tag | 30 | 30 | 30 | PASS |
| Invoice and inclusive date range | 3 | 3 | 3 | PASS |
| Combined text type tag and date | 3 | 3 | 3 | PASS |
| Unknown word | 0 | 0 | 0 | PASS |
| Filter only report type | 15 | 15 | 15 | PASS |
| Payment and unrelated tag | 0 | 0 | 0 | PASS |

Versions: {"elasticsearch": "9.5.6", "postgres": "17.11 (Debian 17.11-1.pgdg12+2)", "pgvector": "0.8.7"}

Single-node lexical search and filters; no semantic, CAP or performance benchmark.

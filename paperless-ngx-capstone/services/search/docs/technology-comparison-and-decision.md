# Technology Comparison and Decision: Elasticsearch vs PostgreSQL + pgvector

> **Reference Document:** For the full deliverable report, see [`docs/deliverables/week-6-search-technology-decision.md`](file:///home/university/Documentos/Desarrollo4-capstone/paperless-ngx/docs/deliverables/week-6-search-technology-decision.md).

## Summary Matrix

| Evaluation Criterion | Elasticsearch 9.5.6 (Selected) | PostgreSQL 17.11 + pgvector 0.8.7 (Alternative) |
|---|---|---|
| **Technology Type** | Distributed JSON-native search engine (Lucene) | Object-relational database with vector & text extensions |
| **Full-Text Search** | Native inverted index, BM25 scoring, multilingual analyzers | `tsvector` / `tsquery` with GIN indexes |
| **Semantic / Vector Search** | `dense_vector` with HNSW & Reciprocal Rank Fusion *(Supported, unverified)* | `vector` with IVFFlat / HNSW *(Supported, unverified)* |
| **Metadata Filtering** | Filter context bitsets with automatic caching | SQL relational `WHERE`, array containment (`@>`) |
| **Relevance & Ranking** | Highly tunable BM25, field boosts, multi-attribute scoring | Basic `ts_rank` text frequency |
| **Scalability** | Distributed sharding and replication by design | Vertical scaling; read replicas or partitioning |
| **Availability & Consistency** | Tunable consistency; near-real-time index refresh | ACID transactional consistency |
| **NestJS Integration** | Official `@elastic/elasticsearch` client | TypeORM / Prisma / `pg` client |
| **Operational Complexity** | JVM heap tuning, memory limits (512MB-2GB), SSL certs | Standard relational database administration |
| **Suitability for Paperless-ngx** | **High (Purpose-built for search workloads)** | **Medium (Relational coupling)** |

## PoC Verification Result
- **Test Dataset:** 75 synthetic documents ([`data/documents.json`](file:///home/university/Documentos/Desarrollo4-capstone/paperless-ngx/services/search/poc/database-comparison/data/documents.json))
- **Test Cases:** 10 deterministic lexical & filter queries ([`data/cases.json`](file:///home/university/Documentos/Desarrollo4-capstone/paperless-ngx/services/search/poc/database-comparison/data/cases.json))
- **Result:** **10/10 PASS** on both engines ([`results/latest.md`](file:///home/university/Documentos/Desarrollo4-capstone/paperless-ngx/services/search/poc/database-comparison/results/latest.md))
- **Decision:** **Elasticsearch** is adopted as the primary search engine for the Search Microservice.


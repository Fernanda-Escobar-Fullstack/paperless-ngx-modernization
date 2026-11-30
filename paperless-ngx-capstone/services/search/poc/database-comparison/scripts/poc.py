#!/usr/bin/env python3
"""Local, isolated search database experiment; Python standard library only."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
from datetime import datetime, timezone

ROOT = Path(__file__).resolve().parents[1]
COMPOSE = ["docker", "compose", "-f", str(ROOT / "compose.yaml")]
INDEX = "codeforce-db-poc-documents"


def command(args, payload=None):
    result = subprocess.run(args, input=payload, text=True, capture_output=True, cwd=ROOT)
    if result.returncode:
        # Do not include command output: infrastructure errors may contain secrets.
        raise RuntimeError(f"Command failed (exit {result.returncode}); check Docker availability and service health.")
    return result.stdout.strip()


def compose(*args, payload=None):
    return command(COMPOSE + list(args), payload)


def sql(statement):
    return compose("exec", "-T", "postgres", "psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1",
                   "-U", "poc", "-d", "search_poc", payload=statement)


def literal(value):
    return "'" + str(value).replace("'", "''") + "'"


def elastic(method, path, body=None):
    args = ["exec", "-T", "elasticsearch", "curl", "--silent", "--show-error", "--fail-with-body",
            "--cacert", "/usr/share/elasticsearch/config/certificates/ca/ca.crt",
            "--netrc-file", "/run/secrets/es_netrc", "-X", method,
            "-H", "Content-Type: application/json", "https://localhost:9200/" + path]
    if body is not None:
        args += ["--data-binary", "@-"]
    return json.loads(compose(*args, payload=body))


def prepare():
    runtime = ROOT / ".runtime"
    runtime.mkdir(mode=0o700, exist_ok=True)
    runtime.chmod(0o700)
    for name in ("es_password", "pg_password"):
        path = runtime / name
        if not path.exists():
            path.write_text(secrets.token_hex(32), encoding="utf-8")
        # The root setup container copies these into a volume owned by the
        # Elasticsearch UID with its required modes, independent of host UID.
        # The host parent directory stays private. Never add .runtime to Git/ZIP.
        path.chmod(0o640)
    netrc = runtime / "es_netrc"
    netrc.write_text("machine localhost login elastic password " +
                     (runtime / "es_password").read_text(encoding="utf-8") + "\n", encoding="utf-8")
    netrc.chmod(0o640)
    print("Local credentials prepared; values are not printed.")


def requests(case):
    clauses = []
    filters = []
    q = case.get("q")
    if q:
        clauses.append("search_text @@ plainto_tsquery('english', " + literal(q) + ")")
    if "documentTypeId" in case:
        value = int(case["documentTypeId"])
        clauses.append(f"document_type_id = {value}")
        filters.append({"term": {"documentTypeId": value}})
    if "tagId" in case:
        value = int(case["tagId"])
        clauses.append(f"tag_ids @> ARRAY[{value}]")
        filters.append({"term": {"tagIds": value}})
    dates = {}
    for key, operator, bound in (("createdAfter", ">=", "gte"), ("createdBefore", "<=", "lte")):
        if key in case:
            clauses.append(f"created {operator} {literal(case[key])}::date")
            dates[bound] = case[key]
    if dates:
        filters.append({"range": {"created": dates}})
    where = " AND ".join(clauses) or "TRUE"
    statement = ("SELECT coalesce(json_agg(document_id ORDER BY document_id), '[]'::json) "
                 "FROM poc_documents WHERE " + where + ";")
    must = [{"multi_match": {"query": q, "fields": ["title", "content"], "operator": "and"}}] if q else [{"match_all": {}}]
    body = {"size": 100, "track_total_hits": True, "_source": ["documentId"],
            "sort": [{"documentId": "asc"}], "query": {"bool": {"must": must, "filter": filters}}}
    return statement, body


def run():
    data_path = ROOT / "data/documents.json"
    documents = json.loads(data_path.read_text(encoding="utf-8"))
    if len(documents) != 75 or len({d['documentId'] for d in documents}) != 75:
        raise ValueError("The experiment requires exactly 75 unique synthetic documents.")
    schema = (ROOT / "postgres-pgvector/schema.sql").read_text(encoding="utf-8")
    sql(schema)
    sql("INSERT INTO poc_documents (document_id,title,content,document_type_id,tag_ids,created,source_version) "
        "SELECT x.\"documentId\",x.title,x.content,x.\"documentTypeId\",x.\"tagIds\",x.created,x.\"sourceVersion\" "
        "FROM jsonb_to_recordset(" + literal(json.dumps(documents)) + "::jsonb) AS x(\"documentId\" bigint, "
        "title text,content text,\"documentTypeId\" integer,\"tagIds\" integer[],created date,\"sourceVersion\" integer) "
        "ON CONFLICT (document_id) DO UPDATE SET title=EXCLUDED.title,content=EXCLUDED.content,"
        "document_type_id=EXCLUDED.document_type_id,tag_ids=EXCLUDED.tag_ids,created=EXCLUDED.created,"
        "source_version=EXCLUDED.source_version;")
    indices = elastic("GET", "_cat/indices?format=json&h=index")
    if not any(row["index"] == INDEX for row in indices):
        elastic("PUT", INDEX, (ROOT / "elasticsearch/mapping.json").read_text(encoding="utf-8"))
    bulk = "".join(json.dumps({"index": {"_index": INDEX, "_id": d["documentId"]}}) + "\n" +
                   json.dumps(d) + "\n" for d in documents)
    indexed = elastic("POST", "_bulk?refresh=wait_for", bulk)
    if indexed.get("errors"):
        raise RuntimeError("Elasticsearch bulk load reported item failures.")
    counts = {"postgres": int(sql("SELECT count(*) FROM poc_documents;")),
              "elasticsearch": elastic("GET", INDEX + "/_count")["count"]}
    if counts != {"postgres": 75, "elasticsearch": 75}:
        raise RuntimeError("Unexpected document count; use a separate clean PoC project.")
    results = []
    cases = json.loads((ROOT / "data/cases.json").read_text(encoding="utf-8"))
    for case in cases:
        statement, body = requests(case)
        pg = json.loads(sql(statement))
        es_response = elastic("POST", INDEX + "/_search", json.dumps(body))
        es = [hit["_source"]["documentId"] for hit in es_response["hits"]["hits"]]
        expected = case["expectedIds"]
        results.append({"name": case["name"], "input": case, "postgresSql": statement,
                        "elasticsearchRequest": body, "postgresIds": pg, "elasticsearchIds": es,
                        "elasticsearchTotal": es_response["hits"]["total"]["value"],
                        "passed": pg == expected == es and es_response["hits"]["total"]["value"] == len(expected)})
    evidence = {"executedAtUtc": datetime.now(timezone.utc).isoformat(),
                "datasetSha256": hashlib.sha256(data_path.read_bytes()).hexdigest(),
                "documentCounts": counts, "versions": {
                    "elasticsearch": elastic("GET", "")["version"]["number"],
                    "postgres": sql("SHOW server_version;"),
                    "pgvector": sql("SELECT extversion FROM pg_extension WHERE extname = 'vector';")},
                "composeVersion": command(["docker", "compose", "version", "--short"]),
                "images": {service: command(["docker", "inspect", "--format", "{{.Image}}",
                           compose("ps", "-q", service)]) for service in ("elasticsearch", "postgres")},
                "scope": "Single-node lexical search and filters; no semantic, CAP or performance benchmark.",
                "cases": results, "passed": all(r["passed"] for r in results)}
    output = ROOT / "results"
    output.mkdir(exist_ok=True)
    (output / "latest.json").write_text(json.dumps(evidence, indent=2) + "\n", encoding="utf-8")
    lines = ["# Executed PoC results", "", f"Executed (UTC): {evidence['executedAtUtc']}", "",
             f"Dataset SHA-256: `{evidence['datasetSha256']}`", "", "75 documents in each database.", "",
             "| Case | Expected | PostgreSQL | Elasticsearch | Result |", "|---|---:|---:|---:|---|"]
    lines += [f"| {r['name']} | {len(r['input']['expectedIds'])} | {len(r['postgresIds'])} | "
              f"{len(r['elasticsearchIds'])} | {'PASS' if r['passed'] else 'FAIL'} |" for r in results]
    lines += ["", "Versions: " + json.dumps(evidence["versions"]), "", evidence["scope"], ""]
    (output / "latest.md").write_text("\n".join(lines), encoding="utf-8")
    print(f"{sum(r['passed'] for r in results)}/{len(results)} query cases passed on both databases; 75 records each.")
    if not evidence["passed"]:
        raise RuntimeError("At least one expected result differed; inspect results/latest.json.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("prepare", "start", "run", "stop"))
    action = parser.parse_args().action
    if action == "prepare":
        prepare()
    elif action == "start":
        prepare()
        compose("up", "-d", "--wait", "--wait-timeout", "240")
        print("Both isolated databases are healthy.")
    elif action == "run":
        run()
    elif action == "stop":
        compose("stop")
        print("PoC containers stopped; data and local credentials are preserved.")


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, ValueError, OSError, json.JSONDecodeError) as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)

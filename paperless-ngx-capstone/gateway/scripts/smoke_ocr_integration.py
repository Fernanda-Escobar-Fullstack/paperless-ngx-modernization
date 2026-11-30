#!/usr/bin/env python3
"""End-to-end smoke for the public path: Keycloak -> Kong -> real OCR service.

Renders the Kong declarative config pointing at the real OCR service (not the
stub), applies it, obtains real Keycloak tokens, and verifies authentication and
authorization through the gateway. Does not print tokens or secrets.
"""
from __future__ import annotations

import json
import os
import sys
import tempfile
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from apply_kong_config import apply
from render_kong_config import render, secrets_from_jwks

ROOT = Path(__file__).resolve().parent.parent
TEMPLATE = ROOT / "kong" / "kong.yml.template"


def required_env(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise RuntimeError(f"Required environment variable {name} is empty.")
    return value


def optional_env(name: str, default: str) -> str:
    value = os.environ.get(name, "").strip()
    return value or default


def http(
    url: str,
    *,
    method: str = "GET",
    headers: dict[str, str] | None = None,
    data: bytes | None = None,
    timeout: int = 30,
) -> tuple[int, dict[str, str], bytes]:
    request = Request(url, data=data, method=method, headers=headers or {})
    try:
        with urlopen(request, timeout=timeout) as response:
            return response.status, dict(response.headers.items()), response.read()
    except HTTPError as error:
        return error.code, dict(error.headers.items()), error.read()


def fetch_json(url: str, data: bytes | None = None) -> dict:
    headers = {"Accept": "application/json"}
    if data is not None:
        headers["Content-Type"] = "application/x-www-form-urlencoded"
    status, _, body = http(
        url, method="POST" if data is not None else "GET", headers=headers, data=data
    )
    if status >= 400:
        raise RuntimeError(f"HTTP {status} from {url.split('?', 1)[0]}")
    return json.loads(body.decode("utf-8"))


def wait_for(url: str, *, timeout: int = 15) -> None:
    last_error: Exception | None = None
    for _ in range(90):
        try:
            status, _, _ = http(url, timeout=timeout)
            if status < 500:
                return
        except (URLError, TimeoutError, ConnectionError) as error:
            last_error = error
        time.sleep(2)
    raise RuntimeError(f"Timed out waiting for {url}") from last_error


def obtain_token(token_url: str, client_id: str, client_secret: str) -> str:
    form = urlencode(
        {
            "grant_type": "client_credentials",
            "client_id": client_id,
            "client_secret": client_secret,
        }
    ).encode()
    try:
        payload = fetch_json(token_url, data=form)
    except (RuntimeError, URLError, TimeoutError, json.JSONDecodeError) as error:
        raise RuntimeError(f"Could not obtain a token for '{client_id}'.") from error
    token = payload.get("access_token")
    if not isinstance(token, str) or not token:
        raise RuntimeError(f"Keycloak returned no access token for '{client_id}'.")
    return token


def call_gateway(proxy: str, path: str, token: str | None, correlation: str) -> tuple[int, dict]:
    headers = {"X-Correlation-ID": correlation}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    status, _, body = http(f"{proxy}{path}", headers=headers)
    parsed: dict
    try:
        parsed = json.loads(body.decode("utf-8"))
    except json.JSONDecodeError:
        parsed = {"raw": body.decode("utf-8", errors="replace")}
    return status, parsed


def main() -> int:
    issuer = required_env("KEYCLOAK_ISSUER").rstrip("/")
    issuer_base = optional_env("KEYCLOAK_ISSUER_BASE", "http://keycloak:8080").rstrip("/")
    realm = optional_env("KEYCLOAK_REALM", "paperless")
    jwks_url = optional_env(
        "KEYCLOAK_JWKS_URL", f"{issuer_base}/realms/{realm}/protocol/openid-connect/certs"
    )
    token_url = optional_env(
        "KEYCLOAK_TOKEN_URL", f"{issuer_base}/realms/{realm}/protocol/openid-connect/token"
    )
    discovery_url = optional_env(
        "KEYCLOAK_DISCOVERY_URL",
        f"{issuer_base}/realms/{realm}/.well-known/openid-configuration",
    )
    proxy = optional_env("KONG_PROXY_URL", "http://kong:8000").rstrip("/")
    admin = optional_env("KONG_ADMIN_URL", "http://kong:8001").rstrip("/")
    ocr_url = optional_env("OCR_URL", "http://ocr-service:8000")
    search_url = optional_env("SEARCH_URL", "http://search-stub:8000")
    ocr_client = optional_env("KEYCLOAK_OCR_SERVICE_CLIENT_ID", "codeforce-paperless-ocr-worker")
    search_client = optional_env(
        "KEYCLOAK_SEARCH_SERVICE_CLIENT_ID", "codeforce-paperless-search-indexer"
    )
    ocr_secret = required_env("KEYCLOAK_OCR_SERVICE_CLIENT_SECRET")
    search_secret = required_env("KEYCLOAK_SEARCH_SERVICE_CLIENT_SECRET")

    print("1. Waiting for Keycloak, Kong, and the OCR service...")
    wait_for(discovery_url)
    wait_for(f"{admin}/status")
    wait_for(f"{ocr_url}/health/ready")
    discovery = fetch_json(discovery_url)
    if discovery.get("issuer") != issuer:
        raise RuntimeError(
            f"Discovery issuer {discovery.get('issuer')!r} != KEYCLOAK_ISSUER {issuer!r}."
        )
    print(f"   PASS discovery issuer={issuer}")

    print("2. Loading Keycloak JWKS and routing Kong to the real OCR service...")
    jwks = fetch_json(jwks_url)
    yaml_text = render(
        issuer=issuer,
        ocr_url=ocr_url,
        search_url=search_url,
        search_read_timeout=int(optional_env("SEARCH_READ_TIMEOUT", "10000")),
        jwt_secrets=secrets_from_jwks(jwks),
        template_path=TEMPLATE,
    )
    with tempfile.NamedTemporaryFile("w", suffix=".yml", delete=False, encoding="utf-8") as handle:
        handle.write(yaml_text)
        config_path = Path(handle.name)
    try:
        apply(admin, config_path)
    finally:
        config_path.unlink(missing_ok=True)
    time.sleep(1)
    print(f"   PASS Kong reloaded (OCR_URL={ocr_url})")

    print("3. Requesting service tokens from Keycloak...")
    ocr_token = obtain_token(token_url, ocr_client, ocr_secret)
    search_token = obtain_token(token_url, search_client, search_secret)
    print("   PASS tokens obtained")

    print("4. Verifying the public path through Kong -> real OCR...")
    status, health = call_gateway(proxy, "/healthz", None, "corr-01HEALTHZ")
    if status != 200 or health.get("status") != "ok":
        raise RuntimeError(f"/healthz failed: HTTP {status} {health}")
    print("   PASS GET /healthz -> 200")

    status, body = call_gateway(proxy, "/v1/ocr/jobs", None, "corr-01NOTOKEN")
    if status != 401 or body.get("code") != "UNAUTHENTICATED":
        raise RuntimeError(f"Missing token should be 401 UNAUTHENTICATED, got HTTP {status} {body}")
    print("   PASS missing token -> 401 UNAUTHENTICATED")

    status, body = call_gateway(proxy, "/v1/ocr/jobs", search_token, "corr-01WRONGAUD")
    if status != 401 or body.get("code") != "UNAUTHENTICATED":
        raise RuntimeError(f"Search token on OCR should be 401 (audience), got HTTP {status} {body}")
    print("   PASS search token on OCR -> 401 (audience)")

    # Submit an S3-reference job. The worker accepts the reference synchronously;
    # the OCR service validates the ocr:extract role before accepting it.
    correlation = "corr-01OCRSUBMIT"
    payload = json.dumps(
        {
            "source": {
                "storageUri": "s3://paperless-inbox/integration-smoke.pdf",
                "mimeType": "application/pdf",
            },
            "options": {"languages": ["eng"]},
        }
    ).encode()
    status, _, raw = http(
        f"{proxy}/v1/ocr/jobs",
        method="POST",
        headers={
            "Authorization": f"Bearer {ocr_token}",
            "X-Correlation-ID": correlation,
            "Content-Type": "application/json",
        },
        data=payload,
    )
    if status != 202:
        raise RuntimeError(f"POST /v1/ocr/jobs should be 202, got HTTP {status}: {raw.decode(errors='replace')}")
    job = json.loads(raw.decode("utf-8"))
    job_id = job.get("jobId")
    if not job_id:
        raise RuntimeError(f"OCR job response is missing jobId: {job}")
    print(f"   PASS POST /v1/ocr/jobs (S3 reference) -> 202 jobId={job_id}")

    # The OCR worker service account has ocr:extract but not ocr:job-read, so a
    # read must be forbidden (403) at the service, proving role enforcement.
    status, body = call_gateway(proxy, f"/v1/ocr/jobs/{job_id}", ocr_token, "corr-01OCRREAD")
    if status != 403 or body.get("code") != "FORBIDDEN":
        raise RuntimeError(
            f"GET with ocr:extract-only token should be 403 FORBIDDEN, got HTTP {status} {body}"
        )
    print("   PASS GET /v1/ocr/jobs/{jobId} without ocr:job-read -> 403 FORBIDDEN")

    print("Integration smoke passed: Keycloak -> Kong -> real OCR service.")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (RuntimeError, URLError, TimeoutError, KeyError, json.JSONDecodeError) as error:
        print(f"ERROR: {error}", file=sys.stderr)
        raise SystemExit(1) from error

#!/usr/bin/env python3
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

import jwt
from jwt import InvalidTokenError, PyJWKClient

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
    timeout: int = 20,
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
    status, _, body = http(url, method="POST" if data is not None else "GET", headers=headers, data=data)
    if status >= 400:
        raise RuntimeError(f"HTTP {status} from {url.split('?', 1)[0]}")
    return json.loads(body.decode("utf-8"))


def wait_for(url: str) -> None:
    last_error: Exception | None = None
    for _ in range(60):
        try:
            status, _, _ = http(url)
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


def summarize_token(name: str, token: str, issuer: str, jwks_url: str, audience: str) -> dict:
    header = jwt.get_unverified_header(token)
    unverified = jwt.decode(token, options={"verify_signature": False, "verify_exp": False})
    signing_key = PyJWKClient(jwks_url, timeout=10).get_signing_key_from_jwt(token).key
    claims = jwt.decode(
        token,
        signing_key,
        algorithms=["RS256"],
        audience=audience,
        issuer=issuer,
        options={"require": ["exp", "iat", "iss", "aud"]},
    )
    return {
        "client": name,
        "alg": header.get("alg"),
        "kid": header.get("kid"),
        "iss": claims.get("iss"),
        "aud": claims.get("aud"),
        "azp": claims.get("azp"),
        "lifetime_seconds": claims["exp"] - claims["iat"],
        "roles": (claims.get("resource_access") or {}).get(audience, {}).get("roles", []),
    }


def call_gateway(proxy: str, path: str, token: str | None, correlation: str) -> tuple[int, dict]:
    headers = {"X-Correlation-ID": correlation}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    status, response_headers, body = http(f"{proxy}{path}", headers=headers)
    parsed: dict
    try:
        parsed = json.loads(body.decode("utf-8"))
    except json.JSONDecodeError:
        parsed = {"raw": body.decode("utf-8", errors="replace")}
    parsed["_correlation_header"] = response_headers.get("X-Correlation-ID") or response_headers.get(
        "x-correlation-id"
    )
    return status, parsed


def main() -> int:
    issuer = required_env("KEYCLOAK_ISSUER").rstrip("/")
    issuer_base = optional_env("KEYCLOAK_ISSUER_BASE", "http://localhost:8080").rstrip("/")
    realm = optional_env("KEYCLOAK_REALM", "paperless")
    jwks_url = optional_env(
        "KEYCLOAK_JWKS_URL",
        f"{issuer_base}/realms/{realm}/protocol/openid-connect/certs",
    )
    token_url = optional_env(
        "KEYCLOAK_TOKEN_URL",
        f"{issuer_base}/realms/{realm}/protocol/openid-connect/token",
    )
    discovery_url = optional_env(
        "KEYCLOAK_DISCOVERY_URL",
        f"{issuer_base}/realms/{realm}/.well-known/openid-configuration",
    )
    proxy = optional_env("KONG_PROXY_URL", "http://localhost:8000").rstrip("/")
    admin = optional_env("KONG_ADMIN_URL", "http://localhost:8001").rstrip("/")
    ocr_client = optional_env("KEYCLOAK_OCR_SERVICE_CLIENT_ID", "codeforce-paperless-ocr-worker")
    search_client = optional_env(
        "KEYCLOAK_SEARCH_SERVICE_CLIENT_ID", "codeforce-paperless-search-indexer"
    )
    ocr_secret = required_env("KEYCLOAK_OCR_SERVICE_CLIENT_SECRET")
    search_secret = required_env("KEYCLOAK_SEARCH_SERVICE_CLIENT_SECRET")

    print("1. Waiting for Keycloak discovery and Kong admin...")
    wait_for(discovery_url)
    wait_for(f"{admin}/status")
    discovery = fetch_json(discovery_url)
    if discovery.get("issuer") != issuer:
        raise RuntimeError(
            f"Discovery issuer {discovery.get('issuer')!r} does not match KEYCLOAK_ISSUER {issuer!r}."
        )
    print(f"   PASS discovery issuer={issuer}")

    print("2. Loading Keycloak JWKS into Kong (no realm changes)...")
    jwks = fetch_json(jwks_url)
    yaml_text = render(
        issuer=issuer,
        ocr_url=optional_env("OCR_URL", "http://ocr-stub:8000"),
        search_url=optional_env("SEARCH_URL", "http://search-stub:8000"),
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
    print("   PASS Kong reloaded with realm signing keys")

    print("3. Requesting service tokens from Keycloak...")
    ocr_token = obtain_token(token_url, ocr_client, ocr_secret)
    search_token = obtain_token(token_url, search_client, search_secret)
    try:
        ocr_claims = summarize_token(ocr_client, ocr_token, issuer, jwks_url, "ocr-api")
        search_claims = summarize_token(search_client, search_token, issuer, jwks_url, "search-api")
    except InvalidTokenError as error:
        print(
            "   FAIL local JWT verification. If aud is missing ocr-api/search-api, "
            "that is a Keycloak mapper gap — do not change the realm from this story without approval."
        )
        raise RuntimeError(str(error)) from error
    print(f"   PASS OCR token claims: {json.dumps(ocr_claims, sort_keys=True)}")
    print(f"   PASS Search token claims: {json.dumps(search_claims, sort_keys=True)}")

    print("4. Calling the gateway...")
    status, health = call_gateway(proxy, "/healthz", None, "corr-01HEALTHZ")
    if status != 200 or health.get("status") != "ok":
        raise RuntimeError(f"/healthz failed: HTTP {status} {health}")
    print("   PASS GET /healthz → 200")

    status, body = call_gateway(proxy, "/v1/ocr/jobs", ocr_token, "corr-01OCRTOKEN")
    if status != 200 or body.get("service") != "ocr":
        raise RuntimeError(f"OCR route failed: HTTP {status} {body}")
    if not str(body.get("authorization", "")).startswith("Bearer "):
        raise RuntimeError("Gateway did not forward Authorization to OCR.")
    print("   PASS GET /v1/ocr/jobs with OCR token → 200")

    status, body = call_gateway(
        proxy, "/v1/search/documents?q=invoice", search_token, "corr-01SEARCHTOKEN"
    )
    if status != 200 or body.get("service") != "search":
        raise RuntimeError(f"Search route failed: HTTP {status} {body}")
    print("   PASS GET /v1/search/documents with Search token → 200")

    status, body = call_gateway(proxy, "/v1/ocr/jobs", None, "corr-01NOTOKEN")
    if status != 401 or body.get("code") != "UNAUTHENTICATED":
        raise RuntimeError(f"Missing token should be 401 UNAUTHENTICATED, got HTTP {status} {body}")
    if body.get("_correlation_header") != "corr-01NOTOKEN":
        raise RuntimeError("401 is missing X-Correlation-ID.")
    print("   PASS missing token → 401 UNAUTHENTICATED with correlation id")

    status, body = call_gateway(proxy, "/v1/search/documents?q=invoice", ocr_token, "corr-01WRONGAUD")
    if status != 401 or body.get("code") != "UNAUTHENTICATED":
        raise RuntimeError(f"OCR token on Search should be 401, got HTTP {status} {body}")
    print("   PASS OCR token on Search → 401 (audience)")

    print("Integration smoke passed: Keycloak issues RS256 tokens and Kong accepts them for OCR/Search.")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (RuntimeError, URLError, TimeoutError, InvalidTokenError, KeyError) as error:
        print(f"ERROR: {error}", file=sys.stderr)
        raise SystemExit(1) from error

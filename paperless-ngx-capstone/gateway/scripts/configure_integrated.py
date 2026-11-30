#!/usr/bin/env python3
from __future__ import annotations

import json
import os
import tempfile
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from apply_kong_config import apply
from render_kong_config import render, secrets_from_jwks


def required(name: str, default: str | None = None) -> str:
    value = os.environ.get(name, default or "").strip()
    if not value:
        raise RuntimeError(f"Required environment variable {name} is empty.")
    return value


def fetch_json(url: str) -> dict:
    request = Request(url, headers={"Accept": "application/json"})
    with urlopen(request, timeout=5) as response:
        return json.load(response)


# A cold Keycloak start may need several minutes for Quarkus augmentation and realm import.
def wait_for(url: str, timeout_seconds: int = 300) -> None:
    deadline = time.monotonic() + timeout_seconds
    while time.monotonic() < deadline:
        try:
            with urlopen(url, timeout=3) as response:
                if response.status < 500:
                    return
        except (HTTPError, URLError, TimeoutError, OSError):
            pass
        time.sleep(2)
    raise TimeoutError(f"Timed out waiting for {url.split('?', 1)[0]}.")


def main() -> int:
    issuer = required("KEYCLOAK_ISSUER", "http://localhost:8080/realms/paperless").rstrip("/")
    jwks_url = required(
        "KEYCLOAK_JWKS_URL",
        "http://keycloak:8080/realms/paperless/protocol/openid-connect/certs",
    )
    admin_url = required("KONG_ADMIN_URL", "http://kong:8001").rstrip("/")
    paperless_url = required("PAPERLESS_UPSTREAM_URL", "http://host.docker.internal:8000")
    ocr_url = required("OCR_URL", "http://ocr-service:8000")
    acl_url = required("OCR_ACL_URL", "http://ocr-acl:8080")
    template = Path(__file__).resolve().parent.parent / "kong" / "integrated.yml.template"

    print("Waiting for Keycloak and Kong Admin API...")
    wait_for(jwks_url)
    wait_for(f"{admin_url}/status")
    config = render(
        issuer=issuer,
        ocr_url=ocr_url,
        search_url="http://search-service:8000",
        search_read_timeout=10000,
        jwt_secrets=secrets_from_jwks(fetch_json(jwks_url)),
        template_path=template,
        paperless_url=paperless_url,
        ocr_acl_url=acl_url,
        ui_origin=required("KEYCLOAK_UI_ORIGIN", "http://localhost:5173"),
        prometheus_url=required("PROMETHEUS_URL", "http://prometheus:9090"),
        observability_enabled=os.environ.get("OBSERVABILITY_ENABLED", "false").lower() == "true",
        otel_traces_endpoint=required(
            "OTEL_TRACES_ENDPOINT", "http://otel-collector:4318/v1/traces"
        ),
    )
    with tempfile.NamedTemporaryFile("w", suffix=".yml", encoding="utf-8", delete=False) as handle:
        handle.write(config)
        config_path = Path(handle.name)
    try:
        apply(admin_url, config_path)
    finally:
        config_path.unlink(missing_ok=True)
    print("Integrated Kong routes are ready.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

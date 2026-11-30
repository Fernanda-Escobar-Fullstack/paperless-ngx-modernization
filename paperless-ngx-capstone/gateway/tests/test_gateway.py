from __future__ import annotations

import json
import os
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

import jwt
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

from render_kong_config import render, secrets_from_local_keys

PROXY = os.environ.get("KONG_PROXY_URL", "http://kong:8000").rstrip("/")
ADMIN = os.environ.get("KONG_ADMIN_URL", "http://kong:8001").rstrip("/")
ISSUER = os.environ.get("EXPECTED_ISSUER", "http://localhost:8080/realms/paperless")
TEMPLATE = Path(os.environ.get("KONG_TEMPLATE", "/workspace/kong/kong.yml.template"))
WORKDIR = Path(os.environ.get("GATEWAY_TEST_WORKDIR", "/tmp/gateway-test"))
SEARCH_READ_TIMEOUT = int(os.environ.get("SEARCH_READ_TIMEOUT", "1000"))


def http_json(
    url: str,
    *,
    method: str = "GET",
    headers: dict[str, str] | None = None,
    data: bytes | None = None,
    timeout: int = 15,
) -> tuple[int, dict[str, str], bytes]:
    request = Request(url, data=data, method=method, headers=headers or {})
    try:
        with urlopen(request, timeout=timeout) as response:
            return response.status, dict(response.headers.items()), response.read()
    except HTTPError as error:
        return error.code, dict(error.headers.items()), error.read()


def wait_for_admin() -> None:
    last_error: Exception | None = None
    for _ in range(60):
        try:
            status, _, _ = http_json(f"{ADMIN}/status")
            if status == 200:
                return
        except (URLError, TimeoutError, ConnectionError) as error:
            last_error = error
        time.sleep(1)
    raise RuntimeError("Kong admin API did not become ready.") from last_error


def generate_rsa() -> tuple[object, object]:
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    public_key = private_key.public_key()
    return private_key, public_key


def write_public_pem(public_key, path: Path) -> None:
    pem = public_key.public_bytes(
        serialization.Encoding.PEM,
        serialization.PublicFormat.SubjectPublicKeyInfo,
    )
    path.write_bytes(pem)


def issue_token(
    private_key,
    *,
    kid: str,
    aud: str | list[str],
    iss: str = ISSUER,
    expired: bool = False,
    extra: dict | None = None,
) -> str:
    now = datetime.now(timezone.utc)
    claims = {
        "iss": iss,
        "sub": "service-account-ocr",
        "azp": "codeforce-paperless-ocr-worker",
        "preferred_username": "service-account-codeforce-paperless-ocr-worker",
        "aud": aud,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(seconds=120)).timestamp()),
    }
    audiences = [aud] if isinstance(aud, str) else aud
    if "search-api" in audiences:
        claims["resource_access"] = {
            "search-api": {"roles": ["search:read"]},
        }
    if expired:
        claims["iat"] = int((now - timedelta(seconds=120)).timestamp())
        claims["exp"] = int((now - timedelta(seconds=30)).timestamp())
    if extra:
        claims.update(extra)
    return jwt.encode(claims, private_key, algorithm="RS256", headers={"kid": kid, "typ": "JWT"})


def load_config(yaml_text: str) -> None:
    boundary = "----CodeForceGatewayBoundary"
    payload = (
        f"--{boundary}\r\n"
        'Content-Disposition: form-data; name="config"; filename="kong.yml"\r\n'
        "Content-Type: text/yaml\r\n"
        "\r\n"
        f"{yaml_text}\r\n"
        f"--{boundary}--\r\n"
    ).encode("utf-8")
    status, _, body = http_json(
        f"{ADMIN}/config",
        method="POST",
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
        data=payload,
    )
    if status not in (200, 201):
        raise RuntimeError(
            f"Kong rejected declarative config ({status}): {body.decode('utf-8', errors='replace')}"
        )


@pytest.fixture(scope="session")
def keys():
    WORKDIR.mkdir(parents=True, exist_ok=True)
    current_private, current_public = generate_rsa()
    rotated_private, rotated_public = generate_rsa()
    current_pem = WORKDIR / "current.pem"
    rotated_pem = WORKDIR / "rotated.pem"
    write_public_pem(current_public, current_pem)
    write_public_pem(rotated_public, rotated_pem)
    return {
        "current": {"kid": "test-key-current", "private": current_private, "pem": current_pem},
        "rotated": {"kid": "test-key-rotated", "private": rotated_private, "pem": rotated_pem},
    }


@pytest.fixture(scope="session")
def kong_config(keys):
    wait_for_admin()
    yaml_text = render(
        issuer=ISSUER,
        ocr_url=os.environ.get("OCR_URL", "http://ocr-stub:8000"),
        search_url=os.environ.get("SEARCH_URL", "http://search-stub:8000"),
        search_read_timeout=SEARCH_READ_TIMEOUT,
        jwt_secrets=secrets_from_local_keys(
            [(keys["current"]["kid"], keys["current"]["pem"])]
        ),
        template_path=TEMPLATE,
    )
    load_config(yaml_text)
    # Give the router a moment after /config.
    time.sleep(1)
    return yaml_text


def auth_headers(token: str, correlation: str | None = "corr-01TESTID") -> dict[str, str]:
    headers = {"Authorization": f"Bearer {token}"}
    if correlation is not None:
        headers["X-Correlation-ID"] = correlation
    return headers


def problem_body(raw: bytes) -> dict:
    payload = json.loads(raw.decode("utf-8"))
    assert payload["type"] == "about:blank"
    assert payload["code"]
    assert payload["correlationId"]
    assert payload["status"] >= 400
    return payload


@pytest.mark.usefixtures("kong_config")
def test_healthz_is_unauthenticated() -> None:
    status, _, body = http_json(f"{PROXY}/healthz")
    assert status == 200
    assert json.loads(body)["status"] == "ok"


@pytest.mark.usefixtures("kong_config")
def test_ocr_and_search_routes_with_valid_token(keys) -> None:
    token = issue_token(keys["current"]["private"], kid=keys["current"]["kid"], aud="ocr-api")
    status, headers, body = http_json(
        f"{PROXY}/v1/ocr/jobs",
        headers=auth_headers(token),
    )
    assert status == 200, body
    payload = json.loads(body)
    assert payload["service"] == "ocr"
    assert payload["authorization"].startswith("Bearer ")
    assert payload["correlation_id"] == "corr-01TESTID"
    assert headers.get("X-Correlation-ID") == "corr-01TESTID"

    search_token = issue_token(keys["current"]["private"], kid=keys["current"]["kid"], aud="search-api")
    status, _, body = http_json(
        f"{PROXY}/v1/search/documents?q=invoice",
        headers=auth_headers(search_token),
    )
    assert status == 200, body
    assert json.loads(body)["service"] == "search"


@pytest.mark.usefixtures("kong_config")
def test_rejects_missing_invalid_and_expired_tokens(keys) -> None:
    status, headers, body = http_json(f"{PROXY}/v1/ocr/jobs", headers={"X-Correlation-ID": "corr-01MISSING"})
    payload = problem_body(body)
    assert status == 401
    assert payload["code"] == "UNAUTHENTICATED"
    assert "missing" in payload["detail"].lower()
    assert headers.get("X-Correlation-ID") == "corr-01MISSING"

    status, headers, body = http_json(
        f"{PROXY}/v1/ocr/jobs",
        headers=auth_headers("not-a-jwt"),
    )
    payload = problem_body(body)
    assert status == 401
    assert payload["code"] == "UNAUTHENTICATED"
    assert headers.get("X-Correlation-ID")

    valid = issue_token(keys["current"]["private"], kid=keys["current"]["kid"], aud="ocr-api")
    tampered = valid.rsplit(".", 1)[0] + ".altered-signature"
    status, _, body = http_json(f"{PROXY}/v1/ocr/jobs", headers=auth_headers(tampered))
    payload = problem_body(body)
    assert status == 401
    assert payload["code"] == "UNAUTHENTICATED"
    assert "invalid" in payload["detail"].lower()

    expired = issue_token(
        keys["current"]["private"],
        kid=keys["current"]["kid"],
        aud="ocr-api",
        expired=True,
    )
    status, _, body = http_json(f"{PROXY}/v1/ocr/jobs", headers=auth_headers(expired))
    payload = problem_body(body)
    assert status == 401
    assert payload["code"] == "UNAUTHENTICATED"
    assert "expired" in payload["detail"].lower()


@pytest.mark.usefixtures("kong_config")
def test_rejects_wrong_audience_and_issuer(keys) -> None:
    wrong_aud = issue_token(keys["current"]["private"], kid=keys["current"]["kid"], aud="search-api")
    status, _, body = http_json(f"{PROXY}/v1/ocr/jobs", headers=auth_headers(wrong_aud))
    payload = problem_body(body)
    assert status == 401
    assert payload["code"] == "UNAUTHENTICATED"
    assert "audience" in payload["detail"].lower()

    other_iss = issue_token(
        keys["current"]["private"],
        kid=keys["current"]["kid"],
        aud="ocr-api",
        iss="http://localhost:8080/realms/other",
    )
    status, _, body = http_json(f"{PROXY}/v1/ocr/jobs", headers=auth_headers(other_iss))
    payload = problem_body(body)
    assert status == 401
    assert payload["code"] == "UNAUTHENTICATED"


@pytest.mark.usefixtures("kong_config")
def test_correlation_id_preserved_or_generated(keys) -> None:
    token = issue_token(keys["current"]["private"], kid=keys["current"]["kid"], aud="ocr-api")
    supplied = "abc-correlation-id"
    status, headers, body = http_json(
        f"{PROXY}/v1/ocr/jobs",
        headers=auth_headers(token, supplied),
    )
    assert status == 200
    assert json.loads(body)["correlation_id"] == supplied
    assert headers.get("X-Correlation-ID") == supplied

    status, headers, body = http_json(f"{PROXY}/v1/ocr/jobs", headers=auth_headers(token, None))
    assert status == 200
    generated = json.loads(body)["correlation_id"]
    assert generated
    assert len(generated) >= 8
    assert headers.get("X-Correlation-ID") == generated

    status, _, body = http_json(
        f"{PROXY}/v1/ocr/jobs",
        headers=auth_headers(token, "bad"),
    )
    payload = problem_body(body)
    assert status == 400
    assert payload["code"] == "INVALID_CORRELATION_ID"


@pytest.mark.usefixtures("kong_config")
def test_gateway_errors_use_problem_json(keys) -> None:
    status, headers, body = http_json(
        f"{PROXY}/does-not-exist",
        headers={"X-Correlation-ID": "corr-01NOTFOUND"},
    )
    payload = problem_body(body)
    assert status == 404
    assert payload["code"] == "NOT_FOUND"
    assert headers.get("X-Correlation-ID") == "corr-01NOTFOUND"

    token = issue_token(keys["current"]["private"], kid=keys["current"]["kid"], aud="search-api")
    status, _, body = http_json(
        f"{PROXY}/v1/search/documents?q=invoice&slow=1",
        headers=auth_headers(token),
        timeout=10,
    )
    payload = problem_body(body)
    assert status in (502, 503, 504)
    assert payload["code"] == "SERVICE_UNAVAILABLE"

    status, _, body = http_json(
        f"{PROXY}/v1/search/index/documents/1",
        headers=auth_headers(token),
    )
    payload = problem_body(body)
    assert status == 404
    assert payload["code"] == "NOT_FOUND"


def _render_with_urls(keys, *, search_url: str, ocr_url: str | None = None) -> str:
    return render(
        issuer=ISSUER,
        ocr_url=ocr_url or os.environ.get("OCR_URL", "http://ocr-stub:8000"),
        search_url=search_url,
        search_read_timeout=SEARCH_READ_TIMEOUT,
        jwt_secrets=secrets_from_local_keys(
            [(keys["current"]["kid"], keys["current"]["pem"])]
        ),
        template_path=TEMPLATE,
    )


@pytest.mark.usefixtures("kong_config")
def test_upstream_unavailable_uses_problem_json(keys) -> None:
    # A resolvable host with a closed port produces a deterministic 502
    # (connection refused), which the gateway maps to SERVICE_UNAVAILABLE.
    load_config(_render_with_urls(keys, search_url="http://search-stub:1"))
    time.sleep(1)
    token = issue_token(keys["current"]["private"], kid=keys["current"]["kid"], aud="search-api")
    try:
        status, _, body = http_json(
            f"{PROXY}/v1/search/documents?q=invoice",
            headers=auth_headers(token),
        )
        payload = problem_body(body)
        assert status in (502, 503)
        assert payload["code"] == "SERVICE_UNAVAILABLE"
    finally:
        load_config(_render_with_urls(keys, search_url=os.environ.get("SEARCH_URL", "http://search-stub:8000")))
        time.sleep(1)


@pytest.mark.usefixtures("kong_config")
def test_upstream_dns_failure_uses_problem_json(keys) -> None:
    # DNS error status can vary with Kong's resolver/runtime; the gateway must
    # keep it within the upstream failure contract and classify it consistently.
    load_config(_render_with_urls(keys, search_url="http://search-missing:8000"))
    time.sleep(1)
    token = issue_token(keys["current"]["private"], kid=keys["current"]["kid"], aud="search-api")
    try:
        status, _, body = http_json(
            f"{PROXY}/v1/search/documents?q=invoice",
            headers=auth_headers(token),
        )
        payload = problem_body(body)
        assert status in (502, 503, 504)
        assert payload["code"] == "SERVICE_UNAVAILABLE"
    finally:
        load_config(_render_with_urls(keys, search_url=os.environ.get("SEARCH_URL", "http://search-stub:8000")))
        time.sleep(1)


@pytest.mark.usefixtures("kong_config")
def test_rejects_token_exceeding_maximum_lifetime(keys) -> None:
    token = issue_token(
        keys["current"]["private"],
        kid=keys["current"]["kid"],
        aud="ocr-api",
        extra={"exp": int((datetime.now(timezone.utc) + timedelta(seconds=600)).timestamp())},
    )
    status, _, body = http_json(f"{PROXY}/v1/ocr/jobs", headers=auth_headers(token))
    payload = problem_body(body)
    assert status == 401
    assert payload["code"] == "UNAUTHENTICATED"
    assert "lifetime" in payload["detail"].lower()


@pytest.mark.usefixtures("kong_config")
def test_rejects_token_with_future_iat(keys) -> None:
    token = issue_token(
        keys["current"]["private"],
        kid=keys["current"]["kid"],
        aud="ocr-api",
        extra={"iat": int((datetime.now(timezone.utc) + timedelta(seconds=3600)).timestamp())},
    )
    status, _, body = http_json(f"{PROXY}/v1/ocr/jobs", headers=auth_headers(token))
    payload = problem_body(body)
    assert status == 401
    assert payload["code"] == "UNAUTHENTICATED"
    assert "not yet valid" in payload["detail"].lower()


@pytest.mark.usefixtures("kong_config")
def test_key_rotation_without_stack_restart(keys) -> None:
    rotated_token = issue_token(
        keys["rotated"]["private"],
        kid=keys["rotated"]["kid"],
        aud="ocr-api",
    )
    status, _, body = http_json(f"{PROXY}/v1/ocr/jobs", headers=auth_headers(rotated_token))
    assert status == 401
    assert problem_body(body)["code"] == "UNAUTHENTICATED"

    yaml_text = render(
        issuer=ISSUER,
        ocr_url=os.environ.get("OCR_URL", "http://ocr-stub:8000"),
        search_url=os.environ.get("SEARCH_URL", "http://search-stub:8000"),
        search_read_timeout=SEARCH_READ_TIMEOUT,
        jwt_secrets=secrets_from_local_keys(
            [
                (keys["current"]["kid"], keys["current"]["pem"]),
                (keys["rotated"]["kid"], keys["rotated"]["pem"]),
            ]
        ),
        template_path=TEMPLATE,
    )
    load_config(yaml_text)
    time.sleep(1)

    status, _, body = http_json(f"{PROXY}/v1/ocr/jobs", headers=auth_headers(rotated_token))
    assert status == 200, body
    assert json.loads(body)["service"] == "ocr"

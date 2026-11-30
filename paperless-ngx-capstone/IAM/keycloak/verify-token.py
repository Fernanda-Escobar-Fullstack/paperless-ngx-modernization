#!/usr/bin/env python3
from __future__ import annotations

import json
import os
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit, urlunsplit
from urllib.request import Request, urlopen

import jwt
from jwt import InvalidTokenError, PyJWKClient


def required_env(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise RuntimeError(f"Required environment variable {name} is empty.")
    return value


def fetch_json(url: str, *, data: bytes | None = None) -> dict:
    headers = {"Accept": "application/json"}
    if data is not None:
        headers["Content-Type"] = "application/x-www-form-urlencoded"
    request = Request(url, data=data, headers=headers)
    with urlopen(request, timeout=10) as response:
        return json.load(response)


def wait_for_discovery(url: str) -> dict:
    last_error: Exception | None = None
    for _ in range(60):
        try:
            return fetch_json(url)
        except (HTTPError, URLError, TimeoutError, json.JSONDecodeError) as error:
            last_error = error
            time.sleep(2)
    raise RuntimeError("Keycloak discovery endpoint did not become ready.") from last_error


def internalize_url(url: str, internal_base: str) -> str:
    """Use the Compose hostname for network calls while retaining the URL path."""
    discovered = urlsplit(url)
    internal = urlsplit(internal_base)
    return urlunsplit((internal.scheme, internal.netloc, discovered.path, discovered.query, ""))


def obtain_token(token_endpoint: str, client_id: str, client_secret: str) -> str:
    form = urlencode(
        {
            "grant_type": "client_credentials",
            "client_id": client_id,
            "client_secret": client_secret,
        },
    ).encode()
    try:
        response = fetch_json(token_endpoint, data=form)
    except (HTTPError, URLError, TimeoutError, json.JSONDecodeError) as error:
        # Do not echo the HTTP body or request data: they can contain credentials.
        raise RuntimeError(f"Could not obtain a token for client '{client_id}'.") from error
    token = response.get("access_token")
    if not isinstance(token, str) or not token:
        raise RuntimeError(f"Keycloak returned no access token for '{client_id}'.")
    return token


def tamper_signature(token: str) -> str:
    parts = token.split(".")
    if len(parts) != 3 or not parts[2]:
        raise RuntimeError("Keycloak returned a token with an unexpected JWT format.")
    first = "B" if parts[2][0] == "A" else "A"
    parts[2] = first + parts[2][1:]
    return ".".join(parts)


def validate_client_token(
    *,
    client_id: str,
    client_secret: str,
    expected_roles: tuple[str, ...],
    audience: str,
    expected_issuer: str,
    discovery: dict,
    internal_base: str,
) -> None:
    if discovery.get("issuer") != expected_issuer:
        raise RuntimeError("OIDC discovery issuer does not match the configured expected issuer.")

    token_endpoint = internalize_url(discovery["token_endpoint"], internal_base)
    jwks_uri = internalize_url(discovery["jwks_uri"], internal_base)
    token = obtain_token(token_endpoint, client_id, client_secret)

    signing_key = PyJWKClient(jwks_uri, timeout=10).get_signing_key_from_jwt(token).key
    claims = jwt.decode(
        token,
        signing_key,
        algorithms=["RS256"],
        audience=audience,
        issuer=expected_issuer,
        options={"require": ["exp", "iat", "iss", "aud"]},
    )
    if claims["exp"] <= claims["iat"] or claims["exp"] - claims["iat"] > 300:
        raise RuntimeError(f"Token lifetime for '{client_id}' is outside the expected 300-second limit.")

    client_roles = claims.get("resource_access", {}).get(audience, {}).get("roles", [])
    missing_roles = [role for role in expected_roles if role not in client_roles]
    if missing_roles:
        raise RuntimeError(
            f"Token for '{client_id}' is missing required client roles: {', '.join(missing_roles)}."
        )

    try:
        jwt.decode(
            tamper_signature(token),
            signing_key,
            algorithms=["RS256"],
            audience=audience,
            issuer=expected_issuer,
            options={"require": ["exp", "iat", "iss", "aud"]},
        )
    except InvalidTokenError:
        pass
    else:
        raise RuntimeError(f"JWT verifier accepted a modified signature for '{client_id}'.")

    print(
        f"PASS: {client_id} token has a valid RS256 signature verified against the realm JWKS, "
        f"issuer, {audience} audience, exp, and {', '.join(expected_roles)} role(s); "
        "the verifier rejects a modified signature."
    )


def main() -> int:
    internal_base = required_env("KEYCLOAK_INTERNAL_URL").rstrip("/")
    realm = required_env("KEYCLOAK_REALM")
    expected_issuer = required_env("KEYCLOAK_EXPECTED_ISSUER").rstrip("/")
    discovery_url = f"{internal_base}/realms/{realm}/.well-known/openid-configuration"
    discovery = wait_for_discovery(discovery_url)

    clients = (
        (
            required_env("KEYCLOAK_OCR_SERVICE_CLIENT_ID"),
            required_env("KEYCLOAK_OCR_SERVICE_CLIENT_SECRET"),
            ("ocr:extract",),
            "ocr-api",
        ),
        (
            required_env("KEYCLOAK_ACL_CLIENT_ID"),
            required_env("KEYCLOAK_ACL_CLIENT_SECRET"),
            ("ocr:extract", "ocr:job-read"),
            "ocr-api",
        ),
        (
            required_env("KEYCLOAK_SEARCH_SERVICE_CLIENT_ID"),
            required_env("KEYCLOAK_SEARCH_SERVICE_CLIENT_SECRET"),
            ("search:index-write",),
            "search-api",
        ),
    )

    for client_id, client_secret, roles, audience in clients:
        validate_client_token(
            client_id=client_id,
            client_secret=client_secret,
            expected_roles=roles,
            audience=audience,
            expected_issuer=expected_issuer,
            discovery=discovery,
            internal_base=internal_base,
        )
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (KeyError, InvalidTokenError, RuntimeError, URLError, TimeoutError) as error:
        print(f"ERROR: {error}", file=sys.stderr)
        raise SystemExit(1) from error

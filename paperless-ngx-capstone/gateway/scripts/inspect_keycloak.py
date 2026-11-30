#!/usr/bin/env python3
from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

import jwt
from jwt import InvalidTokenError, PyJWKClient


REQUIRED_DISCOVERY = ("issuer", "jwks_uri", "token_endpoint")
REQUIRED_CLAIMS = ("iss", "sub", "exp", "iat", "azp")
KONG_ALGS = {"RS256", "RS384", "RS512", "HS256", "HS384", "HS512", "ES256"}


def fetch_json(url: str, data: bytes | None = None) -> dict[str, Any]:
    headers = {"Accept": "application/json"}
    if data is not None:
        headers["Content-Type"] = "application/x-www-form-urlencoded"
    request = Request(url, data=data, headers=headers)
    with urlopen(request, timeout=10) as response:
        return json.load(response)


def decode_unverified(token: str) -> dict[str, Any]:
    return jwt.decode(token, options={"verify_signature": False, "verify_exp": False})


def inspect_token(name: str, token: str, discovery: dict[str, Any], jwks: dict[str, Any]) -> dict[str, Any]:
    header = jwt.get_unverified_header(token)
    claims = decode_unverified(token)
    kid = header.get("kid")
    matching = [key for key in jwks.get("keys", []) if key.get("kid") == kid]
    result: dict[str, Any] = {
        "name": name,
        "alg": header.get("alg"),
        "kid": kid,
        "kid_found_in_jwks": bool(matching),
        "iss": claims.get("iss"),
        "iss_matches_discovery": claims.get("iss") == discovery.get("issuer"),
        "aud": claims.get("aud"),
        "azp": claims.get("azp"),
        "sub": claims.get("sub"),
        "preferred_username": claims.get("preferred_username"),
        "resource_access": sorted((claims.get("resource_access") or {}).keys()),
        "lifetime_seconds": None,
        "missing_claims": [claim for claim in REQUIRED_CLAIMS if claim not in claims],
    }
    if isinstance(claims.get("exp"), int) and isinstance(claims.get("iat"), int):
        result["lifetime_seconds"] = claims["exp"] - claims["iat"]
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description="Inspect the existing Keycloak realm (read-only).")
    parser.add_argument("--issuer-base", default="http://localhost:8080")
    parser.add_argument("--realm", default="paperless")
    parser.add_argument("--token", action="append", metavar="NAME=JWT", help="Access token to inspect.")
    args = parser.parse_args()

    discovery_url = f"{args.issuer_base.rstrip('/')}/realms/{args.realm}/.well-known/openid-configuration"
    report: dict[str, Any] = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "discovery_url": discovery_url,
        "live": False,
        "findings": [],
        "gaps": [],
    }

    try:
        discovery = fetch_json(discovery_url)
    except (HTTPError, URLError, TimeoutError, json.JSONDecodeError) as error:
        report["error"] = f"OIDC discovery is unreachable: {error}"
        report["gaps"].append(
            "Live realm metadata could not be read from this session. Use IAM/keycloak/paperless-realm.json and IAM tests, or re-run this script where Keycloak is reachable."
        )
        json.dump(report, sys.stdout, indent=2)
        print()
        return 1

    report["live"] = True
    report["discovery"] = {key: discovery.get(key) for key in REQUIRED_DISCOVERY}
    missing = [key for key in REQUIRED_DISCOVERY if not discovery.get(key)]
    if missing:
        report["gaps"].append(f"Discovery is missing {missing}.")
    else:
        report["findings"].append("Discovery exposes issuer, jwks_uri, and token_endpoint.")

    jwks = fetch_json(discovery["jwks_uri"])
    signing_keys = [
        key
        for key in jwks.get("keys", [])
        if key.get("kty") == "RSA" and key.get("use") in (None, "sig")
    ]
    report["jwks"] = {
        "url": discovery["jwks_uri"],
        "signing_kids": [key.get("kid") for key in signing_keys],
        "algorithms": sorted({key.get("alg", "RS256") for key in signing_keys}),
    }
    if not signing_keys:
        report["gaps"].append("JWKS has no RSA signing key.")
    elif any(key.get("alg", "RS256") not in KONG_ALGS for key in signing_keys):
        report["gaps"].append("A signing algorithm is not accepted by the Kong jwt plugin.")
    else:
        report["findings"].append("JWKS has at least one RS256 signing key with kid.")

    if args.token:
        report["tokens"] = []
        for item in args.token:
            name, token = item.split("=", 1) if "=" in item else ("token", item)
            token_report = inspect_token(name, token, discovery, jwks)
            report["tokens"].append(token_report)
            if token_report["aud"] not in ("ocr-api", "search-api") and (
                not isinstance(token_report["aud"], list)
                or not ({"ocr-api", "search-api"} & set(token_report["aud"]))
            ):
                report["gaps"].append(
                    f"Token '{name}' aud={token_report['aud']!r} does not identify ocr-api or search-api. Gateway audience checks will reject it until an audience mapper is approved."
                )
            try:
                signing_key = PyJWKClient(discovery["jwks_uri"], timeout=10).get_signing_key_from_jwt(token).key
                jwt.decode(
                    token,
                    signing_key,
                    algorithms=["RS256"],
                    issuer=discovery["issuer"],
                    options={"verify_aud": False, "require": ["exp", "iat", "iss"]},
                )
            except InvalidTokenError as error:
                report["gaps"].append(f"Token '{name}' failed local RS256 verification: {error}")

    json.dump(report, sys.stdout, indent=2)
    print()
    return 0 if not report["gaps"] else 2


if __name__ == "__main__":
    raise SystemExit(main())

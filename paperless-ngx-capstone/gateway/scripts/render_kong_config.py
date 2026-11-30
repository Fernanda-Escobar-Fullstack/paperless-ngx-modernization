#!/usr/bin/env python3
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from urllib.parse import urlsplit
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from cryptography.hazmat.primitives.asymmetric.rsa import RSAPublicNumbers
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from jwt.utils import base64url_decode


TEMPLATE_PATH = Path(__file__).resolve().parent.parent / "kong" / "kong.yml.template"


def fetch_json(url: str) -> dict:
    request = Request(url, headers={"Accept": "application/json"})
    with urlopen(request, timeout=10) as response:
        return json.load(response)


def int_from_jwk_b64(value: str) -> int:
    return int.from_bytes(base64url_decode(value.encode("ascii")), "big")


def pem_from_jwk(jwk: dict) -> str:
    modulus = int_from_jwk_b64(jwk["n"])
    exponent = int_from_jwk_b64(jwk["e"])
    public_key = RSAPublicNumbers(exponent, modulus).public_key()
    pem = public_key.public_bytes(Encoding.PEM, PublicFormat.SubjectPublicKeyInfo)
    return pem.decode("ascii")


def pem_from_file(path: Path) -> str:
    text = path.read_text(encoding="ascii")
    if "BEGIN PUBLIC KEY" not in text:
        raise RuntimeError(f"{path} does not contain a SubjectPublicKeyInfo PEM.")
    return text if text.endswith("\n") else text + "\n"


def indent_block(text: str, spaces: int) -> str:
    prefix = " " * spaces
    lines = text.replace("\r\n", "\n").strip("\n").split("\n")
    return "\n".join(prefix + line if line else prefix for line in lines)


def jwt_secret_yaml(kid: str, pem: str) -> str:
    return "\n".join(
        [
            "  - consumer: keycloak-paperless",
            f"    key: {kid}",
            "    algorithm: RS256",
            "    rsa_public_key: |",
            indent_block(pem, 6),
        ]
    )


def secrets_from_jwks(jwks: dict) -> str:
    blocks: list[str] = []
    for jwk in jwks.get("keys", []):
        if jwk.get("kty") != "RSA":
            continue
        if jwk.get("use") not in (None, "sig"):
            continue
        alg = jwk.get("alg", "RS256")
        if alg != "RS256":
            continue
        kid = jwk.get("kid")
        if not kid:
            raise RuntimeError("A JWKS RSA signing key is missing kid.")
        blocks.append(jwt_secret_yaml(kid, pem_from_jwk(jwk)))
    if not blocks:
        raise RuntimeError("JWKS did not contain an active RS256 signing key.")
    return "\n".join(blocks)


def secrets_from_local_keys(keys: list[tuple[str, Path]]) -> str:
    return "\n".join(jwt_secret_yaml(kid, pem_from_file(path)) for kid, path in keys)


def render(
    *,
    issuer: str,
    ocr_url: str,
    search_url: str,
    search_read_timeout: int,
    jwt_secrets: str,
    template_path: Path,
    paperless_url: str = "http://paperless:8000",
    ocr_acl_url: str = "http://ocr-acl:8080",
    ui_origin: str = "http://localhost:5173",
    prometheus_url: str = "http://prometheus:9090",
    observability_enabled: bool = False,
    otel_traces_endpoint: str = "http://otel-collector:4318/v1/traces",
) -> str:
    parsed_origin = urlsplit(ui_origin)
    if (not re.fullmatch(r"https?://[A-Za-z0-9.-]+(?::[0-9]{1,5})?", ui_origin) or
            parsed_origin.scheme not in ("http", "https") or not parsed_origin.hostname or
            parsed_origin.path or parsed_origin.query or parsed_origin.fragment or
            parsed_origin.username or parsed_origin.password):
        raise ValueError("UI origin must be an exact http(s) origin without paths or wildcards.")
    template = template_path.read_text(encoding="utf-8")
    otel_plugin_config = ""
    if observability_enabled:
        if not otel_traces_endpoint.startswith(("http://", "https://")):
            raise ValueError("OTEL traces endpoint must use HTTP(S).")
        otel_plugin_config = (
            "  - name: opentelemetry\n"
            "    config:\n"
            f"      traces_endpoint: {otel_traces_endpoint}\n"
            "      resource_attributes:\n"
            "        service.name: kong\n"
            "        service.namespace: codeforce-paperless\n"
        )
    replacements = {
        "{{EXPECTED_ISSUER}}": issuer,
        "{{OCR_URL}}": ocr_url,
        "{{SEARCH_URL}}": search_url,
        "{{SEARCH_READ_TIMEOUT}}": str(search_read_timeout),
        "{{JWT_SECRETS}}": jwt_secrets,
        "{{PAPERLESS_URL}}": paperless_url,
        "{{OCR_ACL_URL}}": ocr_acl_url,
        "{{UI_ORIGIN}}": ui_origin,
        "{{PROMETHEUS_URL}}": prometheus_url,
        "{{OTEL_PLUGIN_CONFIG}}": otel_plugin_config,
    }
    rendered = template
    for placeholder, value in replacements.items():
        rendered = rendered.replace(placeholder, value)
    if "{{" in rendered:
        raise RuntimeError("Template still contains unresolved placeholders.")
    return rendered


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Render Kong declarative configuration.")
    parser.add_argument("--issuer", required=True, help="Exact expected JWT iss claim.")
    parser.add_argument("--ocr-url", default="http://ocr-stub:8000")
    parser.add_argument("--search-url", default="http://search-stub:8000")
    parser.add_argument("--search-read-timeout", type=int, default=10000)
    parser.add_argument("--jwks-url", help="Keycloak JWKS URL (read-only).")
    parser.add_argument(
        "--public-key",
        action="append",
        metavar="KID=PATH",
        help="Local RS256 public key. Repeatable. Example: test-key-1=./tests/keys/public.pem",
    )
    parser.add_argument("--template", type=Path, default=TEMPLATE_PATH)
    parser.add_argument("--output", type=Path, required=True)
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    if bool(args.jwks_url) == bool(args.public_key):
        print("ERROR: provide exactly one of --jwks-url or --public-key.", file=sys.stderr)
        return 1

    if args.jwks_url:
        try:
            jwks = fetch_json(args.jwks_url)
        except (HTTPError, URLError, TimeoutError, json.JSONDecodeError) as error:
            print(f"ERROR: could not read JWKS: {error}", file=sys.stderr)
            return 1
        jwt_secrets = secrets_from_jwks(jwks)
    else:
        pairs: list[tuple[str, Path]] = []
        for item in args.public_key:
            if "=" not in item:
                print("ERROR: --public-key must be KID=PATH.", file=sys.stderr)
                return 1
            kid, path_text = item.split("=", 1)
            pairs.append((kid, Path(path_text)))
        jwt_secrets = secrets_from_local_keys(pairs)

    rendered = render(
        issuer=args.issuer.rstrip("/"),
        ocr_url=args.ocr_url,
        search_url=args.search_url,
        search_read_timeout=args.search_read_timeout,
        jwt_secrets=jwt_secrets,
        template_path=args.template,
    )
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(rendered, encoding="utf-8")
    print(f"Wrote {args.output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

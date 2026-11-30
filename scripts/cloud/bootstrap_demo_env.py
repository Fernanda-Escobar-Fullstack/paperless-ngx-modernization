#!/usr/bin/env python3
"""Create independent, random credentials for a fresh Cloud demo checkout.

This script only reads committed .env.example templates. It refuses to overwrite
existing .env files and never prints generated secret values.
"""

from __future__ import annotations

import secrets
import os
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]


def new_secret() -> str:
    return secrets.token_urlsafe(48)


def write_environment(template_name: str, destination_name: str, values: dict[str, str]) -> None:
    template = ROOT / template_name
    destination = ROOT / destination_name
    if not template.is_file():
        raise FileNotFoundError(f"Missing environment template: {template_name}")
    if destination.exists():
        raise FileExistsError(
            f"Refusing to overwrite {destination_name}; existing credentials may be in use."
        )

    lines = template.read_text(encoding="utf-8").splitlines()
    remaining = dict(values)
    output: list[str] = []
    for line in lines:
        key, separator, _ = line.partition("=")
        if separator and key in remaining:
            output.append(f"{key}={remaining.pop(key)}")
        else:
            output.append(line)

    if remaining:
        missing = ", ".join(sorted(remaining))
        raise ValueError(f"Template {template_name} is missing required keys: {missing}")

    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text("\n".join(output) + "\n", encoding="utf-8")
    os.chmod(destination, 0o600)


def validate_environment(template_name: str, destination_name: str, values: dict[str, str]) -> None:
    template = ROOT / template_name
    destination = ROOT / destination_name
    if not template.is_file():
        raise FileNotFoundError(f"Missing environment template: {template_name}")
    if destination.exists():
        raise FileExistsError(
            f"Refusing to overwrite {destination_name}; existing credentials may be in use."
        )

    available = {
        key
        for line in template.read_text(encoding="utf-8").splitlines()
        for key, separator, _ in [line.partition("=")]
        if separator
    }
    missing = set(values) - available
    if missing:
        raise ValueError(
            f"Template {template_name} is missing required keys: {', '.join(sorted(missing))}"
        )


def main() -> None:
    os.umask(0o077)
    provisioner_secret = new_secret()
    acl_client_secret = new_secret()
    ocr_client_secret = new_secret()
    search_client_secret = new_secret()
    monolith_ocr_key = new_secret()

    environments = [
        (
            ".env.example",
            ".env",
            {
                "PAPERLESS_SECRET_KEY": new_secret(),
                "OCR_ACL_MONOLITH_API_KEY": monolith_ocr_key,
                "SEARCH_ACL_STATE_STORE_PASSWORD": new_secret(),
                "SEARCH_ELASTIC_PASSWORD": new_secret(),
                "CODEFORCES_UI_ORIGIN": "http://localhost:5173",
            },
        ),
        (
            "IAM/.env.example",
            "IAM/.env",
            {
                "KEYCLOAK_DB_PASSWORD": new_secret(),
                "KEYCLOAK_ADMIN_PASSWORD": new_secret(),
                "KEYCLOAK_PERMANENT_ADMIN_PASSWORD": new_secret(),
                "KEYCLOAK_OCR_SERVICE_CLIENT_SECRET": ocr_client_secret,
                "KEYCLOAK_SEARCH_SERVICE_CLIENT_SECRET": search_client_secret,
                "KEYCLOAK_ACL_CLIENT_SECRET": acl_client_secret,
                "KEYCLOAK_USER_PROVISIONER_CLIENT_SECRET": provisioner_secret,
                "KEYCLOAK_PORT": "8080",
                "KEYCLOAK_ISSUER_BASE": "http://localhost:8080",
                "KEYCLOAK_ISSUER": "http://localhost:8080/realms/paperless",
                "KEYCLOAK_UI_ORIGIN": "http://localhost:5173",
            },
        ),
        (
            "ACL/Search/.env.example",
            "ACL/Search/.env",
            {"KEYCLOAK_USER_PROVISIONER_CLIENT_SECRET": provisioner_secret},
        ),
        (
            "ACL/OCR/.env.example",
            "ACL/OCR/.env",
            {
                "KEYCLOAK_ACL_CLIENT_SECRET": acl_client_secret,
                "OCR_ACL_MONOLITH_API_KEY": monolith_ocr_key,
            },
        ),
        (
            "services/ocr/.env.example",
            "services/ocr/.env",
            {
                "OCR_INTERNAL_KEY": new_secret(),
                "KEYCLOAK_ISSUER": "http://localhost:8080/realms/paperless",
                "KEYCLOAK_AUDIENCE": "ocr-api",
                "KEYCLOAK_METADATA_URL": (
                    "http://keycloak:8080/realms/paperless/.well-known/openid-configuration"
                ),
                "KEYCLOAK_ALLOW_HTTP_METADATA": "true",
            },
        ),
    ]

    for template_name, destination_name, values in environments:
        validate_environment(template_name, destination_name, values)
    for template_name, destination_name, values in environments:
        write_environment(template_name, destination_name, values)

    print("Created independent Cloud demo environment files with random credentials.")
    print("Secret values were not displayed. Keep these .env files private and back them up securely.")


if __name__ == "__main__":
    main()

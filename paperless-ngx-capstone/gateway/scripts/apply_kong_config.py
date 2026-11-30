#!/usr/bin/env python3
from __future__ import annotations

import argparse
import sys
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


def apply(admin_url: str, config_path: Path) -> None:
    yaml_text = config_path.read_text(encoding="utf-8")
    boundary = "----CodeForceGatewayBoundary"
    payload = (
        f"--{boundary}\r\n"
        'Content-Disposition: form-data; name="config"; filename="kong.yml"\r\n'
        "Content-Type: text/yaml\r\n"
        "\r\n"
        f"{yaml_text}\r\n"
        f"--{boundary}--\r\n"
    ).encode("utf-8")
    request = Request(
        f"{admin_url.rstrip('/')}/config",
        data=payload,
        method="POST",
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
    )
    try:
        with urlopen(request, timeout=15) as response:
            print(f"Kong accepted config ({response.status})")
    except HTTPError as error:
        body = error.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"Kong rejected config ({error.code}): {body}") from error


def main() -> int:
    parser = argparse.ArgumentParser(description="Reload Kong DB-less configuration.")
    parser.add_argument("--admin-url", default="http://localhost:8001")
    parser.add_argument("--config", type=Path, required=True)
    args = parser.parse_args()
    try:
        apply(args.admin_url, args.config)
    except (RuntimeError, URLError, TimeoutError) as error:
        print(f"ERROR: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

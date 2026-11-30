"""End-to-end smoke test: Paperless parser boundary -> OCR ACL -> real OCR.

The ACL is expected to authenticate against Keycloak with its own service
account (client_credentials). A successful OCR call therefore proves three
things at once: the ACL obtained a valid token, the token carries the
``ocr-api`` audience and the required roles, and the OCR service accepted it.

Dependencies: Python standard library only.
"""

from __future__ import annotations

import hashlib
import json
import os
import sys
import time
import urllib.error
import urllib.request
import uuid

BASE_URL = os.environ.get("OCR_ACL_BASE_URL", "http://localhost:8082").rstrip("/")
SAMPLE_PDF = os.environ.get("OCR_ACL_SAMPLE_PDF", "/documents/sample.pdf")

failures: list[str] = []


def check(name: str, condition: bool, detail: str = "") -> None:
    if condition:
        print(f"PASS: {name}")
    else:
        print(f"FAIL: {name}{' - ' + detail if detail else ''}")
        failures.append(name)


def multipart(
    fields: dict[str, str],
    file_field: tuple[str, str, str, bytes],
) -> tuple[bytes, str]:
    boundary = f"----acl-smoke-{uuid.uuid4().hex}"
    parts: list[bytes] = []
    for key, value in fields.items():
        parts.append(f"--{boundary}\r\n".encode())
        parts.append(f'Content-Disposition: form-data; name="{key}"\r\n\r\n'.encode())
        parts.append(value.encode())
        parts.append(b"\r\n")
    name, filename, mime, content = file_field
    parts.append(f"--{boundary}\r\n".encode())
    parts.append(
        f'Content-Disposition: form-data; name="{name}"; filename="{filename}"\r\n'.encode()
    )
    parts.append(f"Content-Type: {mime}\r\n\r\n".encode())
    parts.append(content)
    parts.append(b"\r\n")
    parts.append(f"--{boundary}--\r\n".encode())
    return b"".join(parts), boundary


def request(method: str, path: str, body: bytes | None = None, headers: dict[str, str] | None = None):
    request_headers = dict(headers or {})
    if path.startswith("/internal/ocr/"):
        internal_key = os.environ.get("OCR_ACL_MONOLITH_API_KEY")
        if not internal_key:
            raise RuntimeError("Set OCR_ACL_MONOLITH_API_KEY to run internal ACL smoke checks.")
        request_headers["X-Internal-Key"] = internal_key
    req = urllib.request.Request(BASE_URL + path, data=body, method=method, headers=request_headers)
    try:
        with urllib.request.urlopen(req, timeout=240) as response:
            return response.status, response.headers, response.read()
    except urllib.error.HTTPError as error:
        return error.code, error.headers, error.read()


def parse_document(pdf: bytes, filename: str, mime: str, produce_archive: bool, correlation_id: str):
    body, boundary = multipart(
        {
            "context": json.dumps({"mailRuleId": 42}),
            "produceArchive": "true" if produce_archive else "false",
        },
        ("file", filename, mime, pdf),
    )
    headers = {
        "Content-Type": f"multipart/form-data; boundary={boundary}",
        "Content-Length": str(len(body)),
        "X-Correlation-ID": correlation_id,
    }
    return request("POST", "/internal/ocr/parse", body, headers)


def wait_until_ready() -> None:
    last = ""
    for _ in range(60):
        try:
            status, _, _ = request("GET", "/healthz")
            if status == 200:
                return
            last = f"HTTP {status}"
        except (urllib.error.URLError, OSError) as error:
            last = str(error)
        time.sleep(2)
    raise SystemExit(f"ACL did not become ready: {last}")


def main() -> int:
    wait_until_ready()
    with open(SAMPLE_PDF, "rb") as handle:
        pdf = handle.read()

    # The default path: archive requested, correlated through every hop.
    correlation_id = str(uuid.uuid4())
    status, headers, body = parse_document(pdf, "sample.pdf", "application/pdf", True, correlation_id)
    check("ACL accepted a PDF and returned 200", status == 200, f"HTTP {status}: {body[:200]!r}")
    if status != 200:
        print_summary()
        return 1

    result = json.loads(body)
    check("Correlation ID is preserved end to end",
          headers.get("X-Correlation-ID") == correlation_id and result.get("requestId") == correlation_id,
          f"header={headers.get('X-Correlation-ID')} body={result.get('requestId')}")
    check("OCR text is translated into the parser result", isinstance(result.get("text"), str))
    check("PDF page count is reported", isinstance(result.get("pageCount"), int) and result["pageCount"] >= 1,
          f"pageCount={result.get('pageCount')}")
    check("Archive reference is returned", isinstance(result.get("archivePath"), str))
    check("Archive checksum is returned", isinstance(result.get("archiveSha256"), str))

    archive_path = result.get("archivePath")
    if isinstance(archive_path, str):
        archive_status, _, archive = request("GET", archive_path)
        digest = hashlib.sha256(archive).hexdigest()
        check("Archive is retrievable from the ACL", archive_status == 200, f"HTTP {archive_status}")
        check("Archive checksum matches the OCR result", digest == result.get("archiveSha256"))

    # produce_archive=false must not fabricate an artifact.
    status, _, body = parse_document(pdf, "sample.pdf", "application/pdf", False, str(uuid.uuid4()))
    check("ACL accepted a parser request without an archive", status == 200, f"HTTP {status}")
    if status == 200:
        no_archive = json.loads(body)
        check("No archive is returned when produce_archive=false",
              no_archive.get("archivePath") is None and no_archive.get("archiveSha256") is None)

    # Contract rejection happens before any OCR call.
    status, _, _ = parse_document(b"not a document", "sample.bin", "application/octet-stream", True, str(uuid.uuid4()))
    check("Unsupported media type is rejected with 422", status == 422, f"HTTP {status}")

    print_summary()
    return 1 if failures else 0


def print_summary() -> None:
    if failures:
        print(f"\n{len(failures)} check(s) failed.")
    else:
        print("\nAll OCR ACL integration checks passed.")


if __name__ == "__main__":
    sys.exit(main())

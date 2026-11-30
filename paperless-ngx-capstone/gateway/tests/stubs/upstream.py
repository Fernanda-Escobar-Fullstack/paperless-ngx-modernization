#!/usr/bin/env python3
"""Minimal OCR/Search stand-in that echoes gateway headers. Not a real service."""
from __future__ import annotations

import json
import os
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


SERVICE = os.environ.get("SERVICE_NAME", "upstream")
PORT = int(os.environ.get("PORT", "8000"))


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: object) -> None:
        sys_stderr = os.environ.get("UPSTREAM_VERBOSE")
        if sys_stderr:
            super().log_message(format, *args)

    def _read_body(self) -> bytes:
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0:
            return b""
        return self.rfile.read(length)

    def _write(self, status: int, payload: dict, extra_headers: dict[str, str] | None = None) -> None:
        body = json.dumps(payload).encode("utf-8")
        correlation = self.headers.get("X-Correlation-ID", "")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        if correlation:
            self.send_header("X-Correlation-ID", correlation)
        if extra_headers:
            for name, value in extra_headers.items():
                self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:  # noqa: N802
        if "slow=1" in self.path:
            time.sleep(float(os.environ.get("SLOW_SECONDS", "3")))
        authorization = self.headers.get("Authorization", "")
        self._write(
            200,
            {
                "service": SERVICE,
                "path": self.path.split("?", 1)[0],
                "method": "GET",
                "authorization": authorization,
                "correlation_id": self.headers.get("X-Correlation-ID"),
            },
        )

    def do_POST(self) -> None:  # noqa: N802
        self._read_body()
        self._write(
            200,
            {
                "service": SERVICE,
                "path": self.path.split("?", 1)[0],
                "method": "POST",
                "authorization": self.headers.get("Authorization", ""),
                "correlation_id": self.headers.get("X-Correlation-ID"),
            },
        )


def main() -> None:
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    server.serve_forever()


if __name__ == "__main__":
    main()

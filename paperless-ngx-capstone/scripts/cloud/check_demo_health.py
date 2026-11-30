#!/usr/bin/env python3
"""Check the Cloud demo Compose services and public health endpoints."""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
from datetime import datetime, timezone
from time import perf_counter
from urllib.error import HTTPError, URLError
from urllib.request import urlopen


REQUIRED_SERVICES = (
    "webserver",
    "keycloak",
    "kong",
    "ocr-service",
    "ocr-control",
    "ocr-worker",
    "ocr-acl",
    "redis",
    "search-acl-db",
    "search-acl",
    "search-elasticsearch",
    "search-service",
)


def emit(check: str, status: str, duration_ms: float, **details: object) -> None:
    print(
        json.dumps(
            {
                "timestamp": datetime.now(timezone.utc).isoformat(),
                "check": check,
                "status": status,
                "duration_ms": round(duration_ms, 2),
                **details,
            },
            separators=(",", ":"),
        ),
        flush=True,
    )


def compose_command(registry: bool) -> list[str]:
    command = ["docker", "compose"]
    if registry:
        command.extend(
            [
                "--env-file",
                ".env",
                "--env-file",
                ".env.images",
                "-f",
                "docker-compose.yml",
                "-f",
                "docker-compose.override.yml",
                "-f",
                "docker-compose.registry.yml",
            ]
        )
    return command


def parse_compose_containers(output: str) -> list[dict[str, object]]:
    try:
        parsed = json.loads(output)
    except json.JSONDecodeError:
        parsed = [json.loads(line) for line in output.splitlines() if line.strip()]
    if isinstance(parsed, dict):
        return [parsed]
    if isinstance(parsed, list):
        return [container for container in parsed if isinstance(container, dict)]
    return []


def check_compose_services(command: list[str]) -> bool:
    started = perf_counter()
    result = subprocess.run(
        [*command, "ps", "--all", "--format", "json"],
        check=False,
        capture_output=True,
        text=True,
        timeout=30,
    )
    duration = (perf_counter() - started) * 1000
    if result.returncode != 0:
        emit("compose", "error", duration, reason="compose_ps_failed")
        return False

    try:
        containers = parse_compose_containers(result.stdout)
    except json.JSONDecodeError:
        emit("compose", "error", duration, reason="invalid_compose_json")
        return False

    by_service: dict[str, list[dict[str, object]]] = {}
    for container in containers:
        service = str(container.get("Service", container.get("service", "")))
        by_service.setdefault(service, []).append(container)

    all_healthy = True
    for service in REQUIRED_SERVICES:
        instances = by_service.get(service, [])
        if not instances:
            emit(f"compose:{service}", "missing", 0, instances=0)
            all_healthy = False
            continue

        instance_results: list[str] = []
        for container in instances:
            state = str(container.get("State", container.get("state", "unknown"))).lower()
            health_value = container.get("Health", container.get("health"))
            health = "" if health_value in (None, "") else str(health_value).lower()
            if state != "running":
                instance_results.append(state)
            elif health and health != "healthy":
                instance_results.append(health)
            else:
                instance_results.append("healthy" if health == "healthy" else "running")

        ok = all(value in {"healthy", "running"} for value in instance_results)
        emit(
            f"compose:{service}",
            "ok" if ok else "error",
            0,
            instances=len(instances),
            states=instance_results,
        )
        all_healthy = all_healthy and ok
    return all_healthy


def check_http(name: str, url: str, expected: set[int], timeout: float) -> bool:
    started = perf_counter()
    status_code: int | None = None
    try:
        with urlopen(url, timeout=timeout) as response:
            status_code = response.status
    except HTTPError as error:
        status_code = error.code
    except (URLError, TimeoutError, OSError):
        pass

    duration = (perf_counter() - started) * 1000
    ok = status_code in expected
    emit(
        name,
        "ok" if ok else "error",
        duration,
        status_code=status_code,
        expected_status=sorted(expected),
    )
    return ok


def check_search_readiness(command: list[str]) -> bool:
    started = perf_counter()
    result = subprocess.run(
        [
            *command,
            "exec",
            "-T",
            "search-service",
            "node",
            "-e",
            "fetch('http://127.0.0.1:8000/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))",
        ],
        check=False,
        capture_output=True,
        text=True,
        timeout=20,
    )
    duration = (perf_counter() - started) * 1000
    ok = result.returncode == 0
    emit("search:readiness", "ok" if ok else "error", duration)
    return ok


def run_checks(args: argparse.Namespace) -> bool:
    command = compose_command(args.registry)
    checks = [
        check_compose_services(command),
        check_http("kong:health", args.kong_url, {200}, args.timeout),
        check_http("keycloak:discovery", args.keycloak_url, {200}, args.timeout),
        check_http("ocr:readiness", args.ocr_url, {200}, args.timeout),
        check_search_readiness(command),
    ]
    return all(checks)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--registry", action="store_true", help="Use the registry Compose overlay and .env.images.")
    parser.add_argument("--attempts", type=int, default=18, help="Health-check rounds before failing (default: 18).")
    parser.add_argument("--interval", type=float, default=10, help="Seconds between rounds (default: 10).")
    parser.add_argument("--timeout", type=float, default=5, help="HTTP probe timeout in seconds (default: 5).")
    parser.add_argument("--kong-url", default="http://127.0.0.1:8085/healthz")
    parser.add_argument("--keycloak-url", default="http://127.0.0.1:8080/realms/paperless/.well-known/openid-configuration")
    parser.add_argument("--ocr-url", default="http://127.0.0.1:8003/health/ready")
    args = parser.parse_args()

    if args.attempts < 1 or args.interval < 0 or args.timeout <= 0:
        parser.error("attempts must be positive, interval non-negative, and timeout positive")

    for attempt in range(1, args.attempts + 1):
        emit("health_round", "checking", 0, attempt=attempt, total_attempts=args.attempts)
        if run_checks(args):
            emit("overall", "healthy", 0, attempt=attempt)
            return 0
        if attempt < args.attempts:
            time.sleep(args.interval)

    emit("overall", "unhealthy", 0, attempts=args.attempts)
    return 1


if __name__ == "__main__":
    sys.exit(main())

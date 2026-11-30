#!/usr/bin/env python3
"""Create a minimal Cloud demo source bundle without local credentials or data."""

from __future__ import annotations

import os
import tarfile
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
LEGACY_COMPOSE = (
    ROOT.parent
    / "paperless-ngx-legacy"
    / "docker"
    / "compose"
    / "docker-compose.postgres-tika.yml"
)
INCLUDE_TREES = (
    "ACL",
    "IAM",
    "gateway",
    "services",
    "docs/api/contracts",
    "docs/deployment",
    "scripts/cloud",
)
INCLUDE_FILES = (
    "docker-compose.yml",
    "docker-compose.override.yml",
    "docker-compose.registry.yml",
    ".env.example",
    ".env.images.example",
)
SAFE_ENV_EXAMPLES = {".env.example", ".env.images.example"}
SKIP_DIRS = {
    ".git",
    ".pytest_cache",
    ".venv",
    "node_modules",
    "__pycache__",
    "bin",
    "obj",
    "dist",
    "coverage",
}


def skip_path(path: Path) -> bool:
    if any(part in SKIP_DIRS for part in path.parts):
        return True
    if path.name == ".env":
        return True
    if path.name.startswith(".env.") and path.name not in SAFE_ENV_EXAMPLES:
        return True
    return path.is_symlink()


def add_tree(archive: tarfile.TarFile, relative: str) -> None:
    source = ROOT / relative
    if not source.exists():
        raise FileNotFoundError(f"Required source path is missing: {source}")
    for path in sorted(source.rglob("*")):
        if skip_path(path):
            continue
        if path.is_file():
            archive.add(path, arcname=Path("paperless-ngx") / path.relative_to(ROOT))


def main() -> None:
    if not LEGACY_COMPOSE.is_file():
        raise FileNotFoundError(f"Required Paperless Compose file is missing: {LEGACY_COMPOSE}")

    output = ROOT / ".runtime" / "cloud-demo-source.tar.gz"
    output.parent.mkdir(parents=True, exist_ok=True)
    with tarfile.open(output, "w:gz") as archive:
        for relative in INCLUDE_TREES:
            add_tree(archive, relative)
        for relative in INCLUDE_FILES:
            source = ROOT / relative
            if not source.is_file():
                raise FileNotFoundError(f"Required source file is missing: {source}")
            archive.add(source, arcname=Path("paperless-ngx") / relative)

        archive.add(
            LEGACY_COMPOSE,
            arcname=Path("paperless-ngx-legacy/docker/compose/docker-compose.postgres-tika.yml"),
        )
        empty_env = tarfile.TarInfo(
            "paperless-ngx-legacy/docker/compose/docker-compose.env"
        )
        empty_env.mode = 0o600
        empty_env.size = 0
        archive.addfile(empty_env)

    with tarfile.open(output, "r:gz") as archive:
        names = archive.getnames()
        unsafe = [
            name
            for name in names
            if Path(name).name == ".env"
            or (
                Path(name).name.startswith(".env.")
                and Path(name).name not in SAFE_ENV_EXAMPLES
            )
            or "/.git/" in name
            or "/node_modules/" in name
        ]
        required = {
            "paperless-ngx/docker-compose.yml",
            "paperless-ngx/docker-compose.override.yml",
            "paperless-ngx/docker-compose.registry.yml",
            "paperless-ngx/.env.example",
            "paperless-ngx/.env.images.example",
            "paperless-ngx-legacy/docker/compose/docker-compose.postgres-tika.yml",
        }
        if unsafe or not required.issubset(names):
            output.unlink(missing_ok=True)
            raise ValueError("Cloud bundle safety check failed; refusing to use this archive.")

    os.chmod(output, 0o600)
    print(f"Created credential-free Cloud demo bundle: {output} ({output.stat().st_size} bytes)")


if __name__ == "__main__":
    main()

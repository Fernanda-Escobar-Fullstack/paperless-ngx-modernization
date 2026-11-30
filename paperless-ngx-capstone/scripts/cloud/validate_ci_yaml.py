#!/usr/bin/env python3
"""Validate the repository GitLab CI YAML and local include references."""

from pathlib import Path

import yaml


ROOT = Path(__file__).resolve().parents[2]
CI_DIRECTORY = ROOT / ".gitlab" / "ci"


class GitLabYamlLoader(yaml.SafeLoader):
    """Accept GitLab's custom YAML tags while validating file syntax."""


GitLabYamlLoader.add_constructor(
    "!reference",
    lambda loader, node: loader.construct_sequence(node),
)


def main() -> int:
    pipeline_files = [ROOT / ".gitlab-ci.yml", *sorted(CI_DIRECTORY.glob("*.yml"))]
    parsed: dict[Path, object] = {}
    for path in pipeline_files:
        if not path.is_file():
            raise FileNotFoundError(f"Required CI configuration is missing: {path.relative_to(ROOT)}")
        parsed[path] = yaml.load(
            path.read_text(encoding="utf-8"),
            Loader=GitLabYamlLoader,
        )
        if not isinstance(parsed[path], dict):
            raise ValueError(f"Expected a YAML mapping in {path.relative_to(ROOT)}")

    root_config = parsed[ROOT / ".gitlab-ci.yml"]
    assert isinstance(root_config, dict)
    for entry in root_config.get("include", []):
        if not isinstance(entry, dict) or "local" not in entry:
            continue
        include_path = ROOT / str(entry["local"])
        if not include_path.is_file():
            raise FileNotFoundError(f"Local CI include does not exist: {entry['local']}")

    print(f"Validated YAML syntax and local includes for {len(pipeline_files)} GitLab CI files.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

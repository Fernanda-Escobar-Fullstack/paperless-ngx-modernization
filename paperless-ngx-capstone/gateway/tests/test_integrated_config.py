from __future__ import annotations

import re
from pathlib import Path


def test_integrated_config_routes_search_through_kong_with_search_audience() -> None:
    repo_gateway = Path(__file__).resolve().parents[1]
    template = repo_gateway / "kong" / "integrated.yml.template"
    rendered = template.read_text(encoding="utf-8")
    configurator = (repo_gateway / "scripts" / "configure_integrated.py").read_text(
        encoding="utf-8",
    )

    search_service = re.search(
        r"(?ms)^  - name: search\n(.*?)(?=^  - name: gateway-health\n)",
        rendered,
    )

    assert search_service is not None
    assert "search: search-api" in rendered
    assert 'search_url="http://search-service:8000"' in configurator
    assert "url: {{SEARCH_URL}}" in search_service.group(1)
    assert "paths: [/v1/search/documents]" in search_service.group(1)
    assert "methods: [GET, OPTIONS]" in search_service.group(1)
    assert "- name: jwt" in search_service.group(1)


def test_integrated_config_exposes_prometheus_read_only_through_kong() -> None:
    repo_gateway = Path(__file__).resolve().parents[1]
    template = (repo_gateway / "kong" / "integrated.yml.template").read_text(
        encoding="utf-8",
    )

    monitoring_service = re.search(
        r"(?ms)^  - name: monitoring\n(.*?)(?=^  - name: gateway-health\n)",
        template,
    )

    assert monitoring_service is not None
    assert "monitoring: monitoring-api" in template
    assert "monitoring: monitoring:read" in template
    assert "paths: [/api/observability]" in monitoring_service.group(1)
    assert "strip_path: true" in monitoring_service.group(1)
    assert "methods: [GET, OPTIONS]" in monitoring_service.group(1)
    assert "- name: jwt" in monitoring_service.group(1)

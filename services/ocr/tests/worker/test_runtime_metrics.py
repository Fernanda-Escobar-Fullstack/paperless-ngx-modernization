"""US-29: runtime gauges expose aggregate state without sensitive labels."""

from prometheus_client import CollectorRegistry, generate_latest

from worker import control


def test_runtime_collector_reports_backlog_and_ready_worker(monkeypatch):
    monkeypatch.setattr(
        control,
        "count_jobs_by_status",
        lambda: {"queued": 3, "processing": 2, "succeeded": 7, "failed": 1, "cancelled": 1},
    )
    monkeypatch.setattr(control.celery.control, "ping", lambda timeout: [{"worker": {"ok": "pong"}}])
    registry = CollectorRegistry()
    registry.register(control.OcrRuntimeCollector())

    output = generate_latest(registry).decode()

    assert "ocr_jobs_backlog 5.0" in output
    assert "ocr_worker_ready 1.0" in output
    assert "document" not in output
    assert "token" not in output


def test_runtime_collector_degrades_to_safe_zeroes(monkeypatch):
    def unavailable():
        raise RuntimeError("redis unavailable")

    monkeypatch.setattr(control, "count_jobs_by_status", unavailable)
    monkeypatch.setattr(control.celery.control, "ping", lambda timeout: [])
    registry = CollectorRegistry()
    registry.register(control.OcrRuntimeCollector())

    output = generate_latest(registry).decode()

    assert "ocr_jobs_backlog 0.0" in output
    assert "ocr_worker_ready 0.0" in output

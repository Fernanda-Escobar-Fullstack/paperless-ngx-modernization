"""US-08.6: isolated OCR successes and failures (no Redis or OCR binaries)."""

import logging
import subprocess
import threading

import pytest

from worker import engine, tasks
from worker.engine import ProcessingError


JOB_ID = "11111111-1111-4111-8111-111111111111"


def example_job():
    return {
        "jobId": JOB_ID,
        "correlationId": "test-correlation-123",
        "documentId": 17,
        "status": "queued",
        "attempts": 0,
        "createdAt": "2026-01-01T00:00:00Z",
        "source": {"kind": "upload", "mimeType": "application/pdf"},
        "options": {
            "mode": "skip", "outputType": "pdfa", "languages": ["spa", "eng"],
            "clean": "none", "deskew": False, "rotatePages": False,
            "produceArchive": True,
        },
    }


def test_engine_processes_pdf_successfully_with_mocked_ocr(monkeypatch, tmp_path):
    """Exercise the real OCR command builder with simulated external tools."""
    job = example_job()
    (tmp_path / "input").write_bytes(b"%PDF-1.4\nexample")
    commands = []
    monkeypatch.setattr(engine, "job_directory", lambda job_id: tmp_path)
    monkeypatch.setattr(engine, "count_pages", lambda path: 1)
    monkeypatch.setattr(engine, "extract_pdf_text", lambda path:
                        "Hola mundo" if path.name == "output.pdf" else "")

    def fake_ocr(command, timeout=engine.TIMEOUT):
        commands.append(command)
        (tmp_path / "output.pdf").write_bytes(b"%PDF-1.4\nocr result")
        return subprocess.CompletedProcess(command, 0, b"", b"")

    monkeypatch.setattr(engine, "run", fake_ocr)
    result = engine.run_ocr(job)

    assert result["text"] == "Hola mundo"
    assert result["pageCount"] == 1
    assert result["artifact"]["mimeType"] == "application/pdf"
    assert result["artifact"]["sizeBytes"] > 0
    assert "--language" in commands[0]
    assert "spa+eng" in commands[0]
    assert not (tmp_path / "input").exists()


def test_engine_rejects_encrypted_pdf_without_exposing_private_stderr(monkeypatch, tmp_path):
    job = example_job()
    (tmp_path / "input").write_bytes(b"%PDF-1.4\nexample")
    monkeypatch.setattr(engine, "job_directory", lambda job_id: tmp_path)
    monkeypatch.setattr(engine, "extract_pdf_text", lambda path: "")

    def fake_ocr(command, timeout=engine.TIMEOUT):
        return subprocess.CompletedProcess(command, 1, b"", b"password for secret.pdf")

    monkeypatch.setattr(engine, "run", fake_ocr)
    with pytest.raises(ProcessingError) as raised:
        engine.run_ocr(job)

    assert raised.value.code == "OCR_ENCRYPTED_DOCUMENT"
    assert "secret.pdf" not in str(raised.value)


class FakeLock:
    def acquire(self, blocking=False):
        return True

    def release(self):
        pass


class FakeRedis:
    def lock(self, *args, **kwargs):
        return FakeLock()

    def delete(self, key):
        pass


class FakeThread:
    def join(self, timeout=None):
        pass


def prepare_task(monkeypatch, job, completed):
    monkeypatch.setattr(tasks, "connection", lambda: FakeRedis())
    monkeypatch.setattr(tasks, "load_job", lambda job_id: job)
    monkeypatch.setattr(tasks, "save_job", lambda current: "saved")
    monkeypatch.setattr(tasks, "save_completed_job",
                        lambda current, result: completed.append(result) or True)
    monkeypatch.setattr(tasks, "_remove_job_files", lambda job_id, keep_artifact=False: None)
    monkeypatch.setattr(tasks, "_start_lock_heartbeat",
                        lambda lock, job_id, correlation_id, lease_lost:
                        (threading.Event(), FakeThread()))


class RecordingMetric:
    def __init__(self):
        self.increments = []
        self.observations = []

    def labels(self, **labels):
        self.increments.append(("labels", labels))
        return self

    def inc(self):
        self.increments.append(("inc", None))

    def observe(self, value):
        self.observations.append(value)


def test_worker_stores_successful_result_and_logs_completion(monkeypatch, caplog):
    job = example_job()
    completed = []
    prepare_task(monkeypatch, job, completed)
    outcomes = RecordingMetric()
    duration = RecordingMetric()
    queue_wait = RecordingMetric()
    monkeypatch.setattr(tasks, "OCR_JOBS", outcomes)
    monkeypatch.setattr(tasks, "OCR_JOB_DURATION", duration)
    monkeypatch.setattr(tasks, "OCR_QUEUE_WAIT_DURATION", queue_wait)
    monkeypatch.setattr(tasks, "run_ocr", lambda current: {
        "text": "Hola mundo", "pageCount": 1, "averageConfidence": None,
        "artifact": None, "warnings": [],
    })

    with caplog.at_level(logging.INFO, logger="ocr.worker"):
        tasks.process_document.run(JOB_ID)

    assert job["status"] == "succeeded"
    assert job["attempts"] == 1
    assert completed[0]["text"] == "Hola mundo"
    assert any(record.message == "OCR_JOB_STARTED" for record in caplog.records)
    assert any(record.message == "OCR_JOB_COMPLETED"
               and record.correlation_id == job["correlationId"]
               for record in caplog.records)
    assert ("labels", {"status": "succeeded"}) in outcomes.increments
    assert ("inc", None) in outcomes.increments
    assert len(duration.observations) == 1
    assert len(queue_wait.observations) == 1


def test_worker_records_processing_failure_without_publishing_result(monkeypatch, caplog):
    job = example_job()
    completed = []
    prepare_task(monkeypatch, job, completed)
    outcomes = RecordingMetric()
    duration = RecordingMetric()
    queue_wait = RecordingMetric()
    monkeypatch.setattr(tasks, "OCR_JOBS", outcomes)
    monkeypatch.setattr(tasks, "OCR_JOB_DURATION", duration)
    monkeypatch.setattr(tasks, "OCR_QUEUE_WAIT_DURATION", queue_wait)

    def fail_ocr(current):
        raise ProcessingError("OCR_UNREADABLE_DOCUMENT", "The document could not be read.")

    monkeypatch.setattr(tasks, "run_ocr", fail_ocr)
    with caplog.at_level(logging.ERROR, logger="ocr.worker"):
        tasks.process_document.run(JOB_ID)

    assert job["status"] == "failed"
    assert job["failure"]["code"] == "OCR_UNREADABLE_DOCUMENT"
    assert completed == []
    assert any(record.message == "OCR_JOB_FAILED"
               and record.error_code == "OCR_UNREADABLE_DOCUMENT"
               and record.correlation_id == job["correlationId"]
               for record in caplog.records)
    assert ("labels", {"status": "failed"}) in outcomes.increments
    assert ("inc", None) in outcomes.increments
    assert len(duration.observations) == 1
    assert len(queue_wait.observations) == 1

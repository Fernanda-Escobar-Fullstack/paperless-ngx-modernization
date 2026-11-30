"""No infrastructure required: verify the actual OCR log format and safety."""
import json
import logging

from worker.logging_config import (
    OcrLogFormatter, bind_log_context, error_location, reset_log_context,
    set_log_context,
)


def make_record(message, **extras):
    return logging.makeLogRecord({"name": "ocr.worker", "levelno": logging.INFO,
                                  "levelname": "INFO", "msg": message,
                                  "pathname": "/app/worker/tasks.py", "lineno": 42,
                                  **extras})


def test_human_logs_include_context_and_source():
    token = bind_log_context(job_id="job-123", correlation_id="corr-456", document_id=55)
    try:
        set_log_context(stage="run_ocr", attempt=2)
        text = OcrLogFormatter("human", "ocr-worker").format(make_record("OCR_JOB_STARTED"))
        assert "OCR_JOB_STARTED" in text
        assert "job_id=job-123" in text
        assert "correlation_id=corr-456" in text
        assert "document_id=55" in text
        assert "stage=run_ocr" in text
        assert "attempt=2" in text
        assert "source=worker/tasks.py:42" in text
    finally:
        reset_log_context(token)


def test_json_logs_are_structured_and_do_not_copy_unapproved_fields():
    token = bind_log_context(correlation_id="corr-456")
    try:
        record = make_record("OCR_JOB_FAILED", error_code="OCR_ENGINE_ERROR",
                             password="must-not-appear", original_filename="private.pdf")
        entry = json.loads(OcrLogFormatter("json", "ocr-worker").format(record))
        assert entry["correlation_id"] == "corr-456"
        assert entry["error_code"] == "OCR_ENGINE_ERROR"
        assert entry["source"] == "worker/tasks.py:42"
        assert "password" not in entry and "original_filename" not in entry
        assert "must-not-appear" not in json.dumps(entry)
    finally:
        reset_log_context(token)


def test_context_is_restored_between_jobs():
    token = bind_log_context(job_id="job-1")
    reset_log_context(token)
    entry = json.loads(OcrLogFormatter("json").format(make_record("NEXT_JOB")))
    assert "job_id" not in entry


def test_error_location_points_to_worker_source_without_third_party_path():
    def fail():
        raise RuntimeError("secret diagnostic")

    try:
        fail()
    except RuntimeError as error:
        # This test function is outside worker/, so no internal source is invented.
        assert error_location(error) == {}


def test_error_location_finds_actual_application_source():
    from pathlib import Path
    from worker import logging_config
    source = Path(logging_config.__file__).resolve().parent / "engine.py"
    try:
        exec(compile("raise ValueError('private message')", str(source), "exec"))
    except ValueError as error:
        assert error_location(error) == {"error_file": "worker/engine.py", "error_line": 1}

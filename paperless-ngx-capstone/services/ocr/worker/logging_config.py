"""Simple, safe OCR logs for Docker: readable text or structured JSON.

Only known metadata fields are logged. Document content, original filenames,
credentials and raw tool error output are deliberately excluded.
"""

import json
import logging
import os
import sys
import traceback
from contextvars import ContextVar
from datetime import datetime, timezone
from pathlib import Path


_LOG_CONTEXT = ContextVar("ocr_log_context", default={})
_FIELDS = (
    "job_id", "correlation_id", "document_id", "stage", "attempt",
    "error_code", "error_reason", "error_type", "error_file", "error_line",
    "exit_code", "page_count", "delay_seconds", "component", "http_status",
)


def bind_log_context(**values):
    """Start one job's logging context; return a token to restore it later."""
    return _LOG_CONTEXT.set({**_LOG_CONTEXT.get(), **values})


def set_log_context(**values):
    """Change the current stage or attempt without changing the job ID."""
    _LOG_CONTEXT.set({**_LOG_CONTEXT.get(), **values})


def reset_log_context(token):
    _LOG_CONTEXT.reset(token)


def error_location(error):
    """Return the last application source line, not a third-party traceback."""
    application_folder = Path(__file__).resolve().parent
    frames = traceback.extract_tb(error.__traceback__)
    for frame in reversed(frames):
        try:
            filename = Path(frame.filename).resolve().relative_to(application_folder)
        except ValueError:
            continue
        return {"error_file": "worker/" + filename.as_posix(), "error_line": frame.lineno}
    return {}


class OcrLogFormatter(logging.Formatter):
    def __init__(self, output_format="human", service="ocr"):
        super().__init__()
        self.output_format = output_format
        self.service = service

    def format(self, record):
        created = datetime.fromtimestamp(record.created, timezone.utc)
        timestamp = created.isoformat(timespec="milliseconds").replace("+00:00", "Z")
        filename = Path(record.pathname).as_posix()
        if "/worker/" in filename:
            filename = "worker/" + filename.rsplit("/worker/", 1)[1]
        else:
            filename = Path(filename).name
        entry = {
            "time": timestamp,
            "level": record.levelname,
            "service": self.service,
            "event": record.getMessage(),
            "source": f"{filename}:{record.lineno}",
        }
        context = _LOG_CONTEXT.get()
        for field in _FIELDS:
            value = getattr(record, field, context.get(field))
            if value is not None and value != "":
                entry[field] = value

        if self.output_format == "json":
            return json.dumps(entry, ensure_ascii=False, separators=(",", ":"))
        # Single-line, predictable output; no raw exception tracebacks or PDF content.
        ordered = ["time", "level", "service", "event"]
        parts = [str(entry[field]) for field in ordered]
        parts += [f"{key}={entry[key]}" for key in _FIELDS if key in entry]
        parts.append(f"source={entry['source']}")
        return " | ".join(parts)


def configure_logging():
    """Read configuration from environment; print to Docker's stdout."""
    output_format = os.getenv("OCR_LOG_FORMAT", "human").lower()
    if output_format not in ("human", "json"):
        raise ValueError("OCR_LOG_FORMAT must be 'human' or 'json'.")
    level_name = os.getenv("OCR_LOG_LEVEL", "INFO").upper()
    if level_name not in ("DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"):
        raise ValueError("OCR_LOG_LEVEL must be DEBUG, INFO, WARNING, ERROR or CRITICAL.")

    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(OcrLogFormatter(output_format, os.getenv("OCR_LOG_SERVICE", "ocr")))
    root = logging.getLogger()
    for previous in root.handlers[:]:
        root.removeHandler(previous)
        previous.close()
    root.addHandler(handler)
    root.setLevel(getattr(logging, level_name))
    # Celery's routine task announcements are noise during an OCR diagnosis.
    logging.getLogger("celery").setLevel(logging.WARNING)

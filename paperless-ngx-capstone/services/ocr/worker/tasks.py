
import logging
import os
import shutil
import threading
import time
from opentelemetry import trace
from datetime import datetime, timezone

from celery import Celery, signals
from celery.exceptions import Reject, Retry

from worker.engine import (
    CANCELLATION_CHECK,
    ProcessingCancelled,
    ProcessingError,
    ProcessingLeaseLost,
    run_ocr,
)
from worker.logging_config import (
    bind_log_context, configure_logging, error_location, reset_log_context,
    set_log_context,
)
from worker.metrics import OCR_JOB_DURATION, OCR_JOB_RETRIES, OCR_JOBS, OCR_QUEUE_WAIT_DURATION
from worker.storage import (
    BROKER_URL,
    connection,
    job_directory,
    load_job,
    save_completed_job,
    save_job,
)

logger = logging.getLogger("ocr.worker")
app = Celery("ocr", broker=BROKER_URL)


@signals.setup_logging.connect
def setup_celery_logging(**_kwargs):
    """Use the same log format in the Celery worker and the control API."""
    configure_logging()


MAX_RETRIES = int(os.environ.get("OCR_TASK_MAX_RETRIES", "2"))
RETRY_BASE_SECONDS = int(os.environ.get("OCR_TASK_RETRY_BASE_SECONDS", "5"))
RETRY_MAX_SECONDS = int(os.environ.get("OCR_TASK_RETRY_MAX_SECONDS", "60"))
LOCK_TTL_SECONDS = 600
LOCK_RETRY_DELAY_SECONDS = 5
LOCK_RETRY_LEASE_SECONDS = 4

if MAX_RETRIES < 0 or RETRY_BASE_SECONDS < 1 or RETRY_MAX_SECONDS < RETRY_BASE_SECONDS:
    raise ValueError("OCR task retry settings are invalid.")

app.conf.update(
    task_serializer="json",
    accept_content=["json"],
    worker_prefetch_multiplier=1,
    task_acks_late=True,
    task_reject_on_worker_lost=True,
    worker_hijack_root_logger=False,
    # Unhandled infrastructure failures must be redelivered. OCR failures are
    # caught below and persisted as terminal or retrying job states.
    task_acks_on_failure_or_timeout=False,
)


def utc_now():
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _failure(error, retryable):
    if isinstance(error, ProcessingError):
        return {"code": error.code, "message": str(error), "retryable": retryable}
    return {
        "code": "OCR_ENGINE_ERROR",
        "message": "OCR processing failed.",
        "retryable": retryable,
    }


def _check_processing_state(client, job_id, lease_lost):
    if lease_lost.is_set():
        raise ProcessingLeaseLost()
    return bool(client.exists(f"ocr:cancel:{job_id}"))


def _remove_job_files(job_id, keep_artifact=False):
    folder = job_directory(job_id)
    (folder / "input").unlink(missing_ok=True)
    if not keep_artifact:
        shutil.rmtree(folder, ignore_errors=True)
        return
    try:
        folder.rmdir()
    except OSError:
        pass


def _reschedule_while_locked(client, job_id):
    """Keep a redelivery alive until the current worker releases its lease."""
    job = load_job(job_id)
    if job is None or job.get("status") in ("succeeded", "failed", "cancelled"):
        return

    schedule_key = f"ocr:reschedule:{job_id}"
    if not client.set(schedule_key, "1", nx=True, ex=LOCK_RETRY_LEASE_SECONDS):
        return
    try:
        app.send_task(
            "ocr.process_document",
            args=[job_id],
            task_id=job_id,
            countdown=LOCK_RETRY_DELAY_SECONDS,
            headers={"X-Correlation-ID": job.get("correlationId", "")},
        )
    except Exception as error:
        client.delete(schedule_key)
        logger.error(
            "OCR_LOCK_RESCHEDULE_FAILED",
            extra={"job_id": job_id, "correlation_id": job.get("correlationId", ""),
                   "error_type": type(error).__name__, **error_location(error)},
        )
        raise Reject("OCR duplicate delivery could not be rescheduled", requeue=True) from error


def _start_lock_heartbeat(lock, job_id, correlation_id, lease_lost):
    stop = threading.Event()

    def keep_alive():
        while not stop.wait(30):
            try:
                if not lock.extend(LOCK_TTL_SECONDS, replace_ttl=True):
                    lease_lost.set()
                    logger.error("OCR_LOCK_LEASE_LOST", extra={
                        "job_id": job_id, "correlation_id": correlation_id,
                    })
                    return
            except Exception as error:
                lease_lost.set()
                logger.warning(
                    "OCR_LOCK_RENEW_FAILED",
                    extra={"job_id": job_id, "correlation_id": correlation_id,
                           "error_type": type(error).__name__, **error_location(error)},
                )
                return

    thread = threading.Thread(target=keep_alive, name=f"ocr-lock-{job_id[:8]}", daemon=True)
    thread.start()
    return stop, thread


@app.task(bind=True, name="ocr.process_document")
def process_document(task, job_id):
    client = connection()
    lock = client.lock(f"ocr:running:{job_id}", timeout=LOCK_TTL_SECONDS,
                       blocking_timeout=0, thread_local=False)
    if not lock.acquire(blocking=False):
        _reschedule_while_locked(client, job_id)
        return

    lease_lost = threading.Event()
    correlation_id = ""
    heartbeat_stop = None
    heartbeat_thread = None
    log_token = None
    try:
        job = load_job(job_id)
        if job is None:
            return
        correlation_id = job.get("correlationId", "")
        if correlation_id and len(correlation_id) <= 128 and correlation_id.isascii() and all(
            char.isalnum() or char in "._:-" for char in correlation_id
        ):
            trace.get_current_span().set_attribute("correlation.id", correlation_id)
        log_token = bind_log_context(
            job_id=job_id, correlation_id=correlation_id,
            document_id=job.get("documentId"), stage="queue",
        )
        heartbeat_stop, heartbeat_thread = _start_lock_heartbeat(
            lock, job_id, correlation_id, lease_lost
        )
        if job["status"] in ("succeeded", "failed", "cancelled"):
            if job["status"] == "cancelled":
                client.delete(f"ocr:result:{job_id}")
                _remove_job_files(job_id)
            elif job["status"] == "failed":
                _remove_job_files(job_id)
            else:
                _remove_job_files(job_id, keep_artifact=True)
            return

        if job.get("attempts", 0) == 0:
            created_at = datetime.fromisoformat(job["createdAt"].replace("Z", "+00:00"))
            OCR_QUEUE_WAIT_DURATION.observe(max(0, (datetime.now(timezone.utc) - created_at).total_seconds()))
        job["status"] = "processing"
        job["attempts"] += 1
        job["startedAt"] = utc_now()
        if save_job(job) == "cancelled":
            client.delete(f"ocr:result:{job_id}")
            _remove_job_files(job_id)
            return

        set_log_context(stage="processing", attempt=job["attempts"])
        logger.info("OCR_JOB_STARTED")
        cancellation_token = CANCELLATION_CHECK.set(
            lambda: _check_processing_state(client, job_id, lease_lost)
        )
        job_started_at = time.monotonic()
        try:
            outcome = run_ocr(job)
            if lease_lost.is_set():
                raise ProcessingLeaseLost()
        except ProcessingCancelled:
            if lease_lost.is_set():
                return
            job = load_job(job_id) or job
            job["status"] = "cancelled"
            job["finishedAt"] = job.get("finishedAt") or utc_now()
            save_job(job)
            client.delete(f"ocr:result:{job_id}")
            _remove_job_files(job_id)
            logger.info("OCR_JOB_CANCELLED", extra={
                "job_id": job_id, "correlation_id": correlation_id,
            })
            return
        except ProcessingLeaseLost:
            logger.warning("OCR_JOB_LEASE_LOST", extra={
                "job_id": job_id, "correlation_id": correlation_id,
            })
            return
        except ProcessingError as error:
            if lease_lost.is_set():
                return
            retries = task.request.retries
            if error.retryable and retries < MAX_RETRIES:
                delay = min(RETRY_BASE_SECONDS * (2 ** retries), RETRY_MAX_SECONDS)
                job["status"] = "queued"
                job.pop("finishedAt", None)
                job["failure"] = _failure(error, retryable=True)
                (job_directory(job_id) / "output.pdf").unlink(missing_ok=True)
                if save_job(job) == "cancelled":
                    _remove_job_files(job_id)
                    return
                logger.warning(
                    "OCR_JOB_RETRY_SCHEDULED",
                    extra={"job_id": job_id, "correlation_id": correlation_id,
                           "attempt": job["attempts"], "delay_seconds": delay,
                           "error_code": error.code, "error_reason": str(error),
                           **error_location(error)},
                )
                OCR_JOB_RETRIES.inc()
                try:
                    task.retry(exc=error, countdown=delay, max_retries=MAX_RETRIES)
                except Retry:
                    raise
                except Exception as retry_error:
                    logger.error(
                        "OCR_RETRY_DISPATCH_FAILED",
                        extra={"job_id": job_id, "correlation_id": correlation_id,
                               "error_type": type(retry_error).__name__,
                               **error_location(retry_error)},
                    )
                    raise Reject("OCR retry could not be published", requeue=True) from retry_error
                raise AssertionError("Celery retry returned without raising Retry.")

            job["status"] = "failed"
            job["finishedAt"] = utc_now()
            job["failure"] = _failure(error, retryable=error.retryable)
            logger.error(
                "OCR_JOB_FAILED",
                extra={"job_id": job_id, "correlation_id": correlation_id,
                       "attempt": job["attempts"], "error_code": error.code,
                       "error_reason": str(error), "error_type": type(error).__name__,
                       **error_location(error)},
            )
            OCR_JOBS.labels(status="failed").inc()
            OCR_JOB_DURATION.observe(time.monotonic() - job_started_at)
        except Exception as error:
            if lease_lost.is_set():
                return
            job["status"] = "failed"
            job["finishedAt"] = utc_now()
            job["failure"] = _failure(error, retryable=False)
            logger.error(
                "OCR_JOB_FAILED",
                extra={"job_id": job_id, "correlation_id": correlation_id,
                       "attempt": job["attempts"], "error_code": "OCR_ENGINE_ERROR",
                       "error_reason": "Unexpected OCR exception",
                       "error_type": type(error).__name__,
                       **error_location(error)},
            )
            OCR_JOBS.labels(status="failed").inc()
            OCR_JOB_DURATION.observe(time.monotonic() - job_started_at)
        finally:
            CANCELLATION_CHECK.reset(cancellation_token)

        if job["status"] == "processing":
            completed_at = utc_now()
            result = {
                "jobId": job_id,
                "documentId": job.get("documentId"),
                "clientReference": job.get("clientReference"),
                "text": outcome["text"],
                "pageCount": outcome["pageCount"],
                "averageConfidence": outcome["averageConfidence"],
                "artifact": outcome["artifact"],
                "warnings": outcome["warnings"],
                "completedAt": completed_at,
            }
            job["status"] = "succeeded"
            job["finishedAt"] = completed_at
            if not save_completed_job(job, result):
                current = load_job(job_id)
                job = current or {**job, "status": "cancelled"}
                client.delete(f"ocr:result:{job_id}")
                _remove_job_files(job_id)
                return
            _remove_job_files(job_id, keep_artifact=bool(outcome["artifact"]))
            set_log_context(stage="completed")
            logger.info(
                "OCR_JOB_COMPLETED",
                extra={"job_id": job_id, "correlation_id": correlation_id,
                       "attempt": job["attempts"], "page_count": outcome["pageCount"]},
            )
            OCR_JOBS.labels(status="succeeded").inc()
            OCR_JOB_DURATION.observe(time.monotonic() - job_started_at)
            return

        if save_job(job) == "cancelled":
            client.delete(f"ocr:result:{job_id}")
        _remove_job_files(job_id)
    finally:
        if log_token is not None:
            reset_log_context(log_token)
        if heartbeat_stop is not None:
            heartbeat_stop.set()
        if heartbeat_thread is not None:
            heartbeat_thread.join(timeout=2)
        try:
            lock.release()
        except Exception:
            pass

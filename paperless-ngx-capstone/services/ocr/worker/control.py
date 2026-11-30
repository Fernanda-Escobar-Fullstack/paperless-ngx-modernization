import base64
import hashlib
import hmac
import json
import logging
import os
import shutil
import tempfile
import uuid
from datetime import datetime, timezone
from urllib.parse import urlsplit

from celery import Celery
from fastapi import FastAPI, File, Form, Header, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response
from prometheus_client import CONTENT_TYPE_LATEST, CollectorRegistry, generate_latest, multiprocess
from prometheus_client.core import GaugeMetricFamily
from opentelemetry import trace
from redis import Redis

from worker.authorization import job_is_visible
from worker.logging_config import configure_logging, error_location
from worker.metrics import HTTP_DURATION, HTTP_REQUESTS, OCR_JOBS, OCR_JOBS_SUBMITTED
from worker.storage import (
    BROKER_URL,
    DATA_DIRECTORY,
    IDEMPOTENCY_TTL,
    cancel_job,
    count_jobs_by_status,
    connection,
    delete_job,
    job_directory,
    list_jobs,
    load_job,
    save_job,
)

configure_logging()
logger = logging.getLogger("ocr.control")
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)


@app.middleware("http")
async def observe_http_requests(request: Request, call_next):
    correlation_id = request.headers.get("X-Correlation-ID", "")
    if len(correlation_id) <= 128 and correlation_id and correlation_id.isascii() and all(
        char.isalnum() or char in "._:-" for char in correlation_id
    ):
        trace.get_current_span().set_attribute("correlation.id", correlation_id)
    if request.url.path == "/metrics" or request.url.path.startswith("/internal/health"):
        return await call_next(request)
    started = datetime.now(timezone.utc)
    response = await call_next(request)
    route = getattr(request.scope.get("route"), "path", "/unmatched")
    labels = (request.method, route, str(response.status_code))
    HTTP_REQUESTS.labels(*labels).inc()
    HTTP_DURATION.labels(*labels).observe((datetime.now(timezone.utc) - started).total_seconds())
    return response


@app.get("/metrics", include_in_schema=False)
def metrics():
    registry = CollectorRegistry()
    multiprocess.MultiProcessCollector(registry)
    registry.register(OcrRuntimeCollector())
    return Response(generate_latest(registry), media_type=CONTENT_TYPE_LATEST)


class OcrRuntimeCollector:
    """Collect current queue and worker state with only bounded, content-free labels."""

    def collect(self):
        try:
            counts = count_jobs_by_status()
        except Exception:
            counts = {"queued": 0, "processing": 0}
        backlog = GaugeMetricFamily(
            "ocr_jobs_backlog",
            "OCR jobs currently queued or processing.",
        )
        backlog.add_metric([], counts.get("queued", 0) + counts.get("processing", 0))
        yield backlog

        ready = GaugeMetricFamily(
            "ocr_worker_ready",
            "Whether at least one OCR worker answers a Celery ping.",
        )
        try:
            workers_ready = 1 if celery.control.ping(timeout=1.0) else 0
        except Exception:
            workers_ready = 0
        ready.add_metric([], workers_ready)
        yield ready


celery = Celery("ocr", broker=BROKER_URL)
ALLOWED_MIME_TYPES = {
    "application/pdf", "image/jpeg", "image/png", "image/tiff", "image/webp",
    "image/bmp", "image/gif",
}
MAX_FILE_BYTES = 50 * 1024 * 1024
IDEMPOTENCY_PENDING_TTL_SECONDS = 900


def problem(status, code, detail):
    raise HTTPException(status_code=status, detail={"code": code, "detail": detail})


@app.exception_handler(HTTPException)
def http_error(_request, error):
    detail = error.detail if isinstance(error.detail, dict) else {
        "code": "INVALID_REQUEST", "detail": "The request is invalid."
    }
    logger.warning("OCR_INTERNAL_REQUEST_REJECTED", extra={
        "stage": "request", "http_status": error.status_code,
        "error_code": detail.get("code"), "error_reason": detail.get("detail"),
    })
    return JSONResponse(status_code=error.status_code, content=detail)


def require_internal_key(request: Request):
    expected = os.environ.get("OCR_INTERNAL_KEY", "")
    supplied = request.headers.get("X-Internal-Key", "")
    if len(expected) < 24 or not hmac.compare_digest(expected, supplied):
        problem(403, "FORBIDDEN", "Internal access is not allowed.")


def now_utc():
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def read_caller(encoded: str, is_admin: str):
    try:
        caller = base64.b64decode(encoded, validate=True).decode("utf-8")
    except (ValueError, UnicodeError):
        problem(400, "INVALID_REQUEST", "The caller is invalid.")
    if not caller:
        problem(400, "INVALID_REQUEST", "The caller is invalid.")
    return caller, is_admin == "true"


def visible_job(job_id, caller, is_admin):
    try:
        uuid.UUID(job_id)
    except ValueError:
        problem(404, "NOT_FOUND", "The job was not found.")
    job = load_job(job_id)
    if not job_is_visible(job, caller, is_admin):
        problem(404, "NOT_FOUND", "The job was not found.")
    return job


@app.post("/internal/jobs", status_code=202)
def submit_job(request: Request, metadata: str = Form(...), file: UploadFile | None = File(None)):
    require_internal_key(request)
    try:
        command = json.loads(metadata)
        caller = command["callerId"]
        source = command["source"]
        options = command["options"]
        correlation = command["correlationId"]
        if not isinstance(caller, str) or not caller or not isinstance(correlation, str) or not correlation:
            raise ValueError("Missing caller or correlation")
    except (ValueError, KeyError, TypeError):
        problem(400, "INVALID_REQUEST", "The submission data is invalid.")

    job_id = str(uuid.uuid4())
    folder = job_directory(job_id)
    folder.mkdir(parents=True, mode=0o700, exist_ok=False)
    file_path = folder / "input"
    redis_client = connection()
    lock_key = None
    owns_claim = False
    job_persisted = False
    try:
        if source.get("kind") == "upload":
            if file is None or source.get("mimeType") not in ALLOWED_MIME_TYPES:
                problem(415, "UNSUPPORTED_MEDIA_TYPE", "The file type is not supported.")
            digest = hashlib.sha256()
            size = 0
            with file_path.open("xb") as target:
                while chunk := file.file.read(65536):
                    size += len(chunk)
                    if size > MAX_FILE_BYTES:
                        problem(413, "PAYLOAD_TOO_LARGE", "The file exceeds 50 MiB.")
                    digest.update(chunk)
                    target.write(chunk)
            if not size or size != source.get("sizeBytes"):
                problem(422, "VALIDATION_ERROR", "The file length is invalid.")
            source_hash = digest.hexdigest()
        elif source.get("kind") == "reference":
            if file is not None:
                problem(422, "VALIDATION_ERROR", "A reference cannot contain an upload.")
            parsed = urlsplit(source.get("storageUri") or "")
            if parsed.scheme != "s3" or not parsed.netloc or not parsed.path.strip("/"):
                problem(422, "VALIDATION_ERROR", "A valid s3 storage URI is required.")
            source_hash = source["storageUri"] + "|" + str(source.get("mimeType"))
        else:
            problem(422, "VALIDATION_ERROR", "The document source is invalid.")

        fingerprint = hashlib.sha256(json.dumps({
            "sourceHash": source_hash,
            "sourceKind": source["kind"],
            "options": options,
            "documentId": command.get("documentId"),
            "clientReference": command.get("clientReference")
        }, sort_keys=True).encode()).hexdigest()
        idem_key = command.get("idempotencyKey")
        if idem_key:
            lock_key = "ocr:idem:" + hashlib.sha256(f"{caller}:{idem_key}".encode()).hexdigest()
            if redis_client.set(lock_key, "pending", nx=True, ex=IDEMPOTENCY_PENDING_TTL_SECONDS):
                owns_claim = True
            else:
                prior = redis_client.get(lock_key)
                if prior == "pending":
                    problem(409, "IDEMPOTENCY_REQUEST_IN_PROGRESS", "The first request is being accepted.")
                previous = json.loads(prior)
                if previous["fingerprint"] != fingerprint:
                    problem(422, "IDEMPOTENCY_KEY_REUSED", "The key was used for a different request.")
                previous_job = load_job(previous["jobId"])
                if previous_job is None:
                    problem(503, "SERVICE_UNAVAILABLE", "The previous job is unavailable.")
                if previous.get("dispatchState") == "dispatching" and previous_job["status"] in ("queued", "processing"):
                    try:
                        celery.send_task("ocr.process_document", args=[previous_job["jobId"]],
                                         task_id=previous_job["jobId"],
                                         headers={"X-Correlation-ID": previous_job["correlationId"]})
                    except Exception as error:
                        logger.error("OCR_QUEUE_DISPATCH_FAILED", extra={
                            "job_id": previous_job["jobId"],
                            "correlation_id": previous_job["correlationId"],
                            "stage": "queue", "error_type": type(error).__name__,
                            **error_location(error),
                        })
                        problem(503, "SERVICE_UNAVAILABLE", "The OCR queue is unavailable.")
                    previous["dispatchState"] = "accepted"
                    redis_client.set(lock_key, json.dumps(previous), ex=IDEMPOTENCY_TTL)
                shutil.rmtree(folder, ignore_errors=True)
                logger.info("OCR_JOB_REPLAYED", extra={
                    "job_id": previous_job["jobId"],
                    "correlation_id": previous_job["correlationId"],
                    "document_id": previous_job.get("documentId"), "stage": "queue",
                })
                return {"job": public_job(previous_job), "replayed": True}

        created_at = now_utc()
        job = {
            "jobId": job_id, "status": "queued", "callerId": caller,
            "correlationId": correlation,
            "documentId": command.get("documentId"),
            "clientReference": command.get("clientReference"),
            "source": {
                "kind": source["kind"], "filename": source.get("filename"),
                "mimeType": source.get("mimeType"), "sizeBytes": source.get("sizeBytes")
            },
            "storageUri": source.get("storageUri"), "options": options,
            "attempts": 0, "createdAt": created_at
        }
        save_job(job, lock_key, fingerprint if lock_key else None)
        job_persisted = True
        try:
            # Celery carries only the job ID. Documents remain in private storage.
            celery.send_task("ocr.process_document", args=[job_id],
                             task_id=job_id, headers={"X-Correlation-ID": correlation})
        except Exception as error:
            logger.error("OCR_QUEUE_DISPATCH_FAILED", extra={
                "job_id": job_id, "correlation_id": correlation,
                "document_id": job.get("documentId"), "stage": "queue",
                "error_type": type(error).__name__, **error_location(error),
            })
            if not lock_key:
                delete_job(job_id, caller)
                shutil.rmtree(folder, ignore_errors=True)
            problem(503, "SERVICE_UNAVAILABLE", "The OCR queue is unavailable.")
        if lock_key:
            redis_client.set(lock_key, json.dumps({
                "fingerprint": fingerprint,
                "jobId": job_id,
                "dispatchState": "accepted"
            }), ex=IDEMPOTENCY_TTL)
        logger.info("OCR_JOB_QUEUED", extra={
            "job_id": job_id, "correlation_id": correlation,
            "document_id": job.get("documentId"), "stage": "queue",
        })
        OCR_JOBS_SUBMITTED.inc()
        return {"job": public_job(job), "replayed": False}
    except Exception:
        # A replay has its own folder; never remove the first job's input.
        if not job_persisted:
            shutil.rmtree(folder, ignore_errors=True)
        if owns_claim and lock_key and redis_client.get(lock_key) == "pending":
            redis_client.delete(lock_key)
        raise


def public_job(job):
    return {key: value for key, value in job.items()
            if key not in {"callerId", "correlationId", "storageUri"}}


def require_succeeded(job):
    """Reject requests for a result when OCR did not succeed."""
    current_status = job["status"]
    if current_status != "succeeded":
        detail = (
            f"The OCR job is currently '{current_status}'. "
            "The result is available only after a successful job."
        )
        problem(409, "OCR_JOB_NOT_SUCCEEDED", detail)


@app.get("/internal/jobs")
def list_caller_jobs(request: Request,
                     x_caller_id: str = Header(...),
                     x_caller_admin: str = Header("false"),
                     page: int = Query(1, ge=1),
                     page_size: int = Query(20, ge=1, le=100, alias="pageSize"),
                     status: str | None = None,
                     document_id: int | None = Query(None, ge=1, alias="documentId"),
                     client_reference: str | None = Query(None, max_length=128, alias="clientReference")):
    require_internal_key(request)
    caller, admin = read_caller(x_caller_id, x_caller_admin)
    allowed_statuses = {"queued", "processing", "succeeded", "failed", "cancelled"}
    if status is not None and status not in allowed_statuses:
        problem(422, "VALIDATION_ERROR", "The status filter is invalid.")
    items, total = list_jobs(caller, admin, page, page_size, status, document_id, client_reference)
    return {
        "items": [public_job(job) for job in items],
        "pagination": {
            "page": page,
            "pageSize": page_size,
            "totalItems": total,
            "totalPages": (total + page_size - 1) // page_size
        }
    }


@app.get("/internal/jobs/{job_id}")
def get_job(request: Request, job_id: str,
            x_caller_id: str = Header(...), x_caller_admin: str = Header("false")):
    require_internal_key(request)
    caller, admin = read_caller(x_caller_id, x_caller_admin)
    return public_job(visible_job(job_id, caller, admin))


@app.post("/internal/jobs/{job_id}/cancel")
def cancel_caller_job(request: Request, job_id: str,
                      x_caller_id: str = Header(...), x_caller_admin: str = Header("false")):
    require_internal_key(request)
    caller, admin = read_caller(x_caller_id, x_caller_admin)
    visible_job(job_id, caller, admin)
    outcome, job = cancel_job(job_id)
    if outcome == 0 or job is None:
        problem(404, "NOT_FOUND", "The job was not found.")
    if outcome < 0:
        problem(409, "OCR_JOB_ALREADY_FINISHED", "The job has already finished and cannot be cancelled.")
    if outcome == 1:
        OCR_JOBS.labels(status="cancelled").inc()
    cleanup_lock = connection().lock(f"ocr:running:{job_id}", timeout=600, blocking_timeout=0)
    if cleanup_lock.acquire(blocking=False):
        try:
            client = connection()
            client.delete(f"ocr:result:{job_id}")
            shutil.rmtree(job_directory(job_id), ignore_errors=True)
        finally:
            cleanup_lock.release()
    return public_job(job)


@app.get("/internal/jobs/{job_id}/result")
def get_result(request: Request, job_id: str,
               x_caller_id: str = Header(...), x_caller_admin: str = Header("false")):
    require_internal_key(request)
    caller, admin = read_caller(x_caller_id, x_caller_admin)
    job = visible_job(job_id, caller, admin)
    require_succeeded(job)
    result = connection().get(f"ocr:result:{job_id}")
    if result is None:
        problem(410, "RESULT_EXPIRED", "The OCR result is no longer available.")
    return json.loads(result)


@app.get("/internal/jobs/{job_id}/artifact")
def download_artifact(request: Request, job_id: str,
                      x_caller_id: str = Header(...), x_caller_admin: str = Header("false")):
    require_internal_key(request)
    caller, admin = read_caller(x_caller_id, x_caller_admin)
    job = visible_job(job_id, caller, admin)
    require_succeeded(job)
    result = connection().get(f"ocr:result:{job_id}")
    if result is None:
        problem(410, "RESULT_EXPIRED", "The OCR result is no longer available.")
    if not json.loads(result).get("artifact"):
        problem(404, "NOT_FOUND", "No PDF artifact was produced.")
    path = job_directory(job_id) / "output.pdf"
    if not path.is_file():
        problem(410, "RESULT_EXPIRED", "The PDF is no longer available.")
    return FileResponse(path, media_type="application/pdf", filename="ocr.pdf")


@app.get("/internal/health")
def health(request: Request):
    require_internal_key(request)
    try:
        connection().ping()
        broker = Redis.from_url(BROKER_URL, decode_responses=True, socket_timeout=2)
        try:
            broker.ping()
        finally:
            broker.close()
        DATA_DIRECTORY.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryFile(dir=DATA_DIRECTORY):
            pass
        workers = celery.control.ping(timeout=1.0)
        if not workers:
            logger.warning("OCR_HEALTH_UNAVAILABLE", extra={"component": "worker", "stage": "health"})
            return JSONResponse(status_code=503, content={
                "broker": "ok", "objectStorage": "ok", "worker": "unavailable"
            })
        return {"broker": "ok", "objectStorage": "ok", "worker": "ok"}
    except Exception as error:
        logger.error("OCR_HEALTH_UNAVAILABLE", extra={
            "component": "dependencies", "stage": "health",
            "error_type": type(error).__name__, **error_location(error),
        })
        return JSONResponse(status_code=503, content={
            "broker": "unavailable", "objectStorage": "unavailable", "worker": "unavailable"
        })

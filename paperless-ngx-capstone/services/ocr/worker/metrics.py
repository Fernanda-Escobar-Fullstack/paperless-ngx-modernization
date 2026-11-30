from prometheus_client import Counter, Histogram

HTTP_REQUESTS = Counter(
    "ocr_control_http_requests_total",
    "Completed OCR control API requests.",
    ("method", "route", "status_code"),
)
HTTP_DURATION = Histogram(
    "ocr_control_http_request_duration_seconds",
    "OCR control API request duration in seconds.",
    ("method", "route", "status_code"),
)
OCR_JOBS = Counter(
    "ocr_jobs_total",
    "OCR jobs by terminal or processing outcome.",
    ("status",),
)
OCR_JOBS_SUBMITTED = Counter(
    "ocr_jobs_submitted_total",
    "OCR jobs accepted and submitted to the worker queue.",
)
OCR_JOB_RETRIES = Counter(
    "ocr_job_retries_total",
    "OCR job retry attempts scheduled after retryable failures.",
)
OCR_JOB_DURATION = Histogram(
    "ocr_job_duration_seconds",
    "Time spent processing an OCR job.",
    buckets=(1, 5, 10, 30, 60, 120, 300, 600),
)
OCR_QUEUE_WAIT_DURATION = Histogram(
    "ocr_queue_wait_duration_seconds",
    "Time between accepting an OCR job and its first processing attempt.",
    buckets=(0.1, 0.5, 1, 2, 5, 10, 30, 60, 120, 300),
)

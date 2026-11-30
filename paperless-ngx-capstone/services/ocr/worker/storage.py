import hashlib
import json
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path

import redis

DATA_DIRECTORY = Path(os.environ.get("OCR_DATA_DIRECTORY", "/data/jobs"))
REDIS_URL = os.environ.get("OCR_REDIS_URL", "redis://redis:6379/0")
BROKER_URL = os.environ.get("OCR_BROKER_URL", "redis://redis:6379/1")
JOB_TTL = int(os.environ.get("OCR_JOB_TTL_SECONDS", "604800"))
IDEMPOTENCY_TTL = 86400


def connection():
    return redis.Redis.from_url(REDIS_URL, decode_responses=True, socket_timeout=5)


def load_job(job_id):
    raw = connection().get(f"ocr:job:{job_id}")
    return json.loads(raw) if raw else None


def delete_job(job_id, caller_id):
    caller_index = "ocr:jobs:caller:" + hashlib.sha256(caller_id.encode()).hexdigest()
    client = connection()
    pipeline = client.pipeline()
    pipeline.delete(f"ocr:job:{job_id}")
    pipeline.zrem("ocr:jobs:all", job_id)
    pipeline.zrem(caller_index, job_id)
    pipeline.execute()


def _expires_at():
    return (datetime.now(timezone.utc) + timedelta(seconds=JOB_TTL)).isoformat().replace("+00:00", "Z")


def save_job(job, idempotency_key=None, idempotency_fingerprint=None):
    client = connection()
    job["expiresAt"] = _expires_at()
    created_at = datetime.fromisoformat(job["createdAt"].replace("Z", "+00:00")).timestamp()
    caller_index = "ocr:jobs:caller:" + hashlib.sha256(job["callerId"].encode()).hexdigest()
    save_script = """
    local job = cjson.decode(ARGV[1])
    if redis.call('EXISTS', KEYS[2]) == 1 and job.status ~= 'cancelled' then
      job.status = 'cancelled'
      job.finishedAt = job.finishedAt or ARGV[5]
      job.failure = nil
    end
    redis.call('SET', KEYS[1], cjson.encode(job), 'EX', ARGV[2])
    redis.call('ZADD', KEYS[3], ARGV[4], ARGV[3])
    redis.call('ZADD', KEYS[4], ARGV[4], ARGV[3])
    redis.call('EXPIRE', KEYS[3], tonumber(ARGV[2]) * 2)
    redis.call('EXPIRE', KEYS[4], tonumber(ARGV[2]) * 2)
    if #KEYS == 5 then redis.call('SET', KEYS[5], ARGV[6], 'EX', ARGV[7]) end
    return job.status
    """
    keys = [f"ocr:job:{job['jobId']}", f"ocr:cancel:{job['jobId']}", "ocr:jobs:all", caller_index]
    args = [json.dumps(job), JOB_TTL, job["jobId"], created_at,
            datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")]
    if idempotency_key:
        keys.append(idempotency_key)
        args.extend([
            json.dumps({
                "fingerprint": idempotency_fingerprint,
                "jobId": job["jobId"],
                "dispatchState": "dispatching"
            }),
            IDEMPOTENCY_TTL
        ])
    return client.eval(save_script, len(keys), *keys, *args)


def cancel_job(job_id):
    client = connection()
    cancel_script = """
    local raw = redis.call('GET', KEYS[1])
    if not raw then return {0, ''} end
    local job = cjson.decode(raw)
    if job.status == 'cancelled' then return {2, raw} end
    if job.status ~= 'queued' and job.status ~= 'processing' then return {-1, raw} end
    job.status = 'cancelled'
    job.finishedAt = ARGV[2]
    job.expiresAt = ARGV[3]
    job.failure = nil
    local encoded = cjson.encode(job)
    redis.call('SET', KEYS[1], encoded, 'EX', ARGV[1])
    redis.call('SET', KEYS[2], '1', 'EX', ARGV[1])
    return {1, encoded}
    """
    result = client.eval(cancel_script, 2,
        f"ocr:job:{job_id}", f"ocr:cancel:{job_id}", JOB_TTL,
        datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"), _expires_at())
    return int(result[0]), json.loads(result[1]) if result[1] else None


def save_completed_job(job, result):
    client = connection()
    job["expiresAt"] = _expires_at()
    created_at = datetime.fromisoformat(job["createdAt"].replace("Z", "+00:00")).timestamp()
    caller_index = "ocr:jobs:caller:" + hashlib.sha256(job["callerId"].encode()).hexdigest()
    complete_script = """
    local current = redis.call('GET', KEYS[1])
    if not current then return 0 end
    local current_job = cjson.decode(current)
    if current_job.status == 'cancelled' or redis.call('EXISTS', KEYS[2]) == 1 then return 0 end
    redis.call('SET', KEYS[3], ARGV[2], 'EX', ARGV[1])
    redis.call('SET', KEYS[1], ARGV[3], 'EX', ARGV[1])
    redis.call('ZADD', KEYS[4], ARGV[5], ARGV[4])
    redis.call('ZADD', KEYS[5], ARGV[5], ARGV[4])
    redis.call('EXPIRE', KEYS[4], tonumber(ARGV[1]) * 2)
    redis.call('EXPIRE', KEYS[5], tonumber(ARGV[1]) * 2)
    return 1
    """
    return bool(client.eval(complete_script, 5,
        f"ocr:job:{job['jobId']}", f"ocr:cancel:{job['jobId']}",
        f"ocr:result:{job['jobId']}", "ocr:jobs:all", caller_index,
        JOB_TTL, json.dumps(result), json.dumps(job), job["jobId"], created_at))


def _ensure_job_indexes(client):
    marker = "ocr:jobs:index-version"
    if client.exists(marker):
        return
    for key in client.scan_iter(match="ocr:job:*", count=100):
        raw = client.get(key)
        if raw is None:
            continue
        job = json.loads(raw)
        created_at = datetime.fromisoformat(job["createdAt"].replace("Z", "+00:00")).timestamp()
        caller_index = "ocr:jobs:caller:" + hashlib.sha256(job["callerId"].encode()).hexdigest()
        client.zadd("ocr:jobs:all", {job["jobId"]: created_at})
        client.zadd(caller_index, {job["jobId"]: created_at})
        client.expire(caller_index, JOB_TTL * 2)
    client.expire("ocr:jobs:all", JOB_TTL * 2)
    client.set(marker, "1", ex=JOB_TTL * 2)


def list_jobs(caller_id, is_admin, page, page_size, status=None, document_id=None, client_reference=None):
    client = connection()
    _ensure_job_indexes(client)
    index = "ocr:jobs:all" if is_admin else (
        "ocr:jobs:caller:" + hashlib.sha256(caller_id.encode()).hexdigest()
    )
    cutoff = datetime.now(timezone.utc).timestamp() - (JOB_TTL * 2)
    client.zremrangebyscore(index, "-inf", cutoff)
    start = (page - 1) * page_size
    matches = []
    total = 0
    expired_ids = []
    offset = 0
    batch_size = 100
    while True:
        job_ids = client.zrevrange(index, offset, offset + batch_size - 1)
        if not job_ids:
            break
        raw_jobs = client.mget([f"ocr:job:{job_id}" for job_id in job_ids])
        for job_id, raw in zip(job_ids, raw_jobs):
            if raw is None:
                expired_ids.append(job_id)
                continue
            job = json.loads(raw)
            if status is not None and job.get("status") != status:
                continue
            if document_id is not None and job.get("documentId") != document_id:
                continue
            if client_reference is not None and job.get("clientReference") != client_reference:
                continue
            if start <= total < start + page_size:
                matches.append(job)
            total += 1
        offset += batch_size
    if expired_ids:
        client.zrem(index, *expired_ids)
    return matches, total


def count_jobs_by_status():
    """Return aggregate runtime state without exposing job or document identifiers."""
    client = connection()
    counts = {status: 0 for status in ("queued", "processing", "succeeded", "failed", "cancelled")}
    offset = 0
    batch_size = 200
    while True:
        job_ids = client.zrevrange("ocr:jobs:all", offset, offset + batch_size - 1)
        if not job_ids:
            break
        raw_jobs = client.mget([f"ocr:job:{job_id}" for job_id in job_ids])
        for raw in raw_jobs:
            if raw is None:
                continue
            status = json.loads(raw).get("status")
            if status in counts:
                counts[status] += 1
        offset += batch_size
    return counts


def job_directory(job_id):
    # IDs are UUIDs validated by the public API and worker.
    return DATA_DIRECTORY / str(job_id)

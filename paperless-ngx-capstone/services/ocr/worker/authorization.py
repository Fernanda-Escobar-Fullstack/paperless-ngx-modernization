def job_is_visible(job, caller, is_admin):
    if job is None:
        return False
    return bool(is_admin) or job.get("callerId") == caller

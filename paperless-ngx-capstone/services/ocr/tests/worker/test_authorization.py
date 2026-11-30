from worker.authorization import job_is_visible


def test_owner_can_read_own_job():
    assert job_is_visible({"callerId": "caller-A"}, "caller-A", False) is True


def test_non_owner_is_hidden():
    assert job_is_visible({"callerId": "caller-A"}, "caller-B", False) is False


def test_admin_can_read_any_job():
    assert job_is_visible({"callerId": "caller-A"}, "caller-B", True) is True


def test_missing_job_is_hidden():
    assert job_is_visible(None, "caller-A", False) is False


def test_missing_job_is_hidden_even_for_admin():
    assert job_is_visible(None, "caller-B", True) is False


def test_unknown_caller_never_sees_others_jobs():
    assert job_is_visible({"callerId": "caller-A"}, "unknown", False) is False

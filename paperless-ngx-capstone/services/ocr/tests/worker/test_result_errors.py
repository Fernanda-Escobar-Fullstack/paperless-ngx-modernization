"""US-08.4: results and PDF downloads report the real job status."""

import pytest
from fastapi import HTTPException

from worker import control


@pytest.mark.parametrize("current_status", ["queued", "processing", "failed", "cancelled"])
@pytest.mark.parametrize("endpoint", [control.get_result, control.download_artifact])
def test_result_returns_409_with_current_status(monkeypatch, endpoint, current_status):
    # No Redis, documents, or JWT are needed for this isolated endpoint test.
    monkeypatch.setattr(control, "require_internal_key", lambda request: None)
    monkeypatch.setattr(control, "read_caller", lambda caller, admin: ("student", False))
    monkeypatch.setattr(
        control,
        "visible_job",
        lambda job_id, caller, admin: {"status": current_status}
    )

    with pytest.raises(HTTPException) as error:
        endpoint(
            request=None,
            job_id="00000000-0000-0000-0000-000000000001",
            x_caller_id="student",
            x_caller_admin="false"
        )

    assert error.value.status_code == 409
    assert error.value.detail["code"] == "OCR_JOB_NOT_SUCCEEDED"
    assert current_status in error.value.detail["detail"]
    assert "Traceback" not in error.value.detail["detail"]

import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.errors import AppError
from app.routers import jobs


class AsyncRows:
    def __init__(self, rows):
        self.rows = rows

    async def to_list(self, length=None):
        return self.rows

    def sort(self, *args):
        return self

    def skip(self, *args):
        return self

    def limit(self, *args):
        return self

    def __aiter__(self):
        self.iterator = iter(self.rows)
        return self

    async def __anext__(self):
        try:
            return next(self.iterator)
        except StopIteration:
            raise StopAsyncIteration


def test_task_center_excludes_asset_processing_jobs(monkeypatch):
    def find(*args, **kwargs):
        return AsyncRows([])
    database = SimpleNamespace(
        jobs=SimpleNamespace(count_documents=AsyncMock(return_value=0), find=find)
    )
    monkeypatch.setattr(jobs, "db", database)

    result = asyncio.run(jobs.list_jobs(
        {"id": "admin", "roles": ["admin"]}, page=1, page_size=20,
        job_type=None, state=None, created_from=None, created_to=None, download_only=False,
    ))

    query = database.jobs.count_documents.call_args.args[0]
    assert query["type"] == {"$in": ["export", "dataset_export", "trash_empty", "annotation_link"]}
    assert result["items"] == []


def test_pending_upload_jobs_are_dispatched_and_marked(monkeypatch):
    job = {
        "id": "upload-job",
        "type": "process_asset",
        "state": "queued",
        "input": {"asset_id": "asset-1"},
    }
    update_one = AsyncMock(return_value=SimpleNamespace(modified_count=1))
    monkeypatch.setattr(
        jobs,
        "db",
        SimpleNamespace(jobs=SimpleNamespace(
            find=lambda *args, **kwargs: AsyncRows([job]),
            update_one=update_one,
        )),
    )
    dispatch = AsyncMock()
    monkeypatch.setattr(jobs, "_dispatch_job", dispatch)

    result = asyncio.run(jobs.dispatch_pending_process_jobs())

    assert result == 1
    dispatch.assert_awaited_once_with(job)
    assert update_one.await_args.args[1]["$set"]["dispatched_at"]


def test_failed_pending_upload_dispatch_stays_queued(monkeypatch):
    job = {
        "id": "upload-job",
        "type": "process_asset",
        "state": "queued",
        "input": {"asset_id": "asset-1"},
    }
    update_one = AsyncMock(return_value=SimpleNamespace(modified_count=1))
    monkeypatch.setattr(
        jobs,
        "db",
        SimpleNamespace(jobs=SimpleNamespace(
            find=lambda *args, **kwargs: AsyncRows([job]),
            update_one=update_one,
        )),
    )
    monkeypatch.setattr(jobs, "_dispatch_job", AsyncMock(side_effect=RuntimeError("broker down")))

    result = asyncio.run(jobs.dispatch_pending_process_jobs())

    assert result == 0
    assert "broker down" in update_one.await_args.args[1]["$set"]["dispatch_error"]


def test_task_center_backfills_export_file_size(monkeypatch):
    job = {
        "id": "job-1",
        "type": "export",
        "state": "succeeded",
        "result": {"object_key": "exports/job-1/archive.zip"},
    }
    update_one = AsyncMock(return_value=SimpleNamespace(modified_count=1))
    database = SimpleNamespace(
        jobs=SimpleNamespace(
            find=lambda *args, **kwargs: AsyncRows([job]),
            update_one=update_one,
        )
    )
    monkeypatch.setattr(jobs, "db", database)
    monkeypatch.setattr(jobs, "stat_object", lambda object_key: SimpleNamespace(size=3145728))

    result = asyncio.run(jobs.backfill_export_sizes())

    assert result["succeeded"] == 1
    assert result["failed"] == 0
    update_one.assert_awaited_once_with(
        {"id": "job-1", "result.size": {"$exists": False}},
        {"$set": {"result.size": 3145728}},
    )


def test_task_center_backfill_continues_when_write_fails(monkeypatch):
    job = {
        "id": "job-1",
        "type": "export",
        "state": "succeeded",
        "result": {"object_key": "exports/job-1/archive.zip"},
    }
    database = SimpleNamespace(
        jobs=SimpleNamespace(
            find=lambda *args, **kwargs: AsyncRows([job]),
            update_one=AsyncMock(side_effect=RuntimeError("database unavailable")),
        )
    )
    monkeypatch.setattr(jobs, "db", database)
    monkeypatch.setattr(jobs, "stat_object", lambda object_key: SimpleNamespace(size=1024))

    result = asyncio.run(jobs.backfill_export_sizes())

    assert result["succeeded"] == 0
    assert result["failed"] == 1
    assert result["failures"][0]["job_id"] == "job-1"


def test_task_center_backfill_recovers_after_object_storage_returns(monkeypatch):
    job = {"id": "job-1", "type": "export", "state": "succeeded", "result": {"object_key": "exports/job-1/archive.zip"}}
    update_one = AsyncMock(return_value=SimpleNamespace(modified_count=1))
    database = SimpleNamespace(jobs=SimpleNamespace(find=lambda *args, **kwargs: AsyncRows([job]), update_one=update_one))
    attempts = iter([RuntimeError("storage unavailable"), SimpleNamespace(size=2048)])
    monkeypatch.setattr(jobs, "db", database)
    monkeypatch.setattr(jobs, "stat_object", lambda object_key: (_ for _ in ()).throw(value) if isinstance((value := next(attempts)), Exception) else value)

    first = asyncio.run(jobs.backfill_export_sizes())
    second = asyncio.run(jobs.backfill_export_sizes())

    assert first["failed"] == 1
    assert second["succeeded"] == 1


def test_task_center_backfill_recovers_after_database_returns(monkeypatch):
    job = {"id": "job-1", "type": "export", "state": "succeeded", "result": {"object_key": "exports/job-1/archive.zip"}}
    calls = 0
    def find(*args, **kwargs):
        nonlocal calls
        calls += 1
        if calls == 1:
            raise RuntimeError("database unavailable")
        return AsyncRows([job])
    database = SimpleNamespace(jobs=SimpleNamespace(find=find, update_one=AsyncMock(return_value=SimpleNamespace(modified_count=1))))
    monkeypatch.setattr(jobs, "db", database)
    monkeypatch.setattr(jobs, "stat_object", lambda object_key: SimpleNamespace(size=4096))

    with pytest.raises(RuntimeError, match="database unavailable"):
        asyncio.run(jobs.backfill_export_sizes())
    recovered = asyncio.run(jobs.backfill_export_sizes())

    assert recovered["succeeded"] == 1


def test_task_center_backfill_does_not_block_valid_job_after_corrupted_object(monkeypatch):
    broken = {"id": "broken", "type": "export", "state": "succeeded", "result": {"object_key": "exports/broken.zip"}}
    valid = {"id": "valid", "type": "export", "state": "succeeded", "result": {"object_key": "exports/valid.zip"}}
    database = SimpleNamespace(jobs=SimpleNamespace(find=lambda *args, **kwargs: AsyncRows([broken, valid]), update_one=AsyncMock(return_value=SimpleNamespace(modified_count=1))))
    monkeypatch.setattr(jobs, "db", database)
    def stat(object_key):
        if "broken" in object_key:
            raise RuntimeError("corrupted object")
        return SimpleNamespace(size=8192)
    monkeypatch.setattr(jobs, "stat_object", stat)

    result = asyncio.run(jobs.backfill_export_sizes())

    assert result["processed"] == 2
    assert result["succeeded"] == 1
    assert result["failed"] == 1


def test_task_center_backfill_persists_expiring_maintenance_summary(monkeypatch):
    insert_one = AsyncMock()
    database = SimpleNamespace(
        jobs=SimpleNamespace(find=lambda *args, **kwargs: AsyncRows([])),
        maintenance_runs=SimpleNamespace(insert_one=insert_one),
    )
    monkeypatch.setattr(jobs, "db", database)

    result = asyncio.run(jobs.backfill_export_sizes())

    stored = insert_one.await_args.args[0]
    assert stored["type"] == "export_size_backfill"
    assert stored["expires_at"] == result["expires_at"]
    assert 89 <= (stored["expires_at"] - stored["last_run_at"]).days <= 90


def test_task_center_listing_does_not_read_object_storage(monkeypatch):
    job = {
        "id": "job-1",
        "type": "export",
        "state": "succeeded",
        "result": {"object_key": "exports/job-1/archive.zip"},
    }
    database = SimpleNamespace(
        jobs=SimpleNamespace(
            count_documents=AsyncMock(return_value=1),
            find=lambda *args, **kwargs: AsyncRows([job]),
        )
    )
    monkeypatch.setattr(jobs, "db", database)
    monkeypatch.setattr(
        jobs, "stat_object", lambda object_key: (_ for _ in ()).throw(AssertionError())
    )

    result = asyncio.run(jobs.list_jobs(
        {"id": "admin", "roles": ["admin"]}, page=1, page_size=20,
        job_type=None, state=None, created_from=None, created_to=None, download_only=False,
    ))

    assert "size" not in result["items"][0]["result"]


def test_cancel_export_is_scoped_to_owner_and_audited(monkeypatch):
    update = AsyncMock(return_value=SimpleNamespace(modified_count=1))
    stored = {"id": "job-1", "type": "export", "state": "cancelled"}
    database = SimpleNamespace(
        jobs=SimpleNamespace(update_one=update, find_one=AsyncMock(return_value=stored))
    )
    audit = AsyncMock()
    monkeypatch.setattr(jobs, "db", database)
    monkeypatch.setattr(jobs, "record_audit", audit)

    result = asyncio.run(
        jobs.cancel_job(
            "job-1",
            SimpleNamespace(state=SimpleNamespace(request_id="request-1")),
            {"id": "user-1", "roles": ["viewer"]},
        )
    )

    query = update.call_args.args[0]
    assert query["owner_id"] == "user-1"
    assert query["type"] == {"$in": ["dataset_export", "export"]}
    assert result["state"] == "cancelled"
    assert audit.call_args.kwargs["action"] == "job.cancelled"


def test_cancel_rejects_finished_or_non_cancellable_job(monkeypatch):
    database = SimpleNamespace(
        jobs=SimpleNamespace(
            update_one=AsyncMock(return_value=SimpleNamespace(modified_count=0)),
            find_one=AsyncMock(),
        )
    )
    monkeypatch.setattr(jobs, "db", database)

    with pytest.raises(AppError) as error:
        asyncio.run(
            jobs.cancel_job(
                "job-1",
                SimpleNamespace(state=SimpleNamespace(request_id="request-1")),
                {"id": "admin", "roles": ["admin"]},
            )
        )
    assert error.value.code == "JOB_NOT_CANCELLABLE"


def test_retry_empty_trash_uses_correct_worker_task(monkeypatch):
    failed = {
        "id": "job-1",
        "type": "trash_empty",
        "state": "failed",
        "owner_id": "admin",
        "input": {},
    }
    refreshed = {**failed, "state": "queued", "attempt": 1}
    database = SimpleNamespace(
        jobs=SimpleNamespace(
            find_one=AsyncMock(side_effect=[failed, refreshed]),
            update_one=AsyncMock(return_value=SimpleNamespace(modified_count=1)),
        ),
        assets=SimpleNamespace(update_one=AsyncMock()),
    )
    dispatch = AsyncMock()
    monkeypatch.setattr(jobs, "db", database)
    monkeypatch.setattr(jobs, "_dispatch_job", dispatch)

    result = asyncio.run(jobs.retry_job("job-1", {"id": "admin", "roles": ["admin"]}))

    dispatch.assert_awaited_once_with(failed)
    assert result["state"] == "queued"


def test_reconcile_stale_jobs_marks_jobs_and_assets_failed(monkeypatch):
    stale = [
        {"id": "job-1", "type": "process_asset", "input": {"asset_id": "asset-1"}},
        {"id": "job-2", "type": "export", "input": {}},
    ]
    database = SimpleNamespace(
        jobs=SimpleNamespace(
            find=lambda *args: AsyncRows(stale),
            update_many=AsyncMock(),
        ),
        assets=SimpleNamespace(update_many=AsyncMock()),
    )
    monkeypatch.setattr(jobs, "db", database)

    count = asyncio.run(jobs.reconcile_stale_jobs())

    assert count == 2
    job_update = database.jobs.update_many.call_args.args[1]["$set"]
    assert job_update["error"]["code"] == "TASK_INTERRUPTED"
    asset_query = database.assets.update_many.call_args.args[0]
    assert asset_query["id"] == {"$in": ["asset-1"]}

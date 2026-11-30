import asyncio
from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.errors import AppError
from app.routers import assets
from app.utils import now


class SelectionSets:
    def __init__(self, row):
        self.row = row

    async def find_one(self, query):
        if query["id"] != self.row["id"] or query["owner_id"] != self.row["owner_id"]:
            return None
        return self.row if self.row["expires_at"] > now() else None


def test_selection_set_resolves_exclusions(monkeypatch):
    row = {
        "id": "selection", "owner_id": "user", "asset_ids": ["a", "b", "c"],
        "expires_at": now() + timedelta(minutes=5),
    }
    monkeypatch.setattr(assets, "db", SimpleNamespace(asset_selection_sets=SelectionSets(row)))
    result = asyncio.run(assets.resolve_selection_ids(
        {"id": "user"}, [], "selection", ["b"]
    ))
    assert result == ["a", "c"]


def test_selection_set_rejects_mixed_payload(monkeypatch):
    monkeypatch.setattr(assets, "db", SimpleNamespace())
    with pytest.raises(AppError) as exc:
        asyncio.run(assets.resolve_selection_ids(
            {"id": "user"}, ["a"], "selection", []
        ))
    assert exc.value.code == "SELECTION_CONFLICT"


@pytest.mark.asyncio
async def test_excluding_dataset_members_builds_filter_for_list_and_selection(monkeypatch):
    dataset = SimpleNamespace(find_one=AsyncMock(return_value={"id": "dataset"}))
    memberships = SimpleNamespace(distinct=AsyncMock(return_value=["already-in-dataset"]))
    monkeypatch.setattr(assets, "db", SimpleNamespace(datasets=dataset, dataset_memberships=memberships))
    monkeypatch.setattr(assets, "ensure_action_access", lambda *args: None)
    query = await assets.exclude_dataset_members({"type": "image"}, "dataset", {"id": "user"})
    assert query == {"$and": [{"type": "image"}, {"id": {"$nin": ["already-in-dataset"]}}]}
    assert await assets.exclude_dataset_members({"type": "image"}, None, {"id": "user"}) == {"type": "image"}
    memberships.distinct.assert_awaited_once_with("asset_id", {"dataset_id": "dataset"})


@pytest.mark.asyncio
async def test_excluding_unknown_dataset_rejects_request(monkeypatch):
    monkeypatch.setattr(assets, "db", SimpleNamespace(datasets=SimpleNamespace(find_one=AsyncMock(return_value=None))))
    monkeypatch.setattr(assets, "ensure_action_access", lambda *args: None)
    with pytest.raises(AppError) as error:
        await assets.exclude_dataset_members({}, "missing", {"id": "user"})
    assert error.value.code == "DATASET_NOT_FOUND"

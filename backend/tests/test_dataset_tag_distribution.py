from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.routers import datasets


class Cursor:
    def __init__(self, rows):
        self.rows = rows

    def __aiter__(self):
        self.iterator = iter(self.rows)
        return self

    async def __anext__(self):
        try:
            return next(self.iterator)
        except StopIteration:
            raise StopAsyncIteration

    def limit(self, *args):
        return self

    async def to_list(self, length):
        return self.rows


@pytest.mark.asyncio
async def test_tag_distribution_keeps_default_totals_and_separates_tag_names(monkeypatch):
    assets = [
        {"tags": {"scene": ["室内"], "source": ["室内"]}},
        {"tags": {"scene": ["室内"]}},
        {"tags": {"scene": ["室内", "室外"]}},
        {"tags": {"scene": ["室外"]}},
    ]
    membership_find = MagicMock(return_value=Cursor([{"asset_id": key} for key in "abcd"]))
    def find(*args):
        return Cursor(assets)
    monkeypatch.setattr(datasets, "_get_dataset", AsyncMock(return_value={"id": "dataset"}))
    monkeypatch.setattr(datasets, "db", SimpleNamespace(dataset_memberships=SimpleNamespace(find=membership_find), assets=SimpleNamespace(find=find)))

    result = await datasets.dataset_tag_distribution("dataset", {"id": "user"})

    assert result == {
        "items": [["室内", 4], ["室外", 2]],
        "groups": [
            {"key": "scene", "items": [["室内", 3], ["室外", 2]]},
            {"key": "source", "items": [["室内", 1]]},
        ],
    }
    membership_find.assert_called_once_with({"dataset_id": "dataset"}, {"asset_id": 1})

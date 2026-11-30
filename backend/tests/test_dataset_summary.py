from types import SimpleNamespace

import pytest

from app.dataset_summary import current_member_totals


class Cursor:
    def __init__(self, rows):
        self.rows = rows

    def limit(self, *_args):
        return self

    async def to_list(self, length=None):
        return self.rows if length is None else self.rows[:length]

    def __aiter__(self):
        self.iterator = iter(self.rows)
        return self

    async def __anext__(self):
        try:
            return next(self.iterator)
        except StopIteration:
            raise StopAsyncIteration


@pytest.mark.asyncio
async def test_member_totals_exclude_archived_assets_and_count_each_dataset_membership():
    memberships = [
        {"dataset_id": "one", "asset_id": "shared"},
        {"dataset_id": "two", "asset_id": "shared"},
        {"dataset_id": "one", "asset_id": "video"},
        {"dataset_id": "one", "asset_id": "archived"},
    ]
    assets = [
        {"id": "shared", "type": "image", "size": 10},
        {"id": "video", "type": "video", "size": 20},
    ]
    db = SimpleNamespace(
        dataset_memberships=SimpleNamespace(find=lambda *args: Cursor(memberships)),
        assets=SimpleNamespace(find=lambda *args: Cursor(assets)),
    )
    result = await current_member_totals(db, ["one", "two"])
    assert result == {
        "one": {"image": {"count": 1, "size": 10}, "video": {"count": 1, "size": 20}},
        "two": {"image": {"count": 1, "size": 10}},
    }


@pytest.mark.asyncio
async def test_large_member_totals_read_assets_in_bounded_batches():
    memberships = [{"dataset_id": "one", "asset_id": str(index)} for index in range(10001)]
    batch_sizes = []

    def find_assets(query, _projection):
        ids = query["id"]["$in"]
        batch_sizes.append(len(ids))
        return Cursor([{"id": asset_id, "type": "image", "size": 1} for asset_id in ids])

    db = SimpleNamespace(
        dataset_memberships=SimpleNamespace(find=lambda *_args: Cursor(memberships)),
        assets=SimpleNamespace(find=find_assets),
    )
    result = await current_member_totals(db, ["one"])
    assert result["one"]["image"] == {"count": 10001, "size": 10001}
    assert batch_sizes == [2000, 2000, 2000, 2000, 2000, 1]

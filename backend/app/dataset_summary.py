"""Calculate dataset member totals using bounded indexed asset reads."""

from typing import Any

from .dataset_versioning import cursor_batches


async def current_member_totals(db: Any, dataset_ids: list[str]) -> dict[str, dict[str, dict[str, int]]]:
    totals: dict[str, dict[str, dict[str, int]]] = {dataset_id: {} for dataset_id in dataset_ids}
    if not dataset_ids:
        return totals
    memberships = db.dataset_memberships.find(
        {"dataset_id": {"$in": dataset_ids}}, {"_id": 0, "dataset_id": 1, "asset_id": 1},
    )
    async for rows in cursor_batches(memberships, size=2000):
        asset_ids = list({row["asset_id"] for row in rows})
        cursor = db.assets.find(
            {"id": {"$in": asset_ids}, "archived_at": None},
            {"_id": 0, "id": 1, "type": 1, "size": 1},
        )
        by_id = {asset["id"]: asset async for asset in cursor}
        for row in rows:
            asset = by_id.get(row["asset_id"])
            if asset is None:
                continue
            entry = totals[row["dataset_id"]].setdefault(asset["type"], {"count": 0, "size": 0})
            entry["count"] += 1
            entry["size"] += int(asset.get("size") or 0)
    return totals

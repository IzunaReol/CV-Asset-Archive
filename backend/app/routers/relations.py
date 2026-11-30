import asyncio
import logging
import re
from datetime import datetime, timedelta
from pathlib import PurePath
from typing import Any

from fastapi import APIRouter, Query, Request
from pymongo import ASCENDING, DESCENDING
from pymongo.errors import DuplicateKeyError

from ..audit import record_audit
from ..database import db
from ..dependencies import RelationReadUser, RelationRevokeUser, RelationWriteUser, ensure_action_access
from ..errors import AppError
from ..schemas import (
    AnnotationMatchPreviewRequest,
    AnnotationLinkJobRequest,
    RelationBatchRequest,
    RelationCreate,
    RelationFilterType,
    RelationStatus,
    RevokeRelationRequest,
)
from ..utils import new_id, now, public_document

router = APIRouter(prefix="/relations", tags=["relations"])
logger = logging.getLogger(__name__)


async def annotation_dataset_effect(annotation_id: str, image_id: str, *, exclude_relation_id: str | None = None) -> list[dict[str, Any]]:
    dataset_ids = await db.dataset_memberships.distinct("dataset_id", {"asset_id": image_id})
    effects = []
    for dataset_id in dataset_ids:
        dataset = await db.datasets.find_one({"id": dataset_id, "deleted_at": None})
        if dataset is None:
            continue
        changes = {"added": [], "removed": []}
        current_ids = await db.dataset_memberships.distinct("asset_id", {"dataset_id": dataset_id})
        if exclude_relation_id:
            remaining = await db.relations.find({"relation_type": "annotates", "status": "active", "source_id": annotation_id, "id": {"$ne": exclude_relation_id}}, {"target_id": 1}).to_list(length=None)
            if annotation_id in current_ids and not any(item["target_id"] in current_ids for item in remaining):
                changes["removed"] = [annotation_id]
        elif annotation_id not in current_ids:
            changes["added"] = [annotation_id]
        if changes["added"] or changes["removed"]:
            effects.append({"dataset_id": dataset_id, "dataset_name": dataset.get("name", dataset_id), **changes})
    return effects


async def attach_annotation_dataset_effects(pairs: list[dict[str, Any]]) -> None:
    if not pairs:
        return
    asset_ids = list({asset["id"] for pair in pairs for asset in (pair["source"], pair["target"])})
    datasets_by_asset: dict[str, set[str]] = {}
    for offset in range(0, len(asset_ids), 1000):
        async for row in db.dataset_memberships.find(
            {"asset_id": {"$in": asset_ids[offset:offset + 1000]}},
            {"_id": 0, "asset_id": 1, "dataset_id": 1},
        ):
            datasets_by_asset.setdefault(row["asset_id"], set()).add(row["dataset_id"])

    dataset_ids = list({dataset_id for memberships in datasets_by_asset.values() for dataset_id in memberships})
    names = {}
    for offset in range(0, len(dataset_ids), 1000):
        async for dataset in db.datasets.find(
            {"id": {"$in": dataset_ids[offset:offset + 1000]}, "deleted_at": None},
            {"_id": 0, "id": 1, "name": 1},
        ):
            names[dataset["id"]] = dataset.get("name", dataset["id"])

    for pair in pairs:
        annotation_id, image_id = pair["source"]["id"], pair["target"]["id"]
        missing = datasets_by_asset.get(image_id, set()) - datasets_by_asset.get(annotation_id, set())
        pair["dataset_effects"] = [
            {"dataset_id": dataset_id, "dataset_name": names[dataset_id], "added": [annotation_id], "removed": []}
            for dataset_id in sorted(missing) if dataset_id in names
        ]


async def sync_annotation_datasets(image_id: str, actor_id: str) -> None:
    from .datasets import sync_annotation_memberships
    dataset_ids = await db.dataset_memberships.distinct("dataset_id", {"asset_id": image_id})
    for dataset_id in dataset_ids:
        if await db.datasets.find_one({"id": dataset_id, "deleted_at": None}):
            await sync_annotation_memberships(dataset_id, actor_id)


async def add_annotation_to_image_datasets(annotation_id: str, image_id: str, actor_id: str) -> None:
    dataset_ids = await db.dataset_memberships.distinct("dataset_id", {"asset_id": image_id})
    if not dataset_ids:
        return
    active_assets = await db.assets.count_documents({"id": {"$in": [annotation_id, image_id]}, "archived_at": None})
    if active_assets != 2:
        return
    async for dataset in db.datasets.find({"id": {"$in": dataset_ids}, "deleted_at": None}, {"id": 1}):
        dataset_id = dataset["id"]
        key = {"dataset_id": dataset_id, "asset_id": annotation_id}
        updated = await db.dataset_memberships.update_one(
            key,
            {"$setOnInsert": {**key, "id": new_id(), "created_by": actor_id, "created_at": now()}},
            upsert=True,
        )
        if updated.upserted_id is not None:
            await db.datasets.update_one({"id": dataset_id}, {"$set": {"updated_at": now()}})
            if not await db.dataset_memberships.find_one({"dataset_id": dataset_id, "asset_id": image_id}, {"_id": 1}):
                from .datasets import sync_annotation_memberships

                await sync_annotation_memberships(dataset_id, actor_id)


def relation_asset_summary(asset: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": asset["id"],
        "name": asset.get("name", asset["id"]),
        "type": asset.get("type", asset.get("kind", "asset")),
        "tags": asset.get("tags", {}),
    }


def filename_stem(name: str) -> str:
    return PurePath(name).stem.casefold().strip()


def relation_type_error(
    source: dict[str, Any], target: dict[str, Any], relation_type: str
) -> tuple[str, str] | None:
    if relation_type not in {"annotates", "trained_on"}:
        return "RELATION_TYPE_UNSUPPORTED", "当前只能建立图片与标注或模型与数据集版本关系"
    source_type = source.get("type", source.get("kind", "asset"))
    target_type = target.get("type", target.get("kind", "asset"))
    if relation_type == "annotates" and not (
        source_type == "annotation" and target_type == "image"
    ):
        return "RELATION_TYPE_MISMATCH", "对应标注关系必须由标注指向图片"
    if relation_type == "trained_on" and (source_type != "model" or target_type != "dataset_version"):
        return "RELATION_TYPE_MISMATCH", "模型只能关联已发布的数据集版本"
    return None


async def preview_relation_item(item: RelationCreate) -> dict[str, Any]:
    if item.source_id == item.target_id:
        return {
            "relation": item.model_dump(mode="json"),
            "code": "SELF_RELATION",
            "message": "不能关联素材自身",
        }
    source = await db.assets.find_one({"id": item.source_id, "archived_at": None})
    target = await db.assets.find_one({"id": item.target_id, "archived_at": None})
    target = (
        target
        or await db.dataset_versions.find_one({"id": item.target_id})
        or await db.datasets.find_one({"id": item.target_id, "deleted_at": None})
        or await db.collections.find_one({"id": item.target_id})
    )
    if source is None or target is None:
        return {
            "relation": item.model_dump(mode="json"),
            "code": "OBJECT_NOT_FOUND",
            "message": "源对象或目标对象不存在或已删除",
        }
    if item.relation_type.value == "trained_on" and target.get("kind") == "dataset_version" and not await db.datasets.find_one({"id": target.get("dataset_id"), "deleted_at": None}):
        return {"relation": item.model_dump(mode="json"), "code": "DATASET_NOT_FOUND", "message": "数据集不存在或已删除"}
    existing = await db.relations.find_one(
        {
            "source_id": item.source_id,
            "target_id": item.target_id,
            "relation_type": item.relation_type.value,
            "status": "active",
        }
    )
    result = {
        "relation": item.model_dump(mode="json"),
        "source": relation_asset_summary(source),
        "target": relation_asset_summary(target),
    }
    type_error = relation_type_error(source, target, item.relation_type.value)
    if type_error:
        code, message = type_error
        return {**result, "code": code, "message": message}
    if existing:
        return {
            **result,
            "code": "RELATION_EXISTS",
            "message": "关联关系已经存在",
            "existing_relation_id": existing["id"],
        }
    if item.relation_type.value == "annotates":
        other = await db.relations.find_one({"source_id": item.source_id, "relation_type": "annotates", "status": "active", "target_id": {"$ne": item.target_id}})
        if other:
            return {**result, "code": "ANNOTATION_ALREADY_LINKED", "message": "一份标注只能关联一张图片", "existing_target_id": other["target_id"]}
    if item.relation_type.value == "annotates":
        result["dataset_effects"] = await annotation_dataset_effect(item.source_id, item.target_id)
    elif item.relation_type.value == "trained_on" and target.get("kind") == "dataset_version":
        result["version_members"] = target.get("member_count", 0)
        result["dataset_id"] = target.get("dataset_id")
    return {**result, "code": "READY", "message": "可以建立"}


async def validate_relation(body: RelationCreate) -> None:
    source = await db.assets.find_one({"id": body.source_id, "archived_at": None})
    target_asset = await db.assets.find_one({"id": body.target_id, "archived_at": None})
    target_collection = (
        await db.dataset_versions.find_one({"id": body.target_id})
        or await db.datasets.find_one({"id": body.target_id, "deleted_at": None})
        or await db.collections.find_one({"id": body.target_id})
    )
    if source is None or (target_asset is None and target_collection is None):
        raise AppError(404, "RELATION_TARGET_NOT_FOUND", "源资产或目标对象不存在")
    if body.relation_type.value == "trained_on" and target_collection and target_collection.get("kind") == "dataset_version" and not await db.datasets.find_one({"id": target_collection.get("dataset_id"), "deleted_at": None}):
        raise AppError(404, "DATASET_NOT_FOUND", "数据集不存在或已删除")
    type_error = relation_type_error(
        source, target_asset or target_collection or {}, body.relation_type.value
    )
    if type_error:
        code, message = type_error
        raise AppError(422, code, message)


@router.post("", status_code=201)
async def create_relation(
    body: RelationCreate, request: Request, user: RelationWriteUser
) -> dict[str, Any]:
    return await _create_relation(body, request.state.request_id, user)


async def _create_relation(body: RelationCreate, request_id: str, user: dict[str, Any]) -> dict[str, Any]:
    await validate_relation(body)
    lock_token = None
    if body.relation_type.value == "annotates":
        lock_token = new_id()
        acquired = await db.assets.update_one(
            {"id": body.source_id, "type": "annotation", "archived_at": None,
             "$or": [{"relation_write_token": None}, {"relation_write_expires_at": {"$lte": now()}}]},
            {"$set": {"relation_write_token": lock_token, "relation_write_expires_at": now() + timedelta(minutes=2)}},
        )
        if not acquired.modified_count:
            raise AppError(409, "ANNOTATION_RELATION_BUSY", "标注关联正在修改，请稍后重试")
    try:
        return await _create_relation_locked(body, request_id, user)
    finally:
        if lock_token:
            await db.assets.update_one({"id": body.source_id, "relation_write_token": lock_token}, {"$unset": {"relation_write_token": "", "relation_write_expires_at": ""}})


async def _create_relation_locked(body: RelationCreate, request_id: str, user: dict[str, Any]) -> dict[str, Any]:
    if body.relation_type.value == "annotates":
        existing_target = await db.relations.find_one({"source_id": body.source_id, "relation_type": "annotates", "status": "active", "target_id": {"$ne": body.target_id}})
        if existing_target:
            raise AppError(409, "ANNOTATION_ALREADY_LINKED", "一份标注只能关联一张图片", {"target_id": existing_target["target_id"]})
    previous = await db.relations.find_one(
        {
            "source_id": body.source_id,
            "target_id": body.target_id,
            "relation_type": body.relation_type.value,
        },
        sort=[("revision", DESCENDING)],
    )
    if previous and previous["status"] == "active":
        raise AppError(409, "RELATION_EXISTS", "该关联关系已经存在")
    relation = {
        "id": new_id(),
        "source_id": body.source_id,
        "target_id": body.target_id,
        "relation_type": body.relation_type.value,
        "provenance": body.provenance,
        "revision": (previous or {}).get("revision", 0) + 1,
        "status": "active",
        "created_by": user["id"],
        "created_by_name": user["username"],
        "created_at": now(),
    }
    await db.relations.insert_one(relation)
    if body.relation_type.value == "annotates":
        try:
            await add_annotation_to_image_datasets(body.source_id, body.target_id, user["id"])
        except Exception:
            await db.relations.delete_one({"id": relation["id"]})
            await sync_annotation_datasets(body.target_id, user["id"])
            raise
    await record_audit(
        actor=user,
        action="relation.created",
        object_type="relation",
        object_id=relation["id"],
        request_id=request_id,
    )
    return public_document(relation) or {}


@router.post("/annotation-link-jobs", status_code=202)
async def queue_annotation_links(
    body: AnnotationLinkJobRequest, request: Request, user: RelationWriteUser,
) -> dict[str, Any]:
    job_id = f"annotation-link:{user['id']}:{body.submission_id}"
    pairs = [pair.model_dump() for pair in body.pairs]
    job = {
        "_id": job_id, "id": job_id, "type": "annotation_link", "name": "自动关联标注",
        "state": "queued", "progress": 0, "owner_id": user["id"],
        "input": {"asset_count": len(pairs)}, "relation_pairs": pairs,
        "request_id": request.state.request_id, "created_at": now(), "updated_at": now(),
    }
    try:
        await db.jobs.insert_one(job)
    except DuplicateKeyError:
        previous = await db.jobs.find_one({"_id": job_id}, {"relation_pairs": 1, "state": 1})
        if previous is None or previous["relation_pairs"] != pairs:
            raise AppError(409, "ANNOTATION_JOB_CONFLICT", "提交内容已变化，请重新预检") from None
        return {"id": job_id, "state": previous["state"]}
    return {"id": job_id, "state": "queued"}


async def run_annotation_link_job(job: dict[str, Any], stop: asyncio.Event) -> None:
    query = {"id": job["id"], "state": "running"}
    pairs = job["relation_pairs"]
    result = {"linked": 0, "existing": 0, "failed": 0}
    failures = []
    try:
        actor = await db.users.find_one({"id": job["owner_id"], "status": "active"})
        if actor is None:
            raise AppError(403, "PERMISSION_DENIED", "任务提交人已停用")
        ensure_action_access(actor, "relation_manage")
        for index, pair in enumerate(pairs, 1):
            if stop.is_set():
                await db.jobs.update_one(query, {"$set": {"state": "queued", "updated_at": now(), "progress": 0}})
                return
            try:
                await _create_relation(
                    RelationCreate(**pair, relation_type="annotates", provenance={"source": "filename-match"}),
                    job["request_id"], actor,
                )
                result["linked"] += 1
            except AppError as exc:
                if exc.code == "RELATION_EXISTS":
                    result["existing"] += 1
                else:
                    result["failed"] += 1
                    if len(failures) < 20:
                        failures.append({**pair, "code": exc.code, "message": exc.message})
            if index % 20 == 0:
                await db.jobs.update_one(query, {"$set": {
                    "progress": int(index * 100 / len(pairs)), "updated_at": now(), "result": result,
                }})
        state = "failed" if result["failed"] == len(pairs) else "succeeded"
        error = {"code": "ANNOTATION_LINK_FAILED", "message": failures[0]["message"]} if state == "failed" else None
    except Exception:
        logger.exception("Annotation link job failed")
        state = "failed"
        error = {"code": "ANNOTATION_LINK_FAILED", "message": "后台关联未完成，可重新预检剩余标注"}
    await db.jobs.update_one(query, {"$set": {
        "state": state, "progress": 100 if state == "succeeded" else 0,
        "result": {**result, "failures": failures}, "error": error,
        "updated_at": now(), "expires_at": now() + timedelta(days=30),
    }})


async def consume_annotation_link_jobs(stop: asyncio.Event) -> None:
    while not stop.is_set():
        try:
            job = await db.jobs.find_one_and_update(
                {"type": "annotation_link", "state": "queued"},
                {"$set": {"state": "running", "updated_at": now()}}, sort=[("created_at", ASCENDING)],
            )
            if job:
                await run_annotation_link_job(job, stop)
                continue
        except Exception:
            logger.exception("Unable to process annotation link queue")
        try:
            await asyncio.wait_for(stop.wait(), timeout=1)
        except TimeoutError:
            pass


@router.post("/batch")
async def create_relations(
    body: RelationBatchRequest, request: Request, user: RelationWriteUser
) -> dict[str, Any]:
    succeeded, failed = [], []
    for item in body.relations:
        try:
            relation = await create_relation(item, request, user)
            succeeded.append(relation)
        except AppError as exc:
            failed.append(
                {
                    "source_id": item.source_id,
                    "target_id": item.target_id,
                    "code": exc.code,
                    "message": exc.message,
                }
            )
    return {"succeeded": succeeded, "failed": failed}


@router.post("/preview")
async def preview_relations(body: RelationBatchRequest, user: RelationReadUser) -> dict[str, Any]:
    groups: dict[str, list[dict[str, Any]]] = {"ready": [], "existing": [], "invalid": []}
    pending_annotation_targets: dict[str, str] = {}
    for item in body.relations:
        result = await preview_relation_item(item)
        if result["code"] == "READY" and item.relation_type.value == "annotates":
            previous_target = pending_annotation_targets.get(item.source_id)
            if previous_target and previous_target != item.target_id:
                result = {**result, "code": "ANNOTATION_ALREADY_LINKED", "message": "同一批次中一份标注只能关联一张图片", "existing_target_id": previous_target}
            else:
                pending_annotation_targets[item.source_id] = item.target_id
        if result["code"] == "READY":
            groups["ready"].append(result)
        elif result["code"] == "RELATION_EXISTS":
            groups["existing"].append(result)
        else:
            groups["invalid"].append(result)
    return {**groups, "counts": {key: len(value) for key, value in groups.items()}}


@router.post("/annotation-match-preview")
async def preview_annotation_matches(
    body: AnnotationMatchPreviewRequest, user: RelationReadUser
) -> dict[str, Any]:
    requested_image_ids = list(dict.fromkeys(body.image_ids))
    requested_annotation_ids = list(dict.fromkeys(body.annotation_ids))
    scan_all = not requested_image_ids and not requested_annotation_ids
    requested_ids = [*requested_image_ids, *requested_annotation_ids]
    projection = {"_id": 0, "id": 1, "name": 1, "type": 1, "tags": 1, "media.image_refs": 1}
    relation_query: dict[str, Any] = {"relation_type": "annotates", "status": "active"}
    if not scan_all:
        relation_query["source_id"] = {"$in": requested_annotation_ids}
    active_relations = [
        item async for item in db.relations.find(relation_query, {"_id": 0, "id": 1, "source_id": 1, "target_id": 1})
    ]
    existing_pairs = {(item["source_id"], item["target_id"]): item for item in active_relations}
    annotation_targets = {item["source_id"]: item["target_id"] for item in active_relations}
    assets: dict[str, dict[str, Any]] = {}
    if requested_ids:
        assets = {
            item["id"]: item
            async for item in db.assets.find(
                {"id": {"$in": requested_ids}, "archived_at": None},
                projection,
            )
        }

    invalid = []
    for asset_id, expected_type, message in [
        *[(item, "image", "图片不存在、已删除或类型不正确") for item in requested_image_ids],
        *[
            (item, "annotation", "标注不存在、已删除或类型不正确")
            for item in requested_annotation_ids
        ],
    ]:
        asset = assets.get(asset_id)
        if asset is None or asset.get("type") != expected_type:
            invalid.append({"id": asset_id, "expected_type": expected_type, "message": message})

    all_assets = [
        item
        async for item in db.assets.find(
            {"type": "annotation" if body.unlinked_only else {"$in": ["image", "annotation"]}, "archived_at": None},
            projection,
        )
        if not body.unlinked_only or item["id"] not in annotation_targets
    ] if scan_all else list(assets.values())
    selected_images = (
        [item for item in all_assets if item["type"] == "image"]
        if scan_all
        else [
            assets[item]
            for item in requested_image_ids
            if assets.get(item, {}).get("type") == "image"
        ]
    )
    selected_annotations = (
        [item for item in all_assets if item["type"] == "annotation"]
        if scan_all
        else [
            assets[item]
            for item in requested_annotation_ids
            if assets.get(item, {}).get("type") == "annotation"
        ]
    )

    if body.unlinked_only and not scan_all:
        selected_annotations = [item for item in selected_annotations if item["id"] not in annotation_targets]

    claims_by_stem: dict[str, list[dict[str, Any]]] = {}
    for annotation in selected_annotations:
        references = annotation.get("media", {}).get("image_refs") or [annotation["name"]]
        stems = {filename_stem(str(reference)) for reference in references if reference}
        for stem in stems:
            claims_by_stem.setdefault(stem, []).append(annotation)

    images_by_stem: dict[str, list[dict[str, Any]]] = {}
    if scan_all and body.unlinked_only and claims_by_stem:
        async for image in db.assets.find({"type": "image", "archived_at": None}, projection):
            stem = filename_stem(image["name"])
            if stem in claims_by_stem:
                images_by_stem.setdefault(stem, []).append(image)
    else:
        for image in selected_images:
            stem = filename_stem(image["name"])
            if not body.unlinked_only or stem in claims_by_stem:
                images_by_stem.setdefault(stem, []).append(image)
    candidate_stems = images_by_stem.keys() | claims_by_stem.keys()
    planned_targets: dict[str, str] = {}
    ready = []
    existing = []
    image_conflicts = []
    annotation_conflicts = []
    conflicted_annotation_ids: set[str] = set()
    unmatched_images = []
    unmatched_image_count = 0
    matched_annotation_ids: set[str] = set()

    for stem in sorted(candidate_stems):
        images = images_by_stem.get(stem, [])
        annotations = claims_by_stem.get(stem, [])
        if len(images) > 1:
            image_conflicts.append(
                {"stem": stem, "items": [relation_asset_summary(item) for item in images]}
            )
            continue
        if len(annotations) > 1:
            conflicted_annotation_ids.update(item["id"] for item in annotations)
            annotation_conflicts.append(
                {
                    "stem": stem,
                    "items": [relation_asset_summary(item) for item in annotations],
                }
            )
            continue
        if not images:
            continue
        image = images[0]
        if not annotations:
            unmatched_image_count += 1
            if body.diagnostic_limit is None or len(unmatched_images) < body.diagnostic_limit:
                unmatched_images.append(relation_asset_summary(image))
            continue
        annotation = annotations[0]
        matched_annotation_ids.add(annotation["id"])
        pair = {
            "source": relation_asset_summary(annotation),
            "target": relation_asset_summary(image),
            "relation_type": "annotates",
        }
        previous = existing_pairs.get((annotation["id"], image["id"]))
        if previous:
            existing.append({**pair, "existing_relation_id": (previous or {}).get("id")})
        elif (annotation_targets.get(annotation["id"]) or planned_targets.get(annotation["id"])) not in {None, image["id"]}:
            conflicted_annotation_ids.add(annotation["id"])
            annotation_conflicts.append({"stem": stem, "items": [relation_asset_summary(annotation)], "message": "一份标注只能关联一张图片"})
        else:
            planned_targets[annotation["id"]] = image["id"]
            ready.append(pair)

    await attach_annotation_dataset_effects(ready)
    unmatched_annotation_assets = [
        item for item in selected_annotations
        if item["id"] not in matched_annotation_ids and item["id"] not in conflicted_annotation_ids
    ]
    unmatched_annotations = [relation_asset_summary(item) for item in unmatched_annotation_assets[:body.diagnostic_limit]]
    groups = {
        "ready": ready,
        "existing": existing,
        "image_conflicts": image_conflicts,
        "annotation_conflicts": annotation_conflicts,
        "unmatched_images": unmatched_images,
        "unmatched_annotations": unmatched_annotations,
        "invalid": invalid,
    }
    counts = {key: len(items) for key, items in groups.items()}
    counts["unmatched_images"] = unmatched_image_count
    counts["unmatched_annotations"] = len(unmatched_annotation_assets)
    if body.diagnostic_limit is not None:
        for key in ("existing", "image_conflicts", "annotation_conflicts"):
            groups[key] = groups[key][:body.diagnostic_limit]
        for key in ("image_conflicts", "annotation_conflicts"):
            for conflict in groups[key]:
                conflict["item_count"] = len(conflict["items"])
                conflict["items"] = conflict["items"][:body.diagnostic_limit]
    return {**groups, "counts": counts}


@router.get("")
async def list_relations(
    user: RelationReadUser,
    q: str = "",
    asset_id: str = "",
    relation_type: RelationFilterType | None = None,
    created_by: str = "",
    status: RelationStatus | None = Query(None),
    created_from: str | None = None,
    created_to: str | None = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(10, ge=1, le=100),
) -> dict[str, Any]:
    clauses: list[dict[str, Any]] = [{"$or": [
        {"relation_type": "annotates"},
        {"relation_type": "trained_on"},
    ]}]
    if status:
        clauses.append({"status": getattr(status, "value", status)})
    if asset_id.strip():
        clauses.append({"$or": [
            {"source_id": asset_id.strip()}, {"target_id": asset_id.strip()},
        ]})
    if relation_type:
        clauses.append({"relation_type": getattr(relation_type, "value", relation_type)})
    if created_by.strip():
        clauses.append(
            {"created_by_name": {"$regex": re.escape(created_by.strip()), "$options": "i"}}
        )
    if created_from or created_to:
        date_condition: dict[str, Any] = {}
        try:
            if created_from:
                date_condition["$gte"] = datetime.fromisoformat(created_from)
            if created_to:
                date_condition["$lte"] = datetime.fromisoformat(created_to)
        except ValueError as exc:
            raise AppError(400, "INVALID_DATE_FILTER", "关系创建时间格式不正确") from exc
        clauses.append({"created_at": date_condition})
    if q.strip():
        keyword = re.escape(q.strip())
        matching_asset_ids = await db.assets.distinct(
            "id",
            {
                "$or": [
                    {"name": {"$regex": keyword, "$options": "i"}},
                    {"remark": {"$regex": keyword, "$options": "i"}},
                ]
            },
        )
        matching_collection_ids = await db.collections.distinct(
            "id", {"name": {"$regex": keyword, "$options": "i"}}
        )
        matching_version_ids = await db.dataset_versions.distinct(
            "id", {"name": {"$regex": keyword, "$options": "i"}}
        )
        clauses.append(
            {
                "$or": [
                    {"source_id": {"$in": matching_asset_ids}},
                    {"target_id": {"$in": [*matching_asset_ids, *matching_collection_ids, *matching_version_ids]}},
                ]
            }
        )
    query = {"$and": clauses} if clauses else {}
    total = await db.relations.count_documents(query)
    cursor = (
        db.relations.find(query)
        .sort("created_at", DESCENDING)
        .skip((page - 1) * page_size)
        .limit(page_size)
    )
    rows = [relation async for relation in cursor]
    source_ids = list({relation["source_id"] for relation in rows})
    target_ids = list({relation["target_id"] for relation in rows})
    asset_ids = list({*source_ids, *target_ids})
    assets = {
        item["id"]: item
        async for item in db.assets.find(
            {"id": {"$in": asset_ids}}, {"id": 1, "name": 1, "type": 1, "tags": 1}
        )
    } if asset_ids else {}
    missing_target_ids = [target_id for target_id in target_ids if target_id not in assets]
    versions = {
        item["id"]: item
        async for item in db.dataset_versions.find(
            {"id": {"$in": missing_target_ids}},
            {"id": 1, "name": 1, "kind": 1, "version": 1},
        )
    } if missing_target_ids else {}
    unresolved_ids = [target_id for target_id in missing_target_ids if target_id not in versions]
    collections = {
        item["id"]: item
        async for item in db.collections.find(
            {"id": {"$in": unresolved_ids}}, {"id": 1, "name": 1, "kind": 1}
        )
    } if unresolved_ids else {}
    items = []
    for relation in rows:
        source = assets.get(relation["source_id"])
        target = assets.get(relation["target_id"]) or versions.get(
            relation["target_id"]
        ) or collections.get(relation["target_id"])
        item = public_document(relation) or {}
        item.update(
            {
                "source_name": (source or {}).get("name", relation["source_id"]),
                "source_type": (source or {}).get("type", "asset"),
                "target_name": (target or {}).get("name", relation["target_id"]),
                "target_type": (target or {}).get("type", (target or {}).get("kind", "asset")),
                "source_summary": relation_asset_summary(source) if source else None,
                "target_summary": relation_asset_summary(target) if target else None,
            }
        )
        items.append(item)
    return {
        "items": items,
        "page": page,
        "page_size": page_size,
        "total": total,
    }


@router.get("/{relation_id}")
async def get_relation(relation_id: str, user: RelationReadUser) -> dict[str, Any]:
    relation = await db.relations.find_one({"id": relation_id})
    if relation is None:
        raise AppError(404, "RELATION_NOT_FOUND", "关联关系不存在")
    source = await db.assets.find_one({"id": relation["source_id"]})
    target = (
        await db.assets.find_one({"id": relation["target_id"]})
        or await db.dataset_versions.find_one({"id": relation["target_id"]})
        or await db.datasets.find_one({"id": relation["target_id"]})
        or await db.collections.find_one({"id": relation["target_id"]})
    )
    return {
        **(public_document(relation) or {}),
        "source": public_document(source),
        "target": public_document(target),
    }


@router.post("/{relation_id}/revoke")
async def revoke_relation(
    relation_id: str, body: RevokeRelationRequest, request: Request, user: RelationRevokeUser
) -> dict[str, Any]:
    relation = await db.relations.find_one({"id": relation_id})
    if relation is None:
        raise AppError(404, "RELATION_NOT_FOUND", "关联关系不存在")
    if relation["status"] == "revoked":
        return public_document(relation) or {}
    collection = await db.collections.find_one(
        {"id": relation["target_id"], "frozen_at": {"$ne": None}}
    )
    if collection and relation["relation_type"] == "contains":
        raise AppError(409, "RELATION_IMMUTABLE", "冻结数据集成员关系不可撤销，请创建新版本")
    if relation["relation_type"] == "annotates":
        dataset_effects = await annotation_dataset_effect(relation["source_id"], relation["target_id"], exclude_relation_id=relation_id)
    else:
        dataset_effects = []
    changes = {
        "status": "revoked",
        "revoked_at": now(),
        "revoked_by": user["id"],
        "revoke_reason": body.reason,
        "replacement_relation_id": body.replacement_relation_id,
    }
    await db.relations.update_one({"id": relation_id, "status": "active"}, {"$set": changes})
    if relation["relation_type"] == "annotates":
        try:
            await sync_annotation_datasets(relation["target_id"], user["id"])
        except Exception:
            await db.relations.update_one({"id": relation_id}, {"$set": {"status": "active"}, "$unset": {"revoked_at": "", "revoked_by": "", "revoke_reason": "", "replacement_relation_id": ""}})
            await sync_annotation_datasets(relation["target_id"], user["id"])
            raise
    await record_audit(
        actor=user,
        action="relation.revoked",
        object_type="relation",
        object_id=relation_id,
        request_id=request.state.request_id,
        changes={"reason": body.reason, "dataset_effects": dataset_effects},
    )
    return public_document(await db.relations.find_one({"id": relation_id})) or {}


@router.get("/{relation_id}/revoke-preview")
async def preview_revoke_relation(relation_id: str, user: RelationReadUser) -> dict[str, Any]:
    relation = await db.relations.find_one({"id": relation_id, "status": "active"})
    if relation is None:
        raise AppError(404, "RELATION_NOT_FOUND", "关联关系不存在或已撤销")
    effects = await annotation_dataset_effect(relation["source_id"], relation["target_id"], exclude_relation_id=relation_id) if relation["relation_type"] == "annotates" else []
    return {"relation_id": relation_id, "dataset_effects": effects}


@router.get("/graph/{asset_id}")
async def relation_graph(
    asset_id: str,
    user: RelationReadUser,
    depth: int = Query(2, ge=1, le=4),
    member_limit: int = Query(500, ge=0, le=500),
) -> dict[str, Any]:
    nodes: dict[str, dict[str, Any]] = {}
    edges: dict[str, dict[str, Any]] = {}
    frontier = {asset_id}
    visited: set[str] = set()
    for _ in range(depth):
        if not frontier:
            break
        cursor = db.relations.find(
            {
                "status": "active",
                "$or": [
                    {"source_id": {"$in": list(frontier)}},
                    {"target_id": {"$in": list(frontier)}},
                ],
            }
        )
        next_frontier: set[str] = set()
        async for relation in cursor:
            edge = public_document(relation) or {}
            source = (
                await db.assets.find_one({"id": relation["source_id"]})
                or await db.dataset_versions.find_one({"id": relation["source_id"]})
                or await db.datasets.find_one({"id": relation["source_id"]})
                or await db.collections.find_one({"id": relation["source_id"]})
            )
            target = (
                await db.assets.find_one({"id": relation["target_id"]})
                or await db.dataset_versions.find_one({"id": relation["target_id"]})
                or await db.datasets.find_one({"id": relation["target_id"]})
                or await db.collections.find_one({"id": relation["target_id"]})
            )
            if relation.get("relation_type") == "trained_on" and (target or {}).get("kind") != "dataset_version":
                continue
            edge.update(
                {
                    "source_name": (source or {}).get("name", relation["source_id"]),
                    "source_type": (source or {}).get("type", (source or {}).get("kind", "asset")),
                    "target_name": (target or {}).get("name", relation["target_id"]),
                    "target_type": (target or {}).get("type", (target or {}).get("kind", "asset")),
                }
            )
            edges[relation["id"]] = edge
            next_frontier.update([relation["source_id"], relation["target_id"]])
        visited.update(frontier)
        frontier = next_frontier - visited
    ids = list(visited | frontier)
    async for asset in db.assets.find({"id": {"$in": ids}}):
        nodes[asset["id"]] = public_document(asset) or {}
    async for collection in db.collections.find({"id": {"$in": ids}}):
        nodes[collection["id"]] = public_document(collection) or {}
    async for dataset in db.datasets.find({"id": {"$in": ids}}):
        nodes[dataset["id"]] = public_document(dataset) or {}
    version_rows = await db.dataset_versions.find({"id": {"$in": ids}}).to_list(length=len(ids))
    version_ids = [item["id"] for item in version_rows]
    version_counts: dict[str, dict[str, int]] = {}
    if version_ids:
        pipeline = [
            {"$match": {"version_id": {"$in": version_ids}}},
            {"$group": {"_id": {"version_id": "$version_id", "type": "$snapshot.type"}, "count": {"$sum": 1}}},
        ]
        version_count_cursor = await db.dataset_version_memberships.aggregate(pipeline)
        async for row in version_count_cursor:
            version_counts.setdefault(row["_id"]["version_id"], {})[row["_id"]["type"]] = row["count"]
    dataset_ids = list({item.get("dataset_id") for item in version_rows if item.get("dataset_id")})
    dataset_names = {
        item["id"]: item.get("name", item["id"])
        async for item in db.datasets.find({"id": {"$in": dataset_ids}}, {"id": 1, "name": 1})
    }
    for version in version_rows:
        node = public_document(version) or {}
        node["dataset_name"] = dataset_names.get(version.get("dataset_id"), version.get("name", "数据集"))
        node["counts"] = version_counts.get(version["id"], {})
        nodes[version["id"]] = node
    member_total = 0
    members_truncated = False
    if version_ids and member_limit:
        member_query = {"version_id": {"$in": version_ids}}
        member_total = await db.dataset_version_memberships.count_documents(member_query)
        memberships = await (
            db.dataset_version_memberships.find(member_query)
            .sort([("version_id", ASCENDING), ("asset_id", ASCENDING)])
            .limit(member_limit)
            .to_list(length=member_limit)
        )
        members_truncated = member_total > len(memberships)
        member_ids = list({item["asset_id"] for item in memberships})
        member_assets = {item["id"]: item for item in await db.assets.find({"id": {"$in": member_ids}}).to_list(length=None)}
        for membership in memberships:
            asset = member_assets.get(membership["asset_id"])
            if asset is None:
                continue
            nodes[asset["id"]] = public_document(asset) or {}
            key = f"member:{membership['version_id']}:{asset['id']}"
            edges[key] = {"id": key, "source_id": membership["version_id"], "target_id": asset["id"], "source_name": nodes[membership["version_id"]].get("name", membership["version_id"]), "target_name": asset.get("name", asset["id"]), "source_type": "dataset_version", "target_type": asset.get("type", "asset"), "relation_type": "contains", "status": "active", "derived": True, "read_only": True}
        async for relation in db.relations.find({"status": "active", "relation_type": "annotates", "source_id": {"$in": member_ids}, "target_id": {"$in": member_ids}}):
            source, target = member_assets.get(relation["source_id"]), member_assets.get(relation["target_id"])
            if source and target:
                edges[relation["id"]] = {**(public_document(relation) or {}), "source_name": source.get("name", source["id"]), "target_name": target.get("name", target["id"]), "source_type": source.get("type"), "target_type": target.get("type")}
    return {
        "nodes": list(nodes.values()),
        "edges": list(edges.values()),
        "member_total": member_total,
        "members_truncated": members_truncated,
        "member_limit": member_limit,
    }

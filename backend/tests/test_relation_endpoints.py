import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest

from app.errors import AppError
from app.routers import relations
from app.schemas import AnnotationMatchPreviewRequest, RelationBatchRequest, RelationCreate, RevokeRelationRequest


class Cursor:
    def __init__(self, items):
        self.items = items

    def sort(self, *args):
        return self

    def skip(self, *args):
        return self

    def limit(self, *args):
        return self

    async def to_list(self, **kwargs):
        return self.items

    def __aiter__(self):
        self.iterator = iter(self.items)
        return self

    async def __anext__(self):
        try:
            return next(self.iterator)
        except StopIteration:
            raise StopAsyncIteration


def request():
    return SimpleNamespace(state=SimpleNamespace(request_id="request-1"))


def user():
    return {"id": "user-1", "username": "管理员"}


@pytest.mark.asyncio
async def test_annotation_link_job_reuses_relation_creation_and_reports_partial_failure(monkeypatch):
    create = AsyncMock(side_effect=[{}, AppError(409, "RELATION_EXISTS", "已存在"), AppError(404, "MISSING", "已归档")])
    update_job = AsyncMock()
    monkeypatch.setattr(relations, "_create_relation", create)
    monkeypatch.setattr(relations, "db", SimpleNamespace(
        users=SimpleNamespace(find_one=AsyncMock(return_value={**user(), "roles": ["admin"]})),
        jobs=SimpleNamespace(update_one=update_job),
    ))
    pairs = [{"source_id": f"ann-{index}", "target_id": "image"} for index in range(3)]
    await relations.run_annotation_link_job(
        {"id": "job", "owner_id": "user-1", "request_id": "req", "relation_pairs": pairs}, asyncio.Event(),
    )

    assert create.await_count == 3
    assert create.await_args_list[0].args[0].relation_type.value == "annotates"
    assert create.await_args_list[0].args[1] == "req"
    state = update_job.await_args.args[1]["$set"]
    assert state["state"] == "succeeded"
    assert state["result"] == {
        "linked": 1, "existing": 1, "failed": 1,
        "failures": [{**pairs[2], "code": "MISSING", "message": "已归档"}],
    }


@pytest.mark.asyncio
@pytest.mark.parametrize("has_unlinked", [False, True])
async def test_unlinked_auto_match_skips_active_annotations_and_unrelated_images(monkeypatch, has_unlinked):
    annotations = [{"id": "linked", "name": "sample.json", "type": "annotation"}]
    if has_unlinked:
        annotations.append({"id": "pending", "name": "sample.xml", "type": "annotation"})
    images = [
        {"id": "image", "name": "sample.jpg", "type": "image"},
        {"id": "noise", "name": "noise.jpg", "type": "image"},
    ]
    find_assets = Mock(side_effect=lambda query, _: Cursor(annotations if query["type"] == "annotation" else images))
    find_relations = Mock(return_value=Cursor([{"id": "r", "source_id": "linked", "target_id": "image"}]))
    monkeypatch.setattr(relations, "db", SimpleNamespace(
        assets=SimpleNamespace(find=find_assets),
        relations=SimpleNamespace(find=find_relations),
    ))
    monkeypatch.setattr(relations, "attach_annotation_dataset_effects", AsyncMock())
    result = await relations.preview_annotation_matches(AnnotationMatchPreviewRequest(unlinked_only=True), user())

    assert result["counts"]["existing"] == result["counts"]["unmatched_images"] == 0
    assert result["counts"]["annotation_conflicts"] == 0
    assert [item["source"]["id"] for item in result["ready"]] == (["pending"] if has_unlinked else [])
    assert find_assets.call_count == (2 if has_unlinked else 1)
    assert find_relations.call_args.args[0] == {"status": "active", "relation_type": "annotates"}


@pytest.mark.asyncio
async def test_new_annotation_updates_only_datasets_containing_target_image(monkeypatch):
    memberships = SimpleNamespace(
        distinct=AsyncMock(return_value=["live", "deleted"]),
        update_one=AsyncMock(return_value=SimpleNamespace(upserted_id="new-membership")),
        find_one=AsyncMock(return_value={"_id": 1}),
    )
    datasets = SimpleNamespace(
        find=Mock(return_value=Cursor([{"id": "live"}])),
        update_one=AsyncMock(),
    )
    monkeypatch.setattr(relations, "db", SimpleNamespace(
        assets=SimpleNamespace(count_documents=AsyncMock(return_value=2)),
        datasets=datasets, dataset_memberships=memberships,
    ))
    await relations.add_annotation_to_image_datasets("annotation", "image", "user")
    key = {"dataset_id": "live", "asset_id": "annotation"}
    memberships.distinct.assert_awaited_once_with("dataset_id", {"asset_id": "image"})
    datasets.find.assert_called_once_with({"id": {"$in": ["live", "deleted"]}, "deleted_at": None}, {"id": 1})
    assert memberships.update_one.call_args.args[0] == key
    assert memberships.update_one.call_args.kwargs == {"upsert": True}
    datasets.update_one.assert_awaited_once()


@pytest.mark.asyncio
async def test_auto_match_batches_dataset_effects_and_limits_only_diagnostics(monkeypatch):
    assets = [
        {"id": "img-a", "name": "a.jpg", "type": "image"},
        {"id": "ann-a", "name": "other.xml", "type": "annotation", "media": {"image_refs": ["A.JPG"]}},
        {"id": "img-b", "name": "b.jpg", "type": "image"},
        {"id": "ann-b", "name": "b.xml", "type": "annotation"},
        {"id": "img-c", "name": "c.jpg", "type": "image"},
        {"id": "img-d", "name": "d.jpg", "type": "image"},
    ]
    memberships = Mock(return_value=Cursor([
        {"asset_id": "img-a", "dataset_id": "already"},
        {"asset_id": "ann-a", "dataset_id": "already"},
        {"asset_id": "img-a", "dataset_id": "live"},
        {"asset_id": "img-b", "dataset_id": "live"},
        {"asset_id": "img-b", "dataset_id": "deleted"},
    ]))
    datasets = Mock(return_value=Cursor([{"id": "already"}, {"id": "live", "name": "Live"}]))
    monkeypatch.setattr(relations, "db", SimpleNamespace(
        assets=SimpleNamespace(find=Mock(return_value=Cursor(assets))),
        relations=SimpleNamespace(find=Mock(return_value=Cursor([]))),
        dataset_memberships=SimpleNamespace(find=memberships),
        datasets=SimpleNamespace(find=datasets),
    ))
    result = await relations.preview_annotation_matches(AnnotationMatchPreviewRequest(diagnostic_limit=1), user())

    assert result["counts"]["ready"] == len(result["ready"]) == 2
    assert result["counts"]["unmatched_images"] == 2
    assert [item["id"] for item in result["unmatched_images"]] == ["img-c"]
    for pair, annotation_id in zip(result["ready"], ("ann-a", "ann-b"), strict=True):
        assert pair["dataset_effects"] == [
            {"dataset_id": "live", "dataset_name": "Live", "added": [annotation_id], "removed": []}
        ]
    memberships.assert_called_once()
    datasets.assert_called_once()


@pytest.mark.asyncio
async def test_create_relation_increments_revision_and_records_audit(monkeypatch):
    store = SimpleNamespace(
        find_one=AsyncMock(return_value={"revision": 2, "status": "revoked"}),
        insert_one=AsyncMock(),
    )
    validate = AsyncMock()
    audit = AsyncMock()
    monkeypatch.setattr(relations, "db", SimpleNamespace(relations=store))
    monkeypatch.setattr(relations, "validate_relation", validate)
    monkeypatch.setattr(relations, "record_audit", audit)
    monkeypatch.setattr(relations, "new_id", lambda: "relation-3")

    result = await relations.create_relation(
        RelationCreate(source_id="model-1", target_id="version-1", relation_type="trained_on"),
        request(), user(),
    )

    assert result["id"] == "relation-3"
    assert result["revision"] == 3
    store.insert_one.assert_awaited_once()
    audit.assert_awaited_once()


@pytest.mark.asyncio
async def test_create_relation_rejects_active_duplicate(monkeypatch):
    store = SimpleNamespace(find_one=AsyncMock(return_value={"revision": 1, "status": "active"}))
    monkeypatch.setattr(relations, "db", SimpleNamespace(relations=store))
    monkeypatch.setattr(relations, "validate_relation", AsyncMock())

    with pytest.raises(AppError) as exc_info:
        await relations.create_relation(
            RelationCreate(source_id="model-1", target_id="version-1", relation_type="trained_on"),
            request(), user(),
        )
    assert exc_info.value.code == "RELATION_EXISTS"


@pytest.mark.asyncio
async def test_new_annotation_relation_rejects_second_image(monkeypatch):
    store = SimpleNamespace(find_one=AsyncMock(return_value={"target_id": "image-1"}))
    monkeypatch.setattr(relations, "db", SimpleNamespace(relations=store))
    with pytest.raises(AppError) as error:
        await relations._create_relation_locked(
            RelationCreate(source_id="annotation-1", target_id="image-2", relation_type="annotates"),
            request().state.request_id, user(),
        )
    assert error.value.code == "ANNOTATION_ALREADY_LINKED"


@pytest.mark.asyncio
async def test_create_relations_reports_partial_failure(monkeypatch):
    created = AsyncMock(side_effect=[{"id": "ok"}, AppError(422, "BAD", "无效关系")])
    monkeypatch.setattr(relations, "create_relation", created)
    body = RelationBatchRequest(relations=[
        {"source_id": "a1", "target_id": "i1", "relation_type": "annotates"},
        {"source_id": "a2", "target_id": "i2", "relation_type": "annotates"},
    ])

    result = await relations.create_relations(body, request(), user())

    assert result["succeeded"] == [{"id": "ok"}]
    assert result["failed"][0]["code"] == "BAD"


@pytest.mark.asyncio
async def test_batch_preview_rejects_one_annotation_for_two_images(monkeypatch):
    monkeypatch.setattr(relations, "preview_relation_item", AsyncMock(return_value={"code": "READY"}))
    body = RelationBatchRequest(relations=[
        {"source_id": "annotation", "target_id": "a", "relation_type": "annotates"},
        {"source_id": "annotation", "target_id": "b", "relation_type": "annotates"},
    ])
    result = await relations.preview_relations(body, user())
    assert result["counts"] == {"ready": 1, "existing": 0, "invalid": 1}
    assert result["invalid"][0]["code"] == "ANNOTATION_ALREADY_LINKED"


@pytest.mark.asyncio
async def test_preview_relations_groups_all_results(monkeypatch):
    preview = AsyncMock(side_effect=[
        {"code": "READY"}, {"code": "RELATION_EXISTS"}, {"code": "SELF_RELATION"},
    ])
    monkeypatch.setattr(relations, "preview_relation_item", preview)
    body = RelationBatchRequest(relations=[
        {"source_id": f"a{index}", "target_id": f"i{index}", "relation_type": "annotates"}
        for index in range(3)
    ])

    result = await relations.preview_relations(body, user())

    assert result["counts"] == {"ready": 1, "existing": 1, "invalid": 1}


@pytest.mark.asyncio
async def test_get_relation_returns_resolved_objects(monkeypatch):
    relation_store = SimpleNamespace(find_one=AsyncMock(return_value={
        "id": "r1", "source_id": "a1", "target_id": "v1", "status": "active",
    }))
    assets = SimpleNamespace(find_one=AsyncMock(side_effect=[{"id": "a1", "name": "标注"}, None]))
    versions = SimpleNamespace(find_one=AsyncMock(return_value={"id": "v1", "name": "训练集 v1"}))
    empty = SimpleNamespace(find_one=AsyncMock(return_value=None))
    monkeypatch.setattr(relations, "db", SimpleNamespace(
        relations=relation_store, assets=assets, dataset_versions=versions,
        datasets=empty, collections=empty,
    ))

    result = await relations.get_relation("r1", user())

    assert result["source"]["name"] == "标注"
    assert result["target"]["name"] == "训练集 v1"


@pytest.mark.asyncio
async def test_get_relation_rejects_missing_relation(monkeypatch):
    monkeypatch.setattr(relations, "db", SimpleNamespace(
        relations=SimpleNamespace(find_one=AsyncMock(return_value=None))
    ))
    with pytest.raises(AppError) as exc_info:
        await relations.get_relation("missing", user())
    assert exc_info.value.code == "RELATION_NOT_FOUND"


@pytest.mark.asyncio
async def test_revoke_relation_is_idempotent(monkeypatch):
    revoked = {"id": "r1", "status": "revoked"}
    monkeypatch.setattr(relations, "db", SimpleNamespace(
        relations=SimpleNamespace(find_one=AsyncMock(return_value=revoked))
    ))
    assert await relations.revoke_relation(
        "r1", RevokeRelationRequest(reason="重复请求"), request(), user()
    ) == revoked


@pytest.mark.asyncio
async def test_revoke_active_relation_updates_and_audits(monkeypatch):
    active = {"id": "r1", "source_id": "model-1", "target_id": "version-1", "relation_type": "trained_on", "status": "active"}
    revoked = {**active, "status": "revoked", "revoke_reason": "不再使用"}
    store = SimpleNamespace(
        find_one=AsyncMock(side_effect=[active, revoked]),
        update_one=AsyncMock(),
    )
    audit = AsyncMock()
    monkeypatch.setattr(relations, "db", SimpleNamespace(
        relations=store, collections=SimpleNamespace(find_one=AsyncMock(return_value=None))
    ))
    monkeypatch.setattr(relations, "record_audit", audit)

    result = await relations.revoke_relation(
        "r1", RevokeRelationRequest(reason="不再使用"), request(), user()
    )

    assert result["status"] == "revoked"
    store.update_one.assert_awaited_once()
    audit.assert_awaited_once()


@pytest.mark.asyncio
async def test_preview_revoke_relation_returns_dataset_effects(monkeypatch):
    relation = {"id": "r1", "source_id": "a1", "target_id": "i1", "relation_type": "annotates", "status": "active"}
    effect = AsyncMock(return_value=[{"dataset_id": "d1", "removed": ["a1"]}])
    monkeypatch.setattr(relations, "db", SimpleNamespace(
        relations=SimpleNamespace(find_one=AsyncMock(return_value=relation))
    ))
    monkeypatch.setattr(relations, "annotation_dataset_effect", effect)

    result = await relations.preview_revoke_relation("r1", user())

    assert result["dataset_effects"][0]["dataset_id"] == "d1"
    effect.assert_awaited_once_with("a1", "i1", exclude_relation_id="r1")


@pytest.mark.asyncio
async def test_list_relations_applies_filters_and_resolves_names(monkeypatch):
    relation = {
        "id": "r1", "source_id": "a1", "target_id": "v1", "relation_type": "trained_on",
        "status": "active", "created_by_name": "管理员",
    }
    relation_store = SimpleNamespace(
        count_documents=AsyncMock(return_value=1),
        find=lambda *args, **kwargs: Cursor([relation]),
    )
    assets = SimpleNamespace(
        distinct=AsyncMock(return_value=["a1"]),
        find=lambda *args, **kwargs: Cursor([
            {"id": "a1", "name": "模型", "type": "model"}
        ]),
    )
    versions = SimpleNamespace(
        distinct=AsyncMock(return_value=["v1"]),
        find=lambda *args, **kwargs: Cursor([
            {"id": "v1", "name": "训练集 v1", "kind": "dataset_version"}
        ]),
    )
    collections = SimpleNamespace(
        distinct=AsyncMock(return_value=[]), find=lambda *args, **kwargs: Cursor([])
    )
    monkeypatch.setattr(relations, "db", SimpleNamespace(
        relations=relation_store, assets=assets, dataset_versions=versions, collections=collections,
    ))

    result = await relations.list_relations(
        user(), q="训练", asset_id="a1", relation_type="trained_on", created_by="管理", status="active",
        created_from="2026-01-01T00:00:00", created_to="2026-12-31T23:59:59",
        page=1, page_size=10,
    )

    assert result["total"] == 1
    assert result["items"][0]["source_name"] == "模型"
    assert result["items"][0]["target_name"] == "训练集 v1"
    assert {"$or": [{"source_id": "a1"}, {"target_id": "a1"}]} in relation_store.count_documents.call_args.args[0]["$and"]


@pytest.mark.asyncio
async def test_list_relations_rejects_invalid_date(monkeypatch):
    monkeypatch.setattr(relations, "db", SimpleNamespace(
        dataset_versions=SimpleNamespace(distinct=AsyncMock(return_value=[]))
    ))
    with pytest.raises(AppError) as exc_info:
        await relations.list_relations(user(), created_from="not-a-date")
    assert exc_info.value.code == "INVALID_DATE_FILTER"


@pytest.mark.asyncio
async def test_relation_graph_returns_connected_assets(monkeypatch):
    relation = {
        "id": "r1", "source_id": "a1", "target_id": "i1",
        "relation_type": "annotates", "status": "active",
    }
    asset_rows = [
        {"id": "a1", "name": "标注", "type": "annotation"},
        {"id": "i1", "name": "图片", "type": "image"},
    ]
    assets = SimpleNamespace(
        find_one=AsyncMock(side_effect=[asset_rows[0], asset_rows[1]]),
        find=lambda *args, **kwargs: Cursor(asset_rows),
    )
    empty = SimpleNamespace(
        find_one=AsyncMock(return_value=None),
        find=lambda *args, **kwargs: Cursor([]),
    )
    versions = SimpleNamespace(
        find_one=AsyncMock(return_value=None),
        find=lambda *args, **kwargs: Cursor([]),
    )
    monkeypatch.setattr(relations, "db", SimpleNamespace(
        relations=SimpleNamespace(find=lambda *args, **kwargs: Cursor([relation])),
        assets=assets, collections=empty, datasets=empty, dataset_versions=versions,
    ))

    result = await relations.relation_graph("a1", user(), depth=1, member_limit=0)

    assert {item["id"] for item in result["nodes"]} == {"a1", "i1"}
    assert result["edges"][0]["relation_type"] == "annotates"
    assert result["member_total"] == 0

import json
import zipfile

import pytest
from worker.tasks import (
    cleanup_replaced_object,
    annotation_metadata,
    cvat_yolo_pairs,
    download_object,
    fail_asset,
    failure_details,
    inspect_supported_bundle,
    import_directory_tag_bundle,
    directory_tag_mapping,
    process_asset,
    sha256_file,
    sha256_object,
    yolo_archive_class_names,
    yolo_class_names,
)


def test_duplicate_process_delivery_does_not_run_twice(monkeypatch):
    updates = []

    class Jobs:
        def update_one(self, query, update):
            updates.append((query, update))
            return type("Result", (), {"modified_count": 0})()

    monkeypatch.setattr("worker.tasks.database", type("Database", (), {"jobs": Jobs()})())

    process_asset.run("job-1", "asset-1")

    assert len(updates) == 1
    assert updates[0][0] == {
        "id": "job-1",
        "state": {"$in": ["queued", "failed"]},
    }


def test_sha256_file(tmp_path):
    path = tmp_path / "sample.bin"
    path.write_bytes(b"cv-archive")
    assert sha256_file(path) == "d7751e53e4aa029c2cd138f07a3c3d4492df11dba3d4e761fd8cfb1ee195396d"


def test_sha256_object_streams_without_a_temporary_file(monkeypatch):
    calls = []

    class Response:
        def __init__(self):
            self.chunks = iter((b"cv-", b"archive", b""))

        def read(self, _size):
            return next(self.chunks)

        def close(self):
            calls.append("close")

        def release_conn(self):
            calls.append("release")

    class Storage:
        def get_object(self, bucket, object_key):
            calls.append((bucket, object_key))
            return Response()

    monkeypatch.setattr("worker.tasks.storage", Storage())
    assert sha256_object("models/sample.pt") == (
        "d7751e53e4aa029c2cd138f07a3c3d4492df11dba3d4e761fd8cfb1ee195396d"
    )
    assert calls == [("cv-assets", "models/sample.pt"), "close", "release"]


def test_download_object_writes_final_path_without_minio_part_file(tmp_path, monkeypatch):
    calls = []

    class Response:
        def __init__(self):
            self.chunks = iter((b"image-", b"bytes", b""))

        def read(self, _size):
            return next(self.chunks)

        def close(self):
            calls.append("close")

        def release_conn(self):
            calls.append("release")

    class Storage:
        def get_object(self, bucket, object_key):
            calls.append((bucket, object_key))
            return Response()

    monkeypatch.setattr("worker.tasks.storage", Storage())
    target = tmp_path / "sample.jpg"
    download_object("images/sample.jpg", target)
    assert target.read_bytes() == b"image-bytes"
    assert not list(tmp_path.glob("*.part.minio"))
    assert calls == [("cv-assets", "images/sample.jpg"), "close", "release"]


def test_parse_coco(tmp_path):
    path = tmp_path / "labels.json"
    path.write_text(
        json.dumps({"images": [{"id": 1}], "annotations": [{"id": 2}], "categories": []}),
        encoding="utf-8",
    )
    metadata = annotation_metadata(path)
    assert metadata["annotation_format"] == "COCO"
    assert metadata["image_count"] == 1
    assert metadata["annotation_count"] == 1
    assert metadata["shape_stats"]["ignored"] == 1


def test_recognize_common_annotation_files_without_rejecting_archive(tmp_path):
    xml_path = tmp_path / "annotations.xml"
    xml_path.write_text("<annotations />", encoding="utf-8")
    txt_path = tmp_path / "labels.txt"
    txt_path.write_text("0 0.5 0.5 0.2 0.2\n", encoding="utf-8")
    assert annotation_metadata(xml_path)["annotation_format"] == "XML / CVAT / VOC"
    assert annotation_metadata(txt_path)["annotation_format"] == "TXT / YOLO"


def test_parse_yolo_and_reject_invalid_rows(tmp_path):
    valid = tmp_path / "valid.zip"
    with zipfile.ZipFile(valid, "w") as archive:
        archive.writestr("labels/a.txt", "0 0.5 0.5 0.2 0.2\n")
    assert annotation_metadata(valid)["label_file_count"] == 1

    invalid = tmp_path / "invalid.zip"
    with zipfile.ZipFile(invalid, "w") as archive:
        archive.writestr("labels/a.txt", "0 1.2 0.5 0.2 0.2\n")
    with pytest.raises(ValueError, match="无效标注"):
        annotation_metadata(invalid)


def test_detect_cvat_yolo_image_label_pairs(tmp_path):
    package = tmp_path / "cvat.zip"
    with zipfile.ZipFile(package, "w") as archive:
        archive.writestr("Validation.txt", "images/Validation/a.jpg\n")
        archive.writestr("images/Validation/a.jpg", b"image")
        archive.writestr("labels/Validation/a.txt", "0 0.5 0.5 0.2 0.2\n")
        archive.writestr("labels/Validation/unmatched.txt", "0 0.5 0.5 0.2 0.2\n")
    assert cvat_yolo_pairs(package) == [("images/Validation/a.jpg", "labels/Validation/a.txt")]


def test_yolo_class_names_support_inline_yaml_and_cvat_obj_names(tmp_path):
    assert yolo_class_names(b"names: ['smoking', 'phone']\n") == ["smoking", "phone"]
    package = tmp_path / "classes.zip"
    with zipfile.ZipFile(package, "w") as archive:
        archive.writestr("obj.names", "smoking\nphone\n")
    with zipfile.ZipFile(package) as archive:
        assert yolo_archive_class_names(archive) == ["smoking", "phone"]


def test_plain_archive_is_not_a_cvat_import_candidate(tmp_path):
    package = tmp_path / "files.zip"
    with zipfile.ZipFile(package, "w") as archive:
        archive.writestr("documents/readme.txt", "ordinary archive")
    assert cvat_yolo_pairs(package) == []


def test_detect_directory_tag_images_without_annotation_files(tmp_path):
    package = tmp_path / "classified.zip"
    with zipfile.ZipFile(package, "w") as archive:
        archive.writestr("客户甲/圆形/出脚/a.png", b"image-a")
        archive.writestr("客户乙/矩形/未出脚/b.jpg", b"image-b")
    manifest = inspect_supported_bundle(package)
    assert manifest["format"] == "目录标签"
    assert manifest["directory_entries"] == {
        "客户甲/圆形/出脚/a.png": ("客户甲", "圆形", "出脚"),
        "客户乙/矩形/未出脚/b.jpg": ("客户乙", "矩形", "未出脚"),
    }


@pytest.mark.parametrize("entry", ["a.png", "客户甲/../a.png", "客户甲/圆形/出脚/多一层/a.png"])
def test_reject_invalid_directory_tag_paths(tmp_path, entry):
    package = tmp_path / "invalid.zip"
    with zipfile.ZipFile(package, "w") as archive:
        archive.writestr("客户甲/圆形/出脚/valid.png", b"image")
        archive.writestr(entry, b"image")
    with pytest.raises(ValueError, match="目录层级或路径"):
        inspect_supported_bundle(package)


def test_directory_tag_values_must_exist_and_map_unambiguously(monkeypatch):
    class Definitions:
        def __init__(self, rows):
            self.rows = rows

        def find(self, *_args):
            return self.rows

    from worker import tasks

    entries = {"客户甲/圆形/出脚/a.png": ("客户甲", "圆形", "出脚")}
    rows = [
        {"key": "customer", "name": "客户", "values": ["客户甲"]},
        {"key": "shape", "name": "形状", "values": ["圆形"]},
        {"key": "defect", "name": "缺陷类型", "values": ["出脚"]},
    ]
    monkeypatch.setattr(tasks, "database", type("Database", (), {"tag_definitions": Definitions(rows)})())
    assert directory_tag_mapping(entries) == {"客户甲": "customer", "圆形": "shape", "出脚": "defect"}
    rows.pop()
    with pytest.raises(ValueError, match="出脚"):
        directory_tag_mapping(entries)
    rows.append({"key": "defect", "name": "缺陷类型", "values": ["出脚"]})
    rows.append({"key": "scene", "name": "场景", "values": ["出脚"]})
    with pytest.raises(ValueError, match="同时属于多个标签"):
        directory_tag_mapping(entries)


def test_directory_import_attaches_each_level_to_image(monkeypatch, tmp_path):
    from worker import tasks

    package = tmp_path / "classified.zip"
    with zipfile.ZipFile(package, "w") as archive:
        archive.writestr("客户甲/圆形/出脚/a.png", b"image-a")
        archive.writestr("客户甲/圆形/未出脚/b.png", b"image-b")
    definitions = [
        {"key": "customer", "name": "客户", "values": ["客户甲"]},
        {"key": "shape", "name": "形状", "values": ["圆形"]},
        {"key": "defect", "name": "缺陷类型", "values": ["出脚", "未出脚"]},
    ]
    inserted = []
    stored = []

    class Collection:
        def __init__(self, rows=None):
            self.rows = rows or []

        def find(self, *_args):
            return self.rows

        def insert_one(self, item):
            inserted.append(item)

    class Storage:
        def put_object(self, _bucket, key, _stream, _size, **_kwargs):
            stored.append(key)

        def remove_object(self, _bucket, key):
            stored.remove(key)

    monkeypatch.setattr(tasks, "database", type("Database", (), {
        "tag_definitions": Collection(definitions), "assets": Collection(),
    })())
    monkeypatch.setattr(tasks, "storage", Storage())
    monkeypatch.setattr(tasks, "image_metadata", lambda _path, image_id: ({"width": 1, "height": 1}, f"previews/{image_id}.jpg"))
    monkeypatch.setattr(tasks, "WORKER_TEMP_DIR", tmp_path)
    result = import_directory_tag_bundle(package, {"id": "bundle", "created_by": "user", "tags": {"source": ["生产数据"]}},
                                         inspect_supported_bundle(package)["directory_entries"])
    assert result["image_count"] == result["tagged_image_count"] == 2
    assert result["annotation_count"] == result["relation_count"] == 0
    assert [item["tags"] for item in inserted] == [
        {"source": ["生产数据"], "customer": ["客户甲"], "shape": ["圆形"], "defect": ["出脚"]},
        {"source": ["生产数据"], "customer": ["客户甲"], "shape": ["圆形"], "defect": ["未出脚"]},
    ]
    assert len(stored) == 2


def test_directory_import_rolls_back_previous_images_on_failure(monkeypatch, tmp_path):
    from worker import tasks

    package = tmp_path / "classified.zip"
    with zipfile.ZipFile(package, "w") as archive:
        archive.writestr("客户甲/a.png", b"image-a")
        archive.writestr("客户甲/b.png", b"image-b")
    inserted = []
    stored = set()

    class Assets:
        def insert_one(self, item):
            inserted.append(item)

        def find(self, *_args):
            return list(inserted)

        def delete_many(self, *_args):
            inserted.clear()

    class Storage:
        def put_object(self, _bucket, key, *_args, **_kwargs):
            stored.add(key)

        def remove_object(self, _bucket, key):
            stored.discard(key)

    class Relations:
        def delete_many(self, *_args):
            pass

    monkeypatch.setattr(tasks, "database", type("Database", (), {
        "tag_definitions": type("Definitions", (), {"find": lambda self, *_args: [
            {"key": "customer", "name": "客户", "values": ["客户甲"]},
        ]})(),
        "assets": Assets(), "relations": Relations(),
    })())
    monkeypatch.setattr(tasks, "storage", Storage())
    monkeypatch.setattr(tasks, "WORKER_TEMP_DIR", tmp_path)
    calls = []

    def metadata(_path, image_id):
        calls.append(image_id)
        if len(calls) == 2:
            raise ValueError("图片内容无效")
        return {"width": 1, "height": 1}, f"previews/{image_id}.jpg"

    monkeypatch.setattr(tasks, "image_metadata", metadata)
    with pytest.raises(ValueError, match="图片内容无效"):
        import_directory_tag_bundle(package, {"id": "bundle", "created_by": "user"},
                                    inspect_supported_bundle(package)["directory_entries"])
    assert not inserted
    assert not stored


@pytest.mark.parametrize(
    ("document_name", "document", "expected"),
    [
        (
            "Annotations/a.xml",
            "<annotation><filename>a.jpg</filename><size><width>10</width><height>10</height></size></annotation>",
            "Pascal VOC",
        ),
        (
            "annotations.xml",
            '<annotations><image id="0" name="a.jpg" width="10" height="10"/></annotations>',
            "CVAT Images",
        ),
        (
            "annotations/instances.json",
            '{"images":[{"id":1,"file_name":"a.jpg","width":10,"height":10}],"annotations":[],"categories":[]}',
            "COCO",
        ),
    ],
)
def test_detect_supported_xml_and_coco_packages(tmp_path, document_name, document, expected):
    package = tmp_path / f"{expected}.zip"
    with zipfile.ZipFile(package, "w") as archive:
        archive.writestr("images/a.jpg", b"image")
        archive.writestr(document_name, document)
    manifest = inspect_supported_bundle(package)
    assert manifest["detected"] is True
    assert manifest["format"] == expected


def test_reject_package_with_multiple_annotation_formats(tmp_path):
    package = tmp_path / "mixed.zip"
    with zipfile.ZipFile(package, "w") as archive:
        archive.writestr("images/a.jpg", b"image")
        archive.writestr(
            "Annotations/a.xml",
            "<annotation><filename>a.jpg</filename><size><width>10</width><height>10</height></size></annotation>",
        )
        archive.writestr(
            "annotations/instances.json",
            '{"images":[{"id":1,"file_name":"a.jpg"}],"annotations":[],"categories":[]}',
        )
    with pytest.raises(ValueError, match="压缩包包含多种标注格式，请分别上传"):
        inspect_supported_bundle(package)


def test_permission_failure_has_readable_status():
    assert failure_details(PermissionError("denied")) == {
        "code": "PROCESS_PERMISSION_DENIED",
        "message": "处理目录没有读写权限",
    }


def test_asset_status_changes_to_failed_when_processing_stops(monkeypatch):
    updates = []

    class Assets:
        def update_one(self, query, update):
            updates.append((query, update))

    class Database:
        assets = Assets()

    monkeypatch.setattr("worker.tasks.database", Database())
    fail_asset("asset-1", PermissionError("denied"))
    assert updates[0][0] == {"id": "asset-1"}
    assert updates[0][1]["$set"]["status"] == "failed"
    assert updates[0][1]["$set"]["processing_error"]["code"] == "PROCESS_PERMISSION_DENIED"


def test_cleanup_replaced_object_removes_unreferenced_object(monkeypatch):
    removed = []

    class Assets:
        def find_one(self, query):
            assert query == {
                "id": {"$ne": "asset-1"},
                "object_key": "projects/old/original",
            }
            return None

    class Storage:
        def remove_object(self, bucket, key):
            removed.append((bucket, key))

    monkeypatch.setattr("worker.tasks.database", type("Database", (), {"assets": Assets()})())
    monkeypatch.setattr("worker.tasks.storage", Storage())

    cleanup_replaced_object(
        "asset-1", "projects/old/original", "projects/new/original"
    )

    assert removed == [("cv-assets", "projects/old/original")]


def test_cleanup_replaced_object_keeps_shared_object(monkeypatch):
    class Assets:
        def find_one(self, query):
            return {"id": "asset-2"}

    class Storage:
        def remove_object(self, bucket, key):
            raise AssertionError("仍被其他素材引用的对象不能删除")

    monkeypatch.setattr("worker.tasks.database", type("Database", (), {"assets": Assets()})())
    monkeypatch.setattr("worker.tasks.storage", Storage())

    cleanup_replaced_object(
        "asset-1", "projects/old/original", "projects/new/original"
    )


def test_cleanup_replaced_object_does_not_fail_completed_processing(monkeypatch):
    class Assets:
        def find_one(self, query):
            raise OSError("temporary database error")

    monkeypatch.setattr("worker.tasks.database", type("Database", (), {"assets": Assets()})())

    cleanup_replaced_object(
        "asset-1", "projects/old/original", "projects/new/original"
    )

from datetime import datetime
from enum import StrEnum
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class Role(StrEnum):
    ADMIN = "admin"
    DATA_MANAGER = "data_manager"
    ANNOTATOR = "annotator"
    ML_ENGINEER = "ml_engineer"
    VIEWER = "viewer"
    CUSTOM = "custom"


class AssetType(StrEnum):
    IMAGE = "image"
    VIDEO = "video"
    ANNOTATION = "annotation"
    MODEL = "model"
    ARCHIVE = "archive"
    IMAGE_ANNOTATION = "image_annotation"
    OTHER = "other"


class RelationType(StrEnum):
    ANNOTATES = "annotates"
    CONTAINS = "contains"
    TRAINED_ON = "trained_on"
    PRODUCED_BY = "produced_by"
    VERSION_OF = "version_of"


class RelationFilterType(StrEnum):
    ANNOTATES = "annotates"
    TRAINED_ON = "trained_on"


class RelationStatus(StrEnum):
    ACTIVE = "active"
    REVOKED = "revoked"


class JobType(StrEnum):
    PROCESS_ASSET = "process_asset"
    EXPORT = "export"
    DATASET_EXPORT = "dataset_export"
    TRASH_EMPTY = "trash_empty"


class VisibleJobType(StrEnum):
    EXPORT = "export"
    DATASET_EXPORT = "dataset_export"
    TRASH_EMPTY = "trash_empty"
    ANNOTATION_LINK = "annotation_link"


class JobState(StrEnum):
    QUEUED = "queued"
    RUNNING = "running"
    SUCCEEDED = "succeeded"
    FAILED = "failed"
    CANCELLED = "cancelled"


class LoginRequest(BaseModel):
    username: str
    password: str
    remember: bool = True


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    access_expires_at: datetime
    user: dict[str, Any]


class UploadInitRequest(BaseModel):
    filename: str = Field(min_length=1, max_length=255)
    size: int = Field(gt=0)
    mime_type: str = Field(min_length=1, max_length=150)
    asset_type: AssetType
    project: str = Field(default="未分类", min_length=1, max_length=100)
    sha256: str | None = Field(default=None, pattern=r"^[a-fA-F0-9]{64}$")
    name_conflict: Literal["reject", "overwrite", "rename"] = "reject"
    expected_overwrite_asset_id: str | None = None


class UploadConflictCheckRequest(BaseModel):
    files: list[UploadInitRequest] = Field(min_length=1)


class UploadCompleteRequest(BaseModel):
    upload_session_id: str
    tags: dict[str, str | list[str]] = Field(default_factory=dict)


class UploadBatchInitRequest(BaseModel):
    files: list[UploadInitRequest] = Field(min_length=1)


class UploadBatchCompleteRequest(BaseModel):
    upload_session_ids: list[str] = Field(min_length=1)
    tags: dict[str, str | list[str]] = Field(default_factory=dict)

    @field_validator("upload_session_ids")
    @classmethod
    def unique_session_ids(cls, value: list[str]) -> list[str]:
        if len(value) != len(set(value)):
            raise ValueError("上传会话不能重复")
        return value


class BatchTagRequest(BaseModel):
    asset_ids: list[str] = Field(default_factory=list, max_length=1000)
    selection_id: str | None = None
    excluded_ids: list[str] = Field(default_factory=list, max_length=5000)
    set_tags: dict[str, str | list[str]] = Field(default_factory=dict)
    remove_tags: list[str] = Field(default_factory=list)
    remove_tag_values: dict[str, list[str]] = Field(default_factory=dict)


class AssetRemarkUpdate(BaseModel):
    remark: str = Field(default="", max_length=1000)


class BatchAssetDeleteRequest(BaseModel):
    asset_ids: list[str] = Field(default_factory=list, max_length=5000)
    selection_id: str | None = None
    excluded_ids: list[str] = Field(default_factory=list, max_length=5000)
    confirm_linked: bool = False


class AssetSelectionCreate(BaseModel):
    q: str = Field(default="", max_length=200)
    no_tags: bool = False
    asset_type: list[AssetType] = Field(default_factory=list)
    match: Literal["all", "any"] = "all"
    tag: list[str] = Field(default_factory=list, max_length=30)
    exclude_dataset_id: str | None = Field(default=None, max_length=80)


class RelationCreate(BaseModel):
    source_id: str
    target_id: str
    relation_type: RelationType
    provenance: dict[str, Any] = Field(default_factory=dict)

    @field_validator("target_id")
    @classmethod
    def distinct_target(cls, value: str, info: Any) -> str:
        if value == info.data.get("source_id"):
            raise ValueError("source and target must differ")
        return value


class RelationBatchRequest(BaseModel):
    relations: list[RelationCreate] = Field(min_length=1, max_length=5000)


class AnnotationMatchPreviewRequest(BaseModel):
    image_ids: list[str] = Field(default_factory=list, max_length=5000)
    annotation_ids: list[str] = Field(default_factory=list, max_length=5000)
    diagnostic_limit: int | None = Field(default=None, ge=1, le=500)
    unlinked_only: bool = False


class AnnotationLinkPair(BaseModel):
    source_id: str = Field(min_length=1, max_length=80)
    target_id: str = Field(min_length=1, max_length=80)


class AnnotationLinkJobRequest(BaseModel):
    submission_id: str = Field(pattern=r"^[a-f0-9]{32}:[0-9]{1,6}$")
    pairs: list[AnnotationLinkPair] = Field(min_length=1, max_length=30000)


class RevokeRelationRequest(BaseModel):
    reason: str = ""
    replacement_relation_id: str | None = None


class CollectionCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=1000)
    asset_ids: list[str] = Field(default_factory=list, max_length=100000)
    selection_id: str | None = None
    excluded_ids: list[str] = Field(default_factory=list, max_length=5000)
    freeze: bool = False


class DatasetCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    remark: str = Field(default="", max_length=1000)
    status: str = Field(default="待整理", min_length=1, max_length=50)
    projects: list[str] = Field(min_length=1, max_length=50)
    classification_rule: Literal["standard", "custom", "none"] = "standard"
    @field_validator("projects")
    @classmethod
    def validate_projects(cls, values: list[str]) -> list[str]:
        cleaned = [value.strip() for value in values]
        if any(not value or len(value) > 100 for value in cleaned) or len(set(cleaned)) != len(cleaned):
            raise ValueError("所属项目不能为空、重复或超过100字")
        return cleaned


class DatasetUpdate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    remark: str = Field(default="", max_length=1000)
    status: str = Field(min_length=1, max_length=50)
    projects: list[str] = Field(min_length=1, max_length=50)
    classification_rule: Literal["standard", "custom", "none"] | None = None
    @field_validator("projects")
    @classmethod
    def validate_projects(cls, values: list[str]) -> list[str]:
        return DatasetCreate.validate_projects(values)


class DatasetMembersRequest(BaseModel):
    asset_ids: list[str] = Field(default_factory=list, max_length=100000)
    selection_id: str | None = None
    excluded_ids: list[str] = Field(default_factory=list, max_length=5000)

    @model_validator(mode="after")
    def validate_selection(self):
        if bool(self.asset_ids) == bool(self.selection_id):
            raise ValueError("必须且只能使用素材 ID 或服务端选择集")
        if self.excluded_ids and not self.selection_id:
            raise ValueError("排除项只能与服务端选择集一起使用")
        return self


class DatasetPublishRequest(BaseModel):
    version: str = Field(pattern=r"^v?[A-Za-z0-9][A-Za-z0-9._-]{0,31}$")
    release_note: str = Field(default="", max_length=2000)
    quality_token: str = Field(min_length=64, max_length=64)
    acknowledge_warnings: bool = False


class DatasetSplitUpdate(BaseModel):
    asset_ids: list[str] = Field(min_length=1, max_length=100000)
    split: str = Field(min_length=1, max_length=80)


class DatasetAutoSplitRequest(BaseModel):
    train: int = Field(default=8, ge=0, le=10000)
    val: int = Field(default=1, ge=0, le=10000)
    test: int = Field(default=1, ge=0, le=10000)
    preview_token: str | None = Field(default=None, min_length=64, max_length=64)
    ratios: dict[str, int] | None = None

    @model_validator(mode="after")
    def require_positive_ratio(self):
        values = self.ratios.values() if self.ratios is not None else (self.train, self.val, self.test)
        if not values or any(value < 0 or value > 10000 for value in values) or not any(values):
            raise ValueError("至少一个分配比例必须大于零")
        return self


class DatasetTagSplitRequest(BaseModel):
    tag_key: str = Field(min_length=1, max_length=50)
    preview_token: str | None = Field(default=None, min_length=64, max_length=64)


class DatasetRestoreRequest(BaseModel):
    version_id: str


class DatasetExportRequest(BaseModel):
    name: str | None = Field(default=None, max_length=120)
    export_type: Literal["all", "train", "val", "test", "unassigned", "current", "categories"] = "all"
    include_annotations: bool = False
    asset_ids: list[str] = Field(default_factory=list)
    splits: list[str] = Field(default_factory=list)

    @model_validator(mode="after")
    def validate_selection(self):
        if self.export_type == "current" and not self.asset_ids:
            raise ValueError("导出当前需要选择成员")
        if self.export_type == "categories" and not self.splits:
            raise ValueError("导出指定分类需要至少选择一个分类")
        if self.export_type != "current" and self.asset_ids:
            raise ValueError("仅导出当前支持指定成员")
        if self.export_type != "categories" and self.splits:
            raise ValueError("仅导出指定分类支持多个分类")
        self.asset_ids = list(dict.fromkeys(self.asset_ids))
        self.splits = list(dict.fromkeys(self.splits))
        return self


class DatasetModelLinkRequest(BaseModel):
    model_id: str
    version_id: str
    remark: str = Field(default="", max_length=1000)


class DatasetModelRemarkUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    remark: str = Field(max_length=1000)


class MetricDefinitionWrite(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=100)
    category: str = Field(min_length=1, max_length=100)
    description: str = Field(min_length=1, max_length=1000)

    @field_validator("name", "category", "description")
    @classmethod
    def strip_required_text(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("内容不能为空")
        return value


class MetricCategoryCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=100)

    @field_validator("name")
    @classmethod
    def strip_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("分类名称不能为空")
        return value


class MetricCategoryMove(BaseModel):
    model_config = ConfigDict(extra="forbid")
    direction: Literal["up", "down", "top"]


class ModelParameterUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: int = Field(ge=0)
    values: dict[str, str | None]

    @field_validator("values")
    @classmethod
    def validate_values(cls, values: dict[str, str | None]) -> dict[str, str | None]:
        if len(values) > 500:
            raise ValueError("指标数量不能超过 500 项")
        cleaned: dict[str, str | None] = {}
        for metric_id, value in values.items():
            if not metric_id or len(metric_id) > 100:
                raise ValueError("指标编号无效")
            if value is not None and len(value.strip()) > 200:
                raise ValueError("指标值不能超过 200 字符")
            cleaned[metric_id] = value.strip() or None if value is not None else None
        return cleaned


class SavedViewCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    query: dict[str, Any]
    sort: list[dict[str, Literal["asc", "desc"]]] = Field(default_factory=list)
    fields: list[str] = Field(default_factory=list)
    shared_scope: Literal["private", "team"] = "private"
    shared: bool | None = None


class SavedViewUpdate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    shared_scope: Literal["private", "team"] | None = None


class ExportSelection(BaseModel):
    model_config = ConfigDict(extra="forbid")
    asset_ids: list[str] = Field(default_factory=list, max_length=100000)
    selection_id: str | None = None
    excluded_ids: list[str] = Field(default_factory=list, max_length=5000)


class ExportCreate(ExportSelection):
    name: str = Field(min_length=1, max_length=120)
    include_annotations: bool = False


class TagDefinitionCreate(BaseModel):
    key: str = Field(pattern=r"^[a-z][a-z0-9_]{1,49}$")
    name: str = Field(min_length=1, max_length=50)
    remark: str = Field(default="", max_length=1000)
    values: list[str] = Field(default_factory=list)
    color: str = Field(default="#64748b", pattern=r"^#[0-9a-fA-F]{6}$")
    asset_types: list[AssetType] = Field(default_factory=list)
    free_input: bool = False

    @field_validator("values")
    @classmethod
    def validate_values(cls, values: list[str]) -> list[str]:
        cleaned = [value.strip() for value in values]
        if any(not value or len(value) > 100 for value in cleaned):
            raise ValueError("标签值不能为空或超过100字")
        if len({value.casefold() for value in cleaned}) != len(cleaned):
            raise ValueError("标签值不能重复")
        return cleaned


class TagDefinitionUpdate(BaseModel):
    name: str = Field(min_length=1, max_length=50)
    remark: str = Field(default="", max_length=1000)
    values: list[str] = Field(default_factory=list)
    color: str = Field(default="#64748b", pattern=r"^#[0-9a-fA-F]{6}$")
    asset_types: list[AssetType] = Field(default_factory=list)
    free_input: bool = False

    @field_validator("values")
    @classmethod
    def validate_values(cls, values: list[str]) -> list[str]:
        return TagDefinitionCreate.validate_values(values)


class TagValueCreate(BaseModel):
    value: str = Field(min_length=1, max_length=100)

    @field_validator("value")
    @classmethod
    def normalize_value(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("标签值不能为空")
        return cleaned

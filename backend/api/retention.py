"""数据清理 API —— 用户选保留周数、预览、确认后执行。

清理**不再自动触发**：采集流程只产生数据；是否删除由用户在这个页面确认。
"""
import os
import shutil

import yaml
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from storage.database import get_connection as _get_db
from storage.file_manager import RETENTION_WEEKS_DEFAULT, run_retention
from utils.settings_loader import load_settings

router = APIRouter()

_SETTINGS_PATH = os.path.join(
    os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),
    "config", "settings.yaml",
)


class RetentionSettings(BaseModel):
    weeks: int = RETENTION_WEEKS_DEFAULT
    min_free_gb: float = 5
    min_free_percent: float = 10


class RetentionApply(BaseModel):
    weeks: int
    confirm: bool = False


def _retention_cfg(settings: dict) -> dict:
    return settings.get("retention") or {}


def _tree_size(path: str) -> int:
    total = 0
    for root, _dirs, files in os.walk(path):
        for name in files:
            try:
                total += os.path.getsize(os.path.join(root, name))
            except OSError:
                pass
    return total


def _public_db_plan(db_plan: dict) -> dict:
    """去掉内部 ID 列表，只返回展示所需的计数/大小。"""
    return {
        "cutoff_week": db_plan["cutoff_week"],
        "keep_weeks": db_plan["keep_weeks"],
        "devices": [
            {
                "device": dev["device"],
                "weeks": [
                    {k: v for k, v in item.items() if not k.endswith("_ids")}
                    for item in dev["weeks"]
                ],
                "totals": dev["totals"],
            }
            for dev in db_plan["devices"]
        ],
        "totals": db_plan["totals"],
    }


def _public_result(result: dict) -> dict:
    return {
        "cutoff_week": result["cutoff_week"],
        "keep_weeks": result["keep_weeks"],
        "files": result["files"],
        "db": _public_db_plan(result["db"]),
        "totals": result["totals"],
    }


@router.get("/api/retention/status")
def retention_status():
    """磁盘占用 + 当前保留设置。"""
    settings = load_settings()
    data_root = settings.get("data_root", "./data")
    cfg = _retention_cfg(settings)

    try:
        usage = shutil.disk_usage(data_root)
    except OSError as e:
        raise HTTPException(status_code=500, detail=f"读取磁盘空间失败：{e}")

    db_path = os.path.join(data_root, "ndm.db")
    db_bytes = 0
    for suffix in ("", "-wal", "-shm"):
        p = db_path + suffix
        if os.path.exists(p):
            db_bytes += os.path.getsize(p)

    return {
        "weeks": int(cfg.get("weeks", RETENTION_WEEKS_DEFAULT)),
        "min_free_gb": float(cfg.get("min_free_gb", 5)),
        "min_free_percent": float(cfg.get("min_free_percent", 10)),
        "disk": {
            "total": usage.total,
            "used": usage.used,
            "free": usage.free,
            "free_percent": (usage.free / usage.total * 100) if usage.total else 0,
        },
        "data_root_bytes": _tree_size(data_root),
        "db_bytes": db_bytes,
    }


@router.get("/api/retention/preview")
def retention_preview(weeks: int | None = None):
    """清理预览：只计算，不修改任何文件/数据。"""
    settings = load_settings()
    data_root = settings.get("data_root", "./data")
    keep = int(weeks if weeks is not None else _retention_cfg(settings).get(
        "weeks", RETENTION_WEEKS_DEFAULT))
    if keep < 1:
        raise HTTPException(status_code=400, detail="保留周数至少为 1")

    db = _get_db()
    try:
        result = run_retention(data_root, conn=db, keep_weeks=keep, dry_run=True)
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=f"生成清理预览失败：{e}")
    return _public_result(result)


@router.post("/api/retention/apply")
def retention_apply(body: RetentionApply):
    """执行清理 —— 必须显式 confirm，删除不可逆。"""
    if not body.confirm:
        raise HTTPException(status_code=400, detail="需要确认后才能执行清理")
    if body.weeks < 1:
        raise HTTPException(status_code=400, detail="保留周数至少为 1")

    settings = load_settings()
    data_root = settings.get("data_root", "./data")
    db = _get_db()
    try:
        result = run_retention(data_root, conn=db, keep_weeks=body.weeks, dry_run=False)
    except Exception as e:
        try:
            db.rollback()
        except Exception:
            pass
        raise HTTPException(status_code=500, detail=f"清理失败：{e}")

    return {
        "cutoff_week": result["cutoff_week"],
        "files_deleted": result["files_deleted"],
        "bytes_freed": result["bytes_freed"],
        "db_stats": result["db_stats"],
        "errors": result["errors"],
    }


@router.put("/api/retention/settings")
def save_retention_settings(body: RetentionSettings):
    """保存保留周数与磁盘阈值到 settings.yaml。"""
    if body.weeks < 1:
        raise HTTPException(status_code=400, detail="保留周数至少为 1")
    if body.min_free_gb < 0:
        raise HTTPException(status_code=400, detail="最小剩余空间不能为负数")
    if not (0 <= body.min_free_percent <= 100):
        raise HTTPException(status_code=400, detail="剩余空间百分比必须在 0-100 之间")

    try:
        with open(_SETTINGS_PATH, "r", encoding="utf-8") as f:
            settings = yaml.safe_load(f) or {}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"读取配置文件失败：{e}")

    settings["retention"] = {
        "weeks": body.weeks,
        "min_free_gb": body.min_free_gb,
        "min_free_percent": body.min_free_percent,
    }

    try:
        with open(_SETTINGS_PATH, "w", encoding="utf-8") as f:
            yaml.dump(settings, f, allow_unicode=True, default_flow_style=False,
                      sort_keys=False)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"保存配置失败：{e}")

    return {"ok": True, "retention": settings["retention"]}

"""数据清理 API 测试（临时库 + 临时 data_root，直接调端点函数）。"""
from pathlib import Path

import pytest
import yaml
from fastapi import HTTPException

import storage.database as db
from api import retention as retention_api
from storage.file_manager import get_week_dir


@pytest.fixture
def env(tmp_path, monkeypatch):
    settings_file = tmp_path / "settings.yaml"
    settings_file.write_text(yaml.safe_dump({
        "data_root": str(tmp_path),
        "retention": {"weeks": 16, "min_free_gb": 5, "min_free_percent": 10},
    }, allow_unicode=True), encoding="utf-8")
    monkeypatch.setenv("SETTINGS_CONFIG_PATH", str(settings_file))
    monkeypatch.setattr(retention_api, "_SETTINGS_PATH", str(settings_file))

    original = db._db_path
    db.close_connection()
    db.init_db(str(tmp_path))
    c = db.get_connection()
    c.execute("INSERT INTO devices (id, name, ip, type) "
              "VALUES (1, 'D1SWI01', '10.0.0.1', 'cisco_ios')")
    c.commit()
    yield c, tmp_path
    db.close_connection()
    db._db_path = original


def add_collection(c, week: str, when: str, logs: int = 2) -> int:
    cur = c.execute(
        "INSERT INTO collections (device_id, week, phase, collected_at, running_config) "
        "VALUES (1, ?, '1', ?, 'hostname X')",
        (week, when),
    )
    cid = cur.lastrowid
    for i in range(logs):
        c.execute("INSERT INTO device_logs (collection_id, device_id, message) "
                  "VALUES (?, 1, ?)", (cid, f"log{i}"))
    c.commit()
    return cid


def seed(conn, tmp_path):
    old_week = "2020-01"
    current = get_week_dir(str(tmp_path))
    old_dir = tmp_path / "D1SWI01" / old_week
    old_dir.mkdir(parents=True)
    (old_dir / "running-config.raw").write_text("old", encoding="utf-8")
    cur_dir = tmp_path / "D1SWI01" / current
    cur_dir.mkdir(parents=True)
    (cur_dir / "running-config.raw").write_text("current", encoding="utf-8")

    old1 = add_collection(conn, old_week, "2020-01-06T09:00:00")
    old2 = add_collection(conn, old_week, "2020-01-06T10:00:00")
    cur = add_collection(conn, current, "2026-10-19T09:00:00")
    return old_week, current, old1, old2, cur


def test_status_reports_disk_and_settings(env):
    conn, tmp_path = env
    seed(conn, tmp_path)

    res = retention_api.retention_status()

    assert res["weeks"] == 16
    assert res["disk"]["total"] > 0
    assert res["data_root_bytes"] > 0
    assert res["db_bytes"] > 0


def test_preview_does_not_modify(env):
    conn, tmp_path = env
    old_week, current, old1, old2, cur = seed(conn, tmp_path)

    res = retention_api.retention_preview(weeks=3)

    assert {f["week"] for f in res["files"]} == {old_week}
    assert res["db"]["devices"][0]["device"] == "D1SWI01"
    assert res["totals"]["estimated_bytes"] > 0
    # 未修改
    assert (tmp_path / "D1SWI01" / old_week).exists()
    assert conn.execute(
        "SELECT COUNT(*) FROM collections WHERE id=? AND running_config IS NOT NULL",
        (old1,)).fetchone()[0] == 1


def test_apply_requires_confirm(env):
    with pytest.raises(HTTPException) as ei:
        retention_api.retention_apply(retention_api.RetentionApply(weeks=3, confirm=False))
    assert ei.value.status_code == 400


def test_apply_deletes_old_and_keeps_current(env):
    conn, tmp_path = env
    old_week, current, old1, old2, cur = seed(conn, tmp_path)

    res = retention_api.retention_apply(
        retention_api.RetentionApply(weeks=3, confirm=True))

    assert res["files_deleted"] >= 1
    assert res["db_stats"]["config_cleared"] >= 1
    assert res["db_stats"]["logs_deleted"] >= 1
    assert res["bytes_freed"] > 0

    assert not (tmp_path / "D1SWI01" / old_week).exists()
    assert (tmp_path / "D1SWI01" / current).exists()
    assert conn.execute(
        "SELECT COUNT(*) FROM collections WHERE id IN (?,?) AND running_config IS NOT NULL",
        (old1, old2)).fetchone()[0] == 0
    assert conn.execute(
        "SELECT COUNT(*) FROM collections WHERE id=? AND running_config IS NOT NULL",
        (cur,)).fetchone()[0] == 1


def test_save_settings(env):
    res = retention_api.save_retention_settings(
        retention_api.RetentionSettings(weeks=8, min_free_gb=3, min_free_percent=5))

    assert res["ok"] is True
    assert res["retention"]["weeks"] == 8
    status = retention_api.retention_status()
    assert status["weeks"] == 8
    assert status["min_free_gb"] == 3

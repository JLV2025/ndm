"""按周保留测试（用户确认口径：日历周、取消月归档）。

规则：
- 超过保留周数的整周数据删除（文件周目录 / DB payload）；
- 保留周内每类数据只留一份代表：
  - 配置全文：该周**最后一次**；
  - 端口快照：该周**第一次**（流量周锚定基线）；
  - 日志 / STP / 邻居：该周**最后一次**；
- `collections` 元数据行全部保留（采集历史不丢）。
"""
from datetime import date
from pathlib import Path

import pytest

import storage.database as db
from storage.file_manager import (
    ARCHIVE_DIR,
    CONFIG_FILENAME,
    apply_db_retention,
    apply_file_retention,
    cutoff_week,
    plan_db_retention,
    plan_file_retention,
    run_retention,
)

# ISO 2026-W43（周一 2026-10-19）
TODAY = date(2026, 10, 19)


def make_weeks(root: Path, device: str, weeks) -> None:
    for w in weeks:
        d = root / device / w
        d.mkdir(parents=True, exist_ok=True)
        (d / CONFIG_FILENAME).write_text(f"config of {w}", encoding="utf-8")


def week_dirs(root: Path, device: str) -> list:
    d = root / device
    return sorted(p.name for p in d.iterdir() if p.is_dir() and p.name != ARCHIVE_DIR)


@pytest.fixture
def conn(tmp_path):
    original = db._db_path
    db.close_connection()
    db.init_db(str(tmp_path))
    c = db.get_connection()
    c.execute("INSERT INTO devices (id, name, ip, type) "
              "VALUES (1, 'D1SWI01', '10.0.0.1', 'cisco_ios')")
    c.execute("INSERT INTO devices (id, name, ip, type) "
              "VALUES (2, 'D2SWI01', '10.0.0.2', 'cisco_ios')")
    c.commit()
    yield c
    db.close_connection()
    db._db_path = original


def add_collection(c, device_id: int, week: str, when: str, *,
                   config: str = "cfg", logs: int = 0, stp: int = 0,
                   ports: int = 0, neighbors: int = 0) -> int:
    cur = c.execute(
        "INSERT INTO collections (device_id, week, phase, collected_at, "
        "running_config, startup_config) VALUES (?, ?, '1', ?, ?, ?)",
        (device_id, week, when, config, f"startup-{config}"),
    )
    cid = cur.lastrowid
    for i in range(logs):
        c.execute("INSERT INTO device_logs (collection_id, device_id, message) "
                  "VALUES (?, ?, ?)", (cid, device_id, f"log{i}"))
    for i in range(stp):
        c.execute("INSERT INTO stp_snapshots (collection_id, device_id, vlan, port_name) "
                  "VALUES (?, ?, 10, ?)", (cid, device_id, f"p{i}"))
    for i in range(ports):
        c.execute("INSERT INTO port_snapshots (collection_id, device_id, port_name, status) "
                  "VALUES (?, ?, ?, 'up')", (cid, device_id, f"p{i}"))
    for i in range(neighbors):
        c.execute("INSERT INTO neighbors (collection_id, device_id, local_port, neighbor_name) "
                  "VALUES (?, ?, ?, ?)", (cid, device_id, f"p{i}", f"nb{i}"))
    c.commit()
    return cid


def _ids(plan: dict, device_name: str, week: str) -> dict:
    for dev in plan["devices"]:
        if dev["device"] == device_name:
            for item in dev["weeks"]:
                if item["week"] == week:
                    return item
    raise AssertionError(f"计划中没有 {device_name}/{week}")


# ============================================================
# 周截止
# ============================================================

def test_截止周按日历周计算():
    assert cutoff_week(3, TODAY) == "2026-41"
    assert cutoff_week(1, TODAY) == "2026-43"
    assert cutoff_week(16, TODAY) == "2026-28"


# ============================================================
# 文件
# ============================================================

def test_文件计划删除超期周目录(tmp_path):
    make_weeks(tmp_path, "D1SWI01",
               ["2026-39", "2026-40", "2026-41", "2026-42", "2026-43"])

    plan = plan_file_retention(str(tmp_path), keep_weeks=3, today=TODAY)

    assert {i["week"] for i in plan if not i["legacy"]} == {"2026-39", "2026-40"}
    apply_file_retention(plan)
    assert week_dirs(tmp_path, "D1SWI01") == ["2026-41", "2026-42", "2026-43"]


def test_文件计划支持按设备过滤(tmp_path):
    make_weeks(tmp_path, "D1SWI01", ["2026-40", "2026-43"])
    make_weeks(tmp_path, "D2SWI01", ["2026-40", "2026-43"])

    plan = plan_file_retention(str(tmp_path), keep_weeks=3, today=TODAY,
                               device_name="D1SWI01")

    assert {i["device"] for i in plan} == {"D1SWI01"}
    assert {i["week"] for i in plan} == {"2026-40"}


def test_历史月归档会被列出并删除(tmp_path):
    """月归档已取消：已有的 archive/ 作为遗留数据展示，用户批准后删除。"""
    make_weeks(tmp_path, "D1SWI01", ["2026-43"])
    archive = tmp_path / "D1SWI01" / ARCHIVE_DIR / "2026-M09"
    archive.mkdir(parents=True)
    (archive / CONFIG_FILENAME).write_text("old archived config", encoding="utf-8")

    plan = plan_file_retention(str(tmp_path), keep_weeks=3, today=TODAY)
    legacy = [i for i in plan if i["legacy"]]

    assert len(legacy) == 1
    assert legacy[0]["week"] == ARCHIVE_DIR
    apply_file_retention(plan)
    assert not (tmp_path / "D1SWI01" / ARCHIVE_DIR).exists()


def test_没有超期文件时计划为空(tmp_path):
    make_weeks(tmp_path, "D1SWI01", ["2026-41", "2026-42", "2026-43"])
    assert plan_file_retention(str(tmp_path), keep_weeks=3, today=TODAY) == []


# ============================================================
# DB：周内代表
# ============================================================

def _seed_weekly(conn):
    """设备 1：旧周 40 两次；保留周 42 三次；保留周 43 一次。设备 2 用于过滤。"""
    c1 = add_collection(conn, 1, "2026-40", "2026-09-28T09:00:00",
                        logs=2, stp=2, ports=3, neighbors=2)
    c2 = add_collection(conn, 1, "2026-40", "2026-09-28T10:00:00",
                        logs=2, stp=2, ports=3, neighbors=2)
    c3 = add_collection(conn, 1, "2026-42", "2026-10-12T09:00:00",
                        logs=2, stp=2, ports=3, neighbors=2)
    c4 = add_collection(conn, 1, "2026-42", "2026-10-12T10:00:00",
                        logs=2, stp=2, ports=3, neighbors=2)
    c5 = add_collection(conn, 1, "2026-42", "2026-10-12T11:00:00",
                        logs=2, stp=2, ports=3, neighbors=2)
    c6 = add_collection(conn, 1, "2026-43", "2026-10-19T09:00:00",
                        logs=2, stp=2, ports=3, neighbors=2)
    d2 = add_collection(conn, 2, "2026-40", "2026-09-28T09:00:00",
                        logs=1, ports=1, neighbors=1)
    return c1, c2, c3, c4, c5, c6, d2


def test_DB计划按周保留代表(conn):
    c1, c2, c3, c4, c5, c6, d2 = _seed_weekly(conn)

    plan = plan_db_retention(conn, keep_weeks=3, today=TODAY, device_name="D1SWI01")

    old = _ids(plan, "D1SWI01", "2026-40")
    assert old["config_clear_ids"] == [c1, c2]
    assert old["logs_delete_ids"] == [c1, c2]
    assert old["port_delete_ids"] == [c1, c2]

    kept = _ids(plan, "D1SWI01", "2026-42")
    assert kept["config_clear_ids"] == [c3, c4]        # 配置留最后一次 c5
    assert kept["logs_delete_ids"] == [c3, c4]         # 日志留最后一次 c5
    assert kept["stp_delete_ids"] == [c3, c4]          # STP 留最后一次 c5
    assert kept["neighbors_delete_ids"] == [c3, c4]    # 邻居留最后一次 c5
    assert kept["port_delete_ids"] == [c4, c5]         # 端口留第一次 c3

    # 单次采集的周没有可清理项；设备 2 不在过滤范围内
    with pytest.raises(AssertionError):
        _ids(plan, "D1SWI01", "2026-43")
    with pytest.raises(AssertionError):
        _ids(plan, "D2SWI01", "2026-40")


def test_按设备过滤(conn):
    _seed_weekly(conn)

    plan = plan_db_retention(conn, keep_weeks=3, today=TODAY, device_name="D1SWI01")

    assert {d["device"] for d in plan["devices"]} == {"D1SWI01"}


def test_执行DB计划后只留周内代表(conn):
    c1, c2, c3, c4, c5, c6, d2 = _seed_weekly(conn)
    plan = plan_db_retention(conn, keep_weeks=3, today=TODAY, device_name="D1SWI01")

    apply_db_retention(conn, plan)

    # 旧周：配置全清，payload 全删
    assert conn.execute(
        "SELECT COUNT(*) FROM collections WHERE id IN (?,?) AND running_config IS NOT NULL",
        (c1, c2)).fetchone()[0] == 0
    for table in ("device_logs", "stp_snapshots", "port_snapshots", "neighbors"):
        assert conn.execute(
            f"SELECT COUNT(*) FROM {table} WHERE collection_id IN (?,?)",
            (c1, c2)).fetchone()[0] == 0

    # 保留周 42：配置留 c5，端口留 c3，日志/STP/邻居留 c5
    configs = {r[0] for r in conn.execute(
        "SELECT id FROM collections WHERE week='2026-42' AND running_config IS NOT NULL")}
    assert configs == {c5}
    assert conn.execute(
        "SELECT COUNT(*) FROM port_snapshots WHERE collection_id=?", (c3,)).fetchone()[0] == 3
    assert conn.execute(
        "SELECT COUNT(*) FROM port_snapshots WHERE collection_id IN (?,?)",
        (c4, c5)).fetchone()[0] == 0
    for table in ("device_logs", "stp_snapshots", "neighbors"):
        assert {r[0] for r in conn.execute(
            f"SELECT DISTINCT collection_id FROM {table} "
            f"WHERE collection_id IN (?,?,?)", (c3, c4, c5))} == {c5}

    # 保留周 43 单次采集：原样保留
    assert conn.execute(
        "SELECT COUNT(*) FROM collections WHERE id=? AND running_config IS NOT NULL",
        (c6,)).fetchone()[0] == 1
    assert conn.execute(
        "SELECT COUNT(*) FROM port_snapshots WHERE collection_id=?", (c6,)).fetchone()[0] == 3

    # 设备 2 未受影响
    assert conn.execute(
        "SELECT COUNT(*) FROM collections WHERE id=? AND running_config IS NOT NULL",
        (d2,)).fetchone()[0] == 1
    assert conn.execute(
        "SELECT COUNT(*) FROM port_snapshots WHERE collection_id=?", (d2,)).fetchone()[0] == 1

    # collections 元数据行全部保留（采集历史）
    assert conn.execute("SELECT COUNT(*) FROM collections").fetchone()[0] == 7


def test_dry_run不修改任何东西(tmp_path, conn):
    make_weeks(tmp_path, "D1SWI01", ["2026-40", "2026-43"])
    c1 = add_collection(conn, 1, "2026-40", "2026-09-28T09:00:00", logs=2, ports=2)
    c6 = add_collection(conn, 1, "2026-43", "2026-10-19T09:00:00", logs=2, ports=2)

    result = run_retention(str(tmp_path), conn=conn, keep_weeks=3,
                           today=TODAY, dry_run=True)

    assert result["dry_run"] is True
    assert result["totals"]["estimated_bytes"] > 0
    assert week_dirs(tmp_path, "D1SWI01") == ["2026-40", "2026-43"]
    assert conn.execute(
        "SELECT COUNT(*) FROM collections WHERE id IN (?,?) AND running_config IS NOT NULL",
        (c1, c6)).fetchone()[0] == 2
    assert conn.execute("SELECT COUNT(*) FROM port_snapshots").fetchone()[0] == 4


def test_执行统一入口(tmp_path, conn):
    make_weeks(tmp_path, "D1SWI01", ["2026-40", "2026-43"])
    c1 = add_collection(conn, 1, "2026-40", "2026-09-28T09:00:00", logs=2, ports=2)
    add_collection(conn, 1, "2026-43", "2026-10-19T09:00:00", logs=2, ports=2)

    result = run_retention(str(tmp_path), conn=conn, keep_weeks=3,
                           today=TODAY, dry_run=False)

    assert result["files_deleted"] >= 1
    assert result["db_stats"]["config_cleared"] >= 1
    assert result["db_stats"]["logs_deleted"] >= 2
    assert week_dirs(tmp_path, "D1SWI01") == ["2026-43"]
    assert conn.execute(
        "SELECT COUNT(*) FROM collections WHERE id=? AND running_config IS NOT NULL",
        (c1,)).fetchone()[0] == 0

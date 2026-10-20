"""存储管理模块 —— 按周保留（无月归档）

- 文件：``{data_root}/{device}/YYYY-WW/running-config.raw``；超过保留周数的
  **整周目录删除**，不再做月归档。
- DB：按周保留“代表数据”，每周每类只留一份：

  | 数据 | 保留该周的 |
  |---|---|
  | ``collections.running_config`` / ``startup_config`` | **最后一次**采集的全文 |
  | ``port_snapshots`` | **第一次**采集（流量按周锚定，需要周初基线） |
  | ``device_logs`` | **最后一次**采集的日志 |
  | ``stp_snapshots`` | **最后一次**采集的快照 |
  | ``neighbors`` | **最后一次**采集的邻居 |

- ``collections`` 元数据行**全部保留** —— 记录“哪天什么时间对哪台设备采集过”，
  采集历史不丢；只清理 payload。
- 清理不再自动执行：由用户在“数据清理”页面选择保留周数、预览并确认。

``archive/`` 是历史上按月归档的遗留目录；月度归档已取消，清理时作为遗留数据
一并展示，用户确认后整目录删除。
"""

import logging
import os
import re
import shutil
from datetime import date, datetime, timedelta

logger = logging.getLogger("ndm.file_manager")

# 默认保留周数（settings.yaml → retention.weeks 覆盖）
RETENTION_WEEKS_DEFAULT = 16

ARCHIVE_DIR = "archive"
LOGS_DIR = "logs"
CONFIG_FILENAME = "running-config.raw"

# 周目录识别必须用严格正则，避免把 archive/、logs/ 或月归档目录当成周目录
WEEK_DIR_RE = re.compile(r"^\d{4}-\d{2}$")


# ============================================================
# 路径与周计算
# ============================================================

def get_week_dir(base_path: str) -> str:
    """获取当前周的目录名 YYYY-WW"""
    now = datetime.now()
    iso_cal = now.isocalendar()
    return f"{iso_cal[0]}-{iso_cal[1]:02d}"


def cutoff_week(keep_weeks: int, today: date | None = None) -> str:
    """返回保留窗口内**最老**的一周（含）；比它更小的周即过期。

    按日历周计算：保留最近 ``keep_weeks`` 个 ISO 周（含当前周）。
    """
    weeks = max(1, int(keep_weeks))
    d = today or date.today()
    monday = d - timedelta(days=d.weekday())
    start = monday - timedelta(weeks=weeks - 1)
    iso = start.isocalendar()
    return f"{iso[0]}-{iso[1]:02d}"


def get_device_path(base_path: str, device_name: str, week: str) -> str:
    """获取设备数据路径"""
    return os.path.join(base_path, week, device_name)


def create_device_dir(base_path: str, device_name: str, week: str) -> str:
    """创建设备数据目录"""
    device_dir = get_device_path(base_path, device_name, week)
    os.makedirs(device_dir, exist_ok=True)
    return device_dir


def _dir_size(path: str) -> int:
    total = 0
    for root, _dirs, files in os.walk(path):
        for name in files:
            try:
                total += os.path.getsize(os.path.join(root, name))
            except OSError:
                pass
    return total


# ============================================================
# 文件：按周删除（无月归档）
# ============================================================

def plan_file_retention(data_root: str, keep_weeks: int = RETENTION_WEEKS_DEFAULT,
                        today: date | None = None,
                        device_name: str | None = None) -> list[dict]:
    """列出过期文件周目录（只读）。

    返回 ``[{"device", "week", "path", "size_bytes", "legacy"}]``：
    ``legacy=True`` 表示历史上的 ``archive/`` 目录（月度归档已取消）。
    """
    if not os.path.isdir(data_root):
        return []

    cutoff = cutoff_week(keep_weeks, today)
    devices = [device_name] if device_name else sorted(os.listdir(data_root))
    plan: list[dict] = []

    for device in devices:
        device_dir = os.path.join(data_root, device)
        if not os.path.isdir(device_dir) or device in (ARCHIVE_DIR, LOGS_DIR):
            continue

        for week in sorted(os.listdir(device_dir)):
            if not WEEK_DIR_RE.match(week):
                continue
            path = os.path.join(device_dir, week)
            if not os.path.isdir(path):
                continue
            if week < cutoff:
                plan.append({
                    "device": device, "week": week, "path": path,
                    "size_bytes": _dir_size(path), "legacy": False,
                })

        archive_dir = os.path.join(device_dir, ARCHIVE_DIR)
        if os.path.isdir(archive_dir):
            plan.append({
                "device": device, "week": ARCHIVE_DIR, "path": archive_dir,
                "size_bytes": _dir_size(archive_dir), "legacy": True,
            })

    return plan


def apply_file_retention(plan: list[dict]) -> dict:
    """删除过期周目录 —— **不可逆**，调用前先看 plan_file_retention 清单。"""
    stats = {"files_deleted": 0, "bytes_freed": 0, "errors": []}

    for item in plan:
        path = item.get("path", "")
        try:
            if os.path.isdir(path):
                shutil.rmtree(path)
                stats["files_deleted"] += 1
                stats["bytes_freed"] += int(item.get("size_bytes") or 0)
        except OSError as e:
            stats["errors"].append(f"{path}: {e}")
            logger.error("[保留策略] 删除失败 %s: %s", path, e)

    return stats


# ============================================================
# DB：按周保留代表数据
# ============================================================

def _zero_totals() -> dict:
    return {
        "config_rows": 0, "startup_rows": 0, "logs_rows": 0, "logs_bytes": 0,
        "stp_rows": 0, "port_rows": 0, "neighbors_rows": 0,
        "estimated_bytes": 0, "weeks": 0,
    }


def _device_rows(conn, device_name: str | None):
    sql = "SELECT id, name FROM devices WHERE kind != 'member'"
    params: tuple = ()
    if device_name:
        sql += " AND name = ?"
        params = (device_name,)
    return conn.execute(sql + " ORDER BY name", params).fetchall()


def _count_rows(conn, table: str, ids: list[int]) -> int:
    if not ids:
        return 0
    marks = ",".join("?" * len(ids))
    return conn.execute(
        f"SELECT COUNT(*) FROM {table} WHERE collection_id IN ({marks})",
        tuple(ids)).fetchone()[0]


def _log_stats(conn, ids: list[int]) -> tuple[int, int]:
    if not ids:
        return 0, 0
    marks = ",".join("?" * len(ids))
    row = conn.execute(
        f"SELECT COUNT(*), COALESCE(SUM(LENGTH(message)), 0) "
        f"FROM device_logs WHERE collection_id IN ({marks})",
        tuple(ids)).fetchone()
    return int(row[0]), int(row[1])


def plan_db_retention(conn, keep_weeks: int = RETENTION_WEEKS_DEFAULT,
                      today: date | None = None,
                      device_name: str | None = None) -> dict:
    """计算 DB 侧的按周保留计划（只读，不修改任何数据）。"""
    cutoff = cutoff_week(keep_weeks, today)
    devices: list[dict] = []
    grand = _zero_totals()

    for device_id, name in _device_rows(conn, device_name):
        rows = conn.execute(
            "SELECT id, week, collected_at, "
            "LENGTH(running_config) AS running_len, "
            "LENGTH(startup_config) AS startup_len "
            "FROM collections WHERE device_id = ? AND phase = '1' "
            "ORDER BY week, collected_at, id",
            (device_id,)).fetchall()

        by_week: dict[str, list] = {}
        for row in rows:
            by_week.setdefault(row["week"] or "", []).append(row)

        weeks: list[dict] = []
        dev_total = _zero_totals()

        for week in sorted(by_week):
            group = by_week[week]
            first_id = group[0]["id"]
            last_id = group[-1]["id"]
            old = week < cutoff

            if old:
                config_clear = [
                    r["id"] for r in group
                    if r["running_len"] is not None or r["startup_len"] is not None
                ]
                port_delete = [r["id"] for r in group]
                logs_delete = [r["id"] for r in group]
                stp_delete = [r["id"] for r in group]
                nb_delete = [r["id"] for r in group]
            else:
                # 配置/日志/STP/邻居留最后一次；端口留第一次
                config_clear = [
                    r["id"] for r in group
                    if r["id"] != last_id
                    and (r["running_len"] is not None or r["startup_len"] is not None)
                ]
                port_delete = [r["id"] for r in group if r["id"] != first_id]
                logs_delete = [r["id"] for r in group if r["id"] != last_id]
                stp_delete = [r["id"] for r in group if r["id"] != last_id]
                nb_delete = [r["id"] for r in group if r["id"] != last_id]

            clear_set = set(config_clear)
            config_rows = sum(
                1 for r in group
                if r["id"] in clear_set and r["running_len"] is not None
            )
            startup_rows = sum(
                1 for r in group
                if r["id"] in clear_set and r["startup_len"] is not None
            )
            config_bytes = sum(
                (r["running_len"] or 0) + (r["startup_len"] or 0)
                for r in group if r["id"] in clear_set
            )
            logs_rows, logs_bytes = _log_stats(conn, logs_delete)
            stp_rows = _count_rows(conn, "stp_snapshots", stp_delete)
            port_rows = _count_rows(conn, "port_snapshots", port_delete)
            nb_rows = _count_rows(conn, "neighbors", nb_delete)

            if not (config_rows or startup_rows or logs_rows
                    or stp_rows or port_rows or nb_rows):
                continue

            estimated = (config_bytes + logs_bytes
                         + stp_rows * 128 + port_rows * 256 + nb_rows * 128)
            item = {
                "week": week,
                "config_clear_ids": config_clear,
                "port_delete_ids": port_delete,
                "logs_delete_ids": logs_delete,
                "stp_delete_ids": stp_delete,
                "neighbors_delete_ids": nb_delete,
                "config_rows": config_rows,
                "startup_rows": startup_rows,
                "config_bytes": config_bytes,
                "logs_rows": logs_rows,
                "logs_bytes": logs_bytes,
                "stp_rows": stp_rows,
                "port_rows": port_rows,
                "neighbors_rows": nb_rows,
                "estimated_bytes": estimated,
            }
            weeks.append(item)
            for key in dev_total:
                if key == "weeks":
                    continue
                dev_total[key] += item[key]
            dev_total["weeks"] += 1

        if weeks:
            devices.append({
                "device": name, "device_id": device_id,
                "weeks": weeks, "totals": dev_total,
            })
            for key in grand:
                grand[key] += dev_total[key]

    return {
        "cutoff_week": cutoff,
        "keep_weeks": max(1, int(keep_weeks)),
        "devices": devices,
        "totals": grand,
    }


def apply_db_retention(conn, plan: dict) -> dict:
    """执行 DB 计划；失败时回滚，不留下半截清理。"""
    stats = {
        "config_cleared": 0, "startup_cleared": 0,
        "logs_deleted": 0, "stp_deleted": 0,
        "port_deleted": 0, "neighbors_deleted": 0,
        "bytes_freed": 0,
    }

    try:
        for dev in plan.get("devices", []):
            for item in dev.get("weeks", []):
                config_ids = item.get("config_clear_ids") or []
                if config_ids:
                    marks = ",".join("?" * len(config_ids))
                    stats["config_cleared"] += conn.execute(
                        f"UPDATE collections SET running_config = NULL "
                        f"WHERE id IN ({marks}) AND running_config IS NOT NULL",
                        tuple(config_ids)).rowcount
                    stats["startup_cleared"] += conn.execute(
                        f"UPDATE collections SET startup_config = NULL "
                        f"WHERE id IN ({marks}) AND startup_config IS NOT NULL",
                        tuple(config_ids)).rowcount

                for table, key, id_key in (
                    ("device_logs", "logs_deleted", "logs_delete_ids"),
                    ("stp_snapshots", "stp_deleted", "stp_delete_ids"),
                    ("port_snapshots", "port_deleted", "port_delete_ids"),
                    ("neighbors", "neighbors_deleted", "neighbors_delete_ids"),
                ):
                    ids = item.get(id_key) or []
                    if not ids:
                        continue
                    marks = ",".join("?" * len(ids))
                    stats[key] += conn.execute(
                        f"DELETE FROM {table} WHERE collection_id IN ({marks})",
                        tuple(ids)).rowcount

                stats["bytes_freed"] += int(item.get("estimated_bytes") or 0)

        conn.commit()
    except Exception:
        conn.rollback()
        raise

    return stats


# ============================================================
# 统一入口（命令行 / 服务层共用）
# ============================================================

def run_retention(data_root: str, conn=None,
                  keep_weeks: int = RETENTION_WEEKS_DEFAULT,
                  today: date | None = None,
                  device_name: str | None = None,
                  dry_run: bool = False,
                  include_files: bool = True) -> dict:
    """按周清理；``dry_run=True`` 只返回计划，不动任何文件/数据。"""
    keep = max(1, int(keep_weeks))
    file_plan = plan_file_retention(
        data_root, keep, today=today, device_name=device_name) if include_files else []
    db_plan = plan_db_retention(
        conn, keep, today=today, device_name=device_name) if conn is not None else {
        "cutoff_week": cutoff_week(keep, today), "keep_weeks": keep,
        "devices": [], "totals": _zero_totals(),
    }

    files_bytes = sum(int(i.get("size_bytes") or 0) for i in file_plan)
    totals = dict(db_plan["totals"])
    totals["files_bytes"] = files_bytes
    totals["files_count"] = len(file_plan)
    totals["estimated_bytes"] = int(totals.get("estimated_bytes") or 0) + files_bytes

    result = {
        "cutoff_week": db_plan["cutoff_week"],
        "keep_weeks": keep,
        "dry_run": dry_run,
        "files": file_plan,
        "db": db_plan,
        "totals": totals,
        "files_deleted": 0,
        "bytes_freed": 0,
        "db_stats": {},
        "errors": [],
    }

    if dry_run:
        return result

    applied = apply_file_retention(file_plan)
    result["files_deleted"] = applied["files_deleted"]
    result["bytes_freed"] += applied["bytes_freed"]
    result["errors"] = applied["errors"]

    if conn is not None:
        db_stats = apply_db_retention(conn, db_plan)
        result["db_stats"] = db_stats
        result["bytes_freed"] += db_stats["bytes_freed"]

    logger.info("[保留策略] keep_weeks=%s cutoff=%s 删除文件 %s 项，释放约 %.1f MB",
                keep, result["cutoff_week"], result["files_deleted"],
                result["bytes_freed"] / 1024 / 1024)
    return result

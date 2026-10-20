"""数据保留工具 —— 按周清理（与“数据清理”页面同一套规则）

清理是**不可逆删除**。第一次跑或改保留周数前先 `--dry-run` 看清单。

用法：
    python scripts/retention.py --dry-run     # 只列清单，不改任何文件与数据
    python scripts/retention.py               # 执行清理（不可逆）
    python scripts/retention.py --db-only     # 只清理 DB payload，不碰文件
    python scripts/retention.py --weeks 8     # 本次按保留 8 周计算
"""

import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from storage import get_connection, init_db, run_retention
from utils.settings_loader import load_settings

DEFAULT_DATA_ROOT = os.path.join(
    os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "data"
)


def main() -> int:
    settings = load_settings()
    default_weeks = int((settings.get("retention") or {}).get("weeks", 16))

    parser = argparse.ArgumentParser(description="数据保留（按周清理）")
    parser.add_argument("--dry-run", action="store_true",
                        help="只列清单，不修改任何文件与数据")
    parser.add_argument("--db-only", action="store_true",
                        help="只清理 DB payload，不碰文件")
    parser.add_argument("--weeks", type=int, default=default_weeks,
                        help=f"保留最近 N 个日历周（默认 {default_weeks}）")
    parser.add_argument("--data-root", default=DEFAULT_DATA_ROOT, help="数据根目录")
    args = parser.parse_args()

    if args.weeks < 1:
        print("--weeks 至少为 1")
        return 2

    init_db(args.data_root)
    conn = get_connection()
    result = run_retention(
        args.data_root, conn=conn, keep_weeks=args.weeks,
        dry_run=args.dry_run, include_files=not args.db_only,
    )

    print(f"数据根目录：{args.data_root}")
    print(f"保留周数：{args.weeks}，截止周：{result['cutoff_week']}")

    if args.dry_run:
        print(f"文件待删除 {len(result['files'])} 项，"
              f"约 {result['totals']['files_bytes'] / 1024 / 1024:.1f} MB")
        for item in result["files"]:
            tag = "[遗留归档] " if item.get("legacy") else ""
            print(f"  {tag}{item['device']}/{item['week']}  "
                  f"{item['size_bytes'] / 1024:.1f} KB")
        for dev in result["db"]["devices"]:
            print(f"  {dev['device']}: {dev['totals']['weeks']} 个周待清理，"
                  f"约 {dev['totals']['estimated_bytes'] / 1024 / 1024:.1f} MB")
        print(f"合计预计释放 {result['totals']['estimated_bytes'] / 1024 / 1024:.1f} MB")
        print("（--dry-run：未做任何修改）")
    else:
        stats = result["db_stats"]
        print(f"删除文件 {result['files_deleted']} 项；"
              f"配置置空 {stats.get('config_cleared', 0)} 条；"
              f"日志删除 {stats.get('logs_deleted', 0)} 条；"
              f"STP 删除 {stats.get('stp_deleted', 0)} 条；"
              f"端口删除 {stats.get('port_deleted', 0)} 条；"
              f"邻居删除 {stats.get('neighbors_deleted', 0)} 条")
        print(f"预计释放 {result['bytes_freed'] / 1024 / 1024:.1f} MB")

    for err in result["errors"]:
        print(f"  [错误] {err}")

    return 1 if result["errors"] else 0


if __name__ == "__main__":
    raise SystemExit(main())

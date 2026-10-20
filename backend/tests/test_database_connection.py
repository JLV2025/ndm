"""数据库连接层 PRAGMA 配置测试。"""
import storage.database as db


def test_connection_sets_busy_timeout(tmp_path):
    """WAL 允许多读单写；采集 3 并发时必须等锁而不是立刻报 locked。"""
    original = db._db_path
    db.close_connection()
    try:
        db.init_db(str(tmp_path))
        conn = db.get_connection()
        assert conn.execute("PRAGMA busy_timeout").fetchone()[0] == 30000
    finally:
        db.close_connection()
        db._db_path = original

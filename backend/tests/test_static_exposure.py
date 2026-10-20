"""静态目录暴露回归测试。

`data_root` 里有 `ndm.db`、备份文件和设备的 running-config，
绝不能整体挂成未鉴权的静态目录。文件访问应走 `/api/data/...`。
"""
import importlib
import sys

import pytest
import yaml
from fastapi.testclient import TestClient

import storage.database as db


@pytest.fixture
def app_client(tmp_path, monkeypatch):
    """用临时 settings/data_root 导入 main，避免碰真实数据库。"""
    settings = tmp_path / "settings.yaml"
    settings.write_text(
        yaml.safe_dump({"data_root": str(tmp_path)}, allow_unicode=True),
        encoding="utf-8",
    )
    monkeypatch.setenv("SETTINGS_CONFIG_PATH", str(settings))

    original_path = db._db_path
    db.close_connection()
    sys.modules.pop("main", None)
    try:
        main = importlib.import_module("main")
        yield TestClient(main.app), tmp_path, main
    finally:
        db.close_connection()
        db._db_path = original_path
        sys.modules.pop("main", None)


def test_data_root_is_not_served_as_static_directory(app_client):
    client, data_root, _ = app_client
    # 导入 main 时 init_db 已在临时 data_root 建库
    assert (data_root / "ndm.db").exists()

    response = client.get("/data/ndm.db")

    assert response.status_code == 404, "data_root 不应通过 /data 静态目录暴露"

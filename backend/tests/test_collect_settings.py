"""采集并发配置端点测试。"""
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.collector import router


def _client() -> TestClient:
    app = FastAPI()
    app.include_router(router, prefix="/api/collect")
    return TestClient(app)


def _write_settings(tmp_path, max_parallel):
    path = tmp_path / "settings.yaml"
    path.write_text(f"collection:\n  max_parallel: {max_parallel}\n", encoding="utf-8")
    return path


def test_collect_settings_reads_max_parallel(tmp_path, monkeypatch):
    path = _write_settings(tmp_path, 6)
    monkeypatch.setenv("SETTINGS_CONFIG_PATH", str(path))

    res = _client().get("/api/collect/settings")

    assert res.status_code == 200
    assert res.json() == {"max_parallel": 6}


def test_collect_settings_clamps_to_1_8(tmp_path, monkeypatch):
    path = _write_settings(tmp_path, 99)
    monkeypatch.setenv("SETTINGS_CONFIG_PATH", str(path))
    assert _client().get("/api/collect/settings").json() == {"max_parallel": 8}

    path = _write_settings(tmp_path, 0)
    monkeypatch.setenv("SETTINGS_CONFIG_PATH", str(path))
    assert _client().get("/api/collect/settings").json() == {"max_parallel": 1}


def test_collect_settings_falls_back_on_invalid(tmp_path, monkeypatch):
    path = tmp_path / "settings.yaml"
    path.write_text("collection:\n  max_parallel: not-a-number\n", encoding="utf-8")
    monkeypatch.setenv("SETTINGS_CONFIG_PATH", str(path))

    assert _client().get("/api/collect/settings").json() == {"max_parallel": 6}

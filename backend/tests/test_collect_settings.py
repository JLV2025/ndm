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
    path = _write_settings(tmp_path, 5)
    monkeypatch.setenv("SETTINGS_CONFIG_PATH", str(path))

    res = _client().get("/api/collect/settings")

    assert res.status_code == 200
    assert res.json() == {"max_parallel": 5}


def test_collect_settings_clamps_to_1_5(tmp_path, monkeypatch):
    path = _write_settings(tmp_path, 99)
    monkeypatch.setenv("SETTINGS_CONFIG_PATH", str(path))
    assert _client().get("/api/collect/settings").json() == {"max_parallel": 5}

    path = _write_settings(tmp_path, 0)
    monkeypatch.setenv("SETTINGS_CONFIG_PATH", str(path))
    assert _client().get("/api/collect/settings").json() == {"max_parallel": 1}


def test_collect_settings_falls_back_on_invalid(tmp_path, monkeypatch):
    path = tmp_path / "settings.yaml"
    path.write_text("collection:\n  max_parallel: not-a-number\n", encoding="utf-8")
    monkeypatch.setenv("SETTINGS_CONFIG_PATH", str(path))

    assert _client().get("/api/collect/settings").json() == {"max_parallel": 5}


def test_update_settings_persists_and_preserves_comments(tmp_path, monkeypatch):
    path = tmp_path / "settings.yaml"
    path.write_text(
        "# keep this comment\ncollection:\n  max_parallel: 5\nllm:\n  providers: []\n",
        encoding="utf-8",
    )
    monkeypatch.setenv("SETTINGS_CONFIG_PATH", str(path))
    client = _client()

    res = client.put("/api/collect/settings", json={"max_parallel": 4})

    assert res.status_code == 200
    assert res.json() == {"max_parallel": 4}
    assert client.get("/api/collect/settings").json() == {"max_parallel": 4}
    text = path.read_text(encoding="utf-8")
    assert "# keep this comment" in text
    assert "llm:" in text


def test_update_settings_rejects_out_of_range(tmp_path, monkeypatch):
    path = _write_settings(tmp_path, 5)
    monkeypatch.setenv("SETTINGS_CONFIG_PATH", str(path))
    client = _client()

    for value in (6, 9):
        res = client.put("/api/collect/settings", json={"max_parallel": value})
        assert res.status_code == 422


def test_update_settings_missing_file_returns_409(tmp_path, monkeypatch):
    path = tmp_path / "missing.yaml"
    monkeypatch.setenv("SETTINGS_CONFIG_PATH", str(path))

    res = _client().put("/api/collect/settings", json={"max_parallel": 4})

    assert res.status_code == 409

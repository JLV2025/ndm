"""采集流式端点测试。"""
import time

from fastapi import FastAPI
from fastapi.testclient import TestClient

import api.collector as collector_api
import services.collector_service as collector_service


def _client() -> TestClient:
    app = FastAPI()
    app.include_router(collector_api.router, prefix="/api/collect")
    return TestClient(app)


def test_collect_stream_emits_progress_and_final_result(monkeypatch, tmp_path):
    device = {
        "name": "SW1", "ip": "10.0.0.1", "type": "cisco_ios",
        "platform": "cisco_ios", "model": "", "location": "", "notes": "",
        "serial_number": "", "username": "", "uplink_ports": [],
    }
    monkeypatch.setattr(collector_api, "get_device_by_name", lambda name: device)
    monkeypatch.setattr(collector_api, "member_reject_message", lambda name: "")
    monkeypatch.setattr(collector_api, "load_settings", lambda: {"data_root": str(tmp_path)})
    monkeypatch.setattr(
        collector_service,
        "get_collection_progress",
        lambda name: {
            "step": "collecting", "progress": 50,
            "cmd_done": 4, "total_cmds": 8,
        },
    )

    def fake_collect(*args, **kwargs):
        time.sleep(0.15)
        return {"name": "SW1", "ip": "10.0.0.1", "status": "success"}

    monkeypatch.setattr(collector_service, "collect_device", fake_collect)

    with _client().stream(
        "POST", "/api/collect/SW1/stream",
        data={"username": "u", "password": "p"},
    ) as res:
        assert res.status_code == 200
        body = "".join(res.iter_text())

    assert '"progress"' in body
    assert '"success": true' in body
    assert '"status": "success"' in body

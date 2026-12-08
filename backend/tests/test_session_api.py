"""修复工作台会话 API 测试（TestClient + 假 DeviceConnection）。"""
import sys
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

import api.session as session_api  # noqa: E402
from services import device_session as ds  # noqa: E402
from services.device_session import WorkbenchError  # noqa: E402


class FakeConn:
    connect_ok = True
    enable_ok = True
    outputs: dict = {}

    def __init__(self, config):
        self.config = config
        self.connection = self
        self.secret = ""
        self.calls = []
        self._last_error = ""
        self._last_error_code = ""
        self.privileged = type(self).enable_ok

    def connect(self, u, p):
        self.calls.append(("connect", u, p))
        return type(self).connect_ok

    def check_enable_mode(self):
        return self.privileged

    def enable(self):
        self.privileged = True

    def send_command(self, cmd, read_timeout=None, last_read=None):
        self.calls.append(("cmd", cmd))
        return type(self).outputs.get(cmd, "")

    def send_config_set(self, cmds, read_timeout=None):
        self.calls.append(("config_set", list(cmds)))
        return "config applied"

    def exit_config_mode(self):
        self.calls.append(("exit_config",))

    def disconnect(self):
        self.calls.append(("disconnect",))


DEVICE = {"name": "SW1", "ip": "10.0.0.1", "type": "cisco_ios",
          "platform": "cisco_ios_xe", "location": "SHA"}


@pytest.fixture(autouse=True)
def clean(monkeypatch):
    ds._reset_for_tests()
    FakeConn.connect_ok = True
    FakeConn.enable_ok = True
    FakeConn.outputs = {}
    monkeypatch.setattr("collectors.base.DeviceConnection", FakeConn)
    monkeypatch.setattr(session_api, "get_device_by_name", lambda name: DEVICE if name == "SW1" else None)
    monkeypatch.setattr(session_api, "member_reject_message", lambda name: "")
    yield
    ds._reset_for_tests()


def _client():
    app = FastAPI()
    app.include_router(session_api.router)
    app.add_exception_handler(WorkbenchError, session_api.workbench_exception_handler)
    return TestClient(app)


def _login(client):
    res = client.post("/api/session/login", json={
        "device_name": "SW1", "username": "admin", "password": "pw"})
    assert res.status_code == 200, res.text
    return res.json()["session"]["session_id"]


def test_登录与状态查询():
    client = _client()
    sid = _login(client)
    res = client.get("/api/session/status", headers={"X-Session-Id": sid})
    assert res.status_code == 200
    body = res.json()["session"]
    assert body["device"] == "SW1" and body["privileged"] is True
    assert body["idle_expires_in_seconds"] > 0


def test_缺少会话头返回401():
    res = _client().get("/api/session/status")
    assert res.status_code == 401
    assert res.json()["error_code"] == "session_required"


def test_设备不存在返回404(monkeypatch):
    monkeypatch.setattr(session_api, "get_device_by_name", lambda name: None)
    res = _client().post("/api/session/login", json={
        "device_name": "NOPE", "username": "admin", "password": "pw"})
    assert res.status_code == 404


def test_配置端点返回实时配置与findings(monkeypatch):
    FakeConn.outputs = {"show running-config": ("hostname SW1\n" + "x" * 1200)}
    monkeypatch.setattr(session_api, "_analyze_live", lambda rec, config: {
        "findings": [{"rule_id": "r1", "lines": [1], "title": "t"}],
        "counts": {"强烈建议": 1}, "port_roles": {}, "exempt_count": 0,
        "device_info": {"platform": "cisco"}, "engine_platform": "cisco",
        "ruleset_hash": "rs", "exceptions_hash": "ex",
        "aux_from": "last_collection", "aux_warnings": ["w"],
        "stored_audit": {"week": "2026-38"},
    })
    client = _client()
    sid = _login(client)
    res = client.get("/api/session/config", headers={"X-Session-Id": sid})
    assert res.status_code == 200
    body = res.json()
    assert body["config"].startswith("hostname SW1")
    assert body["findings"][0]["key"] == "r1#0"
    assert body["ruleset_hash"] == "rs" and body["exceptions_hash"] == "ex"
    assert body["analysis_source"] == "live"
    assert body["config_hash"]


def test_配置过短跳过分析():
    FakeConn.outputs = {"show running-config": "hostname SW1\n"}
    client = _client()
    sid = _login(client)
    body = client.get("/api/session/config", headers={"X-Session-Id": sid}).json()
    assert body["findings"] == [] and body["analysis_error"]


def test_执行查询命令():
    FakeConn.outputs = {"show clock": "12:00"}
    client = _client()
    sid = _login(client)
    res = client.post("/api/session/execute",
                      headers={"X-Session-Id": sid},
                      json={"text": "show clock", "mode": "show", "save": False})
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "success" and "12:00" in body["output"]


def test_危险命令返回blocked():
    client = _client()
    sid = _login(client)
    res = client.post("/api/session/execute",
                      headers={"X-Session-Id": sid},
                      json={"text": "reload", "mode": "config", "save": False})
    assert res.status_code == 200
    assert res.json()["status"] == "blocked"


def test_预检端点():
    res = _client().post("/api/session/check",
                         json={"text": "reload\ninterface 1/1/1", "mode": "show"})
    assert res.status_code == 200
    body = res.json()
    assert [b["cmd"] for b in body["blocked"]] == ["reload"]
    # 两条命令都不是只读命令 → 查询模式各报一条
    assert len(body["mode_errors"]) == 2


def test_心跳与幂等关闭():
    client = _client()
    sid = _login(client)
    assert client.post("/api/session/heartbeat",
                       headers={"X-Session-Id": sid}).status_code == 200
    first = client.post("/api/session/close", headers={"X-Session-Id": sid}).json()
    second = client.post("/api/session/close", headers={"X-Session-Id": sid}).json()
    assert first["closed"] is True and first["already_closed"] is False
    assert second["closed"] is False and second["already_closed"] is True

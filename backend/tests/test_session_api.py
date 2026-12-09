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


def test_强制接管旧会话():
    client = _client()
    old_sid = _login(client)
    res = client.post("/api/session/login", json={
        "device_name": "SW1", "username": "admin", "password": "pw",
        "force": True})
    assert res.status_code == 200
    new_sid = res.json()["session"]["session_id"]
    assert new_sid != old_sid
    # 旧会话已关闭 → 410，且错误响应也不能被浏览器缓存
    old = client.get("/api/session/status",
                     headers={"X-Session-Id": old_sid})
    assert old.status_code == 410
    assert old.headers.get("cache-control") == "no-store"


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
    assert res.headers.get("cache-control") == "no-store"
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


# ---------------------------------------------------------------- 修复建议

def _prepare_config(client, monkeypatch, finding=None):
    """登录并刷新配置，返回 (sid, config 响应)。"""
    FakeConn.outputs = {"show running-config": "hostname SW1\n" + "x" * 1200}
    finding = finding or {
        "rule_id": "r1", "lines": [1], "title": "t",
        "current": "", "fix": "ntp server 1.1.1.1", "why": "",
    }
    monkeypatch.setattr(session_api, "_analyze_live", lambda rec, config: {
        "findings": [finding],
        "counts": {}, "port_roles": {}, "exempt_count": 0,
        "device_info": {"platform": "cisco", "role": "access"},
        "engine_platform": "cisco",
        "ruleset_hash": "rs", "exceptions_hash": "ex",
        "aux_from": "last_collection", "aux_warnings": [],
        "stored_audit": None,
    })
    sid = _login(client)
    res = client.get("/api/session/config", headers={"X-Session-Id": sid})
    assert res.status_code == 200
    return sid, res.json()


def _remediation_body(cfg, **overrides):
    body = {"finding_key": "r1#0", "config_hash": cfg["config_hash"],
            "ruleset_hash": cfg["ruleset_hash"],
            "exceptions_hash": cfg["exceptions_hash"]}
    body.update(overrides)
    return body


def _fake_suggestion(**kwargs):
    assert kwargs["device_name"] == "SW1"
    assert kwargs["platform"] == "cisco"
    return {
        "source": "ai", "provider": "Strata(test)", "device": "SW1",
        "platform": "cisco", "finding_rule_id": "r1",
        "summary": "配置 NTP", "evidence_lines": [1],
        "suggested_commands": [{
            "command": "ntp server 1.1.1.1", "explanation": "指定 NTP 服务器",
            "risk": "low", "mode": "config",
            "check": {"blocked": False, "warnings": [], "blocked_reason": ""},
        }],
        "confidence": "high", "caveats": [],
        "snippet": {"text": "L1: hostname SW1", "lines": [1],
                    "truncated": False, "chars": 18},
        "generated_at": "x", "duration_ms": 10,
    }


def test_修复建议_成功(monkeypatch):
    client = _client()
    sid, cfg = _prepare_config(client, monkeypatch)
    monkeypatch.setattr(session_api.remediation_ai, "generate_suggestion",
                        _fake_suggestion)
    res = client.post("/api/session/remediation", headers={"X-Session-Id": sid},
                      json=_remediation_body(cfg))
    assert res.status_code == 200
    body = res.json()
    assert body["finding_key"] == "r1#0"
    assert body["finding"]["rule_id"] == "r1"
    assert body["suggested_commands"][0]["explanation"] == "指定 NTP 服务器"
    assert body["config_hash"] == cfg["config_hash"]


def test_修复建议_未分析返回409():
    client = _client()
    sid = _login(client)
    res = client.post("/api/session/remediation", headers={"X-Session-Id": sid},
                      json={"finding_key": "r1#0"})
    assert res.status_code == 409
    assert res.json()["error_code"] == "analysis_required"


def test_修复建议_配置变化返回409(monkeypatch):
    client = _client()
    sid, cfg = _prepare_config(client, monkeypatch)
    res = client.post("/api/session/remediation", headers={"X-Session-Id": sid},
                      json=_remediation_body(cfg, config_hash="stale"))
    assert res.status_code == 409
    assert res.json()["error_code"] == "config_changed"


def test_修复建议_本地不可用返回规则fallback(monkeypatch):
    client = _client()
    sid, cfg = _prepare_config(client, monkeypatch)

    def unavailable(**kwargs):
        raise session_api.remediation_ai.LocalLLMUnavailable("没有本地 provider")

    monkeypatch.setattr(session_api.remediation_ai, "generate_suggestion", unavailable)
    res = client.post("/api/session/remediation", headers={"X-Session-Id": sid},
                      json=_remediation_body(cfg))
    assert res.status_code == 503
    body = res.json()
    assert body["error_code"] == "local_llm_unavailable"
    assert body["fallback"]["source"] == "rule"
    assert body["fallback"]["suggested_commands"][0]["command"] == "ntp server 1.1.1.1"


def test_AI命令检查(monkeypatch):
    client = _client()
    sid = _login(client)

    def fake_check(**kwargs):
        assert kwargs["device_name"] == "SW1"
        assert kwargs["platform"] == "cisco"
        assert "Invalid input" in kwargs["output"]
        return {
            "source": "ai", "provider": "local", "device": "SW1",
            "platform": "cisco", "mode": "config",
            "summary": "命令有误",
            "problems": [{"command": "ip tacacs source-interface Vlan 1",
                          "problem": "平台不支持", "severity": "error"}],
            "suggested_commands": [], "confidence": "high",
            "caveats": [], "generated_at": "x", "duration_ms": 10,
        }

    monkeypatch.setattr(session_api.remediation_ai, "generate_command_check", fake_check)
    res = client.post("/api/session/command-check", headers={"X-Session-Id": sid},
                      json={"commands_text": "ip tacacs source-interface Vlan 1",
                            "mode": "config",
                            "output": "% Invalid input detected at '^' marker."})
    assert res.status_code == 200
    body = res.json()
    assert body["problems"][0]["problem"] == "平台不支持"
    assert body["session"]["device"] == "SW1"


def test_AI命令检查_本地不可用(monkeypatch):
    client = _client()
    sid = _login(client)

    def unavailable(**kwargs):
        raise session_api.remediation_ai.LocalLLMUnavailable("没有本地 provider")

    monkeypatch.setattr(session_api.remediation_ai, "generate_command_check", unavailable)
    res = client.post("/api/session/command-check", headers={"X-Session-Id": sid},
                      json={"commands_text": "show clock", "mode": "show"})
    assert res.status_code == 503
    assert res.json()["error_code"] == "local_llm_unavailable"


def test_修复建议_例外发现被拒绝(monkeypatch):
    client = _client()
    sid, cfg = _prepare_config(client, monkeypatch, finding={
        "rule_id": "r1", "lines": [1], "title": "t", "fix": "",
        "exempt": {"status": "active"},
    })
    res = client.post("/api/session/remediation", headers={"X-Session-Id": sid},
                      json=_remediation_body(cfg))
    assert res.status_code == 409
    assert res.json()["error_code"] == "finding_exempt"

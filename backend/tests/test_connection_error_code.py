"""连接失败分类测试。

前端批量采集要区分“用户名/密码错误”与网络/其他错误，不能靠错误字符串猜。
"""
from types import SimpleNamespace

import pytest
from netmiko.exceptions import NetmikoAuthenticationException, NetmikoTimeoutException

import collectors.base as base_mod
import services.collector_service as cs
from collectors.base import DeviceConnection


def _conn():
    return DeviceConnection({
        "name": "SW1", "ip": "10.0.0.1", "type": "cisco_ios",
        "platform": "cisco_ios", "port": 22, "timeout": 5,
    })


def test_auth_failure_sets_error_code(monkeypatch):
    def boom(**kwargs):
        raise NetmikoAuthenticationException("bad password")

    monkeypatch.setattr(base_mod, "ConnectHandler", boom)

    conn = _conn()
    assert conn.connect("user", "wrong") is False
    assert conn._last_error_code == "auth_failed"
    assert "认证失败" in conn._last_error


def test_timeout_sets_error_code(monkeypatch):
    def boom(**kwargs):
        raise NetmikoTimeoutException("timeout")

    monkeypatch.setattr(base_mod, "ConnectHandler", boom)

    conn = _conn()
    assert conn.connect("user", "pw") is False
    assert conn._last_error_code == "timeout"


def test_generic_connect_error_sets_error_code(monkeypatch):
    def boom(**kwargs):
        raise OSError("network down")

    monkeypatch.setattr(base_mod, "ConnectHandler", boom)

    conn = _conn()
    assert conn.connect("user", "pw") is False
    assert conn._last_error_code == "connect_error"


def test_collect_device_returns_auth_error_code(monkeypatch, tmp_path):
    fake_conn = SimpleNamespace(
        connect=lambda u, p: False,
        _last_error="SSH 认证失败：用户名或密码错误",
        _last_error_code="auth_failed",
    )
    monkeypatch.setattr(cs, "_get_device_connection", lambda: (lambda config: fake_conn))
    monkeypatch.setattr("subprocess.run", lambda *a, **k: SimpleNamespace(returncode=0))

    device = SimpleNamespace(
        name="SW1", ip="10.0.0.1", type="cisco_ios", platform="cisco_ios",
        model="", serial_number="", location="", notes="",
        username="", uplink_ports=[],
    )

    result = cs.collect_device(device, "user", "wrong", {"data_root": str(tmp_path)})

    assert result["status"] == "failed"
    assert result["error_code"] == "auth_failed"

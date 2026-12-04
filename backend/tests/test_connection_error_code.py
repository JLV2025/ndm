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


class _CaptureLogger:
    """记录 base.py 的诊断日志（不依赖 logging 层级传播）。"""

    def __init__(self):
        self.calls = []

    def _record(self, level, msg, args):
        self.calls.append((level, msg, args))

    def debug(self, msg, *args):
        self._record("debug", msg, args)

    def info(self, msg, *args):
        self._record("info", msg, args)

    def warning(self, msg, *args):
        self._record("warning", msg, args)

    def error(self, msg, *args):
        self._record("error", msg, args)

    def text(self):
        return "\n".join((m % a) if a else m for _, m, a in self.calls)


@pytest.mark.parametrize("message,expected", [
    ("Authentication timeout.", "auth_timeout"),
    ("Authentication failed: transport shut down or saw EOF", "auth_transport_closed"),
    ("No authentication methods available", "auth_no_methods"),
    ("Authentication failed.", "auth_rejected"),
    ("something else", "auth_unknown"),
])
def test_classify_auth_failure(message, expected):
    assert DeviceConnection._classify_auth_failure(message) == expected


def test_auth_timeout_logs_full_reason(monkeypatch):
    """认证超时被 Netmiko 包装后，日志里必须保留真实原因（UI 会截断前 100 字符）。"""
    full = (
        "Authentication to device failed.\n\nCommon causes of this problem are:\n"
        "1. Invalid username and password\n2. Incorrect SSH-key file\n"
        "3. Connecting to the wrong device\n\nAuthentication timeout."
    )

    def boom(**kwargs):
        raise NetmikoAuthenticationException(full)

    cap = _CaptureLogger()
    monkeypatch.setattr(base_mod, "ConnectHandler", boom)
    monkeypatch.setattr(base_mod, "logger", cap)

    conn = _conn()
    assert conn.connect("user", "pw") is False
    assert conn._last_error_code == "auth_failed"

    text = cap.text()
    assert "归类=auth_timeout" in text
    assert "Authentication timeout." in text


def test_connect_retries_auth_failure_with_delay(monkeypatch):
    """第二轮重试轮：TACACS 慢/抖动时，认证失败按间隔重试。"""
    calls = {"n": 0}
    sleeps = []

    def boom(**kwargs):
        calls["n"] += 1
        raise NetmikoAuthenticationException("Authentication failed.")

    monkeypatch.setattr(base_mod, "ConnectHandler", boom)
    monkeypatch.setattr(base_mod.time, "sleep", lambda s: sleeps.append(s))

    conn = DeviceConnection({
        "name": "SW1", "ip": "10.0.0.1", "type": "cisco_ios",
        "platform": "cisco_ios", "port": 22, "timeout": 5,
        "login_retries": 3, "login_retry_delay": 2,
    })
    assert conn.connect("user", "pw") is False
    assert calls["n"] == 3
    assert sleeps == [2, 2]


def test_connect_does_not_retry_non_auth_failure(monkeypatch):
    """网络/超时类失败不重复打设备，只有认证失败才重试。"""
    calls = {"n": 0}

    def boom(**kwargs):
        calls["n"] += 1
        raise NetmikoTimeoutException("timeout")

    monkeypatch.setattr(base_mod, "ConnectHandler", boom)

    conn = DeviceConnection({
        "name": "SW1", "ip": "10.0.0.1", "type": "cisco_ios",
        "platform": "cisco_ios", "port": 22, "timeout": 5,
        "login_retries": 5, "login_retry_delay": 1,
    })
    assert conn.connect("user", "pw") is False
    assert calls["n"] == 1


class _FakeTimingChannel:
    def __init__(self):
        self.calls = []

    def send_command_timing(self, command_string, read_timeout, last_read):
        self.calls.append((command_string, read_timeout, last_read))
        return "Current configuration:" if "running" in command_string else ""


def test_slow_config_uses_long_last_read():
    """慢速模式：配置读取 last_read=40s、read_timeout=90s。"""
    conn = DeviceConnection({
        "name": "SW1", "ip": "10.0.0.1", "type": "aruba_aoscx",
        "platform": "aruba_aoscx", "port": 22, "timeout": 5,
        "slow_config": True,
    })
    conn.actual_device_type = "aruba_aoscx"
    conn.connection = _FakeTimingChannel()

    conn.collect_config()

    assert conn.connection.calls == [
        ("show running-config", 90, 40.0),
        ("show startup-config", 90, 40.0),
    ]


def test_default_config_keeps_existing_timeouts():
    """第一轮保持现状：last_read=5s、read_timeout=40s。"""
    conn = DeviceConnection({
        "name": "SW1", "ip": "10.0.0.1", "type": "aruba_aoscx",
        "platform": "aruba_aoscx", "port": 22, "timeout": 5,
    })
    conn.actual_device_type = "aruba_aoscx"
    conn.connection = _FakeTimingChannel()

    conn.collect_config()

    assert conn.connection.calls == [
        ("show running-config", 40, 5.0),
        ("show startup-config", 40, 5.0),
    ]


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

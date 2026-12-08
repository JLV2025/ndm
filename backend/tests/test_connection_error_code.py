"""连接失败分类测试。

前端批量采集要区分“用户名/密码错误”与网络/其他错误，不能靠错误字符串猜。
"""
import logging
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


class _FakePromptChannel:
    def __init__(self):
        self.calls = []

    def send_command(self, command_string, read_timeout):
        self.calls.append((command_string, read_timeout))
        return "output-123"


class _FakeNetmikoPrompt:
    """成功登录用的 Netmiko 桩（Cisco 路径）。"""

    def __init__(self, **kwargs):
        self.commands = []
        self.base_prompt = "SW1#"

    def find_prompt(self):
        return "SW1#"

    def check_enable_mode(self):
        return True

    def send_command(self, command, read_timeout=None, **kwargs):
        self.commands.append(command)
        return ""

    def send_command_timing(self, command_string, read_timeout=None, last_read=None, **kwargs):
        self.commands.append(command_string)
        return ""

    def disconnect(self):
        pass


def test_send_command_logs_timing(monkeypatch):
    """命令级埋点：记录命令、耗时、输出字节数与读取模式，不记录输出内容。"""
    conn = _conn()
    conn.actual_device_type = "cisco_ios"
    conn.connection = _FakePromptChannel()

    cap = _CaptureLogger()
    monkeypatch.setattr(base_mod, "logger", cap)

    out = conn.send_command("show version", read_timeout=20)

    assert out == "output-123"
    text = cap.text()
    assert "show version" in text
    assert "mode=prompt" in text
    assert "输出=10字节" in text or "输出=10 字节" in text
    assert "output-123" not in text          # 绝不记录命令输出内容
    assert getattr(conn, "command_count", 0) == 1


def test_connect_records_login_seconds(monkeypatch):
    """登录成功后保存登录耗时，供单台总耗时摘要使用。"""
    monkeypatch.setattr(base_mod, "ConnectHandler", lambda **kwargs: _FakeNetmikoPrompt())

    conn = _conn()
    assert conn.connect("user", "pw") is True

    assert getattr(conn, "last_connect_seconds", None) is not None
    assert conn.last_connect_seconds >= 0
    assert getattr(conn, "command_count", 0) >= 1   # terminal length 0 也算一条


class _FakeNetmikoAruba(_FakeNetmikoPrompt):
    def __init__(self, **kwargs):
        super().__init__(**kwargs)
        self.timing_calls = []

    def send_command_timing(self, command_string, read_timeout=None, last_read=None, **kwargs):
        self.timing_calls.append((command_string, read_timeout, last_read))
        return ""


def test_aruba_fast_commands_use_short_last_read():
    """Aruba 小输出命令的 last_read 从默认 5s 收紧到 2s。"""
    conn = DeviceConnection({
        "name": "SW1", "ip": "10.0.0.1", "type": "aruba_aoscx",
        "platform": "aruba_aoscx", "port": 22, "timeout": 5,
    })
    conn.actual_device_type = "aruba_aoscx"
    channel = _FakeTimingChannel()
    conn.connection = channel

    conn.collect_show_version()
    conn.collect_system_info()
    conn.collect_vsf_info()
    conn.collect_boot_history()
    conn.collect_lacp_aggregates()
    conn.collect_interface_status()

    assert channel.calls == [
        ("show version", 20, 2.0),
        ("show system", 20, 2.0),
        ("show vsf detail", 20, 2.0),
        ("show boot-history", 20, 2.0),
        ("show lacp aggregates", 30, 2.0),
        ("show interface brief", 20, 2.0),
    ]


def test_aruba_no_page_uses_short_last_read(monkeypatch):
    """Aruba 登录后的 no page 也用 2s 静默阈值。"""
    channel = _FakeNetmikoAruba()
    monkeypatch.setattr(base_mod, "ConnectHandler", lambda **kwargs: channel)

    conn = DeviceConnection({
        "name": "SW1", "ip": "10.0.0.1", "type": "aruba_aoscx",
        "platform": "aruba_aoscx", "port": 22, "timeout": 5,
    })

    assert conn.connect("user", "pw") is True
    assert channel.timing_calls == [("no page", 20, 2.0)]


def test_命令日志不出现明文密码(caplog):
    """工作台可能下发含密码的配置命令 —— 日志里只保留命令结构。"""
    conn = DeviceConnection({"name": "SW1", "type": "cisco_ios", "platform": "cisco_ios"})
    with caplog.at_level(logging.INFO):
        conn._log_command("username admin secret 0 SuperSecret123",
                          "prompt", 5.0, 120.0, 0.0, "ok")
    assert "SuperSecret123" not in caplog.text
    assert "username admin secret" in caplog.text

"""设备会话服务测试 —— 持久 SSH 会话、TTL、串行锁与安全边界。

用假 DeviceConnection（monkeypatch collectors.base.DeviceConnection）验证：
  · 登录成功 / 认证失败 / 超时分类
  · 一设备一会话；关闭后可重新登录
  · enable 提权与密码不落地
  · show/config 模式与危险命令兜底
  · TTL 回收、忙会话跳过、幂等关闭
  · 命令日志打码（不记录明文密码）
"""
import sys
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from services import device_session as ds  # noqa: E402


class FakeConn:
    """可配置的假 DeviceConnection；connection 指向自身以模拟 netmiko 层。"""

    connect_ok = True
    last_error_code = ""
    enable_ok = True
    enable_raises = False
    fail_on = None
    outputs: dict = {}
    config_output = "config applied"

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
        if not type(self).connect_ok:
            self._last_error = "SSH 认证失败：用户名或密码错误"
            self._last_error_code = type(self).last_error_code
            return False
        return True

    def check_enable_mode(self):
        return self.privileged

    def enable(self):
        self.calls.append(("enable",))
        if type(self).enable_raises:
            raise RuntimeError("enable rejected")
        self.privileged = True

    def send_command(self, cmd, read_timeout=None, last_read=None):
        self.calls.append(("cmd", cmd, read_timeout, last_read))
        if type(self).fail_on and cmd == type(self).fail_on:
            raise OSError("connection reset")
        return type(self).outputs.get(cmd, f"output of {cmd}")

    def send_config_set(self, cmds, read_timeout=None):
        self.calls.append(("config_set", list(cmds), read_timeout))
        return type(self).config_output

    def exit_config_mode(self):
        self.calls.append(("exit_config",))

    def disconnect(self):
        self.calls.append(("disconnect",))


DEVICE = {"name": "SW1", "ip": "10.0.0.1", "type": "cisco_ios",
          "platform": "cisco_ios_xe", "location": "SHA"}


@pytest.fixture(autouse=True)
def clean_registry(monkeypatch):
    ds._reset_for_tests()
    FakeConn.connect_ok = True
    FakeConn.last_error_code = ""
    FakeConn.enable_ok = True
    FakeConn.enable_raises = False
    FakeConn.fail_on = None
    FakeConn.outputs = {}
    FakeConn.config_output = "config applied"
    monkeypatch.setattr("collectors.base.DeviceConnection", FakeConn)
    yield
    ds._reset_for_tests()


def login(**kwargs):
    return ds.create_session(device=DEVICE, username="admin",
                             password="pw-secret", **kwargs)


# ---------------------------------------------------------------- 登录

def test_登录成功不保存密码():
    rec = login()
    assert rec.session_id and rec.device_name == "SW1"
    assert rec.privileged is True
    assert not hasattr(rec, "password")
    # 提权后 secret 必须清空（持久会话不长期持有 enable 密码）
    assert rec.conn.secret == ""
    meta = ds.session_meta(rec.session_id)
    assert meta["session_id"] == rec.session_id
    assert meta["idle_expires_in_seconds"] > 0


def test_认证失败映射401():
    FakeConn.connect_ok = False
    FakeConn.last_error_code = "auth_failed"
    with pytest.raises(ds.DeviceAuthFailed) as ei:
        login()
    assert ei.value.status_code == 401


def test_连接超时映射504():
    FakeConn.connect_ok = False
    FakeConn.last_error_code = "timeout"
    with pytest.raises(ds.DeviceTimeout) as ei:
        login()
    assert ei.value.status_code == 504


def test_同设备第二会话被拒绝_关闭后可重登():
    rec = login()
    with pytest.raises(ds.DeviceBusy):
        login()
    assert ds.close_session(rec.session_id) is True
    rec2 = login()
    assert rec2.session_id != rec.session_id


def test_强制接管空闲会话():
    """页面关闭留下的僵尸会话：force=True 断开旧连接后重新登录。"""
    old = login()
    new = login(force=True)
    assert new.session_id != old.session_id
    assert ("disconnect",) in old.conn.calls
    with pytest.raises(ds.SessionExpired):
        ds.get_session(old.session_id)


def test_强制接管不能打断执行中的命令():
    rec = login()
    assert rec.lock.acquire(timeout=0)
    try:
        with pytest.raises(ds.DeviceBusy):
            login(force=True)
    finally:
        rec.lock.release()


def test_断线会话主动断开连接():
    """读配置失败后必须断开 SSH，否则设备 VTY 会话会泄漏。"""
    rec = login()
    FakeConn.fail_on = "show running-config"
    with pytest.raises(ds.DeviceIOError):
        ds.read_running_config(rec.session_id)
    assert ("disconnect",) in rec.conn.calls
    with pytest.raises(ds.SessionExpired):
        ds.get_session(rec.session_id)


def test_enable密码提权失败仍可查询():
    FakeConn.enable_ok = False
    FakeConn.enable_raises = True
    rec = login(enable_password="enable-secret")
    assert rec.privileged is False
    assert "enable" in rec.enable_error
    assert rec.conn.secret == ""          # 失败也不能留着 secret


# ---------------------------------------------------------------- 执行

def test_show模式逐条执行():
    rec = login()
    FakeConn.outputs = {"show clock": "12:00"}
    res = ds.execute_commands(rec.session_id, commands=["show clock", "show ntp status"],
                              mode="show", save=False)
    assert res["status"] == "success"
    assert "show clock\n12:00" in res["output"]
    assert "show ntp status\noutput of show ntp status" in res["output"]
    assert rec.command_count == 2


def test_show模式拒绝配置命令():
    rec = login()
    with pytest.raises(ds.InvalidCommand):
        ds.execute_commands(rec.session_id, commands=["ntp server 1.1.1.1"],
                            mode="show", save=False)


def test_config模式未提权返回409():
    FakeConn.enable_ok = False
    FakeConn.enable_raises = True
    rec = login()
    with pytest.raises(ds.NotPrivileged) as ei:
        ds.execute_commands(rec.session_id, commands=["vlan 16"],
                            mode="config", save=False)
    assert ei.value.status_code == 409


def test_config模式下发并保存():
    rec = login()
    res = ds.execute_commands(rec.session_id, commands=["vlan 16", "name test"],
                              mode="config", save=True)
    assert res["status"] == "success"
    assert res["config_changed"] is True and res["saved"] is True
    assert rec.config_dirty is False
    assert ("config_set", ["vlan 16", "name test"], 60.0) in rec.conn.calls
    # Cisco 标准保存命令是 copy run start（write memory 是旧别名）
    assert ("cmd", "copy running-config startup-config", 60.0, None) in rec.conn.calls


def test_配置命令报错标记失败并跳过保存():
    """设备返回 % Invalid input 时不能当成功，更不能继续保存。"""
    rec = login()
    FakeConn.config_output = "% Invalid input detected at '^' marker."
    res = ds.execute_commands(
        rec.session_id, commands=["ip tacacs source-interface Vlan 1"],
        mode="config", save=True)
    assert res["status"] == "failed" and res["error"]
    assert res["saved"] is False and "跳过保存" in res["save_error"]
    assert not any(c[0] == "cmd" and c[1] == "copy running-config startup-config"
                   for c in rec.conn.calls)


def test_查询命令报错标记失败():
    rec = login()
    FakeConn.outputs = {"show bad": "% Invalid input detected at '^' marker."}
    res = ds.execute_commands(rec.session_id, commands=["show bad"],
                              mode="show", save=False)
    assert res["status"] == "failed" and "命令错误" in res["error"]


def test_config模式拒绝工作台管理命令():
    rec = login()
    with pytest.raises(ds.InvalidCommand):
        ds.execute_commands(rec.session_id, commands=["write memory"],
                            mode="config", save=False)


def test_危险命令执行前拦截且不触设备():
    rec = login()
    res = ds.execute_commands(rec.session_id, commands=["reload"],
                              mode="config", save=False)
    assert res["status"] == "blocked"
    assert ("config_set", ["reload"], 60.0) not in rec.conn.calls


def test_忙会话返回423():
    rec = login()
    assert rec.lock.acquire(timeout=0)
    try:
        with pytest.raises(ds.SessionBusy) as ei:
            ds.execute_commands(rec.session_id, commands=["show clock"],
                                mode="show", save=False)
        assert ei.value.status_code == 423
    finally:
        rec.lock.release()


# ---------------------------------------------------------------- 配置与缓存

def test_读取实时配置并记录指纹():
    rec = login()
    FakeConn.outputs = {"show running-config": "hostname SW1\nvlan 1\n"}
    text = ds.read_running_config(rec.session_id)
    assert text.startswith("hostname SW1")
    assert rec.config_hash and rec.config_hash == ds.config_fingerprint(text)
    assert ("cmd", "show running-config", 60.0, 5.0) in rec.conn.calls


def test_配置过大被拒绝():
    rec = login()
    FakeConn.outputs = {"show running-config": "x" * (ds.MAX_CONFIG_CHARS + 1)}
    with pytest.raises(ds.ConfigTooLarge) as ei:
        ds.read_running_config(rec.session_id)
    assert ei.value.status_code == 413


def test_分析缓存读写与失效():
    rec = login()
    ds.cache_analysis(rec.session_id, config_text="cfg", config_hash="h",
                      findings=[{"rule_id": "r1"}], counts={},
                      device_info={"platform": "cisco"},
                      ruleset_hash="rs", exceptions_hash="ex",
                      aux_from="last_collection", aux_warnings=[])
    cached = ds.get_cached_analysis(rec.session_id)
    assert cached and cached["findings"][0]["rule_id"] == "r1"
    ds.invalidate_analysis(rec.session_id)
    assert ds.get_cached_analysis(rec.session_id) is None


# ---------------------------------------------------------------- TTL / 关闭

def test_空闲过期回收并断开(monkeypatch):
    now = [1000.0]
    monkeypatch.setattr(ds.time, "monotonic", lambda: now[0])
    rec = login()
    now[0] += ds.IDLE_TIMEOUT + 1
    swept = ds.sweep_expired()
    assert rec.session_id in swept
    assert ("disconnect",) in rec.conn.calls
    with pytest.raises(ds.SessionExpired):
        ds.get_session(rec.session_id)


def test_忙会话过期时跳过(monkeypatch):
    now = [1000.0]
    monkeypatch.setattr(ds.time, "monotonic", lambda: now[0])
    rec = login()
    assert rec.lock.acquire(timeout=0)
    try:
        now[0] += ds.IDLE_TIMEOUT + 1
        assert ds.sweep_expired() == []      # 命令在途，不回收
    finally:
        rec.lock.release()
    assert ds.sweep_expired() == [rec.session_id]


def test_关闭幂等():
    rec = login()
    assert ds.close_session(rec.session_id) is True
    assert ds.close_session(rec.session_id) is False
    assert ("disconnect",) in rec.conn.calls


# 命令日志打码测试在 test_connection_error_code.py（那里不替换 DeviceConnection）。

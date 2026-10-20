"""采集前磁盘防呆测试。"""
from collections import namedtuple
from types import SimpleNamespace

import services.collector_service as cs

Usage = namedtuple("Usage", "total used free")
GB = 1024 ** 3


def test_disk_guard_blocks_when_free_below_threshold(monkeypatch):
    monkeypatch.setattr(cs.shutil, "disk_usage", lambda path: Usage(100 * GB, 99 * GB, 1 * GB))

    msg = cs._disk_guard("F:/tmp", {"retention": {"min_free_gb": 5, "min_free_percent": 10}})

    assert msg and "磁盘剩余空间不足" in msg


def test_disk_guard_uses_percent_threshold(monkeypatch):
    # 剩余 9GB < 10%（10GB），但 > 5GB → 仍应阻止
    monkeypatch.setattr(cs.shutil, "disk_usage", lambda path: Usage(100 * GB, 91 * GB, 9 * GB))

    assert cs._disk_guard("F:/tmp", {"retention": {"min_free_gb": 5, "min_free_percent": 10}})


def test_disk_guard_allows_when_enough(monkeypatch):
    monkeypatch.setattr(cs.shutil, "disk_usage", lambda path: Usage(100 * GB, 50 * GB, 50 * GB))

    assert cs._disk_guard("F:/tmp", {"retention": {"min_free_gb": 5, "min_free_percent": 10}}) is None


def test_disk_guard_defaults(monkeypatch):
    monkeypatch.setattr(cs.shutil, "disk_usage", lambda path: Usage(100 * GB, 94 * GB, 6 * GB))

    # 默认 5GB / 10% → 阈值取 max(5, 10)=10GB，6GB 不够
    assert cs._disk_guard("F:/tmp", {})


def test_collect_device_stops_before_ping_when_disk_full(monkeypatch, tmp_path):
    monkeypatch.setattr(cs, "_disk_guard", lambda data_root, settings: "磁盘剩余空间不足")
    pinged = []
    monkeypatch.setattr("subprocess.run", lambda *a, **k: pinged.append(1))

    device = SimpleNamespace(
        name="SW1", ip="10.0.0.1", type="cisco_ios",
        platform="cisco_ios", model="",
    )
    result = cs.collect_device(device, "user", "pw", {"data_root": str(tmp_path)})

    assert result["status"] == "failed"
    assert result["error_code"] == "disk_full"
    assert pinged == []

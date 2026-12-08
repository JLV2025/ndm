"""设备平台映射 —— 设备表 platform → 审计引擎平台名。

两套平台语义不同，禁止混用：
  · 设备表 `devices.platform`：`cisco_ios` / `cisco_ios_xe` / `cisco_ios_router` / `aruba_aoscx`
  · 审计引擎 `platform`：从配置文本推断的 `cisco` / `cx` / `unknown`
  · finding 里的 `platform` 是**规则适用标签**（全部 / cx / cisco），不是设备平台

AI 修复建议需要把设备平台显式传给模型，避免 Cisco/Aruba 命令混排。
"""
from __future__ import annotations

DEVICE_PLATFORM_TO_ENGINE = {
    "aruba_aoscx": "cx",
    "cisco_ios": "cisco",
    "cisco_ios_xe": "cisco",
    "cisco_ios_router": "cisco",
}

PLATFORM_LABEL = {
    "cx": "Aruba AOS-CX",
    "cisco": "Cisco IOS / IOS-XE",
    "unknown": "未知平台",
}


def map_device_platform(device_platform: str, device_type: str = "") -> str:
    """把设备表平台（或设备类型）映射成审计引擎平台名。"""
    value = (device_platform or "").strip().lower()
    if value in DEVICE_PLATFORM_TO_ENGINE:
        return DEVICE_PLATFORM_TO_ENGINE[value]

    dtype = (device_type or "").strip().lower()
    if dtype in DEVICE_PLATFORM_TO_ENGINE:
        return DEVICE_PLATFORM_TO_ENGINE[dtype]
    if dtype.startswith("cisco"):
        return "cisco"
    if dtype.startswith("aruba"):
        return "cx"
    return "unknown"

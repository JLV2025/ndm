"""
基础网络连接模块
使用 Netmiko 进行 SSH 连接
"""

import logging
import time

import netmiko
from netmiko import NetmikoTimeoutException, NetmikoAuthenticationException
from netmiko import ConnectHandler
from typing import Dict, Optional, Tuple, List

logger = logging.getLogger("ndm.collector")


class DeviceConnection:
    """网络设备连接管理器"""

    def __init__(self, device_config: Dict):
        self.config = device_config
        self.connection: Optional[ConnectHandler] = None
        self.hostname = device_config.get("name", "unknown")
        self._last_error = ""
        # 失败分类：前端批量采集据此区分“密码错误”与网络/其他错误
        self._last_error_code = ""
        self.configured_device_type = device_config.get("type", "cisco_ios")
        self.configured_platform = device_config.get("platform", "")
        self.actual_device_type = ""
        self.type_mismatch = False
        self.last_connect_seconds = 0.0
        self.command_count = 0

    @staticmethod
    def _resolve_device_type(device_type: str, platform: str) -> str:
        """设备类型映射到 Netmiko 驱动

        platform 不影响 Netmiko 驱动选择，仅用于命令分发。
        cisco_ios_router / cisco_ios_xe 使用 cisco_ios 驱动（CLI 兼容）。
        """
        if device_type == "cisco_ios_router":
            return "cisco_ios"
        return device_type

    @staticmethod
    def _classify_auth_failure(message: str) -> str:
        """把 Netmiko 认证异常的底层原因归类。

        Netmiko 把所有 paramiko.AuthenticationException 一律转成
        NetmikoAuthenticationException，不区分“密码错”与“认证超时”。这里依据
        paramiko.auth_handler 的异常文本做二次区分，便于诊断慢网络/设备问题。
        """
        low = (message or "").lower()
        if "authentication timeout" in low:
            return "auth_timeout"
        if "transport shut down or saw eof" in low:
            return "auth_transport_closed"
        if "no authentication methods" in low:
            return "auth_no_methods"
        if "authentication failed" in low:
            return "auth_rejected"
        return "auth_unknown"

    def _do_connect(self, username: str, password: str, device_type: str) -> bool:
        """单次连接尝试"""
        host = self.config.get("ip")
        port = self.config.get("port", 22)
        timeout = self.config.get("timeout", 30)
        started = time.monotonic()

        print(f"[连接] 设备={self.hostname}, IP={host}:{port}")
        print(f"[连接] 驱动={device_type}, 用户名={username}")
        logger.debug(
            "[SSH] 连接开始 device=%s ip=%s:%s driver=%s timeouts(conn/auth/banner)=%ss",
            self.hostname, host, port, device_type, timeout,
        )
        self._last_error_code = ""

        try:
            self.connection = ConnectHandler(
                device_type=device_type,
                host=host,
                port=port,
                username=username,
                password=password,
                conn_timeout=timeout,
                auth_timeout=timeout,
                banner_timeout=timeout,
            )

            elapsed = time.monotonic() - started
            self.last_connect_seconds = elapsed
            logger.info(
                "[SSH] 连接成功 device=%s ip=%s:%s driver=%s 耗时=%.2fs "
                "timeouts(conn/auth/banner)=%ss",
                self.hostname, host, port, device_type, elapsed, timeout,
            )
            if elapsed >= 30:
                logger.warning(
                    "[SSH] 登录耗时过长 device=%s ip=%s 耗时=%.2fs（未超时）",
                    self.hostname, host, elapsed,
                )

            # 调试：打印连接后的实际状态
            prompt = self.connection.find_prompt()
            print(f"[调试] 提示符: {repr(prompt)}")
            print(f"[调试] base_prompt: {repr(self.connection.base_prompt)}")
            print(f"[调试] enable模式: {self.connection.check_enable_mode()}")

            return True

        except NetmikoAuthenticationException as e:
            elapsed = time.monotonic() - started
            full_msg = str(e)
            reason = self._classify_auth_failure(full_msg)
            # 完整异常必须落日志：UI 文案固定为“用户名或密码错误”且只保留前 100 字符，
            # 真实原因（Authentication timeout. / transport shut down / 真拒绝）会被截掉。
            logger.error(
                "[SSH] 认证阶段失败 device=%s ip=%s:%s 耗时=%.2fs 归类=%s "
                "timeouts(conn/auth/banner)=%ss 完整异常=%r",
                self.hostname, host, port, elapsed, reason, timeout, full_msg,
            )
            print(f"SSH 认证失败（耗时 {elapsed:.1f}s，归类 {reason}）：{full_msg}")
            self.disconnect()
            self._last_error = f"SSH 认证失败：用户名或密码错误 ({str(e)[:100]})"
            self._last_error_code = "auth_failed"
            return False
        except NetmikoTimeoutException as e:
            elapsed = time.monotonic() - started
            logger.error(
                "[SSH] 连接超时 device=%s ip=%s:%s 耗时=%.2fs "
                "timeouts(conn/auth/banner)=%ss 完整异常=%r",
                self.hostname, host, port, elapsed, timeout, str(e),
            )
            print(f"SSH 连接超时（耗时 {elapsed:.1f}s）：{e}")
            self.disconnect()
            self._last_error = f"SSH 连接超时：设备不可达或端口不通 ({str(e)[:100]})"
            self._last_error_code = "timeout"
            return False
        except Exception as e:
            elapsed = time.monotonic() - started
            logger.error(
                "[SSH] 连接异常 device=%s ip=%s:%s 耗时=%.2fs 类型=%s 完整异常=%r",
                self.hostname, host, port, elapsed, type(e).__name__, str(e),
            )
            print(f"SSH 连接异常（耗时 {elapsed:.1f}s）：{e}")
            self.disconnect()
            self._last_error = f"SSH 连接异常：{str(e)[:200]}"
            self._last_error_code = "connect_error"
            return False

    def connect(self, username: str, password: str) -> bool:
        """建立 SSH 连接，同时关闭分页（整个会话有效）。

        ``login_retries`` / ``login_retry_delay`` 来自设备配置：第二轮重试轮用
        5 次登录、间隔 5 秒。只对认证失败（TACACS 慢/抖动）重试；网络/超时类失败
        不重复打设备。
        """
        platform = self.config.get("platform", "")
        device_type = self._resolve_device_type(self.configured_device_type, platform)

        try:
            retries = int(self.config.get("login_retries", 1))
        except (TypeError, ValueError):
            retries = 1
        retries = max(1, min(retries, 5))
        try:
            delay = float(self.config.get("login_retry_delay", 5))
        except (TypeError, ValueError):
            delay = 5.0

        for attempt in range(retries):
            if attempt > 0:
                time.sleep(delay)
            if self._do_connect(username, password, device_type):
                self.actual_device_type = device_type
                self.type_mismatch = (device_type != self.configured_device_type)
                # 会话级关闭分页，后续所有命令无需重复发送
                dt = self.actual_device_type
                if dt == "aruba_aoscx":
                    self.send_command("no page", read_timeout=20, last_read=2.0)
                elif dt.startswith("cisco"):
                    self.send_command("terminal length 0", read_timeout=20)
                return True
            # 只有认证拒绝才重试（TACACS 慢/抖动）；其他失败直接返回
            if self._last_error_code != "auth_failed":
                break
        return False

    def send_command(self, command: str, read_timeout: float = None, last_read: float = 5.0) -> str:
        """发送命令并返回输出。

        ``last_read`` 只对 Aruba 的 timing 读取生效：收到数据后静默多少秒视为命令结束。
        慢设备上的 running/startup-config 需要更大的值（见 collect_config 慢速模式）。
        """
        if self.connection is None:
            raise RuntimeError("未建立连接")

        rt = read_timeout if read_timeout is not None else 120.0
        self.command_count += 1

        device_type = self.actual_device_type or self.configured_device_type
        use_timing = device_type == "aruba_aoscx"

        if use_timing:
            print(f"[调试] send_command_timing ({device_type}): {command}")
            started = time.monotonic()
            result = self.connection.send_command_timing(
                command_string=command,
                read_timeout=rt,
                last_read=last_read,
            )
            self._log_command(command, "timing", last_read, rt, started, result)
            return result
        else:
            print(f"[调试] send_command ({device_type}): {command}")
            started = time.monotonic()
            try:
                result = self.connection.send_command(
                    command,
                    read_timeout=rt,
                )
                self._log_command(command, "prompt", last_read, rt, started, result)
                return result
            except OSError:
                # 回退到 send_command_timing（Netmiko 某些驱动不支持 send_command）
                print(f"[调试] send_command 失败，回退到 send_command_timing")
                started = time.monotonic()
                result = self.connection.send_command_timing(
                    command_string=command,
                    read_timeout=rt,
                    last_read=last_read,
                )
                self._log_command(command, "timing_fallback", last_read, rt, started, result)
                return result

    def _log_command(self, command: str, mode: str, last_read: float,
                     read_timeout: float, started: float, output: str) -> None:
        """记录单条命令耗时与输出字节数；绝不记录输出内容。

        命令文本先打码：交互式工作台可能下发含密码的配置命令
        （如 `username x secret 明文`），日志里不能出现凭据值。
        """
        elapsed = time.monotonic() - started
        size = len((output or "").encode("utf-8", errors="ignore"))
        try:
            from utils.redact import redact_secrets
            safe_command = redact_secrets(command)
        except Exception:
            safe_command = command
        logger.info(
            "[命令] device=%s cmd=%s mode=%s last_read=%s read_timeout=%s "
            "耗时=%.2fs 输出=%d字节",
            self.hostname, safe_command, mode, last_read, read_timeout, elapsed, size,
        )

    def _device_type(self) -> str:
        """当前实际设备类型（Netmiko 驱动名，cisco_ios_router 会被映射成 cisco_ios）"""
        return self.actual_device_type or self.configured_device_type

    def _platform(self) -> str:
        """当前设备平台类型"""
        return self.configured_platform or ""

    def _device_class(self) -> str:
        """命令分发用的设备类别

        _device_type() 返回的是 Netmiko 驱动名，cisco_ios_router 已被 _resolve_device_type
        降级成 cisco_ios，无法再区分路由器与交换机。platform 保留了更细的分类
        （cisco_ios_router / cisco_ios_xe），故命令分发一律走这里。
        """
        return self._platform() or self._device_type()

    def collect_config(self) -> Tuple[str, str]:
        """返回 (running-config, startup-config)。

        startup-config 与 running 比对可发现「改了但没保存」——设备一旦重启，
        未保存的变更会全部丢失（现网已实测到一例：C9500 的 SVL 链路配置）。
        **单独失败不能拖垮整个采集**，所以吞掉异常回空串：没采到就不判，
        绝不因为拿不到 startup 就把整台设备标成采集失败。

        ``slow_config=True``（仅第二轮重试轮）：慢设备上 ``last_read=40s``、
        ``read_timeout=90s``，避免回显后静默 5 秒就提前返回（32 字节空配置）。
        """
        slow = bool(self.config.get("slow_config", False))
        last_read = 40.0 if slow else 5.0
        read_timeout = 90 if slow else 40
        running = self.send_command(
            "show running-config", read_timeout=read_timeout, last_read=last_read,
        )
        startup = ""
        try:
            startup = self.send_command(
                "show startup-config", read_timeout=read_timeout, last_read=last_read,
            )
        except Exception as e:
            print(f"[收集警告] startup-config 获取失败（不影响其余采集）: {e}")
        return running, startup

    def collect_logs(self) -> str:
        """统一收集最新 300 条日志

        Cisco: terminal shell + show logging | tail 300
        Aruba: show logging -r -n 300
        """
        dt = self._device_type()
        if dt.startswith("cisco"):
            self.send_command("terminal shell", read_timeout=20)
            return self.send_command("show logging | tail 300", read_timeout=20)
        if dt == "aruba_aoscx":
            return self.send_command("show logging -r -n 300", read_timeout=20)
        return self.send_command("show log", read_timeout=20)

    def collect_interface_status(self) -> str:
        dt = self._device_type()
        if dt == "aruba_aoscx":
            # 保留 show interface brief —— 它带 Native VLAN 与「模式」(access/trunk)，前端 3 处在用，
            # 而 show interface physical 没有这两列。brief 混入的 lag 逻辑口在解析器里过滤。
            return self.send_command("show interface brief", read_timeout=20, last_read=2.0)
        return self.send_command("show interface status", read_timeout=20)

    def collect_interface_counters(self) -> str:
        """收集端口累计计数器（区间流量的原始读数）

        命令自带端口名且覆盖完整物理端口集合，因此**不需要**与端口清单做对齐 ——
        按索引对齐正是「数据落在错误端口」那个 bug 的根源。

        Cisco 交换机: show interfaces counters
        Cisco 路由器: show interfaces stats      （路由器上 counters 命令不可用）
        Aruba AOS-CX: show interface statistics  （绝不能加 non-zero / human-readable）
        """
        dc = self._device_class()
        if dc == "cisco_ios_router":
            return self.send_command("show interfaces stats", read_timeout=30)
        if dc.startswith("cisco"):
            return self.send_command("show interfaces counters", read_timeout=30)
        return self.send_command("show interface statistics", read_timeout=30)

    def collect_interface_description(self) -> str:
        """收集端口清单与描述（仅路由器需要）

        路由器上 show interface status 返回空，端口清单改由本命令提供。
        """
        return self.send_command("show interfaces description", read_timeout=20)

    def collect_show_version(self) -> str:
        # Aruba timing 模式用小静默阈值；Cisco 走提示符匹配，忽略 last_read
        return self.send_command("show version", read_timeout=20, last_read=2.0)

    def collect_show_interface_utilization(self) -> str:
        """收集端口利用率

        Cisco: show interfaces | include rate|load|packets
        Aruba: show interface utilization
        """
        dt = self._device_type()
        if dt == "aruba_aoscx":
            return self.send_command("show interface utilization", read_timeout=20)
        if dt.startswith("cisco"):
            return self.send_command("show interfaces | include rate|load|packets", read_timeout=20)
        return self.send_command("show interface utilization", read_timeout=20)

    def collect_cdp_neighbors(self) -> str:
        """收集 CDP 邻居信息"""
        return self.send_command("show cdp nei", read_timeout=60)

    def collect_lldp_neighbors(self) -> str:
        """收集 LLDP 邻居信息

        Cisco: show lldp neighbors (表格格式)
        Aruba CX: show lldp neighbor-info detail (分块 KV 格式)
        Aruba OS (非 CX): show lldp nei (缩写，该平台不接受 Cisco 语法)
        """
        dt = self._device_type()
        if dt == "aruba_aoscx":
            return self.send_command("show lldp neighbor-info detail", read_timeout=60)
        if dt.startswith("aruba"):
            return self.send_command("show lldp nei", read_timeout=60)
        return self.send_command("show lldp neighbors", read_timeout=60)

    def collect_lacp_aggregates(self) -> str:
        """收集 LACP 聚合组信息（Aruba CX）"""
        return self.send_command("show lacp aggregates", read_timeout=30, last_read=2.0)

    def collect_etherchannel_summary(self) -> str:
        """收集 EtherChannel 汇总信息（Cisco IOS）"""
        return self.send_command("show etherchannel summary", read_timeout=30)

    def collect_system_info(self) -> str:
        """收集系统信息（Aruba CX 用于获取序列号和型号）"""
        return self.send_command("show system", read_timeout=20, last_read=2.0)

    def collect_boot_history(self) -> str:
        """收集设备启动历史（Aruba CX 用于获取运行时间）

        Aruba: show boot-history → Current Boot, up for X days X hrs ...
        Cisco: 运行时间从 show version 中提取，无需单独收集
        """
        dt = self._device_type()
        if dt == "aruba_aoscx":
            return self.send_command("show boot-history", read_timeout=20, last_read=2.0)
        return ""

    def collect_vsf_info(self) -> str:
        """收集 VSF 堆叠信息（Aruba CX VSF 成员序列号）"""
        return self.send_command("show vsf detail", read_timeout=20, last_read=2.0)

    def collect_switch_detail(self) -> str:
        """收集 Cisco 堆叠信息

        Cisco IOS XE: show switch
        Cisco IOS:    show switch detail
        路由器不适用，返回空字符串。
        """
        if self.configured_device_type == "cisco_ios_router":
            return ""
        if self._platform() == "cisco_ios_xe":
            return self.send_command("show switch", read_timeout=20)
        return self.send_command("show switch detail", read_timeout=20)

    def collect_svl_uptime(self) -> str:
        """C9500 StackWise Virtual 特例：两个成员各自的运行时间

        老 C9500 的命令与其它平台都不一样：show version 里没有成员表、成员段也没有
        Switch Uptime，成员运行时间只能从 onboard logging 的 UPTIME SUMMARY 取
        （真机样本：SHAD1SWI01）。两段输出按 active、standby 顺序拼接，
        与 show version 的序列号顺序（1 号 = active）一致。
        """
        parts: list[str] = []
        for cmd in ("show logging onboard switch active RP active uptime",
                    "show logging onboard switch standby RP active uptime"):
            try:
                parts.append(self.send_command(cmd, read_timeout=25))
            except Exception as e:
                # 单机 C9500 没有 standby 段 —— 失败就少一段，由解析侧按值数决定是否使用
                print(f"[警告] {cmd} 采集失败: {e}")
        return "\n".join(parts)

    def collect_routing_table(self) -> str:
        """收集路由表（Cisco IOS 路由器）"""
        return self.send_command("show ip route", read_timeout=45)

    def collect_spanning_tree(self) -> str:
        """收集生成树信息（仅交换机；路由器不跑 STP）

        Cisco（PVST / Rapid-PVST）与 Aruba AOS-CX（RPVST）用同一条命令，
        输出均含每 VLAN 的 Root/Bridge ID 与端口级 Role/State 表。
        真机输出 9~33KB（15 个 VLAN 级别），read_timeout 放宽到 60 秒。
        """
        return self.send_command("show spanning-tree", read_timeout=60)

    def disconnect(self) -> None:
        """断开连接"""
        if self.connection is not None:
            try:
                self.connection.disconnect()
            except Exception as e:
                print(f"断开连接失败: {e}")
            self.connection = None

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc_val, exc_tb):
        self.disconnect()
        return False

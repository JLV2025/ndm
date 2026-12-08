"""设备持久会话 —— 登录一次，保持一条 SSH 连接供修复工作台逐条执行命令。

与批量执行（每次请求重连）不同：会话在服务端内存中持有 DeviceConnection，
命令串行执行、空闲/总寿命到期自动回收。纪律：

  · **服务端绝不保存密码**：只在 create_session 调用栈内使用；
    enable 密码提权后立即清空 connection.secret。
  · 不记录命令输出；命令文本进日志前先打码（见 collectors/base._log_command）。
  · 危险命令在执行前再次走 batch_exec.check_commands（前端被绕过也拦得住）。
  · 一设备一会话（避免两人同时改同一台设备）；全局最多 MAX_SESSIONS 个。

首期会话不落库：进程重启即全部失效，由 main.py 的 lifespan 统一 close_all。
"""
from __future__ import annotations

import datetime
import hashlib
import logging
import re
import secrets
import threading
import time
from dataclasses import dataclass, field
from typing import Any

from services.batch_exec import check_commands, classify_command, save_command

logger = logging.getLogger("ndm.workbench")

IDLE_TIMEOUT = 600          # 空闲 10 分钟回收
MAX_LIFETIME = 3600         # 单会话总寿命 60 分钟
MAX_SESSIONS = 8            # 全局并发会话上限
MAX_CONFIG_CHARS = 2_000_000
MAX_OUTPUT_CHARS = 512 * 1024
DEFAULT_COMMAND_TIMEOUT = 60.0

_ANSI_RE = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]")

# 设备 CLI 报错（Cisco `% Invalid input detected` / Aruba `Invalid input:` 等）。
# 出现即视为本条命令失败：不静默当成 success，配置模式下也跳过保存。
_CLI_ERROR_RE = re.compile(
    r"(?im)^\s*(?:%\s*(?:invalid input|incomplete command|ambiguous command|"
    r"unknown command|error)|invalid input\b|error:\s|% error)",
)


# ---------------------------------------------------------------- 错误类型

class WorkbenchError(RuntimeError):
    """工作台错误基类：API 层据 status_code / error_code 映射响应。"""

    status_code = 500
    error_code = "workbench_error"

    def __init__(self, message: str):
        super().__init__(message)
        self.message = message


class SessionRequired(WorkbenchError):
    status_code = 401
    error_code = "session_required"


class DeviceAuthFailed(WorkbenchError):
    status_code = 401
    error_code = "device_auth_failed"


class SessionLimit(WorkbenchError):
    status_code = 429
    error_code = "session_limit"


class DeviceBusy(WorkbenchError):
    status_code = 409
    error_code = "device_busy"


class SessionNotFound(WorkbenchError):
    status_code = 404
    error_code = "session_not_found"


class SessionExpired(WorkbenchError):
    status_code = 410
    error_code = "session_expired"


class SessionBusy(WorkbenchError):
    status_code = 423
    error_code = "session_busy"


class NotPrivileged(WorkbenchError):
    status_code = 409
    error_code = "not_privileged"


class InvalidRequest(WorkbenchError):
    status_code = 400
    error_code = "invalid_request"


class InvalidCommand(WorkbenchError):
    status_code = 400
    error_code = "invalid_command"


class InvalidFinding(WorkbenchError):
    status_code = 400
    error_code = "invalid_finding"


class AnalysisRequired(WorkbenchError):
    status_code = 409
    error_code = "analysis_required"


class ConfigChanged(WorkbenchError):
    status_code = 409
    error_code = "config_changed"


class RulesetChanged(WorkbenchError):
    status_code = 409
    error_code = "ruleset_changed"


class ExceptionsChanged(WorkbenchError):
    status_code = 409
    error_code = "exceptions_changed"


class FindingExempt(WorkbenchError):
    status_code = 409
    error_code = "finding_exempt"


class ConfigTooLarge(WorkbenchError):
    status_code = 413
    error_code = "config_too_large"


class DeviceTimeout(WorkbenchError):
    status_code = 504
    error_code = "device_timeout"


class DeviceUnreachable(WorkbenchError):
    status_code = 502
    error_code = "device_unreachable"


class DeviceIOError(WorkbenchError):
    status_code = 502
    error_code = "device_io_error"


# ---------------------------------------------------------------- 会话记录

@dataclass
class SessionRecord:
    session_id: str
    device_name: str
    device_ip: str
    device_type: str
    device_platform: str
    location: str
    username: str
    conn: Any
    lock: threading.Lock
    created_at: float            # time.monotonic
    last_active_at: float        # time.monotonic
    created_wall: str
    last_active_wall: str
    idle_timeout: int = IDLE_TIMEOUT
    max_lifetime: int = MAX_LIFETIME
    privileged: bool = False
    enable_error: str = ""
    command_count: int = 0
    config_dirty: bool = False
    broken: bool = False
    broken_reason: str = ""
    config_hash: str = ""
    analysis: dict | None = None


_sessions: dict[str, SessionRecord] = {}
_device_owners: dict[str, str] = {}
_reservations: set[str] = set()
_expired: dict[str, float] = {}          # 已关闭会话（有限窗口），用于返回 410 而非 404
_registry_lock = threading.RLock()
_reaper_thread: threading.Thread | None = None
_reaper_stop = threading.Event()


# ---------------------------------------------------------------- 内部工具

def _now() -> float:
    return time.monotonic()


def _now_wall() -> str:
    return datetime.datetime.now().isoformat(timespec="seconds")


def _touch(rec: SessionRecord) -> None:
    rec.last_active_at = _now()
    rec.last_active_wall = _now_wall()


def _expired_now(rec: SessionRecord, now: float) -> bool:
    return (now - rec.last_active_at >= rec.idle_timeout
            or now - rec.created_at >= rec.max_lifetime)


def _remember_expired_locked(session_id: str) -> None:
    """调用方必须持有 _registry_lock。只保留最近 200 个已关闭 id。"""
    _expired[session_id] = _now()
    if len(_expired) > 200:
        for sid in sorted(_expired, key=_expired.get)[:100]:
            _expired.pop(sid, None)


def _remove_locked(rec: SessionRecord) -> None:
    """调用方必须持有 _registry_lock。"""
    if _sessions.get(rec.session_id) is rec:
        _sessions.pop(rec.session_id, None)
    if _device_owners.get(rec.device_name) == rec.session_id:
        _device_owners.pop(rec.device_name, None)
    _remember_expired_locked(rec.session_id)


def _disconnect_quiet(rec: SessionRecord) -> None:
    try:
        rec.conn.disconnect()
    except Exception:                                  # noqa: BLE001
        pass


def _normalize_text(text: str) -> str:
    """统一换行、去 ANSI 控制符（不截断）。"""
    text = (text or "").replace("\r\n", "\n").replace("\r", "\n")
    return _ANSI_RE.sub("", text)


def _clean_output(text: str) -> tuple[str, bool]:
    """统一换行、去 ANSI 控制符，并限制输出大小。"""
    text = _normalize_text(text)
    if len(text) > MAX_OUTPUT_CHARS:
        return text[:MAX_OUTPUT_CHARS], True
    return text, False


def config_fingerprint(text: str) -> str:
    return hashlib.sha256((text or "").encode("utf-8", errors="ignore")).hexdigest()[:16]


def _session_device_type(rec: SessionRecord) -> str:
    """当前会话的实际设备类型（Netmiko 驱动名）；取不到时回退设备表 type。"""
    getter = getattr(rec.conn, "_device_type", None)
    if callable(getter):
        try:
            value = getter()
            if value:
                return value
        except Exception:                              # noqa: BLE001
            pass
    return rec.device_type


def _is_fatal_error(exc: Exception) -> bool:
    """传输层异常 → 会话已不可用；CLI 拒绝（配置语法错误）→ 会话仍可用。"""
    if isinstance(exc, (OSError, TimeoutError)):
        return True
    name = type(exc).__name__.lower()
    return "timeout" in name or "connection" in name


def _mark_broken(rec: SessionRecord, reason: str) -> None:
    rec.broken = True
    rec.broken_reason = reason
    with _registry_lock:
        _remove_locked(rec)
    # 断线/超时的连接必须主动断开：否则设备侧 VTY 会话会一直占着，
    # 反复失败会把交换机可用 VTY 行耗光（2026-12-08 实测踩坑）。
    _disconnect_quiet(rec)
    logger.warning("[工作台] 会话断开 device=%s reason=%s", rec.device_name, reason)


def _meta(rec: SessionRecord) -> dict:
    now = _now()
    return {
        "session_id": rec.session_id,
        "device": rec.device_name,
        "device_ip": rec.device_ip,
        "device_type": rec.device_type,
        "device_platform": rec.device_platform,
        "location": rec.location,
        "username": rec.username,
        "privileged": rec.privileged,
        "enable_error": rec.enable_error,
        "idle_timeout_seconds": rec.idle_timeout,
        "max_lifetime_seconds": rec.max_lifetime,
        "idle_expires_in_seconds": max(0, int(rec.last_active_at + rec.idle_timeout - now)),
        "hard_expires_in_seconds": max(0, int(rec.created_at + rec.max_lifetime - now)),
        "created_at": rec.created_wall,
        "last_active_at": rec.last_active_wall,
        "command_count": rec.command_count,
        "config_dirty": rec.config_dirty,
        "has_analysis": rec.analysis is not None,
    }


# ---------------------------------------------------------------- 登录 / 查询

def create_session(*, device: dict, username: str, password: str,
                   enable_password: str | None = None,
                   force: bool = False) -> SessionRecord:
    """登录设备并注册持久会话。密码只在本调用栈内使用，绝不写入会话记录。

    force=True：关闭该设备已有的空闲会话后重新登录（页面关闭留下的僵尸会话）。
    若旧会话正在执行命令，仍拒绝接管。
    """
    name = (device.get("name") or "").strip()
    if not name:
        raise InvalidRequest("设备名为空")
    if not username or not password:
        raise InvalidRequest("用户名和密码不能为空")

    sweep_expired()

    with _registry_lock:
        existing_id = _device_owners.get(name)
    if existing_id:
        if not force:
            raise DeviceBusy(f"设备已有活动会话：{name}")
        try:
            closed = close_session(existing_id, reason="takeover")
        except SessionBusy as e:
            raise DeviceBusy(f"设备已有会话正在执行命令，暂不能接管：{name}") from e
        if closed:
            logger.info("[工作台] 强制接管 device=%s old_session=%s",
                        name, existing_id[:8])

    with _registry_lock:
        if name in _device_owners:
            raise DeviceBusy(f"设备已有活动会话：{name}")
        if name in _reservations:
            raise DeviceBusy(f"设备正在建立会话：{name}")
        if len(_sessions) >= MAX_SESSIONS:
            raise SessionLimit(f"会话数已达上限（{MAX_SESSIONS}）")
        _reservations.add(name)

    conn = None
    try:
        # 延迟导入：测试可 monkeypatch collectors.base.DeviceConnection
        from collectors.base import DeviceConnection

        conn = DeviceConnection({
            "name": name,
            "ip": device.get("ip", ""),
            "type": device.get("type", "cisco_ios"),
            "platform": device.get("platform", ""),
            "port": 22,
            # 与采集/批量执行一致：传数字 120，绝不整块传 settings["ssh_timeout"] 字典
            "timeout": 120,
            "login_retries": 1,
        })
        if not conn.connect(username, password):
            code = getattr(conn, "_last_error_code", "")
            msg = getattr(conn, "_last_error", "") or "SSH 连接失败"
            if code == "auth_failed":
                raise DeviceAuthFailed(msg)
            if code == "timeout":
                raise DeviceTimeout(msg)
            raise DeviceUnreachable(msg)

        privileged = bool(conn.connection.check_enable_mode())
        enable_error = ""
        if not privileged:
            secret = enable_password or password
            try:
                conn.connection.secret = secret
                conn.connection.enable()
                privileged = bool(conn.connection.check_enable_mode())
            except Exception as e:                    # noqa: BLE001
                enable_error = f"{type(e).__name__}: {str(e)[:150]}"
            finally:
                # 持久会话绝不长期持有 enable 密码
                try:
                    conn.connection.secret = ""
                except Exception:                     # noqa: BLE001
                    pass

        session_id = secrets.token_urlsafe(24)
        now = _now()
        wall = _now_wall()
        rec = SessionRecord(
            session_id=session_id,
            device_name=name,
            device_ip=device.get("ip", ""),
            device_type=device.get("type", ""),
            device_platform=device.get("platform", ""),
            location=device.get("location", ""),
            username=username,
            conn=conn,
            lock=threading.Lock(),
            created_at=now,
            last_active_at=now,
            created_wall=wall,
            last_active_wall=wall,
            privileged=privileged,
            enable_error=enable_error,
        )
        with _registry_lock:
            if len(_sessions) >= MAX_SESSIONS:
                raise SessionLimit(f"会话数已达上限（{MAX_SESSIONS}）")
            _sessions[session_id] = rec
            _device_owners[name] = session_id
        logger.info("[工作台] 会话建立 device=%s user=%s privileged=%s session=%s",
                    name, username, privileged, session_id[:8])
        return rec
    except WorkbenchError:
        if conn is not None:
            _disconnect_quiet_conn(conn)
        raise
    except Exception as e:                            # noqa: BLE001
        if conn is not None:
            _disconnect_quiet_conn(conn)
        raise DeviceUnreachable(f"建立会话失败：{type(e).__name__}: {str(e)[:200]}")
    finally:
        with _registry_lock:
            _reservations.discard(name)


def _disconnect_quiet_conn(conn) -> None:
    try:
        conn.disconnect()
    except Exception:                                  # noqa: BLE001
        pass


def get_session(session_id: str | None) -> SessionRecord:
    """取会话并做懒过期检查；不存在 → 404，已关闭/过期 → 410。"""
    if not session_id:
        raise SessionRequired("缺少会话凭证")
    broken = False
    with _registry_lock:
        rec = _sessions.get(session_id)
        if rec is None:
            logger.info("[工作台] 会话查找失败 session=%s expired=%s",
                        (session_id or "")[:8], session_id in _expired)
            if session_id in _expired:
                raise SessionExpired("会话已过期或已关闭")
            raise SessionNotFound("会话不存在")
        if rec.broken:
            _remove_locked(rec)
            broken = True
    if broken:
        _disconnect_quiet(rec)
        raise SessionExpired(rec.broken_reason or "设备连接已断开")
    if _expired_now(rec, _now()):
        try:
            close_session(session_id)
        except SessionBusy:
            pass
        raise SessionExpired("会话已过期")
    return rec


def touch(session_id: str) -> SessionRecord:
    rec = get_session(session_id)
    _touch(rec)
    return rec


def session_meta(session_id: str) -> dict:
    return _meta(get_session(session_id))


# ---------------------------------------------------------------- 命令执行

def validate_commands_for_mode(commands: list[str], mode: str) -> list[dict]:
    """校验命令与模式是否匹配；返回 `[{cmd, reason}]`（空 = 通过）。"""
    if mode not in ("show", "config"):
        raise InvalidRequest(f"未知模式：{mode}")
    errors: list[dict] = []
    for cmd in commands:
        info = classify_command(cmd)
        if mode == "show":
            if info["mode"] != "show":
                errors.append({"cmd": cmd,
                               "reason": "查询模式仅允许只读命令（show/display/ping/traceroute）"})
        else:
            if info["blocked"]:
                errors.append({"cmd": cmd, "reason": info["reason"]})
            elif info["mode"] != "config":
                errors.append({"cmd": cmd,
                               "reason": "配置模式请使用配置命令；查询请切换查询模式"})
    return errors


def execute_commands(session_id: str, *, commands: list[str], mode: str,
                     save: bool, command_timeout: float = DEFAULT_COMMAND_TIMEOUT) -> dict:
    """在持久会话上执行一批命令。危险命令在触设备前再次拦截。"""
    rec = get_session(session_id)
    commands = [c.strip() for c in commands if c and c.strip()]
    if not commands:
        raise InvalidCommand("命令为空")
    if save and mode != "config":
        raise InvalidRequest("只有配置模式可以保存")

    mode_errors = validate_commands_for_mode(commands, mode)
    if mode_errors:
        raise InvalidCommand("；".join(f"{e['cmd']}（{e['reason']}）" for e in mode_errors))
    if mode == "config" and not rec.privileged:
        raise NotPrivileged("会话未处于特权模式，无法下发配置；请重新登录并提供 enable 密码")

    verdict = check_commands(commands)
    if verdict["blocked"]:
        detail = "；".join(f"{b['cmd']}（{b['reason']}）" for b in verdict["blocked"])
        return {
            "status": "blocked", "output": "", "error": f"危险命令被拦截，未执行：{detail}",
            "error_code": "blocked", "mode": mode, "commands": commands,
            "blocked": verdict["blocked"], "warnings": verdict["warnings"],
            "config_changed": False, "saved": False, "save_error": "",
            "output_truncated": False, "session_alive": True,
            "duration_ms": 0,
        }

    if not rec.lock.acquire(timeout=0.5):
        raise SessionBusy("会话正在执行另一条命令，请稍后再试")
    _touch(rec)
    started = time.monotonic()
    parts: list[str] = []
    config_changed = False
    saved = False
    save_error = ""
    status = "success"
    error = ""
    try:
        if mode == "show":
            for cmd in commands:
                out = rec.conn.send_command(cmd, read_timeout=command_timeout)
                rec.command_count += 1
                parts.append(f"{cmd}\n{(out or '').strip()}")
            if _CLI_ERROR_RE.search("\n".join(parts)):
                status = "failed"
                error = "设备返回命令错误（见输出）"
        else:
            out = rec.conn.connection.send_config_set(commands, read_timeout=command_timeout)
            rec.command_count += len(commands)
            parts.append(out or "")
            config_changed = True
            rec.config_dirty = True
            invalidate_analysis(session_id)
            cli_error = bool(_CLI_ERROR_RE.search(out or ""))
            if cli_error:
                status = "failed"
                error = "设备返回命令错误（见输出）"
            if save:
                if cli_error:
                    # 命令有错时保存没有意义（改的可能根本没生效），明确跳过
                    save_error = "命令存在错误，已跳过保存"
                    parts.append("⚠ [save] 命令存在错误，已跳过保存")
                else:
                    save_cmd = save_command(_session_device_type(rec))
                    try:
                        resp = rec.conn.send_command(save_cmd, read_timeout=command_timeout)
                        parts.append(f"[save] {save_cmd}\n{resp}")
                        saved = True
                        rec.config_dirty = False
                    except Exception as e:            # noqa: BLE001
                        save_error = f"{type(e).__name__}: {str(e)[:200]}"
                        parts.append(f"⚠ [保存失败] {save_cmd} 未完成：{save_error}")
        output, truncated = _clean_output("\n".join(parts))
        return {
            "status": status, "output": output, "error": error,
            "error_code": "command_failed" if status == "failed" else "",
            "mode": mode, "commands": commands,
            "blocked": verdict["blocked"], "warnings": verdict["warnings"],
            "config_changed": config_changed, "saved": saved, "save_error": save_error,
            "output_truncated": truncated, "session_alive": True,
            "duration_ms": int((time.monotonic() - started) * 1000),
        }
    except Exception as e:                            # noqa: BLE001
        if _is_fatal_error(e):
            logger.warning("[工作台] 执行命令断开 device=%s mode=%s error=%s: %s",
                           rec.device_name, mode, type(e).__name__, str(e)[:200])
            _mark_broken(rec, f"{type(e).__name__}: {str(e)[:200]}")
            raise DeviceIOError(f"设备连接已断开：{type(e).__name__}: {str(e)[:200]}")
        # CLI 拒绝（如配置语法错误）：保持会话，尽量退出配置模式
        if mode == "config":
            try:
                rec.conn.connection.exit_config_mode()
            except Exception:                         # noqa: BLE001
                pass
        output, truncated = _clean_output("\n".join(parts))
        return {
            "status": "failed", "output": output,
            "error": f"{type(e).__name__}: {str(e)[:300]}", "error_code": "command_failed",
            "mode": mode, "commands": commands,
            "blocked": verdict["blocked"], "warnings": verdict["warnings"],
            "config_changed": config_changed, "saved": saved, "save_error": save_error,
            "output_truncated": truncated, "session_alive": True,
            "duration_ms": int((time.monotonic() - started) * 1000),
        }
    finally:
        rec.lock.release()


def read_running_config(session_id: str, *, timeout: float = 60.0,
                        last_read: float = 5.0) -> str:
    """读取设备当前 running-config（实时配置）。"""
    rec = get_session(session_id)
    if not rec.lock.acquire(timeout=5.0):
        raise SessionBusy("会话正在执行命令，请稍后刷新配置")
    _touch(rec)
    try:
        text = rec.conn.send_command(
            "show running-config", read_timeout=timeout, last_read=last_read)
        rec.command_count += 1
        clean = _normalize_text(text or "")
        if len(clean) > MAX_CONFIG_CHARS:
            raise ConfigTooLarge(f"实时配置超过 {MAX_CONFIG_CHARS} 字符，请改用查看器")
        rec.config_hash = config_fingerprint(clean)
        rec.analysis = None
        return clean
    except WorkbenchError:
        raise
    except Exception as e:                            # noqa: BLE001
        logger.warning("[工作台] 读取实时配置失败 device=%s error=%s: %s",
                       rec.device_name, type(e).__name__, str(e)[:200])
        _mark_broken(rec, f"{type(e).__name__}: {str(e)[:200]}")
        raise DeviceIOError(f"读取配置失败：{type(e).__name__}: {str(e)[:200]}")
    finally:
        rec.lock.release()


# ---------------------------------------------------------------- 实时分析缓存

def cache_analysis(session_id: str, **data) -> bool:
    rec = get_session(session_id)
    rec.analysis = dict(data)
    return True


def get_cached_analysis(session_id: str) -> dict | None:
    rec = get_session(session_id)
    return rec.analysis


def invalidate_analysis(session_id: str, *, clear_hash: bool = True) -> None:
    rec = get_session(session_id)
    rec.analysis = None
    if clear_hash:
        rec.config_hash = ""


# ---------------------------------------------------------------- 关闭 / 回收

def close_session(session_id: str, *, reason: str = "user") -> bool:
    """关闭会话；未知会话返回 False（幂等），命令在途抛 SessionBusy。"""
    with _registry_lock:
        rec = _sessions.get(session_id)
    if rec is None:
        return False
    if not rec.lock.acquire(blocking=False):
        raise SessionBusy("会话正在执行命令，请稍后再关闭")
    try:
        with _registry_lock:
            if _sessions.get(session_id) is not rec:
                return False
            _remove_locked(rec)
        _disconnect_quiet(rec)
        logger.info("[工作台] 会话关闭 device=%s reason=%s", rec.device_name, reason)
        return True
    finally:
        rec.lock.release()


def sweep_expired(now: float | None = None) -> list[str]:
    """回收空闲/超时会话；忙会话（命令在途）跳过，下一轮再试。"""
    now = _now() if now is None else now
    with _registry_lock:
        candidates = [r for r in _sessions.values() if _expired_now(r, now)]
    closed: list[str] = []
    for rec in candidates:
        if not rec.lock.acquire(blocking=False):
            continue
        try:
            with _registry_lock:
                if _sessions.get(rec.session_id) is rec and _expired_now(rec, now):
                    _remove_locked(rec)
                    closed.append(rec.session_id)
        finally:
            rec.lock.release()
        _disconnect_quiet(rec)
    return closed


def close_all(reason: str = "shutdown") -> int:
    """关闭全部会话（进程退出用）。"""
    with _registry_lock:
        records = list(_sessions.values())
    count = 0
    for rec in records:
        try:
            if not rec.lock.acquire(timeout=1.0):
                continue
            try:
                with _registry_lock:
                    if _sessions.get(rec.session_id) is rec:
                        _remove_locked(rec)
                        count += 1
                _disconnect_quiet(rec)
            finally:
                rec.lock.release()
        except Exception:                             # noqa: BLE001
            continue
    return count


def start_reaper(interval: float = 30.0) -> None:
    """后台回收线程（daemon）；重复调用幂等。"""
    global _reaper_thread
    if _reaper_thread is not None and _reaper_thread.is_alive():
        return
    _reaper_stop.clear()

    def _loop() -> None:
        while not _reaper_stop.wait(interval):
            try:
                sweep_expired()
            except Exception:                         # noqa: BLE001
                logger.exception("[工作台] 会话回收失败")

    _reaper_thread = threading.Thread(
        target=_loop, name="workbench-session-reaper", daemon=True)
    _reaper_thread.start()


def stop_reaper() -> None:
    _reaper_stop.set()
    thread = _reaper_thread
    if thread is not None and thread.is_alive():
        thread.join(timeout=5)


def _reset_for_tests() -> None:
    """仅测试使用：清空注册表并停止回收线程。"""
    stop_reaper()
    with _registry_lock:
        _sessions.clear()
        _device_owners.clear()
        _reservations.clear()
        _expired.clear()

"""配置收集 API 路由"""

import asyncio
import functools
import json
import logging
import time
from pathlib import Path

from fastapi import APIRouter, Form, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from typing import Dict
import os
import subprocess
import platform
import socket
from utils.settings_loader import load_settings, get_writable_settings_path
from storage.device_dal import get_device_by_name, member_reject_message

router = APIRouter()
logger = logging.getLogger("ndm.collector_api")

_DEFAULT_MAX_PARALLEL = 6
_MAX_PARALLEL_LIMIT = 8


class CollectSettingsUpdate(BaseModel):
    max_parallel: int = Field(..., ge=1, le=_MAX_PARALLEL_LIMIT)


def _yaml_roundtrip():
    """settings.yaml 往返读写（保留注释与排版）。"""
    from ruamel.yaml import YAML
    y = YAML()
    y.preserve_quotes = True
    y.width = 4096
    y.indent(mapping=2, sequence=4, offset=2)
    return y


def _prepare_collect_request(device_name: str):
    """查询设备、校验成员行、构造 Device 对象并加载 settings。"""
    device = get_device_by_name(device_name)
    if not device:
        raise HTTPException(status_code=404, detail=f"设备 '{device_name}' 不存在")
    if msg := member_reject_message(device_name):
        raise HTTPException(status_code=400, detail=msg)

    from models.devices import Device
    device_obj = Device(
        name=device.get("name", device_name),
        ip=device.get("ip", ""),
        device_type=device.get("type", "cisco_ios"),
    )
    device_obj.platform = device.get("platform") or ""
    # 型号：C9500 SVL 特例判定要用
    device_obj.model = device.get("model") or ""
    device_obj.location = device.get("location") or ""
    device_obj.notes = device.get("notes") or ""
    device_obj.serial_number = device.get("serial_number") or ""
    device_obj.username = device.get("username") or ""
    # 漏了 uplink_ports 会让 port_snapshots.is_uplink 恒为 0
    device_obj.uplink_ports = device.get("uplink_ports") or []
    settings = load_settings()
    return device_obj, settings


@router.put("/settings")
def update_collect_settings(body: CollectSettingsUpdate) -> Dict:
    """保存批量采集并发到 settings.yaml（ruamel 往返，保留注释）。"""
    try:
        path = Path(get_writable_settings_path())
    except FileNotFoundError as e:
        raise HTTPException(status_code=409, detail=str(e))

    try:
        with open(path, "r", encoding="utf-8") as f:
            data = _yaml_roundtrip().load(f)
    except FileNotFoundError:
        raise HTTPException(
            status_code=409,
            detail="config/settings.yaml 不存在，请先复制 settings.example.yaml",
        )
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"读取配置文件失败：{e}")

    if data is None:
        data = {}
    collection = data.get("collection")
    if not isinstance(collection, dict):
        collection = {}
        data["collection"] = collection
    collection["max_parallel"] = body.max_parallel

    tmp = path.with_name(path.name + ".tmp")
    try:
        with open(tmp, "w", encoding="utf-8") as f:
            _yaml_roundtrip().dump(data, f)
        last_err = None
        for _ in range(10):
            try:
                os.replace(tmp, path)
                break
            except PermissionError as e:
                last_err = e
                time.sleep(0.2)
        else:
            raise HTTPException(
                status_code=503,
                detail=f"配置文件被占用，写入失败：{last_err}",
            )
    except HTTPException:
        tmp.unlink(missing_ok=True)
        raise
    except Exception as e:
        tmp.unlink(missing_ok=True)
        raise HTTPException(status_code=500, detail=f"保存配置失败：{e}")

    return {"max_parallel": body.max_parallel}


@router.get("/settings")
async def get_collect_settings() -> Dict:
    """返回前端批量采集并发；只暴露这一个值，避免泄露其他 settings。"""
    try:
        raw = (load_settings() or {}).get("collection", {}).get(
            "max_parallel", _DEFAULT_MAX_PARALLEL)
        value = int(raw)
    except (TypeError, ValueError, AttributeError):
        value = _DEFAULT_MAX_PARALLEL
    return {"max_parallel": max(1, min(value, _MAX_PARALLEL_LIMIT))}


@router.get("/progress/{device_name}")
async def get_collect_progress(device_name: str) -> dict:
    """查询设备收集进度（前端轮询用——保留兼容，SSE 端点 /progress/stream/{device_name} 为首选）"""
    from services.collector_service import get_collection_progress
    progress = get_collection_progress(device_name)
    if progress is None:
        return {"step": "idle", "error": "", "progress": 0, "cmd_done": 0, "total_cmds": 0}
    return {
        "step": progress.get("step", "unknown"),
        "error": progress.get("error", ""),
        "progress": progress.get("progress", 0),
        "cmd_done": progress.get("cmd_done", 0),
        "total_cmds": progress.get("total_cmds", 0),
    }


@router.get("/progress/stream/{device_name}")
async def stream_collect_progress(device_name: str):
    """SSE 实时推送设备收集进度（替代轮询）"""
    from services.collector_service import get_collection_progress

    async def event_stream():
        last_state = ""
        while True:
            progress = get_collection_progress(device_name)
            step = progress.get("step", "idle") if progress else "idle"
            error = progress.get("error", "") if progress else ""
            pct = progress.get("progress", 0) if progress else 0

            # 在步骤变化或进度数值变化时推送
            payload = json.dumps(
                {"step": step, "error": error, "progress": pct},
                ensure_ascii=False
            )
            state_key = f"{step}:{pct:.1f}:{error}"
            if state_key != last_state:
                last_state = state_key
                yield f"data: {payload}\n\n"

            # complete 或 failed → 推送最后一次后断开
            if step in ("complete", "failed"):
                return

            await asyncio.sleep(0.5)

    return StreamingResponse(event_stream(), media_type="text/event-stream")


def _ping_blocking(ip: str, sys_name: str) -> Dict:
    """同步 Ping 逻辑，由 asyncio.to_thread 调度，避免阻塞事件循环"""
    if sys_name == "windows":
        cmd = ["ping", "-n", "1", "-w", "2000", ip]
    else:
        cmd = ["ping", "-c", "1", "-W", "2", ip]

    result = subprocess.run(cmd, capture_output=True, text=True, timeout=5)
    reachable = result.returncode == 0

    if not reachable:
        try:
            sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            sock.settimeout(3)
            tcp_result = sock.connect_ex((ip, 22))
            sock.close()
            if tcp_result == 0:
                return {
                    "reachable": True,
                    "ip": ip,
                    "detail": "设备可达（Ping 被拦截，但 TCP 22 端口开放）"
                }
        except (socket.timeout, ConnectionRefusedError, OSError):
            pass

    return {
        "reachable": reachable,
        "ip": ip,
        "detail": "设备可达" if reachable else f"设备不可达（Ping {ip} 失败）"
    }


@router.post("/ping/{device_name}")
async def ping_device(device_name: str) -> Dict:
    """Ping 设备 IP 检查可达性"""
    device = get_device_by_name(device_name)
    if not device:
        raise HTTPException(status_code=404, detail=f"设备 '{device_name}' 不存在")
    if msg := member_reject_message(device_name):
        raise HTTPException(status_code=400, detail=msg)

    ip = device.get("ip", "")
    if not ip:
        return {"reachable": False, "error": "设备未配置 IP 地址"}

    try:
        sys_name = platform.system().lower()
        return await asyncio.to_thread(_ping_blocking, ip, sys_name)
    except subprocess.TimeoutExpired:
        return {"reachable": False, "ip": ip, "detail": f"Ping 超时（{ip}）"}
    except Exception as e:
        print(f"Ping 异常 ({ip}): {e}")
        return {"reachable": False, "ip": ip, "detail": "Ping 检测失败"}


@router.post("/{device_name}/stream")
async def collect_config_stream(
    device_name: str,
    username: str = Form(...),
    password: str = Form(...),
    retry_round: bool = Form(False),
    login_retries: int = Form(1),
    skip_ping: bool = Form(False),
):
    """批量采集：在单条 SSE 连接上返回进度与最终结果。

    每台设备的进度和收集结果共用一条 HTTP 连接；6 并发时不会额外占用
    浏览器 per-origin 连接（否则 6 条长请求会把进度轮询挤掉）。
    """
    device_obj, settings = _prepare_collect_request(device_name)
    from services.collector_service import collect_device, get_collection_progress

    logger.info("[采集流] device=%s retry_round=%s", device_name, retry_round)

    async def event_stream():
        loop = asyncio.get_running_loop()
        future = loop.run_in_executor(
            None,
            functools.partial(
                collect_device, device_obj, username, password, settings,
                retry_round=retry_round, login_retries=login_retries,
                skip_ping=skip_ping,
            ),
        )

        last = None
        while not future.done():
            progress = get_collection_progress(device_name)
            if progress is not None and progress != last:
                last = progress
                yield f"data: {json.dumps({'progress': progress}, ensure_ascii=False)}\n\n"
            await asyncio.sleep(0.4)

        try:
            result = await future
        except Exception as e:                      # noqa: BLE001
            logger.exception("[采集流] 异常 device=%s: %s", device_name, e)
            result = {
                "name": device_name,
                "ip": getattr(device_obj, "ip", ""),
                "status": "failed",
                "error": str(e),
                "error_code": "collect_failed",
            }

        if result.get("status") == "failed":
            payload = {
                "success": False,
                "result": result,
                "detail": result.get("error", "收集失败"),
                "error_code": result.get("error_code", "collect_failed"),
            }
        else:
            payload = {"success": True, "result": result}
        yield f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post("/{device_name}")
async def collect_config(
    device_name: str,
    username: str = Form(...),
    password: str = Form(...),
    retry_round: bool = Form(False),
    login_retries: int = Form(1),
    skip_ping: bool = Form(False),
) -> Dict:
    """收集设备配置 — SSH 登录交换机获取 running-config 等数据

    ``retry_round`` / ``login_retries`` 仅由批量收集的第二轮重试传入：
    登录失败按间隔重试（最多 5 次）、配置慢速读取、配置空时不再二次登录。
    """
    device_obj, settings = _prepare_collect_request(device_name)
    print(f"[收集] 设备={device_name}, 用户名={username}")

    try:
        from services.collector_service import collect_device
        started = time.monotonic()
        result = await asyncio.to_thread(
            collect_device, device_obj, username, password, settings,
            retry_round=retry_round, login_retries=login_retries,
            skip_ping=skip_ping,
        )
        logger.info(
            "[采集API] device=%s retry_round=%s wall=%.2fs status=%s",
            device_name, retry_round, time.monotonic() - started,
            result.get("status"),
        )

        if result["status"] == "failed":
            return {
                "success": False,
                "result": result,
                "detail": result.get("error", "收集失败"),
                # 前端批量采集据此区分 auth_failed / unreachable / collect_failed
                "error_code": result.get("error_code", "collect_failed"),
            }

        return {
            "success": True,
            "result": result
        }
    except ImportError as e:
        raise HTTPException(status_code=500, detail=f"模块导入失败: {str(e)}")
    except Exception as e:
        logger.exception("收集过程出错: %s", e)
        raise HTTPException(status_code=500, detail="收集过程出错，请稍后重试")



"""修复工作台会话 API —— 登录、实时配置、命令执行、心跳与关闭。

会话凭证走 `X-Session-Id` 请求头（不进 URL / access log）。
密码只在登录请求内存中使用：服务端不保存、不落库、不进日志。

实时配置读取后**对实时文本重跑审计引擎**，finding 行号与前端展示同源。
"""
from __future__ import annotations

import asyncio
import datetime
import functools
import logging

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, SecretStr

from analyzers.compliance import engine, loader, source
from services import device_session, remediation_ai
from services.batch_exec import check_commands, split_commands
from services.device_session import WorkbenchError
from storage.database import get_connection as _get_db
from storage.device_dal import get_device_by_name, member_reject_message
from utils.platform_map import map_device_platform

logger = logging.getLogger("ndm.workbench")


def _no_store(response: Response) -> None:
    """会话 API 一律不缓存。

    血泪教训（2026-12-09）：GET /api/session/config 返回 410 后，浏览器可能缓存该
    响应；之后换成新会话的同一 URL 请求会被缓存直接返回 410，请求根本不到后端，
    表现为“登录成功但立刻会话过期”，且后端日志里看不到配置请求。
    """
    response.headers["Cache-Control"] = "no-store"


router = APIRouter(dependencies=[Depends(_no_store)])

WORKBENCH_HTTP_ERRORS = {
    400: "invalid_request", 401: "session_required", 404: "not_found",
    409: "conflict", 410: "expired", 413: "too_large", 423: "busy",
    429: "limit", 502: "unreachable", 504: "timeout",
}


def _now() -> str:
    return datetime.datetime.now().isoformat(timespec="seconds")


async def workbench_exception_handler(request: Request, exc: WorkbenchError) -> JSONResponse:
    """工作台异常 → 统一 `{detail, error_code}` 响应。"""
    return JSONResponse(
        status_code=exc.status_code,
        content={"detail": exc.message, "error_code": exc.error_code},
        headers={"Cache-Control": "no-store"},
    )


def _sid(x_session_id: str | None) -> str:
    if not x_session_id:
        raise device_session.SessionRequired("缺少会话凭证")
    return x_session_id


def _device_or_404(name: str) -> dict:
    if msg := member_reject_message(name):
        raise HTTPException(status_code=400, detail=msg)
    device = get_device_by_name(name)
    if device is None:
        raise HTTPException(status_code=404, detail=f"设备不存在：{name}")
    return device


# ---------------------------------------------------------------- 请求模型

class LoginBody(BaseModel):
    device_name: str
    username: str
    password: SecretStr
    enable_password: SecretStr | None = None
    # 强制接管该设备的空闲会话（页面关闭后残留的僵尸会话）
    force: bool = False


class CheckBody(BaseModel):
    text: str = ""
    mode: str = "show"


class ExecuteBody(BaseModel):
    text: str
    mode: str = "show"
    save: bool = False


class RemediationBody(BaseModel):
    finding_key: str
    config_hash: str = ""
    ruleset_hash: str = ""
    exceptions_hash: str = ""


class CommandCheckBody(BaseModel):
    commands_text: str
    mode: str = "config"
    output: str = ""
    error_text: str = ""


# ---------------------------------------------------------------- 登录 / 会话

@router.post("/api/session/login")
async def login(body: LoginBody, request: Request):
    """登录设备并建立持久会话；只建会话，不读配置。

    设备登录可能很慢（ZGN/TACACS 约 25–30 秒）；如果用户在请求返回前刷新/关闭
    页面，服务端此时已建好会话但浏览器收不到结果。这里检测客户端断开并立即回收，
    避免留下僵尸会话、逼出“强制接管”循环。
    """
    logger.info("[工作台] 登录请求 device=%s user=%s force=%s",
                body.device_name, body.username, body.force)
    device = _device_or_404(body.device_name)
    rec = await asyncio.to_thread(
        functools.partial(
            device_session.create_session,
            device=device,
            username=body.username,
            password=body.password.get_secret_value(),
            enable_password=(body.enable_password.get_secret_value()
                             if body.enable_password else None),
            force=body.force,
        )
    )
    if await request.is_disconnected():
        await asyncio.to_thread(device_session.close_session, rec.session_id)
        logger.info("[工作台] 登录客户端已断开，回收会话 device=%s session=%s",
                    rec.device_name, rec.session_id[:8])
        return JSONResponse(
            status_code=499,
            content={"detail": "客户端已断开，会话已回收",
                     "error_code": "client_disconnected"},
            headers={"Cache-Control": "no-store"},
        )
    return {
        "session": device_session.session_meta(rec.session_id),
        "capabilities": {"ai": True, "config_mode": rec.privileged},
    }


@router.get("/api/session/status")
async def status(x_session_id: str | None = Header(default=None, alias="X-Session-Id")):
    """会话元数据；**不续期**（续期只走 heartbeat / 执行 / 读配置）。"""
    return {"session": device_session.session_meta(_sid(x_session_id))}


@router.post("/api/session/heartbeat")
async def heartbeat(x_session_id: str | None = Header(default=None, alias="X-Session-Id")):
    rec = device_session.touch(_sid(x_session_id))
    return {"session": device_session.session_meta(rec.session_id)}


@router.post("/api/session/close")
async def close(x_session_id: str | None = Header(default=None, alias="X-Session-Id")):
    sid = _sid(x_session_id)
    closed = await asyncio.to_thread(device_session.close_session, sid)
    return {"closed": closed, "session_id": sid, "already_closed": not closed}


# ---------------------------------------------------------------- 实时配置

def _analyze_live(rec: device_session.SessionRecord, config: str) -> dict:
    """对实时配置重跑审计引擎，返回 findings 与辅助上下文。"""
    std = loader.load_standard()
    item = source.load_audit_input(_get_db(), rec.device_name)
    fallback = map_device_platform(rec.device_platform, rec.device_type)
    analysis = engine.analyze(
        rec.device_name, config, std,
        site=rec.location,
        port_context=(item.port_context if item else None),
        startup_config=(item.snapshot.startup_config if item else ""),
        lifecycle=(item.lifecycle if item else None),
        platform_fallback=fallback,
    )
    findings = [
        {**f, "key": f"{f.get('rule_id', '')}#{i}"}
        for i, f in enumerate(analysis["findings"])
    ]
    aux_from = "last_collection" if item else "none"
    aux_warnings = []
    stored_audit = None
    if item is not None:
        aux_warnings.append(
            "startup-config 与端口上下文来自最近一次采集；若之后已保存过，"
            "『改了没保存』的判断可能滞后")
        snap = item.snapshot
        stored_audit = {
            "week": snap.week,
            "collected_at": snap.collected_at,
            "config_hash": snap.config_hash,
        }
    return {
        "findings": findings,
        "counts": analysis["counts"],
        "port_roles": analysis["port_roles"],
        "exempt_count": analysis["exempt_count"],
        "device_info": analysis["device"],
        "engine_platform": analysis["device"].get("platform", ""),
        "ruleset_hash": loader.ruleset_hash(std),
        "exceptions_hash": loader.exceptions_hash(std),
        "aux_from": aux_from,
        "aux_warnings": aux_warnings,
        "stored_audit": stored_audit,
    }


@router.get("/api/session/config")
async def get_config(x_session_id: str | None = Header(default=None, alias="X-Session-Id")):
    """读取实时 running-config 并重跑审计；行号与左侧展示严格同源。"""
    sid = _sid(x_session_id)
    logger.info("[工作台] 读取配置请求 session=%s", sid[:8])
    device_session.get_session(sid)
    config = await asyncio.to_thread(device_session.read_running_config, sid)
    rec = device_session.get_session(sid)

    result = {
        "session": device_session.session_meta(sid),
        "device": rec.device_name,
        "platform": rec.device_platform,
        "engine_platform": "",
        "config": config,
        "config_hash": rec.config_hash,
        "config_lines": len(config.split("\n")) if config else 0,
        "config_bytes": len(config.encode("utf-8")),
        "fetched_at": _now(),
        "findings": [],
        "counts": {},
        "port_roles": {},
        "exempt_count": 0,
        "device_info": {},
        "ruleset_hash": "",
        "exceptions_hash": "",
        "analysis_source": "live",
        "aux_from": "none",
        "aux_warnings": [],
        "stored_audit": None,
        "analysis_error": "",
    }
    if len(config) < source.MIN_CONFIG_LEN:
        result["analysis_error"] = "实时配置过短（可能输出不完整），已跳过审计分析"
        return result

    try:
        result.update(_analyze_live(rec, config))
        # finding key 统一在这里补（前端用它定位与请求 AI 建议）
        result["findings"] = [
            {**f, "key": f.get("key") or f"{f.get('rule_id', '')}#{i}"}
            for i, f in enumerate(result.get("findings") or [])
        ]
    except Exception as e:                            # noqa: BLE001
        result["analysis_error"] = f"审计分析失败：{type(e).__name__}: {str(e)[:200]}"
        return result

    device_session.cache_analysis(
        sid,
        config_text=config,
        config_hash=rec.config_hash,
        findings=result["findings"],
        counts=result["counts"],
        device_info=result["device_info"],
        ruleset_hash=result["ruleset_hash"],
        exceptions_hash=result["exceptions_hash"],
        aux_from=result["aux_from"],
        aux_warnings=result["aux_warnings"],
    )
    return result


# ---------------------------------------------------------------- 命令

@router.post("/api/session/check")
async def check(body: CheckBody):
    """命令预检（不需要会话）：黑名单 + 模式匹配。"""
    if body.mode not in ("show", "config"):
        raise HTTPException(status_code=400, detail=f"未知模式：{body.mode}")
    commands = split_commands(body.text)
    verdict = check_commands(commands)
    mode_errors = device_session.validate_commands_for_mode(commands, body.mode)
    return {"commands": commands, **verdict, "mode_errors": mode_errors}


@router.post("/api/session/execute")
async def execute(body: ExecuteBody,
                  x_session_id: str | None = Header(default=None, alias="X-Session-Id")):
    """在持久会话上执行命令；危险命令在服务端再次拦截。"""
    sid = _sid(x_session_id)
    commands = split_commands(body.text)
    if not commands:
        raise HTTPException(status_code=400, detail="命令为空")
    if body.mode not in ("show", "config"):
        raise HTTPException(status_code=400, detail=f"未知模式：{body.mode}")
    res = await asyncio.to_thread(
        functools.partial(device_session.execute_commands, sid,
                          commands=commands, mode=body.mode, save=body.save)
    )
    if res.get("session_alive"):
        try:
            res["session"] = device_session.session_meta(sid)
        except WorkbenchError:
            res["session"] = None
    else:
        res["session"] = None
    return res


# ---------------------------------------------------------------- 修复建议

@router.post("/api/session/remediation")
async def remediation(body: RemediationBody,
                      x_session_id: str | None = Header(default=None,
                                                        alias="X-Session-Id")):
    """按实时 finding + 证据片段生成平台相关命令（仅本地模型，绝不执行）。"""
    sid = _sid(x_session_id)
    rec = device_session.get_session(sid)
    cached = device_session.get_cached_analysis(sid)
    if not cached:
        raise device_session.AnalysisRequired("请先刷新实时配置并完成审计分析")
    if body.config_hash and body.config_hash != cached.get("config_hash"):
        raise device_session.ConfigChanged("实时配置已变化，请刷新配置后重试")
    if body.ruleset_hash and body.ruleset_hash != cached.get("ruleset_hash"):
        raise device_session.RulesetChanged("审计规则库已变化，请刷新配置后重试")
    if body.exceptions_hash and body.exceptions_hash != cached.get("exceptions_hash"):
        raise device_session.ExceptionsChanged("例外登记已变化，请刷新配置后重试")

    finding = next(
        (f for f in (cached.get("findings") or [])
         if f.get("key") == body.finding_key), None)
    if finding is None:
        raise device_session.InvalidFinding("未找到该审计发现，请刷新配置")
    if (finding.get("exempt") or {}).get("status") in ("active", "expiring"):
        raise device_session.FindingExempt("该发现已批准例外，无需生成修复建议")

    device_info = cached.get("device_info") or {}
    platform = device_info.get("platform") or map_device_platform(
        rec.device_platform, rec.device_type)
    device_session.touch(sid)

    try:
        suggestion = await asyncio.to_thread(
            functools.partial(
                remediation_ai.generate_suggestion,
                device_name=rec.device_name,
                platform=platform,
                finding=finding,
                config_text=cached.get("config_text") or "",
                role=device_info.get("role", ""),
            )
        )
    except remediation_ai.RemediationError as e:
        # 本地模型不可用/坏 JSON：带规则模板兜底返回，前端明确标注 source=rule
        return JSONResponse(
            status_code=e.status_code,
            content={
                "detail": e.message,
                "error_code": e.error_code,
                "raw_excerpt": getattr(e, "raw_excerpt", ""),
                "fallback": remediation_ai.rule_fallback(finding),
            },
            headers={"Cache-Control": "no-store"},
        )

    suggestion.update({
        "config_hash": cached.get("config_hash", ""),
        "ruleset_hash": cached.get("ruleset_hash", ""),
        "exceptions_hash": cached.get("exceptions_hash", ""),
        "finding_key": body.finding_key,
        "finding": finding,
    })
    try:
        suggestion["session"] = device_session.session_meta(sid)
    except WorkbenchError:
        suggestion["session"] = None
    return suggestion


@router.post("/api/session/command-check")
async def command_check(body: CommandCheckBody,
                        x_session_id: str | None = Header(default=None,
                                                          alias="X-Session-Id")):
    """用本地模型检查管理员输入的命令 + 设备输出，指出问题并给修正建议。"""
    sid = _sid(x_session_id)
    rec = device_session.get_session(sid)
    if body.mode not in ("show", "config"):
        raise HTTPException(status_code=400, detail=f"未知模式：{body.mode}")
    if not body.commands_text.strip():
        raise HTTPException(status_code=400, detail="命令为空")

    cached = device_session.get_cached_analysis(sid) or {}
    platform = ((cached.get("device_info") or {}).get("platform")
                or map_device_platform(rec.device_platform, rec.device_type))
    device_session.touch(sid)
    try:
        result = await asyncio.to_thread(
            functools.partial(
                remediation_ai.generate_command_check,
                device_name=rec.device_name,
                platform=platform,
                mode=body.mode,
                commands_text=body.commands_text,
                output=body.output,
                error_text=body.error_text,
            )
        )
    except remediation_ai.RemediationError as e:
        return JSONResponse(
            status_code=e.status_code,
            content={"detail": e.message, "error_code": e.error_code},
            headers={"Cache-Control": "no-store"},
        )
    try:
        result["session"] = device_session.session_meta(sid)
    except WorkbenchError:
        result["session"] = None
    return result

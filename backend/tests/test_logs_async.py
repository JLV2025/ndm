"""日志分析端点的异步行为测试。

`analyze_device_logs` 是 async 端点，内部的 `analyze_logs` 会做阻塞的
`requests.post`（云端/本地 LLM）。它必须放到线程池执行，否则分析期间
整个事件循环被占住 —— SSE 采集进度和其他页面会一起无响应。
"""
import asyncio
import time

import pytest

from api import logs as logs_api


class _Rows:
    """极简 sqlite3 cursor 替身：只需要 fetchall / fetchone。"""

    def __init__(self, rows):
        self._rows = rows

    def fetchall(self):
        return self._rows

    def fetchone(self):
        return self._rows[0] if self._rows else None


class _FakeDB:
    """按 SQL 关键字返回端点需要的两行数据。"""

    def execute(self, sql, params=()):
        if "FROM device_logs" in sql:
            return _Rows([{
                "id": 1,
                "log_timestamp": "2026-10-19 09:00:00",
                "severity": "3",
                "facility": "LINK",
                "message": "%LINK-3-UPDOWN: Interface Gi1/0/24, changed state to down",
            }])
        if "FROM devices" in sql:
            return _Rows([{"ip": "10.0.0.1", "model": "C9300-48P", "version": "17.9.4a"}])
        raise AssertionError(f"未预期的 SQL: {sql}")


def test_analyze_device_logs_keeps_event_loop_responsive(monkeypatch):
    """阻塞的 LLM 调用期间，事件循环仍应能调度其他协程。"""
    monkeypatch.setattr(logs_api, "_get_db", lambda: _FakeDB())
    monkeypatch.setattr(logs_api, "member_reject_message", lambda name: None)

    def blocking_analyze_logs(*args, **kwargs):
        # 模拟一次慢 LLM 调用（本地模型实测约 30 秒，这里缩短）
        time.sleep(0.25)
        return {
            "suggestion": {"summary": "ok"},
            "source": "llm",
            "provider": "Strata",
            "keyword": None,
            "from_cache": False,
        }

    monkeypatch.setattr(logs_api, "analyze_logs", blocking_analyze_logs)

    async def scenario():
        ticks: list[float] = []

        async def heartbeat():
            while True:
                await asyncio.sleep(0.02)
                ticks.append(time.monotonic())

        task = asyncio.create_task(heartbeat())
        await asyncio.sleep(0.01)          # 让心跳先进入 sleep
        started = time.monotonic()
        result = await logs_api.analyze_device_logs(
            logs_api.AnalyzeRequest(log_ids=[1], device_name="SW1")
        )
        finished = time.monotonic()
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass
        return result, ticks, started, finished

    result, ticks, started, finished = asyncio.run(scenario())

    assert result["log_count"] == 1
    assert result["provider"] == "Strata"
    # 关键断言：阻塞调用进行期间，心跳必须至少跳动一次
    assert any(started < t < finished for t in ticks), (
        "analyze_logs 阻塞了事件循环：调用期间没有任何心跳"
    )

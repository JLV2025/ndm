"""本地模型修复建议服务测试 —— 片段、脱敏、本地过滤、JSON 校验与 fallback。"""
import json
import sys
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from services import remediation_ai as rai  # noqa: E402
from utils.platform_map import map_device_platform  # noqa: E402


def make_config():
    lines = ["hostname SW1", "!", "interface 1/1/1", " description uplink",
             " switchport mode trunk", "!", "interface 1/1/2", " description pc",
             " switchport access vlan 10", "!",
             "snmp-server community PublicSecret RO", "!",
             "line vty 0 4", " transport input telnet", "!",
             "end"]
    return "\n".join(lines)


FINDING = {
    "rule_id": "no_telnet", "title": "禁止 Telnet", "level": "强烈建议",
    "current": "line vty 0 4\n transport input telnet",
    "fix": "line vty 0 4\n transport input ssh",
    "why": "Telnet 明文传输", "note": "", "detail": "",
    "lines": [13, 14],
}


def test_平台映射():
    assert map_device_platform("aruba_aoscx") == "cx"
    assert map_device_platform("cisco_ios_xe") == "cisco"
    assert map_device_platform("", "cisco_ios_router") == "cisco"
    assert map_device_platform("", "aruba_aoscx") == "cx"
    assert map_device_platform("unknown") == "unknown"


# ---------------------------------------------------------------- 证据片段

def test_片段按锚点取窗口并补块头():
    snippet = rai.build_evidence_snippet(make_config(), [5], before=0, after=0)
    # 第 5 行是缩进行，向前补 interface 块头（第 3 行）
    assert snippet["lines"] == [3, 4, 5]
    assert "L3: interface 1/1/1" in snippet["text"]
    assert snippet["truncated"] is False


def test_相邻窗口合并():
    snippet = rai.build_evidence_snippet(make_config(), [4, 8], before=1, after=1)
    # [3,5] 与 [7,9] 只隔一行 → 合并
    assert snippet["lines"] == [3, 4, 5, 6, 7, 8, 9]


def test_片段上限与截断():
    snippet = rai.build_evidence_snippet(
        make_config(), [5, 9, 14], before=2, after=2, max_lines=4)
    assert len(snippet["lines"]) <= 4
    assert snippet["truncated"] is True


def test_片段脱敏():
    snippet = rai.build_evidence_snippet(make_config(), [11], before=0, after=0)
    assert "PublicSecret" not in snippet["text"]
    assert "snmp-server community" in snippet["text"]


def test_锚点越界忽略():
    snippet = rai.build_evidence_snippet(make_config(), [999])
    assert snippet["lines"] == [] and snippet["text"] == ""


# ---------------------------------------------------------------- 本地 provider

@pytest.mark.parametrize("base_url", [
    "http://127.0.0.1:8080/v1", "http://localhost:8080/v1", "http://[::1]:8080/v1",
    "http://10.0.0.5:8080/v1", "http://192.168.1.9:8080/v1",
])
def test_本地provider判定通过(base_url):
    assert rai.provider_is_local({"base_url": base_url}) is True


@pytest.mark.parametrize("provider", [
    {"base_url": "https://api.deepseek.com/v1"},
    {"base_url": "https://8.8.8.8/v1", "local": True},      # 公网 IP 即使声明也不信任
])
def test_公网provider拒绝(provider):
    assert rai.provider_is_local(provider) is False


def test_域名需要显式声明local():
    assert rai.provider_is_local({"base_url": "http://llm.corp.example/v1"}) is False
    assert rai.provider_is_local(
        {"base_url": "http://llm.corp.example/v1", "local": True}) is True


def test_local_providers过滤云端(monkeypatch):
    providers = [
        {"name": "local", "base_url": "http://127.0.0.1:8080/v1"},
        {"name": "cloud", "base_url": "https://api.deepseek.com/v1"},
    ]
    assert [p["name"] for p in rai.local_providers(providers)] == ["local"]


# ---------------------------------------------------------------- JSON 解析

def test_json提取支持围栏与前后说明():
    assert rai._extract_json('```json\n{"a": 1}\n```') == {"a": 1}
    assert rai._extract_json('好的，结果如下：{"a": {"b": 2}} 以上。') == {"a": {"b": 2}}


def test_json提取失败抛格式错误():
    with pytest.raises(rai.SuggestionFormatError):
        rai._extract_json("not json at all")


# ---------------------------------------------------------------- 本地调用细节

class _Resp:
    def __init__(self, payload):
        self._payload = payload

    def raise_for_status(self):
        pass

    def json(self):
        return self._payload


def _local_provider(**extra):
    base = {"name": "local", "base_url": "http://127.0.0.1:8080/v1",
            "api_key": "local", "model": "m"}
    base.update(extra)
    return base


def test_空正文length时翻倍重试(monkeypatch):
    """推理 token 吃光预算时，同一本地 provider 翻倍重试一次。"""
    budgets = []

    class Session:
        trust_env = False

        def post(self, url, headers=None, json=None, timeout=None, allow_redirects=None):
            budgets.append(json["max_tokens"])
            if len(budgets) == 1:
                return _Resp({"choices": [{"message": {"content": ""},
                                           "finish_reason": "length"}]})
            return _Resp({"choices": [{"message": {"content": '{"ok": 1}'},
                                       "finish_reason": "stop"}]})

    monkeypatch.setattr(rai.requests, "Session", lambda: Session())
    monkeypatch.setattr(rai, "local_providers", lambda providers=None: [_local_provider()])

    text, provider = rai._call_local_llm("prompt", max_tokens=1000)
    assert text == '{"ok": 1}' and budgets == [1000, 2000]
    assert provider == "local(m)"


def test_extra_body并入请求(monkeypatch):
    seen = {}

    class Session:
        trust_env = False

        def post(self, url, headers=None, json=None, timeout=None, allow_redirects=None):
            seen.update(json)
            return _Resp({"choices": [{"message": {"content": "ok"},
                                       "finish_reason": "stop"}]})

    monkeypatch.setattr(rai.requests, "Session", lambda: Session())
    monkeypatch.setattr(rai, "local_providers", lambda providers=None: [
        _local_provider(extra_body={"chat_template_kwargs": {"enable_thinking": False}})])

    rai._call_local_llm("prompt")
    assert seen["chat_template_kwargs"] == {"enable_thinking": False}


# ---------------------------------------------------------------- 生成建议

def _suggestion_json(**overrides):
    data = {
        "summary": "关闭 Telnet，仅保留 SSH",
        "evidence_lines": [14],
        "suggested_commands": [
            {"command": "line vty 0 4", "explanation": "进入 vty 配置", "risk": "low"},
            {"command": "transport input ssh", "explanation": "只允许 SSH 登录", "risk": "medium"},
        ],
        "confidence": "high",
        "caveats": [],
    }
    data.update(overrides)
    return json.dumps(data, ensure_ascii=False)


def test_生成建议_命令带说明与校验(monkeypatch):
    calls = []

    def fake_llm(prompt, *, timeout=45.0, max_tokens=900):
        calls.append(prompt)
        return _suggestion_json(), "Strata(test)"

    monkeypatch.setattr(rai, "_call_local_llm", fake_llm)
    monkeypatch.setattr(rai, "ai_enabled", lambda: True)
    res = rai.generate_suggestion(
        device_name="SW1", platform="cisco", finding=FINDING,
        config_text=make_config())

    assert res["source"] == "ai" and res["provider"] == "Strata(test)"
    assert res["summary"] and res["evidence_lines"] == [14]
    cmds = res["suggested_commands"]
    assert [c["command"] for c in cmds] == ["line vty 0 4", "transport input ssh"]
    assert all(c["explanation"] for c in cmds)
    assert cmds[0]["mode"] == "config" and cmds[0]["check"]["blocked"] is False
    # prompt 里明确平台与规则模板
    assert "Cisco IOS / IOS-XE" in calls[0]
    assert "transport input ssh" in calls[0]


def test_生成建议_风险中文归一化(monkeypatch):
    raw = _suggestion_json(suggested_commands=[
        {"command": "ntp server 1.1.1.1", "explanation": "配置 NTP", "risk": "中"}])
    monkeypatch.setattr(rai, "_call_local_llm", lambda prompt, **kw: (raw, "local"))
    monkeypatch.setattr(rai, "ai_enabled", lambda: True)
    res = rai.generate_suggestion(device_name="SW1", platform="cisco",
                                  finding=FINDING, config_text=make_config())
    assert res["suggested_commands"][0]["risk"] == "medium"


def test_生成建议_越界引用行被拒绝并重试一次(monkeypatch):
    outputs = [_suggestion_json(evidence_lines=[999]), _suggestion_json()]
    calls = []

    def fake_llm(prompt, **kw):
        calls.append(prompt)
        return outputs.pop(0), "local"

    monkeypatch.setattr(rai, "_call_local_llm", fake_llm)
    monkeypatch.setattr(rai, "ai_enabled", lambda: True)
    res = rai.generate_suggestion(device_name="SW1", platform="cisco",
                                  finding=FINDING, config_text=make_config())
    assert res["evidence_lines"] == [14]
    assert len(calls) == 2                      # schema 失败只修复重试一次
    assert "无法解析" in calls[1] or "JSON" in calls[1]


def test_生成建议_坏JSON重试后仍失败(monkeypatch):
    monkeypatch.setattr(rai, "_call_local_llm", lambda prompt, **kw: ("oops", "local"))
    monkeypatch.setattr(rai, "ai_enabled", lambda: True)
    with pytest.raises(rai.SuggestionFormatError):
        rai.generate_suggestion(device_name="SW1", platform="cisco",
                                finding=FINDING, config_text=make_config())


def test_生成建议_无本地provider(monkeypatch):
    monkeypatch.setattr(rai, "ai_enabled", lambda: True)
    monkeypatch.setattr(rai, "local_providers", lambda providers=None: [])
    with pytest.raises(rai.LocalLLMUnavailable):
        rai.generate_suggestion(device_name="SW1", platform="cisco",
                                finding=FINDING, config_text=make_config())


def test_生成建议_AI禁用(monkeypatch):
    monkeypatch.setattr(rai, "ai_enabled", lambda: False)
    with pytest.raises(rai.AIDisabled):
        rai.generate_suggestion(device_name="SW1", platform="cisco",
                                finding=FINDING, config_text=make_config())


def test_建议命令危险与保存标记(monkeypatch):
    raw = _suggestion_json(suggested_commands=[
        {"command": "reload", "explanation": "重启", "risk": "high"},
        {"command": "write memory", "explanation": "保存", "risk": "low"},
    ])
    monkeypatch.setattr(rai, "_call_local_llm", lambda prompt, **kw: (raw, "local"))
    monkeypatch.setattr(rai, "ai_enabled", lambda: True)
    res = rai.generate_suggestion(device_name="SW1", platform="cisco",
                                  finding=FINDING, config_text=make_config())
    reload_cmd, save_cmd = res["suggested_commands"]
    assert reload_cmd["check"]["blocked"] is True
    assert save_cmd["check"]["blocked"] is True


def test_prompt不含整份配置且脱敏():
    config = make_config()
    snippet = rai.build_evidence_snippet(config, FINDING["lines"])
    finding = {**FINDING, "current": "username admin secret 0 SuperSecret123"}
    prompt = rai.build_prompt(device_name="SW1", platform="cisco",
                              finding=finding, snippet=snippet)
    assert "SuperSecret123" not in prompt
    assert "hostname SW1" not in prompt          # 远离锚点的配置不进 prompt
    assert len(prompt) <= rai.MAX_PROMPT_CHARS
    assert "L13:" in prompt and "L14:" in prompt


# ---------------------------------------------------------------- 命令/输出检查

def test_命令检查prompt脱敏并标注平台():
    prompt = rai.build_command_check_prompt(
        device_name="SW1", platform="cisco", mode="config",
        commands_text="username admin secret 0 SuperSecret123\nip tacacs source-interface Vlan 1",
        output="% Invalid input detected at '^' marker.")
    assert "SuperSecret123" not in prompt
    assert "Cisco IOS / IOS-XE" in prompt
    assert "Invalid input" in prompt


def test_生成命令检查(monkeypatch):
    raw = json.dumps({
        "summary": "接口参数不合法",
        "problems": [{"command": "ip tacacs source-interface Vlan 1",
                      "problem": "该平台不支持此命令", "severity": "error"}],
        "suggested_commands": [{"command": "ip tacacs source-interface Vlan 1",
                                "explanation": "改用正确的 VRF 写法", "risk": "medium"}],
        "confidence": "high",
        "caveats": ["需确认 VRF 名称"],
    }, ensure_ascii=False)
    monkeypatch.setattr(rai, "_call_local_llm", lambda prompt, **kw: (raw, "local"))
    monkeypatch.setattr(rai, "ai_enabled", lambda: True)

    res = rai.generate_command_check(
        device_name="SW1", platform="cisco", mode="config",
        commands_text="ip tacacs source-interface Vlan 1",
        output="% Invalid input detected at '^' marker.")
    assert res["source"] == "ai" and res["summary"]
    assert res["problems"][0]["severity"] == "error"
    cmd = res["suggested_commands"][0]
    assert cmd["explanation"] == "改用正确的 VRF 写法"
    assert cmd["mode"] == "config" and cmd["check"]["blocked"] is False


# ---------------------------------------------------------------- 规则 fallback

def test_规则fallback去掉注释并提示占位符():
    finding = {"fix": "# 先确认端口\ninterface <上联口>\n no shutdown\nwrite memory"}
    fb = rai.rule_fallback(finding)
    assert fb["source"] == "rule"
    cmds = [c["command"] for c in fb["suggested_commands"]]
    assert cmds == ["interface <上联口>", "no shutdown", "write memory"]
    assert any("占位符" in c for c in fb["caveats"])
    assert fb["suggested_commands"][2]["check"]["blocked"] is True

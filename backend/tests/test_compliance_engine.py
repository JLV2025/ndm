"""配置审计引擎测试 —— 解析、判定器、站点作用域、行号契约。

重点覆盖移植时改动的行为（见 docs/superpowers/plans/2026-09-18-compliance-audit.md §二）：
  - split("\\n") 的行号口径（配置以换行结尾时不能错位）
  - exempt_sites 支持多个分组名（netstd 原实现只读第一个，会静默失效）
  - 命名类判定 line 为 None 且 locatable=False
  - VLAN 名称判定定位到 name 行（而非 vlan 行）
  - 显式站点优先于设备名解析
"""
import sys
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from analyzers.compliance import engine, loader  # noqa: E402
from analyzers.compliance.parser import parse_device  # noqa: E402

NAMING = {
    "pattern": r"^([A-Z]{2}[A-Z0-9])([DR][1-9])([A-Z]{3})(\d{2})$",
    "site_codes": ["BJQ", "ZGN", "KWJ", "BJD"],
    "type_codes": {"SWI": "交换机", "RTW": "路由器", "QIS": "QI Lab Switch"},
    "known_name_exceptions": ["test_device"],
    "core_dc_codes": ["R1"],
}
SITES = {
    "osat": ["KWJ"],
    "special": ["BJD"],
    "qorvo_standard": ["BJQ", "ZGN"],
    "exempt_vlan_address": ["KWJ", "BJD"],
}
VLANS = {"standard": {1: "Default LAN", 16: "PC/Data Clients", 255: "LAN Switch"}}


def make_std(rules):
    return {"meta": {}, "sites": SITES, "naming": NAMING, "vlans": VLANS, "rules": rules}


def rule(**kw):
    base = {"id": "r1", "title": "t", "check": "present_regex", "level": "改进建议",
            "platforms": ["all"], "source": "测试", "severity": "vendor"}
    base.update(kw)
    return base


# ---------------------------------------------------------------- 解析与行号

def test_lines_use_split_newline_not_splitlines():
    """配置以换行结尾时，split("\\n") 会多出一个尾部空元素——行数差 1，但**索引必须对齐**。
    前端渲染同一份文本，若这边用 splitlines 就会整体错位一行。"""
    text = "hostname A\nvlan 16\n    name Data\n"
    dev = parse_device("BJQD1SWI01", text, NAMING)
    assert dev.lines == ["hostname A", "vlan 16", "    name Data", ""]

    text_no_eol = "hostname A\nvlan 16\n    name Data"
    dev2 = parse_device("BJQD1SWI01", text_no_eol, NAMING)
    assert dev2.lines == ["hostname A", "vlan 16", "    name Data"]


def test_vlan_name_line_points_to_name_statement():
    text = "vlan 16\n    name Qorvo-Data\n"
    dev = parse_device("BJQD1SWI01", text, NAMING)
    assert dev.vlans[16]["line"] == 1        # vlan 语句所在行
    assert dev.vlans[16]["name_line"] == 2   # name 语句所在行
    assert dev.vlans[16]["name"] == "Qorvo-Data"


def test_interface_block_records_end_line():
    text = "interface 1/1/1\n    no shutdown\n    vlan access 16\ninterface 1/1/2\n    no shutdown\n"
    dev = parse_device("BJQD1SWI01", text, NAMING)
    assert len(dev.if_blocks) == 2
    assert dev.if_blocks[0]["line"] == 1 and dev.if_blocks[0]["end"] == 3
    assert dev.if_blocks[1]["line"] == 4 and dev.if_blocks[1]["end"] == 5


# ---------------------------------------------------------------- 站点作用域

def test_explicit_site_overrides_name_derived():
    """NDM 以 devices.location 为准；设备名不规范的设备也要能命中站点规则。"""
    dev = parse_device("NOTANAME", "hostname x", NAMING, site="ZGN")
    assert dev.site == "ZGN" and dev.site_source == "location"

    dev2 = parse_device("BJQD1SWI01", "hostname x", NAMING)
    assert dev2.site == "BJQ" and dev2.site_source == "name"


def test_only_sites_limits_rule_to_listed_sites():
    # present_regex 未命中 → 出建议；规则限定 ZGN，故只有 ZGN 的设备会命中
    r = rule(id="zgn_only", only_sites=["ZGN"],
             check="present_regex", params={"pattern": "never-match"})
    std = make_std([r])
    assert len(engine.analyze("ZGND1SWI01", "hostname x", std)["findings"]) == 1
    assert len(engine.analyze("BJQD1SWI01", "hostname x", std)["findings"]) == 0


def test_exempt_sites_expands_every_group_name():
    """netstd 原实现只读 exempt[0]，写第二个分组会静默失效——这里必须两个都生效。"""
    r = rule(id="ex", check="present_regex", params={"pattern": "never-match"},
             exempt_sites=["osat", "special"])
    std = make_std([r])
    assert len(engine.analyze("KWJD1SWI01", "hostname x", std)["findings"]) == 0   # osat 组豁免
    assert len(engine.analyze("BJDD1SWI01", "hostname x", std)["findings"]) == 0   # special 组豁免
    assert len(engine.analyze("BJQD1SWI01", "hostname x", std)["findings"]) == 1   # 未豁免 → 出建议


def test_exempt_sites_accepts_literal_site_code():
    r = rule(id="ex2", check="present_regex", params={"pattern": "never-match"},
             exempt_sites=["ZGN"])
    std = make_std([r])
    assert len(engine.analyze("ZGND1SWI01", "hostname x", std)["findings"]) == 0
    assert len(engine.analyze("BJQD1SWI01", "hostname x", std)["findings"]) == 1


def test_platform_scope():
    r = rule(id="cxonly", platforms=["cx"], check="present_regex", params={"pattern": "never"})
    std = make_std([r])
    assert len(engine.analyze("BJQD1SWI01", "ArubaOS-CX\nhostname x", std)["findings"]) == 1
    assert len(engine.analyze("BJQD1SWI01", "version 15.2\nhostname x", std)["findings"]) == 0


def test_platform_fallback_only_when_unknown():
    """实时配置推断不出平台时，用设备表平台兜底，避免规则静默跳过。"""
    r = rule(id="cxonly", platforms=["cx"], check="present_regex", params={"pattern": "never"})
    std = make_std([r])
    assert len(engine.analyze("BJQD1SWI01", "hostname x", std,
                              platform_fallback="cx")["findings"]) == 1
    # 文本已明确是 cisco → 兜底不生效
    assert len(engine.analyze("BJQD1SWI01", "version 15.2\nhostname x", std,
                              platform_fallback="cx")["findings"]) == 0


# ---------------------------------------------------------------- 证据与行号契约

def test_absent_regex_finding_carries_lines_and_locatable():
    r = rule(id="telnet", check="absent_regex", params={"pattern": r"(?mi)^\s*telnet\s+server"})
    text = "ArubaOS-CX\nhostname x\ntelnet server vrf default\n"
    res = engine.analyze("BJQD1SWI01", text, make_std([r]))
    f = res["findings"][0]
    assert f["lines"] == [3]
    assert f["locatable"] is True
    assert f["evidence"][0]["text"].strip() == "telnet server vrf default"


def test_naming_findings_are_not_locatable():
    """设备名/hostname 类问题不落在配置文件的某一行，line 必须是 None（netstd 用 0，会与真实行号 1 混淆）。"""
    r = rule(id="nm", check="device_name_format")
    res = engine.analyze("bad-name", "hostname x", make_std([r]))
    f = res["findings"][0]
    assert f["evidence"][0]["line"] is None
    assert f["lines"] == []
    assert f["locatable"] is False


def test_present_regex_missing_gives_placeholder_evidence():
    r = rule(id="miss", check="present_regex", params={"pattern": "never-match"})
    f = engine.analyze("BJQD1SWI01", "hostname x", make_std([r]))["findings"][0]
    assert f["current"] == "(未配置)"
    assert f["locatable"] is False


def test_vlan_name_finding_locates_name_line():
    r = rule(id="vp", check="vlan_name_pure")
    text = "vlan 16\n    name 10.1.16.0_Data\n"
    f = engine.analyze("BJQD1SWI01", text, make_std([r]))["findings"][0]
    assert f["lines"] == [2]          # 指向 name 行，不是 vlan 行
    assert "名称内嵌网段" in f["evidence"][0]["text"]


def test_findings_sorted_by_level_then_rule_id():
    rules = [
        rule(id="b_improve", level="改进建议", check="present_regex", params={"pattern": "never"}),
        rule(id="a_strong", level="强烈建议", check="present_regex", params={"pattern": "never"}),
        rule(id="c_risk", level="风险提示", check="present_regex", params={"pattern": "never"}),
    ]
    res = engine.analyze("BJQD1SWI01", "hostname x", make_std(rules))
    assert [f["rule_id"] for f in res["findings"]] == ["a_strong", "c_risk", "b_improve"]


# ---------------------------------------------------------------- 规则库

def test_real_rule_library_loads_and_validates():
    std = loader.load_standard()
    assert len(std["rules"]) >= 26
    assert "_scopes.yaml" not in std["rule_files"]          # 共用段不算规则文件
    assert all(r.get("source_file") for r in std["rules"])   # 每条都注入了来源文件
    ids = [r["id"] for r in std["rules"]]
    assert len(ids) == len(set(ids))                          # id 不重复


def test_ruleset_hash_is_stable_and_content_sensitive():
    std = loader.load_standard(use_cache=False)
    h1 = loader.ruleset_hash(std)
    h2 = loader.ruleset_hash(loader.load_standard(use_cache=False))
    assert h1 == h2
    mutated = dict(std)
    mutated["rules"] = std["rules"] + [rule(id="brand_new", severity="shall")]
    assert loader.ruleset_hash(mutated) != h1


def test_loader_rejects_unknown_check(tmp_path):
    (tmp_path / "_scopes.yaml").write_text(
        "sites: {}\nnaming: {pattern: 'x', type_codes: {}}\nvlans: {standard: {}}\n", encoding="utf-8")
    (tmp_path / "org-convention.yaml").write_text(
        "rules:\n  - id: bad\n    title: t\n    check: no_such_check\n    level: 改进建议\n",
        encoding="utf-8")
    with pytest.raises(loader.RuleError) as ei:
        loader.load_standard(tmp_path, use_cache=False)
    assert "未知判定器" in str(ei.value)


def test_loader_reports_all_errors_at_once(tmp_path):
    """规则编辑页要一次看到全部问题，不能改一个报一个。"""
    (tmp_path / "_scopes.yaml").write_text(
        "sites: {}\nnaming: {pattern: 'x', type_codes: {}}\nvlans: {standard: {}}\n", encoding="utf-8")
    (tmp_path / "org-convention.yaml").write_text(
        "rules:\n"
        "  - id: r1\n    title: t\n    check: no_such_check\n    level: 改进建议\n"
        "  - id: r2\n    title: t\n    check: present_regex\n    level: 不存在的档位\n",
        encoding="utf-8")
    with pytest.raises(loader.RuleError) as ei:
        loader.load_standard(tmp_path, use_cache=False)
    msg = str(ei.value)
    assert "未知判定器" in msg and "不在" in msg


# ---------------------------------------------------------------- 组合判定器

CISCO_SNMP = "version 15.2\nhostname SWI\nsnmp-server group GRP-SNMP-V3 v3 priv\n"


def test_command_set_all_of_names_the_missing_item():
    """真机场景：现网 Cisco 18/18 都配了 SNMPv3 group、0 台配 user —— 必须点名缺"用户"。"""
    r = rule(id="cs_snmpv3", check="command_set", params={
        "mode": "all_of",
        "group": "SNMPv3 三件套",
        "items": [
            {"label": "服务器组", "pattern": r"(?mi)^snmp-server group"},
            {"label": "用户", "pattern": r"(?mi)^snmp-server user"},
        ],
    })
    f = engine.analyze("BJQD1SWI01", CISCO_SNMP, make_std([r]))["findings"][0]
    assert f["check_kind"] == "all_of"
    assert f["satisfied"] == ["服务器组"]
    assert f["missing"] == ["用户"]
    assert "已配 1/2" in f["detail"]
    assert f["lines"] == [3]          # 指向已配的那条，便于对照


def test_command_set_all_of_silent_when_complete():
    r = rule(id="cs_ok", check="command_set", params={
        "mode": "all_of", "group": "G",
        "items": [{"label": "a", "pattern": "hostname"}, {"label": "b", "pattern": "version"}]})
    assert engine.analyze("BJQD1SWI01", CISCO_SNMP, make_std([r]))["findings"] == []


def test_command_set_requires_only_fires_when_trigger_present():
    r = rule(id="dai", check="command_set", params={
        "mode": "requires",
        "trigger": {"label": "动态 ARP 检测", "pattern": r"(?mi)^ip arp inspection"},
        "required": [{"label": "DHCP snooping", "pattern": r"(?mi)^ip dhcp snooping"}],
    })
    std = make_std([r])
    # 没配 DAI → 不该提示缺 DHCP snooping
    assert engine.analyze("BJQD1SWI01", CISCO_SNMP, std)["findings"] == []
    # 配了 DAI 但没配 snooping → 提示
    text = CISCO_SNMP + "ip arp inspection vlan 16\n"
    f = engine.analyze("BJQD1SWI01", text, std)["findings"][0]
    assert f["check_kind"] == "requires" and f["missing"] == ["DHCP snooping"]
    assert f["lines"] == [4]


def test_command_set_requires_satisfied_is_silent():
    r = rule(id="dai2", check="command_set", params={
        "mode": "requires",
        "trigger": {"label": "DAI", "pattern": r"(?mi)^ip arp inspection"},
        "required": [{"label": "snooping", "pattern": r"(?mi)^ip dhcp snooping"}]})
    text = CISCO_SNMP + "ip arp inspection vlan 16\nip dhcp snooping\n"
    assert engine.analyze("BJQD1SWI01", text, make_std([r]))["findings"] == []


def test_command_set_conflict_is_scoped_to_one_block():
    """conflict 默认按接口块判定：同一口上冲突才报，不同口各配各的不报。"""
    r = rule(id="conf", check="command_set", params={
        "mode": "conflict", "scope": "block",
        "trigger": {"label": "BPDU Guard", "pattern": r"spanning-tree bpdu-guard"},
        "forbidden": [{"label": "root-guard", "pattern": r"spanning-tree root-guard"}],
    })
    std = make_std([r])
    same_block = "hostname x\ninterface 1/1/1\n    spanning-tree bpdu-guard\n    spanning-tree root-guard\n"
    diff_block = ("hostname x\ninterface 1/1/1\n    spanning-tree bpdu-guard\n"
                  "interface 1/1/2\n    spanning-tree root-guard\n")
    assert len(engine.analyze("BJQD1SWI01", same_block, std)["findings"]) == 1
    assert engine.analyze("BJQD1SWI01", diff_block, std)["findings"] == []


def test_command_set_conflict_evidence_includes_block_header():
    r = rule(id="conf2", check="command_set", params={
        "mode": "conflict", "scope": "block",
        "trigger": {"label": "X", "pattern": "aaa"},
        "forbidden": [{"label": "Y", "pattern": "bbb"}]})
    text = "hostname x\ninterface 1/1/5\n    aaa\n    bbb\n"
    f = engine.analyze("BJQD1SWI01", text, make_std([r]))["findings"][0]
    assert f["evidence"][0]["text"] == "interface 1/1/5"
    assert f["lines"] == [2, 3, 4]


def test_command_set_global_scope_catches_cross_section_conflict():
    r = rule(id="conf3", check="command_set", params={
        "mode": "conflict",
        "trigger": {"label": "A", "pattern": r"(?mi)^aaa new-model"},
        "forbidden": [{"label": "B", "pattern": r"(?mi)^no aaa new-model"}]})
    text = "version 15.2\naaa new-model\n!\nno aaa new-model\n"
    assert len(engine.analyze("BJQD1SWI01", text, make_std([r]))["findings"]) == 1


def test_min_count_flags_below_threshold():
    """「至少两台 XXX」——总部第 5/9/10 章都要求 ≥2（AAA 服务器/NTP/收集器）。"""
    r = rule(id="two_ntp", check="min_count", level="改进建议",
             params={"pattern": r"(?mi)^ntp server \S+", "min": 2, "label": "至少两台"})
    std = make_std([r])
    one = engine.analyze("BJQD1SWI01", "hostname x\nntp server 10.1.1.1\n", std)["findings"]
    assert len(one) == 1 and "实际 1 条" in one[0]["detail"] and "至少 2 条" in one[0]["detail"]
    assert one[0]["lines"] == [2]
    two = engine.analyze("BJQD1SWI01", "hostname x\nntp server 10.1.1.1\nntp server 10.1.1.2\n", std)
    assert two["findings"] == []
    none = engine.analyze("BJQD1SWI01", "hostname x\n", std)["findings"]
    assert len(none) == 1 and none[0]["current"] == "(未配置)"


# ---------------------------------------------------------------- AAA 服务器计数（bug-301）

def test_aaa_server_min_counts_group_style():
    """bug-301 回归：Cisco 组式写法（aaa group server + server-private）必须被计数。
    旧 min_count 正则只认命名块写法，而现网 18 台 Cisco 全部用组式 → 15 台假阳性。"""
    r = rule(id="aaa_cs", check="aaa_server_min", params={"min": 2, "label": "至少两台"})
    cfg = ("version 15.2\n"
           "hostname BJQD1RTW01\n"
           "aaa group server tacacs+ qorvo-tacacs\n"
           " server-private 10.22.2.204 key 7 XXX\n"
           " server-private 10.39.2.205 key 7 XXX\n"
           " server-private 10.205.2.189 key 7 XXX\n")
    assert engine.analyze("BJQD1RTW01", cfg, make_std([r]))["findings"] == []


def test_aaa_server_min_flags_single_server():
    """低于阈值要报，且明细说「台」不说「条」——报告里给人看的是服务器台数。"""
    r = rule(id="aaa_cs1", check="aaa_server_min", params={"min": 2, "label": "至少两台"})
    cfg = ("version 15.2\n"
           "hostname X\n"
           "aaa group server tacacs+ G\n"
           " server-private 10.22.2.204 key 7 XXX\n")
    f = engine.analyze("BJQD1SWI01", cfg, make_std([r]))["findings"]
    assert len(f) == 1
    assert "实际 1 台" in f[0]["detail"] and "至少 2 台" in f[0]["detail"]
    assert f[0]["lines"] == [4]
    none = engine.analyze("BJQD1SWI01", "version 15.2\nhostname X\n", make_std([r]))["findings"]
    assert len(none) == 1 and none[0]["current"] == "(未配置)"


def test_aaa_server_min_dedupes_across_styles():
    """同一台服务器写两遍（全局行 + 组内行，或组内引用命名块）只计一次。"""
    r = rule(id="aaa_dd", check="aaa_server_min", params={"min": 2, "label": "至少两台"})
    one_twice = ("ArubaOS-CX\nhostname X\n"
                 "tacacs-server host 10.137.2.204 key ciphertext AAAA\n"
                 "aaa group server tacacs qorvo-tacacs\n"
                 "    server 10.137.2.204\n")
    f = engine.analyze("BJQD1SWI01", one_twice, make_std([r]))["findings"]
    assert len(f) == 1 and "实际 1 台" in f[0]["detail"]

    ref = ("version 15.2\nhostname X\n"
           "tacacs server ISE1\n"
           " address ipv4 10.22.2.204\n"
           "aaa group server tacacs+ G\n"
           " server name ISE1\n")
    f2 = engine.analyze("BJQD1SWI01", ref, make_std([r]))["findings"]
    assert len(f2) == 1 and "实际 1 台" in f2[0]["detail"]

    two = ("ArubaOS-CX\nhostname X\n"
           "tacacs-server host 10.137.2.204 key ciphertext AAAA\n"
           "tacacs-server host 10.39.2.205 key ciphertext AAAA\n"
           "aaa group server tacacs qorvo-tacacs\n"
           "    server 10.137.2.204\n"
           "    server 10.39.2.205\n")
    assert engine.analyze("BJQD1SWI01", two, make_std([r]))["findings"] == []


def test_aaa_server_min_covers_other_styles():
    """命名块、老式 host 行等写法不能丢——换判定器是换计数方式，不是换覆盖面。"""
    r = rule(id="aaa_ov", check="aaa_server_min", params={"min": 2, "label": "至少两台"})
    named = ("version 15.2\nhostname X\n"
             "tacacs server ISE1\n"
             " address ipv4 10.22.2.204\n"
             "tacacs server ISE2\n"
             " address ipv4 10.39.2.205\n")
    assert engine.analyze("BJQD1SWI01", named, make_std([r]))["findings"] == []
    legacy = ("version 15.2\nhostname X\n"
              "tacacs-server host 10.1.1.1 key 7 XXX\n"
              "tacacs-server host 10.1.1.2 key 7 XXX\n")
    assert engine.analyze("BJQD1SWI01", legacy, make_std([r]))["findings"] == []


def test_disabled_rule_is_skipped_but_still_visible():
    """停用的规则不参与判定，但仍在 std["rules"] 里——规则管理页要能看到并重新启用。"""
    on = rule(id="on", check="present_regex", params={"pattern": "never"})
    off = rule(id="off", check="present_regex", params={"pattern": "never"},
               enabled=False, superseded_by="hq_xxx")
    std = make_std([on, off])
    res = engine.analyze("BJQD1SWI01", "hostname x", std)
    assert [f["rule_id"] for f in res["findings"]] == ["on"]
    assert len(std["rules"]) == 2
    assert [r["id"] for r in engine.active_rules(std)] == ["on"]


def test_findings_sorted_by_layer_priority_within_same_level():
    """同档位下按层优先级排：总部要求 > 厂商推荐 > 配置惯例。"""
    rules = [
        rule(id="zzz_convention", source="组织规范", level="强烈建议",
             check="present_regex", params={"pattern": "never"}),
        rule(id="aaa_vendor", source="厂商基线", level="强烈建议",
             check="present_regex", params={"pattern": "never"}),
        rule(id="mmm_hq", source="公司总部", level="强烈建议",
             check="present_regex", params={"pattern": "never"}),
    ]
    res = engine.analyze("BJQD1SWI01", "hostname x", make_std(rules))
    assert [f["rule_id"] for f in res["findings"]] == ["mmm_hq", "aaa_vendor", "zzz_convention"]


def test_loader_requires_reason_for_disabled_rule(tmp_path):
    """停用一条规则必须写明为什么——否则以后没人知道它为何被关掉。"""
    (tmp_path / "_scopes.yaml").write_text(
        "sites: {}\nnaming: {pattern: 'x', type_codes: {}}\nvlans: {standard: {}}\n", encoding="utf-8")
    (tmp_path / "org-convention.yaml").write_text(
        "rules:\n"
        "  - id: r1\n    title: t\n    check: present_regex\n    level: 改进建议\n"
        "    params: {pattern: x}\n    enabled: false\n",
        encoding="utf-8")
    with pytest.raises(loader.RuleError) as ei:
        loader.load_standard(tmp_path, use_cache=False)
    assert "superseded_by" in str(ei.value) and "disabled_reason" in str(ei.value)


def test_loader_validates_controls_field(tmp_path):
    (tmp_path / "_scopes.yaml").write_text(
        "sites: {}\nnaming: {pattern: 'x', type_codes: {}}\nvlans: {standard: {}}\n", encoding="utf-8")
    (tmp_path / "org-convention.yaml").write_text(
        "rules:\n"
        "  - id: r1\n    title: t\n    check: present_regex\n    level: 改进建议\n"
        "    params: {pattern: x}\n    controls: AC-17\n",
        encoding="utf-8")
    with pytest.raises(loader.RuleError) as ei:
        loader.load_standard(tmp_path, use_cache=False)
    assert "controls 必须是字符串列表" in str(ei.value)


# ---------------------------------------------------------------- 总部规则层（真实规则库）

def test_company_standard_rules_load_with_severity_and_controls():
    std = loader.load_standard(use_cache=False)
    hq = [r for r in std["rules"] if r["source"] == "公司总部"]
    assert len(hq) >= 25
    assert {r["severity"] for r in hq} == {"shall", "should"}
    assert all(r.get("controls") for r in hq), "总部规则都应带 NIST 控制标签"
    # 总部规则必须能区分平台——现网 Cisco 全是 IOS，没有 Nexus
    assert {p for r in hq for p in r["platforms"]} == {"cx", "cisco"}


def test_hq_aaa_rule_catches_local_before_central():
    """真机偏离：`aaa authentication login default group local qorvo-tacacs` 是
    "先本地、后集中"，与总部第 5 章"本地仅作兜底"相反。现网两种顺序都存在。"""
    std = loader.load_standard(use_cache=False)
    rule = next(r for r in std["rules"] if r["id"] == "hq_cx_aaa_central")
    std1 = dict(std, rules=[rule])

    wrong = "ArubaOS-CX\nhostname x\naaa authentication login default group local qorvo-tacacs\n"
    right = "ArubaOS-CX\nhostname x\naaa authentication login default group qorvo-tacacs local\n"
    assert len(engine.analyze("BJQD1SWI01", wrong, std1)["findings"]) == 1
    assert engine.analyze("BJQD1SWI01", right, std1)["findings"] == []


def test_hq_aaa_servers_two_no_false_positive_on_group_style():
    """bug-301 回归（真实规则库）：Cisco 组式写法不能再报「少于两台」——
    真实案例 BJQD1RTW01 配了 3 台 server-private，却被旧正则数成「实际 0 条」。"""
    std = loader.load_standard(use_cache=False)
    r = next(x for x in std["rules"] if x["id"] == "hq_cs_aaa_servers_two")
    cfg = ("version 15.2\nhostname BJQD1RTW01\n"
           "aaa group server tacacs+ qorvo-tacacs\n"
           " server-private 10.22.2.204 key 7 XXX\n"
           " server-private 10.39.2.205 key 7 XXX\n"
           " server-private 10.205.2.189 key 7 XXX\n")
    assert engine.analyze("BJQD1RTW01", cfg, dict(std, rules=[r]))["findings"] == []


def test_hq_cx_aaa_servers_two_counts_group_only_style():
    """Aruba CX 若只剩组内 server 行（没有全局 host 行）同样不能误报——
    现行配置两种写法并存，靠全局行通过只是运气。"""
    std = loader.load_standard(use_cache=False)
    r = next(x for x in std["rules"] if x["id"] == "hq_cx_aaa_servers_two")
    cfg = ("ArubaOS-CX\nhostname BJDD1SWI01\n"
           "aaa group server tacacs qorvo-tacacs\n"
           "    server 10.137.2.204\n"
           "    server 10.39.2.205\n")
    assert engine.analyze("BJDD1SWI01", cfg, dict(std, rules=[r]))["findings"] == []


def test_hq_cisco_snmpv3_user_rule_catches_group_without_user():
    """本次审计最该报出的一条：现网 18 台 Cisco 全部只有 group、没有 user，
    SNMPv3 没有用户就无法认证，等于整组不可用。"""
    std = loader.load_standard(use_cache=False)
    rule = next(r for r in std["rules"] if r["id"] == "hq_cs_snmpv3_user")
    cfg = "version 15.2\nhostname SWI\nsnmp-server group GRP-SNMP-V3 v3 priv\n"
    f = engine.analyze("BJQD1SWI01", cfg, dict(std, rules=[rule]))["findings"][0]
    assert f["level"] == "强烈建议" and f["controls"] == ["SC-12", "SC-13", "AC-17", "AU-2"]


# ---------------------------------------------------------------- 未保存配置检查项

def test_config_drift_checker_reports_unsaved_lines():
    """running 有、startup 没有的行 → 有改动没保存。行号必须映射回 running 原文。"""
    r = rule(id="drift", check="config_drift", level="强烈建议")
    running = ("hostname X\n"
               "interface Gi0/1\n"
               " stackwise-virtual link 1\n"
               " description sw\n")
    startup = ("hostname X\n"
               "interface Gi0/1\n"
               " description sw\n")
    res = engine.analyze("BJQD1SWI01", running, make_std([r]), startup_config=startup)
    f = res["findings"][0]
    assert f["check_kind"] == "config_drift"
    assert f["lines"] == [3] and "1 行改动尚未保存" in f["detail"]
    assert "stackwise-virtual link 1" in f["current"]


def test_config_drift_checker_is_silent_without_startup():
    """没采到 startup 就不判 —— 绝不能因为"没采到"报一条假问题。"""
    r = rule(id="drift2", check="config_drift")
    res = engine.analyze("BJQD1SWI01", "hostname X\n", make_std([r]))
    assert res["findings"] == []


def test_config_drift_checker_silent_when_identical():
    """两边只差头部元信息/空行时不算差异（归一化在 utils/config_diff，那边有专项测试）。"""
    r = rule(id="drift3", check="config_drift")
    running = ("Current configuration : 100 bytes\n!\n"
               "hostname X   \n!\nend\n")
    startup = ("Using 50 out of 100 bytes\n!\n"
               "hostname X\n!\nend\n")
    assert engine.analyze("BJQD1SWI01", running, make_std([r]),
                          startup_config=startup)["findings"] == []


def test_loader_validates_command_set_params(tmp_path):
    (tmp_path / "_scopes.yaml").write_text(
        "sites: {}\nnaming: {pattern: 'x', type_codes: {}}\nvlans: {standard: {}}\n", encoding="utf-8")
    (tmp_path / "org-convention.yaml").write_text(
        "rules:\n"
        "  - id: bad_mode\n    title: t\n    check: command_set\n    level: 改进建议\n"
        "    params: {mode: nope}\n"
        "  - id: no_items\n    title: t\n    check: command_set\n    level: 改进建议\n"
        "    params: {mode: all_of}\n"
        "  - id: no_trigger\n    title: t\n    check: command_set\n    level: 改进建议\n"
        "    params: {mode: requires, required: [{label: a, pattern: b}]}\n",
        encoding="utf-8")
    with pytest.raises(loader.RuleError) as ei:
        loader.load_standard(tmp_path, use_cache=False)
    msg = str(ei.value)
    assert "mode 必须是" in msg and "需要 params.items" in msg and "需要 params.trigger.pattern" in msg

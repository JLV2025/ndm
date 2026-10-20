"""采集落库失败的状态映射测试。

写库失败不能仍然报 success —— 界面会显示采集成功，但端口/邻居/日志数据缺失。
"""
import services.collector_service as cs


def test_save_data_returns_sqlite_result(tmp_path, monkeypatch):
    """_save_data 必须把 _save_to_sqlite 的结果向上传递。"""
    monkeypatch.setattr(cs, "_save_to_sqlite", lambda **kwargs: {"collection_id": 7})

    result = cs._save_data(
        device_name="SW1", device_ip="10.0.0.1", device_type="cisco_ios",
        week="2026-43", data_dir=str(tmp_path), settings={},
        running_config="hostname SW1\n", startup_config="",
        logs_raw="", interface_status="", version_info="",
        interface_utilization="", system_info="", vsf_info="",
        switch_info="", route_info="", validation_results="{}",
        performance_results="{}", change_results="{}",
        software_version="17.9", serial_number="SN1", device_model="C9300",
        skip_anomaly=True,
    )

    assert result == {"collection_id": 7}


def test_collection_status_maps_db_error_to_partial():
    status_fn = getattr(cs, "_collection_status", None)
    assert status_fn is not None, "缺少 _collection_status"

    status, error = status_fn({"status": "error", "error": "database is locked"})

    assert status == "partial"
    assert error == "database is locked"


def test_collection_status_success_when_written():
    status_fn = getattr(cs, "_collection_status", None)
    assert status_fn is not None, "缺少 _collection_status"

    status, error = status_fn({"collection_id": 7})

    assert status == "success"
    assert error is None

"""日志框架测试：关键错误必须写进可轮转的文件。"""
import logging
from pathlib import Path

import pytest

from utils.logging_setup import setup_logging


@pytest.fixture
def clean_ndm_logger():
    logger = logging.getLogger("ndm")
    before = list(logger.handlers)
    yield
    for handler in list(logger.handlers):
        if handler not in before:
            logger.removeHandler(handler)
            handler.close()


def test_setup_logging_writes_rotating_file(tmp_path, clean_ndm_logger):
    log_path = setup_logging(str(tmp_path))

    logging.getLogger("ndm.test").error("hello-file-log")
    for handler in logging.getLogger("ndm").handlers:
        handler.flush()

    text = Path(log_path).read_text(encoding="utf-8")
    assert "hello-file-log" in text
    assert "ERROR" in text

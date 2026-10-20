"""应用日志：把关键错误写到 ``data_root/logs/ndm.log``（可轮转）。

模块内统一用 ``logging.getLogger("ndm.<module>")``；消息沿层级汇到 ``ndm``，
再进文件 + 控制台。``ndm`` 设 ``propagate=False``，避免和 uvicorn 的 root 配置重复。
"""
import logging
import os
from logging.handlers import RotatingFileHandler

_LOGGER_NAME = "ndm"
_LOG_DIR = "logs"
_LOG_FILE = "ndm.log"
_MAX_BYTES = 10 * 1024 * 1024
_BACKUP_COUNT = 5


def setup_logging(data_root: str, level: int = logging.INFO) -> str:
    """配置 ``ndm`` logger，返回日志文件路径。

    幂等：同一个日志文件只挂一次 handler。``delay=True`` 让文件在第一条日志
    写入时才打开，避免仅导入模块就占用文件句柄。
    """
    log_dir = os.path.join(data_root, _LOG_DIR)
    os.makedirs(log_dir, exist_ok=True)
    log_path = os.path.join(log_dir, _LOG_FILE)

    logger = logging.getLogger(_LOGGER_NAME)
    logger.setLevel(level)
    logger.propagate = False

    target = os.path.abspath(log_path)
    for handler in logger.handlers:
        if isinstance(handler, RotatingFileHandler) and os.path.abspath(handler.baseFilename) == target:
            return log_path

    formatter = logging.Formatter("%(asctime)s %(levelname)s [%(name)s] %(message)s")

    file_handler = RotatingFileHandler(
        log_path, maxBytes=_MAX_BYTES, backupCount=_BACKUP_COUNT,
        encoding="utf-8", delay=True,
    )
    file_handler.setFormatter(formatter)
    logger.addHandler(file_handler)

    console_handler = logging.StreamHandler()
    console_handler.setFormatter(formatter)
    logger.addHandler(console_handler)

    return log_path

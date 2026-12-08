"""
FastAPI 主应用
网络交换机配置收集 API
"""

from fastapi import FastAPI, HTTPException, Form, File, UploadFile, Request
from fastapi.responses import JSONResponse, FileResponse
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from starlette.exceptions import HTTPException as StarletteHTTPException
from contextlib import asynccontextmanager
import asyncio
import mimetypes
import os
import sys

# 修复 Windows 上 .js 文件 MIME 类型被错误识别为 text/plain 的问题
# Python mimetypes 在 Windows 上依赖注册表，部分系统 .js 映射为 text/plain
mimetypes.add_type("text/javascript", ".js")

# 项目根目录和 backend 目录
_BACKEND_DIR = os.path.dirname(os.path.abspath(__file__))
BASE_DIR = os.path.dirname(_BACKEND_DIR)
FRONTEND_DIST = os.path.join(BASE_DIR, "frontend", "dist")
sys.path.insert(0, _BACKEND_DIR)

from services.collector_service import collect_device
from utils.settings_loader import load_settings
from storage import init_db
from api import devices_router, collector_router, data_router, stats_router, topology_router
from api.alerts import router as alerts_router
from api.reports import router as reports_router
from api.logs import router as logs_router
from api.audit import router as audit_router
from api.lifecycle import router as lifecycle_router
from api.batch import router as batch_router
from api.retention import router as retention_router
from api.session import router as session_router, workbench_exception_handler
from services import device_session
from services.device_session import WorkbenchError

VERSION_FILE = os.path.join(BASE_DIR, "VERSION")

# 本机使用场景：只绑回环，避免把配置写入/数据下载能力暴露到所在网络
BIND_HOST = "127.0.0.1"
BIND_PORT = 8002


def _load_version() -> str:
    """从 VERSION 文件读取应用版本号"""
    try:
        with open(VERSION_FILE, "r", encoding="utf-8") as f:
            return f.read().strip()
    except (FileNotFoundError, OSError):
        return "unknown"


@asynccontextmanager
async def lifespan(app: FastAPI):
    """工作台会话回收线程的启停；退出时断开全部设备会话。"""
    device_session.start_reaper()
    try:
        yield
    finally:
        await asyncio.to_thread(device_session.close_all, "shutdown")
        device_session.stop_reaper()


app = FastAPI(
    title="网络交换机配置收集系统",
    description="通过 SSH 从 Cisco 和 Aruba 交换机收集配置文件",
    version=_load_version(),
    lifespan=lifespan,
)
app.add_exception_handler(WorkbenchError, workbench_exception_handler)

# CORS 配置
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://127.0.0.1:3000", "http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:4173", "http://127.0.0.1:4173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# 初始化
settings = load_settings()
data_root = settings.get("data_root", "./data")
# 相对路径基于项目根目录解析，确保不依赖 CWD
if not os.path.isabs(data_root):
    data_root = os.path.join(BASE_DIR, data_root)

# 确保数据目录存在，但**不**整体挂成静态目录：
# data_root 里有 ndm.db、备份与设备 running-config，文件访问统一走 /api/data/... 路由
os.makedirs(data_root, exist_ok=True)

# 初始化 SQLite 数据库
db_path = init_db(data_root)
print(f"[启动] SQLite 数据库已初始化: {db_path}")

# 注册 API 路由
app.include_router(devices_router, prefix="/api/devices", tags=["devices"])
app.include_router(collector_router, prefix="/api/collect", tags=["collection"])
app.include_router(data_router, prefix="/api/data", tags=["data"])
app.include_router(stats_router, prefix="/api/stats", tags=["stats"])
app.include_router(topology_router, prefix="/api", tags=["topology"])
app.include_router(alerts_router, tags=["alerts"])
app.include_router(reports_router, tags=["reports"])
app.include_router(logs_router, prefix="/api", tags=["logs"])
app.include_router(audit_router, tags=["audit"])
app.include_router(lifecycle_router, tags=["lifecycle"])
app.include_router(batch_router, tags=["batch"])
app.include_router(retention_router, tags=["retention"])
app.include_router(session_router, tags=["workbench"])

# ============ 健康检查 ============


@app.get("/health")
async def health_check():
    """健康检查"""
    return {"status": "healthy"}


@app.get("/api/version")
async def get_version():
    """返回应用版本号"""
    return {"version": _load_version()}


# ============ 前端静态文件（生产模式，必须放在所有路由之后）============
if os.path.exists(FRONTEND_DIST):
    # 静态资源（JS/CSS）
    assets_dir = os.path.join(FRONTEND_DIST, "assets")
    if os.path.exists(assets_dir):
        app.mount("/assets", StaticFiles(directory=assets_dir), name="frontend-assets")

    def _index_response() -> FileResponse:
        """index.html 一律不缓存

        前端每次构建都会改名 bundle（内容哈希），index.html 是唯一引路文件：
        它若被浏览器缓存住，页面就会一直引用旧 bundle（看起来是旧版界面）。
        JS/CSS 本身带内容哈希，可以放心走浏览器缓存。
        """
        return FileResponse(
            os.path.join(FRONTEND_DIST, "index.html"),
            headers={"Cache-Control": "no-cache, no-store, must-revalidate"},
        )

    # SPA 回退：拦截非 API 路径的 404，返回 index.html
    # /assets/ 除外 —— 请求已删除的旧 bundle 必须 404（返回 HTML 会让模块解析失败）
    @app.exception_handler(StarletteHTTPException)
    async def spa_fallback(request: Request, exc: StarletteHTTPException):
        if exc.status_code == 404:
            path = request.url.path
            if not path.startswith(("/api/", "/data/", "/assets/")):
                if os.path.exists(os.path.join(FRONTEND_DIST, "index.html")):
                    return _index_response()
        return JSONResponse({"detail": str(exc.detail)}, status_code=exc.status_code)

    # 根路径直接返回 index.html
    @app.get("/")
    async def root():
        return _index_response()

if __name__ == "__main__":
    import uvicorn
    from utils.logging_setup import setup_logging

    log_path = setup_logging(data_root)
    print(f"[启动] 日志文件: {log_path}")
    uvicorn.run(app, host=BIND_HOST, port=BIND_PORT)

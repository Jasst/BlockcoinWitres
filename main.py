"""
main.py — FastAPI-приложение (PostgreSQL + WebSocket)
"""
import logging
import os
from pathlib import Path
from contextlib import asynccontextmanager
from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.sessions import SessionMiddleware
from config import CONFIG, SECRET_KEY, STATIC_FOLDER, UPLOAD_FOLDER
from database import init_db, close_db, Blockchain
from dependencies import require_auth
from setup import setup_logging
from services.wallet import init_wallet_service, ensure_staking_state

setup_logging()
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("Starting BiChat server (PostgreSQL + WebSocket)...")
    await init_db()
    blockchain = Blockchain()
    app.state.blockchain = blockchain
    init_wallet_service(blockchain)
    await ensure_staking_state()
    os.makedirs(UPLOAD_FOLDER, exist_ok=True)
    logger.info("BiChat server started ✅")

    # Запуск фонового cleanup WebSocket-менеджера.
    # Важно: запускать здесь (loop уже живой), а не в конструкторе модуля.
    from routes.ws import manager as ws_manager
    ws_manager.start_cleanup_task()
    logger.info("🧹 WebSocket cleanup task started")

    try:
        yield
    finally:
        try:
            from routes.ws import manager as ws_manager
            await ws_manager.stop_cleanup_task()
        except Exception as e:
            logger.warning(f"Ошибка при остановке WebSocket cleanup: {e}")

        await close_db()
        logger.info("Shutdown complete")


_IS_PRODUCTION = os.getenv('FLASK_ENV', '').lower() == 'production'
_DOCS_ENABLED = os.getenv('ENABLE_API_DOCS', '0' if _IS_PRODUCTION else '1').strip().lower() in ('1', 'true', 'yes')
_cookie_secure_env = os.getenv('SESSION_COOKIE_SECURE', '').strip().lower()
_SESSION_COOKIE_SECURE = (
    _cookie_secure_env in ('1', 'true', 'yes')
    if _cookie_secure_env
    else _IS_PRODUCTION
)
_SESSION_COOKIE_SAMESITE = os.getenv('SESSION_COOKIE_SAMESITE', 'lax').strip().lower()
if _SESSION_COOKIE_SAMESITE not in ('lax', 'strict', 'none'):
    _SESSION_COOKIE_SAMESITE = 'lax'
_SESSION_COOKIE_NAME = os.getenv('SESSION_COOKIE_NAME', '__Secure-session').strip() or '__Secure-session'

app = FastAPI(
    title='BiChat Messenger API',
    version='3.0.0-pg-ws',
    lifespan=lifespan,
    docs_url='/api/docs' if _DOCS_ENABLED else None,
    redoc_url='/api/redoc' if _DOCS_ENABLED else None,
    openapi_url='/api/openapi.json' if _DOCS_ENABLED else None,
)

# CORS middleware - настройте allowed_origins для продакшена
_allowed_origins = [
    origin.strip()
    for origin in os.getenv('CORS_ALLOWED_ORIGINS', 'http://localhost,http://127.0.0.1').split(',')
    if origin.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_allowed_origins,
    allow_credentials=True,
    allow_methods=['*'],
    allow_headers=['*'],
)

app.add_middleware(
    SessionMiddleware,
    secret_key=SECRET_KEY,
    session_cookie=_SESSION_COOKIE_NAME,
    max_age=CONFIG['SESSION_LIFETIME'],
    https_only=_SESSION_COOKIE_SECURE,
    same_site=_SESSION_COOKIE_SAMESITE,
)
app.add_middleware(GZipMiddleware, minimum_size=1024)


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    logger.error(f"Unhandled exception: {exc}", exc_info=True)
    return JSONResponse(status_code=500, content={'error': 'Internal server error'})


class VersionedStaticFiles(StaticFiles):
    """Serve JS/CSS with no-cache so browsers/PWA never run stale scripts
    after a deploy (cache-busting without touching url_for in templates)."""

    async def get_response(self, path: str, scope):
        response = await super().get_response(path, scope)
        if path.endswith(('.js', '.css')) or path.startswith('locales/'):
            response.headers['Cache-Control'] = 'no-cache, must-revalidate'
        return response


if os.path.isdir(STATIC_FOLDER):
    app.mount('/static', VersionedStaticFiles(directory=STATIC_FOLDER), name='static')
# /uploads НЕ монтируем публично: файлы отдаёт только авторизованный маршрут
# serve_upload из routes/files.py (иначе StaticFiles перекрывал проверку сессии).


@app.get('/sw.js', include_in_schema=False)
async def serve_sw():
    sw_path = os.path.join(STATIC_FOLDER, 'sw.js')
    return FileResponse(
        sw_path,
        media_type='application/javascript',
        headers={
            'Cache-Control': 'no-store, no-cache, must-revalidate',
            'Service-Worker-Allowed': '/',
        }
    )


@app.get('/manifest.json', include_in_schema=False)
async def serve_manifest():
    manifest_path = os.path.join(STATIC_FOLDER, 'manifest.json')
    if not os.path.exists(manifest_path):
        raise HTTPException(404, 'manifest.json not found')
    return FileResponse(manifest_path, media_type='application/manifest+json',
                        headers={'Cache-Control': 'no-store, no-cache, must-revalidate'})


@app.get('/favicon.ico', include_in_schema=False)
async def favicon():
    favicon_path = os.path.join(STATIC_FOLDER, 'favicon.ico')
    if os.path.exists(favicon_path):
        return FileResponse(favicon_path, media_type='image/x-icon')
    raise HTTPException(204)


from routes.auth import router as auth_router
from routes.messages import router as messages_router
from routes.contacts import router as contacts_router
from routes.groups import router as groups_router
from routes.wallet import router as wallet_router
from routes.files import router as files_router
from routes.status import router as status_router
from routes.ws import router as ws_router
from routes.push import router as push_router
from routes.calls import router as calls_router
from routes.archive_pins import router as archive_pins_router

app.include_router(calls_router)
app.include_router(auth_router)
app.include_router(messages_router)
app.include_router(contacts_router)
app.include_router(groups_router)
app.include_router(wallet_router)
app.include_router(files_router)
app.include_router(status_router)
app.include_router(ws_router)
app.include_router(push_router)
app.include_router(archive_pins_router)


@app.middleware('http')
async def add_cache_headers(request: Request, call_next):
    try:
        response = await call_next(request)
    except RuntimeError as e:
        if "No response returned" in str(e):
            return JSONResponse(status_code=204, content={})
        raise

    # Prevent browser caching for dynamic application routes. Static assets are
    # managed by VersionedStaticFiles (allow browser cache + revalidation).
    path = request.url.path
    if not path.startswith('/static/') and path not in [
        '/health', '/health/db', '/health/performance', '/health/notifier', '/favicon.ico'
    ]:
        response.headers['Cache-Control'] = 'no-store, no-cache, must-revalidate'
        response.headers['Pragma'] = 'no-cache'
        response.headers['Expires'] = '0'
    return response


@app.get('/health', tags=['health'])
async def health_check(request: Request):
    blockchain: Blockchain = request.app.state.blockchain
    db_health = await blockchain.health_check()
    return {'status': 'ok' if db_health.get('status') == 'healthy' else 'degraded'}


@app.get('/health/db', tags=['health'])
async def health_db(request: Request, address: str = Depends(require_auth)):
    return await request.app.state.blockchain.health_check()


@app.get('/health/performance', tags=['health'])
async def health_performance(request: Request, address: str = Depends(require_auth)):
    return await request.app.state.blockchain.get_performance_stats()


@app.get('/health/notifier', tags=['health'])
async def health_notifier(address: str = Depends(require_auth)):
    from services.notifier import message_notifier
    return {'status': 'ok', 'stats': await message_notifier.get_stats()}

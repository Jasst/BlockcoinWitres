"""
routes/status.py — Статусы пользователей (онлайн/оффлайн) (асинхронная версия)
"""
import asyncio
import logging
import time

from fastapi import APIRouter, Depends, HTTPException, Request

from database import get_db_cursor
from dependencies import require_auth
from models import HeartbeatRequest, ManyStatusesRequest
from config import ONLINE_TIMEOUT_SECONDS

logger = logging.getLogger(__name__)
router = APIRouter(tags=['status'])

# Сильные ссылки на фоновые задачи (иначе event loop может собрать их до завершения).
_background_tasks = set()

ONLINE_TIMEOUT = ONLINE_TIMEOUT_SECONDS


@router.post('/heartbeat')
async def heartbeat(body: HeartbeatRequest, request: Request, address: str = Depends(require_auth)):
    try:
        now = time.time()
        async with get_db_cursor() as conn:
            prev = await conn.fetchval(
                'SELECT last_seen FROM user_status WHERE address = $1', address
            )
            await conn.execute('''
                INSERT INTO user_status (address, last_seen, status, current_chat)
                VALUES ($1, $2, 'online', $3)
                ON CONFLICT(address) DO UPDATE SET
                    last_seen = excluded.last_seen,
                    status = 'online',
                    current_chat = excluded.current_chat
            ''', address, now, body.current_chat)
        was_online = prev is not None and (now - prev) < ONLINE_TIMEOUT
        if not was_online:
            # Оповещаем только при переходе offline -> online, а не на каждый heartbeat.
            from routes.ws import manager
            task = asyncio.create_task(manager.broadcast_status_update(address, 'online'))
            _background_tasks.add(task)
            task.add_done_callback(_background_tasks.discard)
        return {'status': 'ok'}
    except Exception as e:
        logger.error(f"Heartbeat error: {e}")
        raise HTTPException(500, 'Internal error')

@router.get('/get_status/{address_param}')
async def get_status(address_param: str, address: str = Depends(require_auth)):
    try:
        async with get_db_cursor() as conn:
            row = await conn.fetchrow(
                'SELECT last_seen, status FROM user_status WHERE address = $1',
                address_param
            )
        if not row:
            return {'address': address_param, 'status': 'offline', 'last_seen': None}
        last_seen = row[0]
        is_online = (time.time() - last_seen) < ONLINE_TIMEOUT
        return {
            'address': address_param,
            'status': 'online' if is_online else 'offline',
            'last_seen': last_seen,
        }
    except Exception as e:
        logger.error(f"Get status error: {e}")
        raise HTTPException(500, 'Internal error')


@router.post('/get_many_statuses')
async def get_many_statuses(body: ManyStatusesRequest, request: Request, address: str = Depends(require_auth)):
    if not body.addresses:
        return {'statuses': {}}
    try:
        placeholders = ','.join(f'${i+1}' for i in range(len(body.addresses)))
        async with get_db_cursor() as conn:
            rows = await conn.fetch(f'''
                SELECT address, last_seen, status
                FROM user_status
                WHERE address IN ({placeholders})
            ''', *body.addresses)
        now = time.time()
        result = {}
        for row in rows:
            is_online = (now - row[1]) < ONLINE_TIMEOUT
            result[row[0]] = {
                'status': 'online' if is_online else 'offline',
                'last_seen': row[1],
            }
        for addr in body.addresses:
            if addr not in result:
                result[addr] = {'status': 'offline', 'last_seen': None}
        return {'statuses': result}
    except Exception as e:
        logger.error(f"Get many statuses error: {e}")
        raise HTTPException(500, 'Internal error')
# routes/push.py

import ipaddress
import json
import logging
import hashlib
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, HTTPException, Request

from dependencies import make_rate_limit_dep, require_auth
from database import get_db_cursor
from config import VAPID_PUBLIC_KEY
from setup import api_limiter

logger = logging.getLogger(__name__)
router = APIRouter(prefix='/push', tags=['push'])


def _endpoint_hash(subscription: dict) -> str:
    """Хеш endpoint'а – стабильный идентификатор подписки (iOS меняет ключи, но endpoint остаётся)."""
    endpoint = subscription.get('endpoint', '')
    return hashlib.sha256(endpoint.encode()).hexdigest()


def _validate_endpoint(endpoint) -> str:
    """Проверяет, что push-endpoint — публичный https URL разумной длины."""
    if not isinstance(endpoint, str) or not endpoint:
        raise HTTPException(400, 'Missing endpoint')
    endpoint = endpoint.strip()
    if len(endpoint) > 2048 or any(ord(c) < 33 or ord(c) > 126 for c in endpoint):
        raise HTTPException(400, 'Invalid endpoint')
    parsed = urlparse(endpoint)
    if parsed.scheme != 'https' or not parsed.hostname:
        raise HTTPException(400, 'Endpoint must be an https URL')
    host = parsed.hostname.lower().rstrip('.')
    if host in ('localhost', '127.0.0.1', '::1') or host.endswith('.local'):
        raise HTTPException(400, 'Invalid endpoint host')
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        ip = None
    if ip is not None and (ip.is_private or ip.is_loopback or ip.is_link_local
                           or ip.is_reserved or ip.is_multicast or ip.is_unspecified):
        raise HTTPException(400, 'Invalid endpoint host')
    return endpoint


def _validate_subscription(sub) -> dict:
    if not isinstance(sub, dict) or not sub:
        raise HTTPException(400, 'Invalid subscription')
    endpoint = _validate_endpoint(sub.get('endpoint'))
    keys = sub.get('keys')
    if keys is not None:
        if not isinstance(keys, dict):
            raise HTTPException(400, 'Invalid subscription keys')
        for key_name in ('p256dh', 'auth'):
            val = keys.get(key_name)
            if val is not None and (not isinstance(val, str) or len(val) > 512):
                raise HTTPException(400, 'Invalid subscription keys')
    try:
        sub_json = json.dumps(sub)
    except (TypeError, ValueError):
        raise HTTPException(400, 'Invalid subscription')
    if len(sub_json) > 8192:
        raise HTTPException(400, 'Subscription too large')
    normalized = dict(sub)
    normalized['endpoint'] = endpoint
    return normalized


@router.get('/vapid-public-key')
async def get_vapid_public_key():
    """Возвращает публичный VAPID-ключ для подписки на клиенте."""
    return {'publicKey': VAPID_PUBLIC_KEY}


@router.post('/subscribe',
             dependencies=[Depends(make_rate_limit_dep(api_limiter, limit=60))])
async def subscribe(request: Request, address: str = Depends(require_auth)):
    """Сохраняет или обновляет push-подписку (UPSERT по user_address + endpoint_hash)."""
    try:
        try:
            sub = await request.json()
        except Exception:
            raise HTTPException(400, 'Invalid JSON')
        sub = _validate_subscription(sub)

        endpoint_hash = _endpoint_hash(sub)
        sub_json = json.dumps(sub)

        async with get_db_cursor() as conn:
            await conn.execute("""
                INSERT INTO push_subscriptions (user_address, subscription, endpoint_hash, created_at)
                VALUES ($1, $2, $3, extract(epoch from now()))
                ON CONFLICT (user_address, endpoint_hash)
                DO UPDATE SET
                    subscription = EXCLUDED.subscription,
                    created_at = extract(epoch from now())
            """, address, sub_json, endpoint_hash)

        logger.info(f"Push subscription saved for {address[:16]}")
        return {'status': 'ok'}

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Subscribe error: {e}")
        raise HTTPException(500, 'Failed to save subscription')


@router.post('/unsubscribe',
             dependencies=[Depends(make_rate_limit_dep(api_limiter, limit=60))])
async def unsubscribe(request: Request, address: str = Depends(require_auth)):
    """Удаляет подписку пользователя."""
    try:
        try:
            sub = await request.json()
        except Exception:
            raise HTTPException(400, 'Invalid JSON')
        if not isinstance(sub, dict):
            raise HTTPException(400, 'Invalid subscription')
        endpoint = _validate_endpoint(sub.get('endpoint'))
        endpoint_hash = hashlib.sha256(endpoint.encode()).hexdigest()

        async with get_db_cursor() as conn:
            await conn.execute("""
                DELETE FROM push_subscriptions
                WHERE user_address = $1 AND endpoint_hash = $2
            """, address, endpoint_hash)

        return {'status': 'ok'}

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Unsubscribe error: {e}")
        raise HTTPException(500, 'Failed')


@router.post('/renew',
             dependencies=[Depends(make_rate_limit_dep(api_limiter, limit=30))])
async def renew_subscription(request: Request):
    """
    Обновление push-подписки из Service Worker (без require_auth,
    т.к. сессия может быть истекшей). Авторизация через старый endpoint.
    """
    try:
        try:
            body = await request.json()
        except Exception:
            raise HTTPException(400, 'Invalid JSON')
        if not isinstance(body, dict):
            raise HTTPException(400, 'Invalid request')
        old_endpoint = body.get('old_endpoint')
        new_subscription = body.get('subscription')

        if not old_endpoint or not new_subscription:
            raise HTTPException(400, 'Missing old_endpoint or subscription')
        old_endpoint = _validate_endpoint(old_endpoint)
        new_subscription = _validate_subscription(new_subscription)

        old_hash = hashlib.sha256(old_endpoint.encode()).hexdigest()

        async with get_db_cursor() as conn:
            # Находим пользователя по старому endpoint (блокируем строки на время замены)
            row = await conn.fetchrow(
                "SELECT user_address FROM push_subscriptions WHERE endpoint_hash = $1 FOR UPDATE",
                old_hash
            )

            if not row:
                logger.warning(f"Push renew: old endpoint not found")
                raise HTTPException(404, 'Old subscription not found')

            user_address = row['user_address']
            new_hash = _endpoint_hash(new_subscription)
            sub_json = json.dumps(new_subscription)

            # Удаляем старую, вставляем новую
            await conn.execute(
                "DELETE FROM push_subscriptions WHERE endpoint_hash = $1",
                old_hash
            )
            await conn.execute("""
                INSERT INTO push_subscriptions (user_address, subscription, endpoint_hash, created_at)
                VALUES ($1, $2, $3, extract(epoch from now()))
                ON CONFLICT (user_address, endpoint_hash)
                DO UPDATE SET subscription = EXCLUDED.subscription, created_at = EXCLUDED.created_at
            """, user_address, sub_json, new_hash)

        logger.info(f"Push subscription renewed for {user_address[:16]}")
        return {'status': 'ok'}

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Renew error: {e}")
        raise HTTPException(500, 'Failed')
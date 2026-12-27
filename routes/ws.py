"""
routes/ws.py — WebSocket менеджер для реального времени
(включая сигнализацию для WebRTC голосовых/видео звонков)
"""
import asyncio
import json
import logging
import re
import time
import traceback
from typing import Dict, Optional
from urllib.parse import urlparse

from fastapi import WebSocket, WebSocketDisconnect, APIRouter, Query
from starlette.websockets import WebSocketState

from database import get_db_cursor
from services.notifier import message_notifier
from setup import load_public_key_from_b64
from cache import get_cached_public_key, get_pubkey_cache_version
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature

from services.push import send_push

logger = logging.getLogger(__name__)
router = APIRouter(tags=['websocket'])

# Сильные ссылки на фоновые задачи (иначе event loop может собрать их до завершения).
_background_tasks = set()


# Таймаут отправки: зависший клиент (например, телефон в фоне) не должен
# останавливать обработку сообщений и сигналов звонков для других пользователей
SEND_TIMEOUT = 5

_MAX_WS_MESSAGE_BYTES = 65536
_MAX_WS_MESSAGES_PER_MINUTE = 600
_MAX_CALLS = 1000
_MAX_ICE_CANDIDATES = 100
_MAX_SDP_LENGTH = 32768

_ADDRESS_RE = re.compile(r'^[0-9a-f]{64}$')
_SIGNATURE_RE = re.compile(r'^[0-9a-fA-F]{128}$')
_NONCE_RE = re.compile(r'^[\x21-\x7e]{1,128}$')
_CALL_ID_RE = re.compile(r'^[A-Za-z0-9_.:-]{1,64}$')

# Одноразовые/недавно использованные nonce не храним: подключение дополнительно
# привязано к HTTP-сессии (cookie), а подпись проверяется по ключу из БД.


async def _safe_send(ws, message: dict) -> bool:
    try:
        await asyncio.wait_for(ws.send_json(message), timeout=SEND_TIMEOUT)
        return True
    except Exception:
        return False


def _valid_call_id(value) -> bool:
    return isinstance(value, str) and bool(_CALL_ID_RE.fullmatch(value))


def _valid_target(value) -> bool:
    return isinstance(value, str) and bool(_ADDRESS_RE.fullmatch(value))


def _valid_sdp(value) -> bool:
    """SDP приходит как строка или как RTCSessionDescription ({type, sdp})."""
    if isinstance(value, str):
        return 0 < len(value) <= _MAX_SDP_LENGTH
    if isinstance(value, dict):
        sdp = value.get('sdp')
        if not isinstance(sdp, str) or not sdp or len(sdp) > _MAX_SDP_LENGTH:
            return False
        sdp_type = value.get('type')
        return sdp_type is None or isinstance(sdp_type, str)
    return False


class ConnectionManager:
    def __init__(self):
        self.active_connections: Dict[str, WebSocket] = {}
        self._conn_lock = asyncio.Lock()
        self._calls_lock = asyncio.Lock()
        self.calls: Dict[str, Dict] = {}
        self._cleanup_task: Optional[asyncio.Task] = None
        # ИЗМЕНЕНО: НЕ запускаем фоновый task здесь.
        # Конструктор вызывается на уровне модуля (см. `manager = ConnectionManager()`
        # в конце файла), то есть ДО того, как uvicorn создаст event loop.
        # asyncio.create_task() в этот момент падает с RuntimeError:
        # "no running event loop". Запуск cleanup перенесён в FastAPI lifespan
        # (см. main.py) — там loop гарантированно живой.

    def start_cleanup_task(self) -> None:
        """Синхронный запуск фонового cleanup. Вызывать ТОЛЬКО из живого
        event loop (например, из FastAPI lifespan). Идемпотентно: повторный
        вызов, когда task уже работает, ничего не делает."""
        if self._cleanup_task is None or self._cleanup_task.done():
            self._cleanup_task = asyncio.create_task(self._cleanup_old_calls())
            logger.info("ConnectionManager: cleanup task started")

    async def stop_cleanup_task(self) -> None:
        """Аккуратно останавливает cleanup. Вызывать при shutdown приложения."""
        if self._cleanup_task is not None and not self._cleanup_task.done():
            self._cleanup_task.cancel()
            try:
                await self._cleanup_task
            except asyncio.CancelledError:
                pass
        self._cleanup_task = None
        logger.info("ConnectionManager: cleanup task stopped")

    async def connect(self, user_id: str, websocket: WebSocket):
        await websocket.accept()
        previous = None
        async with self._conn_lock:
            previous = self.active_connections.get(user_id)
            self.active_connections[user_id] = websocket
        if previous is not None and previous is not websocket:
            # Новое подключение заменяет старое; старое закрываем, чтобы не
            # оставалось «призрачных» сокетов, но его finally не удалит новый.
            try:
                await previous.close(code=1000)
            except Exception:
                pass
        logger.info(f"User {user_id[:16]} connected via WebSocket")

    async def disconnect(self, user_id: str, websocket: Optional[WebSocket] = None):
        async with self._conn_lock:
            current = self.active_connections.get(user_id)
            if websocket is None or current is websocket:
                self.active_connections.pop(user_id, None)
        logger.info(f"User {user_id[:16]} disconnected")

    async def send_personal_message(self, user_id: str, message: dict) -> bool:
        async with self._conn_lock:
            ws = self.active_connections.get(user_id)
        if ws:
            if ws.client_state == WebSocketState.DISCONNECTED:
                await self.disconnect(user_id, ws)
                return False
            if await _safe_send(ws, message):
                return True
            logger.error(f"Failed to send to {user_id} (timeout or error)")
            await self.disconnect(user_id, ws)
        return False

    async def broadcast(self, message: dict, exclude: str = None):
        async with self._conn_lock:
            connections = list(self.active_connections.items())

        targets = []
        for user_id, ws in connections:
            if user_id == exclude:
                continue
            if ws.client_state == WebSocketState.DISCONNECTED:
                await self.disconnect(user_id, ws)
                continue
            targets.append((user_id, ws))
        # параллельно и с таймаутом: один медленный клиент не задерживает остальных
        results = await asyncio.gather(*(_safe_send(ws, message) for _, ws in targets))
        for (user_id, ws), ok in zip(targets, results):
            if not ok:
                logger.error(f"Broadcast to {user_id} failed (timeout or error)")
                await self.disconnect(user_id, ws)

    async def broadcast_status_update(self, address: str, status: str):
        await self.broadcast({
            'type': 'status_update',
            'address': address,
            'status': status
        })

    async def get_stats(self):
        async with self._conn_lock:
            return {
                'active_connections': len(self.active_connections),
            }

    async def _cleanup_old_calls(self):
        """Фоновая очистка просроченных звонков.
        ИЗМЕНЕНО: обёрнуто в try/except, чтобы неожиданное исключение
        внутри цикла не убивало task молча."""
        while True:
            try:
                await asyncio.sleep(30)
                now = time.time()
                expired = []
                async with self._calls_lock:
                    for call_id, info in self.calls.items():
                        if now - info.get('created_at', 0) > 60:
                            expired.append(call_id)
                    for call_id in expired:
                        del self.calls[call_id]
                        logger.info(f"Removed expired call {call_id}")
            except asyncio.CancelledError:
                raise  # штатная остановка — пробрасываем
            except Exception as e:
                logger.error(f"cleanup_old_calls error: {e}\n{traceback.format_exc()}")
                await asyncio.sleep(5)  # короткая пауза перед следующей итерацией


manager = ConnectionManager()


async def authenticate_websocket(websocket: WebSocket, address: str, signature: str, nonce: str) -> Optional[str]:
    logger.info(f"🔐 WS auth: address={address[:16]}..., nonce={nonce[:16]}..., sig_len={len(signature)}")

    if not address or not signature or not nonce:
        logger.warning("❌ Missing address, signature or nonce")
        return None
    if not _valid_target(address):
        logger.warning("❌ Invalid address format")
        return None
    if not _SIGNATURE_RE.fullmatch(signature):
        logger.warning("❌ Invalid signature format")
        return None
    if not _NONCE_RE.fullmatch(nonce):
        logger.warning("❌ Invalid nonce format")
        return None

    try:
        cache_version = await get_pubkey_cache_version()
        pubkey, verified = await get_cached_public_key(address, cache_version=cache_version)

        if not pubkey:
            logger.warning(f"❌ Public key not found for {address[:16]}")
            return None
        logger.info(f"✅ Public key found, verified={verified}")

        raw_sig = bytes.fromhex(signature)
        if len(raw_sig) != 64:
            logger.warning(f"❌ Invalid signature length: {len(raw_sig)} (expected 64)")
            return None
        r = int.from_bytes(raw_sig[:32], 'big')
        s = int.from_bytes(raw_sig[32:], 'big')
        der_sig = encode_dss_signature(r, s)

        pubkey_obj = load_public_key_from_b64(pubkey)
        pubkey_obj.verify(der_sig, nonce.encode(), ec.ECDSA(hashes.SHA256()))
        logger.info(f"✅ WebSocket auth SUCCESS for {address[:16]}")
        return address

    except ValueError as e:
        logger.error(f"❌ WebSocket auth ValueError: {e}\n{traceback.format_exc()}")
    except Exception as e:
        logger.error(f"❌ WebSocket auth FAILED: {e}\n{traceback.format_exc()}")
    return None


def _origin_allowed(websocket: WebSocket) -> bool:
    """Защита от cross-site WebSocket hijacking: Origin должен совпадать с Host."""
    origin = websocket.headers.get('origin')
    if not origin:
        return True
    host = (websocket.headers.get('host') or '').strip().lower()
    try:
        parsed = urlparse(origin)
    except Exception:
        return False
    if parsed.scheme not in ('http', 'https') or not parsed.netloc:
        return False
    return parsed.netloc.lower() == host


@router.websocket("/ws")
async def websocket_endpoint(
    websocket: WebSocket,
    address: str = Query(...),
    signature: str = Query(...),
    nonce: str = Query(...)
):
    if not _origin_allowed(websocket):
        await websocket.close(code=1008, reason="Unauthorized")
        return

    user_id = await authenticate_websocket(websocket, address, signature, nonce)
    if not user_id:
        await websocket.close(code=1008, reason="Unauthorized")
        return

    # WebSocket-соединение привязано к авторизованной HTTP-сессии пользователя:
    # без cookie сессии одного лишь перехваченного query-URL (address+signature)
    # недостаточно для подключения.
    try:
        session_address = websocket.session.get('address')
    except Exception:
        session_address = None
    if session_address != user_id:
        await websocket.close(code=1008, reason="Unauthorized")
        return

    await manager.connect(user_id, websocket)

    try:
        # ========== ОТПРАВКА ПРОПУЩЕННЫХ СООБЩЕНИЙ ==========
        try:
            missed_rows = await message_notifier.get_offline_message_rows(user_id)
            delivered_ids = []
            for row in missed_rows:
                payload = row.get('payload')
                if payload is None:
                    deliverable = None
                else:
                    deliverable = payload
                if deliverable is not None:
                    try:
                        await websocket.send_json(deliverable)
                    except Exception as e:
                        logger.error(f"Failed to send missed message: {e}")
                        break
                delivered_ids.append(row['id'])
            # Удаляем только реально доставленные строки; при обрыве остаток
            # очереди будет отправлен при следующем подключении.
            await message_notifier.delete_offline_messages(user_id, delivered_ids)
        except Exception as e:
            logger.error(f"Failed to fetch missed messages: {e}")

        msg_timestamps = []

        # ========== ОСНОВНОЙ ЦИКЛ ОБРАБОТКИ СООБЩЕНИЙ ==========
        while True:
            try:
                raw = await websocket.receive_text()
            except WebSocketDisconnect:
                logger.info(f"WebSocketDisconnect for {user_id[:16]}")
                break
            except RuntimeError as e:
                logger.info(f"RuntimeError while receiving: {e}")
                break
            except Exception as e:
                logger.error(f"Unexpected error while receiving: {e}\n{traceback.format_exc()}")
                break

            if raw is None:
                continue
            if len(raw) > _MAX_WS_MESSAGE_BYTES:
                logger.warning(f"WS message too large from {user_id[:8]}: {len(raw)}")
                await websocket.close(code=1009, reason="Message too large")
                break

            now = time.time()
            msg_timestamps = [t for t in msg_timestamps if now - t < 60]
            if len(msg_timestamps) >= _MAX_WS_MESSAGES_PER_MINUTE:
                logger.warning(f"WS rate limit exceeded for {user_id[:8]}")
                await websocket.close(code=1008, reason="Rate limit exceeded")
                break
            msg_timestamps.append(now)

            try:
                data = json.loads(raw)
            except (json.JSONDecodeError, TypeError):
                continue
            if not isinstance(data, dict):
                continue

            msg_type = data.get('type')

            if msg_type == 'ping':
                try:
                    await websocket.send_json({'type': 'pong'})
                except Exception as e:
                    logger.error(f"Failed to send pong: {e}")

            elif msg_type == 'mark_read':
                message_id = data.get('message_id')
                if isinstance(message_id, int) and not isinstance(message_id, bool) and message_id > 0:
                    try:
                        async with get_db_cursor() as conn:
                            await conn.execute("""
                                UPDATE transactions SET status = 'read', read_at = $1
                                WHERE id = $2 AND recipient = $3
                            """, time.time(), message_id, user_id)
                    except Exception as e:
                        logger.error(f"Failed to mark read: {e}")

            # ---------- Обработка звонков (WebRTC) ----------
            elif msg_type == 'call_offer':
                target = data.get('target')
                call_id = data.get('call_id')
                sdp = data.get('sdp')
                is_restart = bool(data.get('is_restart'))
                is_video = bool(data.get('video'))

                if not _valid_target(target) or target == user_id or not _valid_call_id(call_id):
                    continue
                if not _valid_sdp(sdp):
                    continue

                from_name = data.get('from_name')
                if from_name is not None and not isinstance(from_name, str):
                    from_name = None
                if from_name:
                    from_name = from_name.strip()[:100] or None
                if not from_name:
                    try:
                        async with get_db_cursor() as conn:
                            row = await conn.fetchrow(
                                "SELECT contact_name FROM contacts WHERE user_address = $1 AND contact_address = $2",
                                target, user_id
                            )
                            if row and row['contact_name']:
                                from_name = row['contact_name']
                    except Exception:
                        pass
                if not from_name:
                    from_name = user_id[:10]

                allowed = True
                async with manager._calls_lock:
                    existing = manager.calls.get(call_id)
                    if existing:
                        # Чужой/существующий call_id перехватить или переназначить нельзя.
                        if existing.get('from') != user_id or existing.get('to') != target:
                            allowed = False
                    if allowed:
                        if len(manager.calls) >= _MAX_CALLS and existing is None:
                            oldest = min(manager.calls.items(),
                                         key=lambda kv: kv[1].get('created_at', 0))[0]
                            manager.calls.pop(oldest, None)
                        if is_restart and existing:
                            existing['offer_sdp'] = sdp
                            existing['state'] = 'offer_sent'
                            existing['updated_at'] = time.time()
                            # keep ice_candidates for late joiners but reset so stale ones don't pile up
                            existing['ice_candidates'] = []
                        else:
                            manager.calls[call_id] = {
                                'from': user_id,
                                'to': target,
                                'state': 'offer_sent',
                                'created_at': time.time(),
                                'offer_sdp': sdp,
                                'from_name': from_name,
                                'ice_candidates': [],
                                'video': is_video
                            }
                if not allowed:
                    logger.warning(f"call_offer rejected for {call_id} (owner mismatch)")
                    continue

                delivered = await manager.send_personal_message(target, {
                    'type': 'incoming_call',
                    'call_id': call_id,
                    'from': user_id,
                    'sdp': sdp,
                    'from_name': from_name,
                    'is_restart': is_restart,
                    'video': is_video
                })
                if not delivered:
                    # Адресат не в сети: клиент не сможет записать пропущенный звонок сам,
                    # поэтому фиксируем его на сервере
                    try:
                        async with get_db_cursor() as conn:
                            await conn.execute(
                                "INSERT INTO call_logs (user_address, contact_address, contact_name, "
                                "direction, status, duration, timestamp) "
                                "VALUES ($1, $2, $3, 'incoming', 'missed', 0, $4)",
                                target, user_id, from_name, int(time.time()))
                    except Exception as e:
                        logger.error(f"Failed to log missed call for offline {target[:8]}: {e}")
                # Push в фоне: иначе медленная или неудачная отправка задерживает
                # обработку сообщений самого звонящего
                async def _notify_callee(target=target, user_id=user_id, from_name=from_name, call_id=call_id):
                    try:
                        await send_push(
                            user_address=target,
                            title="Входящий звонок",
                            body=f"{from_name} звонит вам",
                            push_type="incoming_call",
                            call_id=call_id,
                            from_name=from_name,
                            from_address=user_id
                        )
                        logger.info(f"Call offer {call_id}: push sent to {target[:16]}")
                    except Exception as e:
                        logger.error(f"Push failed: {e}")
                task = asyncio.create_task(_notify_callee())
                _background_tasks.add(task)
                task.add_done_callback(_background_tasks.discard)

            elif msg_type == 'get_call':
                call_id = data.get('call_id')
                if not _valid_call_id(call_id):
                    continue
                call_info = None
                async with manager._calls_lock:
                    info = manager.calls.get(call_id)
                    if info and user_id in (info.get('from'), info.get('to')):
                        call_info = dict(info)
                if call_info and call_info.get('offer_sdp'):
                    try:
                        await websocket.send_json({
                            'type': 'incoming_call',
                            'call_id': call_id,
                            'from': call_info['from'],
                            'sdp': call_info['offer_sdp'],
                            'from_name': call_info.get('from_name', call_info['from'][:10]),
                            'candidates': call_info.get('ice_candidates', []),
                            'video': bool(call_info.get('video', False))
                        })
                    except Exception as e:
                        logger.error(f"Failed to send get_call response: {e}")
                else:
                    try:
                        await websocket.send_json({'type': 'call_not_found', 'call_id': call_id})
                    except Exception as e:
                        logger.error(f"Failed to send call_not_found: {e}")

            elif msg_type == 'call_answer':
                target = data.get('target')
                call_id = data.get('call_id')
                sdp = data.get('sdp')
                if not _valid_target(target) or not _valid_call_id(call_id):
                    continue
                if sdp is not None and not _valid_sdp(sdp):
                    continue
                allowed = False
                async with manager._calls_lock:
                    call_info = manager.calls.get(call_id)
                    if call_info:
                        # Only the callee should answer; ignore mismatched sender/target
                        if call_info.get('to') == user_id and call_info.get('from') == target:
                            call_info['state'] = 'answered'
                            allowed = True
                        else:
                            logger.warning(f"call_answer mismatch for {call_id}: sender={user_id[:8]} target={target[:8]}")
                if not allowed:
                    continue
                await manager.send_personal_message(target, {
                    'type': 'call_answer',
                    'call_id': call_id,
                    'from': user_id,
                    'sdp': sdp
                })
                logger.debug(f"Call answer {call_id} from {user_id[:8]} to {target[:8]}")

            elif msg_type == 'call_ice':
                target = data.get('target')
                call_id = data.get('call_id')
                candidate = data.get('candidate')
                if not _valid_target(target) or not _valid_call_id(call_id) or candidate is None:
                    continue
                try:
                    cand_size = len(json.dumps(candidate))
                except (TypeError, ValueError):
                    continue
                if cand_size > 4096:
                    continue
                allowed = False
                async with manager._calls_lock:
                    call_info = manager.calls.get(call_id)
                    if call_info:
                        participants = {call_info.get('from'), call_info.get('to')}
                        if user_id in participants and target in participants and target != user_id:
                            ice = call_info.setdefault('ice_candidates', [])
                            if len(ice) < _MAX_ICE_CANDIDATES:
                                ice.append(candidate)
                            allowed = True
                        else:
                            logger.warning(f"call_ice mismatch for {call_id}")
                if not allowed:
                    continue

                await manager.send_personal_message(target, {
                    'type': 'call_ice',
                    'call_id': call_id,
                    'from': user_id,
                    'candidate': candidate
                })

            elif msg_type == 'call_hangup':
                target = data.get('target')
                call_id = data.get('call_id')
                if not _valid_call_id(call_id):
                    continue
                if target is not None and not _valid_target(target):
                    continue
                forward = False
                async with manager._calls_lock:
                    call_info = manager.calls.get(call_id)
                    if call_info:
                        participants = {call_info.get('from'), call_info.get('to')}
                        if user_id in participants and (not target or target in participants) and target != user_id:
                            manager.calls.pop(call_id, None)
                            forward = bool(target)
                        else:
                            logger.warning(f"call_hangup mismatch for {call_id}")
                if forward:
                    await manager.send_personal_message(target, {
                        'type': 'call_hangup',
                        'call_id': call_id,
                        'from': user_id
                    })
                    logger.debug(f"Call hangup {call_id} from {user_id[:8]} to {target[:8]}")

            elif msg_type == 'call_reject':
                target = data.get('target')
                call_id = data.get('call_id')
                reason = data.get('reason') or 'rejected'
                if not isinstance(reason, str) or len(reason) > 64:
                    reason = 'rejected'
                if not _valid_call_id(call_id):
                    continue
                if target is not None and not _valid_target(target):
                    continue
                forward = False
                async with manager._calls_lock:
                    call_info = manager.calls.get(call_id)
                    if call_info:
                        participants = {call_info.get('from'), call_info.get('to')}
                        if user_id in participants and (not target or target in participants) and target != user_id:
                            manager.calls.pop(call_id, None)
                            forward = bool(target)
                        else:
                            logger.warning(f"call_reject mismatch for {call_id}")
                if forward:
                    await manager.send_personal_message(target, {
                        'type': 'call_reject',
                        'call_id': call_id,
                        'from': user_id,
                        'reason': reason
                    })
                    logger.debug(f"Call reject {call_id} from {user_id[:8]} to {target[:8]} reason={reason}")

    except WebSocketDisconnect:
        logger.info(f"WebSocket disconnected for {user_id[:16]}")
    except Exception as e:
        logger.error(f"Unexpected error in websocket loop: {e}\n{traceback.format_exc()}")
    finally:
        await manager.disconnect(user_id, websocket)

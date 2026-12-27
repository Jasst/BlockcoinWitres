"""
routes/messages.py — Отправка сообщений (Long Polling удалён, используется WebSocket)
"""
import json
import logging
import re
import time
from typing import Optional
import asyncio
from fastapi import APIRouter, Depends, HTTPException, Query, Request

from cache import (
    get_contact_cache_version, get_contact_name_cached,
    get_groups_cache_version, get_user_groups_cached,
)
from config import MESSAGE_FEE, COIN, COIN_NAME, STAKING_FEE_POOL_ADDRESS, ENABLE_STAKING
from dependencies import require_auth, make_rate_limit_dep
from models import (SendMessageRequest, MarkReadRequest, MessageStatusesRequest,
                    HideConversationRequest, ClearConversationRequest, DeleteMessageRequest,
                    EditMessageRequest)
from services.messaging import get_conversations_list_cached, invalidate_conversations_cache
import services.wallet
from setup import message_limiter
from services.notifier import message_notifier

_ADDRESS_RE = re.compile(r'^[0-9a-f]{64}$')
_GROUP_ID_RE = re.compile(r'^[0-9a-f]{32}$')


def _normalize_chat_id(value: str) -> str:
    value = (value or '').strip()
    if value.startswith('group:'):
        gid = value.split(':', 1)[1].lower()
        if not _GROUP_ID_RE.fullmatch(gid):
            raise HTTPException(400, 'Invalid group id')
        return 'group:' + gid
    value = value.lower()
    if not _ADDRESS_RE.fullmatch(value):
        raise HTTPException(400, 'Invalid chat_with')
    return value

logger = logging.getLogger(__name__)
router = APIRouter(tags=['messages'])


def _parse_metadata(raw) -> dict:
    try:
        meta = json.loads(raw) if raw else {}
        return meta if isinstance(meta, dict) else {}
    except (TypeError, ValueError):
        return {}


def _clean_cipher(value) -> dict:
    if not isinstance(value, dict):
        raise HTTPException(400, 'Invalid encrypted payload')
    ciphertext = value.get('ciphertext')
    iv = value.get('iv')
    if not isinstance(ciphertext, str) or not isinstance(iv, str) or not ciphertext or not iv:
        raise HTTPException(400, 'Invalid encrypted payload')
    if len(ciphertext) > 200000 or len(iv) > 256:
        raise HTTPException(400, 'Invalid encrypted payload')
    return {'ciphertext': ciphertext, 'iv': iv}


async def _attach_reply(conn, tx_id, reply_to_id, sender, recipient, group=False):
    """Сохраняет ссылку на сообщение-ответ, только если исходное сообщение
    принадлежит этой же беседе (иначе ссылку не сохраняем)."""
    if not reply_to_id or not tx_id:
        return None
    if group:
        row = await conn.fetchrow(
            'SELECT id FROM transactions WHERE id = $1 AND recipient = $2',
            reply_to_id, recipient)
    else:
        row = await conn.fetchrow(
            'SELECT id FROM transactions WHERE id = $1 AND '
            '((sender = $2 AND recipient = $3) OR (sender = $3 AND recipient = $2))',
            reply_to_id, sender, recipient)
    if not row:
        return None
    await conn.execute('UPDATE transactions SET reply_to_id = $1 WHERE id = $2', reply_to_id, tx_id)
    return reply_to_id


@router.post('/send_message', status_code=201,
             dependencies=[Depends(make_rate_limit_dep(message_limiter, limit=30))])
async def send_message(body: SendMessageRequest, request: Request, address: str = Depends(require_auth)):
    blockchain = request.app.state.blockchain
    sender = address
    msg_type = body.message_type
    from database import get_db_cursor
    async with get_db_cursor() as conn:

        if MESSAGE_FEE > 0:

            # Атомарное списание комиссии
            row = await conn.fetchrow("""
                UPDATE wallets
                SET balance = balance - $1
                WHERE address = $2
                  AND balance >= $1
                RETURNING balance
            """, MESSAGE_FEE, sender)

            if not row:
                raise HTTPException(
                    402,
                    f'Insufficient balance for fee ({MESSAGE_FEE / COIN:.6f} {COIN_NAME})'
                )

            # Пополнение staking pool
            await conn.execute("""
                INSERT INTO wallets (address, balance)
                VALUES ($1, $2)
                ON CONFLICT(address)
                DO UPDATE
                SET balance = wallets.balance + EXCLUDED.balance
            """,
                               STAKING_FEE_POOL_ADDRESS,
                               MESSAGE_FEE
                               )

            # Лог комиссии
            await conn.execute("""
                INSERT INTO coin_transactions
                (
                    tx_type,
                    sender,
                    recipient,
                    amount,
                    timestamp,
                    note
                )
                VALUES ($1,$2,$3,$4,$5,$6)
            """,
                               'message_fee',
                               sender,
                               STAKING_FEE_POOL_ADDRESS,
                               MESSAGE_FEE,
                               time.time(),
                               'message fee'
                               )

            if ENABLE_STAKING and services.wallet.staking_manager:
                # Баланс пула уже пополнен выше; здесь только пересчёт acc_reward_per_stake,
                # иначе комиссия зачислялась бы в пул дважды.
                await services.wallet.staking_manager.add_to_fee_pool(
                    MESSAGE_FEE,
                    cursor=conn,
                    credit_pool=False
                )

        tx_id = None
        group = None
        message_obj = None
        reply_to = None
        pending_notify = []   # уведомления шлём ПОСЛЕ транзакции (не держим соединение БД)
        if msg_type == 'group':
            if not body.group_id:
                raise HTTPException(400, 'Missing group_id')
            if not body.encrypted_map:

                raise HTTPException(400, 'Missing encrypted_map')
            groups = await get_user_groups_cached(sender, cache_version=await get_groups_cache_version())
            group = next((g for g in groups if g['id'] == body.group_id), None)
            if not group or sender not in group['members']:

                raise HTTPException(403, 'Access denied')
            tx_id = await blockchain.new_transaction(
                conn, sender, f"group:{body.group_id}",
                json.dumps({'encrypted_map': body.encrypted_map}), None,
                sender_pubkey=body.sender_pubkey,
                metadata={'encryption': 'group-ecdh-v4', 'group_id': body.group_id}
            )
            reply_to = await _attach_reply(conn, tx_id, body.reply_to_id, sender,
                                           f"group:{body.group_id}", group=True)
            message_obj = {
                'id': tx_id, 'sender': sender, 'sender_name': None,
                'chatId': f"group:{body.group_id}", 'isGroup': True,
                'reply_to_id': reply_to,
                'recipient': f"group:{body.group_id}",
                'preview': '💬 Новое сообщение в группе',
                'timestamp': time.time(),
                'content': json.dumps({'encrypted_map': body.encrypted_map}),
                'image': None,
                'status': 'sent'
            }



            for member in group['members']:
                if member != sender:
                    pending_notify.append((member, message_obj))

            # Push-уведомления отправляет message_notifier.add_message (без дублей).
        else:
            recipient = body.recipient
            if not recipient:
                raise HTTPException(400, 'Missing recipient')
            if recipient.startswith('group:'):
                raise HTTPException(400, 'Use message_type=group for group messages')
            if sender == recipient:
                raise HTTPException(400, 'Cannot message yourself')
            if not body.payload or not isinstance(body.payload, dict):

                raise HTTPException(400, 'Missing encrypted payload')
            tx_id = await blockchain.new_transaction(
                conn, sender, recipient,
                json.dumps(body.payload), None,
                sender_pubkey=body.sender_pubkey,
                metadata={'encryption': 'hybrid-v2'}
            )
            reply_to = await _attach_reply(conn, tx_id, body.reply_to_id, sender, recipient)
            message_obj = {
                'id': tx_id, 'sender': sender, 'sender_name': None,
                'chatId': recipient, 'isGroup': False,
                'reply_to_id': reply_to,
                'recipient': recipient,
                'preview': '💬 Новое сообщение',
                'timestamp': time.time(),
                'content': json.dumps(body.payload),
                'image': None,
                'status': 'sent'
            }

            pending_notify.append((recipient, message_obj))

            # Push-уведомление отправляет message_notifier.add_message (без дублей).

    for _uid, _obj in pending_notify:
        await message_notifier.add_message(_uid, _obj)

    await invalidate_conversations_cache(sender)
    if msg_type == 'group' and body.group_id and group:
        for member in group['members']:
            await invalidate_conversations_cache(member)
    else:
        await invalidate_conversations_cache(body.recipient)

    return {'message': 'Sent', 'tx_id': tx_id, 'type': msg_type, 'fee': MESSAGE_FEE}

@router.get('/get_conversation')
async def get_conversation(
    request: Request,
    address: str = Depends(require_auth),
    with_:   str = Query(alias='with', default=None),
    last_message_id: Optional[int] = Query(default=None),
    limit:   int = Query(default=30),
    before_id: Optional[int] = Query(default=None),
):
    if not with_:
        raise HTTPException(400, 'Missing "with" parameter')
    chat_with = _normalize_chat_id(with_)
    limit = max(1, min(limit, 50))
    if last_message_id is not None and last_message_id <= 0:
        last_message_id = None
    if before_id is not None and before_id <= 0:
        before_id = None
    from database import get_db_cursor
    async with get_db_cursor() as conn:
        cut = await conn.fetchval(
            'SELECT cleared_at FROM hidden_conversations WHERE user_address = $1 AND chat_id = $2',
            address, chat_with)
        # cut - число из нашей БД (float), не пользовательский ввод
        cut_sql = f' AND timestamp > {float(cut)}' if cut else ''
        if chat_with.startswith('group:'):
            group_id = chat_with.split(':', 1)[1]
            groups = await get_user_groups_cached(address, cache_version=await get_groups_cache_version())
            if not any(g['id'] == group_id and address in g['members'] for g in groups):
                raise HTTPException(403, 'No access')
            query = ('SELECT id, sender, recipient, content, image, timestamp, metadata, status, reply_to_id '
                     'FROM transactions WHERE recipient = $1' + cut_sql)
            params = [chat_with]
            if last_message_id:
                params.append(last_message_id)
                query += f' AND id > ${len(params)}'
            if before_id:
                params.append(before_id)
                query += f' AND id < ${len(params)}'
            params.append(limit)
            query += f' ORDER BY timestamp DESC, id DESC LIMIT ${len(params)}'
            rows = await conn.fetch(query, *params)
        else:
            base_query = f"""
                SELECT id, sender, recipient, content, image, timestamp, metadata, status, reply_to_id
                FROM (
                    SELECT * FROM transactions WHERE sender = $1 AND recipient = $2{cut_sql}
                    UNION ALL
                    SELECT * FROM transactions WHERE sender = $3 AND recipient = $4{cut_sql}
                ) AS t
            """
            params = [address, chat_with, chat_with, address]
            conditions = []
            if last_message_id:
                params.append(last_message_id)
                conditions.append(f"id > ${len(params)}")
            if before_id:
                params.append(before_id)
                conditions.append(f"id < ${len(params)}")
            if conditions:
                base_query += " WHERE " + " AND ".join(conditions)
            params.append(limit)
            base_query += f" ORDER BY timestamp DESC, id DESC LIMIT ${len(params)}"
            rows = await conn.fetch(base_query, *params)

    # Обе ветки отдают страницу от новых к старым; клиенту нужен хронологический порядок.
    rows = list(reversed(rows))
    messages = []
    contact_version = await get_contact_cache_version()
    names_cache = {}

    async def _display_name(addr: str) -> str:
        if addr not in names_cache:
            names_cache[addr] = (await get_contact_name_cached(
                address, addr, cache_version=contact_version) or addr[:10] + '...')
        return names_cache[addr]

    for r in rows:
        meta = _parse_metadata(r[6])
        messages.append({
            'id':           r[0],
            'sender':       r[1],
            'recipient':    r[2],
            'content':      r[3],
            'image':        r[4],
            'sender_pubkey': None,
            'timestamp':    r[5],
            'metadata':     r[6],
            'status':       r[7] if len(r) > 7 else 'sent',
            'reply_to_id':  r[8] if len(r) > 8 else None,
            'edited':       bool(meta.get('edited')),
            'sender_name':  await _display_name(r[1]),
            'recipient_name': await _display_name(r[2]),
            'is_mine': (r[1] == address),
        })
    return {'messages': messages, 'chat_with': chat_with}


@router.get('/get_conversations')
async def get_conversations(address: str = Depends(require_auth)):
    conversations = await get_conversations_list_cached(address)
    state = {}
    try:
        from database import get_db_cursor
        async with get_db_cursor() as conn:
            rows = await conn.fetch(
                'SELECT chat_id, archived, cleared_at FROM hidden_conversations WHERE user_address = $1',
                address)
        state = {r['chat_id']: (bool(r['archived']), r['cleared_at']) for r in rows}
    except Exception as e:
        logger.warning(f'hidden_conversations lookup failed (non-critical): {e}')
    result = []
    for c in conversations:
        key = c.get('address') or c.get('chat_with')
        archived, cleared_at = state.get(key, (False, None))
        # удалённый чат скрыт, пока в нём нет сообщений новее момента удаления
        if cleared_at and (c.get('last_ts') or 0) <= cleared_at:
            continue
        result.append(dict(c, archived=archived))
    return {'conversations': result}


@router.post('/hide_conversation')
async def hide_conversation(body: HideConversationRequest, address: str = Depends(require_auth)):
    """Скрыть беседу из списка чатов (контекстное меню -> «Скрыть чат»)."""
    chat_with = body.chat_with.strip()
    if not chat_with:
        raise HTTPException(400, 'Missing chat_with')
    from database import get_db_cursor
    async with get_db_cursor() as conn:
        await conn.execute('''
            INSERT INTO hidden_conversations (user_address, chat_id, hidden_at, archived)
            VALUES ($1, $2, $3, TRUE)
            ON CONFLICT (user_address, chat_id) DO UPDATE SET archived = TRUE
        ''', address, chat_with, time.time())
    await invalidate_conversations_cache(address)
    return {'status': 'ok'}


@router.post('/unhide_conversation')
async def unhide_conversation(body: HideConversationRequest, address: str = Depends(require_auth)):
    """Показать ранее скрытую беседу."""
    chat_with = body.chat_with.strip()
    if not chat_with:
        raise HTTPException(400, 'Missing chat_with')
    from database import get_db_cursor
    async with get_db_cursor() as conn:
        await conn.execute(
            'UPDATE hidden_conversations SET archived = FALSE WHERE user_address = $1 AND chat_id = $2',
            address, chat_with)
    await invalidate_conversations_cache(address)
    return {'status': 'ok'}


@router.post('/delete_conversation')
async def delete_conversation(body: HideConversationRequest, address: str = Depends(require_auth)):
    """Удалить чат ТОЛЬКО у себя: вся история до этого момента скрывается для
    текущего пользователя. Собеседник и группа ничего не теряют.
    Чат снова появится в списке, когда придёт новое сообщение."""
    chat_with = body.chat_with.strip()
    if not chat_with:
        raise HTTPException(400, 'Missing chat_with')
    now = time.time()
    from database import get_db_cursor
    async with get_db_cursor() as conn:
        await conn.execute('''
            INSERT INTO hidden_conversations (user_address, chat_id, hidden_at, archived, cleared_at)
            VALUES ($1, $2, $3, FALSE, $3)
            ON CONFLICT (user_address, chat_id)
            DO UPDATE SET archived = FALSE, cleared_at = EXCLUDED.cleared_at
        ''', address, chat_with, now)
    await invalidate_conversations_cache(address)
    return {'status': 'ok'}


@router.post('/mark_conversation_read')
async def mark_conversation_read(body: MarkReadRequest, request: Request, address: str = Depends(require_auth)):
    chat_with = _normalize_chat_id(body.chat_with)
    if chat_with.startswith('group:'):
        group_id = chat_with.split(':', 1)[1]
        groups = await get_user_groups_cached(address, cache_version=await get_groups_cache_version())
        if not any(g['id'] == group_id and address in g['members'] for g in groups):
            raise HTTPException(403, 'No access')
    last_message_id = body.last_message_id
    from database import get_db_cursor
    async with get_db_cursor() as conn:
        if last_message_id is None:
            if chat_with.startswith('group:'):
                row = await conn.fetchrow('SELECT MAX(id) FROM transactions WHERE recipient = $1', chat_with)
            else:
                row = await conn.fetchrow('''
                    SELECT MAX(id) FROM transactions
                    WHERE (sender = $1 AND recipient = $2) OR (sender = $3 AND recipient = $4)
                ''', address, chat_with, chat_with, address)
            last_message_id = row[0] if row and row[0] else 0
        await conn.execute('''
            INSERT INTO read_status (user_address, chat_id, last_read_message_id, read_at)
            VALUES ($1, $2, $3, $4)
            ON CONFLICT(user_address, chat_id) DO UPDATE
            SET last_read_message_id = excluded.last_read_message_id,
                read_at = excluded.read_at
            WHERE excluded.last_read_message_id > read_status.last_read_message_id
        ''', address, chat_with, last_message_id, time.time())
    return {'status': 'ok', 'last_read': last_message_id}


@router.post('/message/{message_id}/delivered')
async def mark_delivered(message_id: int, request: Request, address: str = Depends(require_auth)):
    from database import get_db_cursor
    async with get_db_cursor() as conn:
        await conn.execute('''
            UPDATE transactions SET status = 'delivered'
            WHERE id = $1 AND recipient = $2 AND status = 'sent'
        ''', message_id, address)
    return {'status': 'ok'}


@router.post('/message/{message_id}/read')
async def mark_read(message_id: int, request: Request, address: str = Depends(require_auth)):
    from database import get_db_cursor
    async with get_db_cursor() as conn:
        await conn.execute('''
            UPDATE transactions SET status = 'read', read_at = $1
            WHERE id = $2 AND recipient = $3 AND status IN ('sent', 'delivered')
        ''', time.time(), message_id, address)
    return {'status': 'ok'}


@router.post('/message/statuses')
async def get_message_statuses(body: MessageStatusesRequest, request: Request, address: str = Depends(require_auth)):
    if not body.ids:
        return {}
    from database import get_db_cursor
    async with get_db_cursor() as conn:
        rows = await conn.fetch('''
            SELECT id, status FROM transactions
            WHERE id = ANY($1::bigint[])
              AND (
                    sender = $2 OR recipient = $2
                 OR (recipient LIKE 'group:%' AND recipient IN (
                        SELECT 'group:' || id FROM groups
                        WHERE members::jsonb @> to_jsonb($2::text)
                    ))
              )
        ''', body.ids, address)
    return {str(row[0]): row[1] for row in rows}


@router.get('/get_public_key/{addr}')
async def get_public_key(addr: str, address: str = Depends(require_auth)):
    addr = (addr or '').strip().lower()
    if not re.fullmatch(r'[0-9a-f]{64}', addr):
        raise HTTPException(404, 'Public key not found')
    from cache import get_cached_public_key, get_pubkey_cache_version, fetch_public_key_from_chain
    pubkey, verified = await get_cached_public_key(addr, cache_version=await get_pubkey_cache_version())
    if not pubkey:
        pubkey, verified = await fetch_public_key_from_chain(addr)
    if pubkey:
        return {'address': addr, 'public_key': pubkey, 'verified': verified}
    raise HTTPException(404, 'Public key not found')


@router.get('/search_messages')
async def search_messages(
    request: Request,
    q:       str = Query(default=''),
    address: str = Depends(require_auth),
):
    q = (q or '').strip()
    if len(q) < 2:
        raise HTTPException(400, 'Query too short')
    if len(q) > 100:
        raise HTTPException(400, 'Query too long')
    blockchain = request.app.state.blockchain
    results = await blockchain.search_messages(address, q)
    return {'results': results}


@router.post('/clear_conversation')
async def clear_conversation(body: ClearConversationRequest, request: Request, address: str = Depends(require_auth)):
    """Очищает историю диалога ТОЛЬКО у текущего пользователя (soft-clear).

    Сами сообщения не удаляются из БД: собеседник/группа ничего не теряют,
    а чат снова появится после нового сообщения.
    """
    chat_with = _normalize_chat_id(body.chat_with)
    now = time.time()
    from database import get_db_cursor
    async with get_db_cursor() as conn:
        if chat_with.startswith('group:'):
            group_id = chat_with.split(':', 1)[1]
            groups = await get_user_groups_cached(address, cache_version=await get_groups_cache_version())
            if not any(g['id'] == group_id and address in g['members'] for g in groups):
                raise HTTPException(403, 'No access')
        await conn.execute("""
            INSERT INTO hidden_conversations (user_address, chat_id, hidden_at, archived, cleared_at)
            VALUES ($1, $2, $3, FALSE, $3)
            ON CONFLICT (user_address, chat_id)
            DO UPDATE SET archived = FALSE, cleared_at = EXCLUDED.cleared_at
        """, address, chat_with, now)
    await invalidate_conversations_cache(address)
    return {'status': 'ok'}


@router.post('/delete_message')
async def delete_message(body: DeleteMessageRequest, request: Request, address: str = Depends(require_auth)):
    """Удаляет одно сообщение, если оно принадлежит текущему пользователю."""
    from database import get_db_cursor
    async with get_db_cursor() as conn:
        row = await conn.fetchrow('SELECT sender, recipient FROM transactions WHERE id = $1', body.message_id)
        if not row:
            raise HTTPException(404, 'Message not found')
        sender, recipient = row
        if sender != address:
            raise HTTPException(403, 'You can only delete your own messages')
        await conn.execute('DELETE FROM transactions WHERE id = $1', body.message_id)
    await invalidate_conversations_cache(address)
    notify_targets = [address]
    is_group = recipient.startswith('group:')
    if is_group:
        groups = await get_user_groups_cached(address, cache_version=await get_groups_cache_version())
        group_id = recipient.split(':', 1)[1]
        group = next((g for g in groups if g['id'] == group_id), None)
        if group:
            for member in group['members']:
                await invalidate_conversations_cache(member)
                notify_targets.append(member)
    else:
        await invalidate_conversations_cache(recipient)
        notify_targets.append(recipient)

    # Сообщаем участникам чата (и другим вкладкам автора), чтобы сообщение
    # исчезло сразу, без перезагрузки страницы.
    try:
        from routes.ws import manager
        ws_msg = {
            'type': 'message_deleted',
            'id': body.message_id,
            'sender': sender,
            'recipient': recipient,
            'isGroup': is_group,
        }
        for target in dict.fromkeys(notify_targets):
            await manager.send_personal_message(target, ws_msg)
    except Exception as e:
        logger.warning(f'delete_message ws notify failed: {e}')
    return {'status': 'ok'}


@router.post('/edit_message')
async def edit_message(body: EditMessageRequest, request: Request, address: str = Depends(require_auth)):
    """Редактирует текст своего сообщения, не раскрывая содержимое на сервере.
    Клиент присылает заново зашифрованные данные (payload для личного чата,
    encrypted_map для группы); сервер сохраняет вложения и метаданные."""
    from database import get_db_cursor
    group = None
    is_group = False
    notify_members = []
    async with get_db_cursor() as conn:
        row = await conn.fetchrow(
            'SELECT sender, recipient, content, metadata, timestamp, reply_to_id '
            'FROM transactions WHERE id = $1', body.message_id)
        if not row:
            raise HTTPException(404, 'Message not found')
        sender, recipient, old_content, old_metadata, timestamp, reply_to_id = row
        if sender != address:
            raise HTTPException(403, 'You can only edit your own messages')

        try:
            old_json = json.loads(old_content) if old_content else {}
        except (TypeError, ValueError):
            old_json = {}
        if not isinstance(old_json, dict):
            old_json = {}

        is_group = recipient.startswith('group:')
        if is_group:
            if not body.encrypted_map:
                raise HTTPException(400, 'Missing encrypted_map')
            group_id = recipient.split(':', 1)[1]
            groups = await get_user_groups_cached(address, cache_version=await get_groups_cache_version())
            group = next((g for g in groups if g['id'] == group_id), None)
            if not group or address not in group['members']:
                raise HTTPException(403, 'Access denied')
            allowed = set(group['members'])
            old_map = old_json.get('encrypted_map')
            if not isinstance(old_map, dict):
                old_map = {}
            merged_map = {}
            for member_addr, entry in body.encrypted_map.items():
                if member_addr not in allowed:
                    continue
                if not isinstance(entry, dict):
                    raise HTTPException(400, 'Invalid encrypted_map entry')
                old_entry = old_map.get(member_addr)
                if not isinstance(old_entry, dict):
                    old_entry = {}
                new_entry = {}
                for k in ('file_url', 'file_key', 'file_iv', 'file_type',
                          'self_file_key', 'self_file_iv'):
                    if k in old_entry:
                        new_entry[k] = old_entry[k]
                new_entry['text'] = _clean_cipher(entry.get('text'))
                if member_addr == address:
                    self_src = entry.get('self_text')
                    if self_src is None:
                        self_src = entry.get('text')
                    new_entry['self_text'] = _clean_cipher(self_src)
                elif entry.get('self_text') is not None:
                    new_entry['self_text'] = _clean_cipher(entry.get('self_text'))
                pub = entry.get('sender_pubkey') or old_entry.get('sender_pubkey')
                if isinstance(pub, str) and pub:
                    new_entry['sender_pubkey'] = pub
                merged_map[member_addr] = new_entry
            if not merged_map or address not in merged_map:
                raise HTTPException(400, 'Missing own entry in encrypted_map')
            new_json = dict(old_json)
            new_json['encrypted_map'] = merged_map
            notify_members = [m for m in group['members'] if m != address]
        else:
            if not body.payload:
                raise HTTPException(400, 'Missing encrypted payload')
            new_payload = {}
            for k in ('file_url', 'file_key', 'file_iv', 'file_type',
                      'self_file_key', 'self_file_iv'):
                if k in old_json:
                    new_payload[k] = old_json[k]
            new_payload['text'] = _clean_cipher(body.payload.get('text'))
            self_src = body.payload.get('self_text')
            if self_src is None:
                self_src = body.payload.get('text')
            new_payload['self_text'] = _clean_cipher(self_src)
            pub = body.payload.get('sender_pubkey') or old_json.get('sender_pubkey')
            if isinstance(pub, str) and pub:
                new_payload['sender_pubkey'] = pub
            new_json = new_payload
            notify_members = [recipient]

        meta = _parse_metadata(old_metadata)
        meta['edited'] = True
        meta['edited_at'] = time.time()
        new_content = json.dumps(new_json)
        await conn.execute(
            'UPDATE transactions SET content = $1, metadata = $2 WHERE id = $3',
            new_content, json.dumps(meta), body.message_id)

    await invalidate_conversations_cache(address)
    if is_group and group:
        for member in group['members']:
            await invalidate_conversations_cache(member)
    else:
        await invalidate_conversations_cache(recipient)

    try:
        from routes.ws import manager
        ws_msg = {
            'type': 'message_edited',
            'id': body.message_id,
            'sender': sender,
            'recipient': recipient,
            'chatId': recipient if is_group else sender,
            'isGroup': is_group,
            'content': new_content,
            'timestamp': timestamp,
            'reply_to_id': reply_to_id,
            'edited': True,
        }
        for member in notify_members:
            await manager.send_personal_message(member, ws_msg)
    except Exception as e:
        logger.warning(f'edit_message ws notify failed: {e}')

    return {'status': 'ok', 'message_id': body.message_id, 'edited': True}

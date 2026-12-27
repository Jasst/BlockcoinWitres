"""
models.py — Pydantic-модели запросов/ответов (замена marshmallow)
"""
import json
import re
from typing import List, Optional

from pydantic import BaseModel, field_validator
from config import MAX_MESSAGE_PAYLOAD_SIZE

_ADDRESS_RE = re.compile(r'^[0-9a-f]{64}$')
_GROUP_ID_RE = re.compile(r'^[0-9a-f]{32}$')
_HEX_RE = re.compile(r'^[0-9a-fA-F]+$')


def _clean_address(v: str) -> str:
    if not isinstance(v, str):
        raise ValueError('Address must be 64 hex characters')
    v = v.strip().lower()
    if not _ADDRESS_RE.fullmatch(v):
        raise ValueError('Address must be 64 hex characters')
    return v


def _clean_group_id(v: str) -> str:
    if not isinstance(v, str):
        raise ValueError('Invalid group ID format')
    v = v.strip().lower()
    if not _GROUP_ID_RE.fullmatch(v):
        raise ValueError('Invalid group ID format')
    return v


def _clean_chat_id(v: str) -> str:
    if not isinstance(v, str):
        raise ValueError('Invalid chat id')
    v = v.strip()
    if v.startswith('group:'):
        return 'group:' + _clean_group_id(v.split(':', 1)[1])
    return _clean_address(v)


# =============================================================================
# Auth
# =============================================================================

class CreateWalletRequest(BaseModel):
    address:    str
    public_key: str

    @field_validator('address')
    @classmethod
    def validate_address(cls, v: str) -> str:
        return _clean_address(v)

    @field_validator('public_key')
    @classmethod
    def validate_pubkey(cls, v: str) -> str:
        if not isinstance(v, str) or not v.strip():
            raise ValueError('public_key is required')
        v = v.strip()
        if len(v) > 512:
            raise ValueError('public_key is too long')
        return v


class LoginRequest(BaseModel):
    address:    str
    public_key: str
    signature:  str
    nonce:      str

    @field_validator('address')
    @classmethod
    def validate_address(cls, v: str) -> str:
        return _clean_address(v)

    @field_validator('public_key')
    @classmethod
    def validate_pubkey(cls, v: str) -> str:
        if not isinstance(v, str) or not v.strip():
            raise ValueError('public_key is required')
        v = v.strip()
        if len(v) > 512:
            raise ValueError('public_key is too long')
        return v

    @field_validator('signature')
    @classmethod
    def validate_signature(cls, v: str) -> str:
        if not isinstance(v, str):
            raise ValueError('Invalid signature')
        v = v.strip()
        if not (1 <= len(v) <= 256) or len(v) % 2 != 0 or not _HEX_RE.fullmatch(v):
            raise ValueError('Invalid signature format')
        return v

    @field_validator('nonce')
    @classmethod
    def validate_nonce(cls, v: str) -> str:
        if not isinstance(v, str):
            raise ValueError('nonce is required')
        v = v.strip()
        if not v or len(v) > 256:
            raise ValueError('Invalid nonce')
        return v


# =============================================================================
# Contacts
# =============================================================================

class AddContactRequest(BaseModel):
    address: str
    name:    str

    @field_validator('address')
    @classmethod
    def validate_address(cls, v: str) -> str:
        return _clean_address(v)

    @field_validator('name')
    @classmethod
    def validate_name(cls, v: str) -> str:
        if not isinstance(v, str):
            raise ValueError('Name is required')
        v = v.strip()
        if not 1 <= len(v) <= 50:
            raise ValueError('Name must be 1–50 characters')
        return v


class AddContactFromChatRequest(BaseModel):
    contact_address: str
    contact_name:    Optional[str] = ''

    @field_validator('contact_address')
    @classmethod
    def validate_address(cls, v: str) -> str:
        return _clean_address(v)

    @field_validator('contact_name')
    @classmethod
    def validate_name(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return ''
        v = v.strip()
        if len(v) > 50:
            raise ValueError('Name must be at most 50 characters')
        return v


class DeleteContactRequest(BaseModel):
    address: str

    @field_validator('address')
    @classmethod
    def validate_address(cls, v: str) -> str:
        return _clean_address(v)


class EditContactRequest(BaseModel):
    address: str
    name:    str

    @field_validator('address')
    @classmethod
    def validate_address(cls, v: str) -> str:
        return _clean_address(v)

    @field_validator('name')
    @classmethod
    def validate_name(cls, v: str) -> str:
        if not isinstance(v, str):
            raise ValueError('Name is required')
        v = v.strip()
        if not 1 <= len(v) <= 50:
            raise ValueError('Name must be 1–50 characters')
        return v


# =============================================================================
# Groups
# =============================================================================

class CreateGroupRequest(BaseModel):
    name:    str
    members: List[str]

    @field_validator('name')
    @classmethod
    def validate_name(cls, v: str) -> str:
        if not isinstance(v, str):
            raise ValueError('Name is required')
        v = v.strip()
        if not 1 <= len(v) <= 100:
            raise ValueError('Name must be 1–100 characters')
        return v

    @field_validator('members')
    @classmethod
    def validate_members(cls, v: List[str]) -> List[str]:
        if not isinstance(v, list) or not 1 <= len(v) <= 50:
            raise ValueError('Members must be 1–50')
        cleaned = []
        for item in v:
            if not isinstance(item, str):
                raise ValueError('Invalid member address')
            s = item.strip().lower()
            if s:
                cleaned.append(_clean_address(s))
        if not cleaned:
            raise ValueError('Members must be 1–50')
        return list(dict.fromkeys(cleaned))


class DeleteGroupRequest(BaseModel):
    group_id: str

    @field_validator('group_id')
    @classmethod
    def validate_id(cls, v: str) -> str:
        return _clean_group_id(v)


class RenameGroupRequest(BaseModel):
    group_id: str
    name:     str

    @field_validator('group_id')
    @classmethod
    def validate_id(cls, v: str) -> str:
        return _clean_group_id(v)

    @field_validator('name')
    @classmethod
    def validate_name(cls, v: str) -> str:
        if not isinstance(v, str):
            raise ValueError('Name is required')
        v = v.strip()
        if not 1 <= len(v) <= 100:
            raise ValueError('Name must be 1–100 characters')
        return v


class GroupMemberRequest(BaseModel):
    group_id: str
    address:  str

    @field_validator('group_id')
    @classmethod
    def validate_id(cls, v: str) -> str:
        return _clean_group_id(v)

    @field_validator('address')
    @classmethod
    def validate_address(cls, v: str) -> str:
        return _clean_address(v)


# =============================================================================
# Messages
# =============================================================================

class SendMessageRequest(BaseModel):
    recipient:      Optional[str] = None
    payload:        Optional[dict] = None
    message_type:   str = 'direct'
    group_id:       Optional[str] = None
    encrypted_map:  Optional[dict] = None
    sender_pubkey:  Optional[str] = None
    reply_to_id:    Optional[int] = None   # ответ на сообщение (id исходного)

    @field_validator('message_type')
    @classmethod
    def validate_type(cls, v: str) -> str:
        if v not in ('direct', 'group'):
            raise ValueError('message_type must be direct or group')
        return v

    @field_validator('recipient')
    @classmethod
    def validate_recipient(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        return _clean_address(v)

    @field_validator('group_id')
    @classmethod
    def validate_group_id(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        return _clean_group_id(v)

    @field_validator('sender_pubkey')
    @classmethod
    def validate_sender_pubkey(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        if not isinstance(v, str):
            raise ValueError('Invalid sender_pubkey')
        v = v.strip()
        if len(v) > 512:
            raise ValueError('sender_pubkey is too long')
        return v

    @field_validator('reply_to_id')
    @classmethod
    def validate_reply_to(cls, v: Optional[int]) -> Optional[int]:
        if v is not None and v <= 0:
            raise ValueError('reply_to_id must be positive')
        return v

    @field_validator('payload')
    @classmethod
    def validate_payload_size(cls, v):
        if v is not None:
            size = len(json.dumps(v))
            if size > MAX_MESSAGE_PAYLOAD_SIZE:
                raise ValueError(f'Payload too large (max {MAX_MESSAGE_PAYLOAD_SIZE} bytes)')
        return v

    @field_validator('encrypted_map')
    @classmethod
    def validate_encrypted_map_size(cls, v):
        if v is not None:
            size = len(json.dumps(v))
            if size > MAX_MESSAGE_PAYLOAD_SIZE:
                raise ValueError(f'Encrypted map too large (max {MAX_MESSAGE_PAYLOAD_SIZE} bytes)')
        return v


class MarkReadRequest(BaseModel):
    chat_with:       str
    last_message_id: Optional[int] = None

    @field_validator('chat_with')
    @classmethod
    def validate_chat_with(cls, v: str) -> str:
        return _clean_chat_id(v)

    @field_validator('last_message_id')
    @classmethod
    def validate_last_id(cls, v: Optional[int]) -> Optional[int]:
        if v is not None and v <= 0:
            raise ValueError('last_message_id must be positive')
        return v


class HideConversationRequest(BaseModel):
    chat_with: str

    @field_validator('chat_with')
    @classmethod
    def validate_chat_with(cls, v: str) -> str:
        return _clean_chat_id(v)


class UnhideConversationRequest(BaseModel):
    chat_with: str

    @field_validator('chat_with')
    @classmethod
    def validate_chat_with(cls, v: str) -> str:
        return _clean_chat_id(v)


class PinMessageRequest(BaseModel):
    chat_with:       str
    message_id:      Optional[int] = None     # None = открепить
    content_preview: Optional[str] = ''

    @field_validator('chat_with')
    @classmethod
    def validate_chat_with(cls, v: str) -> str:
        return _clean_chat_id(v)

    @field_validator('message_id')
    @classmethod
    def validate_message_id(cls, v: Optional[int]) -> Optional[int]:
        if v is not None and v <= 0:
            raise ValueError('message_id must be positive')
        return v

    @field_validator('content_preview')
    @classmethod
    def validate_preview(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return ''
        return v[:200]


class MessageStatusesRequest(BaseModel):
    ids: List[int] = []

    @field_validator('ids')
    @classmethod
    def validate_ids(cls, v: List[int]) -> List[int]:
        if not isinstance(v, list) or len(v) > 200:
            raise ValueError('ids must contain at most 200 entries')
        seen = []
        for item in v:
            if not isinstance(item, int) or isinstance(item, bool) or item <= 0:
                raise ValueError('ids must contain positive integers')
            if item not in seen:
                seen.append(item)
        return seen


class DeleteMessageRequest(BaseModel):
    message_id: int

    @field_validator('message_id')
    @classmethod
    def validate_id(cls, v: int) -> int:
        if v <= 0:
            raise ValueError('message_id must be positive')
        return v


class EditMessageRequest(BaseModel):
    message_id: int
    payload: Optional[dict] = None
    encrypted_map: Optional[dict] = None

    @field_validator('message_id')
    @classmethod
    def validate_id(cls, v: int) -> int:
        if v <= 0:
            raise ValueError('message_id must be positive')
        return v

    @field_validator('payload', 'encrypted_map')
    @classmethod
    def validate_edit_payload_size(cls, v):
        if v is not None:
            if not isinstance(v, dict):
                raise ValueError('Encrypted payload must be an object')
            size = len(json.dumps(v))
            if size > MAX_MESSAGE_PAYLOAD_SIZE:
                raise ValueError(f'Payload too large (max {MAX_MESSAGE_PAYLOAD_SIZE} bytes)')
        return v


class ClearConversationRequest(BaseModel):
    chat_with: str

    @field_validator('chat_with')
    @classmethod
    def validate_chat_with(cls, v: str) -> str:
        return _clean_chat_id(v)


# =============================================================================
# Wallet
# =============================================================================

class TransferRequest(BaseModel):
    recipient: str
    amount:    int

    @field_validator('recipient')
    @classmethod
    def validate_recipient(cls, v: str) -> str:
        return _clean_address(v)

    @field_validator('amount')
    @classmethod
    def validate_amount(cls, v: int) -> int:
        if v <= 0:
            raise ValueError('Amount must be positive')
        return v


class StakeRequest(BaseModel):
    amount: int

    @field_validator('amount')
    @classmethod
    def validate_amount(cls, v: int) -> int:
        if v <= 0:
            raise ValueError('Amount must be positive')
        return v


class MineRequest(BaseModel):
    proof:      int
    challenge:  str
    last_proof: int
    last_index: int

    @field_validator('challenge')
    @classmethod
    def validate_challenge(cls, v: str) -> str:
        if not isinstance(v, str):
            raise ValueError('Invalid challenge')
        v = v.strip()
        if not (1 <= len(v) <= 128) or not _HEX_RE.fullmatch(v):
            raise ValueError('Invalid challenge')
        return v

    @field_validator('proof', 'last_proof', 'last_index')
    @classmethod
    def validate_non_negative(cls, v: int) -> int:
        if not isinstance(v, int) or isinstance(v, bool) or v < 0:
            raise ValueError('Value must be a non-negative integer')
        return v


# =============================================================================
# Status
# =============================================================================

class HeartbeatRequest(BaseModel):
    current_chat: Optional[str] = ''

    @field_validator('current_chat')
    @classmethod
    def validate_current_chat(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return ''
        if not isinstance(v, str):
            raise ValueError('Invalid current_chat')
        v = v.strip()
        if len(v) > 200 or any(ord(c) < 32 or ord(c) == 127 for c in v):
            raise ValueError('Invalid current_chat')
        return v


class ManyStatusesRequest(BaseModel):
    addresses: List[str] = []

    @field_validator('addresses')
    @classmethod
    def validate_addresses(cls, v: List[str]) -> List[str]:
        if not isinstance(v, list) or len(v) > 100:
            raise ValueError('addresses must contain at most 100 entries')
        cleaned = []
        for item in v:
            if not isinstance(item, str):
                raise ValueError('Invalid address')
            addr = _clean_address(item)
            if addr not in cleaned:
                cleaned.append(addr)
        return cleaned


# =============================================================================
# Calls - удаление
# =============================================================================

class DeleteCallRequest(BaseModel):
    call_id: int

    @field_validator('call_id')
    @classmethod
    def validate_id(cls, v: int) -> int:
        if v <= 0:
            raise ValueError('call_id must be positive')
        return v


# =============================================================================
# Calls (история звонков) – НОВОЕ
# =============================================================================

class CallLogEntry(BaseModel):
    address: str                      # адрес собеседника
    name: Optional[str] = None        # имя собеседника
    direction: str                    # 'incoming' или 'outgoing'
    status: str                       # 'answered', 'missed', 'rejected'
    duration: int = 0                 # длительность в секундах
    timestamp: int                    # Unix timestamp начала звонка

    @field_validator('address')
    @classmethod
    def validate_address(cls, v: str) -> str:
        return _clean_address(v)

    @field_validator('name')
    @classmethod
    def validate_name(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        if not isinstance(v, str):
            raise ValueError('Invalid name')
        v = v.strip()
        if len(v) > 100:
            raise ValueError('Name is too long')
        return v

    @field_validator('direction')
    @classmethod
    def validate_direction(cls, v: str) -> str:
        if v not in ('incoming', 'outgoing'):
            raise ValueError('direction must be incoming or outgoing')
        return v

    @field_validator('status')
    @classmethod
    def validate_status(cls, v: str) -> str:
        if v not in ('answered', 'missed', 'rejected'):
            raise ValueError('Invalid call status')
        return v

    @field_validator('duration')
    @classmethod
    def validate_duration(cls, v: int) -> int:
        if not isinstance(v, int) or isinstance(v, bool) or v < 0 or v > 86400:
            raise ValueError('Invalid duration')
        return v

    @field_validator('timestamp')
    @classmethod
    def validate_timestamp(cls, v: int) -> int:
        if not isinstance(v, int) or isinstance(v, bool) or v <= 0:
            raise ValueError('Invalid timestamp')
        return v

"""
routes/files.py — загрузка зашифрованных файлов (изображения/аудио)
"""
import logging
import os
import re
import uuid

import aiofiles
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import FileResponse

from config import UPLOAD_FOLDER, MAX_ENCRYPTED_FILE_SIZE
from dependencies import make_rate_limit_dep, require_auth
from setup import api_limiter

logger = logging.getLogger(__name__)
router = APIRouter(tags=['files'])
_UPLOAD_NAME_RE = re.compile(r'^[0-9a-f]{32}$')


@router.post('/upload_encrypted',
             dependencies=[Depends(make_rate_limit_dep(api_limiter, limit=30))])
async def upload_encrypted(
    file: UploadFile = File(...),
    address: str = Depends(require_auth),
):
    """Принимает уже зашифрованный клиентом файл (AES-GCM), сохраняет на диск."""
    os.makedirs(UPLOAD_FOLDER, exist_ok=True)
    safe_name = uuid.uuid4().hex
    filepath = os.path.join(UPLOAD_FOLDER, safe_name)
    total = 0
    try:
        async with aiofiles.open(filepath, 'wb') as out:
            while True:
                chunk = await file.read(64 * 1024)
                if not chunk:
                    break
                total += len(chunk)
                if total > MAX_ENCRYPTED_FILE_SIZE:
                    raise HTTPException(
                        413,
                        f'File too large (max {MAX_ENCRYPTED_FILE_SIZE // 1024 // 1024} MB)'
                    )
                await out.write(chunk)
    except HTTPException:
        try:
            os.remove(filepath)
        except OSError:
            pass
        raise
    except Exception as e:
        logger.error(f"Upload failed: {e}")
        try:
            os.remove(filepath)
        except OSError:
            pass
        raise HTTPException(500, 'Upload failed')
    finally:
        try:
            await file.close()
        except Exception:
            pass

    logger.info(f"Encrypted file uploaded by {address[:16]}..., size {total} bytes")
    return {'file_url': f"/uploads/{safe_name}"}


@router.get('/uploads/{filename}')
async def serve_upload(filename: str, address: str = Depends(require_auth)):
    """Отдаёт зашифрованный файл только авторизованным пользователям."""
    if not _UPLOAD_NAME_RE.fullmatch(filename):
        raise HTTPException(404, 'File not found')
    filepath = os.path.join(UPLOAD_FOLDER, filename)
    if not os.path.isfile(filepath):
        raise HTTPException(404, 'File not found')
    return FileResponse(filepath, media_type='application/octet-stream')

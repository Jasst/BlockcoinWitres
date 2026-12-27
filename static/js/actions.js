// actions.js — полностью интернационализированная версия
(function() {
    if (window._actionsLoaded) return;
    window._actionsLoaded = true;

    // Helper for i18n
    function t(key, opts) { return i18next.t(key, opts); }

    // ========== Глобальные переменные ==========
    let pendingFile = null;
    let mediaRecorder = null;
    let audioChunks = [];
    let isRecording = false;

    // ========== Автоматическое расширение textarea ==========
    const MAX_TEXTAREA_HEIGHT = 150;
    function autoResizeTextarea(textarea) {
        if (!textarea) return;
        textarea.style.height = 'auto';
        const fullHeight = textarea.scrollHeight;
        const newHeight = Math.min(fullHeight, MAX_TEXTAREA_HEIGHT);
        textarea.style.height = newHeight + 'px';
        textarea.style.overflowY = fullHeight > MAX_TEXTAREA_HEIGHT ? 'auto' : 'hidden';
    }
    function resetTextarea(textarea) {
        if (!textarea) return;
        textarea.style.height = '';
        textarea.style.overflowY = 'hidden';
    }

    // ========== Вспомогательные функции ==========
    async function uploadEncryptedFile(file) {
        const { key, iv } = DarkCrypto.generateFileKeyAndIv();
        const fileData = await file.arrayBuffer();
        const encrypted = await DarkCrypto.encryptFile(new Uint8Array(fileData), key, iv);
        const blob = new Blob([encrypted], { type: 'application/octet-stream' });
        const formData = new FormData();
        formData.append('file', blob, 'encrypted.bin');
        const res = await fetch('/upload_encrypted', { method: 'POST', body: formData });
        if (!res.ok) throw new Error(await res.text());
        const data = await res.json();
        return {
            url: data.file_url,
            key: DarkCrypto.arrayBufferToBase64(key),
            iv: DarkCrypto.arrayBufferToBase64(iv)
        };
    }

    function showFilePreview(file, type) {
        const oldPreview = document.getElementById('filePreview');
        if (oldPreview) oldPreview.remove();

        const previewContainer = document.createElement('div');
        previewContainer.id = 'filePreview';
        previewContainer.className = 'file-preview';

        let previewContent = '';
        let objectUrl = null;

        if (type.startsWith('image/')) {
            objectUrl = URL.createObjectURL(file);
            if (pendingFile) pendingFile._objectUrl = objectUrl;
            previewContent = `<img class="file-preview-thumb" src="${objectUrl}" alt="">`;
        } else if (type.startsWith('audio/')) {
            previewContent = `<span class="file-preview-icon" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/></svg></span>`;
        } else {
            previewContent = `<span class="file-preview-icon" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg></span>`;
        }

        previewContainer.innerHTML = `
            ${previewContent}
            <span class="file-preview-name">${Utils.escapeHtml(file.name)} <span class="file-preview-size">(${(file.size/1024).toFixed(1)} KB)</span></span>
            <button id="cancelFileBtn" type="button" class="btn-icon-oval file-preview-close" aria-label="${t('cancel')}" title="${t('cancel')}">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
        `;

        const form = document.querySelector('.chat-panel .input-area');
        if (form) form.insertBefore(previewContainer, form.firstChild);

        document.getElementById('cancelFileBtn')?.addEventListener('click', () => {
            if (objectUrl) URL.revokeObjectURL(objectUrl);
            pendingFile = null;
            previewContainer.remove();
            updateSendButtonVisibility();
        });
    }

    // ========== Запись аудио ==========
    function pickAudioMimeType() {
        if (!window.MediaRecorder) return '';
        const candidates = [
            'audio/webm;codecs=opus', 'audio/webm',
            'audio/mp4', 'audio/mp4;codecs=mp4a.40.2',
            'audio/ogg;codecs=opus', 'audio/ogg'
        ];
        for (const type of candidates) {
            try {
                if (MediaRecorder.isTypeSupported(type)) return type;
            } catch (e) {}
        }
        return '';
    }

    async function startRecording() {
        if (isRecording) return;
        let stream = null;
        try {
            if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
                window.NotificationManager?.showToast(t('microphone_denied'), 'error');
                return;
            }
            stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            const preferredMime = pickAudioMimeType();
            try {
                mediaRecorder = preferredMime
                    ? new MediaRecorder(stream, { mimeType: preferredMime })
                    : new MediaRecorder(stream);
            } catch (e) {
                mediaRecorder = new MediaRecorder(stream);
            }
            const actualMime = (mediaRecorder.mimeType || preferredMime || 'audio/webm').split(';')[0].trim() || 'audio/webm';
            const ext = actualMime.includes('mp4') ? 'm4a' : actualMime.includes('ogg') ? 'ogg' : 'webm';
            audioChunks = [];
            const cleanup = () => {
                isRecording = false;
                try { stream.getTracks().forEach(tr => tr.stop()); } catch (e) {}
                document.getElementById('recordIndicator')?.remove();
            };
            mediaRecorder.ondataavailable = e => { if (e.data && e.data.size) audioChunks.push(e.data); };
            mediaRecorder.onerror = () => cleanup();
            mediaRecorder.onstop = async () => {
                const audioBlob = new Blob(audioChunks, { type: actualMime });
                audioChunks = [];
                if (audioBlob.size > 2 * 1024 * 1024) {
                    window.NotificationManager?.showToast(t('audio_too_long', { max: 2 }), 'error');
                    cleanup();
                    return;
                }
                if (audioBlob.size > 0) {
                    const file = new File([audioBlob], 'voice.' + ext, { type: actualMime });
                    pendingFile = { file, type: actualMime };
                    showFilePreview(file, actualMime);
                    updateSendButtonVisibility();
                }
                cleanup();
            };
            mediaRecorder.start();
            isRecording = true;
            const indicator = document.createElement('div');
            indicator.id = 'recordIndicator';
            indicator.className = 'record-indicator';
            indicator.setAttribute('role', 'button');
            indicator.setAttribute('tabindex', '0');
            indicator.innerHTML = `<span class="record-dot" aria-hidden="true"></span><span>${t('recording_indicator')}</span>`;
            indicator.onclick = () => { if (mediaRecorder?.state === 'recording') mediaRecorder.stop(); };
            document.body.appendChild(indicator);
        } catch (err) {
            if (stream) { try { stream.getTracks().forEach(tr => tr.stop()); } catch (e) {} }
            isRecording = false;
            document.getElementById('recordIndicator')?.remove();
            window.NotificationManager?.showToast(t('microphone_denied'), 'error');
        }
    }

    // ========== Выбор файла ==========
    function handleFileSelection(event, type) {
    const file = event.target.files[0];
    if (!file) return;

    // ── Проверка размера ──
    const maxSize = type === 'image' ? 10 * 1024 * 1024 : 2 * 1024 * 1024;
    if (file.size > maxSize) {
        window.NotificationManager?.showToast(
            t('file_too_large', { size: maxSize / 1024 / 1024 }),
            'error'
        );
        return;
    }

    // ── Проверка типа ──
    const allowedImageTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
    const allowedAudioTypes = ['audio/webm', 'audio/mp4', 'audio/ogg', 'audio/mpeg', 'audio/x-m4a', 'audio/m4a'];
    const fileMime = (file.type || '').split(';')[0].trim().toLowerCase();
    const fileExt = (file.name.split('.').pop() || '').toLowerCase();
    const typeAllowed = type === 'image'
        ? allowedImageTypes.includes(fileMime)
        : (allowedAudioTypes.includes(fileMime) || (fileMime === '' && ['webm', 'mp4', 'm4a', 'ogg', 'oga', 'mp3'].includes(fileExt)));
    if (!typeAllowed) {
        window.NotificationManager?.showToast(
            t('unsupported_file_type', { type: type }),
            'error'
        );
        return;
    }

    // ── Сжатие для изображений ──
    if (type === 'image' && file.type.startsWith('image/')) {
        const reader = new FileReader();
        reader.onload = async (e) => {
            try {
                // 1. Сжимаем изображение (maxWidth = 800-1200, quality = 0.7-0.90)
                const compressedDataUrl = await window.compressImage(
                    e.target.result,
                   1200,   // максимальная ширина/высота
                    0.85    // качество JPEG (0–1)
                );

                // 2. Преобразуем DataURL в Blob
                const res = await fetch(compressedDataUrl);
                const blob = await res.blob();

                // 3. Создаём новый File с правильным типом (JPEG)
                const compressedFile = new File(
                    [blob],
                    file.name.replace(/\.[^.]+$/, '.jpg'), // меняем расширение
                    { type: 'image/jpeg' }
                );

                // 4. Сохраняем сжатый файл как pendingFile
                pendingFile = { file: compressedFile, type: 'image/jpeg' };

                // 5. Показываем превью (уже сжатое)
                showFilePreview(compressedFile, 'image/jpeg');

                // 6. Обновляем кнопки
                updateSendButtonVisibility();
            } catch (err) {
                console.error('Compression error:', err);
                // Если сжатие не удалось – используем оригинал
                pendingFile = { file, type: file.type };
                showFilePreview(file, file.type);
                updateSendButtonVisibility();
                window.NotificationManager?.showToast(
                    t('compression_failed'),
                    'warning'
                );
            }
        };
        reader.readAsDataURL(file);
        event.target.value = '';
        // Важно: выходим, чтобы не выполнять код для несжатых файлов
        return;
    }

    // ── Для аудио и прочих файлов сжатие не применяем ──
    let resolvedType = file.type;
    if (!resolvedType) {
        const mimeByExt = { webm: 'audio/webm', mp4: 'audio/mp4', m4a: 'audio/mp4', ogg: 'audio/ogg', oga: 'audio/ogg', mp3: 'audio/mpeg' };
        resolvedType = mimeByExt[fileExt] || '';
    }
    pendingFile = { file, type: resolvedType };
    showFilePreview(file, resolvedType);
    updateSendButtonVisibility();
    event.target.value = '';
}

    // ========== Функция управления видимостью кнопок ==========
    function updateSendButtonVisibility() {
        const form = document.querySelector('.chat-panel .input-area');
        if (!form) return;
        const messageInput = document.getElementById('messageContent');
        const hasText = messageInput && messageInput.value.trim() !== '';
        const hasFile = pendingFile !== null;
        const hasReply = !!(window.getReplyQuote && window.getReplyQuote());
        form.classList.toggle('has-content', !!(hasText || hasFile || hasReply));
    }

    // ========== Отправка сообщения ==========
    async function sendMessage() {
    if (window.isSending) return;
    const contentEl = document.getElementById('messageContent');
    let content = contentEl ? contentEl.value.trim() : '';
    // WhatsApp-style reply: the quote is attached BEFORE the empty-check so that
    // "Reply" + pressing send on an empty input still sends the quoted message.
    const replyRef = window.getReplyQuote ? window.getReplyQuote() : null;
    if (window.consumeReplyQuote) content = window.consumeReplyQuote(content);
    if (!content && !pendingFile && !replyRef) {
        window.NotificationManager?.showToast(t('enter_message_or_attach'), 'warning');
        return;
    }

    window.isSending = true;
    const replyToId = replyRef ? (parseInt(replyRef.messageId, 10) || null) : null;
    const recipient = State.currentChatAddress;
    const isGroup = State.currentChatIsGroup;
    const groupId = isGroup && recipient.startsWith('group:') ? recipient.split(':')[1] : null;

    if (contentEl) { contentEl.value = ''; resetTextarea(contentEl); }
    const fileToSend = pendingFile;
    pendingFile = null;
    if (fileToSend && fileToSend._objectUrl) {
        URL.revokeObjectURL(fileToSend._objectUrl);
    }
    const previewDiv = document.getElementById('filePreview');
    if (previewDiv) {
        const img = previewDiv.querySelector('img');
        if (img && img.src.startsWith('blob:')) {
            URL.revokeObjectURL(img.src);
        }
        previewDiv.remove();
    }
    document.getElementById('filePreview')?.remove();

    const tempId = 'temp-' + Date.now();
    const tempMsg = { id: tempId, sender: State.userAddress, recipient, content, timestamp: Date.now()/1000, is_mine: true, status: 'sent', reply_to_id: replyToId };
    const container = document.getElementById('messagesContainer');
    if (container) {
        const emptyState = container.querySelector('.empty-state');
        if (emptyState) emptyState.remove();
        const tempElement = window.createMessageElement(tempMsg);
        container.appendChild(tempElement);
        // Stick to the bottom using the shared scroll controller (single,
        // cancellable scroll — no competing smooth scrolls / page jumps).
        if (window.smartScrollToBottom) window.smartScrollToBottom(container, true);
        else container.scrollTop = container.scrollHeight;
    }

    try {
        const keys = await window.ensureKeys();
        let fileAttachment = null;
        if (fileToSend) {
            const { url, key, iv } = await uploadEncryptedFile(fileToSend.file);
            fileAttachment = { url, key, iv, type: fileToSend.type };
        }

        let payload = {};
        if (isGroup && groupId) {
            const gRes = await fetch('/get_groups');
            const gData = await gRes.json();
            const freshGroup = gData.groups?.find(g => g.id === groupId);
            const members = freshGroup?.members || [];
            if (!members.length) throw new Error(t('group_members_not_loaded'));
            const encryptedMap = {};
            for (const addr of members) {
                const pubKeyB64 = await window.getPubKey(addr);
                const pubKeyBytes = DarkCrypto._fromBase64(pubKeyB64);
                const shared = await DarkCrypto.getSharedSecret(keys.ecdhPrivateKey, pubKeyBytes);
                let encryptedText = null;
                if (content) {
                    const { ciphertext, iv: textIv } = await DarkCrypto.encryptAES(shared, content);
                    encryptedText = { ciphertext: DarkCrypto._arrayBufferToBase64(ciphertext), iv: DarkCrypto._toBase64(textIv) };
                }
                let encFileKey = null, encFileIv = null;
                if (fileAttachment) {
                    const fileKeyBuffer = DarkCrypto.base64ToArrayBuffer(fileAttachment.key);
                    const fileIvBuffer = DarkCrypto.base64ToArrayBuffer(fileAttachment.iv);
                    const encKey = await DarkCrypto.encryptAES(shared, DarkCrypto.arrayBufferToBase64(new Uint8Array(fileKeyBuffer)));
                    const encIv = await DarkCrypto.encryptAES(shared, DarkCrypto.arrayBufferToBase64(new Uint8Array(fileIvBuffer)));
                    encFileKey = { ciphertext: DarkCrypto._arrayBufferToBase64(encKey.ciphertext), iv: DarkCrypto._toBase64(encKey.iv) };
                    encFileIv = { ciphertext: DarkCrypto._arrayBufferToBase64(encIv.ciphertext), iv: DarkCrypto._toBase64(encIv.iv) };
                }
                encryptedMap[addr] = {
                    text: encryptedText,
                    file_url: fileAttachment?.url,
                    file_key: encFileKey,
                    file_iv: encFileIv,
                    file_type: fileAttachment?.type,
                    sender_pubkey: DarkCrypto._toBase64(keys.compressedPubKey)
                };
                if (addr === State.userAddress) {
                    encryptedMap[addr].self_text = content ? { ciphertext: encryptedText.ciphertext, iv: encryptedText.iv } : null;
                    if (fileAttachment) {
                        encryptedMap[addr].self_file_key = fileAttachment.key;
                        encryptedMap[addr].self_file_iv = fileAttachment.iv;
                    }
                }
            }
            payload = { message_type: 'group', group_id: groupId, encrypted_map: encryptedMap };
        } else {
            const pubRes = await fetch(`/get_public_key/${recipient}`);
            if (!pubRes.ok) throw new Error(t('recipient_pubkey_not_found'));
            const pubData = await pubRes.json();
            const recipientPubKeyBytes = DarkCrypto._fromBase64(pubData.public_key);
            const shared = await DarkCrypto.getSharedSecret(keys.ecdhPrivateKey, recipientPubKeyBytes);
            let encryptedText = null;
            if (content) {
                const { ciphertext, iv } = await DarkCrypto.encryptAES(shared, content);
                encryptedText = { ciphertext: DarkCrypto._arrayBufferToBase64(ciphertext), iv: DarkCrypto._toBase64(iv) };
            }
            let encFileKey = null, encFileIv = null;
            if (fileAttachment) {
                const fileKeyBuffer = DarkCrypto.base64ToArrayBuffer(fileAttachment.key);
                const fileIvBuffer = DarkCrypto.base64ToArrayBuffer(fileAttachment.iv);
                const encKey = await DarkCrypto.encryptAES(shared, DarkCrypto.arrayBufferToBase64(new Uint8Array(fileKeyBuffer)));
                const encIv = await DarkCrypto.encryptAES(shared, DarkCrypto.arrayBufferToBase64(new Uint8Array(fileIvBuffer)));
                encFileKey = { ciphertext: DarkCrypto._arrayBufferToBase64(encKey.ciphertext), iv: DarkCrypto._toBase64(encKey.iv) };
                encFileIv = { ciphertext: DarkCrypto._arrayBufferToBase64(encIv.ciphertext), iv: DarkCrypto._toBase64(encIv.iv) };
            }
            const selfShared = await DarkCrypto.getSharedSecret(keys.ecdhPrivateKey, keys.compressedPubKey);
            let selfEncText = null, selfFileKey = null, selfFileIv = null;
            if (content) {
                const { ciphertext, iv } = await DarkCrypto.encryptAES(selfShared, content);
                selfEncText = { ciphertext: DarkCrypto._arrayBufferToBase64(ciphertext), iv: DarkCrypto._toBase64(iv) };
            }
            if (fileAttachment) {
                selfFileKey = fileAttachment.key;
                selfFileIv = fileAttachment.iv;
            }
            payload = {
                recipient: recipient,
                payload: {
                    text: encryptedText,
                    file_url: fileAttachment?.url,
                    file_key: encFileKey,
                    file_iv: encFileIv,
                    file_type: fileAttachment?.type,
                    sender_pubkey: DarkCrypto._toBase64(keys.compressedPubKey),
                    self_text: selfEncText,
                    self_file_key: selfFileKey,
                    self_file_iv: selfFileIv
                },
                message_type: 'direct'
            };
        }

        const res = await fetch('/send_message', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...payload, reply_to_id: replyToId })
        });
        const data = await res.json();
        if (res.ok) {
            const sentMessage = {
                id: data.tx_id,
                sender: State.userAddress,
                recipient: recipient,
                content: content,
                timestamp: Date.now() / 1000,
                is_mine: true,
                status: 'sent',
                isDecrypted: true,
                reply_to_id: replyToId
            };

            // ✅ ДОБАВЛЯЕМ ДАННЫЕ ПРИКРЕПЛЁННОГО ФАЙЛА (если был)
            if (fileAttachment) {
                sentMessage.fileUrl = fileAttachment.url;
                sentMessage.fileKey = fileAttachment.key;
                sentMessage.fileIv = fileAttachment.iv;
                sentMessage.fileType = fileAttachment.type;
            }

            window.addMessageToCache(recipient, sentMessage, 'end');

            // Заменяем временный элемент реальным
            const tempElem = document.getElementById('msg-' + tempId);
            const realElem = window.createMessageElement(sentMessage);
            if (tempElem && tempElem.parentNode) {
                tempElem.parentNode.replaceChild(realElem, tempElem);
            } else {
                const container = document.getElementById('messagesContainer');
                if (container) container.appendChild(realElem);
            }

            // Обновляем превью в списке разговоров
            window.updateConversationPreview(recipient, content.slice(0, 40) || t('sent_preview'));

            // Keep the latest sent message in view without competing animations.
            const msgContainer = document.getElementById('messagesContainer');
            if (msgContainer && window.smartScrollToBottom) {
                window.smartScrollToBottom(msgContainer, true);
            }
        } else {
            document.getElementById('msg-' + tempId)?.remove();
            window.NotificationManager?.showToast(data.error || t('send_failed'), 'error');
        }
    } catch (err) {
        console.error(err);
        document.getElementById('msg-' + tempId)?.remove();
        window.NotificationManager?.showToast(err.message, 'error');
    } finally {
        window.isSending = false;
        const sendBtn = document.getElementById('sendButton');
        if (sendBtn) sendBtn.disabled = false;
        try {
            document.getElementById('messageContent')?.focus({ preventScroll: true });
        } catch (e) {
            document.getElementById('messageContent')?.focus();
        }
        updateSendButtonVisibility();
    }
}

    // ========== Модальные окна нового чата ==========
    function openNewChatModal() {
        window.modalOpen = true;
        document.getElementById('newChatModal')?.classList.remove('hidden');
        document.getElementById('newChatSelect').value = '';
        document.getElementById('newChatAddress').value = '';
        loadContactsForModal();

    }

    function closeNewChatModal() {
        window.modalOpen = false;
        document.getElementById('newChatModal')?.classList.add('hidden');

    }

    async function loadContactsForModal() {
        try {
            const res = await fetch('/get_contacts');
            const data = await res.json();
            if (res.ok && data.contacts) {
                State.allContacts = data.contacts;
                const select = document.getElementById('newChatSelect');
                if (select) {
                    select.innerHTML = `<option value="">${t('choose_contact')}</option>`;
                    data.contacts.forEach(c => {
                        const option = document.createElement('option');
                        option.value = c.address;
                        const name = c.name.length > 30 ? c.name.slice(0,27)+'…' : c.name;
                        option.textContent = Utils.escapeHtml(name) + ' (' + c.address.slice(0,10) + '…)';
                        select.appendChild(option);
                    });
                }
            }
        } catch (error) {
            console.error('Load contacts error:', error);
        }
    }

    async function startNewChat() {
        const select = document.getElementById('newChatSelect');
        const addressInput = document.getElementById('newChatAddress');
        const selected = select?.value.trim() || '';
        const entered = addressInput?.value.trim() || '';
        let address = '', name = '';
        if (selected) {
            address = selected;
            const contact = State.allContacts.find(c => c.address === selected);
            name = contact ? contact.name : selected.slice(0,10)+'…';
        } else if (entered) {
            const isValid = typeof Security !== 'undefined' ? Security.isValidAddress(entered) : /^[a-f0-9]{64}$/.test(entered);
            if (!isValid) {
                window.NotificationManager?.showToast(t('invalid_address_format'), 'error');
                return;
            }
            if (entered === State.userAddress) {
                window.NotificationManager?.showToast(t('cannot_chat_self'), 'warning');
                return;
            }
            address = entered;
            name = entered.slice(0,10)+'…';
        } else {
            window.NotificationManager?.showToast(t('select_or_enter_address'), 'warning');
            return;
        }
        closeNewChatModal();
        window.selectConversation(address, name, false);
    }

    // ========== Инициализация кнопок и авто-расширения ==========
    function initChatActions() {
        const msgInput = document.getElementById('messageContent');
        const aiInput = document.getElementById('aiMessageInput');
        if (msgInput) {
            msgInput.addEventListener('input', () => {
                autoResizeTextarea(msgInput);
                updateSendButtonVisibility();
            });
            msgInput.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
                    e.preventDefault();
                    sendMessage();
                }
            });
        }
        if (aiInput) {
            aiInput.addEventListener('input', () => autoResizeTextarea(aiInput));
        }
        const searchInput = document.getElementById('chatSearchInput');
        if (searchInput) {
            searchInput.oninput = (e) => {
                if (typeof window.filterChats === 'function') window.filterChats(e.target.value || '');
            };
        }

        const startChatBtn = document.getElementById('startNewChatBtn');
        if (startChatBtn) startChatBtn.onclick = startNewChat;


        const clearConvBtn = document.getElementById('clearConversationBtn');
        if (clearConvBtn) {
            clearConvBtn.onclick = async () => {
                if (!State.currentChatAddress) return;
                const confirmed = await window.showConfirmModal(t('clear_chat_title'), t('clear_chat_confirm'));
                if (confirmed) {
                    const res = await fetch('/delete_conversation', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ chat_with: State.currentChatAddress })
                    });
                    if (res.ok) {
                        window.loadMessagesForConversation(State.currentChatAddress, false);
                        window.NotificationManager?.showToast(t('chat_cleared'), 'success');
                        const msgField = document.getElementById('messageContent');
                        if (msgField) { msgField.value = ''; resetTextarea(msgField); }
                        pendingFile = null;
                        document.getElementById('filePreview')?.remove();
                        updateSendButtonVisibility();
                    } else {
                        window.NotificationManager?.showToast(t('clear_failed'), 'error');
                    }
                }
            };
        }

        const addContactBtn = document.getElementById('addToContactsBtn');
        if (addContactBtn) {
            addContactBtn.onclick = async () => {
                const address = State.currentChatPartnerAddress;
                if (!address) return;

                // Check if already in contacts
                try {
                    const res = await fetch('/get_contacts');
                    const data = await res.json();
                    if (res.ok && data.contacts) {
                        const alreadyExists = data.contacts.some(c => c.address === address);
                        if (alreadyExists) {
                            window.NotificationManager?.showToast(t('contact_already_exists'), 'warning');
                            return;
                        }
                    }
                } catch (err) {
                    console.warn('Failed to check contacts', err);
                }

                const name = await window.showPromptModal(
                    t('add_contact_title'),
                    t('enter_contact_name'),
                    address.slice(0, 10) + '...'
                );
                if (!name) return;

                const res = await fetch('/add_contact_from_chat', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ contact_address: address, contact_name: name })
                });
                if (res.ok) {
                    window.NotificationManager?.showToast(t('contact_added'), 'success');
                    addContactBtn.disabled = true;
                    const refreshRes = await fetch('/get_contacts');
                    const refreshData = await refreshRes.json();
                    if (refreshRes.ok) State.allContacts = refreshData.contacts;
                } else {
                    const err = await res.json();
                    window.NotificationManager?.showToast(err.error || t('failed'), 'error');
                }
            };
        }

        const attachImageBtn = document.getElementById('attachImageButton');
        const imageInput = document.getElementById('imageInput');
        if (attachImageBtn && imageInput) {
            attachImageBtn.onclick = () => imageInput.click();
            imageInput.onchange = (e) => handleFileSelection(e, 'image');
        }
        const audioBtn = document.getElementById('attachAudioButton');
        const audioInput = document.getElementById('audioInput');
        if (audioBtn && audioInput) {
            audioBtn.onclick = () => audioInput.click();
            audioInput.onchange = (e) => handleFileSelection(e, 'audio');
        }
        const recordBtn = document.getElementById('recordAudioButton');
        if (recordBtn) recordBtn.onclick = startRecording;

        const sendBtn = document.getElementById('sendButton');
        if (sendBtn) sendBtn.onclick = sendMessage;

        const newChatBtn = document.getElementById('newChatBtn');
        if (newChatBtn) newChatBtn.onclick = openNewChatModal;

        updateSendButtonVisibility();
    }

    document.addEventListener('click', async (e) => {
        const deleteBtn = e.target.closest('.delete-btn');
        if (deleteBtn && deleteBtn.dataset.id) {
            e.preventDefault();
            await doDeleteMessage(deleteBtn.dataset.id);
        }

        // Закрыть контекстное меню при клике вне его
        const contextMenu = document.querySelector('.message-context-menu.active');
        if (contextMenu && !e.target.closest('.message-context-menu')) {
            contextMenu.classList.remove('active');
        }
    });

    // ========== Контекстное меню сообщений ==========
    // Единый движок: правый клик (ПК) + долгое нажатие (тач) — context-menu.js.

    function getMessageText(messageEl) {
        const p = messageEl.querySelector('.content p');
        if (!p) return '';
        // Сохраняем переносы строк (<br>) при копировании
        const withBreaks = p.innerHTML.replace(/<br\s*\/?>/gi, '\n');
        const tmp = document.createElement('div');
        tmp.innerHTML = withBreaks;
        let text = tmp.textContent || '';
        // Убираем пометку "(изменено)" / "(edited)", добавляемую при редактировании
        text = text.replace(/\s*[（(]?(изменено|отредактировано|edited)[）)]?\s*$/i, '');
        return text.trim();
    }

    function findCachedMessage(msgId, chatId) {
        const targetChat = chatId || State.currentChatAddress;
        if (!targetChat || !window.getCachedMessages) return null;
        return window.getCachedMessages(targetChat).find(m => String(m.id) === String(msgId)) || null;
    }

    function applyMessageEditLocally(msgId, newText, chatId) {
        const sel = `.message[data-message-id="${msgId}"], .message[data-id="${msgId}"]`;
        document.querySelectorAll(sel).forEach(el => {
            const p = el.querySelector('.content p');
            if (p) {
                p.textContent = newText;
                if (!el.querySelector('.msg-edited-tag')) {
                    p.insertAdjacentHTML('afterend', `<span class="msg-edited-tag">${t('edited')}</span>`);
                }
            }
        });
        // Обновляем цитаты ответов, ссылающиеся на это сообщение.
        document.querySelectorAll(`.reply-ref[data-reply-to="${CSS.escape(String(msgId))}"] .reply-ref-text`).forEach(el => {
            el.textContent = String(newText || '').slice(0, 120);
        });
        const cached = findCachedMessage(msgId, chatId);
        if (cached) {
            cached.content = newText;
            cached.edited = true;
        }
    }
    window.applyMessageEditLocally = applyMessageEditLocally;

    // Локально убирает сообщение из DOM, кэша, закрепа и цитаты ответа.
    function removeMessageLocally(msgId, chatId, opts = {}) {
        if (msgId === undefined || msgId === null || msgId === '') return;
        const idStr = String(msgId);
        const targetChat = chatId || (window.State && State.currentChatAddress) || '';
        const esc = (window.CSS && CSS.escape)
            ? CSS.escape(idStr)
            : idStr.replace(/["\\]/g, '\\$&');

        const els = new Set();
        document.querySelectorAll(`#msg-${esc}`).forEach(el => els.add(el));
        document.querySelectorAll(`.message[data-message-id="${esc}"], .message[data-id="${esc}"]`).forEach(el => els.add(el));
        els.forEach(el => {
            el.querySelectorAll('[data-object-url]').forEach(x => {
                try { URL.revokeObjectURL(x.dataset.objectUrl); } catch (e) {}
            });
            el.remove();
        });

        // Чистим кэш во всех чатах, на случай если chatId не совпал
        if (window.messagesCache) {
            for (const [cid, arr] of window.messagesCache.entries()) {
                const idx = arr.findIndex(m => String(m.id) === idStr);
                if (idx >= 0) {
                    arr.splice(idx, 1);
                    const idSet = window._messageIdSets?.get(cid);
                    if (idSet) { idSet.delete(parseInt(idStr, 10)); idSet.delete(idStr); }
                }
            }
        }

        // Сбрасываем активный ответ, если цитировали удалённое сообщение
        const box = document.getElementById('replyQuoteBox');
        if (box && box.dataset.messageId && String(box.dataset.messageId) === idStr && window.clearReplyQuote) {
            window.clearReplyQuote();
        }

        // Если сообщение было закреплено — открепляем
        try {
            for (const chat of new Set([State.currentChatAddress, targetChat])) {
                if (!chat) continue;
                const pin = window.getPinnedForChat ? window.getPinnedForChat(chat) : null;
                if (pin && String(pin.messageId) === idStr) {
                    if (window.setPinnedForChat) window.setPinnedForChat(chat, null);
                    else if (window.unpinMessage) window.unpinMessage(chat);
                }
            }
        } catch (e) {}

        if (opts.reloadConversations !== false && typeof window.loadConversations === 'function') {
            window.loadConversations();
        }
    }
    window.removeMessageLocally = removeMessageLocally;

    async function doDeleteMessage(msgId) {
        const confirmed = await window.showConfirmModal(t('delete_message_title'), t('delete_message_confirm'));
        if (!confirmed) return;
        const chatId = (window.State && State.currentChatAddress) || resolveMessageChatAddress(msgId);
        // Убираем из интерфейса сразу, не дожидаясь ответа сервера
        removeMessageLocally(msgId, chatId, { reloadConversations: false });
        try {
            const res = await fetch('/delete_message', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ message_id: parseInt(msgId, 10) })
            });
            if (res.ok) {
                window.loadConversations();
                window.NotificationManager?.showToast(t('message_deleted'), 'success');
            } else {
                // Удаление не прошло — возвращаем актуальное состояние с сервера
                if (window.loadMessagesForConversation && State.currentChatAddress) {
                    try { await window.loadMessagesForConversation(State.currentChatAddress, false); } catch (e) {}
                }
                window.NotificationManager?.showToast(t('delete_failed'), 'error');
            }
        } catch (err) {
            console.error('Delete error:', err);
            if (window.loadMessagesForConversation && State.currentChatAddress) {
                try { await window.loadMessagesForConversation(State.currentChatAddress, false); } catch (e) {}
            }
            window.NotificationManager?.showToast(t('delete_failed'), 'error');
        }
    }

    function fallbackCopy(text, done) {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.cssText = 'position:fixed;opacity:0;left:-9999px;';
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); done && done(); }
        catch (e) { window.NotificationManager?.showToast(t('copy_failed'), 'error'); }
        ta.remove();
    }

    // Единый набор SVG-иконок для контекстных меню (stroke через CSS).
    // ВАЖНО: иконки — только SVG, без PNG <img>, иначе в меню появляются «двойные» иконки.
    let _replyQuote = null; // active reply quote state
    const escapeHtml = (str) => Utils.escapeHtml(str);

    const CTX_ICONS = {
        copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
        reply: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 5 5v1a5 5 0 0 1-5 5h-3"/></svg>',
        edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
        pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"/><path d="M9 10.8V4h6v6.8l2 2.2H7l2-2.2Z"/></svg>',
        unpin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"/><path d="M9 10.8V4h6v6.8l2 2.2H7l2-2.2Z"/><path d="M4 4l16 16"/></svg>',
        trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>',
        open: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
        contact: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>',
        call: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.9a2 2 0 0 1-.4 2.1L8.1 10a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.9.6 2.9.7a2 2 0 0 1 1.6 1.9z"/></svg>',
        info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>',
        hide: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.9 4.24A9.1 9.1 0 0 1 12 4c7 0 10 8 10 8a18 18 0 0 1-2.16 3.19"/><path d="M6.61 6.61A18 18 0 0 0 2 12s3 8 10 8a9 9 0 0 0 5.39-1.61"/><path d="M14.12 14.12A3 3 0 1 1 9.88 9.88"/><path d="M2 2l20 20"/></svg>',
        selectText: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 22h-1a4 4 0 0 1-4-4V6a4 4 0 0 1 4-4h1"/><path d="M7 22h1a4 4 0 0 0 4-4v-1"/><path d="M7 2h1a4 4 0 0 1 4 4v1"/><path d="M3 6h4"/><path d="M17 6h4"/><path d="M3 18h4"/><path d="M17 18h4"/></svg>'
    };
    window.CTX_ICONS = CTX_ICONS; // shared set for ui.js / contacts / groups
    // Shared loading spinner (SVG, no emoji) for inline button states
    window.CTX_SPINNER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M12 3a9 9 0 1 0 9 9" /></svg>';

    // --- Единое хранилище закреплённых сообщений (по одному на чат) ---
    window.getPinnedForChat = function (chatAddress) {
        if (!chatAddress) return null;
        try {
            const raw = localStorage.getItem('pinned_' + chatAddress);
            return raw ? JSON.parse(raw) : null;
        } catch (e) { return null; }
    };
    window.setPinnedForChat = function (chatAddress, data) {
        if (!chatAddress) return;
        const key = 'pinned_' + chatAddress;
        if (data) localStorage.setItem(key, JSON.stringify(data));
        else localStorage.removeItem(key);
        if (window.updatePinnedMessageBar) window.updatePinnedMessageBar(chatAddress);
        if (window.syncPinToServer) window.syncPinToServer(chatAddress, data);
    };

    // Серверная синхронизация закрепа: один закреп на чат, виден обоим участникам
    window.syncPinToServer = function (chatAddress, data) {
        fetch('/pin_message', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                chat_with: chatAddress,
                message_id: data ? parseInt(data.messageId, 10) : null,
                content_preview: ''   // текст не отправляем: сообщения зашифрованы
            })
        }).catch(err => console.warn('pin sync failed:', err));
    };

    // При открытии чата подтягиваем закреп с сервера (локальная копия — запасной вариант)
    window.loadPinFromServer = async function (chatAddress) {
        if (!chatAddress) return;
        try {
            const res = await fetch('/get_pin?chat_with=' + encodeURIComponent(chatAddress));
            if (!res.ok) return;
            const data = await res.json();
            if (data && data.message_id) {
                const local = window.getPinnedForChat(chatAddress);
                const sameLocal = local && String(local.messageId) === String(data.message_id);
                localStorage.setItem('pinned_' + chatAddress, JSON.stringify({
                    messageId: String(data.message_id),
                    content: (sameLocal ? local.content : '') || (window.i18next ? i18next.t('pinned_message') : 'Pinned message'),
                    timestamp: Date.now()
                }));
            } else {
                localStorage.removeItem('pinned_' + chatAddress);
            }
            window.updatePinnedMessageBar(chatAddress);
        } catch (e) { /* офлайн: остаёмся на локальной копии */ }
    };

    function buildMessageMenuItems(messageEl) {
        const msgId = messageEl.dataset.messageId || messageEl.dataset.id;
        if (!msgId || String(msgId).startsWith('temp')) return null; // временные сообщения — без меню

        const isOwn = messageEl.classList.contains('sent') || messageEl.classList.contains('message-own');
        const messageContent = getMessageText(messageEl);
        const isTouch = document.documentElement.classList.contains('is-touch');
        let isPinned = false;
        try {
            const _addr = (window.State && State.currentChatAddress) || '';
            const pinnedData = (_addr && window.getPinnedForChat) ? window.getPinnedForChat(_addr) : null;
            isPinned = !!(pinnedData && String(pinnedData.messageId) === String(msgId));
        } catch (e) {}

        return [
            {
                icon: CTX_ICONS.copy,
                title: t('copy_message'),
                label: t('copy'),
                onClick: () => {
                    const done = () => window.NotificationManager?.showToast(t('copied_to_clipboard'), 'success');
                    if (navigator.clipboard?.writeText) {
                        navigator.clipboard.writeText(messageContent).then(done).catch(() => fallbackCopy(messageContent, done));
                    } else {
                        fallbackCopy(messageContent, done);
                    }
                }
            },
            {
                icon: CTX_ICONS.selectText,
                label: t('select_text'),
                hidden: !isTouch || !messageContent,
                onClick: () => {
                    window.ContextMenu?.enableTextSelection(messageEl);
                    window.NotificationManager?.showToast(t('select_text_hint'), 'info');
                }
            },
            {
                icon: CTX_ICONS.reply,
                label: t('reply'),
                onClick: () => {
                    // WhatsApp-style: attach a quote chip above the input + highlight the source message
                    let senderName = messageEl.querySelector('.content strong')?.textContent || '';
                    if (!senderName) {
                        senderName = isOwn
                            ? t('you')
                            : (document.getElementById('currentChatName')?.textContent || '');
                    }
                    window.attachReplyQuote({
                        messageId: msgId,
                        sender: senderName,
                        text: messageContent
                    });
                }
            },
            {
                icon: CTX_ICONS.edit,
                label: t('edit'),
                hidden: !isOwn,
                onClick: async () => {
                    const newText = await window.showPromptModal(t('edit'), t('edit_message_prompt'), messageContent);
                    if (newText === null || newText.trim() === '' || newText.trim() === messageContent.trim()) return;
                    const trimmed = newText.trim();
                    try {
                        const keys = await window.ensureKeys();
                        const chatAddress = (window.State && State.currentChatAddress) || resolveMessageChatAddress(msgId);
                        const isGroupChat = String(chatAddress || '').startsWith('group:');
                        const senderPub = DarkCrypto._toBase64(keys.compressedPubKey);
                        const body = { message_id: parseInt(msgId, 10) };

                        if (isGroupChat) {
                            const groupId = chatAddress.split(':')[1];
                            const gRes = await fetch('/get_groups');
                            const gData = await gRes.json();
                            const freshGroup = gData.groups?.find(g => g.id === groupId);
                            const members = freshGroup?.members || [];
                            if (!members.length) throw new Error(t('group_members_not_loaded'));
                            const encryptedMap = {};
                            for (const addr of members) {
                                const pubKeyB64 = await window.getPubKey(addr);
                                const pubKeyBytes = DarkCrypto._fromBase64(pubKeyB64);
                                const shared = await DarkCrypto.getSharedSecret(keys.ecdhPrivateKey, pubKeyBytes);
                                const { ciphertext, iv } = await DarkCrypto.encryptAES(shared, trimmed);
                                const enc = {
                                    ciphertext: DarkCrypto._arrayBufferToBase64(ciphertext),
                                    iv: DarkCrypto._toBase64(iv)
                                };
                                encryptedMap[addr] = { text: enc, sender_pubkey: senderPub };
                                if (addr === State.userAddress) encryptedMap[addr].self_text = { ...enc };
                            }
                            body.encrypted_map = encryptedMap;
                        } else {
                            if (!chatAddress) throw new Error(t('edit_failed'));
                            const pubRes = await fetch(`/get_public_key/${chatAddress}`);
                            if (!pubRes.ok) throw new Error(t('recipient_pubkey_not_found'));
                            const pubData = await pubRes.json();
                            const recipientPubKeyBytes = DarkCrypto._fromBase64(pubData.public_key);
                            const shared = await DarkCrypto.getSharedSecret(keys.ecdhPrivateKey, recipientPubKeyBytes);
                            const enc = await DarkCrypto.encryptAES(shared, trimmed);
                            const selfShared = await DarkCrypto.getSharedSecret(keys.ecdhPrivateKey, keys.compressedPubKey);
                            const selfEnc = await DarkCrypto.encryptAES(selfShared, trimmed);
                            body.payload = {
                                text: {
                                    ciphertext: DarkCrypto._arrayBufferToBase64(enc.ciphertext),
                                    iv: DarkCrypto._toBase64(enc.iv)
                                },
                                self_text: {
                                    ciphertext: DarkCrypto._arrayBufferToBase64(selfEnc.ciphertext),
                                    iv: DarkCrypto._toBase64(selfEnc.iv)
                                },
                                sender_pubkey: senderPub
                            };
                        }

                        const res = await fetch('/edit_message', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify(body)
                        });
                        if (res.ok) {
                            applyMessageEditLocally(msgId, trimmed, chatAddress);
                            window.NotificationManager?.showToast(t('message_edited'), 'success');
                        } else {
                            let errText = '';
                            try { errText = (await res.json()).error || ''; } catch (e) {}
                            window.NotificationManager?.showToast(errText || t('edit_failed'), 'error');
                        }
                    } catch (err) {
                        console.error('Edit error:', err);
                        window.NotificationManager?.showToast(err?.message || t('edit_failed'), 'error');
                    }
                }
            },
            { separator: true },
            {
                icon: isPinned ? CTX_ICONS.unpin : CTX_ICONS.pin,
                label: isPinned ? t('unpin_message') : t('pin_message'),
                onClick: () => {
                    const chatAddress = (window.State && State.currentChatAddress) || '';
                    // Pinning from a preview / closed chat: remember the request
                    // and open the owning conversation first - the pin is then
                    // applied automatically (see _tryConsumePendingPin).
                    if (!chatAddress) {
                        const targetAddr = resolveMessageChatAddress(msgId);
                        if (targetAddr) {
                            try { localStorage.setItem('_pendingPin', JSON.stringify({ chat: targetAddr, messageId: msgId })); } catch (e) {}
                            if (window.selectConversation) {
                                Promise.resolve(window.selectConversation(
                                    targetAddr,
                                    (document.querySelector(`.conversation-item[data-address="${CSS.escape(targetAddr)}"]`)?.querySelector('.name')?.textContent) || '',
                                    targetAddr.startsWith('group:')
                                )).then(() => window._tryConsumePendingPin());
                            } else {
                                window.location.href = '/chat?start_with=' + encodeURIComponent(targetAddr);
                            }
                        } else {
                            window.NotificationManager?.showToast(t('open_chat_first'), 'warning');
                        }
                        return;
                    }
                    if (isPinned) {
                        // Открепление текущего сообщения
                        window.setPinnedForChat(chatAddress, null);
                        messageEl.classList.remove('pinned-highlight');
                        messageEl.classList.remove('pinned');
                        // Refresh the floating pinned bar so it disappears immediately.
                        if (window.updatePinnedMessageBar) window.updatePinnedMessageBar(chatAddress);
                        window.NotificationManager?.showToast(t('unpinned_message'), 'success');
                    } else {
                        // Закрепление: один закреп на чат (сохраняется и на сервере)
                        window.setPinnedForChat(chatAddress, {
                            messageId: msgId,
                            content: messageContent.substring(0, 100),
                            timestamp: Date.now()
                        });
                        document.querySelectorAll('.message.pinned').forEach(el => el.classList.remove('pinned'));
                        messageEl.classList.add('pinned');
                        messageEl.classList.add('pinned-highlight');
                        setTimeout(() => messageEl.classList.remove('pinned-highlight'), 2000);
                        window.NotificationManager?.showToast(t('pinned_message'), 'success');
                    }
                }
            },
            {
                icon: CTX_ICONS.trash,
                title: t('delete_message'),
                label: t('delete'),
                danger: true,
                hidden: !isOwn,
                onClick: () => doDeleteMessage(msgId)
            }
        ];
    }

    // Правый клик по сообщению (делегирование — работает и для новых сообщений из WebSocket)
    document.addEventListener('contextmenu', (e) => {
        const messageEl = e.target.closest('.message');
        if (!messageEl || !window.ContextMenu) return;
        // Text-selection mode: allow the browser's native copy menu.
        if (messageEl.classList.contains('ctx-text-select')) return;
        // Never open a second menu when one is already active (fixes the
        // "double context menu" seen on some Android long-press combos).
        if (window.ContextMenu.isOpen()) return;
        e.preventDefault();
        const items = buildMessageMenuItems(messageEl);
        if (!items) return;
        window.ContextMenu.open(items, { x: e.clientX, y: e.clientY }, { target: messageEl });
    }, { passive: false });

    // Долгое нажатие по сообщению (тач/стикус) — вешаем при создании элемента
    window.bindMessageHold = function (messageEl) {
        if (!messageEl || !window.ContextMenu || messageEl._ctxBound) return;
        messageEl._ctxBound = true;
        window.ContextMenu.bind(messageEl, () => {
            if (window.ContextMenu.isOpen()) return null;
            return buildMessageMenuItems(messageEl);
        });
    };

    // Очистка кэша сообщений при удалении
    window.clearMessageCacheForId = function (chatId, msgId) {
        if (!chatId || !window.messagesCache) return;
        const arr = window.messagesCache.get(chatId);
        if (arr) {
            const idx = arr.findIndex(m => String(m.id) === String(msgId));
            if (idx >= 0) arr.splice(idx, 1);
            const idSet = window._messageIdSets?.get(chatId);
            if (idSet) { idSet.delete(parseInt(msgId)); idSet.delete(msgId); }
        }
    };

    // Unpin button: делегирование от document. Прямой обработчик на кнопке
    // терялся, потому что updatePinnedMessageBar клонирует .pinned-bar-inner.
    document.addEventListener('click', function (e) {
        const btn = e.target && e.target.closest ? e.target.closest('#unpinMessageBtn') : null;
        if (!btn) return;
        e.preventDefault();
        const chatAddress = State.currentChatAddress;
        if (chatAddress) window.unpinMessage(chatAddress);
    });

    document.addEventListener('DOMContentLoaded', initChatActions);
    window.sendMessage = sendMessage;
    window.handleFileSelection = handleFileSelection;
    window.openNewChatModal = openNewChatModal;
    window.closeNewChatModal = closeNewChatModal;
    window.startNewChat = startNewChat;
    window.autoResizeTextarea = autoResizeTextarea;
    window.updateSendButtonVisibility = updateSendButtonVisibility;
    window.getMessageText = getMessageText;

    // Theme toggle/init lives in shared-ui.js (global, delegated, SPA-safe).

    // Search chats function — respects archived conversations and the
    // archive toggle state (archived items are hidden unless expanded).
    window.filterChats = function(query) {
        const list = document.getElementById('conversationsList');
        if (!list) return;
        const items = list.querySelectorAll('.conversation-item');
        const lowerQuery = String(query || '').trim().toLowerCase();
        const archiveExpanded = list.dataset.archiveOpen === '1';
        let visibleCount = 0;

        items.forEach(item => {
            const name = (item.querySelector('.name')?.textContent || '').toLowerCase();
            const meta = (item.querySelector('.meta')?.textContent || '').toLowerCase();
            const address = (item.dataset.address || '').toLowerCase();
            const isArchived = item.dataset.archived === '1';
            const matches = !lowerQuery || name.includes(lowerQuery) || meta.includes(lowerQuery) || address.includes(lowerQuery);
            // While searching, archived matches are shown too so nothing is "lost".
            const archivedAllowed = !isArchived || archiveExpanded || !!lowerQuery;
            const visible = matches && archivedAllowed;
            item.style.display = visible ? '' : 'none';
            if (visible) visibleCount++;
        });

        // Hide the archive toggle while a query is active if nothing archived matches.
        const toggle = list.querySelector('.archive-toggle');
        if (toggle) {
            if (lowerQuery) {
                const anyArchivedMatch = Array.from(items).some(item =>
                    item.dataset.archived === '1' && item.style.display !== 'none');
                toggle.style.display = anyArchivedMatch ? '' : 'none';
            } else {
                toggle.style.display = '';
            }
        }

        let empty = list.querySelector('.search-empty');
        if (lowerQuery && visibleCount === 0 && !list.querySelector('.empty-state')) {
            if (!empty) {
                empty = document.createElement('p');
                empty.className = 'search-empty text-muted text-center';
                const lang = String((window.i18next && i18next.language) || document.documentElement.lang || 'en').slice(0, 2);
                empty.textContent = lang === 'ru' ? 'Ничего не найдено' : 'Nothing found';
                list.appendChild(empty);
            }
        } else if (empty) {
            empty.remove();
        }
    };

    // ========== Reply quote (WhatsApp-style) ==========
    // Attaches a clickable quote chip above the input; clicking scrolls to and
    // highlights the original message. The quoted text is sent together with
    // the new message as a markdown blockquote prefixed by the sender name.
    window.getReplyQuote = function () { return _replyQuote; };

    // Robustly find the message element by id (supports data-message-id,
    // data-id and the #msg-<id> convention used across the app).
    function findMessageEl(msgId) {
        if (msgId === undefined || msgId === null || msgId === '') return null;
        const s = String(msgId);
        let el = document.getElementById('msg-' + s);
        if (!el) el = document.querySelector(`.message[data-message-id="${CSS.escape(s)}"]`);
        if (!el) el = document.querySelector(`.message[data-id="${CSS.escape(s)}"]`);
        return el;
    }
    window.findMessageEl = findMessageEl;

    // Resolve the conversation address a message belongs to: the currently
    // open chat first, then the owning list item (contacts preview), then the
    // message's own sender dataset.
    function resolveMessageChatAddress(msgId) {
        const cur = window.State?.currentChatAddress;
        if (cur) return cur;
        const el = findMessageEl(msgId);
        if (el) {
            const item = el.closest('.conversation-item');
            if (item && item.dataset.address) return item.dataset.address;
            if (el.dataset.chatAddress) return el.dataset.chatAddress;
            if (el.dataset.sender) return el.dataset.sender;
        }
        return '';
    }

    // Attach the reply chip as soon as the message input exists. Used after
    // an SPA navigation or a full page reload (the old code waited for the
    // quoted message to be *rendered*, which never happens for messages from
    // older history pages - that was the main reason "Reply" silently did
    // nothing). Also consumes any pending pin request saved before a reload.
    function _ensureReplyAttached(payload, tries) {
        tries = tries || 0;
        const ta = document.getElementById('messageContent');
        if (ta && typeof window.attachReplyQuote === 'function') {
            const p = window._pendingReply || payload;
            window._pendingReply = null;
            try { sessionStorage.removeItem('_replyRetry'); } catch (e) {}
            window.attachReplyQuote(p);
            return;
        }
        if (tries >= 100) { // ~8s: give up quietly instead of hanging forever
            window._pendingReply = null;
            try { sessionStorage.removeItem('_replyRetry'); } catch (e) {}
            return;
        }
        setTimeout(() => _ensureReplyAttached(payload, tries + 1), 80);
    }

    window.attachReplyQuote = function ({ messageId, sender, text }) {
        // Guard against being called with no payload at all (would previously
        // throw a TypeError and make the menu click look dead).
        if (!arguments.length || arguments[0] == null) return;
        messageId = messageId ?? '';
        const textarea = document.getElementById('messageContent');
        const panel = document.getElementById('chatPanel');
        // On mobile the chat panel is toggled via inline display styles
        // (showChatPanel in chat.html) - open it so the reply chip and input
        // are actually visible before attaching the quote.
        if (panel && window.innerWidth <= 820 && typeof window.showChatPanel === 'function') {
            window.showChatPanel();
        }
        if (panel) panel.classList.add('open');

        const chatAddress = window.State?.currentChatAddress;
        // No chat open (or the AI assistant is open, where replies make no
        // sense): open the conversation that owns the quoted message first,
        // then attach the chip. We do NOT require the message itself to be
        // rendered - only the input must exist (see _ensureReplyAttached).
        if (!textarea || !chatAddress) {
            const targetAddr = resolveMessageChatAddress(messageId);
            if (targetAddr) {
                window._pendingReply = { messageId, sender, text };
                if (window.selectConversation) {
                    Promise.resolve(window.selectConversation(
                        targetAddr,
                        (document.querySelector(`.conversation-item[data-address="${CSS.escape(targetAddr)}"]`)?.querySelector('.name')?.textContent) || '',
                        targetAddr.startsWith('group:')
                    )).finally(() => _ensureReplyAttached({ messageId, sender, text }));
                } else {
                    window.location.href = '/chat?start_with=' + encodeURIComponent(targetAddr);
                }
                return;
            }
            if (!textarea) {
                // The page has no chat markup at all (contacts/groups/etc.):
                // navigate to /chat (SPA if possible) and attach once ready.
                const payload = { messageId, sender, text };
                window._pendingReply = payload;
                try { sessionStorage.setItem('_replyRetry', JSON.stringify(payload)); } catch (e) {}
                try {
                    if (window.spaNavigate) window.spaNavigate('/chat');
                    else window.location.href = '/chat?reply=' + encodeURIComponent(messageId || '');
                } catch (e) {
                    window.location.href = '/chat?reply=' + encodeURIComponent(messageId || '');
                }
                _ensureReplyAttached(payload);
                return;
            }
            // Chat address unknown and input exists - just attach locally.
        }
        if (!textarea) return; // safety: input vanished mid-flow
        if (textarea.offsetParent === null) {
            // Input exists but is inside a hidden container - make it visible:
            // clear legacy inline display:none set by AI-chat switching,
            // force-open the chat panel, and fall back to enabling the field.
            const area = textarea.closest('.input-area');
            if (area) area.style.display = '';
            textarea.style.display = '';
            if (panel) {
                panel.style.display = '';
                panel.classList.add('open');
            }
            if (window.innerWidth <= 820 && typeof window.showChatPanel === 'function') {
                window.showChatPanel();
            }
        }
        // The input may be disabled until a chat is fully opened - enable it so
        // the user can type the reply immediately (WhatsApp behaviour).
        textarea.disabled = false;
        textarea.readOnly = false;
        _replyQuote = { messageId: String(messageId || ''), sender: sender || '', text: text || '' };

        let box = document.getElementById('replyQuoteBox');
        if (!box) {
            box = document.createElement('div');
            box.id = 'replyQuoteBox';
            box.className = 'reply-quote-box';
            // Insert as the FIRST child of the .input-area form so the chip
            // sits inside the rounded input bubble, above the text line.
            const area = textarea.closest('.input-area');
            const wrapper = textarea.closest('.input-wrapper');
            const container = area || (wrapper ? wrapper.parentNode : textarea.parentNode);
            container.insertBefore(box, container.firstChild);
        }
        const shortText = (_replyQuote.text || '').replace(/\s+/g, ' ').slice(0, 120);
        box.innerHTML = `
            <div class="reply-quote-bar"></div>
            <div class="reply-quote-body">
                <div class="reply-quote-sender">${escapeHtml(_replyQuote.sender || t('reply'))}</div>
                <div class="reply-quote-text truncate">${escapeHtml(shortText)}</div>
            </div>
            <button type="button" class="reply-quote-close" aria-label="Cancel reply"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>`;
        box.dataset.messageId = String(_replyQuote.messageId || '');
        box.classList.add('active');
        box.querySelector('.reply-quote-body').addEventListener('click', () => {
            window.scrollToAndHighlightMessage(_replyQuote.messageId);
        });
        box.querySelector('.reply-quote-close').addEventListener('click', () => window.clearReplyQuote());

        textarea.focus();
        if (window.autoResizeTextarea) window.autoResizeTextarea(textarea);
        if (window.updateSendButtonVisibility) window.updateSendButtonVisibility();

        // Highlight the source message like WhatsApp does when replying
        window.scrollToAndHighlightMessage(_replyQuote.messageId);
    };

    window.clearReplyQuote = function () {
        _replyQuote = null;
        const box = document.getElementById('replyQuoteBox');
        if (box) { box.remove(); }
        if (window.updateSendButtonVisibility) window.updateSendButtonVisibility();
    };

    // Consume a reply request saved before a fallback full page reload
    // (?reply=<id> or sessionStorage payload) once the chat page is ready.
    window._tryConsumePendingReply = function () {
        let id = '';
        try { id = new URLSearchParams(location.search).get('reply') || ''; } catch (e) {}
        let payload = null;
        try { payload = JSON.parse(sessionStorage.getItem('_replyRetry') || 'null'); } catch (e) {}
        if (!id && !payload) return false;
        const el = id ? (document.getElementById('msg-' + id) ||
            Array.from(document.querySelectorAll('.message')).find(m => String(m.dataset.messageId) === String(id))) : null;
        if (el) {
            const content = (window.getMessageText ? window.getMessageText(el) : (el.querySelector('.message-content')?.textContent || ''));
            const sender = el.querySelector('.content strong')?.textContent || '';
            try { sessionStorage.removeItem('_replyRetry'); } catch (e) {}
            window.attachReplyQuote({ messageId: el.dataset.messageId || id, sender, text: content });
            try { history.replaceState({}, '', '/chat'); } catch (e) {}
            return true;
        }
        if (payload) {
            try { sessionStorage.removeItem('_replyRetry'); } catch (e) {}
            window.attachReplyQuote(payload);
            try { history.replaceState({}, '', '/chat'); } catch (e) {}
            return true;
        }
        return false;
    };
    setTimeout(() => { try { window._tryConsumePendingReply(); } catch (e) {} }, 600);
    setTimeout(() => { try { window._tryConsumePendingReply(); } catch (e) {} }, 2500);

    // Consume a pin request saved when "Pin" was used from a preview / closed
    // chat: applies it to the owning conversation once that chat is open.
    window._tryConsumePendingPin = function () {
        let req = null;
        try { req = JSON.parse(localStorage.getItem('_pendingPin') || 'null'); } catch (e) {}
        if (!req || !req.chat) return false;
        const cur = (window.State && State.currentChatAddress) || '';
        if (cur !== req.chat) return false;
        try { localStorage.removeItem('_pendingPin'); } catch (e) {}
        const el = findMessageEl(req.messageId);
        const content = el ? getMessageText(el) : '';
        window.setPinnedForChat(req.chat, {
            messageId: String(req.messageId),
            content: content.substring(0, 100),
            timestamp: Date.now()
        });
        if (el) {
            document.querySelectorAll('.message.pinned').forEach(x => x.classList.remove('pinned'));
            el.classList.add('pinned');
        }
        window.NotificationManager?.showToast(t('pinned_message'), 'success');
        return true;
    };
    setTimeout(() => { try { window._tryConsumePendingPin(); } catch (e) {} }, 800);
    setTimeout(() => { try { window._tryConsumePendingPin(); } catch (e) {} }, 2800);

    // Scroll to a message and highlight it. If the message is not rendered yet
    // (old history page), reuse jumpToPinnedMessage which loads older pages.
    window.scrollToAndHighlightMessage = async function (msgId) {
        if (!msgId) return;
        const el = findMessageEl(msgId);
        if (el) {
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            el.classList.add('msg-highlight');
            setTimeout(() => el.classList.remove('msg-highlight'), 2200);
            return;
        }
        if (window.jumpToPinnedMessage) {
            try { await window.jumpToPinnedMessage(msgId); } catch (e) {}
        }
    };

    // Compose outgoing text with the quote prefix, then clear the chip
    // Ответ теперь передаётся полем reply_to_id (см. sendMessage), а не текстом-цитатой.
    window.consumeReplyQuote = function (userText) {
        if (!_replyQuote) return userText;
        window.clearReplyQuote();
        return userText;
    };

    // Pinned message bar (single source of truth: localStorage pinned_<chat>)
    // Telegram-style floating pill under the chat header. Clicking it scrolls
    // to the pinned message; if the message is not loaded yet (old history),
    // the chat is reloaded from the server so the message can be found.
    window.updatePinnedMessageBar = function(chatAddress) {
        const bar = document.getElementById('pinnedMessagesBar');
        const preview = document.getElementById('pinnedMessagePreview');
        const label = document.getElementById('pinnedMessageLabel');
        if (!bar || !preview) return;

        let data = null;
        try {
            const raw = localStorage.getItem('pinned_' + chatAddress);
            data = raw ? JSON.parse(raw) : null;
        } catch (e) { data = null; }

        if (data && data.messageId) {
            if (label) label.textContent = t('pinned_message') || 'Pinned message';
            preview.textContent = data.content || '';
            bar.classList.add('active');
            bar.dataset.pinnedMessageId = data.messageId;

            const inner = bar.querySelector('.pinned-bar-inner');
            // Remove old handler before attaching a new one (avoid duplicates)
            const fresh = inner.cloneNode(true);
            inner.parentNode.replaceChild(fresh, inner);
            const textBtn = fresh.querySelector('.pinned-bar-text');
            if (textBtn) {
                textBtn.style.cursor = 'pointer';
                textBtn.addEventListener('click', () => jumpToMessage(data.messageId));
            }
        } else {
            bar.classList.remove('active');
            delete bar.dataset.pinnedMessageId;
        }
    };

    // Scroll to a message by id. If it isn't rendered yet (old history, only
    // the last page is loaded), fetch older pages until found (max 10).
    async function jumpToMessage(messageId) {
        const scrollToEl = (el) => {
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            el.classList.add('pinned-highlight');
            setTimeout(() => el.classList.remove('pinned-highlight'), 2000);
        };

        const findEl = () => {
            let el = document.getElementById('msg-' + messageId);
            if (!el) {
                const container = document.getElementById('messagesContainer');
                const msgs = container ? container.querySelectorAll('.message') : [];
                for (const m of msgs) {
                    if (String(m.dataset.messageId) === String(messageId)) { el = m; break; }
                }
            }
            return el;
        };

        let el = findEl();
        if (el) { scrollToEl(el); return; }

        const chatAddress = State.currentChatAddress;
        if (!chatAddress || !window.loadOlderMessages) return;

        for (let attempt = 0; attempt < 10; attempt++) {
            const container = document.getElementById('messagesContainer');
            const first = container ? container.querySelector('.message') : null;
            if (!first) break;
            const oldestId = parseInt(first.dataset.messageId);
            if (!oldestId) break;
            try {
                await window.loadOlderMessages(chatAddress, oldestId);
            } catch (e) { break; }
            el = findEl();
            if (el) { scrollToEl(el); return; }
            // Stop if no older messages were added (beginning of history reached)
            const newFirst = document.getElementById('messagesContainer')?.querySelector('.message');
            if (newFirst && parseInt(newFirst.dataset.messageId) === oldestId) break;
        }
        window.NotificationManager?.showToast(t('message_not_found') || 'Message not found', 'warning');
    }
    window.jumpToPinnedMessage = jumpToMessage;

    // The pinned bar lives in normal flow between the header and messages,
    // so no extra dynamic padding is needed on the messages container.
    function adjustPinnedBarPadding() {
        const container = document.getElementById('messagesContainer');
        if (container && container.style.paddingTop) container.style.paddingTop = '';
    }
    window.adjustPinnedBarPadding = adjustPinnedBarPadding;
    const _origUpdatePinnedBar = window.updatePinnedMessageBar;
    window.updatePinnedMessageBar = function (chatAddress) {
        _origUpdatePinnedBar(chatAddress);
        adjustPinnedBarPadding();
    };

    window.unpinMessage = function(chatAddress) {
        window.setPinnedForChat(chatAddress, null);
    };
})();
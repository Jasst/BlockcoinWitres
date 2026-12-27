// ui.js – полностью интернационализированная версия с разделителями дат и улучшенными статусами
(function() {
    if (window._uiLoaded) return;
    window._uiLoaded = true;

    // Helper for i18n
    function t(key, opts) { return i18next.t(key, opts); }

    // ========== КОНТЕКСТНОЕ МЕНЮ БЕСЕД (ПКМ + долгое нажатие) ==========
    const SHARED = window.CTX_ICONS || {};
    const CONV_ICONS = {
        open:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
        call:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/></svg>',
        user:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>',
        copy:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
        archive:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="5" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"/><path d="M10 12h4"/></svg>',
        unarchive: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5"/><path d="M5 12l7-7 7 7"/></svg>',
        trash:     '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>',
        eyeOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>',
    };

    // ========== АРХИВ БЕСЕД ==========
    // Серверное хранение: таблица hidden_conversations (миграция 12).
    // «В архив» = скрытая беседа; вернуть её можно из раздела «Архив».
    function hiddenChatsKey() {
        return 'hidden_chats_' + ((window.State && State.userAddress) || 'anon');
    }

    // Однократная миграция: беседы, скрытые раньше только в localStorage,
    // переносятся на сервер (станут видны на всех устройствах и их можно вернуть).
    async function migrateLegacyHiddenChats() {
        let legacy = [];
        try { legacy = JSON.parse(localStorage.getItem(hiddenChatsKey()) || '[]'); } catch (e) {}
        if (!legacy.length) return;
        let allOk = true;
        for (const addr of legacy) {
            try {
                const res = await fetch('/hide_conversation', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ chat_with: addr })
                });
                if (!res.ok) allOk = false;
            } catch (e) { allOk = false; }
        }
        if (allOk) localStorage.removeItem(hiddenChatsKey());
    }

    // Удалить чат ТОЛЬКО у себя: история скрывается для этого пользователя,
    // собеседник ничего не теряет. Чат вернётся, когда придёт новое сообщение.
    async function deleteConversation(address, name) {
        const confirmed = await window.showConfirmModal(t('delete_chat'), t('confirm_delete_chat', { name: name || '' }));
        if (!confirmed) return;
        try {
            const res = await fetch('/delete_conversation', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ chat_with: address })
            });
            if (!res.ok) throw new Error('HTTP ' + res.status);
        } catch (err) {
            console.error('delete error:', err);
            window.NotificationManager?.showToast(t('action_failed'), 'error');
            return;
        }
        if (window.State && State.currentChatAddress === address) {
            State.currentChatAddress = null;
            document.getElementById('chatPanel')?.classList.remove('open');
            document.body.classList.remove('chat-open');
            const box = document.getElementById('messagesContainer');
            if (box) box.innerHTML = '';
        }
        window.clearMessageCache?.(address);
        window.NotificationManager?.showToast(t('chat_deleted'), 'success');
        loadConversations();
    }

    async function setArchived(address, archived) {
        const url = archived ? '/hide_conversation' : '/unhide_conversation';
        try {
            const res = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ chat_with: address })
            });
            if (!res.ok) throw new Error('HTTP ' + res.status);
        } catch (err) {
            console.error('archive error:', err);
            window.NotificationManager?.showToast(t('action_failed'), 'error');
            return;
        }
        window.NotificationManager?.showToast(t(archived ? 'chat_archived' : 'chat_unarchived'), 'success');
        if (archived && window.State && State.currentChatAddress === address) {
            State.currentChatAddress = null;
            document.getElementById('chatPanel')?.classList.remove('open');
            document.body.classList.remove('chat-open');
        }
        loadConversations();
    }


    function bindConversationHold(item, address, displayName, isGroup) {
        if (!window.ContextMenu || !address) return;
        ContextMenu.bind(item, () => {
            const archived = item.dataset.archived === '1';
            const items = [
                { icon: CONV_ICONS.open, label: t('open_chat'), onClick: () => window.selectConversation(address, displayName, isGroup) },
            ];
            if (!isGroup) {
                items.push(
                    { icon: CONV_ICONS.call, label: t('call'), onClick: () => {
                        if (window.CallManager && typeof window.CallManager.makeCall === 'function') {
                            window.CallManager.makeCall(address, false, displayName);
                        } else if (window.NotificationManager) {
                            window.NotificationManager.showToast(t('calls_not_available'), 'warning');
                        }
                    } },
                    { icon: CONV_ICONS.user, label: t('add_to_contacts'), onClick: () => {
                        window.location.href = '/contacts?start_with=' + encodeURIComponent(address) + '&name=' + encodeURIComponent(displayName);
                    } }
                );
            }
            items.push(
                { icon: CONV_ICONS.copy, label: t('copy_address'), onClick: () => {
                    const done = () => window.NotificationManager && window.NotificationManager.showToast(t('copied_to_clipboard'), 'success');
                    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(address).then(done).catch(done);
                    else done();
                } },
                { separator: true },
                { icon: archived ? CONV_ICONS.unarchive : CONV_ICONS.archive,
                  label: archived ? t('unarchive_chat') : t('archive_chat'),
                  onClick: () => setArchived(address, !archived) },
                { icon: CONV_ICONS.trash, label: t('delete_chat'), danger: true,
                  onClick: () => deleteConversation(address, displayName) }
            );
            return items;
        });
    }
    window.bindConversationHold = bindConversationHold;

    // ========== ФОРМАТИРОВАНИЕ ДАТ ДЛЯ РАЗДЕЛИТЕЛЕЙ ==========
    function formatDateDivider(timestamp) {
        const date = new Date(timestamp * 1000);
        const now = new Date();
        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const yesterday = new Date(today);
        yesterday.setDate(yesterday.getDate() - 1);

        const msgDate = new Date(date.getFullYear(), date.getMonth(), date.getDate());

        if (msgDate.getTime() === today.getTime()) return t('today');
        if (msgDate.getTime() === yesterday.getTime()) return t('yesterday');

        return date.toLocaleDateString(undefined, {
            day: 'numeric',
            month: 'long',
            year: (date.getFullYear() !== now.getFullYear() ? 'numeric' : undefined)
        });
    }

    function renderMessagesWithSeparators(container, messages) {
        if (!container || !messages.length) return;
        let lastDateKey = null;
        const fragment = document.createDocumentFragment();
        // Messages are built inside a detached fragment, so document.getElementById
        // cannot find the referenced message while rendering — pass a lookup map.
        const byId = new Map(messages.map(m => [String(m.id), m]));
        for (const msg of messages) {
            const msgDate = new Date(msg.timestamp * 1000);
            const dateKey = `${msgDate.getFullYear()}-${msgDate.getMonth()}-${msgDate.getDate()}`;
            if (lastDateKey !== dateKey) {
                const divider = document.createElement('div');
                divider.className = 'date-divider';
                divider.textContent = formatDateDivider(msg.timestamp);
                fragment.appendChild(divider);
                lastDateKey = dateKey;
            }
            fragment.appendChild(createMessageElement(msg, byId));
        }
        container.appendChild(fragment);
    }

    function isUserAtBottom(container, threshold = 60) {
        if (!container) return false;
        return container.scrollHeight - container.scrollTop - container.clientHeight <= threshold;
    }

    let _scrollRaf = 0;
    let _scrollTimer = 0;
    let _scrollToken = 0;

    function scrollToBottomReliable(container, behavior = 'auto') {
        if (!container) return;
        const token = ++_scrollToken;
        const jump = () => {
            if (token !== _scrollToken) return;
            const st = _scrollState.get(container);
            // If the user scrolled away from the bottom after this call was
            // scheduled, don't yank them back (cancels delayed rAF/timeout jumps).
            if (st && st.autoStick === false) return;
            container.scrollTop = container.scrollHeight;
        };
        if (behavior === 'smooth') {
            try {
                container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
            } catch (e) { jump(); }
            clearTimeout(_scrollTimer);
            _scrollTimer = setTimeout(jump, 280);
            return;
        }
        jump();
        if (_scrollRaf) cancelAnimationFrame(_scrollRaf);
        _scrollRaf = requestAnimationFrame(() => {
            _scrollRaf = 0;
            jump();
            clearTimeout(_scrollTimer);
            _scrollTimer = setTimeout(jump, 70);
        });
    }

    // Per-container scroll state: tracks whether we should keep sticking to the bottom.
    const _scrollState = new WeakMap();
    function getScrollState(container) {
        if (!container) return { autoStick: true };
        let st = _scrollState.get(container);
        if (!st) {
            st = { autoStick: true, bound: false };
            _scrollState.set(container, st);
        }
        if (!st.bound) {
            st.bound = true;
            container.addEventListener('scroll', () => {
                const atBottom = isUserAtBottom(container, 80);
                if (atBottom) {
                    st.autoStick = true;
                    hideNewMessagesBadge();
                } else if (container.scrollHeight > container.clientHeight + 4) {
                    st.autoStick = false;
                }
            }, { passive: true });
            // Images/media loaded after a message can change height: keep bottom pinned.
            container.addEventListener('load', (e) => {
                const tag = e.target && e.target.tagName;
                if (tag !== 'IMG' && tag !== 'VIDEO' && tag !== 'AUDIO') return;
                if (st.autoStick) {
                    requestAnimationFrame(() => {
                        if (st.autoStick) container.scrollTop = container.scrollHeight;
                    });
                }
            }, true);
        }
        return st;
    }

    function hideNewMessagesBadge() {
        const badge = document.getElementById('newMessagesBadge');
        if (badge) badge.remove();
    }

    function smartScrollToBottom(container, force = false) {
        if (!container) return;
        const st = getScrollState(container);
        if (force || st.autoStick || isUserAtBottom(container, 80)) {
            st.autoStick = true;
            scrollToBottomReliable(container, 'auto');
        } else {
            showNewMessagesBadge();
        }
    }

    function showNewMessagesBadge() {
        if (document.getElementById('newMessagesBadge')) return;
        const badge = document.createElement('button');
        badge.id = 'newMessagesBadge';
        badge.type = 'button';
        badge.className = 'new-messages-badge';
        badge.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14"/><path d="M19 12l-7 7-7-7"/></svg><span>${t('new_messages_badge')}</span>`;
        badge.onclick = () => {
            const c = document.getElementById('messagesContainer');
            if (c) {
                getScrollState(c).autoStick = true;
                scrollToBottomReliable(c, 'auto');
            }
            badge.remove();
        };
        // Anchor inside the chat panel (it has position: relative in CSS).
        const anchor = document.querySelector('.chat-panel') || document.querySelector('.chat-layout') || document.body;
        if (anchor) anchor.appendChild(badge);
        setTimeout(() => badge.remove(), 15000);
    }

    function removeDuplicateDateDividers(container) {
        if (!container) return;
        const seen = new Set();
        container.querySelectorAll('.date-divider').forEach(el => {
            const key = el.textContent || '';
            if (seen.has(key)) el.remove();
            else seen.add(key);
        });
    }

    let _loadingOlder = false;

    async function loadOlderMessages(chatId, beforeId) {
        const container = document.getElementById('messagesContainer');
        if (!container || _loadingOlder || !chatId) return;
        if (State.currentChatAddress !== chatId) return;
        const beforeNum = parseInt(beforeId, 10);
        if (!beforeNum) return;
        _loadingOlder = true;
        try {
            const res = await fetch(`/get_conversation?with=${encodeURIComponent(chatId)}&before_id=${beforeNum}&limit=30`);
            if (!res.ok) throw new Error('Failed');
            const data = await res.json();
            if (State.currentChatAddress !== chatId) return;
            if (data.messages?.length) {
                const olderMessages = [];
                for (const msg of data.messages) {
                    if (container.querySelector(`.message[data-message-id="${CSS.escape(String(msg.id))}"]`)) continue;
                    try {
                        const decrypted = await window.processMessageDecryption(msg);
                        olderMessages.push(decrypted);
                    } catch (e) {
                        olderMessages.push({ ...msg, content: t('decrypt_error'), isDecrypted: false });
                    }
                }
                if (olderMessages.length && State.currentChatAddress === chatId) {
                    window.addMessagesToCache(chatId, olderMessages, 'start');
                    const prevHeight = container.scrollHeight;
                    const prevTop = container.scrollTop;
                    const fragment = document.createDocumentFragment();
                    renderMessagesWithSeparators(fragment, olderMessages);
                    const firstChild = container.firstChild;
                    if (firstChild) container.insertBefore(fragment, firstChild);
                    else container.appendChild(fragment);
                    removeDuplicateDateDividers(container);
                    // Preserve the user's reading position when older history is prepended.
                    const delta = container.scrollHeight - prevHeight;
                    container.scrollTop = prevTop + delta;
                    try {
                        const pin = window.getPinnedForChat ? window.getPinnedForChat(chatId) : null;
                        if (pin) {
                            const pe = document.getElementById('msg-' + pin.messageId);
                            if (pe) pe.classList.add('pinned');
                        }
                    } catch (e) {}
                    const firstMsgId = olderMessages[0]?.id;
                    if (firstMsgId) {
                        const cur = parseInt(State.lastKnownMessageId, 10) || 0;
                        State.lastKnownMessageId = cur ? Math.min(cur, firstMsgId) : firstMsgId;
                    }
                    setupTopObserver();
                }
            }
        } catch (e) { console.error('Older messages error:', e); }
        finally { _loadingOlder = false; }
    }

    function setupTopObserver() {
        if (State.topObserver) { State.topObserver.disconnect(); State.topObserver = null; }
        const container = document.getElementById('messagesContainer');
        if (!container) return;
        const firstMsg = container.querySelector('.message');
        if (!firstMsg) return;
        const chatId = State.currentChatAddress;
        if (!chatId) return;
        State.topObserver = new IntersectionObserver((entries) => {
            if (!entries[0].isIntersecting) return;
            if (State.currentChatAddress !== chatId) return;
            const currentFirst = container.querySelector('.message');
            if (!currentFirst) return;
            const oldestId = parseInt(currentFirst.dataset.messageId, 10);
            if (oldestId) loadOlderMessages(chatId, oldestId);
        }, { root: container, rootMargin: '120px 0px 0px 0px', threshold: 0 });
        State.topObserver.observe(firstMsg);
    }

    function createMessageElement(msg, contextById) {
        const messageDiv = document.createElement('div');
        messageDiv.id = 'msg-' + msg.id;
        const ownClass = msg.is_mine ? 'message-own' : '';
        messageDiv.className = `message ${msg.is_mine ? 'sent' : 'received'} ${ownClass} animate-fade`;
        messageDiv.dataset.messageId = msg.id;
        messageDiv.dataset.id = msg.id;
        if (msg.timestamp) messageDiv.dataset.timestamp = msg.timestamp;
        if (msg.is_mine) messageDiv.dataset.status = msg.status || 'sent';
        else messageDiv.dataset.status = msg.status || 'delivered';
        try {
            const pin = window.getPinnedForChat && window.getPinnedForChat(State.currentChatAddress);
            if (pin && String(pin.messageId) === String(msg.id)) messageDiv.classList.add('pinned');
        } catch (e) {}

        const senderName = msg.is_mine || !State.currentChatIsGroup
            ? ''
            : '<strong>' + Utils.escapeHtml(msg.sender_name || (msg.sender ? msg.sender.slice(0,10)+'…' : '')) + '</strong><br>';

        let mediaHtml = '';
        if (msg.image) {
            let imageUrl = msg.image;
            if (!imageUrl.startsWith('data:image') && !imageUrl.startsWith('http'))
                imageUrl = 'data:image/jpeg;base64,' + imageUrl;
            mediaHtml = `<img src="${Utils.escapeHtml(imageUrl)}" data-image-url="${Utils.escapeHtml(imageUrl)}" class="chat-image" alt="Image" loading="lazy" style="cursor:pointer;max-width:100%;border-radius:6px;margin:4px 0;">`;
        }
        if (msg.fileUrl && msg.fileKey && msg.fileIv) {
            const safeUrl = Utils.escapeHtml(msg.fileUrl);
            const safeKey = Utils.escapeHtml(msg.fileKey);
            const safeIv = Utils.escapeHtml(msg.fileIv);
            const safeType = Utils.escapeHtml(msg.fileType || '');
            mediaHtml = `<div class="file-attachment" data-url="${safeUrl}"
                         data-key="${safeKey}" data-iv="${safeIv}" data-type="${safeType}">
                         <span>${t('decrypting')}</span></div>`;
            setTimeout(() => decryptAndShowAttachment(messageDiv), 0);
        }

        // Ответ на сообщение: цитата, ссылка на исходное. Сначала ищем
        // отрисованный элемент, затем — в текущем пакете/кэше сообщений
        // (при первой отрисовке история строится в detached-фрагменте).
        let replyHtml = '';
        if (msg.reply_to_id) {
            const refId = String(msg.reply_to_id);
            const refEl = document.getElementById('msg-' + refId);
            let refText = '';
            let refSender = '';
            if (refEl) {
                refText = refEl.querySelector('.content p')?.textContent || '';
                refSender = refEl.querySelector('.content strong')?.textContent || '';
                // В личном чате имени в сообщении нет: подставляем «Вы» или имя собеседника
                if (!refSender) {
                    refSender = (refEl.classList.contains('sent') || refEl.classList.contains('message-own'))
                        ? t('you')
                        : (document.getElementById('currentChatName')?.textContent || '');
                }
            } else {
                let refMsg = contextById ? contextById.get(refId) : null;
                if (!refMsg && window.getCachedMessages && State.currentChatAddress) {
                    try {
                        refMsg = window.getCachedMessages(State.currentChatAddress)
                            .find(m => String(m.id) === refId) || null;
                    } catch (e) {}
                }
                if (refMsg) {
                    refText = refMsg.content || '';
                    if (refMsg.is_mine) {
                        refSender = t('you');
                    } else if (State.currentChatIsGroup) {
                        refSender = refMsg.sender_name || (refMsg.sender ? String(refMsg.sender).slice(0, 10) + '…' : '');
                    } else {
                        refSender = document.getElementById('currentChatName')?.textContent || refMsg.sender_name || '';
                    }
                }
            }
            replyHtml = `<div class="reply-ref" data-reply-to="${Utils.escapeHtml(refId)}">` +
                `<div class="reply-ref-bar"></div><div class="reply-ref-body">` +
                `<div class="reply-ref-sender">${Utils.escapeHtml(refSender || t('reply'))}</div>` +
                `<div class="reply-ref-text">${Utils.escapeHtml(refText.slice(0, 120) || t('message'))}</div>` +
                `</div></div>`;
        }

        const timeStr = Utils.formatTimestamp(msg.timestamp);
        const safeId = Utils.escapeHtml(String(msg.id));
        const deleteBtn = msg.is_mine && !String(msg.id).startsWith('temp')
            ? `<button type="button" class="delete-btn" data-id="${safeId}" title="${t('delete')}" aria-label="${t('delete')}"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg></button>`
            : '';
        let statusHtml = '';
        if (msg.is_mine) {
            const st = msg.status || 'sent';
            let cls = 'msg-status--sent';
            if (st === 'delivered') cls = 'msg-status--delivered';
            else if (st === 'read') cls = 'msg-status--read';
            statusHtml = `<span class="msg-status ${cls}" aria-hidden="true"></span>`;
        }

        const editedHtml = msg.edited
            ? `<span class="msg-edited-tag">${Utils.escapeHtml(t('edited'))}</span>`
            : '';
        messageDiv.innerHTML = `<div class="content">${senderName}${replyHtml}<p>${Utils.escapeHtml(msg.content || '')}</p>${editedHtml}
                               ${mediaHtml}
                               <div class="meta">
                                 <span class="meta-time">${timeStr}</span>
                                 ${deleteBtn}
                                 ${statusHtml}
                               </div></div>`;
        const chatImage = messageDiv.querySelector('img.chat-image');
        if (chatImage) {
            chatImage.addEventListener('click', () => {
                if (typeof window.openImageModal === 'function') {
                    window.openImageModal(chatImage.dataset.imageUrl || '');
                }
            });
        }
        // Long press (touch) opens the same context menu as right click
        if (window.bindMessageHold) window.bindMessageHold(messageDiv);
        const refBtn = messageDiv.querySelector('.reply-ref');
        if (refBtn) refBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            window.scrollToAndHighlightMessage && window.scrollToAndHighlightMessage(msg.reply_to_id);
        });
        return messageDiv;
    }

    async function decryptAndShowAttachment(messageDiv) {
        const div = messageDiv.querySelector('.file-attachment');
        if (!div) return;
        const url = div.dataset.url;
        const keyBase64 = div.dataset.key;
        const ivBase64 = div.dataset.iv;
        const fileType = div.dataset.type;

        if (!url || !keyBase64 || !ivBase64) {
            div.innerHTML = `<span class="text-error">${t('invalid_file_data')}</span>`;
            return;
        }

        try {
            const res = await fetch(url);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const encryptedBlob = await res.arrayBuffer();
            const key = DarkCrypto.base64ToArrayBuffer(keyBase64);
            const iv = DarkCrypto.base64ToArrayBuffer(ivBase64);
            const decrypted = await DarkCrypto.decryptFile(new Uint8Array(encryptedBlob), new Uint8Array(key), new Uint8Array(iv));
            const blob = new Blob([decrypted], { type: fileType });
            const objectUrl = URL.createObjectURL(blob);

            div.dataset.objectUrl = objectUrl;

            if (fileType.startsWith('image/')) {
                div.innerHTML = `<img src="${objectUrl}" style="max-width:100%; border-radius:8px; cursor:pointer;" onclick="window.openImageModal('${objectUrl.replace(/'/g, "\\'")}')">`;
            } else if (fileType.startsWith('audio/')) {
                div.innerHTML = `<div class="voice-message-label">${t('voice_message_decrypted')}</div><audio controls src="${objectUrl}" style="width:100%;" preload="auto"></audio>`;
                const audioEl = div.querySelector('audio');
                if (audioEl) audioEl.load();
            } else {
                div.innerHTML = `<a href="${objectUrl}" download>${t('download_file')}</a>`;
            }
        } catch (err) {
            console.error('Decryption error:', err);
            div.innerHTML = `<span class="text-error">${t('decrypt_failed')}</span>`;
            if (window.NotificationManager) window.NotificationManager.showToast(t('could_not_load_file'), 'error');
        }
    }

    function updateStatusIcon(msgDiv, status) {
        const icon = msgDiv.querySelector('.msg-status');
        if (!icon) return;
        icon.classList.remove('msg-status--sent', 'msg-status--delivered', 'msg-status--read');
        if (status === 'sent')      { icon.textContent = '';  icon.classList.add('msg-status--sent'); }
        else if (status === 'delivered') { icon.textContent = ''; icon.classList.add('msg-status--delivered'); }
        else if (status === 'read') { icon.textContent = ''; icon.classList.add('msg-status--read'); }
    }

    async function fetchUserStatuses(addresses) {
        if (!addresses.length) return {};
        try {
            const res = await fetch('/get_many_statuses', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ addresses }) });
            const data = await res.json();
            return data.statuses || {};
        } catch (err) { console.warn('Failed to fetch statuses:', err); return {}; }
    }

    let _convLoadSeq = 0;

    async function loadConversations() {
        const container = document.getElementById('conversationsList');
        if (!container) return;
        const seq = ++_convLoadSeq;
        const isStale = () => seq !== _convLoadSeq || !container.isConnected;
        try {
            migrateLegacyHiddenChats();
            const res = await fetch('/get_conversations');
            const data = await res.json();
            if (isStale()) return;
            if (!res.ok || !data.conversations?.length) {
                // ИИ-сессии живут в localStorage: добавляем их и в пустой список
                container.innerHTML = `<div class="empty-state"><div class="icon"></div><p>${t('no_conversations')}</p><button class="btn-primary-oval" onclick="openNewChatModal()">${t('start_one')}</button></div>`;
                return;
            }
            container.innerHTML = '';
            container.dataset.archiveOpen = '0';
            const convElements = [];
            const archivedItems = [];
            for (const conv of data.conversations) {
                const isGroup = !!conv.is_group;
                const address = conv.address || '';
                const item = document.createElement('div');
                item.className = 'conversation-item';
                item.dataset.address = address;
                item.dataset.isGroup = isGroup ? '1' : '0';
                const displayName = conv.name || address || 'Unknown';
                const shortName = displayName.length > 25 ? displayName.slice(0,22)+'…' : displayName;
                const initials = displayName.slice(0,2).toUpperCase();
                let previewText = Utils.escapeHtml(conv.last_preview || t('no_messages'));
                item.innerHTML = `<div class="avatar ${isGroup ? 'group' : ''}">${Utils.escapeHtml(initials)}</div>
                    <div class="info"><div class="name truncate">${Utils.escapeHtml(shortName)}</div><div class="meta"><span class="status"></span><span class="truncate">${previewText}</span></div></div>`;
                item.onclick = ((addr, name, group) => () => window.selectConversation(addr, name, group))(address, conv.name || address, isGroup);
                bindConversationHold(item, address, displayName, isGroup);
                item.dataset.archived = conv.archived ? '1' : '0';
                item.dataset.displayName = displayName;
                if (conv.archived) {
                    item.style.display = 'none';
                    archivedItems.push(item);
                } else {
                    container.appendChild(item);
                }
                convElements.push({ el: item, address, isGroup });
            }
            if (archivedItems.length) {
                const toggle = document.createElement('button');
                toggle.type = 'button';
                toggle.className = 'archive-toggle';
                toggle.innerHTML = `<span class="archive-title">${t('archive')} (${archivedItems.length})</span><span class="archive-chevron" aria-hidden="true">›</span>`;
                toggle.addEventListener('click', () => {
                    const expanded = container.dataset.archiveOpen !== '1';
                    container.dataset.archiveOpen = expanded ? '1' : '0';
                    toggle.classList.toggle('open', expanded);
                    if (typeof window.filterChats === 'function') {
                        const q = document.getElementById('chatSearchInput')?.value || '';
                        window.filterChats(q);
                    } else {
                        archivedItems.forEach(el => { el.style.display = expanded ? '' : 'none'; });
                    }
                });
                container.appendChild(toggle);
                archivedItems.forEach(el => container.appendChild(el));
            }
            // Apply any active search query to the freshly rendered list.
            if (typeof window.filterChats === 'function') {
                const q = document.getElementById('chatSearchInput')?.value || '';
                window.filterChats(q);
            }
            // Чаты с ИИ (localStorage) добавляем СИНХРОННО после перестроения списка.
            // Раньше их добавлял таймер из ai-manager, и эта функция их стирала.
            const addressesToCheck = convElements.filter(c => !c.isGroup && c.address !== State.userAddress).map(c => c.address);
            if (addressesToCheck.length) {
                const statuses = await fetchUserStatuses(addressesToCheck);
                if (isStale()) return;
                const statusMap = new Set(addressesToCheck);
                for (const { el, address } of convElements) {
                    if (statusMap.has(address)) {
                        const status = statuses[address]?.status || 'offline';
                        const statusSpan = el.querySelector('.status');
                        if (statusSpan) {
                            statusSpan.className = `status ${status}`;
                            statusSpan.title = status === 'online' ? t('online') : t('offline');
                        }
                    }
                }
            }
        } catch (error) {
            console.error('Load conversations error:', error);
            if (!isStale()) container.innerHTML = `<p class="text-muted text-center">${t('failed_to_load')}</p>`;
        }
    }

    // Composer is a flex sibling of .messages now, so no dynamic bottom padding is needed.
    // Kept as a safe no-op for backwards compatibility with older callers.
    function adjustMessagesPadding() {
        const messages = document.getElementById('messagesContainer');
        if (messages) {
            if (messages.style.paddingBottom) messages.style.paddingBottom = '';
        }
    }
    window.adjustMessagesPadding = adjustMessagesPadding;

    function _updateChatCallButtons(address, name, isGroup) {
        const callBtn = document.getElementById('callButton');
        const videoBtn = document.getElementById('videoCallButton');
        const canCall = !!address && !isGroup && address !== State.userAddress &&
            !String(address).startsWith('group:') && !String(address).startsWith('ai_');
        const displayName = name || (address ? String(address).slice(0, 10) + '…' : '');
        if (callBtn) {
            callBtn.style.display = '';
            callBtn.classList.toggle('hidden', !canCall);
            if (canCall) callBtn.onclick = () => window.CallManager?.makeCall(address, false, displayName);
        }
        if (videoBtn) {
            videoBtn.style.display = '';
            videoBtn.classList.toggle('hidden', !canCall);
            if (canCall) videoBtn.onclick = () => window.CallManager?.makeCall(address, true, displayName);
        }
    }
    window._updateChatCallButtons = _updateChatCallButtons;

    async function selectConversation(address, name, isGroup) {
        if (State.topObserver) { State.topObserver.disconnect(); State.topObserver = null; }
        if (window.isSending) window.isSending = false;
        State.currentChatAddress = address;
        State.currentChatIsGroup = !!isGroup;
        State.currentChatPartnerAddress = isGroup ? '' : (address === State.userAddress ? '' : address);
        _loadingOlder = false;

        // Clear pinned bar / reply quote / pending pin for the newly opened chat
        if (window.updatePinnedMessageBar) window.updatePinnedMessageBar(address);
        if (window.clearReplyQuote) window.clearReplyQuote();
        if (window.loadPinFromServer) window.loadPinFromServer(address);

        _updateChatCallButtons(address, name, isGroup);

        if (window.clearMainImagePreview) window.clearMainImagePreview();
        else { const previewDiv = document.getElementById('mainImagePreview'); if (previewDiv) previewDiv.remove(); }

        fetch('/heartbeat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ current_chat: address }) }).catch(e=>{});

        const mainContainer = document.getElementById('messagesContainer');
        const mainInputArea = document.querySelector('.chat-panel .input-area');
        const mainChatHeader = document.querySelector('.chat-panel .chat-panel-header');
        if (mainContainer) mainContainer.style.display = '';
        if (mainInputArea) mainInputArea.style.display = '';
        if (mainChatHeader) mainChatHeader.style.display = '';

        const nameEl = document.getElementById('currentChatName');
        if (nameEl) nameEl.textContent = name || t('loading');
        const subtitleEl = document.getElementById('chatSubtitle');
        if (subtitleEl) subtitleEl.textContent = isGroup ? t('group_chat') : t('direct_message');
        const headerAvatar = document.getElementById('chatHeaderAvatar');
        if (headerAvatar && name) {
            const initial = String(name).trim().charAt(0).toUpperCase();
            if (initial) {
                headerAvatar.textContent = initial;
                headerAvatar.classList.add('has-initial');
            }
        }
        document.querySelectorAll('.conversation-item').forEach(item => item.classList.toggle('active', item.dataset.address === address));

        if (mainContainer) {
            hideNewMessagesBadge();
            if (mainContainer.style.paddingBottom) mainContainer.style.paddingBottom = '';
            const st = getScrollState(mainContainer);
            st.autoStick = true;
            // Revoke decrypted-attachment blob URLs BEFORE wiping the old DOM.
            mainContainer.querySelectorAll('[data-object-url]').forEach(el => {
                try { URL.revokeObjectURL(el.dataset.objectUrl); } catch (e) {}
            });
            mainContainer.classList.add('loading');
            mainContainer.innerHTML = `<div class="loading">${t('loading')}</div>`;
        }
        _disableChatControls();

        State.lastKnownMessageId = 0;
        State.lastMessageTimestamp = 0;
        State.pendingImageData = null;
        if (window.stopStatusPolling) window.stopStatusPolling();
        if (window.startStatusPolling) window.startStatusPolling();
        if (window.stopUserStatusPolling) window.stopUserStatusPolling();
        if (window.startUserStatusPolling) window.startUserStatusPolling();

        if (isGroup) {
            try {
                const res = await fetch('/get_groups');
                const data = await res.json();
                if (State.currentChatAddress !== address) return;
                const group = data.groups.find(g => 'group:' + g.id === address);
                State.currentGroupMembers = group ? group.members : [];
            } catch(e) { State.currentGroupMembers = []; }
        } else State.currentGroupMembers = null;
        if (State.currentChatAddress !== address) return;

        if (window.NotificationManager?.setActiveChat) window.NotificationManager.setActiveChat(address);
        await loadMessagesForConversation(address, false);
    }

    let _messagesLoadSeq = 0;

    async function loadMessagesForConversation(chatWithAddress, isNewMessage = false, forceScroll = false) {
        const container = document.getElementById('messagesContainer');
        if (!container) return;
        if (!chatWithAddress) {
            if (!isNewMessage) container.innerHTML = `<div class="empty-state animate-fade"><div class="icon"></div><p>${t('select_conversation_to_start')}</p></div>`;
            _enableChatControls();
            return;
        }
        if (State.currentChatAddress && State.currentChatAddress !== chatWithAddress) return;

        const seq = ++_messagesLoadSeq;
        const isStale = () => seq !== _messagesLoadSeq ||
            State.currentChatAddress !== chatWithAddress || !container.isConnected;
        const st = getScrollState(container);
        const cached = window.getCachedMessages(chatWithAddress) || [];
        const wasAtBottom = isNewMessage ? (st.autoStick || isUserAtBottom(container, 80)) : true;
        let lastKnownId = 0;
        let renderedFromCache = false;

        if (!isNewMessage && cached.length > 0) {
            container.querySelectorAll('[data-object-url]').forEach(el => {
                URL.revokeObjectURL(el.dataset.objectUrl);
            });
            container.innerHTML = '';
            const decryptedCache = [];
            for (const msg of cached) {
                if (isStale()) return;
                let displayMsg = msg;
                if (!msg.isDecrypted) {
                    try {
                        displayMsg = await window.processMessageDecryption(msg);
                    } catch(e) {
                        displayMsg = { ...msg, content: 'Decrypt error', isDecrypted: false };
                    }
                }
                decryptedCache.push(displayMsg);
                if (displayMsg.id > lastKnownId) lastKnownId = displayMsg.id;
            }
            if (isStale()) return;
            renderMessagesWithSeparators(container, decryptedCache);
            // Re-attach the pinned marker to its message after re-render
            try {
                const _pin = window.getPinnedForChat ? window.getPinnedForChat(chatWithAddress) : null;
                if (_pin) {
                    const _pe = document.getElementById('msg-' + _pin.messageId);
                    if (_pe) _pe.classList.add('pinned');
                }
            } catch (e) {}
            st.autoStick = true;
            // Always show latest messages when opening the conversation
            scrollToBottomReliable(container, 'auto');
            State.lastKnownMessageId = lastKnownId;
            _enableChatControls();
            setupTopObserver();
            if (decryptedCache.length && (wasAtBottom || forceScroll)) {
                markConversationAsRead(chatWithAddress, decryptedCache[decryptedCache.length-1].id);
            }
            renderedFromCache = true;
        } else if (!isNewMessage) {
            container.classList.add('loading');
            container.innerHTML = `<div class="loading">${t('loading_messages')}</div>`;
        }

        try {
            const params = new URLSearchParams({ with: chatWithAddress });
            if (lastKnownId > 0) params.append('last_message_id', lastKnownId);
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 15000);
            let res;
            try {
                res = await fetch('/get_conversation?' + params.toString(), { signal: controller.signal });
            } finally {
                clearTimeout(timeout);
            }
            if (isStale()) return;

            if (res.status === 403) {
                window.NotificationManager?.showToast(t('chat_unavailable_group_deleted'), 'error');
                const convItem = Array.from(document.querySelectorAll('.conversation-item'))
                    .find(el => el.dataset.address === chatWithAddress);
                if (convItem) convItem.remove();
                if (State.currentChatAddress === chatWithAddress) {
                    container.innerHTML = `<div class="empty-state"><p>${t('chat_unavailable')}</p></div>`;
                    State.currentChatAddress = '';
                    _enableChatControls();
                }
                container.classList.remove('loading');
                return;
            }
            const data = await res.json();
            if (isStale()) return;
            if (!res.ok) throw new Error(data.error || 'Failed to load');

            const rawMessages = Array.isArray(data.messages) ? data.messages : [];
            if (rawMessages.length === 0) {
                if (!isNewMessage && cached.length === 0) {
                    container.innerHTML = `<div class="empty-state animate-fade"><div class="icon"></div><p>${t('no_messages_yet')}</p><p class="text-muted" style="font-size:12px">${t('start_conversation')}</p></div>`;
                    _enableChatControls();
                }
                container.classList.remove('loading');
                return;
            }

            const newMessages = [];
            for (const msg of rawMessages) {
                if (isStale()) return;
                try {
                    const decrypted = await window.processMessageDecryption(msg);
                    newMessages.push(decrypted);
                } catch(e) {
                    newMessages.push({ ...msg, content: 'Decrypt error', image: null });
                }
            }
            if (isStale()) return;
            window.addMessagesToCache(chatWithAddress, newMessages, 'end');

            const existingIds = new Set(Array.from(container.querySelectorAll('.message')).map(el => el.dataset.messageId));
            const uniqueNew = newMessages.filter(msg => !existingIds.has(String(msg.id)));
            if (uniqueNew.length) {
                if (!renderedFromCache) {
                    Array.from(container.children).forEach(child => {
                        if (child.classList.contains('loading') || child.classList.contains('empty-state')) {
                            child.remove();
                        }
                    });
                }
                renderMessagesWithSeparators(container, uniqueNew);
                removeDuplicateDateDividers(container);
                if (uniqueNew.some(m => m.id > State.lastKnownMessageId)) {
                    State.lastKnownMessageId = Math.max(State.lastKnownMessageId, ...uniqueNew.map(m => m.id));
                }
            }

            if (forceScroll || !isNewMessage) {
                st.autoStick = true;
                requestAnimationFrame(() => {
                    if (!isStale()) scrollToBottomReliable(container, 'auto');
                });
            } else if (wasAtBottom || st.autoStick) {
                st.autoStick = true;
                scrollToBottomReliable(container, 'auto');
            } else if (uniqueNew.length) {
                showNewMessagesBadge();
            }

            if ((wasAtBottom || forceScroll) && newMessages.length) {
                markConversationAsRead(chatWithAddress, newMessages[newMessages.length-1].id);
            }
            if (!renderedFromCache) setupTopObserver();
            _enableChatControls();

            setTimeout(async () => {
                if (isStale()) return;
                const myMessages = container.querySelectorAll('.message-own');
                const ids = Array.from(myMessages)
                    .filter(el => el.dataset.id && !el.dataset.id.startsWith('temp'))
                    .map(el => el.dataset.id);
                if (ids.length) {
                    try {
                        const statusRes = await fetch('/message/statuses', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ ids })
                        });
                        if (isStale()) return;
                        const statuses = await statusRes.json();
                        if (isStale()) return;
                        for (const [id, stValue] of Object.entries(statuses)) {
                            const msgDiv = Array.from(container.querySelectorAll('.message-own'))
                                .find(el => el.dataset.id === String(id));
                            if (msgDiv && msgDiv.dataset.status !== stValue) {
                                msgDiv.dataset.status = stValue;
                                updateStatusIcon(msgDiv, stValue);
                            }
                        }
                    } catch(e) { console.warn('Status refresh error', e); }
                }
            }, 100);
        } catch (error) {
            if (isStale()) return;
            console.error('Load messages error:', error);
            container.classList.remove('loading');
            if (!isNewMessage && cached.length === 0) {
                container.innerHTML = `<p class="text-muted text-center">${t('failed_to_load_messages')}</p>`;
            }
            _enableChatControls();
        }
        if (!isStale()) container.classList.remove('loading');
    }

    function markConversationAsRead(chatId, explicitLastMessageId) {
        const item = document.querySelector(`.conversation-item[data-address="${chatId}"]`);
        if (item) { const meta = item.querySelector('.meta .truncate'); if (meta) { meta.textContent = t('read_status'); meta.style.fontStyle = 'italic'; } }
        let lastMessageId = explicitLastMessageId;
        if (lastMessageId === undefined) {
            const msgs = document.querySelectorAll('#messagesContainer .message');
            const lastMsg = msgs[msgs.length - 1];
            lastMessageId = lastMsg ? parseInt(lastMsg.dataset.messageId) : 0;
        }
        fetch('/mark_conversation_read', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_with: chatId, last_message_id: lastMessageId }) }).catch(e=>console.debug);
    }

    function updateConversationPreview(chatId, newPreview) {
        const items = document.querySelectorAll('.conversation-item');
        for (const item of items) {
            if (item.dataset.address === chatId) { const meta = item.querySelector('.meta .truncate'); if (meta) meta.textContent = newPreview; break; }
        }
    }

    function _disableChatControls() {
        ['messageContent', 'attachImageButton', 'attachAudioButton', 'recordAudioButton', 'sendButton', 'addToContactsBtn', 'clearConversationBtn'].forEach(id => { const el = document.getElementById(id); if (el) el.disabled = true; });
    }

    function _enableChatControls() {
        ['messageContent', 'attachImageButton', 'attachAudioButton', 'recordAudioButton', 'sendButton', 'addToContactsBtn', 'clearConversationBtn'].forEach(id => { const el = document.getElementById(id); if (el) el.disabled = false; });
        const btn = document.getElementById('addToContactsBtn');
        if (btn) {
            if (State.currentChatIsGroup || !State.currentChatPartnerAddress || State.currentChatPartnerAddress === State.userAddress) {
                btn.disabled = true;
                btn.title = t('cannot_add_group_or_self');
            } else {
                btn.disabled = false;
                btn.title = t('add_to_contacts');
            }
        }
        const messageInput = document.getElementById('messageContent');
        if (messageInput) messageInput.disabled = false;
        // Update send/record button visibility after enabling controls
        if (window.updateSendButtonVisibility) window.updateSendButtonVisibility();
    }

    function openImageModal(imageUrl) {
        const modal = document.getElementById('imageModal');
        const img = document.getElementById('modalImage');
        if (!modal || !img) return;
        img.src = imageUrl;
        modal.classList.remove('hidden');
        const downloadBtn = document.getElementById('downloadImageBtn');
        if (downloadBtn) {
            const newBtn = downloadBtn.cloneNode(true);
            downloadBtn.parentNode.replaceChild(newBtn, downloadBtn);
            newBtn.onclick = () => {
                const a = document.createElement('a'); a.href = img.src; a.download = 'image.png'; document.body.appendChild(a); a.click(); document.body.removeChild(a);
                if (window.NotificationManager) window.NotificationManager.showToast(t('image_saved'), 'success');
            };
        }
    }

    function closeImageModal() { const modal = document.getElementById('imageModal'); if (modal) modal.classList.add('hidden'); }

    window.onNewMessageReceived = function(decrypted) {
        const container = document.getElementById('messagesContainer');
        if (!container || !decrypted) return;
        const current = State.currentChatAddress;
        if (!current) return;
        // Never append a message that belongs to another conversation into the open chat.
        const belongs = decrypted.chatId === current ||
            (!decrypted.isGroup && (decrypted.sender === current || decrypted.recipient === current));
        if (decrypted.chatId && !belongs) return;
        if (container.querySelector(`.message[data-message-id="${CSS.escape(String(decrypted.id))}"]`)) return;

        const st = getScrollState(container);
        const wasAtBottom = st.autoStick || isUserAtBottom(container, 80);

        const empty = container.querySelector('.empty-state');
        if (empty) empty.remove();

        const allMsgs = container.querySelectorAll('.message');
        const lastMsg = allMsgs[allMsgs.length - 1];
        let lastTimestamp = null;
        if (lastMsg) {
            const lastMsgId = lastMsg.dataset.messageId;
            const cachedMsgs = window.getCachedMessages(current);
            const lastMsgObj = cachedMsgs?.find(m => String(m.id) === String(lastMsgId));
            if (lastMsgObj) lastTimestamp = lastMsgObj.timestamp;
            else if (lastMsg.dataset.timestamp) lastTimestamp = parseFloat(lastMsg.dataset.timestamp);
        }
        const currentDate = new Date(decrypted.timestamp * 1000).toDateString();
        const lastDate = lastTimestamp ? new Date(lastTimestamp * 1000).toDateString() : null;
        if (currentDate !== lastDate) {
            const divider = document.createElement('div');
            divider.className = 'date-divider';
            divider.textContent = formatDateDivider(decrypted.timestamp);
            container.appendChild(divider);
        }

        const msgElement = createMessageElement(decrypted);
        container.appendChild(msgElement);

        if (wasAtBottom) {
            st.autoStick = true;
            scrollToBottomReliable(container, 'auto');
            if (!decrypted.is_mine) {
                fetch(`/message/${decrypted.id}/read`, { method: 'POST' }).catch(e => console.warn(e));
                markConversationAsRead(current, decrypted.id);
            }
        } else {
            showNewMessagesBadge();
        }
    };

    window.updateConversationStatus = function(address, status) {
        const item = document.querySelector(`.conversation-item[data-address="${address}"]`);
        if (item && item.dataset.isGroup !== '1') {
            const statusSpan = item.querySelector('.status');
            if (statusSpan) {
                statusSpan.className = `status ${status}`;
                statusSpan.title = status === 'online' ? t('online') : t('offline');
            }
        }
    };

    window.moveConversationToTop = function(chatId) {
        const container = document.querySelector('.conversations-list');
        if (!container) return;
        let item = null;
        container.querySelectorAll('.conversation-item').forEach(el => {
            if (el.dataset.address === chatId) item = el;
        });
        if (item && item.parentNode === container) {
            container.insertBefore(item, container.firstChild);
            item.classList.add('new-message-highlight');
            setTimeout(() => item.classList.remove('new-message-highlight'), 600);
        }
    };

    window.loadConversations = loadConversations;
    window.selectConversation = selectConversation;
    window.loadMessagesForConversation = loadMessagesForConversation;
    window.loadOlderMessages = loadOlderMessages;
    window.createMessageElement = createMessageElement;
    window.updateStatusIcon = updateStatusIcon;
    window.updateConversationPreview = updateConversationPreview;
    window.markConversationAsRead = markConversationAsRead;
    window.smartScrollToBottom = smartScrollToBottom;
    window.scrollToBottomReliable = scrollToBottomReliable;
    window.isUserAtBottom = isUserAtBottom;
    window.hideNewMessagesBadge = hideNewMessagesBadge;
    window.setupTopObserver = setupTopObserver;
    window._enableChatControls = _enableChatControls;
    window._disableChatControls = _disableChatControls;
    window.fetchUserStatuses = fetchUserStatuses;
    window.openImageModal = openImageModal;
    window.closeImageModal = closeImageModal;
    window.adjustMessagesPadding = adjustMessagesPadding;

    // ========== ИНИЦИАЛИЗАЦИЯ ==========
    // One-time delegated listeners (safe across SPA re-executions).
    if (!window._pushFocusDelegated) {
        window._pushFocusDelegated = true;
        document.addEventListener('focusin', (e) => {
            const target = e.target;
            if (!target || target.id !== 'messageContent') return;
            if (window._pushRequested) return;
            if (typeof Notification !== 'undefined' && Notification.permission === 'default' &&
                window.NotificationManager?.requestNotificationPermission) {
                window._pushRequested = true;
                window.NotificationManager.requestNotificationPermission();
            }
        });
    }
    if (!window._chatViewportBound) {
        window._chatViewportBound = true;
        window.addEventListener('app:viewportchange', (e) => {
            if (typeof window._chatViewportHandler === 'function') window._chatViewportHandler(e);
        });
    }
    window._chatViewportHandler = () => {
        const c = document.getElementById('messagesContainer');
        if (!c) return;
        const st = _scrollState.get(c);
        if (st && st.autoStick) {
            requestAnimationFrame(() => {
                if (st.autoStick) c.scrollTop = c.scrollHeight;
            });
        }
    };
})();
/**
 * ai-manager.js — Полная замена AI‑чата на многопользовательскую систему.
 * Поддерживает множество сессий, авто‑названия, историю, переключение.
 * Подключать после всех основных скриптов (ui.js, actions.js, AiChat.js).
 */
(function() {
    if (window._aiManagerLoaded) return;
    window._aiManagerLoaded = true;

    // =================================================================
    // 1. РАБОТА С СЕССИЯМИ
    // =================================================================
    function getAiSessions() {
        try { return JSON.parse(localStorage.getItem('ai_sessions') || '[]'); }
        catch { return []; }
    }
    function saveAiSessions(sessions) {
        localStorage.setItem('ai_sessions', JSON.stringify(sessions));
    }
    function generateAiSessionId() {
        return 'ai_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    }
    function createAiSession(firstMessage = '') {
        const sessions = getAiSessions();
        const id = generateAiSessionId();
        let name = firstMessage ? firstMessage.slice(0, 30) : 'AI Chat #' + (sessions.length + 1);
        if (name.length < 3) name = 'AI Chat #' + (sessions.length + 1);
        sessions.push({ id, name, created: Date.now() });
        saveAiSessions(sessions);
        return id;
    }
    function updateAiSessionName(sessionId, newName) {
        const sessions = getAiSessions();
        const found = sessions.find(s => s.id === sessionId);
        if (found) {
            found.name = newName.slice(0, 30);
            saveAiSessions(sessions);
            const item = document.querySelector(`.conversation-item[data-address="${sessionId}"]`);
            if (item) {
                const nameEl = item.querySelector('.name');
                if (nameEl) nameEl.textContent = found.name;
            }
        }
    }
    function loadAiSessionsIntoConversations() {
        const sessions = getAiSessions();
        const container = document.getElementById('conversationsList');
        if (!container) return;
        // Удаляем старые AI-элементы
        container.querySelectorAll('.conversation-item[data-address^="ai_"]').forEach(el => el.remove());
        sessions.forEach(session => {
            const item = document.createElement('div');
            item.className = 'conversation-item';
            item.dataset.address = session.id;
            item.dataset.isGroup = '0';
            const initials = 'AI';
            item.innerHTML = `
                <div class="avatar">${initials}</div>
                <div class="info">
                    <div class="name truncate">${Utils.escapeHtml(session.name)}</div>
                    <div class="meta"><span class="status"></span><span class="truncate">AI session</span></div>
                </div>
            `;
            item.onclick = ((addr) => () => window.selectConversation(addr, session.name, false))(session.id);
            // Меню «Удалить» по правому клику / долгому нажатию (как у обычных бесед)
            if (window.ContextMenu) {
                window.ContextMenu.bind(item, () => [
                    { icon: AI_TRASH_ICON, label: _aiT('delete_chat', 'Delete chat'), danger: true,
                      onClick: () => _deleteAiSessionFromList(session.id, session.name) }
                ]);
            }
            container.appendChild(item);
        });
    }

    // =================================================================
    // 2. ПЕРЕОПРЕДЕЛЕНИЕ selectConversation
    // =================================================================
    // =================================================================
// 2. ПЕРЕОПРЕДЕЛЕНИЕ selectConversation
// =================================================================
const _origSelectConversation = window.selectConversation;
window.selectConversation = function(address, name, isGroup) {
    if (address && address.startsWith('ai_')) {
        // Наша логика для AI-сессий
        if (window.State) {
            window.State.currentChatAddress = address;
            window.State.currentChatIsGroup = false;
            window.State.currentChatPartnerAddress = '';
        }
        const mainContainer = document.getElementById('messagesContainer');
        const mainInputArea = document.querySelector('.chat-panel .input-area:not(#aiChatContainer .input-area)');
        const mainChatHeader = document.querySelector('.chat-panel .chat-panel-header:not(#aiChatContainer .chat-panel-header)');
        const aiContainer = document.getElementById('aiChatContainer');
        const pinnedBar = document.getElementById('pinnedMessagesBar');

        if (mainContainer) mainContainer.style.display = 'none';
        if (mainInputArea) mainInputArea.style.display = 'none';
        if (mainChatHeader) mainChatHeader.style.display = 'none';
        if (pinnedBar) pinnedBar.style.display = 'none';
        if (aiContainer) {
            aiContainer.classList.remove('hidden');
            if (typeof window._initAiChatSession === 'function') {
                window._initAiChatSession(address);
            }
        }
        const displayName = name || (address.slice(3, 8) + '…');
        const nameEl = document.getElementById('currentChatName');
        if (nameEl) nameEl.textContent = displayName;
        const subtitleEl = document.getElementById('chatSubtitle');
        if (subtitleEl) subtitleEl.textContent = 'AI Assistant';

        // Включаем элементы управления
        if (typeof window._enableChatControls === 'function') window._enableChatControls();
        document.querySelectorAll('.conversation-item').forEach(item => item.classList.remove('active'));
        const activeItem = document.querySelector(`.conversation-item[data-address="${address}"]`);
        if (activeItem) activeItem.classList.add('active');

        // ========== ФИКС: для мобильных устройств показываем чат-панель ==========
        if (window.innerWidth < 768 && typeof window.showChatPanel === 'function') {
            window.showChatPanel();
        }

        // ✅ ДОБАВЛЕНО: пересчёт отступа после переключения на AI‑чат
        if (typeof window.adjustMessagesPadding === 'function') {
            setTimeout(window.adjustMessagesPadding, 50);
        }

        return;
    }
    // Не AI – вызываем оригинал
    // Не AI — восстанавливаем основной UI и вызываем оригинал
    const mainContainer = document.getElementById('messagesContainer');
    const mainInputArea = document.querySelector('.chat-panel .input-area:not(#aiChatContainer .input-area)');
    const mainChatHeader = document.querySelector('.chat-panel .chat-panel-header:not(#aiChatContainer .chat-panel-header)');
    const aiContainer = document.getElementById('aiChatContainer');
    const pinnedBar = document.getElementById('pinnedMessagesBar');
    if (aiContainer) aiContainer.classList.add('hidden');
    if (mainContainer) mainContainer.style.display = '';
    if (mainInputArea) mainInputArea.style.display = '';
    if (mainChatHeader) mainChatHeader.style.display = '';
    if (pinnedBar) pinnedBar.style.display = '';
    // Панель AI больше не активна: при следующем входе в ту же сессию UI
    // должен пересобраться заново (история, модели, слушатели).
    _aiChatActive = false;
    if (_origSelectConversation) _origSelectConversation(address, name, isGroup);
};

    // =================================================================
    // 3. ПОЛНАЯ ЗАМЕНА AI-ЧАТА (на основе AiChat.js с сессиями)
    // =================================================================
    // ─── переменные состояния ───
    let _aiChatActive = false;
    let _pendingImageFile = null;
    let _currentStreamingMessage = null;
    let _currentStreamingText = '';
    let _currentStreamReader = null;
    let _isSending = false;
    let _currentImagePreviewUrl = null;
    let _reasoningEnabled = false;
    let _internetEnabled = false;

    // --- Новые элементы (Phase3-стиль) ---
    let _aiCmdPop = null;
    let _aiModelSelect = null;
    let _aiModelsReload = null;
    let _aiMetricsEl = null;
    let _aiMetricSpeed = null;
    let _aiMetricTokens = null;
    let _aiMetricTime = null;
    let _aiVoiceBtn = null;
    let _aiVoiceMeter = null;
    let _aiVoiceState = null;
    let _aiCounter = null;

    // --- Метрики генерации ---
    let _aiMetrics = { active: false, t0: 0, elapsed: 0, chars: 0, timer: null };

    // --- Команды AI ---
    const AI_COMMANDS = [
      { name: 'search', arg: 'запрос', hint: 'поиск в интернете и ответ по источникам' },
      { name: 'fetch', arg: 'адрес', hint: 'прочитать страницу и ответить по ней' },
      { name: 'memory', arg: 'запрос', hint: 'найти в памяти факты и фрагменты' },
      { name: 'remember', arg: 'текст', hint: 'сохранить в память' },
      { name: 'new', hint: 'новый чат', local: true },
    ];
    let _cmdOpen = false;
    let _cmdIndex = 0;
    let _aiMessagesContainer = null;
    let _aiMessageInput = null;
    let _aiSendBtn = null;
    let _aiAttachBtn = null;
    let _aiReasoningBtn = null;
    let _aiInternetBtn = null;
    let _aiImageInput = null;
    let _aiClearHistoryBtn = null;
    let _closeAiChatBtn = null;
    let _aiImageGenBtn = null;
    let _aiStopBtn = null;
    let _aiNewChatBtn = null;
    let _currentAbortController = null;
    let _currentAiSessionId = null;
    let _aiNameSet = false;
    let _partialSaveTimer = null;
    let _displayedImageUrls = new Set();

// === ФИКС ДУБЛИРОВАНИЯ ПОТОКА ===
// _attachInFlight — true, пока выполняется _attachToActiveAiStream(), чтобы
//   два visibilitychange-события (или visibilitychange + catch из _sendToAi)
//   не запустили два параллельных attach-потока.
// _mainSendActive — true на всё время работы _sendToAi(), включая окно
//   между fetch() и присвоением _currentStreamReader. В этом окне
//   visibilitychange НЕ должен дёргать attach: основной путь ещё жив,
//   и они будут писать в один буфер.
    let _attachInFlight = false;
    let _mainSendActive = false;

    const CONFIG = {
        historyMaxLength: 200,
        imageMaxWidth: 800,
        imageQuality: 0.7,
        apiEndpoint: '/ai/chat',
        attachEndpoint: '/ai/chat/attach',
        searchEndpoint: '/ai/search',
    };

    // ─── переподключение к генерации, которая продолжается на сервере ───
    // Свернули вкладку / браузер придушил фоновую вкладку / коротко пропала
    // сеть — соединение SSE могло оборваться, хотя сама генерация на
    // сервере идёт независимо от него (см. backend: stream_response /
    // _stream_response_worker) и всё равно досчитается и сохранится.
    // Вместо того чтобы показывать ошибку и терять почти готовый ответ —
    // при возврате на вкладку молча пробуем переподключиться и забрать
    // то, что уже накопилось + доиграть остаток.
    // === ФИКС ДУБЛИРОВАНИЯ ПОТОКА ===
// Раньше условия было только `_isSending && !_currentStreamReader` — оно
// истинно в окне между `fetch('/ai/chat')` и присвоением `_currentStreamReader`
// (например, пока сервер обрабатывает tool_router и веб-поиск). Если в это
// окно пользователь переключал вкладку, attach запускался ПАРАЛЛЕЛЬНО с
// основным fetch-потоком, и оба писали в один _currentStreamingText —
// отсюда удвоение каждого токена в ответе.
document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (!_isSending) return;
    if (_currentStreamReader) return;   // основной поток уже читает — не мешаем
    if (_attachInFlight) return;         // attach уже идёт — не дублируем
    if (_mainSendActive) return;         // основной путь жив (fetch ещё не отдал reader) — не гоняемся
    _attachToActiveAiStream().then((recovered) => {
        if (!recovered) {
            _isSending = false;
            if (_aiSendBtn) _aiSendBtn.style.display = 'inline-flex';
            if (_aiStopBtn) _aiStopBtn.style.display = 'none';
        }
    }).catch(() => {});
});

    // ─── работа с историей сессии ───
    function _getStoredHistory(sessionId) {
        const key = 'ai_chat_history_' + (sessionId || 'default');
        try { return JSON.parse(localStorage.getItem(key) || '[]'); }
        catch { return []; }
    }
    function _setStoredHistory(history, sessionId) {
        const key = 'ai_chat_history_' + (sessionId || 'default');
        try { localStorage.setItem(key, JSON.stringify(history)); }
        catch {}
    }
    function _saveAiMessage(role, text, sessionId) {
        let history = _getStoredHistory(sessionId);
        history.push({ role, text, timestamp: Date.now() });
        if (history.length > CONFIG.historyMaxLength) history = history.slice(-CONFIG.historyMaxLength);
        _setStoredHistory(history, sessionId);
    }
    function _loadAiHistory(sessionId) {
        if (!_aiMessagesContainer) return;
        const history = _getStoredHistory(sessionId);
        _aiMessagesContainer.innerHTML = '';
        history.forEach(msg => _displayAiMessage(msg.text, msg.role === 'user', null, false));
        if (history.length === 0) _displayWelcome();
    }

    // ─── восстановление ответа, если пользователь вышел из чата или перезагрузил
    // страницу до завершения генерации ───
        // ─── восстановление ответа, если пользователь вышел из чата или перезагрузил
    // страницу до завершения генерации ───
    // === ФИКС ДУБЛИРОВАНИЯ ПОТОКА ===
    // Раньше функция безусловно звала _attachToActiveAiStream() при каждом
    // входе в сессию. Если в этот момент основной путь _sendToAi ещё был жив
    // (например, между fetch('/ai/chat') и присвоением _currentStreamReader),
    // attach запускался ПАРАЛЛЕЛЬНО и оба потока писали в один буфер — отсюда
    // удвоение блоков ответа (инцидент "=== ШАГ 1/2/3 ===" × 2).
    // Теперь: если основной поток жив, или уже читает, или attach уже идёт —
    // выходим, ничего не восстанавливаем.
    async function _recoverUnfinishedAiMessage() {
        if (typeof _mainSendActive !== 'undefined' && _mainSendActive) return;
        if (typeof _currentStreamReader !== 'undefined' && _currentStreamReader) return;
        if (typeof _attachInFlight !== 'undefined' && _attachInFlight) return;

        const sessionId = _currentAiSessionId || 'default';
        const history = _getStoredHistory(sessionId);
        const lastUserIdx = history.map(m => m.role).lastIndexOf('user');
        if (lastUserIdx === -1) {
            localStorage.removeItem('ai_stream_partial_' + sessionId);
            return;
        }
        const hasReply = history.slice(lastUserIdx + 1).some(m => m.role === 'assistant');
        if (hasReply) {
            localStorage.removeItem('ai_stream_partial_' + sessionId);
            return;
        }
        const lastUserText = history[lastUserIdx].text;

        // 1) Генерация ещё идёт на сервере (worker досчитывает её независимо
        //    от соединения) — подхватим поток и достроим сообщение.
        try {
            const attached = await _attachToActiveAiStream();
            _isSending = false;
            if (attached) {
                _currentStreamingMessage = null;
                localStorage.removeItem('ai_stream_partial_' + sessionId);
                return;
            }
        } catch (e) {
            console.warn('attach recovery failed', e);
            _isSending = false;
        }

        // 2) Генерация уже завершилась, пока пользователя не было —
        //    заберём готовый ответ с сервера.
        try {
            const res = await fetch('/ai/chat/last_response');
            if (res.ok) {
                const data = await res.json();
                if (data && data.assistant && data.user === lastUserText) {
                    _displayAiMessage(data.assistant, false, null, true);
                    localStorage.removeItem('ai_stream_partial_' + sessionId);
                    return;
                }
            }
        } catch (e) {
            console.warn('last_response recovery failed', e);
        }

        // 3) Сервер ничего не знает — покажем последний сохранённый обрывок.
        const raw = localStorage.getItem('ai_stream_partial_' + sessionId);
        if (raw) {
            try {
                const partial = JSON.parse(raw);
                if (partial.text && partial.text.trim()) {
                    _displayAiMessage(
                        partial.text + '\n\n_Ответ оборван (страница была перезагружена)_',
                        false, null, true
                    );
                }
            } catch (e) {}
            localStorage.removeItem('ai_stream_partial_' + sessionId);
        }
    }
    // В ai-manager.js добавить:
function removeAiSession(sessionId) {
    let sessions = getAiSessions();
    sessions = sessions.filter(s => s.id !== sessionId);
    saveAiSessions(sessions);
    // Удаляем элемент из DOM
    const item = document.querySelector(`.conversation-item[data-address="${sessionId}"]`);
    if (item) item.remove();
}

// В _clearAiHistory, после очистки истории, вызываем removeAiSession:
const AI_TRASH_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>';

function _aiT(key, fallback) {
    try { return (window.i18next && i18next.t(key)) || fallback; } catch (e) { return fallback; }
}

// Удаление AI-чата из списка. Если чат открыт — используем существующую
// логику _clearAiHistory (переход к обычной беседе и сброс панели).
// Если нет — удаляем историю и сессию без переключения панели.
function _deleteAiSessionFromList(sessionId, name) {
    if (sessionId === _currentAiSessionId) { _clearAiHistory(); return; }
    const doDelete = () => {
        localStorage.removeItem('ai_chat_history_' + sessionId);
        localStorage.removeItem('ai_stream_partial_' + sessionId);
        removeAiSession(sessionId);
        _showToast('Chat deleted', 'success');
    };
    if (typeof window.showConfirmModal === 'function') {
        window.showConfirmModal('Delete AI chat', 'Delete "' + name + '" and its history?')
            .then((ok) => { if (ok) doDelete(); });
    } else if (confirm('Delete "' + name + '" and its history?')) {
        doDelete();
    }
}

function _clearAiHistory() {
    if (!_currentAiSessionId) {
        _showToast('No active AI session', 'warning');
        return;
    }
    if (typeof window.showConfirmModal === 'function') {
        window.showConfirmModal('Clear AI History', 'This will delete the chat and remove it from the list. Continue?')
            .then((confirmed) => {
                if (confirmed) {
                    const sessionId = _currentAiSessionId;
                    // 1. Удаляем историю сообщений
                    localStorage.removeItem('ai_chat_history_' + sessionId);

                    // 2. Удаляем сессию из списка (из localStorage и из DOM)
                    removeAiSession(sessionId);

                    // 3. Переключаемся на первый обычный чат (если есть)
                    const firstConv = document.querySelector('.conversation-item:not([data-address^="ai_"])');
                    if (firstConv?.dataset.address) {
                        window.selectConversation(firstConv.dataset.address, '', firstConv.dataset.isGroup === '1');
                    } else {
                        // 4. Если обычных чатов нет – переходим в пустое состояние
                        // Сбрасываем текущий чат в State
                        if (window.State) {
                            window.State.currentChatAddress = '';
                            window.State.currentChatIsGroup = false;
                            window.State.currentChatPartnerAddress = '';
                        }

                        // Показываем пустое состояние в основном контейнере сообщений
                        const mainContainer = document.getElementById('messagesContainer');
                        if (mainContainer) {
                            mainContainer.innerHTML = `
                                <div class="empty-state">
                                    <div class="icon"></div>
                                    <p data-i18n="select_conversation">Select a conversation to start chatting</p>
                                </div>
                            `;
                            mainContainer.style.display = 'flex';
                        }

                        // Скрываем AI-контейнер, показываем обычные элементы чата
                        const aiContainer = document.getElementById('aiChatContainer');
                        if (aiContainer) aiContainer.classList.add('hidden');

                        const mainChatHeader = document.querySelector('.chat-panel .chat-panel-header:not(#aiChatContainer .chat-panel-header)');
                        const mainInputArea = document.querySelector('.chat-panel .input-area:not(#aiChatContainer .input-area)');
                        if (mainChatHeader) mainChatHeader.style.display = 'flex';
                        if (mainInputArea) mainInputArea.style.display = 'flex';

                        // Обновляем заголовок чата
                        const nameEl = document.getElementById('currentChatName');
                        if (nameEl) nameEl.textContent = 'Select a conversation';
                        const subtitleEl = document.getElementById('chatSubtitle');
                        if (subtitleEl) subtitleEl.textContent = '';

                        // Снимаем активность со всех элементов в списке
                        document.querySelectorAll('.conversation-item').forEach(item => item.classList.remove('active'));

                        // Если мобильное устройство – показываем список бесед
                        if (window.innerWidth < 768 && typeof window.showConversationsList === 'function') {
                            window.showConversationsList();
                        }
                    }
                    _showToast('Chat deleted', 'success');
                }
            });
    }
}

    // ─── вспомогательные ───
    function _escapeHtml(str) {
        if (!str) return '';
        return str.replace(/[&<>]/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[m]))
                  .replace(/['"]/g, m => ({ "'": '&#39;', '"': '&quot;' }[m]));
    }
    function _showToast(message, type = 'info') {
        if (typeof window.p3Toast === 'function') { window.p3Toast(message, type); return; }
        if (window.NotificationManager?.showToast) window.NotificationManager.showToast(message, type);
        else console.log(`[${type}] ${message}`);
    }
    function _attachReasoningToggle(container) {
        if (!container) return;
        container.querySelectorAll('.reasoning-block details').forEach(details => {
            const summary = details.querySelector('summary');
            if (summary && !summary._listenerAttached) {
                summary._listenerAttached = true;
                const toggle = function(e) {
                    e.preventDefault();
                    const isOpen = details.getAttribute('open') !== null;
                    if (isOpen) details.removeAttribute('open');
                    else details.setAttribute('open', 'open');
                };
                summary.addEventListener('click', toggle);
                summary.addEventListener('touchstart', toggle, { passive: false });
                summary.addEventListener('pointerdown', toggle);
            }
        });
    }

    // ─── ЖИВОЙ reasoning-блок во время стрима ────────────────────────────
    // Раньше reasoning приходил одним <thought>-блоком перед первым
    // content-токеном. Теперь бэкенд шлёт reasoning_token отдельным SSE-полем
    // по мере генерации, и мы строим блок инкрементально. Тот же .reasoning-block,
    // что использует _renderMarkdown для старых сообщений — стили общие.
    function _ensureReasoningBlock(messageDiv) {
        if (!messageDiv) return null;
        const content = messageDiv.querySelector('.content');
        if (!content) return null;
        let block = content.querySelector('.reasoning-block[data-live="true"]');
        if (block) return block;
        const markdownBody = content.querySelector('.markdown-body');
        block = document.createElement('div');
        block.className = 'reasoning-block';
        block.dataset.live = 'true';
        block.innerHTML = `
            <details open>
                <summary>Reasoning <span style="opacity:.55;font-weight:400;">(думает…)</span></summary>
                <div class="reasoning-content"></div>
            </details>`;
        if (markdownBody) content.insertBefore(block, markdownBody);
        else content.appendChild(block);
        return block;
    }

    function _updateReasoningBlock(messageDiv, text) {
        const block = _ensureReasoningBlock(messageDiv);
        if (!block) return;
        const contentEl = block.querySelector('.reasoning-content');
        if (contentEl) {
            // textContent — быстро, без парсинга markdown на каждый чанк.
            // Reasoning обычно plain text, оформление не критично.
            contentEl.textContent = text;
        }
        if (_aiMessagesContainer) {
            _aiMessagesContainer.scrollTop = _aiMessagesContainer.scrollHeight;
        }
    }

    function _finalizeReasoningBlock(messageDiv) {
        if (!messageDiv) return;
        const block = messageDiv.querySelector('.reasoning-block[data-live="true"]');
        if (!block) return;
        block.removeAttribute('data-live');
        const summary = block.querySelector('summary');
        if (summary) summary.textContent = 'Reasoning';
        // Авто-сворачиваем, когда ответ уже пошёл — блок остаётся доступен
        // кликом, но не отвлекает от чтения ответа.
        const details = block.querySelector('details');
        if (details) details.removeAttribute('open');
    }
    function _enhanceCodeBlocks(container) {
        if (!container || typeof hljs === 'undefined') return;
        container.querySelectorAll('pre code').forEach(block => hljs.highlightElement(block));
        container.querySelectorAll('pre').forEach(pre => {
            if (pre.querySelector('.copy-code-btn')) return;
            const btn = document.createElement('button');
            btn.textContent = 'Copy';
            btn.className = 'copy-code-btn';
            btn.style.cssText = 'position:absolute;top:8px;right:8px;background:#3c3c3c;border:none;color:#ccc;border-radius:4px;padding:4px 8px;cursor:pointer;font-size:12px;z-index:1;';
            btn.onclick = (e) => {
                e.stopPropagation();
                const code = pre.querySelector('code');
                if (!code) return;
                navigator.clipboard.writeText(code.innerText).then(() => {
                    btn.textContent = 'Copied!';
                    setTimeout(() => btn.textContent = 'Copy', 2000);
                });
            };
            pre.style.position = 'relative';
            pre.style.paddingTop = '32px';
            pre.appendChild(btn);
        });
    }
    function _addImageDownloadButtons(container) {
        if (!container) return;
        container.querySelectorAll('img').forEach(img => {
            if (img.hasAttribute('data-modal-attached')) return;
            img.setAttribute('data-modal-attached', 'true');
            img.style.cursor = 'pointer';
            img.addEventListener('click', (e) => {
                e.stopPropagation();
                if (typeof window.openImageModal === 'function') {
                    window.openImageModal(img.src);
                }
            });
            if (img.parentNode.querySelector('.download-image-btn')) return;
            const imageUrl = img.src;
            const wrapper = document.createElement('div');
            wrapper.style.cssText = 'position:relative; display:inline-block; margin:0 4px 8px 0;';
            const parent = img.parentNode;
            const imgClone = img.cloneNode(true);
            imgClone.style.cursor = 'pointer';
            imgClone.addEventListener('click', (e) => {
                e.stopPropagation();
                window.openImageModal(imgClone.src);
            });
            const downloadBtn = document.createElement('button');
            downloadBtn.textContent = 'Скачать';
            downloadBtn.className = 'download-image-btn';
            downloadBtn.style.cssText = 'display:block; margin-top:4px; background:var(--accent-soft); border:none; border-radius:6px; padding:2px 8px; font-size:11px; cursor:pointer; color:var(--accent); width:100%; text-align:center;';
            downloadBtn.onclick = (e) => {
                e.stopPropagation();
                _downloadImage(imageUrl, 'generated_image.png');
            };
            wrapper.appendChild(imgClone);
            wrapper.appendChild(downloadBtn);
            parent.replaceChild(wrapper, img);
        });
    }
    async function _downloadImage(imageUrl, filename = 'image.png') {
        try {
            const response = await fetch(imageUrl);
            if (!response.ok) throw new Error('Network error');
            const blob = await response.blob();
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
            _showToast('Изображение сохранено', 'success');
        } catch (err) {
            console.error('Ошибка скачивания:', err);
            _showToast('Не удалось сохранить изображение', 'error');
        }
    }
    function _renderMarkdown(text) {
        if (!text) return '';
        try {
            // ИСПРАВЛЕНИЕ v2: модель может генерировать рассуждение без маркеров.
            // Распознаём по ключевым фразам в начале ответа, XML-тегам <thought> и разделяем по двойному переносу строки.
            const reasoningStartPatterns = [
                /^сначала я подумаю/i,
                /^рассужда[ею]м/i,
                /^ход мыслей/i,
                /^анализ/i,
                /^подума[ею]м/i,
                /^сначала разбер[уё]м/i,
                // English patterns for reasoning mode
                /^first let me think/i,
                /^let me think/i,
                /^my reasoning/i,
                /^my thought/i,
                /^reasoning:/i,
                /^thought process/i,
                /^analysis:/i,
            ];
            
            let reasoningHtml = '';
            let mainText = text;
            
            // Сначала проверяем наличие тегов <thought>...</thought> (новый формат).
            // ИСПРАВЛЕНИЕ: раньше требовался literal \n после \s* — при схлопывании
            // \n\n в один перенос (или его отсутствии, если модель «думала, но не
            // уложилась в токены») блок не поймался бы. Теперь ловим любое
            // количество whitespace (или его отсутствие) между </thought> и ответом.
            const thoughtMatch = text.match(/<thought>([\s\S]*?)<\/thought>\s*([\s\S]*)/i);
            if (thoughtMatch) {
                const reasoningContent = thoughtMatch[1].trim();
                mainText = (thoughtMatch[2] || '').trim();
                
                if (reasoningContent.length > 0) {
                    reasoningHtml = `
                        <div class="reasoning-block">
                            <details>
                                <summary>Reasoning</summary>
                                <div class="reasoning-content">${marked.parse(reasoningContent)}</div>
                            </details>
                        </div>
                    `;
                }
            }
            // Если теги не найдены, проверяем старый формат с ключевыми фразами
            else if (reasoningStartPatterns.some(pat => pat.test(text))) {
                // Ищем двойной перенос строки как разделитель между рассуждением и ответом
                // Важно: разбиваем только по первому вхождению \n\n, чтобы не ломать ответ внутри
                const doubleNewlineIndex = text.indexOf('\n\n');
                if (doubleNewlineIndex !== -1 && doubleNewlineIndex > 0) {
                    // Первая часть — рассуждение, остальное — ответ
                    const reasoningContent = text.substring(0, doubleNewlineIndex).trim();
                    mainText = text.substring(doubleNewlineIndex + 2).trim();
                    
                    if (mainText.length > 0) {
                        reasoningHtml = `
                            <div class="reasoning-block">
                                <details>
                                    <summary>Reasoning</summary>
                                    <div class="reasoning-content">${marked.parse(reasoningContent)}</div>
                                </details>
                            </div>
                        `;
                    } else {
                        // Если после \n\n нет текста, считаем весь текст рассуждением
                        reasoningHtml = `
                            <div class="reasoning-block">
                                <details>
                                    <summary>Reasoning</summary>
                                    <div class="reasoning-content">${marked.parse(text)}</div>
                                </details>
                            </div>
                        `;
                        mainText = '';
                    }
                } else {
                    // Если нет явного разделения, считаем весь текст рассуждением + добавляем подсказку
                    reasoningHtml = `
                        <div class="reasoning-block">
                            <details>
                                <summary>Reasoning</summary>
                                <div class="reasoning-content">${marked.parse(text)}</div>
                            </details>
                        </div>
                    `;
                    mainText = '';
                }
            } else {
                // Старый формат с "---" разделителем (для обратной совместимости)
                const reasoningRegex = /(?:💭\s*)?\**\s*РАССУЖДЕНИЯ?\s*:?\s*\**\s*([\s\S]*?)\s*---/i;
                const match = reasoningRegex.exec(text);
                if (match) {
                    const reasoningContent = match[1].trim();
                    reasoningHtml = `
                        <div class="reasoning-block">
                            <details>
                                <summary>Reasoning</summary>
                                <div class="reasoning-content">${marked.parse(reasoningContent)}</div>
                            </details>
                        </div>
                    `;
                    mainText = text.replace(match[0], '').trim();
                }
            }
            
            // Если mainText пуст, но есть reasoningHtml, показываем только рассуждение
            let html = mainText ? marked.parse(mainText) : '';
            // ИСПРАВЛЕНИЕ: marked оборачивает голые URL в <a href="URL">URL</a>.
            // Ссылки на сгенерированные изображения (не-stream ответы, текст
            // результатов инструментов) превращаем в <img>, иначе картинка
            // приходила только текстовой ссылкой и не отображалась.
            html = html.replace(
                /<a href="(https?:\/\/.+?\/generated_images\/.+?\.png)"[^>]*>[^<]*<\/a>/g,
                '<img src="$1" alt="generated image" style="max-width:100%;border-radius:8px;">'
            );
            if (reasoningHtml) html = reasoningHtml + html;
            return DOMPurify.sanitize(html);
        } catch (e) {
            return _escapeHtml(text);
        }
    }
    function _displayWelcome() {
        _displayAiMessage(
            'Привет! Я AI-ассистент. Могу ответить на вопрос, помочь с кодом или разобрать документ.\n\n' +
            '- **Интернет** — включает поиск и чтение страниц (только когда вы сами нажали кнопку)\n' +
            '- **Рассуждения** — показывает ход мыслей\n' +
            '- Вставьте ссылку — я прочитаю страницу\n' +
            '- Прикрепите изображение для анализа\n' +
            '- Генерация изображений — кнопка рядом с полем ввода',
            false, null, false
        );
    }
    async function _compressImage(dataUrl, maxWidth = CONFIG.imageMaxWidth, quality = CONFIG.imageQuality) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => {
                const canvas = document.createElement('canvas');
                let width = img.width, height = img.height;
                if (width > maxWidth || height > maxWidth) {
                    if (width > height) { height = height * (maxWidth / width); width = maxWidth; }
                    else { width = width * (maxWidth / height); height = maxWidth; }
                }
                canvas.width = width; canvas.height = height;
                canvas.getContext('2d').drawImage(img, 0, 0, width, height);
                resolve(canvas.toDataURL('image/jpeg', quality));
            };
            img.onerror = reject;
            img.src = dataUrl;
        });
    }
    function _showAiTypingIndicator(show, statusText = '') {
        if (!_aiMessagesContainer) return;
        let indicator = _aiMessagesContainer.querySelector('.typing-indicator-message');
        if (show) {
            if (indicator) indicator.remove();
            indicator = document.createElement('div');
            indicator.className = 'message received typing-indicator-message';
            if (statusText) {
                indicator.innerHTML = `
                    <div class="avatar">AI</div>
                    <div class="content">
                        <div style="color:var(--text-secondary);font-size:13px;padding:8px 0;">${_escapeHtml(statusText)}</div>
                    </div>`;
            } else {
                indicator.innerHTML = `
                    <div class="avatar">AI</div>
                    <div class="typing-indicator"><span></span><span></span><span></span></div>`;
            }
            _aiMessagesContainer.appendChild(indicator);
            _aiMessagesContainer.scrollTop = _aiMessagesContainer.scrollHeight;
        } else {
            if (indicator) indicator.remove();
        }
    }
    function _displaySearchSources(results) {
        if (!results || !results.length) return;
        const sourcesDiv = document.createElement('div');
        sourcesDiv.className = 'search-sources animate-fade';
        sourcesDiv.style.cssText = `
            background: var(--bg-secondary);
            border: 1px solid var(--border-color);
            border-radius: 8px;
            padding: 10px 14px;
            margin: 6px 0 6px 36px;
            font-size: 12px;
            color: var(--text-secondary);
        `;
        const links = results
            .filter(r => r.url)
            .map(r => `<a href="${_escapeHtml(r.url)}" target="_blank" rel="noopener" style="color:var(--accent);text-decoration:none;display:block;margin:2px 0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${_escapeHtml(r.title || r.url)}">${_escapeHtml((r.title || r.url).slice(0, 80))}</a>`)
            .join('');
        sourcesDiv.innerHTML = `<span style="opacity:.7;">Источники:</span><div style="margin-top:4px;">${links || '<span style="opacity:.6;">нет прямых ссылок</span>'}</div>`;
        if (_aiMessagesContainer) {
            _aiMessagesContainer.appendChild(sourcesDiv);
            _aiMessagesContainer.scrollTop = _aiMessagesContainer.scrollHeight;
        }
    }
    function _displayResearchResult(data) {
        const confidencePercent = (data.confidence * 100).toFixed(0);
        let header = `**Исследование** | Уверенность: ${confidencePercent}%`;
        let hypoList = Array.isArray(data.hypotheses)
            ? data.hypotheses.map(h => `- ${h}`).join('\n')
            : '*(гипотезы не сгенерированы)*';
        let evidenceText = '';
        if (data.evidence && data.evidence.length) {
            evidenceText = '\n\n**Извлечённые факты:**\n' + data.evidence.map(e => {
                return `- ${e.extracted_facts || (e.web_evidence ? e.web_evidence.slice(0, 150) : '')}`;
            }).join('\n');
        }
        const full = `${header}\n\n**Гипотезы:**\n${hypoList}\n\n**Вывод:**\n${data.answer || 'Нет ответа'}${evidenceText}`;
        _displayAiMessage(full, false, null, true);
    }
    async function _sendResearchQuery(messageText) {
        _showAiTypingIndicator(true, 'Формулирую гипотезы и проверяю факты...');
        try {
            const response = await fetch('/ai/research', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ goal: messageText })
            });
            if (!response.ok) {
                const errText = await response.text();
                throw new Error(`Research API error: ${response.status} ${errText}`);
            }
            const data = await response.json();
            _showAiTypingIndicator(false);
            _displayResearchResult(data);
        } catch (err) {
            console.error('Research error:', err);
            _showAiTypingIndicator(false);
            _displayAiMessage(`Ошибка исследования: ${err.message}`, false, null, true);
        }
    }
    // ─── показ сгенерированного изображения с защитой от дублей ───
    // Раньше картинка показывалась 2-3 раза: событие image_url обрабатывалось
    // и в _sendToAi, и в _attachToActiveAiStream (attach после обрыва сети
    // реплеит буфер), плюс сообщение сохранялось дважды (_displayAiMessage с
    // saveToStorage=true + явный _saveAiMessage) — после перезахода в сессию
    // дубль вылезал из localStorage. Теперь: дедуп по URL в рамках страницы +
    // проверка, что URL ещё нет в сохранённой истории (защита от реплея
    // после перезагрузки) + сохранение только через _displayAiMessage.
    function _handleImageUrlEvent(imageUrl) {
        if (!imageUrl) return;
        if (_displayedImageUrls.has(imageUrl)) return;
        _displayedImageUrls.add(imageUrl);
        const hist = _getStoredHistory(_currentAiSessionId);
        if (hist.some(m => m.role === 'assistant' && (m.text || '').includes(imageUrl))) return;
        const imageMarkdown = `![generated](${imageUrl})`;
        const messageTextWithImage = `Сгенерировано изображение:\n\n${imageMarkdown}`;
        _displayAiMessage(messageTextWithImage, false, null, true); // сохраняет в историю сама
    }

    function _displayAiMessage(text, isUser, imagePreview = null, saveToStorage = true) {
    if (!_aiMessagesContainer) {
        _aiMessagesContainer = document.getElementById('aiMessagesContainer');
        if (!_aiMessagesContainer) return;
    }

    const msgDiv = document.createElement('div');
    msgDiv.className = `message ${isUser ? 'sent' : 'received'} animate-fade`;
    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    let imageHtml = '';
    if (imagePreview) {
        imageHtml = `<img src="${_escapeHtml(imagePreview)}" alt="Attached" style="max-width:200px;max-height:150px;border-radius:8px;margin-bottom:8px;cursor:pointer;" onclick="window.openImageModal && window.openImageModal('${_escapeHtml(imagePreview)}')">`;
    }
    if (isUser) {
        msgDiv.innerHTML = `
            <div class="avatar"></div>
            <div class="content">
                ${imageHtml}
                <div class="markdown-body">${_escapeHtml(text)}</div>
                <div class="meta"><span>${time}</span></div>
            </div>`;
    } else {
        const html = _renderMarkdown(text);
        msgDiv.innerHTML = `
            <div class="avatar">AI</div>
            <div class="content">
                ${imageHtml}
                <div class="markdown-body">${html}</div>
                <div class="meta"><span>${time}</span></div>
            </div>`;
        const markdownBody = msgDiv.querySelector('.markdown-body');
        if (markdownBody) {
            _enhanceCodeBlocks(markdownBody);
            _addImageDownloadButtons(markdownBody);
            _attachReasoningToggle(markdownBody);
        }
    }
    _aiMessagesContainer.appendChild(msgDiv);
    _aiMessagesContainer.scrollTop = _aiMessagesContainer.scrollHeight;
    if (saveToStorage && text && !text.includes('Привет! Я AI-ассистент')) {
        _saveAiMessage(isUser ? 'user' : 'assistant', text, _currentAiSessionId);
    }

    // ✅ Добавлено: пересчёт отступа после добавления сообщения
    if (typeof window.adjustMessagesPadding === 'function') {
        window.adjustMessagesPadding();
    }
    return msgDiv;
}

    // ─── основная отправка ───
    // ai-manager.js — функция _sendToAi (полностью, с исправлением)
    // ─── попытка переподключения к уже идущей на сервере генерации ───
    // === ФИКС ДУБЛИРОВАНИЯ ПОТОКА ===
// Ключевые изменения по сравнению со старой версией:
//   1. В начале — три guard-а: не запускаемся, если основной reader жив
//      (_currentStreamReader), если attach уже идёт (_attachInFlight),
//      если основной путь ещё не отдал reader (см. force-флаг ниже).
//   2. force=true (вызывается ТОЛЬКО из catch-блока _sendToAi, когда основной
//      поток уже умер) — разрешает работать, даже если _currentStreamReader
//      ещё не успел обнулиться в finally.
//   3. Пишем во ЛОКАЛЬНЫЙ буфер `localText`, а не в общий _currentStreamingText.
//      Даже если каким-то чудом гонка случится, два писателя не сложатся
//      друг с другом в одну строку.
//   4. _currentStreamingText присваивается только в самом конце — когда
//      attach успешно досчитал ответ.
    // === ФИКС ДУБЛИРОВАНИЯ ПОТОКА ===
    // Ключевые изменения по сравнению со старой версией:
    //   1. В начале — три guard-а: не запускаемся, если основной reader жив
    //      (_currentStreamReader), если attach уже идёт (_attachInFlight),
    //      если основной путь ещё не отдал reader (см. force-флаг ниже).
    //   2. force=true (вызывается ТОЛЬКО из catch-блока _sendToAi, когда основной
    //      поток уже умер) — разрешает работать, даже если _currentStreamReader
    //      ещё не успел обнулиться в finally.
    //   3. Пишем во ЛОКАЛЬНЫЙ буфер `localText`, а не в общий _currentStreamingText.
    //      Даже если каким-то чудом гонка случится, два писателя не сложатся
    //      друг с другом в одну строку.
    //   4. _currentStreamingText присваивается только в самом конце — когда
    //      attach успешно досчитал ответ.
    //   5. Если сервер сказал no_active_generation, но у нас уже есть
    //      существующий DOM-элемент с обрывком (createdMessage === false) —
    //      пробуем забрать полный ответ через /ai/chat/last_response. Иначе
    //      пользователь видел бы оборванный текст, хотя на сервере уже
    //      сохранён полный ответ в _last_exchange.
    async function _attachToActiveAiStream(force = false) {
        // Не запускаем attach поверх живого основного reader-а.
        if (!force && _currentStreamReader) return false;
        // Не запускаем два attach-а параллельно.
        if (_attachInFlight) return false;
        _attachInFlight = true;

        let createdMessage = false;
        let localMessage = _currentStreamingMessage;

        try {
            if (!localMessage) {
                localMessage = _displayAiMessage('', false, null, false);
                _currentStreamingMessage = localMessage;
                _currentStreamingText = '';
                createdMessage = true;
            }
            const markdownBody = localMessage.querySelector('.content .markdown-body');
            if (!markdownBody) {
                if (createdMessage) { localMessage.remove(); _currentStreamingMessage = null; }
                return false;
            }

            let response;
            try {
                response = await fetch(CONFIG.attachEndpoint, { method: 'GET' });
            } catch (e) {
                if (createdMessage) { localMessage.remove(); _currentStreamingMessage = null; }
                return false;
            }
            if (!response.ok) {
                if (createdMessage) { localMessage.remove(); _currentStreamingMessage = null; }
                return false;
            }

            // Локальный буфер. НЕ трогаем общий _currentStreamingText до самого конца.
            let localText = '';
            let localReasoningText = '';

            let firstTokenReceived = false;
            let streamFinished = false;
            let searchResults = null;
            let noActiveGeneration = false;
            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';
            let rafTimer = null;

            const flushUI = () => {
                markdownBody.innerHTML = _renderMarkdown(localText);
                _enhanceCodeBlocks(markdownBody);
                _addImageDownloadButtons(markdownBody);
                _attachReasoningToggle(markdownBody);
                if (localReasoningText) {
                    _updateReasoningBlock(localMessage, localReasoningText);
                }
                if (_aiMessagesContainer) {
                    _aiMessagesContainer.scrollTop = _aiMessagesContainer.scrollHeight;
                }
            };

            try {
                while (!streamFinished) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    buffer += decoder.decode(value, { stream: true });
                    const lines = buffer.split('\n');
                    buffer = lines.pop() || '';

                    for (const line of lines) {
                        if (!line.startsWith('data: ')) continue;
                        const dataStr = line.slice(6).trim();
                        if (dataStr === '[DONE]') { streamFinished = true; break; }

                        try {
                            const data = JSON.parse(dataStr);
                            if (data.no_active_generation) { noActiveGeneration = true; continue; }
                            if (data.reasoning_token) {
                                localReasoningText += data.reasoning_token;
                                // flushUI вызывается по таймеру — туда же можно докинуть reasoning.
                                if (!rafTimer) {
                                    rafTimer = setTimeout(() => {
                                        rafTimer = null;
                                        flushUI();
                                    }, 50);
                                }
                                continue;
                            }
                            if (data.token) {
                                if (!firstTokenReceived) {
                                    _showAiTypingIndicator(false);
                                    firstTokenReceived = true;
                                    if (localReasoningText) {
                                        _updateReasoningBlock(localMessage, localReasoningText);
                                        _finalizeReasoningBlock(localMessage);
                                    }
                                }
                                localText += data.token;
                                if (!rafTimer) {
                                    rafTimer = setTimeout(() => {
                                        rafTimer = null;
                                        flushUI();
                                    }, 50);
                                }
                            } else if (data.image_url) {
                                _handleImageUrlEvent(data.image_url);
                                firstTokenReceived = true;
                            } else if (data.error) {
                                markdownBody.textContent = data.error;
                                firstTokenReceived = true;
                                streamFinished = true;
                                break;
                            } else if (data.sources) {
                                searchResults = data.sources;
                            }
                        } catch (e) {}
                    }
                }
            } catch (e) {
                // mid-stream обрыв — оставляем то, что успели
            } finally {
                if (rafTimer) { clearTimeout(rafTimer); rafTimer = null; }
                try { reader.releaseLock(); } catch (e) {}
            }

            // === ОБРАБОТКА noActiveGeneration ===
            if (noActiveGeneration && !firstTokenReceived) {
                // Нечего доигрывать: либо ответ уже досчитался раньше, чем мы
                // переподключились, либо генерации не было.
                if (createdMessage) {
                    // Мы создали пустое сообщение сами — убираем его, не ошибка.
                    localMessage.remove();
                    if (_currentStreamingMessage === localMessage) _currentStreamingMessage = null;
                    return false;
                }
                // === ФИКС ОБРЫВАННОГО ОТВЕТА ===
                // У нас уже есть существующий DOM-элемент с обрывком (созданный
                // основным потоком до падения). Сервер говорит, что генерации
                // сейчас нет — но в _last_exchange у него уже может лежать
                // полный ответ (генерация завершилась в фоне, пока шёл
                // сетевой обрыв). Пробуем забрать его через last_response,
                // чтобы пользователь не остался с оборванным текстом.
                try {
                    const res = await fetch('/ai/chat/last_response');
                    if (res.ok) {
                        const data = await res.json();
                        if (data && data.assistant) {
                            const fullText = data.assistant;
                            _currentStreamingText = fullText;
                            markdownBody.innerHTML = _renderMarkdown(fullText);
                            _enhanceCodeBlocks(markdownBody);
                            _addImageDownloadButtons(markdownBody);
                            _attachReasoningToggle(markdownBody);
                            _saveAiMessage('assistant', fullText, _currentAiSessionId);
                            localStorage.removeItem('ai_stream_partial_' + (_currentAiSessionId || 'default'));
                            return true;
                        }
                    }
                } catch (e) {
                    console.warn('[attach] last_response fallback failed:', e);
                }
                // last_response тоже ничего не дал — оставляем как есть
                // (обрывок), не удаляем DOM-элемент, чтобы пользователь хотя
                // бы видел, что успело прийти.
                return false;
            }
            // === КОНЕЦ ОБРАБОТКИ noActiveGeneration ===

            if (firstTokenReceived && localText) {
                // Публикуем локальный буфер как финальный текст.
                _currentStreamingText = localText;
                markdownBody.innerHTML = _renderMarkdown(localText);
                _enhanceCodeBlocks(markdownBody);
                _addImageDownloadButtons(markdownBody);
                _attachReasoningToggle(markdownBody);
                _saveAiMessage('assistant', localText, _currentAiSessionId);
                localStorage.removeItem('ai_stream_partial_' + (_currentAiSessionId || 'default'));
                if (searchResults && searchResults.length) {
                    _displaySearchSources(searchResults);
                }
            }
            return true;
        } finally {
            _attachInFlight = false;
        }
    }

async function _sendToAi(messageText, imageFile) {
    // Проверка контейнера
    if (!_aiMessagesContainer) {
        _aiMessagesContainer = document.getElementById('aiMessagesContainer');
        if (!_aiMessagesContainer && _currentAiSessionId) {
            _initAiChatSession(_currentAiSessionId);
            _aiMessagesContainer = document.getElementById('aiMessagesContainer');
        }
        if (!_aiMessagesContainer) {
            _showToast('Ошибка: контейнер чата не найден', 'error');
            return;
        }
    }

    if (_isSending) { _showToast('Подождите, предыдущий запрос обрабатывается', 'warning'); return; }
    if (!messageText.trim() && !imageFile) { _showToast('Введите сообщение или выберите изображение', 'warning'); return; }
    try { localStorage.removeItem('ai_stream_partial_' + (_currentAiSessionId || 'default')); } catch (e) {}
    _displayedImageUrls = new Set(); // новый запрос — сброс дедупликации картинок

    // Буфер живого reasoning текущего запроса. Сбрасывается на каждый новый
    // запрос, иначе reasoning предыдущего сообщения "протечёт" в следующее.
    let _currentReasoningText = '';
    if (window._aiReasoningTimer) {
        clearTimeout(window._aiReasoningTimer);
        window._aiReasoningTimer = null;
    }

    // === ФИКС ДУБЛИРОВАНИЯ ПОТОКА ===
    // Пока _mainSendActive = true, visibilitychange НЕ будет дёргать attach —
    // иначе он мог бы запуститься параллельно с основным fetch-потоком и
    // записать тот же поток токенов второй раз (см. шапку файла и
    // обработчик visibilitychange).
    _mainSendActive = true;

    // Авто-название
    if (_currentAiSessionId && !_aiNameSet) {
        const firstMsg = messageText.trim();
        if (firstMsg) {
            const newName = firstMsg.slice(0, 30);
            if (newName.length > 2) {
                if (typeof updateAiSessionName === 'function') {
                    updateAiSessionName(_currentAiSessionId, newName);
                }
                _aiNameSet = true;
            }
        }
    }

    // Исследовательский режим отключён по умолчанию (как в Phase3: обычный чат).
    // Явное исследование доступно через кнопку/команду, но не перехватывает обычные сообщения.
    const isResearch = false;

    if (isResearch && !imageFile) {
        _aiMessageInput.disabled = true;
        _aiSendBtn.disabled = true;
        _aiAttachBtn.disabled = true;
        if (_aiImageGenBtn) _aiImageGenBtn.disabled = true;
        if (_aiInternetBtn) _aiInternetBtn.disabled = true;
        if (_aiReasoningBtn) _aiReasoningBtn.disabled = true;
        if (_aiClearHistoryBtn) _aiClearHistoryBtn.disabled = true;
        if (_aiStopBtn) _aiStopBtn.disabled = true;

        const originalText = messageText;
        _aiMessageInput.value = '';
        _clearImagePreview();
        _displayAiMessage(originalText, true, null, true);
        try {
            await _sendResearchQuery(originalText);
        } finally {
            _aiMessageInput.disabled = false;
            _aiSendBtn.disabled = false;
            _aiAttachBtn.disabled = false;
            if (_aiImageGenBtn) _aiImageGenBtn.disabled = false;
            if (_aiInternetBtn) _aiInternetBtn.disabled = false;
            if (_aiReasoningBtn) _aiReasoningBtn.disabled = false;
            if (_aiClearHistoryBtn) _aiClearHistoryBtn.disabled = false;
            if (_aiStopBtn) _aiStopBtn.disabled = false;
            _aiMessageInput.focus();
            _isSending = false;
            _mainSendActive = false;  // === ФИКС ===
        }
        return;
    }

    // ---- ОСНОВНОЙ ПОТОК (обычный чат) ----

    if (_currentStreamReader) {
        try { _currentStreamReader.cancel(); } catch(e) {}
        _currentStreamReader = null;
    }
    _currentStreamingMessage = null;
    _currentStreamingText = '';
    _isSending = true;

    // Запуск метрик
    _aiStartMetrics();

    if (_aiSendBtn) _aiSendBtn.style.display = 'none';
    if (_aiStopBtn) _aiStopBtn.style.display = 'inline-flex';

    const urlMatch = messageText.match(/https?:\/\/[^\s]+/);
    const urlToFetch = urlMatch ? urlMatch[0] : null;

    let imageBase64 = null, imageMime = null, compressedDataUrl = null;
    if (imageFile) {
        const reader = new FileReader();
        compressedDataUrl = await new Promise((resolve) => {
            reader.onload = async (e) => resolve(await _compressImage(e.target.result));
            reader.readAsDataURL(imageFile);
        });
        const parts = compressedDataUrl.split(',');
        imageBase64 = parts[1];
        const mimeMatch = parts[0].match(/^data:(image\/[a-zA-Z]+);?/);
        imageMime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
        _displayAiMessage(messageText || 'Изображение', true, compressedDataUrl, true);
    } else {
        _displayAiMessage(messageText, true, null, true);
    }

    const useWebSearch = _internetEnabled && !urlToFetch;
    const isSearching = useWebSearch || !!urlToFetch;
    _showAiTypingIndicator(true, isSearching ? (urlToFetch ? `Загружаю ${urlToFetch.slice(0, 50)}…` : 'Ищу в интернете и загружаю страницы…') : '');

    _currentAbortController = new AbortController();
    const signal = _currentAbortController.signal;

    try {
        const response = await fetch(CONFIG.apiEndpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                message: messageText,
                image_base64: imageBase64,
                image_mime: imageMime,
                stream: true,
                reasoning: _reasoningEnabled,
                web_search: useWebSearch,
                url_to_fetch: urlToFetch,
                model: (document.getElementById('aiModelSelect')?.value || localStorage.getItem('ai_model') || '').trim() || null,
                persona: (function(){ try { return (JSON.parse(localStorage.getItem('bw_settings_v1')||'{}').aiPersona)||''; } catch { return ''; } })(),
            }),
            signal: signal
        });
        if (!response.ok) {
            const errData = await response.json();
            throw new Error(errData.detail || `HTTP ${response.status}`);
        }
        _currentStreamingMessage = _displayAiMessage('', false, null, false);
        _currentStreamingText = '';
        const markdownBody = _currentStreamingMessage.querySelector('.content .markdown-body');
        if (!markdownBody) throw new Error('UI error');

        let firstTokenReceived = false, streamFinished = false, searchResults = null;
        const reader = response.body.getReader();
        _currentStreamReader = reader;
        const decoder = new TextDecoder();
        let buffer = '';

        while (!streamFinished) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() || '';

            for (const line of lines) {
                if (!line.startsWith('data: ')) continue;
                const dataStr = line.slice(6).trim();
                if (dataStr === '[DONE]') { streamFinished = true; break; }

                try {
                    const data = JSON.parse(dataStr);
                    if (data.status === 'searching') {
                        _showAiTypingIndicator(true, `Ищу: ${data.query || '…'}`);
                        continue;
                    }
                    if (data.status === 'search_done') {
                        _showAiTypingIndicator(true, 'Загружаю содержимое страниц…');
                        continue;
                    }
                    if (data.status === 'search_error') {
                        _showAiTypingIndicator(true, 'Поиск не удался, отвечаю из памяти…');
                        continue;
                    }
                    if (data.status === 'fetching_pages') {
                        _showAiTypingIndicator(true, `Читаю ${data.count || 'несколько'} страниц…`);
                        continue;
                    }
                    if (data.reasoning_token) {
                        _currentReasoningText += data.reasoning_token;
                        // Не убираем typing indicator — модель ещё думает. Блок reasoning
                        // просто появляется над будущим ответом и растёт.
                        if (!window._aiReasoningTimer) {
                            window._aiReasoningTimer = setTimeout(() => {
                                window._aiReasoningTimer = null;
                                _updateReasoningBlock(_currentStreamingMessage, _currentReasoningText);
                            }, 50);
                        }
                        continue;
                    }
                    if (data.token) {
                        if (!firstTokenReceived) {
                            _showAiTypingIndicator(false);
                            firstTokenReceived = true;
                            // Первый content-токен — модель закончила думать, сворачиваем блок.
                            if (_currentReasoningText) {
                                _updateReasoningBlock(_currentStreamingMessage, _currentReasoningText);
                                _finalizeReasoningBlock(_currentStreamingMessage);
                            }
                        }
                        _currentStreamingText += data.token;
                        _aiAddMetricsText(data.token);

                        if (!_partialSaveTimer) {
                            _partialSaveTimer = setTimeout(() => {
                                _partialSaveTimer = null;
                                try {
                                    localStorage.setItem('ai_stream_partial_' + (_currentAiSessionId || 'default'),
                                        JSON.stringify({ text: _currentStreamingText, ts: Date.now() }));
                                } catch (e) {}
                            }, 400);
                        }

                        if (!window._aiUpdateTimer) {
                            window._aiUpdateTimer = setTimeout(() => {
                                markdownBody.innerHTML = _renderMarkdown(_currentStreamingText);
                                _enhanceCodeBlocks(markdownBody);
                                _addImageDownloadButtons(markdownBody);
                                _attachReasoningToggle(markdownBody);
                                if (_aiMessagesContainer) _aiMessagesContainer.scrollTop = _aiMessagesContainer.scrollHeight;
                                window._aiUpdateTimer = null;
                            }, 50);
                        }
                    }
                    else if (data.image_url) {
                        _handleImageUrlEvent(data.image_url);
                        if (!firstTokenReceived) {
                            _showAiTypingIndicator(false);
                            firstTokenReceived = true;
                        }
                        continue;
                    }
                    else if (data.error) {
                        markdownBody.textContent = data.error;
                        firstTokenReceived = true;
                        streamFinished = true;
                        break;
                    } else if (data.sources) {
                        searchResults = data.sources;
                    }
                } catch(e) {}
            }
        }

        if (window._aiUpdateTimer) {
            clearTimeout(window._aiUpdateTimer);
            window._aiUpdateTimer = null;
        }

        if (!firstTokenReceived) {
            _showAiTypingIndicator(false);
            if (markdownBody) markdownBody.textContent = 'Нет ответа от модели.';
        } else if (_currentStreamingText) {
            const finalHtml = _renderMarkdown(_currentStreamingText);
            markdownBody.innerHTML = finalHtml;
            _enhanceCodeBlocks(markdownBody);
            _addImageDownloadButtons(markdownBody);
            _attachReasoningToggle(markdownBody);
            _saveAiMessage('assistant', _currentStreamingText, _currentAiSessionId);
            localStorage.removeItem('ai_stream_partial_' + (_currentAiSessionId || 'default'));
            if (searchResults && searchResults.length) {
                _displaySearchSources(searchResults);
            } else if (useWebSearch) {
                _showToast('Веб-поиск не дал источников — ответ сформирован из памяти', 'warning');
                _tryFetchSearchSources(messageText);
            }
        }

    } catch (err) {
        // === ФИКС ДУБЛИРОВАНИЯ ПОТОКА ===
        // Если ошибка пришла из середины чтения (не user-abort), основной
        // reader уже мёртв, но _currentStreamReader всё ещё ссылается на него
        // до finally. Принудительно освобождаем и обнуляем — иначе attach
        // упрётся в свой же guard `if (_currentStreamReader) return false`.
        if (err.name === 'AbortError') {
            if (_currentStreamReader) {
                try { _currentStreamReader.cancel(); } catch(e) {}
                _currentStreamReader = null;
            }
            _showAiTypingIndicator(false);
            if (_currentStreamingMessage?.parentNode) {
                const errDiv = _currentStreamingMessage.querySelector('.content .markdown-body');
                if (errDiv) errDiv.textContent = 'Ответ прерван пользователем.';
            } else {
                _displayAiMessage('Ответ прерван.', false, null, true);
            }
            _showToast('Генерация остановлена', 'warning');
        } else {
            console.error('AI error:', err);
            if (_currentStreamReader) {
                try { _currentStreamReader.releaseLock(); } catch(e) {}
                _currentStreamReader = null;
            }
            // force=true: основной путь мёртв, attach имеет право забрать поток.
            const recovered = await _attachToActiveAiStream(true).catch(() => false);
            if (!recovered) {
                _showAiTypingIndicator(false);
                if (_currentStreamingMessage?.parentNode) {
                    const errDiv = _currentStreamingMessage.querySelector('.content .markdown-body');
                    if (errDiv) errDiv.textContent = 'Ошибка связи с AI-сервером. Проверьте настройку LM Studio / LLM в config и что сервер доступен.';
                } else {
                    _displayAiMessage('Ошибка связи с AI-сервером.', false, null, true);
                }
            }
        }
    } finally {
        if (window._aiReasoningTimer) {
            clearTimeout(window._aiReasoningTimer);
            window._aiReasoningTimer = null;
        }
        if (_currentStreamReader) {
            try { _currentStreamReader.releaseLock(); } catch(e) {}
            _currentStreamReader = null;
        }
        // Остановка метрик
        _aiStopMetrics();

        _currentStreamingMessage = null;
        _currentStreamingText = '';
        _isSending = false;
        _currentAbortController = null;
        _mainSendActive = false;  // === ФИКС ===

        if (_aiSendBtn) _aiSendBtn.style.display = 'inline-flex';
        if (_aiStopBtn) _aiStopBtn.style.display = 'none';
    }
}

    async function _tryFetchSearchSources(query) {
        try {
            const res = await fetch(CONFIG.searchEndpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ query })
            });
            if (res.ok) {
                const data = await res.json();
                if (data.results?.length) _displaySearchSources(data.results);
            }
        } catch(e) {}
    }

    // ─── превью изображения ───
    function _showImagePreview(file) {
    const oldPreview = document.getElementById('aiImagePreview');
    if (oldPreview) oldPreview.remove();
    const previewContainer = document.createElement('div');
    previewContainer.id = 'aiImagePreview';
    previewContainer.style.cssText = `
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 8px 12px;
        margin: 8px 16px 0 16px;
        background: var(--bg-secondary);
        border-radius: var(--radius-md);
        border: 1px solid var(--border-color);
    `;
    const blobUrl = URL.createObjectURL(file);
    if (_currentImagePreviewUrl) URL.revokeObjectURL(_currentImagePreviewUrl);
    _currentImagePreviewUrl = blobUrl;
    previewContainer.innerHTML = `
        <img src="${blobUrl}" style="width: 40px; height: 40px; object-fit: cover; border-radius: 6px;">
        <span style="font-size: 13px; color: var(--text-secondary); flex: 1;">${_escapeHtml(file.name)}</span>
        <button type="button" id="clearAiImage" class="btn btn-icon" style="font-size: 14px; padding: 4px;" aria-label="Close"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>    `;
    const form = document.querySelector('#aiChatContainer .input-area');
    if (form) {
        form.insertBefore(previewContainer, form.firstChild);
    } else {
        const container = document.getElementById('aiChatContainer');
        if (container) container.appendChild(previewContainer);
    }
    document.getElementById('clearAiImage')?.addEventListener('click', () => {
        if (_currentImagePreviewUrl) URL.revokeObjectURL(_currentImagePreviewUrl);
        _pendingImageFile = null;
        previewContainer.remove();
        _currentImagePreviewUrl = null;
        // ✅ Добавлено: пересчёт отступа после удаления превью
        if (typeof window.adjustMessagesPadding === 'function') {
            window.adjustMessagesPadding();
        }
    });

    // ✅ Добавлено: пересчёт отступа после добавления превью
    if (typeof window.adjustMessagesPadding === 'function') {
        window.adjustMessagesPadding();
    }
    if (_aiMessagesContainer) _aiMessagesContainer.scrollTop = _aiMessagesContainer.scrollHeight;
    if (_aiMessageInput) {
        setTimeout(() => { try { _aiMessageInput.focus(); } catch(e) {} }, 60);
    }
}
    function _clearImagePreview() {
    const previewDiv = document.getElementById('aiImagePreview');
    if (previewDiv) previewDiv.remove();
    if (_currentImagePreviewUrl) {
        URL.revokeObjectURL(_currentImagePreviewUrl);
        _currentImagePreviewUrl = null;
    }
    _pendingImageFile = null;

    // ✅ Добавлено: пересчёт отступа после очистки превью
    if (typeof window.adjustMessagesPadding === 'function') {
        window.adjustMessagesPadding();
    }
}

    // ─── остановка генерации ───
    function _stopAiGeneration() {
    if (_currentAbortController) {
        _currentAbortController.abort();
        _currentAbortController = null;
        // ----- ДОБАВИТЬ ВОССТАНОВЛЕНИЕ -----
        if (_aiStopBtn) _aiStopBtn.style.display = 'none';
        if (_aiSendBtn) _aiSendBtn.style.display = 'inline-flex';
        // ------------------------------------
        _showToast('Остановка генерации...', 'warning');
    } else {
        _showToast('Нет активного запроса', 'warning');
    }
}

    // ─── обновление стилей кнопок ───
    function _updateInternetBtnStyle() {
        if (!_aiInternetBtn) return;
        _aiInternetBtn.setAttribute('data-active', _internetEnabled ? 'true' : 'false');
        _aiInternetBtn.title = _internetEnabled
            ? 'Интернет ВКЛЮЧЁН (буду искать и читать страницы)'
            : 'Интернет ВЫКЛЮЧЕН (только мои знания)';
    }
    function _updateReasoningBtnStyle() {
        if (!_aiReasoningBtn) return;
        _aiReasoningBtn.setAttribute('data-active', _reasoningEnabled ? 'true' : 'false');
        _aiReasoningBtn.title = _reasoningEnabled ? 'Reasoning ON' : 'Reasoning OFF';
    }

    async function _loadAiModels(force = false) {
        const sel = document.getElementById('aiModelSelect') || _aiModelSelect;
        if (!sel) return;
        try {
            const res = await fetch('/ai/models');
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const data = await res.json();
            const models = Array.isArray(data.models) ? data.models : [];
            const saved = localStorage.getItem('ai_model') || '';
            const current = sel.value || saved;
            const keep = new Set();
            // rebuild options: default + models
            sel.innerHTML = '';
            const defOpt = document.createElement('option');
            defOpt.value = '';
            defOpt.textContent = data.default ? `По умолчанию (${data.default})` : 'По умолчанию';
            sel.appendChild(defOpt);
            for (const m of models) {
                const id = (m.id || m.name || '').trim();
                if (!id || keep.has(id)) continue;
                keep.add(id);
                const opt = document.createElement('option');
                opt.value = id;
                opt.textContent = m.name || id;
                sel.appendChild(opt);
            }
            // restore selection
            const want = current || '';
            if (want && [...sel.options].some(o => o.value === want)) {
                sel.value = want;
            } else if (want && want !== '') {
                const opt = document.createElement('option');
                opt.value = want;
                opt.textContent = want + ' (сохранённая)';
                sel.appendChild(opt);
                sel.value = want;
            } else {
                sel.value = '';
            }
            _updateAiStatusLabel(data);
        } catch (e) {
            console.warn('loadAiModels failed', e);
            // keep existing options
            _updateAiStatusLabel();
        }
    }

    function _updateAiStatusLabel(status) {
        const el = document.getElementById('aiStatusSubtitle');
        if (!el) return;
        const sel = document.getElementById('aiModelSelect') || _aiModelSelect;
        const model = (sel && sel.value) ? sel.value : (status && status.default) || localStorage.getItem('ai_model') || '';
        // Под именем ассистента показываем выбранную модель (как в Phase3),
        // а если модель не известна — нейтральный статус.
        el.textContent = model || 'Готов';
        el.title = model || '';
    }

    async function _refreshAiStatus() {
        try {
            const res = await fetch('/ai/status');
            if (!res.ok) return;
            const data = await res.json();
            _updateAiStatusLabel(data);
        } catch (e) {
            _updateAiStatusLabel();
        }
    }

    // ========== Метрики ==========
    function _aiStartMetrics(seedChars = 0) {
        _aiMetrics.active = true;
        _aiMetrics.t0 = performance.now();
        _aiMetrics.elapsed = 0;
        _aiMetrics.chars = Math.max(0, Number(seedChars) || 0);
        if (_aiMetrics.timer) clearInterval(_aiMetrics.timer);
        _aiMetrics.timer = setInterval(_aiRenderMetrics, 200);
        _aiRenderMetrics();
        if (_aiMetricsEl) _aiMetricsEl.classList.add('live');
    }
    function _aiAddMetricsText(text) {
        if (_aiMetrics.active) _aiMetrics.chars += String(text || '').length;
    }
    function _aiStopMetrics() {
        if (!_aiMetrics.active) return;
        _aiMetrics.elapsed = (performance.now() - _aiMetrics.t0) / 1000;
        _aiMetrics.active = false;
        if (_aiMetrics.timer) { clearInterval(_aiMetrics.timer); _aiMetrics.timer = null; }
        _aiRenderMetrics();
        if (_aiMetricsEl) _aiMetricsEl.classList.remove('live');
    }
    function _aiRenderMetrics() {
        if (!_aiMetricSpeed || !_aiMetricTokens || !_aiMetricTime) return;
        const tokens = _aiMetrics.chars ? Math.max(1, Math.round(_aiMetrics.chars / 3.6)) : 0;
        const secs = _aiMetrics.active
            ? Math.max(0, (performance.now() - _aiMetrics.t0) / 1000)
            : _aiMetrics.elapsed;
        const speed = secs > 0.05 ? tokens / secs : 0;
        _aiMetricSpeed.textContent = tokens ? speed.toFixed(1) : '—';
        _aiMetricTokens.textContent = tokens ? String(tokens) : '—';
        _aiMetricTime.textContent = secs ? secs.toFixed(1) : '—';
    }

    // ========== Командная палитра ==========
    function _aiRenderCmdPop() {
        if (!_aiCmdPop) return;
        _aiCmdPop.innerHTML = '';
        for (const c of AI_COMMANDS) {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'cmd-item' + (_cmdIndex === AI_COMMANDS.indexOf(c) ? ' active' : '');
            b.appendChild(document.createElement('span')).className = 'cmd-name';
            b.querySelector('.cmd-name').textContent = '/' + c.name + (c.arg ? ' ' + c.arg : '');
            const hint = document.createElement('span');
            hint.className = 'cmd-hint';
            hint.textContent = c.hint;
            b.appendChild(hint);
            const key = document.createElement('span');
            key.className = 'cmd-key';
            key.textContent = c.local ? 'локально' : 'сервер';
            b.appendChild(key);
            b.onclick = () => {
                _aiCmdPop.hidden = true;
                _cmdOpen = false;
                const val = '/' + c.name + (c.arg ? ' ' + c.arg : '');
                _aiMessageInput.focus();
                _aiMessageInput.value = val;
                _aiMessageInput.setSelectionRange(val.length, val.length);
            };
            _aiCmdPop.appendChild(b);
        }
    }
    function _aiOpenCmdPop() {
        if (!_aiCmdPop) return;
        _cmdOpen = true;
        _cmdIndex = 0;
        _aiCmdPop.hidden = false;
        _aiRenderCmdPop();
        // Панель команд отображается в потоке (над инпутом) — inline-позиционирование не нужно
        _aiCmdPop.style.top = '';
        _aiCmdPop.style.left = '';
        _aiCmdPop.style.minWidth = '';
        _aiCmdPop.style.position = '';
    }
    function _aiCloseCmdPop() {
        _cmdOpen = false;
        if (_aiCmdPop) _aiCmdPop.hidden = true;
    }
    function _aiHandleCmdInput(text) {
        if (!text.startsWith('/')) return null;
        const parts = text.slice(1).trim().split(/\s+/);
        const cmd = parts[0].toLowerCase();
        const arg = parts.slice(1).join(' ');
        const c = AI_COMMANDS.find(c => c.name === cmd);
        if (!c) return null;
        return { cmd, arg, local: !!c.local };
    }

    // ========== Голосовой режим ==========
    let _aiVoiceActive = false;
    let _aiVoiceRec = null;
    let _aiMediaRecorder = null;
    let _aiVoiceChunks = [];

    function _aiSetVoiceActive(active) {
        _aiVoiceActive = active;
        if (_aiVoiceBtn) {
            _aiVoiceBtn.setAttribute('aria-pressed', String(active));
            _aiVoiceBtn.classList.toggle('active', active);
        }
        if (_aiVoiceMeter) _aiVoiceMeter.hidden = !active;
        if (_aiVoiceState) {
            _aiVoiceState.hidden = !active;
            _aiVoiceState.textContent = active ? 'Слушаю…' : '';
        }
        if (_aiSendBtn) _aiSendBtn.disabled = active;
        if (_aiAttachBtn) _aiAttachBtn.disabled = active;
    }

    async function _aiToggleVoice() {
        if (_aiVoiceActive) { _aiStopVoice(); return; }
        // 브라узерная распознавание речи
        if (!('webkitSpeechRecognition' in window) && !('SpeechRecognition' in window)) {
            p3Toast('Голосовой ввод не поддерживается браузером', 'warning');
            return;
        }
        const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
        _aiVoiceRec = new SpeechRecognition();
        _aiVoiceRec.lang = 'ru-RU';
        _aiVoiceRec.continuous = true;
        _aiVoiceRec.interimResults = true;
        _aiVoiceRec.onstart = () => _aiSetVoiceActive(true);
        _aiVoiceRec.onend = () => { if (_aiVoiceActive) _aiSetVoiceActive(false); };
        _aiVoiceRec.onresult = (e) => {
            let final = '', interim = '';
            for (let i = e.resultIndex; i < e.results.length; i++) {
                const r = e.results[i];
                if (r.isFinal) final += r[0].transcript + ' ';
                else interim += r[0].transcript;
            }
            if (final) {
                _aiMessageInput.value = (_aiMessageInput.value + ' ' + final).trim();
                _aiVoiceRec.stop();
            } else if (interim) {
                // подсказка промежуточного результата можно показывать в voice-state
                if (_aiVoiceState) _aiVoiceState.textContent = interim;
            }
        };
        _aiVoiceRec.onerror = (err) => {
            console.error('Voice error:', err);
            _aiSetVoiceActive(false);
            p3Toast('Ошибка голосового ввода: ' + (err.error || 'unknown'), 'error');
        };
        try { _aiVoiceRec.start(); } catch (err) {
            p3Toast('Не удалось запустить микрофон', 'error');
        }
    }

    function _aiStopVoice() {
        if (_aiVoiceRec) { try { _aiVoiceRec.stop(); } catch {}; _aiVoiceRec = null; }
        _aiSetVoiceActive(false);
    }

    // ========== Настройка UI ==========
    function _setupAiUI() {
        if (!_aiSendBtn) return;

        // Кэшируем новые элементы
        _aiCmdPop = document.getElementById('aiCmdPop');
        _aiModelSelect = document.getElementById('aiModelSelect');
        _aiModelsReload = document.getElementById('aiModelsReload');
        _aiMetricsEl = document.getElementById('aiMetrics');
        _aiMetricSpeed = document.getElementById('aiMetricSpeed');
        _aiMetricTokens = document.getElementById('aiMetricTokens');
        _aiMetricTime = document.getElementById('aiMetricTime');
        _aiVoiceBtn = document.getElementById('aiVoiceBtn');
        _aiVoiceMeter = document.getElementById('aiVoiceMeter');
        _aiVoiceState = document.getElementById('aiVoiceState');
        _aiCounter = document.getElementById('aiCounter');

        // Загружаем настройки из shared-ui / localStorage
        const savedModel = localStorage.getItem('ai_model');
        if (_aiModelSelect && savedModel) _aiModelSelect.value = savedModel;

        if (_aiNewChatBtn) {
            _aiNewChatBtn.onclick = () => {
                if (typeof createAiSession === 'function') {
                    const id = createAiSession();
                    loadAiSessionsIntoConversations();
                    if (typeof window.selectConversation === 'function') {
                        const sessions = getAiSessions();
                        const found = sessions.find(s => s.id === id);
                        window.selectConversation(id, found ? found.name : 'AI Chat', false);
                    }
                }
            };
        }
        if (_aiStopBtn) {
            _aiStopBtn.onclick = _stopAiGeneration;
            _aiStopBtn.style.display = 'none';
        }

        // Кнопка настроек
        const aiSettingsBtn = document.getElementById('aiSettingsBtn');
        if (aiSettingsBtn) {
            aiSettingsBtn.onclick = () => {
                if (typeof window.SharedUI !== 'undefined' && window.SharedUI.openSettings) {
                    window.SharedUI.openSettings();
                }
            };
        }

        _aiSendBtn.onclick = async () => {
            const text = _aiMessageInput ? _aiMessageInput.value.trim() : '';
            const image = _pendingImageFile;
            if (!text && !image) {
                p3Toast('Введите сообщение или прикрепите изображение', 'warning');
                return;
            }
            // Команды
            const parsed = _aiHandleCmdInput(text);
            if (parsed) {
                _aiCloseCmdPop();
                if (parsed.local) {
                    _aiRunLocalCommand(parsed.cmd, parsed.arg);
                    return;
                }
                // Серверные команды обрабатываются через /ai/chat (web_search/fetch/memory/remember)
            }
            _aiMessageInput.disabled = true;
            _aiSendBtn.disabled = true;
            _aiAttachBtn.disabled = true;
            if (_aiImageGenBtn) _aiImageGenBtn.disabled = true;
            if (_aiInternetBtn) _aiInternetBtn.disabled = true;
            if (_aiReasoningBtn) _aiReasoningBtn.disabled = true;
            if (_aiClearHistoryBtn) _aiClearHistoryBtn.disabled = true;
            if (_aiVoiceBtn) _aiVoiceBtn.disabled = true;

            const originalText = text;
            const imageToSend = image;
            if (_aiMessageInput) _aiMessageInput.value = '';
            _clearImagePreview();
            try {
                await _sendToAi(originalText, imageToSend);
            } finally {
                _aiMessageInput.disabled = false;
                _aiSendBtn.disabled = false;
                _aiAttachBtn.disabled = false;
                if (_aiImageGenBtn) _aiImageGenBtn.disabled = false;
                if (_aiInternetBtn) _aiInternetBtn.disabled = false;
                if (_aiReasoningBtn) _aiReasoningBtn.disabled = false;
                if (_aiClearHistoryBtn) _aiClearHistoryBtn.disabled = false;
                if (_aiVoiceBtn) _aiVoiceBtn.disabled = false;
                _aiMessageInput.focus();
            }
        };

        if (_aiMessageInput) {
            _aiMessageInput.onkeydown = (e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    _aiSendBtn?.click();
                    return;
                }
                if (_cmdOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Escape')) {
                    e.preventDefault();
                    if (e.key === 'Escape') { _aiCloseCmdPop(); return; }
                    const items = _aiCmdPop ? _aiCmdPop.querySelectorAll('.cmd-item') : [];
                    if (!items.length) return;
                    if (e.key === 'ArrowDown') { _cmdIndex = (_cmdIndex + 1) % items.length; }
                    else { _cmdIndex = (_cmdIndex - 1 + items.length) % items.length; }
                    _aiRenderCmdPop();
                }
            };
            // Командная палитра по вводу '/'
            _aiMessageInput.oninput = (e) => {
                const val = _aiMessageInput.value;
                if (val.startsWith('/') && !val.includes(' ') && !_cmdOpen) { _aiOpenCmdPop(); }
                else if ((!val.startsWith('/') || val.includes(' ')) && _cmdOpen) { _aiCloseCmdPop(); }
                // счётчик символов
                if (_aiCounter) _aiCounter.textContent = val.length + ' симв.';
                // авто-рост
                _aiMessageInput.style.height = 'auto';
                _aiMessageInput.style.height = Math.min(_aiMessageInput.scrollHeight, 180) + 'px';
            };
        }

        if (_aiAttachBtn && _aiImageInput) {
            _aiAttachBtn.onclick = () => _aiImageInput.click();
            _aiImageInput.onchange = async (e) => {
                const file = e.target.files[0];
                if (file && file.type.startsWith('image/')) {
                    _pendingImageFile = file;
                    _showImagePreview(file);
                } else {
                    p3Toast('Пожалуйста, выберите изображение', 'warning');
                }
                _aiImageInput.value = '';
            };
        }

        // Селектор модели
        if (_aiModelSelect) {
            _aiModelSelect.onchange = () => {
                localStorage.setItem('ai_model', _aiModelSelect.value);
                _updateAiStatusLabel();
                p3Toast('Модель: ' + (_aiModelSelect.value || 'по умолчанию'), 'info', 1500);
            };
        }
        if (_aiModelsReload) {
            _aiModelsReload.onclick = async () => {
                await _loadAiModels(true);
                p3Toast('Список моделей обновлён', 'info', 1500);
            };
        }

        if (_aiReasoningBtn) {
            _reasoningEnabled = localStorage.getItem('ai_reasoning_mode') === 'true';
            _updateReasoningBtnStyle();
            _aiReasoningBtn.onclick = () => {
                _reasoningEnabled = !_reasoningEnabled;
                _updateReasoningBtnStyle();
                localStorage.setItem('ai_reasoning_mode', _reasoningEnabled);
                p3Toast(`Режим рассуждений ${_reasoningEnabled ? 'включён' : 'выключен'}`, 'info');
            };
        }

        if (_aiInternetBtn) {
            _internetEnabled = localStorage.getItem('ai_internet') === 'true';
            _updateInternetBtnStyle();
            _aiInternetBtn.onclick = () => {
                _internetEnabled = !_internetEnabled;
                localStorage.setItem('ai_internet', _internetEnabled);
                _updateInternetBtnStyle();
                p3Toast(`Интернет-поиск ${_internetEnabled ? 'включён (буду загружать страницы)' : 'выключен'}`, 'info');
            };
        }

        if (_aiClearHistoryBtn) _aiClearHistoryBtn.onclick = _clearAiHistory;

        // Голосовой режим
        if (_aiVoiceBtn) {
            _aiVoiceBtn.onclick = _aiToggleVoice;
        }

        if (_closeAiChatBtn) {
            _closeAiChatBtn.onclick = () => {
                _aiChatActive = false;
                const firstConv = document.querySelector('.conversation-item:not([data-address^="ai_"])');
                if (firstConv && firstConv.dataset.address) {
                    window.selectConversation(firstConv.dataset.address, '', firstConv.dataset.isGroup === '1');
                } else {
                    window.selectConversation('', '', false);
                    // на мобильном без обычных чатов возвращаемся к списку бесед
                    if (window.innerWidth < 768 && typeof window.showConversationsList === 'function') {
                        window.showConversationsList();
                    }
                }
            };
        }

        // Генерация изображений
        if (_aiImageGenBtn) {
            _aiImageGenBtn.onclick = async () => {
                const rawPrompt = _aiMessageInput.value.trim();
                if (!rawPrompt) {
                    p3Toast('Введите промпт сначала', 'warning');
                    return;
                }
                if (_isSending) {
                    p3Toast('Подождите, текущий запрос обрабатывается', 'warning');
                    return;
                }
                _isSending = true;
                if (_aiMessageInput) _aiMessageInput.value = '';
                _aiMessageInput.disabled = true;
                _aiSendBtn.disabled = true;
                _aiAttachBtn.disabled = true;
                _aiImageGenBtn.disabled = true;
                if (_aiInternetBtn) _aiInternetBtn.disabled = true;
                if (_aiReasoningBtn) _aiReasoningBtn.disabled = true;
                if (_aiClearHistoryBtn) _aiClearHistoryBtn.disabled = true;

                _showAiTypingIndicator(true, 'Генерация изображения...');

                try {
                    let finalPrompt = rawPrompt;
                    try {
                        const enhanceResp = await fetch('/ai/enhance_prompt', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ prompt: rawPrompt })
                        });
                        if (enhanceResp.ok) {
                            const enhanceData = await enhanceResp.json();
                            if (enhanceData.enhanced && enhanceData.enhanced !== rawPrompt) {
                                finalPrompt = enhanceData.enhanced;
                                p3Toast('Промпт улучшен', 'success');
                            }
                        }
                    } catch (enhanceErr) {
                        console.warn('Enhance failed, using original prompt', enhanceErr);
                    }

                    const response = await fetch('/ai/generate_image', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ prompt: finalPrompt })
                    });
                    const data = await response.json();
                    if (response.ok && data.image_base64) {
                        const imageMarkdown = `![generated](data:image/png;base64,${data.image_base64})`;
                        const finalText = `Сгенерировано изображение:\n> ${rawPrompt}\n\n${imageMarkdown}`;
                        _displayAiMessage(finalText, false, null, true);
                    } else {
                        p3Toast(data.detail || data.error || 'Ошибка генерации', 'error');
                    }
                } catch (err) {
                    console.error('Image generation error:', err);
                    p3Toast('Ошибка сети или сервис недоступен', 'error');
                } finally {
                    _isSending = false;
                    _showAiTypingIndicator(false);
                    _aiMessageInput.disabled = false;
                    _aiSendBtn.disabled = false;
                    _aiAttachBtn.disabled = false;
                    _aiImageGenBtn.disabled = false;
                    if (_aiInternetBtn) _aiInternetBtn.disabled = false;
                    if (_aiReasoningBtn) _aiReasoningBtn.disabled = false;
                    if (_aiClearHistoryBtn) _aiClearHistoryBtn.disabled = false;
                    _aiMessageInput.focus();
                }
            };
        }

        // Исследование
        const researchBtn = document.getElementById('aiResearchBtn');
        if (researchBtn) {
            researchBtn.onclick = async () => {
                const text = _aiMessageInput.value.trim();
                if (!text) {
                    p3Toast('Введите вопрос для исследования', 'warning');
                    return;
                }
                if (_isSending) {
                    p3Toast('Подождите, текущий запрос обрабатывается', 'warning');
                    return;
                }
                _isSending = true;
                const originalIcon = researchBtn.textContent;
                researchBtn.textContent = 'Исследование…';
                researchBtn.setAttribute('data-active', 'true');

                _aiMessageInput.disabled = true;
                _aiSendBtn.disabled = true;
                _aiAttachBtn.disabled = true;
                if (_aiImageGenBtn) _aiImageGenBtn.disabled = true;
                if (_aiInternetBtn) _aiInternetBtn.disabled = true;
                if (_aiReasoningBtn) _aiReasoningBtn.disabled = true;
                if (_aiClearHistoryBtn) _aiClearHistoryBtn.disabled = true;

                const originalText = text;
                _aiMessageInput.value = '';
                _clearImagePreview();
                _displayAiMessage(originalText, true, null, true);
                try {
                    await _sendResearchQuery(originalText);
                } finally {
                    _isSending = false;
                    researchBtn.textContent = originalIcon;
                    researchBtn.setAttribute('data-active', 'false');
                    _aiMessageInput.disabled = false;
                    _aiSendBtn.disabled = false;
                    _aiAttachBtn.disabled = false;
                    if (_aiImageGenBtn) _aiImageGenBtn.disabled = false;
                    if (_aiInternetBtn) _aiInternetBtn.disabled = false;
                    if (_aiReasoningBtn) _aiReasoningBtn.disabled = false;
                    if (_aiClearHistoryBtn) _aiClearHistoryBtn.disabled = false;
                    _aiMessageInput.focus();
                }
            };
        }
    }

    // ========== Локальные команды ==========
    function _aiRunLocalCommand(cmd, arg) {
        switch (cmd) {
            case 'new':
                if (typeof createAiSession === 'function') {
                    const id = createAiSession();
                    loadAiSessionsIntoConversations();
                    const sessions = getAiSessions();
                    const found = sessions.find(s => s.id === id);
                    if (typeof window.selectConversation === 'function') {
                        window.selectConversation(id, found ? found.name : 'AI Chat', false);
                    }
                }
                break;
            default:
                p3Toast('Команда /' + cmd + ' пока недоступна локально', 'info');
        }
    }

    // ─── инициализация сессии ───
    function _initAiChatSession(sessionId) {
    if (_aiChatActive && _currentAiSessionId === sessionId) return;
    _aiChatActive = true;
    _currentAiSessionId = sessionId || null;
    _aiNameSet = false;

    _aiMessagesContainer = document.getElementById('aiMessagesContainer');
    _aiMessageInput = document.getElementById('aiMessageInput');
    _aiSendBtn = document.getElementById('aiSendBtn');
    _aiAttachBtn = document.getElementById('aiAttachBtn');
    _aiReasoningBtn = document.getElementById('aiReasoningBtn');
    _aiInternetBtn = document.getElementById('aiInternetBtn');
    _aiImageInput = document.getElementById('aiImageInput');
    _aiClearHistoryBtn = document.getElementById('aiClearHistoryBtn');
    _closeAiChatBtn = document.getElementById('closeAiFromChatBtn') || document.getElementById('closeAiChatBtn');
    _aiStopBtn = document.getElementById('aiStopBtn');
    _aiNewChatBtn = document.getElementById('aiNewChatBtn');
    _aiImageGenBtn = document.getElementById('aiImageGenBtn');
    if (!_aiMessagesContainer) return;
    _loadAiHistory(_currentAiSessionId);
    // ИСПРАВЛЕНИЕ: если последний ответ LLM не был дописан (пользователь вышел
    // из чата или перезагрузил страницу посреди генерации) — достраиваем его
    // с сервера: attach к идущей генерации, либо готовый ответ, либо обрывок.
    _recoverUnfinishedAiMessage().catch(() => {});
    _setupAiUI();
    _loadAiModels().catch(() => {});
    _refreshAiStatus().catch(() => {});
    if (_aiStopBtn) _aiStopBtn.style.display = 'none';
    if (_aiMessagesContainer) _aiMessagesContainer.scrollTop = _aiMessagesContainer.scrollHeight;

    // ✅ Добавлено: пересчёт отступа
    if (typeof window.adjustMessagesPadding === 'function') {
        window.adjustMessagesPadding();
    }
}

    // =================================================================
    // 5. ПРОАКТИВНЫЕ УВЕДОМЛЕНИЯ (polling фоновых находок)
    // =================================================================
    // Бэкенд (CognitiveController._maybe_surface_proactively) складывает
    // находки фоновых циклов (авто-исследование по целям, доисследование
    // тем из рефлексии) в GCN-стор как NOTIFICATION-объекты. Этот poller
    // периодически забирает недоставленные уведомления текущего
    // пользователя через GET /ai/notifications/poll (бэкенд помечает их
    // доставленными сразу при выдаче — повторно они не придут).
    let _notifPollTimer = null;
    const NOTIF_POLL_INTERVAL_MS = 25000;

    async function _pollProactiveNotifications() {
        if (document.visibilityState !== 'visible') return;
        try {
            const res = await fetch('/ai/notifications/poll');
            if (!res.ok) return;
            const data = await res.json();
            const items = (data && data.notifications) || [];
            items.forEach(n => {
                const text = (n && n.text) ? String(n.text) : '';
                if (!text) return;
                // Тост — виден с любого экрана (чаты, список бесед и т.д.)
                _showToast(text, 'info');
                // Опционально: дублируем как сообщение в текущий AI-чат,
                // чтобы находка сохранилась в истории сессии.
                if (_currentAiSessionId && _aiMessagesContainer) {
                    _displayAiMessage(`*Проактивная находка:* ${text}`, false, null, true);
                }
            });
        } catch (e) {
            // Офлайн / 401 (не авторизован) / сбой сети — молча пропускаем тик.
        }
    }

    function _startNotificationPolling() {
        if (_notifPollTimer) return;
        _notifPollTimer = setInterval(_pollProactiveNotifications, NOTIF_POLL_INTERVAL_MS);
        // Первый тик — сразу при загрузке, чтобы не ждать интервал.
        _pollProactiveNotifications();
        // При возврате на вкладку — сразу дотягиваем накопившееся.
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') _pollProactiveNotifications();
        });
    }

    function _stopNotificationPolling() {
        if (_notifPollTimer) {
            clearInterval(_notifPollTimer);
            _notifPollTimer = null;
        }
    }

    // ========== Экспорт / очистка всех чатов (AI + обычные) ==========
    window.exportAllChats = async function() {
        const data = {
            ai_sessions: getAiSessions ? getAiSessions() : [],
            ai_history: {},
            exported_at: new Date().toISOString(),
        };
        // Собираем историю всех AI-сессий
        try {
            const sessions = getAiSessions ? getAiSessions() : [];
            for (const s of sessions) {
                const key = 'ai_chat_history_' + s.id;
                const raw = localStorage.getItem(key);
                data.ai_history[s.id] = raw ? JSON.parse(raw) : [];
            }
        } catch (e) { console.warn('Export history error:', e); }
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'blockcoin_chats_export_' + new Date().toISOString().slice(0, 10) + '.json';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        p3Toast('Чаты экспортированы', 'success');
    };

    window.wipeAllChats = async function() {
        const ok = await (typeof window.showConfirmModal === 'function'
            ? window.showConfirmModal('Очистить все чаты?',
                'Все AI-беседы и их история будут удалены безвозвратно.', 'Удалить', true)
            : confirm('Удалить все AI-чаты?'));
        if (!ok) return;
        try {
            const sessions = getAiSessions ? getAiSessions() : [];
            for (const s of sessions) {
                localStorage.removeItem('ai_chat_history_' + s.id);
                localStorage.removeItem('ai_stream_partial_' + s.id);
            }
            localStorage.removeItem('ai_sessions');
            loadAiSessionsIntoConversations();
            p3Toast('Все AI-чаты удалены', 'success');
            // Переключаемся на первый обычный чат или пустое состояние
            const firstConv = document.querySelector('.conversation-item:not([data-address^="ai_"])');
            if (firstConv?.dataset.address) {
                window.selectConversation(firstConv.dataset.address, '', firstConv.dataset.isGroup === '1');
            }
        } catch (e) {
            console.error('Wipe error:', e);
            p3Toast('Ошибка очистки чатов', 'error');
        }
    };

    // ─── экспорт ───
    window._initAiChatSession = _initAiChatSession;
    window._startNotificationPolling = _startNotificationPolling;
    window._stopNotificationPolling = _stopNotificationPolling;
    window.createAiSession = createAiSession;
    window.getAiSessions = getAiSessions;
    window.saveAiSessions = saveAiSessions;
    window.updateAiSessionName = updateAiSessionName;
    window.loadAiSessionsIntoConversations = loadAiSessionsIntoConversations;

    // =================================================================
    // 4. ИНИЦИАЛИЗАЦИЯ ПРИ ЗАГРУЗКЕ
    // =================================================================
    document.addEventListener('DOMContentLoaded', function() {
        // Загружаем AI-сессии в список разговоров
        loadAiSessionsIntoConversations();
        // Проактивные уведомления фоновых циклов ассистента
        _startNotificationPolling();

        // Добавляем кнопку "Новый AI чат" в панель бесед, если её нет
        const headerActions = document.querySelector('.conversations-header .header-actions');
        if (headerActions) {
            const existingBtn = document.getElementById('newAiChatBtn');
            if (!existingBtn) {
                const btn = document.createElement('button');
                btn.id = 'newAiChatBtn';
                btn.className = 'btn-icon-oval';
                btn.title = 'Новый AI чат';
                btn.setAttribute('aria-label', 'Новый AI чат');
                btn.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14"/><path d="M5 12h14"/><circle cx="19" cy="5" r="2" fill="currentColor" stroke="none"/></svg>';
                btn.onclick = function() {
                    const id = createAiSession();
                    loadAiSessionsIntoConversations();
                    const sessions = getAiSessions();
                    const found = sessions.find(s => s.id === id);
                    window.selectConversation(id, found ? found.name : 'AI Chat', false);
                };
                headerActions.appendChild(btn);
            }
        }

        // Если текущий выбранный чат — AI, инициализируем его
        const currentAddr = window.State?.currentChatAddress;
        if (currentAddr && currentAddr.startsWith('ai_')) {
            const sessions = getAiSessions();
            const found = sessions.find(s => s.id === currentAddr);
            window.selectConversation(currentAddr, found ? found.name : 'AI Chat', false);
        }
    });

    // Перехватываем добавление новых AI-сессий в список при вызове loadConversations
    const _origLoadConversations = window.loadConversations;
    if (_origLoadConversations) {
        window.loadConversations = function() {
            const result = _origLoadConversations.apply(this, arguments);
            setTimeout(loadAiSessionsIntoConversations, 50);
            return result;
        };
    }

    console.log('AI Manager loaded — multiple AI sessions with auto-naming enabled');
})();
// context-menu.js — единый движок контекстных меню:
// • правый клик (ПК) • долгое нажатие (тач/стикус) • вибрация • подсветка цели
// Используется для сообщений чата, списка бесед, контактов и групп.
(function () {
    'use strict';
    if (window._contextMenuLoaded) return;
    window._contextMenuLoaded = true;

    const HOLD_MS = 450;          // длительность долгого нажатия
    const MOVE_TOLERANCE = 12;    // пикселей до — считаем свайпом, а не нажатием
    const HAS_POINTER = typeof window.PointerEvent === 'function';
    const root = document.documentElement;

    // Ensure touch-device mode is set even if the early <head> script was skipped.
    function markTouchDevice() { root.classList.add('is-touch'); }
    try {
        const mq = window.matchMedia;
        const coarse = !!(mq && mq('(pointer: coarse)').matches);
        const hasFine = !!(mq && mq('(any-pointer: fine)').matches);
        if (coarse || ('ontouchstart' in window && !hasFine)) markTouchDevice();
    } catch (e) {}
    window.addEventListener('touchstart', markTouchDevice, { capture: true, passive: true, once: true });

    function clearNativeSelection() {
        try {
            const sel = window.getSelection && window.getSelection();
            if (!sel) return;
            if (sel.removeAllRanges) sel.removeAllRanges();
            if (sel.empty) sel.empty();
        } catch (e) {}
    }

    let activeMenu = null;        // { el, cleanup }
    // Per-element hold state (a single global timer broke the menu when two
    // elements were touched/pressed close together - mobile bug).
    const holdState = new WeakMap();
    let suppressClickUntil = 0;   // блокируем contextmenu сразу после долгого нажатия
    // Флаг вместо окна по времени: после долгого нажатия браузер может прислать click
    // позже любого окна (при долгом удержании). Гасим его один раз, до следующего касания.
    let holdFired = false;

    function sanitizeIcon(raw) {
        raw = String(raw || '');
        if (!raw.trim()) return '';
        // Only ever render SVG markup as an icon; any emoji/text passed by
        // mistake is dropped so a menu item can never show "two icons".
        const start = raw.indexOf('<svg');
        if (start === -1) return '';
        const end = raw.lastIndexOf('</svg>');
        if (end === -1) return '';
        return raw.slice(start, end + 6);
    }

    // ---------- Вспомогательные ----------
    function haptic(ms) {
        try { if (navigator.vibrate) navigator.vibrate(ms || 12); } catch (e) {}
    }

    function closeMenu() {
        if (!activeMenu) return;
        const { el, target, cleanup } = activeMenu;
        activeMenu = null;
        if (target) target.classList.remove('ctx-target-active');
        if (typeof cleanup === 'function') { try { cleanup(); } catch (e) {} }
        el.classList.remove('active', 'ctx-visible');
        el.classList.add('ctx-closing');
        // лёгкая анимация закрытия
        setTimeout(() => el.remove(), 160);
        document.removeEventListener('pointerdown', onDocPointerDown, true);
        document.removeEventListener('touchstart', onDocTouchStart, true);
    }

    function onDocPointerDown(e) {
        if (activeMenu && !e.target.closest('.ctx-menu')) closeMenu();
    }
    function onDocTouchStart(e) {
        if (activeMenu && !e.target.closest('.ctx-menu')) closeMenu();
    }

    function positionMenu(menu, x, y) {
        // Use visual viewport rect so the menu isn't hidden behind the iOS
        // keyboard / browser chrome when the visual viewport is offset.
        const vv = window.visualViewport;
        const offsetLeft = vv ? vv.offsetLeft : 0;
        const offsetTop = vv ? vv.offsetTop : 0;
        const vw = vv ? vv.width : window.innerWidth;
        const vh = vv ? vv.height : window.innerHeight;
        const margin = 8;
        const localX = x - offsetLeft;
        const localY = y - offsetTop;

        menu.style.left = localX + 'px';
        menu.style.top = localY + 'px';
        menu.style.maxHeight = Math.max(120, vh - margin * 2) + 'px';
        const rect = menu.getBoundingClientRect();
        let finalLeft = localX;
        let finalTop = localY;
        if (rect.right > vw - margin) finalLeft = Math.max(margin, vw - rect.width - margin);
        if (rect.bottom > vh - margin) finalTop = Math.max(margin, vh - rect.height - margin);
        // If still overflowing the top, clamp to margin.
        if (finalTop < margin) finalTop = margin;
        if (finalLeft < margin) finalLeft = margin;
        menu.style.left = finalLeft + 'px';
        menu.style.top = finalTop + 'px';
    }

    // ---------- Мобильный жест: свайп в сторону открывает меню ----------
    // Только для устройств с тачскрином (pointer: coarse). На ПК ничего не меняется:
    // там остаётся правый клик. Долгое нажатие на телефоне тоже сохранено.
    function bindSwipe(el, buildItems) {
        const SWIPE_MIN = 56;   // минимальный сдвиг, px, чтобы открыть меню
        const LOCK = 10;        // сначала определяем направление жеста
        let sx = 0, sy = 0, dx = 0, active = false, locked = false, horizontal = false;

        el.addEventListener('touchstart', (e) => {
            if (!e.touches || e.touches.length !== 1) { active = false; return; }
            if (el.classList.contains('ctx-text-select')) { active = false; return; }
            if (e.target.closest('button, a, input, textarea, select, audio, .no-hold')) { active = false; return; }
            const t0 = e.touches[0];
            sx = t0.clientX; sy = t0.clientY;
            dx = 0; locked = false; horizontal = false; active = true;
        }, { passive: true });

        el.addEventListener('touchmove', (e) => {
            if (!active || !e.touches || !e.touches.length) return;
            const t0 = e.touches[0];
            const x = t0.clientX - sx, y = t0.clientY - sy;
            if (!locked && (Math.abs(x) > LOCK || Math.abs(y) > LOCK)) {
                locked = true;
                horizontal = Math.abs(x) > Math.abs(y) * 1.5;
                if (!horizontal) active = false;
                // Any real movement is a scroll/swipe, not a long press.
                const s = holdState.get(el);
                if (s && s.timer) { clearTimeout(s.timer); s.timer = null; }
            }
            if (locked && horizontal && active) {
                dx = x;
                // лёгкое «подтягивание» карточки за пальцем, максимум 90px
                el.style.transition = 'none';
                el.style.transform = 'translateX(' + Math.max(-90, Math.min(90, dx * 0.5)) + 'px)';
            }
        }, { passive: true });

        function reset() {
            active = false;
            el.style.transition = 'transform 0.2s ease';
            el.style.transform = '';
        }

        el.addEventListener('touchend', () => {
            if (!active) return;
            const doOpen = locked && horizontal && Math.abs(dx) >= SWIPE_MIN;
            reset();
            if (!doOpen) return;
            // Клик, который браузер пришлёт после свайпа, не должен открыть чат
            holdFired = true;
            suppressClickUntil = Date.now() + 400;
            haptic(12);
            const items = buildItems(el, { x: sx, y: sy });
            if (items) ContextMenu.open(items, { x: sx, y: sy }, { target: el });
        });
        el.addEventListener('touchcancel', reset);
    }

    // ---------- Публичный API ----------
    window.ContextMenu = {
        /**
         * Открыть меню.
         * items: [{ icon, label, danger, hidden, onClick }] | HTMLElement
         * anchor: {x,y} координаты экрана или HTMLElement (меню привяжется к нему)
         */
        open(items, anchor, opts = {}) {
            closeMenu();
            document.querySelectorAll('.ctx-text-select').forEach(el => el.classList.remove('ctx-text-select'));
            clearNativeSelection();

            const menu = document.createElement('div');
            menu.className = 'ctx-menu';
            menu.setAttribute('role', 'menu');
            // Never let long-press / selection start inside the popup menu itself.
            menu.addEventListener('selectstart', (e) => e.preventDefault());
            menu.addEventListener('dragstart', (e) => e.preventDefault());
            menu.addEventListener('contextmenu', (e) => {
                e.preventDefault();
                e.stopPropagation();
            });

            if (Array.isArray(items)) {
                for (const it of items) {
                    if (!it) continue;
                    if (it.separator) {
                        const sep = document.createElement('div');
                        sep.className = 'ctx-separator';
                        menu.appendChild(sep);
                        continue;
                    }
                    if (it.hidden) continue;
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'ctx-item' + (it.danger ? ' danger' : '');
                    btn.setAttribute('role', 'menuitem');
                    // Одна иконка: берём ТОЛЬКО <svg>-разметку; эмодзи/текст вне тегов
                    // отбрасываются — пункт меню не может показать «две иконки».
                    const iconHtml = sanitizeIcon(it.icon);
                    const labelSpan = document.createElement('span');
                    labelSpan.className = 'ctx-label';
                    labelSpan.textContent = it.label || '';
                    btn.innerHTML = `<span class="ctx-icon">${iconHtml}</span>`;
                    btn.appendChild(labelSpan);
                    // Пункты без текста (например, «Копировать»/«Удалить» в чате)
                    // остаются доступными: подпись уезжает в title/aria-label.
                    const a11yLabel = it.title || it.label || '';
                    if (a11yLabel) {
                        btn.title = a11yLabel;
                        btn.setAttribute('aria-label', a11yLabel);
                    }
                    if (!labelSpan.textContent) btn.classList.add('icon-only');
                    btn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        closeMenu();
                        try { it.onClick && it.onClick(e); } catch (err) { console.error('ctx action:', err); }
                    });
                    menu.appendChild(btn);
                }
            } else if (items instanceof HTMLElement) {
                menu.appendChild(items);
            }

            document.body.appendChild(menu);

            let ax, ay;
            if (anchor instanceof HTMLElement) {
                const r = anchor.getBoundingClientRect();
                ax = r.left + Math.min(r.width / 2, 120);
                ay = r.bottom + 6;
            } else {
                ax = anchor.x; ay = anchor.y;
            }
            positionMenu(menu, ax, ay);

            activeMenu = { el: menu, target: opts.target || null };
            if (opts.target) opts.target.classList.add('ctx-target-active');

            // Esc закрывает меню
            const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); closeMenu(); } };
            document.addEventListener('keydown', onKey);
            activeMenu.cleanup = () => document.removeEventListener('keydown', onKey);

            requestAnimationFrame(() => {
                menu.classList.add('active', 'ctx-visible');
            });
            document.addEventListener('pointerdown', onDocPointerDown, true);
            if (!HAS_POINTER) document.addEventListener('touchstart', onDocTouchStart, true);
            return menu;
        },
        close: closeMenu,
        isOpen: () => !!activeMenu,

        /**
         * Turn on native text selection for one message (touch devices).
         * While active, long-press on that message selects text and shows the
         * OS copy menu instead of opening our custom context menu.
         */
        enableTextSelection(el) {
            if (!el) return;
            document.querySelectorAll('.ctx-text-select').forEach(m => {
                if (m !== el) m.classList.remove('ctx-text-select');
            });
            el.classList.add('ctx-text-select');
            clearNativeSelection();
        },

        /**
         * Навесить обработчики на элемент: правый клик + долгое нажатие.
         * buildItems(targetEl, {x,y}) -> массив items
         */
        bind(el, buildItems, opts = {}) {
            // Marker used by CSS to disable native selection/callout on touch devices.
            if (el.classList) el.classList.add('ctx-bound');
            el.addEventListener('contextmenu', (e) => {
                // Text-selection mode: let the browser's native copy menu through.
                if (el.classList.contains('ctx-text-select')) return;
                // Always stop the native menu and stop bubbling so the global
                // document contextmenu listener can't immediately close ours.
                e.preventDefault();
                e.stopPropagation();
                if (Date.now() < suppressClickUntil || activeMenu) return;
                haptic(8);
                const items = buildItems(el, { x: e.clientX, y: e.clientY });
                if (items) this.open(items, { x: e.clientX, y: e.clientY }, { target: el });
            }, { passive: false });

            // --- Long press: Pointer Events first, touch fallbacks only when
            // pointer events are unavailable (avoids double startHold). ---
            function getState() {
                let s = holdState.get(el);
                if (!s) { s = { timer: null, x: 0, y: 0 }; holdState.set(el, s); }
                return s;
            }
            function cancelHold() {
                const s = holdState.get(el);
                if (s && s.timer) { clearTimeout(s.timer); s.timer = null; }
            }
            function startHold(x, y) {
                const s = getState();
                cancelHold();
                s.x = x; s.y = y;
                s.timer = setTimeout(() => {
                    s.timer = null;
                    const items = buildItems(el, { x: s.x, y: s.y });
                    if (!items) return;
                    haptic(15);
                    suppressClickUntil = Date.now() + 900;
                    holdFired = true;
                    clearNativeSelection();
                    // подсветка-«отклик»: цель слегка сжимается перед появлением меню
                    el.classList.add('ctx-press');
                    setTimeout(() => el.classList.remove('ctx-press'), 200);
                    ContextMenu.open(items, { x: s.x, y: s.y }, { target: el });
                }, HOLD_MS);
            }
            function movedTooFar(x, y) {
                const s = holdState.get(el);
                if (!s || !s.timer) return false;
                if (Math.abs(x - s.x) > MOVE_TOLERANCE || Math.abs(y - s.y) > MOVE_TOLERANCE) {
                    cancelHold();
                    return true;
                }
                return false;
            }

            if (HAS_POINTER) {
                el.addEventListener('pointerdown', (e) => {
                    if (el.classList.contains('ctx-text-select')) return;
                    if (e.pointerType === 'mouse' && e.button !== 0) return; // правый клик обрабатывается выше
                    if (e.target.closest('button, a, input, textarea, select, audio, .no-hold')) return;
                    startHold(e.clientX, e.clientY);
                });
                el.addEventListener('pointermove', (e) => {
                    if (e.pointerType === 'mouse') return;
                    movedTooFar(e.clientX, e.clientY);
                }, { passive: true });
                el.addEventListener('pointerup', cancelHold, { passive: true });
                el.addEventListener('pointercancel', cancelHold, { passive: true });
                el.addEventListener('pointerleave', cancelHold, { passive: true });
            } else {
                // Fallbacks (iOS Safari <13 / old Android WebView)
                el.addEventListener('touchstart', (e) => {
                    if (el.classList.contains('ctx-text-select')) return;
                    if (e.target.closest('button, a, input, textarea, select, audio, .no-hold')) return;
                    const t0 = e.touches[0];
                    if (!t0) return;
                    startHold(t0.clientX, t0.clientY);
                }, { passive: true });
                el.addEventListener('touchmove', (e) => {
                    const t0 = e.touches[0];
                    if (t0) movedTooFar(t0.clientX, t0.clientY);
                }, { passive: true });
                el.addEventListener('touchend', cancelHold, { passive: true });
                el.addEventListener('touchcancel', cancelHold, { passive: true });
            }

            // если тач-скролл начался — отменяем таймер
            el.addEventListener('scroll', cancelHold, { capture: true, passive: true });

            // Свайп — только на сенсорных устройствах
            const coarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
            if (coarse) bindSwipe(el, buildItems);
        }
    };

    // Глобально: клик вне открытого меню закрывает его (страховка).
    // Фаза capture: браузер шлёт «хвостовой» click после долгого нажатия —
    // глушим его ДО onclick беседы/сообщения, иначе меню закрывается сразу.
    // Касание вне открытого меню только закрывает его: клик под ним гасим.
    // Новое касание сбрасывает флаг, поэтому «лишний» клик не съест следующий тап.
    function armClickGuard(e) {
        if (e.target && e.target.closest && e.target.closest('.ctx-menu')) return;
        holdFired = !!(activeMenu && !e.target.closest('.ctx-menu'));
    }
    document.addEventListener('pointerdown', armClickGuard, true);
    if (!HAS_POINTER) document.addEventListener('touchstart', armClickGuard, { capture: true, passive: true });
    document.addEventListener('click', (e) => {
        const inMenu = !!(e.target && e.target.closest && e.target.closest('.ctx-menu'));
        if (!inMenu && holdFired) {
            holdFired = false;
            e.preventDefault();
            e.stopPropagation();
            return;
        }
        if (activeMenu && !inMenu) closeMenu();
    }, true);
    // Safety net: a native context menu that wasn't handled by a bound element
    // closes our custom menu. Ignore events already handled (defaultPrevented).
    document.addEventListener('contextmenu', (e) => {
        const t = e.target;
        if (t && t.closest && t.closest('.ctx-menu')) {
            e.preventDefault();
            return;
        }
        if (e.defaultPrevented) return;
        if (activeMenu) closeMenu();
    });

    // Block accidental text selection on touch: native long-press can start
    // selecting a message before our hold timer opens the custom menu.
    document.addEventListener('selectstart', (e) => {
        const t = e.target;
        if (t && t.closest && t.closest('.ctx-menu')) { e.preventDefault(); return; }
        const tag = ((t && t.tagName) || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select' || (t && t.isContentEditable)) return;
        if (!activeMenu && t && t.closest && t.closest('.ctx-text-select')) return;
        const inBound = !!(t && t.closest && t.closest('.ctx-bound'));
        if (activeMenu || (root.classList.contains('is-touch') && inBound)) {
            e.preventDefault();
        }
    }, true);
    document.addEventListener('dragstart', (e) => {
        const t = e.target;
        if (!t || !t.closest) return;
        if (t.closest('.ctx-menu')) { e.preventDefault(); return; }
        if (!root.classList.contains('is-touch')) return;
        if (!t.closest('.ctx-text-select') && t.closest('.ctx-bound')) e.preventDefault();
    }, true);

    // Leaving text-selection mode: tapping/clicking outside the selected message
    // restores normal long-press behavior and clears the old selection.
    document.addEventListener('click', (e) => {
        const t = e.target;
        const inside = !!(t && t.closest && t.closest('.ctx-text-select'));
        if (inside) return;
        const activeSelectable = document.querySelector('.ctx-text-select');
        if (!activeSelectable) return;
        document.querySelectorAll('.ctx-text-select').forEach(el => el.classList.remove('ctx-text-select'));
        clearNativeSelection();
    }, true);
})();

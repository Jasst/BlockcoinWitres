/**
 * mobile-viewport.js - iPhone/iPad/Android friendly viewport height.
 *
 * Sets --app-h from visual viewport so the chat layout fits when the
 * on-screen keyboard opens (iOS Safari/PWA, Android Chrome).
 * Also marks platform classes (is-ios / is-android) and notifies listeners
 * with an `app:viewportchange` CustomEvent (debounced via rAF).
 */
(function () {
    if (window._mobileViewportLoaded) return;
    window._mobileViewportLoaded = true;

    const root = document.documentElement;
    const body = document.body;
    const vv = window.visualViewport;
    let raf = 0;
    let lastHeight = 0;
    let lastKeyboard = false;

    // Platform / form-factor hints for CSS (iOS quirks, Android keyboard, etc.)
    try {
        const ua = navigator.userAgent || '';
        const platform = navigator.platform || '';
        const isIOS = /iPad|iPhone|iPod/.test(ua) ||
            (platform === 'MacIntel' && navigator.maxTouchPoints > 1);
        const isAndroid = /Android/i.test(ua);
        if (isIOS) root.classList.add('is-ios');
        if (isAndroid) root.classList.add('is-android');
        const isStandalone = window.matchMedia?.('(display-mode: standalone)')?.matches ||
            navigator.standalone === true;
        if (isStandalone) root.classList.add('is-standalone');
        // Touch capability drives hover/active behavior in CSS.
        if (window.matchMedia?.('(hover: none), (pointer: coarse)')?.matches) {
            root.classList.add('is-touch');
        }
    } catch (e) { /* ignore */ }

    function isChatPage() {
        return document.body && document.body.classList.contains('page-chat');
    }

    function resetScroll() {
        if (!isChatPage()) return;
        const docEl = document.documentElement;
        const vvOffset = vv ? vv.offsetTop : 0;
        if (window.scrollY !== 0 || docEl.scrollTop !== 0 || document.body.scrollTop !== 0 || vvOffset !== 0) {
            try { window.scrollTo(0, 0); } catch (e) {}
            docEl.scrollTop = 0;
            document.body.scrollTop = 0;
        }
        // iOS can leave the visual viewport panned (offsetTop > 0) after keyboard dismiss.
        if (vv && vv.offsetTop !== 0 && typeof vv.scrollTo === 'function') {
            try { vv.scrollTo(0, 0); } catch (e) {}
        }
    }

    function apply() {
        raf = 0;
        const layoutH = window.innerHeight;
        const vvHeight = vv ? vv.height : layoutH;
        const vvOffsetTop = vv ? vv.offsetTop : 0;
        if (!vvHeight || !layoutH) return;
        const keyboardOpen = vv ? (layoutH - vvHeight) > 140 : false;
        // When keyboard is closed prefer the layout viewport height. iOS can
        // keep visual/layout viewport sizes stale for a moment after dismiss,
        // which leaves the fixed bottom nav/composer "lifted".
        const height = keyboardOpen ? vvHeight : layoutH;
        const rounded = Math.round(height);
        const heightChanged = rounded !== lastHeight;
        const kbChanged = keyboardOpen !== lastKeyboard;

        if (heightChanged) {
            lastHeight = rounded;
            root.style.setProperty('--app-h', rounded + 'px');
        }
        if (kbChanged) {
            lastKeyboard = keyboardOpen;
            if (document.body) document.body.classList.toggle('kb-open', keyboardOpen);
            // Keyboard closing on iOS can leave the layout viewport scrolled;
            // reset several times as iOS settles and re-measure after settle.
            if (!keyboardOpen) {
                requestAnimationFrame(resetScroll);
                setTimeout(resetScroll, 60);
                setTimeout(resetScroll, 180);
                setTimeout(resetScroll, 350);
                setTimeout(schedule, 80);
                setTimeout(schedule, 220);
                setTimeout(schedule, 420);
            }
        }

        if (keyboardOpen) {
            resetScroll();
        } else if (vvOffsetTop !== 0 || window.scrollY !== 0 || document.documentElement.scrollTop !== 0 || document.body.scrollTop !== 0) {
            // Stray pan after keyboard close / bounce.
            resetScroll();
        }

        if (heightChanged || kbChanged) {
            try {
                window.dispatchEvent(new CustomEvent('app:viewportchange', {
                    detail: { height: rounded, keyboardOpen: keyboardOpen }
                }));
            } catch (e) { /* older browsers */ }
        }
    }

    function schedule() {
        if (raf) return;
        raf = requestAnimationFrame(apply);
    }

    apply();
    window.addEventListener('resize', schedule, { passive: true });
    window.addEventListener('orientationchange', function () { setTimeout(schedule, 250); }, { passive: true });
    if (vv) {
        vv.addEventListener('resize', schedule, { passive: true });
        vv.addEventListener('scroll', schedule, { passive: true });
    }

    // Prevent iOS focus-scroll jump on chat composer.
    document.addEventListener('focusin', function (e) {
        if (!isChatPage()) return;
        const t = e.target;
        if (!t) return;
        const tag = (t.tagName || '').toLowerCase();
        if (tag !== 'input' && tag !== 'textarea' && !t.isContentEditable) return;
        // Immediate + next ticks (iOS scrolls asynchronously)
        resetScroll();
        requestAnimationFrame(resetScroll);
        setTimeout(resetScroll, 50);
        setTimeout(resetScroll, 300);
    });

    // When keyboard closes, normalize scroll.
    document.addEventListener('focusout', function () {
        if (!isChatPage()) return;
        setTimeout(resetScroll, 60);
        setTimeout(resetScroll, 180);
        setTimeout(resetScroll, 350);
        setTimeout(schedule, 80);
        setTimeout(schedule, 420);
    });

    // Safety net: on chat page the window itself must never stay scrolled
    // (iOS keyboard can pan the layout viewport, leaving fixed bottom UI "lifted").
    window.addEventListener('scroll', function () {
        if (!isChatPage()) return;
        if (window.scrollY !== 0 || document.documentElement.scrollTop !== 0 || document.body.scrollTop !== 0) {
            // Don't fight active keyboard focus positioning; apply() handles it.
            if (!lastKeyboard) resetScroll();
        }
    }, { passive: true });
})();

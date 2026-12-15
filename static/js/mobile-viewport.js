/**
 * mobile-viewport.js — iPhone/iPad friendly viewport height.
 *
 * Проблема: 100dvh не учитывает экранную клавиатуру (iOS Safari/PWA не меняет
 * layout viewport), из-за чего композер и кнопки отправки оказываются под
 * клавиатурой, а при схлопывании панелей Safari шапка «прыгает».
 *
 * Решение: пишем реальную высоту visual viewport в --app-h и используем её
 * для высоты чата (см. style.css, раздел «iPhone / mobile hardening»).
 */
(function () {
    if (window._mobileViewportLoaded) return;
    window._mobileViewportLoaded = true;

    const root = document.documentElement;
    const vv = window.visualViewport;
    let raf = 0;

    function isChatPage() {
        return document.body && document.body.classList.contains('page-chat');
    }

    function apply() {
        raf = 0;
        const height = vv ? vv.height : window.innerHeight;
        if (!height) return;
        root.style.setProperty('--app-h', Math.round(height) + 'px');

        // Клавиатура открыта? (на iOS visual viewport заметно ниже layout viewport)
        const keyboardOpen = vv ? (window.innerHeight - vv.height) > 140 : false;
        if (document.body) document.body.classList.toggle('kb-open', keyboardOpen);

        // iOS прокручивает страницу вверх при фокусе на поле ввода. Чат — это
        // layout фиксированной высоты, поэтому возвращаем верх на место,
        // иначе шапка уезжает за край экрана.
        if (keyboardOpen && isChatPage() && window.scrollY) {
            window.scrollTo(0, 0);
        }
    }

    function schedule() {
        if (raf) return;
        raf = requestAnimationFrame(apply);
    }

    apply();
    window.addEventListener('resize', schedule);
    window.addEventListener('orientationchange', function () { setTimeout(apply, 250); });
    if (vv) {
        vv.addEventListener('resize', schedule);
        vv.addEventListener('scroll', schedule);
    }
})();

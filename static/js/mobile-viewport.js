/* mobile-viewport.js
 * Согласован с style.css (переменные --app-h, --vv-offset-top, класс body.kb-open).
 *
 * - Пока клавиатура ЗАКРЫТА: ничего не переопределяем, работает CSS (100dvh).
 *   Это убирает неверную высоту при старте iOS PWA.
 * - Когда клавиатура ОТКРЫТА: --app-h = высота visual viewport,
 *   --vv-offset-top = его сдвиг (iOS панорамирует страницу при фокусе).
 * - kb-open ставится СРАЗУ на focusin (до анимации клавиатуры), чтобы нижняя
 *   панель не мелькала над клавиатурой.
 * - Блокирует pinch-zoom жестами; после blur сбрасывает залипший сдвиг на чате.
 */
(function () {
  'use strict';
  if (window._mobileViewportInit) return;
  window._mobileViewportInit = true;

  var root = document.documentElement;
  var vv = window.visualViewport;
  var coarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  var NON_TEXT = /^(button|checkbox|radio|submit|file|range|color|image|reset)$/i;

  var baseH = window.innerHeight;
  var baseW = window.innerWidth;
  var forceUntil = 0;
  var raf = 0;
  var timer = 0;

  function isTextField(el) {
    if (!el) return false;
    if (el.tagName === 'TEXTAREA') return true;
    if (el.tagName === 'INPUT') return !NON_TEXT.test(el.type || 'text');
    return !!el.isContentEditable;
  }

  function onChatPage() {
    return !!(document.body && document.body.classList.contains('page-chat'));
  }

  var lastSafeKey = null;
  function updateSafeBottom() {
    var key = window.innerWidth + 'x' + window.innerHeight;
    if (key === lastSafeKey) return;
    lastSafeKey = key;
    var safeB = safeBottomInset();
    if (safeB > 0) root.style.setProperty('--safe-bottom', safeB + 'px');
    else root.style.removeProperty('--safe-bottom');
  }

  function apply() {
    raf = 0;
    var body = document.body;
    if (!body) return;

    updateSafeBottom();

    var active = isTextField(document.activeElement);

    // Пока поле не в фокусе (или сменилась ширина/ориентация) —
    // запоминаем высоту без клавиатуры.
    if (!active || window.innerWidth !== baseW) {
      baseH = window.innerHeight;
      baseW = window.innerWidth;
    }

    var h = vv ? vv.height : window.innerHeight;
    var kb = Math.max(0, baseH - h);
    var open = active && (kb > 100 || (coarse && Date.now() < forceUntil));

    body.classList.toggle('kb-open', open);

    // Если iOS оставил страницу зазумленной — пробуем вернуть масштаб 1.
    if (vv && !active && Math.abs(vv.scale - 1) > 0.01) resetZoom();

    if (open) {
      root.style.setProperty('--app-h', Math.round(h) + 'px');
      root.style.setProperty('--vv-offset-top', Math.round(vv ? vv.offsetTop : 0) + 'px');
    } else {
      root.style.removeProperty('--app-h');
      root.style.removeProperty('--vv-offset-top');

      // iOS PWA: на странице чата layout viewport (а значит и body с inset:0)
      // может быть короче экрана (у вас на safe-area-inset-top = 54px).
      // Берём высоту экрана из screen.* — она от страницы не зависит.
      var m = measureScreen();
      var boxH = m ? m.inset : window.innerHeight;
      var full = fullScreenHeight();
      if (m) full = Math.max(full, m.bottom);
      if (full - boxH > 1 && full - boxH < 150) {
        root.style.setProperty('--screen-h', Math.round(full) + 'px');
      } else {
        root.style.removeProperty('--screen-h');
      }
      if ((window.scrollX || window.scrollY) && onChatPage()) {
        window.scrollTo(0, 0);
      }
    }
  }

  // Две невидимые "пробы":
  //  probeBottom — fixed; bottom:0  → где РЕАЛЬНО нижний край экрана (как у нижней панели на «Звонках»)
  //  probeInset  — fixed; top:0; bottom:0 → какую высоту даёт inset:0 (так считается body чата)
  // На iOS PWA они могут расходиться (у вас на 54px = safe-area-inset-top).
  var probeBottom, probeInset, probeSafe;
  function ensureProbes() {
    if (probeBottom || !document.body) return;
    var css = 'position:fixed;left:0;width:0;visibility:hidden;pointer-events:none;';
    probeBottom = document.createElement('div');
    probeBottom.setAttribute('aria-hidden', 'true');
    probeBottom.style.cssText = css + 'bottom:0;height:0';
    probeInset = document.createElement('div');
    probeInset.setAttribute('aria-hidden', 'true');
    probeInset.style.cssText = css + 'top:0;bottom:0';
    probeSafe = document.createElement('div');
    probeSafe.setAttribute('aria-hidden', 'true');
    probeSafe.style.cssText = css + 'bottom:0;height:0;box-sizing:content-box;padding-bottom:env(safe-area-inset-bottom, 0px)';
    document.body.appendChild(probeBottom);
    document.body.appendChild(probeInset);
    document.body.appendChild(probeSafe);
  }

  // Vertical size of the physical screen in CSS px (orientation-aware).
  function physicalScreenHeight() {
    var a = (window.screen && window.screen.width) || 0;
    var b = (window.screen && window.screen.height) || 0;
    var long = Math.max(a, b), short = Math.min(a, b);
    return window.innerWidth > window.innerHeight ? short : long;
  }

  // Real bottom safe inset INSIDE the page viewport.
  // Some shells (standalone PWA / WebView with reserved system bar) already end the
  // layout viewport above the system navigation area while still reporting a non-zero
  // env(safe-area-inset-bottom). Adding it again creates an empty strip under the UI.
  function safeBottomInset() {
    ensureProbes();
    if (!probeSafe) return 0;
    var envB = parseFloat(window.getComputedStyle(probeSafe).paddingBottom) || 0;
    if (envB <= 0) return 0;
    var gap = physicalScreenHeight() - window.innerHeight;
    if (gap > 0 && gap < 200) envB = Math.max(0, envB - gap);
    return Math.round(envB);
  }
  function measureScreen() {
    ensureProbes();
    if (!probeBottom) return null;
    return {
      bottom: probeBottom.getBoundingClientRect().bottom,
      inset: probeInset.getBoundingClientRect().height
    };
  }

  // Полная высота экрана для iOS PWA (standalone). Иначе 0 — не вмешиваемся.
  function fullScreenHeight() {
    if (navigator.standalone !== true) return 0;
    var a = screen.width, b = screen.height;
    var long = Math.max(a, b), short = Math.min(a, b);
    return window.innerWidth > window.innerHeight ? short : long;
  }

  var lastZoomReset = 0;
  function resetZoom() {
    if (Date.now() - lastZoomReset < 2000) return;
    lastZoomReset = Date.now();
    var m = document.querySelector('meta[name="viewport"]');
    if (!m) return;
    var c = m.getAttribute('content');
    m.setAttribute('content', c + ', shrink-to-fit=no');
    setTimeout(function () { m.setAttribute('content', c); }, 80);
  }

  function schedule() {
    if (!raf) raf = requestAnimationFrame(apply);
  }

  if (vv) {
    vv.addEventListener('resize', schedule);
    vv.addEventListener('scroll', schedule);
  }
  window.addEventListener('resize', schedule, { passive: true });
  window.addEventListener('orientationchange', function () { setTimeout(apply, 300); });
  window.addEventListener('pageshow', function () { setTimeout(apply, 50); });
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) { setTimeout(apply, 100); setTimeout(apply, 400); }
  });

  document.addEventListener('focusin', function (e) {
    if (!isTextField(e.target)) return;
    forceUntil = Date.now() + 800;       // предварительно считаем, что клавиатура откроется
    apply();                             // синхронно — без мигания панели
    clearTimeout(timer);
    timer = setTimeout(apply, 850);      // если клавиатуры нет (hardware keyboard) — откат
  }, true);

  document.addEventListener('focusout', function () {
    setTimeout(function () {
      apply();
      if (!isTextField(document.activeElement) && onChatPage()) {
        window.scrollTo(0, 0);           // сброс залипшего сдвига после закрытия клавиатуры
      }
    }, 100);
  }, true);

  // iOS: запрет pinch-zoom жестом (на случай, если Safari игнорирует maximum-scale)
  ['gesturestart', 'gesturechange', 'gestureend'].forEach(function (ev) {
    document.addEventListener(ev, function (e) { e.preventDefault(); }, { passive: false });
  });

  // ---- Диагностика: открыть любую страницу с ?debug=1 (выключить: ?debug=0) ----
  function initDebug() {
    var on = false;
    try {
      if (/[?&]debug=1/.test(location.search)) localStorage.setItem('vvdebug', '1');
      if (/[?&]debug=0/.test(location.search)) localStorage.removeItem('vvdebug');
      on = localStorage.getItem('vvdebug') === '1';
    } catch (e) {}
    if (!on || !document.body) return;

    var probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;' +
      'padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)';
    document.body.appendChild(probe);

    var box = document.createElement('div');
    box.style.cssText = 'position:fixed;top:60px;left:4px;z-index:2147483647;pointer-events:none;' +
      'font:10px/1.35 ui-monospace,Menlo,monospace;color:#0f0;background:rgba(0,0,0,.82);' +
      'padding:4px 6px;border-radius:6px;white-space:pre';
    document.body.appendChild(box);

    function r(n) { return Math.round(n * 10) / 10; }
    function rect(el) {
      if (!el) return 'нет';
      var b = el.getBoundingClientRect();
      return 'top ' + r(b.top) + ' bottom ' + r(b.bottom) + ' h ' + r(b.height);
    }
    function tick() {
      var cs = getComputedStyle(probe);
      var nav = document.querySelector('.bottom-nav');
      box.textContent =
        'build: mv-3  path: ' + location.pathname + '\n' +
        'fullScreenH: ' + fullScreenHeight() + '\n' +
        'standalone: ' + (navigator.standalone === true) + '\n' +
        'innerH/W: ' + window.innerHeight + ' / ' + window.innerWidth + '\n' +
        'screenH: ' + screen.height + '\n' +
        'clientH: ' + document.documentElement.clientHeight + '\n' +
        'vv h/w: ' + (vv ? r(vv.height) + ' / ' + r(vv.width) : '-') + '\n' +
        'vv scale: ' + (vv ? r(vv.scale) : '-') + '\n' +
        'vv offTop/Left: ' + (vv ? r(vv.offsetTop) + ' / ' + r(vv.offsetLeft) : '-') + '\n' +
        'probe bottom/inset: ' + (function () { var m = measureScreen(); return m ? r(m.bottom) + ' / ' + r(m.inset) : '-'; })() + '\n' +
        '--screen-h: ' + (root.style.getPropertyValue('--screen-h') || 'нет') + '\n' +
        'scrollY: ' + window.scrollY + '\n' +
        'safe top/bottom: ' + cs.paddingTop + ' / ' + cs.paddingBottom + '\n' +
        'body: ' + rect(document.body) + '\n' +
        'nav: ' + rect(nav) + '\n' +
        'body class: ' + document.body.className;
    }
    tick();
    setInterval(tick, 500);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', apply);
  } else {
    apply();
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initDebug);
  } else {
    initDebug();
  }
})();

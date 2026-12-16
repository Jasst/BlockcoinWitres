/**
 * shared-ui.js — Общие UI-компоненты (вдохновлено Phase3 / ТРИПЛЕКСИЯ):
 *  - Тост-уведомления (p3-toast)
 *  - Менеджер диалогов (settings, confirm, lightbox, file viewer)
 *  - Менеджер настроек (compact, font size, voice, web search)
 *  - Вспомогательные функции для анимации и доступности
 */
(function() {
  'use strict';

  if (window.SharedUILoaded) return;
  window.SharedUILoaded = true;

  // ========== Тост ==========
  const toastEl = document.getElementById('p3-toast');
  let toastTimer = null;

  function p3Toast(message, type = 'info', duration = 3000) {
    if (!toastEl) {
      // fallback: старый NotificationManager
      if (window.NotificationManager?.showToast) {
        window.NotificationManager.showToast(message, type);
      } else {
        console.log(`[${type}] ${message}`);
      }
      return;
    }
    const icons = {
      info: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>',
      success: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
      error: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
      warning: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>'
    };
    toastEl.className = '';
    toastEl.classList.add(type);
    toastEl.innerHTML = `
      <span class="p3-toast-icon">${icons[type] || icons.info}</span>
      <span>${escapeHtml(message)}</span>
    `;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.classList.remove('show');
    }, duration);
  }

  function escapeHtml(str) {
    if (!str) return '';
    return str.replace(/[&<>]/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[m]));
  }

  // UI-масштаб (s/m/l) — применяет коэффициент к --ui-scale
  window.setUIScale = function(value) {
    const scale = { s: 0.92, m: 1, l: 1.12 }[value] || 1;
    document.documentElement.style.setProperty('--ui-scale', String(scale));
  };

  window.p3Toast = p3Toast;

  // ========== Тема (глобально, переживает SPA-переходы) ==========
  function syncThemeColorMeta(isLight) {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', isLight ? '#f4f6fa' : '#0f1115');
    const scheme = document.querySelector('meta[name="color-scheme"]');
    if (scheme) scheme.setAttribute('content', isLight ? 'light' : 'dark');
  }

  function syncThemeIcons(isLight) {
    const sunIcon = document.querySelector('.sun-icon');
    const moonIcon = document.querySelector('.moon-icon');
    if (sunIcon) sunIcon.classList.toggle('hidden', isLight);
    if (moonIcon) moonIcon.classList.toggle('hidden', !isLight);
  }

  window.toggleTheme = function() {
    const body = document.body;
    const isLight = body.classList.toggle('light-theme');
    try { localStorage.setItem('theme', isLight ? 'light' : 'dark'); } catch (e) {}
    syncThemeIcons(isLight);
    syncThemeColorMeta(isLight);
    return isLight;
  };

  (function initThemeGlobal() {
    let isLight = false;
    try { isLight = (localStorage.getItem('theme') || 'dark') === 'light'; } catch (e) {}
    if (isLight) document.body.classList.add('light-theme');
    syncThemeIcons(isLight);
    syncThemeColorMeta(isLight);
  })();

  // Один делегированный обработчик на документ: работает и после SPA-замены
  // контента, и не дублируется со скриптами страниц.
  if (!window._themeDelegated) {
    window._themeDelegated = true;
    document.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('#themeToggleBtn') : null;
      if (!btn) return;
      e.preventDefault();
      window.toggleTheme();
    });
  }

  // After SPA navigation the profile markup is re-created with default icons;
  // re-sync them with the persisted theme.
  if (!window._themeNavBound) {
    window._themeNavBound = true;
    window.addEventListener('app:navigated', () => {
      const isLight = document.body.classList.contains('light-theme');
      syncThemeIcons(isLight);
      syncThemeColorMeta(isLight);
    });
  }

  // ========== Менеджер диалогов ==========
  const dialogs = {
    settings: document.getElementById('settingsDialog'),
    confirm: document.getElementById('confirmDialog'),
  };

  const lightbox = {
    el: document.getElementById('imageLightbox'),
    img: document.getElementById('lightboxImage'),
    title: document.getElementById('lightboxTitle'),
    closeBtn: document.getElementById('lightboxClose'),
    prevBtn: document.getElementById('lightboxPrev'),
    nextBtn: document.getElementById('lightboxNext'),
    stage: document.getElementById('lightboxStage'),
    items: [],
    index: 0,
    open: false,
  };

  const fileViewer = {
    el: document.getElementById('fileViewer'),
    name: document.getElementById('fileViewerName'),
    sub: document.getElementById('fileViewerSub'),
    body: document.getElementById('fileViewerBody'),
    loading: document.getElementById('fileViewerLoading'),
    copyBtn: document.getElementById('fileViewerCopy'),
    downloadBtn: document.getElementById('fileViewerDownload'),
    closeBtn: document.getElementById('fileViewerClose'),
    currentUrl: null,
    currentText: null,
  };

  // Закрытие диалога по Esc
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (lightbox.open) { closeLightbox(); e.preventDefault(); return; }
      [dialogs.settings, dialogs.confirm].forEach(d => {
        if (d && d.open) { d.close('cancel'); e.preventDefault(); }
      });
      if (fileViewer.el && !fileViewer.el.hidden) { closeFileViewer(); e.preventDefault(); }
    }
  });

  // ========== Настройки ==========
  const SETTINGS_DEFAULTS = {
    compact: false,
    fontSize: 'm',
    autoScroll: true,
    enterSends: true,
    showReasoning: false,
    webSearch: false,
  };

  function loadSettings() {
    try {
      const raw = localStorage.getItem('app_settings_v1');
      return raw ? { ...SETTINGS_DEFAULTS, ...JSON.parse(raw) } : { ...SETTINGS_DEFAULTS };
    } catch { return { ...SETTINGS_DEFAULTS }; }
  }

  function saveSettings(settings) {
    try { localStorage.setItem('app_settings_v1', JSON.stringify(settings)); } catch {}
    applySettings(settings);
  }

  function applySettings(settings) {
    document.body.classList.toggle('compact', !!settings.compact);
    document.body.dataset.fs = settings.fontSize || 'm';
    if (typeof window.setUIScale === 'function') {
      window.setUIScale(settings.fontSize || 'm');
    }
    // Синхронизируем чекбоксы в диалоге настроек, если он открыт
    const els = {
      setCompact: document.getElementById('setCompact'),
      setFontSize: document.getElementById('setFontSize'),
      setAutoScroll: document.getElementById('setAutoScroll'),
      setEnterSends: document.getElementById('setEnterSends'),
      setReasoning: document.getElementById('setReasoning'),
      setWebSearch: document.getElementById('setWebSearch'),
    };
    if (els.setCompact) els.setCompact.checked = !!settings.compact;
    if (els.setFontSize) els.setFontSize.value = settings.fontSize || 'm';
    if (els.setAutoScroll) els.setAutoScroll.checked = settings.autoScroll !== false;
    if (els.setEnterSends) els.setEnterSends.checked = settings.enterSends !== false;
    if (els.setReasoning) els.setReasoning.checked = !!settings.showReasoning;
    if (els.setWebSearch) els.setWebSearch.checked = !!settings.webSearch;
  }

  function openSettings() {
    if (!dialogs.settings) return;
    const settings = loadSettings();
    applySettings(settings);
    dialogs.settings.showModal();
  }

  function closeSettings() {
    if (dialogs.settings && dialogs.settings.open) dialogs.settings.close();
  }

  // Подписки на изменения настроек
  const settingsListeners = [];
  function onSettingsChange(cb) { settingsListeners.push(cb); }

  function notifySettingsChange() {
    const settings = loadSettings();
    settingsListeners.forEach(cb => cb(settings));
  }

  // ========== Подтверждение ==========
  function showConfirm(title, text, okLabel = 'Удалить', danger = true) {
    return new Promise((resolve) => {
      if (!dialogs.confirm) { resolve(confirm(text)); return; }
      const titleEl = document.getElementById('confirmTitle');
      const textEl = document.getElementById('confirmText');
      const yesBtn = document.getElementById('confirmYes');
      if (titleEl) titleEl.textContent = title;
      if (textEl) textEl.textContent = text;
      if (yesBtn) {
        yesBtn.textContent = okLabel;
        yesBtn.classList.toggle('btn-danger', danger);
        yesBtn.classList.toggle('btn-primary', !danger);
      }
      const done = () => {
        dialogs.confirm.removeEventListener('close', done);
        resolve(dialogs.confirm.returnValue === 'confirm');
      };
      dialogs.confirm.addEventListener('close', done);
      if (dialogs.confirm.open) dialogs.confirm.close();
      dialogs.confirm.showModal();
    });
  }

  window.showConfirmModal = showConfirm;

  // ========== Светбокс ==========
  function openLightbox(src, title = 'Изображение', items = [], index = 0) {
    if (!lightbox.el) return;
    lightbox.items = items;
    lightbox.index = index;
    if (lightbox.img) lightbox.img.src = src;
    if (lightbox.title) lightbox.title.textContent = title;
    if (lightbox.prevBtn) lightbox.prevBtn.hidden = items.length <= 1;
    if (lightbox.nextBtn) lightbox.nextBtn.hidden = items.length <= 1;
    lightbox.el.classList.add('open');
    lightbox.open = true;
    document.body.style.overflow = 'hidden';
  }

  function closeLightbox() {
    if (!lightbox.el) return;
    lightbox.el.classList.remove('open');
    lightbox.open = false;
    if (lightbox.img) lightbox.img.src = '';
    document.body.style.overflow = '';
  }

  // Если разметки lightbox нет в шаблоне — не перетираем openImageModal из ui.js,
  // иначе клик по изображению перестаёт открывать просмотр.
  if (lightbox.el) {
    window.openImageModal = openLightbox;
    window.closeImageModal = closeLightbox;
  }

  // ========== Файл-вьювер ==========
  async function openFileViewer(url, name, type) {
    if (!fileViewer.el) return;
    fileViewer.currentUrl = url;
    fileViewer.currentText = null;
    if (fileViewer.name) fileViewer.name.textContent = name || 'Файл';
    if (fileViewer.sub) fileViewer.sub.textContent = type || '';
    if (fileViewer.loading) fileViewer.loading.style.display = 'flex';
    if (fileViewer.body) fileViewer.body.style.display = 'none';
    fileViewer.el.classList.add('open');

    try {
      const isText = /text\/(plain|html|css|js|json|md|xml|csv|log)/i.test(type || '') ||
                     /\.(txt|md|json|html|css|js|py|log|csv|tsv|yaml|yml|toml|ini|cfg|conf|env|sql|sh|bat|ps1|rs|go|java|kt|c|h|cc|cpp|hpp|cs|rb|php|swift|r|lua|pl|dart|vue|svelte|tex|proto)$/i.test(url || '');
      if (isText) {
        const res = await fetch(url, { credentials: 'same-origin' });
        const text = await res.text();
        fileViewer.currentText = text;
        if (fileViewer.body) {
          fileViewer.body.innerHTML = `<pre style="white-space:pre-wrap;word-wrap:break-word;font-size:13px;line-height:1.5;color:var(--text-secondary);margin:0;">${escapeHtml(text)}</pre>`;
        }
      } else if (/^image\//i.test(type || '') || /\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(url || '')) {
        if (fileViewer.body) {
          fileViewer.body.innerHTML = `<img src="${escapeHtml(url)}" alt="" style="max-width:100%;max-height:70vh;border-radius:12px;display:block;margin:0 auto;">`;
        }
      } else {
        if (fileViewer.body) {
          fileViewer.body.textContent = 'Предпросмотр этого типа файла недоступен.';
        }
      }
    } catch (e) {
      console.error('File viewer error:', e);
      if (fileViewer.body) fileViewer.body.textContent = 'Не удалось загрузить файл.';
    } finally {
      if (fileViewer.loading) fileViewer.loading.style.display = 'none';
      if (fileViewer.body) fileViewer.body.style.display = 'flex';
    }
  }

  function closeFileViewer() {
    if (!fileViewer.el) return;
    fileViewer.el.classList.remove('open');
    fileViewer.currentUrl = null;
    fileViewer.currentText = null;
    if (fileViewer.body) fileViewer.body.innerHTML = '';
  }

  // ========== Инициализация ==========
  function init() {
    // Применяем сохранённые настройки при загрузке
    applySettings(loadSettings());

    // Кнопки диалога настроек
    const settingsCloseBtn = document.getElementById('settingsCloseBtn');
    const settingsDoneBtn = document.getElementById('settingsDoneBtn');
    const openVoiceSettings = document.getElementById('openVoiceSettings');
    if (settingsCloseBtn) settingsCloseBtn.addEventListener('click', closeSettings);
    if (settingsDoneBtn) settingsDoneBtn.addEventListener('click', closeSettings);

    // ???? ?? ???? dialog ????????? ???
    [dialogs.settings, dialogs.confirm].forEach((dlg) => {
      if (!dlg) return;
      dlg.addEventListener('click', (e) => {
        if (e.target === dlg) dlg.close('cancel');
      });
    });
    if (openVoiceSettings) {
      openVoiceSettings.addEventListener('click', (e) => {
        e.preventDefault();
        closeSettings();
        if (typeof window.openVoiceSettingsDialog === 'function') {
          window.openVoiceSettingsDialog();
        }
      });
    }

    // Сохранение настроек из диалога
    const settingInputs = ['setCompact', 'setFontSize', 'setAutoScroll', 'setEnterSends', 'setReasoning', 'setWebSearch'];
    settingInputs.forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('change', () => {
        const settings = loadSettings();
        if (id === 'setCompact') settings.compact = el.checked;
        if (id === 'setFontSize') settings.fontSize = el.value;
        if (id === 'setAutoScroll') settings.autoScroll = el.checked;
        if (id === 'setEnterSends') settings.enterSends = el.checked;
        if (id === 'setReasoning') settings.showReasoning = el.checked;
        if (id === 'setWebSearch') settings.webSearch = el.checked;
        saveSettings(settings);
        notifySettingsChange();
        p3Toast('Настройки применены', 'success', 1500);
      });
    });

    // Кнопки данных
    const exportAllBtn = document.getElementById('exportAllBtn');
    const wipeAllBtn = document.getElementById('wipeAllBtn');
    if (exportAllBtn) {
      exportAllBtn.addEventListener('click', async () => {
        closeSettings();
        if (typeof window.exportAllChats === 'function') {
          await window.exportAllChats();
        } else {
          p3Toast('Экспорт пока недоступен', 'info');
        }
      });
    }
    if (wipeAllBtn) {
      wipeAllBtn.addEventListener('click', async () => {
        closeSettings();
        const ok = await showConfirm('Удалить все чаты?',
          'Все беседы и история будут безвозвратно удалены на всех устройствах.',
          'Удалить', true);
        if (!ok) return;
        if (typeof window.wipeAllChats === 'function') {
          await window.wipeAllChats();
        } else {
          p3Toast('Очистка пока недоступна', 'info');
        }
      });
    }

    // Светбокс
    if (lightbox.closeBtn) lightbox.closeBtn.addEventListener('click', closeLightbox);
    if (lightbox.el) {
      lightbox.el.addEventListener('click', (e) => {
        if (e.target === lightbox.el) closeLightbox();
      });
    }

    // Файл-вьювер
    if (fileViewer.closeBtn) fileViewer.closeBtn.addEventListener('click', closeFileViewer);
    if (fileViewer.copyBtn) {
      fileViewer.copyBtn.addEventListener('click', () => {
        const text = fileViewer.currentText || fileViewer.currentUrl || '';
        if (!text) return;
        navigator.clipboard.writeText(text).then(() => p3Toast('Скопировано', 'success'));
      });
    }
    if (fileViewer.downloadBtn) {
      fileViewer.downloadBtn.addEventListener('click', () => {
        const url = fileViewer.currentUrl;
        if (!url) return;
        const a = document.createElement('a');
        a.href = url;
        a.download = fileViewer.name?.textContent || 'download';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      });
    }

    // Экспортируем API
    window.SharedUI = {
      toast: p3Toast,
      openSettings,
      closeSettings,
      showConfirm: showConfirm,
      openLightbox,
      closeLightbox,
      openFileViewer,
      closeFileViewer,
      loadSettings,
      saveSettings,
      onSettingsChange,
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
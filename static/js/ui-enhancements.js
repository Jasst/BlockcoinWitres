/**
 * UI Enhancements for Dark Messenger
 * Micro-interactions, page transitions, and lightweight visual helpers.
 */

let _ripplesInitialized = false;

function onPageReady() {
  // Chat page has a fixed viewport layout — animating <body> (transform)
  // would make it the containing block for fixed elements and cause jitter.
  if (!document.body.classList.contains('page-chat')) {
    document.body.classList.add('animate-page');
  }

  setTimeout(() => {
    document.body.classList.remove('page-loading');
    document.body.classList.add('page-loaded');
  }, 100);

  initButtonRipples();
  initSkeletonLoaders();
  initLazyLoading();
  initScrollEffects();
  initPressFeedback();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', onPageReady, { once: true });
} else {
  onPageReady();
}

// SPA navigation swaps .content-wrapper without reloading the page —
// re-run the one-shot enhancements against the fresh DOM and reset nav state.
function onSpaNavigate() {
  const bottomNav = document.querySelector('.bottom-nav');
  if (bottomNav) bottomNav.classList.remove('nav-hidden', 'scrolled');
  initSkeletonLoaders();
  initLazyLoading();
  if (document.body.classList.contains('page-chat')) {
    document.body.classList.remove('animate-page');
  } else if (!shouldReduceMotion()) {
    document.body.classList.remove('animate-page');
    // Force a reflow so the page-in animation restarts on the new content.
    void document.body.offsetWidth;
    document.body.classList.add('animate-page');
  }
}
window.addEventListener('app:navigated', onSpaNavigate);

function shouldReduceMotion() {
  return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function initButtonRipples() {
  if (_ripplesInitialized) return;
  _ripplesInitialized = true;
  const selector = '.btn-ripple, .btn-primary-oval, .btn-oval, .btn-icon-oval, .btn-primary, .btn-ghost, .bottom-nav-item';

  document.addEventListener('click', (e) => {
    if (shouldReduceMotion()) return;
    const button = e.target.closest(selector);
    if (!button || button.disabled || button.classList.contains('no-ripple')) return;

    const rect = button.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const size = Math.max(rect.width, rect.height) * 1.15;
    const isKeyboard = (e.clientX === 0 && e.clientY === 0);
    const x = (isKeyboard ? rect.width / 2 : e.clientX - rect.left) - size / 2;
    const y = (isKeyboard ? rect.height / 2 : e.clientY - rect.top) - size / 2;

    const ripple = document.createElement('span');
    ripple.className = 'ui-ripple';
    ripple.style.width = `${size}px`;
    ripple.style.height = `${size}px`;
    ripple.style.left = `${x}px`;
    ripple.style.top = `${y}px`;

    const computed = window.getComputedStyle(button);
    if (computed.position === 'static') {
      button.style.position = 'relative';
    }
    if (computed.overflow !== 'hidden') {
      button.style.overflow = 'hidden';
    }

    // Keep ripple layer lightweight.
    const old = button.querySelector('.ui-ripple');
    if (old) old.remove();

    button.appendChild(ripple);
    ripple.addEventListener('animationend', () => ripple.remove(), { once: true });
  }, { passive: true });
}

// Subtle tactile feedback for touch/click devices.
function initPressFeedback() {
  const selector = 'button, .btn-oval, .btn-primary-oval, .btn-icon-oval, .btn-ghost, .bottom-nav-item, .conversation-item';
  const add = (el) => el && el.classList.add('is-pressed');
  const remove = (el) => el && el.classList.remove('is-pressed');

  document.addEventListener('pointerdown', (e) => {
    const el = e.target.closest(selector);
    if (!el || el.disabled) return;
    add(el);
  }, { passive: true });

  ['pointerup', 'pointerleave', 'pointercancel', 'blur'].forEach((evt) => {
    document.addEventListener(evt, (e) => {
      const el = e.target.closest ? e.target.closest(selector) : null;
      if (el) remove(el);
    }, { passive: true });
  });
}

function initSkeletonLoaders() {
  const loadingElements = document.querySelectorAll('.loading');

  loadingElements.forEach((el) => {
    if (el.parentElement.classList.contains('conversation-item') ||
        el.parentElement.classList.contains('message-list')) {
      el.innerHTML = '';
      el.classList.add('skeleton-loader');

      for (let i = 0; i < 3; i++) {
        const skeleton = document.createElement('div');
        skeleton.className = 'skeleton skeleton-message';
        el.appendChild(skeleton);
      }
    }
  });
}

function initLazyLoading() {
  if ('loading' in HTMLImageElement.prototype) {
    const images = document.querySelectorAll('img[data-src]');
    images.forEach((img) => {
      img.src = img.dataset.src;
    });
  } else {
    const imageObserver = new IntersectionObserver((entries, observer) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          const img = entry.target;
          img.src = img.dataset.src;
          img.classList.add('loaded');
          observer.unobserve(img);
        }
      });
    });

    document.querySelectorAll('img[data-src]').forEach((img) => {
      imageObserver.observe(img);
    });
  }
}

function initScrollEffects() {
  if (window._uiEnhScrollBound) return;
  window._uiEnhScrollBound = true;
  let lastY = window.scrollY;

  // Bottom nav lives outside .content-wrapper, so it survives SPA navigation.
  // Always resolve it dynamically and fold scroll-direction hide behind a
  // small threshold to avoid jitter from momentum/rubber-band scrolling.
  window.addEventListener('scroll', () => {
    const bottomNav = document.querySelector('.bottom-nav');
    if (!bottomNav) return;
    // Chat pages are fixed-height and scroll inside .messages; leave nav alone.
    if (document.body.classList.contains('page-chat')) {
      bottomNav.classList.remove('nav-hidden');
      return;
    }
    const y = window.scrollY;
    if (y > 50) bottomNav.classList.add('scrolled');
    else bottomNav.classList.remove('scrolled');

    const delta = y - lastY;
    if (Math.abs(delta) > 8) {
      bottomNav.classList.toggle('nav-hidden', delta > 0 && y > 160);
      lastY = y;
    }
  }, { passive: true });

  // Message-list image load stabilization is handled centrally by ui.js
  // (autoStick-aware) — do not attach a second, competing scroll handler here.
}

function animateMessage(element, isSent = false) {
  if (!element) return;
  element.classList.add('animate-message');

  if (isSent) {
    const content = element.querySelector('.content');
    if (content) {
      content.classList.add('animate-sent');
      setTimeout(() => content.classList.remove('animate-sent'), 450);
    }
  }

  setTimeout(() => {
    element.classList.remove('animate-message');
  }, 450);
}

function showSkeleton(container, type = 'messages', count = 3) {
  container.innerHTML = '';

  for (let i = 0; i < count; i++) {
    const skeleton = document.createElement('div');
    skeleton.className = `skeleton skeleton-${type}`;
    container.appendChild(skeleton);
  }
}

function hideSkeleton(container, content) {
  container.innerHTML = '';
  container.appendChild(content);
  container.classList.add('animate-fade');
}

window.UIEnhancements = {
  animateMessage,
  showSkeleton,
  hideSkeleton,
  initButtonRipples,
  initLazyLoading
};

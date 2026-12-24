/*
 * Telegraph Paywall Neutralizer — 页面主世界脚本
 *
 * 配合 manifest.json 里的 declarativeNetRequest 规则使用：
 *   1. 拦（网络层，rules.json）：阻止 www.telegraph.co.uk/martech/js/* 、
 *      *.tinypass.com/* 与 *.piano.io/* 的脚本/请求。Telegraph 的付费墙由
 *      martech 的 paywall-meters / piano-library 模块在浏览器端执行：
 *      删除正文节点、挂硬弹窗并锁滚动；脚本被拦掉后服务器下发的完整正文
 *      会一直留在 DOM 里。
 *   2. 藏（DOM 兜底）：隐藏 Piano / Martech 的付费墙弹窗与遮罩。
 *   3. 放：解除 html/body 的滚动锁定，并确保正文容器不被隐藏或截断。
 */
(() => {
  'use strict';

  if (window.__telegraphWallNeutralizer) return;
  try {
    Object.defineProperty(window, '__telegraphWallNeutralizer', {
      value: true,
      enumerable: false,
      configurable: false,
      writable: false,
    });
  } catch (e) { /* 极端情况下忽略重复保护 */ }

  const stats = { wallsHidden: 0, unlocked: 0 };

  const WALL_SELECTORS = [
    '.martech-modal-component-overlay',
    '.martech-int-hardmodal-overlay',
    '.martech-hardmodal-overlay',
    '[class*="martech-int-hardmodal"]',
    '.tp-modal',
    '.tp-backdrop',
    '.tp-iframe-wrapper',
    'iframe[src*="tinypass.com"]',
    'iframe[src*="piano.io"]',
    '.piano-modal',
    '.piano-paywall',
    '[id^="piano-paywall"]',
    '[data-testid="paywall"]',
    '[data-testid*="paywall-modal"]',
    '[class*="paywall-overlay"]',
    '[id*="paywall-overlay"]',
  ];
  const WALL_SELECTOR = WALL_SELECTORS.join(',');
  const CONTENT_SELECTOR = '.articleBodyText, .article-body-text, [data-test="article-body-text"]';

  function hideWall(el) {
    if (!(el instanceof HTMLElement)) return;
    if (el.getAttribute('data-tg-wall-hidden') === '1') return;
    el.setAttribute('data-tg-wall-hidden', '1');
    el.style.setProperty('display', 'none', 'important');
    stats.wallsHidden++;
    unlockScroll();
  }

  function sweepWalls(root) {
    if (!root || typeof root.querySelectorAll !== 'function') return;
    if (root.nodeType === 1 && root.matches && root.matches(WALL_SELECTOR)) hideWall(root);
    root.querySelectorAll(WALL_SELECTOR).forEach(hideWall);
  }

  function unlockScroll() {
    let changed = 0;
    for (const node of [document.documentElement, document.body]) {
      if (!node || !node.style) continue;
      try {
        if (node.style.overflow === 'hidden' || node.style.overflowY === 'hidden') {
          node.style.removeProperty('overflow');
          node.style.removeProperty('overflow-y');
          changed++;
        }
        if (node === document.body && node.style.position === 'fixed') {
          node.style.removeProperty('position');
          changed++;
        }
        if (node.style.pointerEvents === 'none') {
          node.style.removeProperty('pointer-events');
          changed++;
        }
        if (node.hasAttribute('data-tg-wall-hidden')) node.removeAttribute('data-tg-wall-hidden');
      } catch (e) { /* 忽略 */ }
    }
    if (changed) stats.unlocked += changed;
  }

  function unlockContent() {
    try {
      const blocks = document.querySelectorAll(CONTENT_SELECTOR);
      blocks.forEach((el) => {
        if (el.getAttribute('data-tg-wall-hidden') === '1') {
          el.removeAttribute('data-tg-wall-hidden');
          el.style.removeProperty('display');
        }
        if (!el.textContent || !el.textContent.trim()) return;
        if (el.hidden) el.hidden = false;
        if (el.style.display === 'none') el.style.removeProperty('display');
      });
    } catch (e) { /* 忽略 */ }
  }

  let publishScheduled = false;
  function publish() {
    publishScheduled = false;
    try {
      const root = document.documentElement;
      if (!root) return;
      const data = { wallsHidden: stats.wallsHidden, unlocked: stats.unlocked };
      const next = JSON.stringify(data);
      if (root.getAttribute('data-telegraph-wall') !== next) root.setAttribute('data-telegraph-wall', next);
    } catch (e) { /* 忽略 */ }
  }

  function schedulePublish() {
    if (publishScheduled) return;
    publishScheduled = true;
    setTimeout(publish, 30);
  }

  function sweep(root) {
    try {
      sweepWalls(root || document);
      unlockScroll();
      unlockContent();
      schedulePublish();
    } catch (e) { /* 忽略 */ }
  }

  const observer = new MutationObserver((records) => {
    for (const rec of records) {
      if (rec.type === 'childList') {
        for (const node of rec.addedNodes) {
          if (node.nodeType === 1) sweepWalls(node);
        }
      } else if (rec.type === 'attributes' && rec.target instanceof Element) {
        if (rec.target.matches && rec.target.matches(WALL_SELECTOR)) hideWall(rec.target);
      }
    }
    unlockScroll();
    unlockContent();
    schedulePublish();
  });

  function startObserver() {
    const root = document.documentElement;
    if (!root) return;
    try {
      observer.observe(root, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'style', 'hidden', 'aria-hidden'],
      });
    } catch (e) { /* 忽略 */ }
  }

  if (document.documentElement) {
    startObserver();
    sweep(document);
  } else {
    document.addEventListener('DOMContentLoaded', () => {
      startObserver();
      sweep(document);
    }, { once: true });
  }

  document.addEventListener('DOMContentLoaded', () => sweep(document), { once: true });
  window.addEventListener('load', () => sweep(document), { once: true });
  window.addEventListener('pageshow', () => sweep(document));
  window.addEventListener('popstate', () => sweep(document));

  let ticks = 0;
  const timer = setInterval(() => {
    ticks++;
    sweep(document);
    if (ticks >= 60) clearInterval(timer);
  }, 500);
})();

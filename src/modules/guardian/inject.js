/*
 * Guardian Sign-In Gate Neutralizer — 页面主世界脚本
 *
 * theguardian.com 的“This is not a paywall / Enter your email to keep
 * reading - for free”登录拦截墙由页面脚本（React portal）在前端渲染：
 *   - 服务端 HTML 预留 <div id="sign-in-gate"></div>；
 *   - 文章脚本稍晚（实测约 3–5 秒）把墙内容 portal 进 #sign-in-gate，
 *     墙自身附一段 <style> 把 .article-body-commercial-selector 的子节点
 *     折叠成前 3 段，其余全部 display:none，前两段还带渐隐 mask；
 *   - 部分实验变体（v2）把墙直接 portal 进 document.body。
 *
 * 处理：
 *   1. 藏（CSS + JS 兜底）：隐藏 #sign-in-gate / [data-testid="sign-in-gate-main"]
 *      等墙节点，保留节点在 DOM 里，避免页面重渲染时反复挂回。
 *   2. 展（CSS）：只当墙内容存在（html:has([data-testid="sign-in-gate-main"])）时，
 *      把正文直接子节点恢复为浏览器默认显示并去掉前两段的 mask，
 *      覆盖墙内 <style> 的折叠规则。
 *   3. 放：若墙以整屏遮罩出现并锁住滚动，解除 html/body 的 overflow / position 锁定。
 */

(() => {
  'use strict';

  if (window.__guardianWallNeutralizer) return;
  try {
    Object.defineProperty(window, '__guardianWallNeutralizer', {
      value: true,
      enumerable: false,
      configurable: false,
      writable: false,
    });
  } catch (e) { /* 极端情况下忽略重复保护 */ }

  const stats = { wallsHidden: 0, unlocked: 0 };

  const WALL_SELECTORS = [
    '#sign-in-gate',
    '[data-testid="sign-in-gate-main"]',
    '[data-testid="sign-in-gate-sentinel"]',
    '[id*="sign-in-gate"]',
    '[data-testid*="sign-in-gate"]',
    '[class*="sign-in-gate"]',
  ];
  const WALL_SELECTOR = WALL_SELECTORS.join(',');

  function hideWall(el) {
    if (!(el instanceof HTMLElement)) return;
    if (el.getAttribute('data-gu-wall-hidden') === '1') return;
    el.setAttribute('data-gu-wall-hidden', '1');
    el.style.setProperty('display', 'none', 'important');
    stats.wallsHidden++;
    schedulePublish();
  }

  function sweepWalls(root) {
    if (!root || typeof root.querySelectorAll !== 'function') return;
    if (root.nodeType === 1 && root.matches && root.matches(WALL_SELECTOR)) hideWall(root);
    root.querySelectorAll(WALL_SELECTOR).forEach(hideWall);
  }

  function isFullScreen(el) {
    if (!(el instanceof HTMLElement)) return false;
    const cs = getComputedStyle(el);
    if (cs.position !== 'fixed' && cs.position !== 'absolute') return false;
    const r = el.getBoundingClientRect();
    return r.width >= window.innerWidth * 0.8 && r.height >= window.innerHeight * 0.8;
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
      } catch (e) { /* 忽略 */ }
    }
    if (changed) stats.unlocked += changed;
  }

  function unlockForWalls() {
    const walls = document.querySelectorAll(WALL_SELECTOR);
    for (const wall of walls) {
      if (isFullScreen(wall)) {
        unlockScroll();
        return;
      }
    }
  }

  let publishScheduled = false;
  function publish() {
    publishScheduled = false;
    try {
      const root = document.documentElement;
      if (!root) return;
      const data = { wallsHidden: stats.wallsHidden, unlocked: stats.unlocked };
      const next = JSON.stringify(data);
      if (root.getAttribute('data-guardian-wall') !== next) root.setAttribute('data-guardian-wall', next);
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
      unlockForWalls();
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
    unlockForWalls();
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
        attributeFilter: ['class', 'style', 'id', 'data-testid'],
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

  // 前 30 秒每 500ms 兜一次：墙内容实测在 load 后数秒才挂载
  let ticks = 0;
  const timer = setInterval(() => {
    ticks++;
    sweep(document);
    if (ticks >= 60) clearInterval(timer);
  }, 500);
})();

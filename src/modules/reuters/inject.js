/*
 * Reuters Paywall Neutralizer — 页面主世界脚本
 *
 * manifest.json 以 content_scripts + world: "MAIN" + run_at: "document_start"
 * 静态注入，页面一打开就在页面自己的脚本之前运行，不需要开关、点击或手动注入。
 *
 * 四层：
 *   1. 拦：把 Sophi（Reuters 的付费墙决策服务）的 decisions 请求直接返回
 *          “不显示付费墙”，页面从源头就不会渲染订阅弹窗和正文截断。
 *   2. 藏：CSS + DOM 兜底隐藏已经渲染出来的付费墙弹窗与遮罩。
 *   3. 放：移除正文容器上的 restricted 类并解除 max-height / overflow 截断。
 *   4. 滚：恢复被弹窗锁住的页面滚动。
 */
(() => {
  'use strict';

  if (window.__reutersWallNeutralizer) return;
  try {
    Object.defineProperty(window, '__reutersWallNeutralizer', {
      value: true,
      enumerable: false,
      configurable: false,
      writable: false,
    });
  } catch (e) { /* 极端情况下忽略重复保护 */ }

  const stats = { sophiBlocked: 0, wallsHidden: 0, layoutUnlocked: 0, scrollUnlocked: 0 };

  const PAYWALL_DECISION_RE = /^https?:\/\/paywall\.sophi\.io\/[^?#]*\/decisions\//i;
  const RESTRICTED_SELECTOR = '[class*="regular-article-layout-module__restricted__"]';
  const WALL_SELECTORS = [
    '[data-testid="PaywallModal"]',
    '[data-testid="ArticleWall"]',
    '[data-testid="RegwallModal"]',
    '[class*="paywall-modal-module"]',
    '[class*="article-wall-module"]',
    '[class*="paywall-overlay"]',
    '[class*="paywallOverlay"]',
    '[class*="regwall-modal"]',
    '[aria-label*="Subscribe to Reuters"]',
  ];
  const WALL_SELECTOR = WALL_SELECTORS.join(',');

  /* ------------------------------------------------------------------ *
   * 1. 拦：Sophi 付费墙决策
   *    正常响应 outcome 为 {wallType:"paywall", wallVisibility:"always", ...}，
   *    Sophi SDK 校验 schema 后按 outcome 弹墙。
   *    这里返回合法的 “never” 决策（trace 用 z 开头，SDK 才不会当成
   *    本地兜底 trace 重新计算），页面从源头进入无付费墙状态。
   * ------------------------------------------------------------------ */
  function requestUrl(input) {
    try {
      if (typeof input === 'string') return input;
      if (input && typeof input.url === 'string') return input.url;
      return String(input || '');
    } catch (e) {
      return '';
    }
  }

  function isPaywallDecision(url) {
    return PAYWALL_DECISION_RE.test(url);
  }

  function makeNoWallBody() {
    let id = '00000000-0000-4000-8000-000000000000';
    try {
      if (window.crypto && typeof window.crypto.randomUUID === 'function') id = window.crypto.randomUUID();
    } catch (e) { /* 用固定 UUID */ }
    return JSON.stringify({
      id,
      createdAt: new Date().toISOString(),
      trace: 'z000000',
      outcome: { wallVisibility: 'never', wallVisibilityCode: 0 },
      paywallScore: 0,
    });
  }

  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    try {
      window.fetch = function (input, init) {
        if (isPaywallDecision(requestUrl(input))) {
          stats.sophiBlocked++;
          schedulePublish();
          return Promise.resolve(new Response(makeNoWallBody(), {
            status: 200,
            statusText: 'OK',
            headers: { 'content-type': 'application/json' },
          }));
        }
        return origFetch.apply(this, arguments);
      };
    } catch (e) { /* 保持原 fetch */ }
  }

  const XHR = window.XMLHttpRequest;
  if (XHR && XHR.prototype && typeof XHR.prototype.open === 'function' && typeof XHR.prototype.send === 'function') {
    const origOpen = XHR.prototype.open;
    const origSend = XHR.prototype.send;
    try {
      XHR.prototype.open = function (_method, url) {
        try { this.__rwDecisionUrl = String(url); } catch (e) { /* 忽略 */ }
        return origOpen.apply(this, arguments);
      };
      XHR.prototype.send = function () {
        if (isPaywallDecision(this.__rwDecisionUrl)) {
          stats.sophiBlocked++;
          schedulePublish();
          const xhr = this;
          const body = makeNoWallBody();
          setTimeout(() => {
            try {
              const fixed = (prop, value) => {
                try {
                  Object.defineProperty(xhr, prop, { configurable: true, enumerable: true, get: () => value });
                } catch (e) { /* 个别属性不可定义时跳过 */ }
              };
              fixed('readyState', 4);
              fixed('status', 200);
              fixed('statusText', 'OK');
              fixed('responseText', body);
              fixed('response', body);
              xhr.getResponseHeader = (name) => (/^content-type$/i.test(String(name)) ? 'application/json' : null);
              xhr.getAllResponseHeaders = () => 'content-type: application/json\r\n';
              xhr.dispatchEvent(new Event('readystatechange'));
              xhr.dispatchEvent(new ProgressEvent('load'));
              xhr.dispatchEvent(new ProgressEvent('loadend'));
            } catch (e) { /* 忽略 */ }
          }, 0);
          return;
        }
        return origSend.apply(this, arguments);
      };
    } catch (e) { /* 保持原 XHR */ }
  }

  /* ------------------------------------------------------------------ *
   * 2. 藏：隐藏已经渲染出来的付费墙弹窗 / 遮罩
   * ------------------------------------------------------------------ */
  function hideWallEl(el) {
    if (!(el instanceof Element)) return;
    let target = el;
    const underlay = el.closest('[data-testid="Modal"], [class*="modal-module__underlay"]');
    if (underlay) target = underlay;
    if (target.getAttribute('data-rw-hidden') === '1') return;
    target.setAttribute('data-rw-hidden', '1');
    target.style.setProperty('display', 'none', 'important');
    stats.wallsHidden++;
    unlockScroll();
  }

  function sweepWalls(root) {
    if (!root || typeof root.querySelectorAll !== 'function') return;
    if (root.nodeType === 1 && root.matches && root.matches(WALL_SELECTOR)) hideWallEl(root);
    root.querySelectorAll(WALL_SELECTOR).forEach(hideWallEl);
  }

  /* ------------------------------------------------------------------ *
   * 3. 放：解除正文截断
   * ------------------------------------------------------------------ */
  function unlockLayout() {
    const locked = document.querySelectorAll(RESTRICTED_SELECTOR);
    if (!locked.length) return;
    locked.forEach((el) => {
      try {
        const cls = typeof el.className === 'string' ? el.className : '';
        if (cls.includes('__restricted__')) {
          el.className = cls.split(/\s+/).filter((t) => !/__restricted__/.test(t)).join(' ');
        }
        if (el.style.maxHeight !== 'none') el.style.setProperty('max-height', 'none', 'important');
        if (el.style.overflow !== 'visible') el.style.setProperty('overflow', 'visible', 'important');
        stats.layoutUnlocked++;
      } catch (e) { /* 忽略单个节点 */ }
    });
  }

  /* ------------------------------------------------------------------ *
   * 4. 滚：恢复被弹窗锁住的滚动
   * ------------------------------------------------------------------ */
  function unlockScroll() {
    for (const node of [document.documentElement, document.body]) {
      if (!node || !node.style) continue;
      try {
        if (node.style.overflow === 'hidden' || node.style.overflowY === 'hidden') {
          node.style.removeProperty('overflow');
          node.style.removeProperty('overflow-y');
          stats.scrollUnlocked++;
        }
        if (node.style.position === 'fixed' && node === document.body) {
          node.style.removeProperty('position');
          stats.scrollUnlocked++;
        }
        if (node.style.pointerEvents === 'none') {
          node.style.removeProperty('pointer-events');
        }
      } catch (e) { /* 忽略 */ }
    }
  }

  /* ------------------------------------------------------------------ *
   * 5. 汇总状态、观察重渲染、定时兜底
   * ------------------------------------------------------------------ */
  let publishScheduled = false;
  function publish() {
    publishScheduled = false;
    try {
      const root = document.documentElement;
      if (!root) return;
      const data = {
        sophiBlocked: stats.sophiBlocked,
        wallsHidden: stats.wallsHidden,
        layoutUnlocked: stats.layoutUnlocked,
        scrollUnlocked: stats.scrollUnlocked,
      };
      const next = JSON.stringify(data);
      if (root.getAttribute('data-reuters-wall') !== next) root.setAttribute('data-reuters-wall', next);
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
      unlockLayout();
      unlockScroll();
      schedulePublish();
    } catch (e) { /* 页面结构异常不影响后续 sweep */ }
  }

  const observer = new MutationObserver((records) => {
    for (const rec of records) {
      if (rec.type === 'childList') {
        for (const node of rec.addedNodes) {
          if (node.nodeType === 1) sweepWalls(node);
        }
      } else if (rec.type === 'attributes' && rec.target instanceof Element) {
        if (rec.target.matches && rec.target.matches(WALL_SELECTOR)) hideWallEl(rec.target);
        if (rec.target.matches && rec.target.matches(RESTRICTED_SELECTOR)) unlockLayout();
      }
    }
    unlockLayout();
    unlockScroll();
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
        attributeFilter: ['class', 'style', 'aria-hidden', 'hidden'],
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

  // 前 30 秒每 500ms 兜一次：覆盖晚到的重渲染与路由切换
  let ticks = 0;
  const timer = setInterval(() => {
    ticks++;
    sweep(document);
    if (ticks >= 60) clearInterval(timer);
  }, 500);
})();

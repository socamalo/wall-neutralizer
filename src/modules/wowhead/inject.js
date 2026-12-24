/*
 * Wowhead Adblock-Wall Neutralizer — 页面主世界脚本
 *
 * manifest.json 以 content_scripts + world: "MAIN" + run_at: "document_start"
 * 静态注入，页面一打开就在页面自己的脚本之前运行，不需要开关、点击或手动注入。
 *
 * 参考 Reuters 扩展的四层思路，从源头到表现依次兜底：
 *   1. 拦：wowhead 页面用 fetch('/page-ok?...&b=1') 上报“检测到广告拦截”，
 *          在请求发出前把 b=1 改写成 b=0，服务端看到的始终是“未检测到”。
 *   2. 桩：把检测 API（googlefc / bt / Raven / __whAdblockRailDebug）改成“未检测到”。
 *   3. 补：给诱饵节点换掉触发过滤器的类名并补回 1×1 尺寸。
 *   4. 藏：隐藏墙本身和推广位，并解除整屏锁定滚动。
 */
(() => {
  'use strict';

  if (window.__wowheadWallNeutralizer) return;
  try {
    Object.defineProperty(window, '__wowheadWallNeutralizer', {
      value: true,
      enumerable: false,
      configurable: false,
      writable: false,
    });
  } catch (e) { /* 极端情况下忽略重复保护 */ }

  const t0 = Date.now();
  const stats = { beaconNeutralized: 0, baitFixed: 0, wallsHidden: 0, gptShim: false };
  const noop = () => {};
  const GPT_URL = 'https://securepubads.g.doubleclick.net/tag/js/gpt.js';

  /* ------------------------------------------------------------------ *
   * 0. 拦：改写广告拦截状态上报（/page-ok?...&b=1 → b=0）
   *    页面内联脚本在 load 后 1.5 秒（最多 10 秒）发一次 fetch，
   *    b=1 表示 baitHidden() || gptMissing。这里在 fetch / XHR 发出前
   *    把 b 固定成 0；页面只忽略响应，不依赖响应体。
   * ------------------------------------------------------------------ */
  const BEACON_PATHS = new Set(['/page-ok']);

  function rewriteBeaconUrl(input) {
    try {
      const raw = typeof input === 'string'
        ? input
        : (input && typeof input.url === 'string' ? input.url : '');
      if (!raw) return null;
      const url = new URL(raw, location.href);
      if (url.origin !== location.origin || !BEACON_PATHS.has(url.pathname)) return null;
      if (url.searchParams.get('b') !== '1') return null;
      url.searchParams.set('b', '0');
      stats.beaconNeutralized++;
      schedulePublish();
      return url.href;
    } catch (e) {
      return null;
    }
  }

  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    try {
      window.fetch = function (input, init) {
        if (typeof input === 'string' || input instanceof URL) {
          const fixed = rewriteBeaconUrl(input);
          if (fixed) return origFetch.call(this, fixed, init);
        } else if (input && typeof input === 'object' && typeof input.url === 'string') {
          const fixed = rewriteBeaconUrl(input.url);
          if (fixed) {
            try {
              return origFetch.call(this, new Request(fixed, input), init);
            } catch (e) {
              return origFetch.call(this, fixed, init);
            }
          }
        }
        return origFetch.apply(this, arguments);
      };
    } catch (e) { /* 保持原 fetch */ }
  }

  const XHR = window.XMLHttpRequest;
  if (XHR && XHR.prototype && typeof XHR.prototype.open === 'function') {
    const origOpen = XHR.prototype.open;
    try {
      XHR.prototype.open = function (_method, url) {
        const args = Array.prototype.slice.call(arguments);
        const fixed = rewriteBeaconUrl(url);
        if (fixed) args[1] = fixed;
        return origOpen.apply(this, args);
      };
    } catch (e) { /* 保持原 XHR */ }
  }

  /* ------------------------------------------------------------------ *
   * 1. Google Funding Choices（googlefc）
   *    枚举值自己定义，getter 与枚举保持一致，页面按枚举比较也能对上。
   *    真实脚本可能晚到，用访问器把它的对象并进来，桩始终压在上面。
   * ------------------------------------------------------------------ */
  const fc = {
    AdBlockerStatusEnum: { UNKNOWN: 0, AD_BLOCKER_NOT_DETECTED: 1, AD_BLOCKER_DETECTED: 2 },
    WhitelistStatusEnum: { UNKNOWN: 0, WHITELISTED: 1, NOT_WHITELISTED: 2 },
    AllowAdsStatusEnum: { UNKNOWN: 0, ALLOWED: 1, NOT_ALLOWED: 2 },
    getAdBlockerStatus() { return 1; },   // AD_BLOCKER_NOT_DETECTED
    getWhitelistStatus() { return 1; },   // WHITELISTED
    getAllowAdsStatus() { return 1; },    // ALLOWED
    isAdBlocked() { return false; },
    showAdBlockMessage: noop,
    showRevMessage: noop,
    showWhitelistMessage: noop,
    showPrivacyMessage: noop,
    openAdOptions: noop,
    callbackQueue: {
      push(...args) {
        const fn = args.find((a) => typeof a === 'function');
        if (fn) {
          try { fn(1); } catch (e) { /* 页面回调自己抛错不影响我们 */ }
        }
      },
    },
  };

  function hardenFc(target) {
    if (!target || typeof target !== 'object') return target;
    target.getAdBlockerStatus = () => 1;
    target.getWhitelistStatus = () => 1;
    target.getAllowAdsStatus = () => 1;
    target.isAdBlocked = () => false;
    return target;
  }

  try {
    Object.defineProperty(window, 'googlefc', {
      enumerable: true,
      configurable: true,
      get() { return fc; },
      set(value) {
        if (value && typeof value === 'object' && value !== fc) {
          // 真实脚本来了：把它的方法并进来，再把判定相关的几个盖回去
          for (const key of Object.keys(value)) {
            if (!(key in fc) || typeof value[key] !== 'function') fc[key] = value[key];
          }
          hardenFc(fc);
        }
      },
    });
  } catch (e) { /* 极端情况下退回直接赋值 */ window.googlefc = fc; }

  /* ------------------------------------------------------------------ *
   * 2. Blockthrough（btloader）/ Aditude Raven
   * ------------------------------------------------------------------ */
  function makeBtStub() {
    const stub = function () {};
    for (const key of ['addEvent', 'removeEvent', 'queue', 'on', 'off', 'trigger', 'setConfig', 'register', 'init', 'load']) {
      stub[key] = noop;
    }
    stub.loaded = true;
    return stub;
  }

  const btStub = makeBtStub();
  try {
    Object.defineProperty(window, 'bt', {
      enumerable: true,
      configurable: true,
      get() { return btStub; },
      // 页面写入的 bt 一律丢掉，保持空桩
      set() {},
    });
  } catch (e) { window.bt = btStub; }

  try {
    Object.defineProperty(window, '__RAVEN_ENABLED', {
      configurable: true,
      enumerable: true,
      get() { return false; },
      set() {},
    });
  } catch (e) { try { window.__RAVEN_ENABLED = false; } catch (e2) {} }

  const ravenStub = { init: noop, load: noop, refresh: noop, on: noop, emit: noop, settings: {} };
  try {
    Object.defineProperty(window, 'Raven', {
      configurable: true,
      get() { return ravenStub; },
      set() {},
    });
  } catch (e) {}

  /* ------------------------------------------------------------------ *
   * 3. 诱饵节点修复
   *    页面会放一个 class 像广告位的元素，被过滤器的外观规则设成 display:none，
   *    再以 offsetHeight === 0 判定“装了拦截器”。
   *    Chrome 里拦截器的外观规则是用户级 !important，行内样式压不过它，
   *    所以要把触发规则的类名换掉，再把尺寸用行内 !important 固定住。
   *    不往节点上写自定义 data-*，页面的 DOM 里只看到换过的类名与尺寸。
   * ------------------------------------------------------------------ */
  const BAIT_SELECTOR = '[class*="adsbox"],[class*="pub_300"],[class*="banner_ad"]';
  const BAIT_STYLE = {
    position: 'absolute',
    left: '-9999px',
    top: '-9999px',
    width: '1px',
    height: '1px',
    display: 'block',
    visibility: 'visible',
    opacity: '1',
    'pointer-events': 'none',
  };

  const fixedBaits = new WeakSet();

  function forceBait(el) {
    if (!(el instanceof HTMLElement)) return;
    const first = !fixedBaits.has(el);
    if (first) fixedBaits.add(el);
    // 关键一步：拦截器的外观规则是用户级 !important，行内样式压不过它，
    // 唯一稳妥的做法是把触发规则的类名换掉——检测只看尺寸，不看类名。
    if (el.className !== 'whn-bait') el.className = 'whn-bait';
    for (const [prop, val] of Object.entries(BAIT_STYLE)) {
      if (el.style.getPropertyValue(prop) !== val || el.style.getPropertyPriority(prop) !== 'important') {
        el.style.setProperty(prop, val, 'important');
      }
    }
    if (first) {
      stats.baitFixed++;
      schedulePublish();
    }
  }

  function sweepBait(root) {
    if (!root || typeof root.querySelectorAll !== 'function') return;
    if (root.matches && root.matches(BAIT_SELECTOR)) forceBait(root);
    root.querySelectorAll(BAIT_SELECTOR).forEach(forceBait);
  }

  /* ------------------------------------------------------------------ *
   * 4. 隐藏墙与“关掉广告拦截”推广位
   * ------------------------------------------------------------------ */
  const WALL_SELECTOR = [
    "[id*='-premium-ad']",
    '.house-cta-container',
    '.forever-tool-premium-ad',
    "[data-attr='premium-house-ad']",
    "[class*='bt-recovery']",
    "[id*='bt-recovery']",
    "[class*='recovery-message']",
    "[id*='recovery-message']",
    "[class*='adblock-wall']",
    "[id*='adblock-wall']",
    "[class*='adblock-modal']",
    "[id*='adblock-modal']",
    "[class*='adblock-overlay']",
    "[id*='adblock-overlay']",
    "iframe[src*='btloader.com/recovery']",
  ].join(',');

  function isFullScreenBlocker(el) {
    const cs = getComputedStyle(el);
    if (cs.position !== 'fixed' && cs.position !== 'absolute') return false;
    const r = el.getBoundingClientRect();
    return r.width >= window.innerWidth * 0.8 && r.height >= window.innerHeight * 0.8;
  }

  function unlockScroll() {
    for (const node of [document.documentElement, document.body]) {
      if (!node) continue;
      node.style.setProperty('overflow', 'auto', 'important');
      if (getComputedStyle(node).position === 'fixed') {
        node.style.setProperty('position', 'static', 'important');
      }
    }
  }

  function hideWalls(root) {
    if (!root || typeof root.querySelectorAll !== 'function') return;
    const targets = [];
    if (root.matches && root.matches(WALL_SELECTOR)) targets.push(root);
    targets.push(...root.querySelectorAll(WALL_SELECTOR));

    let blockedViewport = false;
    for (const el of targets) {
      const alreadyHidden = el.style.getPropertyValue('display') === 'none'
        && el.style.getPropertyPriority('display') === 'important';
      if (alreadyHidden) continue;
      // 行内 !important：比任何样式表里的 !important 都强
      const full = isFullScreenBlocker(el);
      el.style.setProperty('display', 'none', 'important');
      stats.wallsHidden++;
      schedulePublish();
      if (full) blockedViewport = true;
    }
    if (blockedViewport) unlockScroll();
  }

  /* ------------------------------------------------------------------ *
   * 5. 站点自己的判定结论 + GPT 失败记录
   * ------------------------------------------------------------------ */
  let rail = null;
  function guardRail() {
    if (rail && typeof rail === 'object') {
      try {
        Object.defineProperty(rail, 'detected', {
          configurable: true,
          enumerable: true,
          get: () => false,
          set: noop,
        });
      } catch (e) {}
    }
  }

  try {
    Object.defineProperty(window, '__whAdblockRailDebug', {
      configurable: true,
      enumerable: true,
      get() { return rail; },
      set(value) { rail = value; guardRail(); },
    });
  } catch (e) {}

  function clearGptFailure() {
    const failed = window.WH_WAS && window.WH_WAS.failedScripts;
    if (!Array.isArray(failed)) return;
    for (let i = failed.length - 1; i >= 0; i--) {
      if (failed[i] === GPT_URL) failed.splice(i, 1);
    }
  }

  function ensureGpt() {
    if (stats.gptShim || Date.now() - t0 < 3000) return;
    const g = window.googletag;
    if (g && g.apiReady) return;

    const slot = {
      addService() { return slot; },
      setTargeting() { return slot; },
      clearTargeting() { return slot; },
      getTargeting: () => [],
      getSlotElementId: () => '',
    };
    const pubads = {
      addEventListener: noop,
      removeEventListener: noop,
      setTargeting: noop,
      clearTargeting: noop,
      getTargeting: () => [],
      getSlots: () => [],
      refresh: noop,
    };
    const shim = {
      apiReady: true,
      pubads: () => pubads,
      defineSlot: () => slot,
      defineOutOfPageSlot: () => slot,
      enableServices: noop,
      enable: noop,
      setConfig: noop,
      display: noop,
      destroySlots: noop,
      setTargeting: noop,
      clearTargeting: noop,
      getTargeting: () => [],
      getSlots: () => [],
    };

    // WH_WASBootstrap 已经建好了 window.googletag 和 cmd 队列；补上缺失方法后
    // 把队列里页面排好的回调立刻跑一遍，之后新排队的仍留在队列里，等真实 GPT
    // 若晚到可以照常接手。
    const target = g && typeof g === 'object' ? g : {};
    for (const [key, value] of Object.entries(shim)) {
      if (key === 'apiReady' || typeof target[key] !== 'function') target[key] = value;
    }
    target.apiReady = true;

    const queue = target.cmd;
    if (Array.isArray(queue)) {
      const pending = queue.splice(0);
      for (const item of pending) {
        if (typeof item === 'function') {
          try { item(); } catch (e) {}
        }
      }
    } else if (!queue || typeof queue.push !== 'function') {
      target.cmd = { push(fn) { if (typeof fn === 'function') { try { fn(); } catch (e) {} } } };
    }

    window.googletag = target;
    stats.gptShim = true;
    schedulePublish();
  }

  /* ------------------------------------------------------------------ *
   * 6. 汇总状态、观察 + 定时兜底
   * ------------------------------------------------------------------ */
  let publishScheduled = false;
  function publish() {
    publishScheduled = false;
    try {
      const root = document.documentElement;
      if (!root) return;
      const data = {
        beaconNeutralized: stats.beaconNeutralized,
        baitFixed: stats.baitFixed,
        wallsHidden: stats.wallsHidden,
        gptShim: stats.gptShim,
      };
      const next = JSON.stringify(data);
      if (root.getAttribute('data-wowhead-wall') !== next) root.setAttribute('data-wowhead-wall', next);
    } catch (e) { /* 忽略 */ }
  }

  function schedulePublish() {
    if (publishScheduled) return;
    publishScheduled = true;
    setTimeout(publish, 30);
  }

  function sweepAll(root) {
    sweepBait(root);
    hideWalls(root);
  }

  const observer = new MutationObserver((records) => {
    for (const rec of records) {
      if (rec.type === 'childList') {
        for (const node of rec.addedNodes) {
          if (node.nodeType === 1) sweepAll(node);
        }
      } else if (rec.type === 'attributes' && rec.target instanceof HTMLElement) {
        if (rec.target.matches(BAIT_SELECTOR)) forceBait(rec.target);
        if (rec.target.matches(WALL_SELECTOR)) hideWalls(rec.target);
      }
    }
  });

  function start() {
    const root = document.documentElement;
    if (!root) return;
    try {
      observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
    } catch (e) {}
    sweepAll(document);
    schedulePublish();
  }

  if (document.documentElement) start();
  else document.addEventListener('DOMContentLoaded', start, { once: true });

  document.addEventListener('DOMContentLoaded', () => {
    sweepAll(document);
    clearGptFailure();
  }, { once: true });
  window.addEventListener('load', () => {
    sweepAll(document);
    clearGptFailure();
    ensureGpt();
  }, { once: true });
  window.addEventListener('pageshow', () => sweepAll(document));
  window.addEventListener('popstate', () => sweepAll(document));

  // 前 30 秒每 500ms 兜一次：SPA 重渲染、页面重挂检测、脚本晚到都覆盖
  let ticks = 0;
  const timer = setInterval(() => {
    ticks++;
    const root = document.documentElement;
    if (!root) return;
    sweepAll(document);
    clearGptFailure();
    ensureGpt();
    guardRail();
    schedulePublish();
    if (ticks >= 60) clearInterval(timer);
  }, 500);
})();

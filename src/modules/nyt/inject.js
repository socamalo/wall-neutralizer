/*
 * NYT Paywall Neutralizer — 页面主世界脚本
 *
 * manifest.json 以 content_scripts + world: "MAIN" + run_at: "document_start"
 * 静态注入。针对 nytimes.com 文章页的四层处理：
 *   1. 拦：meter-svc.nytimes.com 的计量脚本返回空脚本。
 *   2. 藏：隐藏登录/订阅墙（#gateway-content、backdrop 等；.vi-gateway-container 是整页外壳，不能隐藏）。
 *   3. 放：移除 #site-content / .meteredContent 上的 inert、aria-hidden、data-paywall-inert，
 *          并恢复滚动。
 *   4. 补：NYT 会在 window.__preloadedData 里下发完整文章结构，但页面对未订阅用户
 *          只渲染前几段并在末尾放一条订阅提示。这里把预加载数据里尚未渲染的段落、
 *          小标题与列表按顺序补回正文，原文与链接都来自页面自己下发的数据。
 */
(() => {
  'use strict';

  if (window.__nytWallNeutralizer) return;
  try {
    Object.defineProperty(window, '__nytWallNeutralizer', {
      value: true,
      enumerable: false,
      configurable: false,
      writable: false,
    });
  } catch (e) { /* 极端情况下忽略重复保护 */ }

  const stats = {
    requestsRewritten: 0,
    wallsHidden: 0,
    unlocked: 0,
    paragraphsRestored: 0,
    verdict: 'clean',
  };

  /* ------------------------------------------------------------------ *
   * 1. 拦：
   *    - 计量脚本 meter-svc.nytimes.com/*.js 返回空脚本；
   *    - 页面加载几秒后 POST /svc/onsite-messaging/query（getOnsiteMessaging），
   *      返回的 units 里 gateway 单元 canShow=true 会触发登录墙、
   *      冻结整页（给 .vi-gateway-container 加 css-mcm29f）并加暗色渐变层。
   *      在响应里把 gateway 单元改成 canShow=false，从源头不触发弹墙。
   * ------------------------------------------------------------------ */
  const METER_RE = /^https?:\/\/meter-svc\.nytimes\.com\//i;
  const ONSITE_MESSAGING_RE = /^https?:\/\/(?:www\.)?nytimes\.com\/svc\/onsite-messaging\/query/i;

  function isOnsiteMessaging(raw) {
    if (!raw) return false;
    try {
      return ONSITE_MESSAGING_RE.test(new URL(raw, location.href).href);
    } catch (e) {
      return ONSITE_MESSAGING_RE.test(raw);
    }
  }

  function isGateUnit(unit) {
    if (!unit || typeof unit !== 'object') return false;
    if (/^(gateway|regwall|paywall|loginModal|regiWall)$/i.test(String(unit.name || ''))) return true;
    const messages = Array.isArray(unit.messages) ? unit.messages : [];
    return messages.some((msg) => {
      if (!msg || typeof msg !== 'object') return false;
      const label = [msg.type, msg.templateType, msg.name, msg.key].filter(Boolean).join(' ');
      return /AUTH_LOGIN_MODAL|REGIWALL|PAYWALL/i.test(label);
    });
  }

  function neutralizeMessaging(json) {
    const om = json && json.data && json.data.onsiteMessaging;
    if (!om || !Array.isArray(om.units)) return false;
    let changed = false;
    for (const unit of om.units) {
      if (isGateUnit(unit) && unit.canShow) {
        unit.canShow = false;
        changed = true;
      }
    }
    return changed;
  }

  function requestUrl(input) {
    try {
      if (typeof input === 'string') return input;
      if (input && typeof input.url === 'string') return input.url;
      return String(input || '');
    } catch (e) {
      return '';
    }
  }

  function isMeterRequest(raw) {
    if (!raw) return false;
    try {
      return METER_RE.test(new URL(raw, location.href).href);
    } catch (e) {
      return METER_RE.test(raw);
    }
  }

  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    try {
      window.fetch = function (input, init) {
        const url = requestUrl(input);
        if (isMeterRequest(url)) {
          stats.requestsRewritten++;
          schedulePublish();
          return Promise.resolve(new Response('', {
            status: 200,
            statusText: 'OK',
            headers: { 'content-type': 'application/javascript' },
          }));
        }
        if (isOnsiteMessaging(url)) {
          const pending = origFetch.apply(this, arguments);
          return pending.then(async (res) => {
            try {
              const text = await res.clone().text();
              const json = JSON.parse(text);
              if (neutralizeMessaging(json)) {
                stats.requestsRewritten++;
                schedulePublish();
                const headers = new Headers(res.headers);
                headers.delete('content-length');
                headers.delete('content-encoding');
                return new Response(JSON.stringify(json), {
                  status: res.status,
                  statusText: res.statusText,
                  headers,
                });
              }
            } catch (e) { /* 解析失败就原样返回 */ }
            return res;
          });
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
        try { this.__nytMeterUrl = String(url); } catch (e) { /* 忽略 */ }
        return origOpen.apply(this, arguments);
      };
      XHR.prototype.send = function () {
        if (isMeterRequest(this.__nytMeterUrl)) {
          stats.requestsRewritten++;
          schedulePublish();
          const xhr = this;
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
              fixed('responseText', '');
              fixed('response', '');
              xhr.getResponseHeader = (name) => (/^content-type$/i.test(String(name)) ? 'application/javascript' : null);
              xhr.getAllResponseHeaders = () => 'content-type: application/javascript\r\n';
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
   * 2. 藏：登录/订阅墙
   * ------------------------------------------------------------------ */
  const GATE_SELECTORS = [
    '#gateway-content',
    '[data-testid="gateway-content"]',
    '[data-testid="gateway-backdrop"]',
    '#gateway-exit-advisory',
    '[data-testid="onsite-messaging-unit-gateway"]',
    '[data-testid="inline-message"]',
    '[data-testid="expanded-dock"]',
    '[id^="gateway-"]',
    '.vi-gateway-container > .css-gy18b5',
  ];
  const GATE_SELECTOR = GATE_SELECTORS.join(',');

  function hideGate(el) {
    if (!(el instanceof HTMLElement)) return;
    if (el.getAttribute('data-nyt-wall-hidden') === '1') return;
    el.setAttribute('data-nyt-wall-hidden', '1');
    el.style.setProperty('display', 'none', 'important');
    stats.wallsHidden++;
    unlockScroll();
  }

  function sweepGates(root) {
    if (!root || typeof root.querySelectorAll !== 'function') return;
    if (root.nodeType === 1 && root.matches && root.matches(GATE_SELECTOR)) hideGate(root);
    root.querySelectorAll(GATE_SELECTOR).forEach(hideGate);
    // 通用兜底：带 myaccount iframe 的登录弹窗
    root.querySelectorAll('[role="dialog"]').forEach((dialog) => {
      if (dialog.querySelector('iframe[src*="myaccount.nytimes.com"]')) hideGate(dialog);
      const text = dialog.textContent || '';
      if (/Log in or create an account|Create your free account or log in/i.test(text)) hideGate(dialog);
    });
  }

  /* ------------------------------------------------------------------ *
   * 3. 放：移除 inert / aria-hidden / 滚动锁定
   * ------------------------------------------------------------------ */
  function unlockWrapper() {
    // .vi-gateway-container 是包住整页的外壳，不能隐藏。
    // 弹墙时 NYT 给它加上的 css-mcm29f（position:fixed; overflow:hidden; height:100%）
    // 会冻结滚动，要把它摘掉；同时隐藏挂在它下面的暗色渐变遮罩。
    const wrappers = document.querySelectorAll('.vi-gateway-container');
    wrappers.forEach((wrap) => {
      try {
        if (wrap.classList.contains('css-mcm29f')) {
          wrap.classList.remove('css-mcm29f');
          stats.unlocked++;
        }
        for (const child of wrap.children) {
          if (!(child instanceof HTMLElement)) continue;
          if (child.getAttribute('data-nyt-wall-hidden') === '1') continue;
          const cs = getComputedStyle(child);
          const z = parseInt(cs.zIndex, 10) || 0;
          const isDimLayer = cs.position === 'absolute' && z >= 100000 && cs.pointerEvents === 'none' &&
            (cs.backgroundImage || '').includes('gradient');
          if (isDimLayer) hideGate(child);
        }
      } catch (e) { /* 忽略单个节点 */ }
    });
  }

  function unlockContent() {
    let changed = 0;
    const nodes = document.querySelectorAll(
      '#site-content[inert], #site-content[data-paywall-inert], #site-content[aria-hidden="true"], ' +
      'section.meteredContent[inert], section.meteredContent[data-paywall-inert], section.meteredContent[aria-hidden="true"], ' +
      '[data-paywall-inert]'
    );
    nodes.forEach((el) => {
      try {
        if (el.hasAttribute('inert')) el.removeAttribute('inert');
        if (el.hasAttribute('data-paywall-inert')) el.removeAttribute('data-paywall-inert');
        if (el.getAttribute('aria-hidden') === 'true') el.removeAttribute('aria-hidden');
        changed++;
      } catch (e) { /* 忽略单个节点 */ }
    });
    if (changed) stats.unlocked += changed;
  }

  function unlockScroll() {
    for (const node of [document.documentElement, document.body]) {
      if (!node || !node.style) continue;
      try {
        if (node.style.overflow === 'hidden' || node.style.overflowY === 'hidden') {
          node.style.removeProperty('overflow');
          node.style.removeProperty('overflow-y');
        }
        if (node.style.position === 'fixed' && node === document.body) {
          node.style.removeProperty('position');
        }
        if (node.style.pointerEvents === 'none') {
          node.style.removeProperty('pointer-events');
        }
      } catch (e) { /* 忽略 */ }
    }
  }

  /* ------------------------------------------------------------------ *
   * 4. 补：从 window.__preloadedData 恢复被截断的正文
   * ------------------------------------------------------------------ */
  function normalize(text) {
    return String(text || '').replace(/\s+/g, ' ').trim();
  }

  function getBlocks() {
    try {
      const data = window.__preloadedData;
      const article = data && data.loaderData && data.loaderData.data && data.loaderData.data.article;
      const blocks = article && article.sprinkledBody && article.sprinkledBody.content;
      return Array.isArray(blocks) ? blocks : null;
    } catch (e) {
      return null;
    }
  }

  function inlineText(content) {
    if (!Array.isArray(content)) return '';
    return normalize(content.map((node) => (node && typeof node.text === 'string' ? node.text : '')).join(''));
  }

  function appendInline(container, content, linkClass) {
    if (!Array.isArray(content)) return;
    for (const node of content) {
      if (!node) continue;
      const text = typeof node.text === 'string' ? node.text : '';
      if (!text) continue;
      const formats = Array.isArray(node.formats) ? node.formats : [];
      const link = formats.find((f) => f && f.__typename === 'LinkFormat' && f.url);
      const bold = formats.some((f) => f && f.__typename === 'BoldFormat');
      const italic = formats.some((f) => f && f.__typename === 'ItalicFormat');
      let el;
      if (link) {
        el = document.createElement('a');
        el.href = link.url;
        el.target = '_blank';
        el.rel = 'noopener noreferrer';
        if (linkClass) el.className = linkClass;
      } else if (bold) {
        el = document.createElement('strong');
      } else if (italic) {
        el = document.createElement('em');
      } else {
        el = document.createElement('span');
      }
      el.textContent = text;
      container.appendChild(el);
    }
  }

  function makeParagraph(block, className) {
    const p = document.createElement('p');
    p.className = className;
    p.setAttribute('data-nyt-wall-restored', 'paragraph');
    appendInline(p, block.content, 'nyt-wall-restored-link');
    return p;
  }

  function makeList(block, className, linkClass) {
    const ul = document.createElement('ul');
    ul.className = 'nyt-wall-restored-list';
    for (const item of block.content || []) {
      if (!item || item.__typename !== 'ListItemBlock') continue;
      const parts = (item.content || []).filter((c) => c && c.__typename === 'ParagraphBlock' && inlineText(c.content));
      if (!parts.length) continue;
      const li = document.createElement('li');
      appendInline(li, parts[0].content, linkClass);
      ul.appendChild(li);
    }
    return ul;
  }

  function restoreArticle() {
    const blocks = getBlocks();
    const section = document.querySelector('section[name="articleBody"], section.meteredContent');
    if (!blocks || !section) return;

    // 去掉“Subscribe to The Times to read as many articles as you like.”
    section.querySelectorAll('p[role="note"]').forEach((p) => {
      if (/Subscribe to The Times/i.test(p.textContent || '')) {
        p.style.setProperty('display', 'none', 'important');
        p.setAttribute('data-nyt-wall-hidden', '1');
      }
    });

    const existing = new Set();
    section.querySelectorAll('p').forEach((p) => {
      if (p.getAttribute('data-nyt-wall-restored') === 'paragraph') return;
      const text = normalize(p.textContent);
      if (text) existing.add(text);
    });

    const missing = [];
    for (const block of blocks) {
      if (!block) continue;
      if (block.__typename === 'ParagraphBlock') {
        const text = inlineText(block.content);
        if (!text) continue;
        if (existing.has(text)) continue;
        existing.add(text);
        missing.push({ type: 'paragraph', block });
      } else if (block.__typename === 'ListBlock') {
        const hasItems = (block.content || []).some(
          (item) => item && item.__typename === 'ListItemBlock' &&
            (item.content || []).some((c) => c && c.__typename === 'ParagraphBlock' && inlineText(c.content))
        );
        if (hasItems) missing.push({ type: 'list', block });
      }
    }

    const oldHost = section.querySelector('[data-nyt-wall-article]');
    const restoredCount = section.querySelectorAll('[data-nyt-wall-restored="paragraph"]').length;
    if (oldHost && restoredCount === missing.length) return;
    if (oldHost) oldHost.remove();

    if (!missing.length) {
      stats.verdict = 'clean';
      return;
    }

    const sampleP = section.querySelector('p.css-12m5bll, p[class*="css-"]');
    const pClass = sampleP ? sampleP.className : 'css-12m5bll evys1bk0';
    const sampleLink = section.querySelector('p a[href]');
    const linkClass = sampleLink ? sampleLink.className.replace(/\bnyt-wall-restored-link\b/g, '').trim() : '';

    const host = document.createElement('div');
    host.setAttribute('data-nyt-wall-article', '1');
    for (const item of missing) {
      if (item.type === 'paragraph') host.appendChild(makeParagraph(item.block, pClass));
      else host.appendChild(makeList(item.block, pClass, linkClass));
    }

    // 放进预览末尾所在的正文列，继承 NYT 自己的列宽与字体
    const columns = section.querySelectorAll('.StoryBodyCompanionColumn .css-53u6y8, div.css-53u6y8');
    const lastColumn = columns.length ? columns[columns.length - 1] : null;
    if (lastColumn) lastColumn.appendChild(host);
    else section.appendChild(host);

    stats.paragraphsRestored = host.querySelectorAll('[data-nyt-wall-restored="paragraph"]').length;
    stats.verdict = stats.paragraphsRestored > 0 ? 'restored' : 'clean';
  }

  /* ------------------------------------------------------------------ *
   * 5. 汇总状态、观察 + 定时兜底
   * ------------------------------------------------------------------ */
  let publishScheduled = false;
  function publish() {
    publishScheduled = false;
    try {
      const root = document.documentElement;
      if (!root) return;
      const data = {
        requestsRewritten: stats.requestsRewritten,
        wallsHidden: stats.wallsHidden,
        unlocked: stats.unlocked,
        paragraphsRestored: stats.paragraphsRestored,
        verdict: stats.verdict,
      };
      const next = JSON.stringify(data);
      if (root.getAttribute('data-nyt-wall') !== next) root.setAttribute('data-nyt-wall', next);
    } catch (e) { /* 忽略 */ }
  }

  function schedulePublish() {
    if (publishScheduled) return;
    publishScheduled = true;
    setTimeout(publish, 30);
  }

  function sweep(root) {
    try {
      sweepGates(root || document);
      unlockWrapper();
      unlockContent();
      restoreArticle();
      unlockScroll();
      if (!stats.paragraphsRestored) {
        const blocks = getBlocks();
        if (blocks && !blocks.some((b) => b && b.__typename === 'ParagraphBlock' &&
          /Subscribe to The Times|Continue reading/i.test(JSON.stringify(b)))) {
          stats.verdict = stats.verdict === 'clean' ? 'clean' : stats.verdict;
        }
      }
      schedulePublish();
    } catch (e) { /* 页面结构异常不影响后续 sweep */ }
  }

  const observer = new MutationObserver((records) => {
    for (const rec of records) {
      if (rec.type === 'childList') {
        for (const node of rec.addedNodes) {
          if (node.nodeType === 1) sweepGates(node);
        }
      } else if (rec.type === 'attributes' && rec.target instanceof Element) {
        if (rec.target.matches && rec.target.matches(GATE_SELECTOR)) hideGate(rec.target);
      }
    }
    unlockWrapper();
    unlockContent();
    restoreArticle();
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
        attributeFilter: ['class', 'style', 'inert', 'aria-hidden', 'hidden'],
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

  // 前 30 秒每 500ms 兜一次：覆盖晚到的重渲染、预加载数据与路由切换
  let ticks = 0;
  const timer = setInterval(() => {
    ticks++;
    sweep(document);
    if (ticks >= 60) clearInterval(timer);
  }, 500);
})();

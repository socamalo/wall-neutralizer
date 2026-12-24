/*
 * Wall Neutralizer 站点注册表。
 * 被 popup.html（普通脚本）和 background.js（importScripts）共用。
 * 每个站点一个模块：域名匹配、content_scripts 注入的文件、状态属性与弹窗文案。
 */
globalThis.WALL_SITES = [
  {
    id: 'reuters',
    name: 'Reuters Paywall Neutralizer',
    siteLabel: 'reuters.com',
    sub: 'reuters.com · 打开文章自动去掉付费墙',
    hostRe: /^https?:\/\/([a-z0-9-]+\.)?reuters\.com\//i,
    matches: ['*://*.reuters.com/*'],
    statusAttr: 'data-reuters-wall',
    hint: '加载扩展时自动刷新已打开的 Reuters 标签页，之后每次访问自动生效。',
    summary(state) {
      return `已生效：拦截 Sophi 决策 ${state.sophiBlocked} 次 · 隐藏弹窗 ${state.wallsHidden} 个 · 解除正文截断 ${state.layoutUnlocked} 次。`;
    },
  },
  {
    id: 'wowhead',
    name: 'Wowhead Adblock-Wall Neutralizer',
    siteLabel: 'wowhead.com',
    sub: 'wowhead.com · 保留广告拦截的同时去掉反广告拦截墙',
    hostRe: /^https?:\/\/([a-z0-9-]+\.)?wowhead\.com\//i,
    matches: ['*://*.wowhead.com/*'],
    statusAttr: 'data-wowhead-wall',
    hint: '加载扩展时自动刷新已打开的 Wowhead 标签页，之后每次访问自动生效。',
    summary(state) {
      const gpt = state.gptShim ? '已兜底' : '未触发';
      return `已生效：改写检测上报 ${state.beaconNeutralized} 次 · 修复诱饵 ${state.baitFixed} 个 · 隐藏墙/推广位 ${state.wallsHidden} 个 · GPT ${gpt}。`;
    },
  },
  {
    id: 'nyt',
    name: 'NYT Paywall Neutralizer',
    siteLabel: 'nytimes.com',
    sub: 'nytimes.com · 打开文章自动去掉付费墙',
    hostRe: /^https?:\/\/([a-z0-9-]+\.)?nytimes\.com\//i,
    matches: ['*://www.nytimes.com/*'],
    statusAttr: 'data-nyt-wall',
    hint: '加载扩展时自动刷新已打开的 NYT 标签页，之后每次访问自动生效。',
    summary(state) {
      if (state.verdict === 'server-truncated') {
        return '已生效，但本页服务器只下发了摘要，正文无法在客户端恢复。';
      }
      return `已生效：补回正文 ${state.paragraphsRestored || 0} 段 · 隐藏墙 ${state.wallsHidden || 0} 个 · 解除锁定 ${state.unlocked || 0} 次 · 改写接口 ${state.requestsRewritten || 0} 次。`;
    },
  },
  {
    id: 'telegraph',
    name: 'Telegraph Paywall Neutralizer',
    siteLabel: 'telegraph.co.uk',
    sub: 'telegraph.co.uk · 打开文章自动去掉付费墙',
    hostRe: /^https?:\/\/([a-z0-9-]+\.)?telegraph\.co\.uk\//i,
    matches: ['*://*.telegraph.co.uk/*'],
    statusAttr: 'data-telegraph-wall',
    hint: '加载扩展时自动刷新已打开的 Telegraph 标签页，之后每次访问自动生效。',
    summary(state) {
      return `已生效：隐藏墙 ${state.wallsHidden || 0} 个 · 解除锁定 ${state.unlocked || 0} 次 · 付费墙脚本已拦截。`;
    },
  },
  {
    id: 'guardian',
    name: 'Guardian Sign-In Gate Neutralizer',
    siteLabel: 'theguardian.com',
    sub: 'theguardian.com · 打开文章自动去掉登录拦截墙',
    hostRe: /^https?:\/\/([a-z0-9-]+\.)?theguardian\.com\//i,
    matches: ['*://*.theguardian.com/*'],
    statusAttr: 'data-guardian-wall',
    hint: '加载扩展时自动刷新已打开的 Guardian 标签页，之后每次访问自动生效。',
    summary(state) {
      return `已生效：隐藏登录墙节点 ${state.wallsHidden || 0} 个 · 展开正文 · 解除锁定 ${state.unlocked || 0} 次。`;
    },
  },
];

const SITES = globalThis.WALL_SITES || [];

const $ = (id) => document.getElementById(id);

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function setStatus(text, kind = '') {
  const el = $('status');
  el.textContent = text;
  el.className = kind;
}

function findSite(url) {
  if (!url) return null;
  return SITES.find((site) => site.hostRe.test(url)) || null;
}

async function refresh() {
  const tab = await activeTab();
  const site = findSite(tab && tab.url);

  if (!site) {
    $('site').textContent = '不在已支持的站点';
    $('hint').textContent = '已支持：reuters.com、wowhead.com、nytimes.com、telegraph.co.uk、theguardian.com。';
    setStatus('打开 Reuters、Wowhead、NYT、Telegraph 或 Guardian 页面后自动生效。');
    return;
  }

  $('title').textContent = site.name;
  $('sub').textContent = site.sub;
  $('site').textContent = site.siteLabel;
  $('hint').textContent = site.hint;

  try {
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: (attr) => {
        const raw = document.documentElement.getAttribute(attr);
        return raw ? JSON.parse(raw) : null;
      },
      args: [site.statusAttr],
    });
    const state = injection && injection.result;
    if (state) {
      setStatus(site.summary(state), state.verdict === 'server-truncated' ? 'warn' : 'ok');
    } else {
      setStatus('这页尚未运行脚本，刷新一次即可；之后自动生效。', 'warn');
    }
  } catch (error) {
    setStatus('读取状态失败：' + error.message, 'warn');
  }
}

refresh();

/*
 * 安装/更新扩展时自动刷新所有站点已打开的标签页，
 * 让新装的扩展立刻在现有页面上生效，不需要用户手动点刷新。
 * 之后的每次访问都由 manifest.json 里的静态 content_scripts 在
 * document_start 自动注入，不依赖后台脚本。
 */
importScripts('sites.js');

chrome.runtime.onInstalled.addListener(async () => {
  try {
    const url = globalThis.WALL_SITES.flatMap((site) => site.matches);
    const tabs = await chrome.tabs.query({ url });
    for (const tab of tabs) {
      if (tab.id != null) chrome.tabs.reload(tab.id);
    }
  } catch (error) {
    console.error('[wall-neutralizer] 自动刷新标签页失败：', error);
  }
});

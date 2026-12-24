# Wall Neutralizer

[English](README.md)

一个 Chrome Manifest V3 扩展（未打包加载），内置五个站点模块，打开页面全自动生效，无需开关、点击或手动注入：

| 模块 | 站点 | 作用 |
|---|---|---|
| Reuters | `reuters.com` | 去掉 Sophi 付费墙：拦截决策接口、隐藏订阅弹窗、解除正文截断与滚动锁定 |
| Wowhead | `wowhead.com` | 保留广告拦截的同时去掉反广告拦截墙：改写检测上报、挂检测桩、修复诱饵、隐藏推广位 |
| NYT | `www.nytimes.com` | 去掉 NYT 登录/订阅墙：拦截计量脚本、改写 onsite-messaging 响应的 `gateway` 单元、解除整页冻结，必要时从 `window.__preloadedData` 补回正文 |
| Telegraph | `telegraph.co.uk` | 去掉 Telegraph 客户端付费墙：用 declarativeNetRequest 拦截 `martech/js` 与 Piano/Tinypass 脚本，让服务器下发的正文留在 DOM，隐藏付费墙遮罩并解除滚动锁定 |
| Guardian | `theguardian.com` | 去掉 The Guardian 登录拦截墙（“This is not a paywall”）：隐藏墙节点并覆盖墙自带的 `<style>` 折叠规则，正文完整展开，无需点 × |

## 安装

1. Chrome 打开 `chrome://extensions`
2. 打开「开发者模式」
3. 点「加载已解压的扩展程序」，选本目录
4. 已打开的 Reuters / Wowhead / NYT / Telegraph / Guardian 标签页会由后台脚本自动刷新；之后每次访问在 `document_start` 自动注入

原先单独安装过 `reuters-paywall-neutralizer` 或 `wowhead-wall-neutralizer` 的，请在 `chrome://extensions` 中停用，避免两个扩展同时注入。确认本扩展工作正常后再移除。

修改扩展文件后，必须在 `chrome://extensions` 里点本扩展的「重新加载」按钮，再刷新页面，新的脚本才会生效。Chrome 不会自动重读未打包扩展的文件。

## 目录

```
manifest.json               五个模块各一条静态 content_scripts（document_start，world: MAIN）
src/sites.js                站点注册表：域名匹配、状态属性、弹窗文案
src/background.js           安装/更新时刷新所有支持站点已打开的标签页
src/rules.json              declarativeNetRequest 规则：拦截 Telegraph 的 martech/Piano/Tinypass 脚本
src/popup.html|js           按当前站点显示运行状态（只读）
src/modules/reuters/        Reuters 模块
src/modules/wowhead/        Wowhead 模块
src/modules/nyt/            NYT 模块
src/modules/telegraph/      Telegraph 模块
src/modules/guardian/       Guardian 模块
icons/                      16/32/48/128
```

## NYT 模块做了什么

| 层 | 判定点 | 处理 |
|---|---|---|
| 拦截计量脚本 | `meter-svc.nytimes.com/*.js` | 返回 200 空脚本 |
| 改写弹墙决策 | 加载几秒后页面发送 `POST /svc/onsite-messaging/query`（`getOnsiteMessaging`）。响应中 `name: "gateway"` 的单元、`messages` 含 `AUTH_LOGIN_MODAL_*` 时 `canShow: true` | 在 `fetch` 响应里把这些单元的 `canShow` 改成 `false`，登录墙从源头不渲染 |
| 解除整页冻结 | 弹墙时 NYT 给包住整页的外壳 `.vi-gateway-container` 加 `css-mcm29f`（`position: fixed; overflow: hidden; height: 100%`） | 移除该类并用 CSS `!important` 兜底恢复静态文档流。注意 `.vi-gateway-container` 是整页容器，不能隐藏 |
| 隐藏弹窗与暗色遮罩 | `#gateway-content`、`[data-testid="gateway-backdrop"]`、`#gateway-exit-advisory`、`.css-gy18b5`（暗色渐变层） | CSS + JS 隐藏 |
| 解锁内容 | `#site-content` / `section.meteredContent` 被加 `inert`、`aria-hidden`、`data-paywall-inert` | 移除这些属性，恢复滚动 |
| 补回正文 | 页面只在 DOM 里渲染前几段、末尾放 “Subscribe to The Times…” 时，完整文章仍在 `window.__preloadedData.loaderData.data.article.sprinkledBody.content` | 用页面自己的数据，把 DOM 里缺失的段落、列表按顺序补回正文列，并隐藏订阅提示 |

## Telegraph 模块做了什么

| 层 | 判定点 | 处理 |
|---|---|---|
| 拦截付费墙脚本 | Telegraph 加载 `www.telegraph.co.uk/martech/js/core.min.js`、`TGT-1002--paywall-meters-profile/index.js`、`TGT-1205--piano-library/index.js`、`experience.tinypass.com/...` 以及 Piano/Tinypass iframe | `src/rules.json` 的 declarativeNetRequest 规则拦截 `\|\|telegraph.co.uk/martech/js/`、`\|\|tinypass.com/`、`\|\|piano.io/`（script / sub_frame / xmlhttprequest） |
| 隐藏遮罩 | `.martech-modal-component-overlay`、`.martech-int-hardmodal-overlay`、`.tp-modal`、`.tp-backdrop`、`.tp-iframe-wrapper`、Tinypass/Piano iframe | CSS + JS 兜底 |
| 解除滚动锁定 | 硬弹窗出现时 `html` / `body` 被加行内 `overflow: hidden` / `position: fixed` | JS 移除行内锁定；CSS 强制 `overflow-y: auto` |
| 保持正文可见 | `.articleBodyText`、`.article-body-text`、`[data-test="article-body-text"]` | CSS 保持 block、取消截断与 `max-height` |

这篇文章服务器已经下发完整 HTML（所有段落都在响应和 DOM 里），只是 martech/Piano 脚本在浏览器端决定怎么遮、怎么删，所以拦掉这些脚本就能保留完整正文。

## Guardian 模块做了什么

| 层 | 判定点 | 处理 |
|---|---|---|
| 墙节点 | 服务端 HTML 预留 `<div id="sign-in-gate"></div>`；加载数秒后页面把“This is not a paywall / Enter your email to keep reading - for free”登录墙 portal 进去（含 `[data-testid="sign-in-gate-main"]`），部分实验变体直接挂到 `document.body` | CSS + JS 隐藏 `#sign-in-gate`、`[data-testid="sign-in-gate-main"]`、sentinel 等节点。节点保留在 DOM 里不删除，避免页面重渲染时反复挂回，也让 `:has()` 持续生效 |
| 正文被折叠 | 墙自带 `<style>`：`.article-body-commercial-selector > * { display: none }`，只显示前 3 段和墙；`#sign-in-gate ~ * { display: none }`；前两段还带渐隐 `mask-image` | 仅在 `html:has([data-testid="sign-in-gate-main"])` 时，用 CSS 把 `.article-body-commercial-selector` 的直接子节点恢复为 `display: revert !important` 并清掉 `mask-image`，覆盖墙的折叠规则 |
| 滚动锁定 | 墙若以整屏遮罩挂载并锁住 `html`/`body`（`overflow: hidden` / `position: fixed`） | JS 移除行内锁定 |

全文本来就在服务端 HTML 与 DOM 里，墙只是浏览器端的注册拦截层把正文折叠起来。隐藏墙并覆盖它的样式即可完整展开正文，不需要点 ×。

## 实测记录

### NYT（2026-12-24）

- 真实 Chrome（未登录状态）打开 `https://www.nytimes.com/2026/12/23/magazine/ai-talking-chatbots-language.html`：服务器下发的 HTML 里 `section.meteredContent` 只渲染了前 4 段正文和一条 “Subscribe to The Times to read as many articles as you like.”；但内联脚本里的 `window.__preloadedData` 带有完整文章结构（17 个正文段落、研究列表等）。同时 `<main id="site-content">` 与正文 section 被加 `inert`、`aria-hidden`、`data-paywall-inert`，页面还有 `#gateway-content` 与 `[data-testid="gateway-backdrop"]`。
- 打开 `https://www.nytimes.com/2026/12/23/business/tahnoon-uae-world-liberty-financial.html`：页面先完整渲染全文约 5 秒，随后发送 `POST /svc/onsite-messaging/query`（`operationName: getOnsiteMessaging`，响应约 177 KB），其中 `data.onsiteMessaging.units` 的 `gateway` 单元 `canShow: true`（消息类型 `AUTH_LOGIN_MODAL_ALWAYS_FREE_V2`）。之后 NYT 给 `.vi-gateway-container` 加 `css-mcm29f`、插入 `.css-gy18b5` 暗色渐变层并把内容设为 `inert`，表现为整页变暗、无法滚动。
- 真实页面即时验证：去掉 `css-mcm29f` 并隐藏 `.css-gy18b5` 后，文档高度从 `937px` 恢复为 `7097px`，`window.scrollTo(0, 800)` 生效，可正常滚动。
- 响应改写规则在真实接口返回值上验证：只把 `gateway`（及显式 regwall/login 单元）的 `canShow` 置为 `false`。
- 第一版曾误隐藏 `.vi-gateway-container` 导致 NYT 全站白屏，已从 JS 与 CSS 中移除该选择器。

### Telegraph（2026-12-24）

- 真实 Chrome 打开 `https://www.telegraph.co.uk/news/2026/12/23/clarksons-choir-to-perform-part-of-kings-christmas-message/`：服务器 HTML 与 DOM 里已有完整正文（所有段落、小标题、图片和图注）；JSON-LD 标注 `isAccessibleForFree: false`，页面加载 `www.telegraph.co.uk/martech/js/*`、`experience.tinypass.com/xbuilder/experience/load` 与 `martech-content/*.json` 在浏览器端执行付费墙。
- 页面加载了 `martech/js/TGT-1002--paywall-meters-profile/index.js` 与 `TGT-1205--piano-library/index.js`；拦截 `||telegraph.co.uk/martech/js/`、`||tinypass.com/`、`||piano.io/` 即可让付费墙脚本不执行，正文保留在 DOM 中。

### Guardian（2026-12-24）

- 真实 Chrome 打开 `https://www.theguardian.com/science/2026/dec/23/spacex-starlink-ukraine-drone-use` 与 `https://www.theguardian.com/commentisfree/2026/dec/24/harry-potter-hbo-jk-rowling-world-gender-politics`：服务端 HTML 已含完整正文和 `<div id="sign-in-gate"></div>`。加载约 3–5 秒后 React 把“This is not a paywall / Enter your email to keep reading - for free”登录墙 portal 进 `#sign-in-gate`；墙自带 `<style>` 把 `.article-body-commercial-selector` 下除前 3 段和墙以外的子节点全部设成 `display: none`，页面上出现可点的关闭 ×。
- 即时验证：应用模块 CSS 后 `#sign-in-gate` 与 `[data-testid="sign-in-gate-main"]` 均为 `display: none`，18 段正文全部可见（末段为 “*With Associated Press” / “Jason Okundaye is a Guardian columnist”），前两段渐隐 mask 已清除，文档高度从 `3742px` 恢复到 `4558px`。
- 展开规则限定在 `html:has([data-testid="sign-in-gate-main"])` 内，没有墙的页面不受影响。

### Reuters（沿用原扩展）

- 真实 Reuters 文章页：Sophi `paywall.sophi.io/hosts/www.reuters.com/decisions/me` 返回 `outcome.wallType: "paywall"`，页面加 `restricted` 类并挂订阅弹窗；拦截决策、隐藏弹窗、解除截断后 14 段正文完整可读。
- 独立浏览器加载验证：fetch 与 XHR 两条决策请求路径均返回 `wallVisibility: never`。

### Wowhead（沿用原扩展）

- 真实 Chrome 带 Adblock Plus 打开 `forever/cn/talent-calc`、`forever/world-map` 与首页：`__wowheadWallNeutralizer === true`、`googlefc.getAdBlockerStatus() === 1`、`__whAdblockRailDebug.detected === false`、诱饵变为 `whn-bait` 1×1、推广位 `display:none`。
- 独立 Edge 同结构页面验证：fetch / XHR 的 `/page-ok?...&b=1` 均改写为 `b=0`。

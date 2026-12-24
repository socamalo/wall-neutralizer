# Wall Neutralizer

[中文说明](README.zh-CN.md)

A Chrome Manifest V3 extension (loaded unpacked) with five built-in site modules. It runs automatically on page load — no toggle, no clicking, no manual injection.

| Module | Site | What it does |
|---|---|---|
| Reuters | `reuters.com` | Removes the Sophi paywall: intercepts the decision API, hides subscription modals, restores truncated article body and unlocks scrolling |
| Wowhead | `wowhead.com` | Keeps your ad blocker active while removing the anti-adblock wall: rewrites the detection beacon, stubs detector APIs, fixes the bait element, hides promo slots |
| NYT | `www.nytimes.com` | Removes the NYT login/subscription wall: blocks metering scripts, rewrites the `gateway` unit of the onsite-messaging response, unfreezes the page, and restores the full body from `window.__preloadedData` when needed |
| Telegraph | `telegraph.co.uk` | Removes the Telegraph client-side paywall: blocks `martech/js` and Piano/Tinypass scripts via declarativeNetRequest so the server-rendered article body stays in the DOM, hides paywall overlays, and unlocks scrolling |
| Guardian | `theguardian.com` | Removes The Guardian's sign-in gate (“This is not a paywall”): hides the gate node and overrides its `<style>` so the full article body is shown without clicking the close button |

## Install

1. Open `chrome://extensions` in Chrome.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and select this directory.
4. Open Reuters / Wowhead / NYT / Telegraph / Guardian tabs are reloaded automatically by the background script. Every later visit is injected at `document_start`.

If you previously installed the standalone `reuters-paywall-neutralizer` or `wowhead-wall-neutralizer` extensions, disable them in `chrome://extensions` so two extensions don't inject at once. Remove them once this extension is confirmed working.

After changing any file in this extension, click the **Reload** button for this extension on `chrome://extensions`, then refresh the page. Chrome does not re-read unpacked extension files automatically.

## Layout

```
manifest.json               One static content_scripts entry per module (document_start, world: MAIN)
src/sites.js                Site registry: host matching, status attributes, popup copy
src/background.js           Reloads open tabs of all supported sites on install/update
src/rules.json              declarativeNetRequest rules blocking Telegraph martech/Piano/Tinypass scripts
src/popup.html|js           Read-only runtime status for the current site
src/modules/reuters/        Reuters module
src/modules/wowhead/        Wowhead module
src/modules/nyt/            NYT module
src/modules/telegraph/      Telegraph module
src/modules/guardian/       Guardian module
icons/                      16/32/48/128
```

## What the NYT module does

| Layer | Detection point | Handling |
|---|---|---|
| Metering script | `meter-svc.nytimes.com/*.js` | Returns a 200 empty script |
| Gate decision rewrite | A few seconds after load, the page sends `POST /svc/onsite-messaging/query` (`getOnsiteMessaging`). In the response, a unit with `name: "gateway"` and `messages` containing `AUTH_LOGIN_MODAL_*` has `canShow: true` | In the `fetch` response, set `canShow: false` on those units so the login wall is never rendered |
| Unfreeze page | When the wall triggers, NYT adds `css-mcm29f` (`position: fixed; overflow: hidden; height: 100%`) to the whole-page wrapper `.vi-gateway-container` | Remove that class, with a CSS `!important` fallback restoring normal document flow. Note: `.vi-gateway-container` wraps the whole page and must not be hidden |
| Hide modal and dim layer | `#gateway-content`, `[data-testid="gateway-backdrop"]`, `#gateway-exit-advisory`, `.css-gy18b5` (dark gradient layer) | Hidden via CSS + JS |
| Unlock content | `#site-content` / `section.meteredContent` get `inert`, `aria-hidden`, `data-paywall-inert` | Remove these attributes and restore scrolling |
| Restore body | When the DOM renders only the first few paragraphs plus "Subscribe to The Times…", the full article is still in `window.__preloadedData.loaderData.data.article.sprinkledBody.content` | Re-insert missing paragraphs and lists in order into the article column using the page's own data, and hide the subscription note |

## What the Telegraph module does

| Layer | Detection point | Handling |
|---|---|---|
| Block paywall scripts | Telegraph loads `www.telegraph.co.uk/martech/js/core.min.js`, `TGT-1002--paywall-meters-profile/index.js`, `TGT-1205--piano-library/index.js`, `experience.tinypass.com/...`, and Piano/Tinypass iframes | `src/rules.json` declarativeNetRequest rules block `||telegraph.co.uk/martech/js/`, `||tinypass.com/`, and `||piano.io/` (script / sub_frame / xmlhttprequest) |
| Hide overlays | `.martech-modal-component-overlay`, `.martech-int-hardmodal-overlay`, `.tp-modal`, `.tp-backdrop`, `.tp-iframe-wrapper`, Tinypass/Piano iframes | CSS + JS fallback |
| Unlock scrolling | Inline `overflow: hidden` / `position: fixed` on `html` / `body` added when the hard modal appears | JS removes inline locks; CSS forces `overflow-y: auto` |
| Keep body visible | `.articleBodyText`, `.article-body-text`, `[data-test="article-body-text"]` | CSS keeps them block-level, unclipped, with `max-height: none` |

The server already sends the complete article HTML for this page (all paragraphs are present in the response and DOM before any gate runs), so blocking the client-side martech/Piano scripts is enough to keep the full text readable.

## What the Guardian module does

| Layer | Detection point | Handling |
|---|---|---|
| Gate node | The server HTML reserves `<div id="sign-in-gate"></div>`; a few seconds after load the page portals the gate (`.sign-in-gate` content with `[data-testid="sign-in-gate-main"]`) into it. Some experiment variants mount the gate into `document.body` instead | CSS + JS hide `#sign-in-gate`, `[data-testid="sign-in-gate-main"]`, sentinel and related nodes. The node is kept in the DOM (not removed) so the page does not re-mount it and `:has()` stays active |
| Collapsed article body | The gate ships its own `<style>`: `.article-body-commercial-selector > * { display: none }`, only the first 3 paragraphs and the gate stay visible; `#sign-in-gate ~ * { display: none }`; the first two paragraphs get a fade `mask-image` | CSS scoped to `html:has([data-testid="sign-in-gate-main"])` forces direct children of `.article-body-commercial-selector` back to `display: revert !important` and clears `mask-image`, overriding the gate's fold rules |
| Scroll lock | If the gate is mounted as a full-screen overlay and locks `html`/`body` (`overflow: hidden` / `position: fixed`) | JS removes the inline locks |

The full article is already in the server HTML and DOM; the gate is a client-side registration wall that folds it. Hiding the gate and overriding its style restores the full text with no click needed.

## Test notes

### NYT (2026-12-24)

- In real Chrome (not logged in) at `https://www.nytimes.com/2026/12/23/magazine/ai-talking-chatbots-language.html`: the server HTML renders only the first 4 body paragraphs inside `section.meteredContent` plus a “Subscribe to The Times to read as many articles as you like.” note. The inline script's `window.__preloadedData` still contains the full article structure (17 body paragraphs, study list, etc.). Meanwhile `<main id="site-content">` and the article section carry `inert`, `aria-hidden`, `data-paywall-inert`, and the page also mounts `#gateway-content` and `[data-testid="gateway-backdrop"]`.
- At `https://www.nytimes.com/2026/12/23/business/tahnoon-uae-world-liberty-financial.html`: the page renders the full article for about 5 seconds, then sends `POST /svc/onsite-messaging/query` (`operationName: getOnsiteMessaging`, response ~177 KB). In `data.onsiteMessaging.units`, the `gateway` unit has `canShow: true` (message type `AUTH_LOGIN_MODAL_ALWAYS_FREE_V2`). NYT then adds `css-mcm29f` to `.vi-gateway-container`, inserts the `.css-gy18b5` dark gradient layer, and marks content `inert` — the page dims and stops scrolling.
- Live page check: after removing `css-mcm29f` and hiding `.css-gy18b5`, document height returned from `937px` to `7097px` and `window.scrollTo(0, 800)` worked.
- The response rewrite rule was verified against the real API response: only `gateway` (and explicit regwall/login units) get `canShow: false`.
- An earlier version mistakenly hid `.vi-gateway-container`, causing white pages across all of NYT. That selector has been removed from both JS and CSS.

### Telegraph (2026-12-24)

- Real Chrome on `https://www.telegraph.co.uk/news/2026/12/23/clarksons-choir-to-perform-part-of-kings-christmas-message/`: the full article (all paragraphs, headings, images and captions) is present in the server HTML and DOM; JSON-LD carries `isAccessibleForFree: false` and the page loads `www.telegraph.co.uk/martech/js/*`, `experience.tinypass.com/xbuilder/experience/load`, and `martech-content/*.json` to run the client-side paywall.
- The page loads `martech/js/TGT-1002--paywall-meters-profile/index.js` and `TGT-1205--piano-library/index.js`; blocking `||telegraph.co.uk/martech/js/`, `||tinypass.com/`, and `||piano.io/` stops the paywall scripts while the article remains in the DOM.

### Guardian (2026-12-24)

- Real Chrome on `https://www.theguardian.com/science/2026/dec/23/spacex-starlink-ukraine-drone-use` and `https://www.theguardian.com/commentisfree/2026/dec/24/harry-potter-hbo-jk-rowling-world-gender-politics`: the server HTML already contains the full article plus `<div id="sign-in-gate"></div>`. A few seconds after load, React portals the “This is not a paywall / Enter your email to keep reading - for free” gate into `#sign-in-gate`; the gate's own `<style>` hides all `.article-body-commercial-selector` children except the first 3 paragraphs, and the page shows a close × button.
- Live check: with the module's CSS applied, `#sign-in-gate` and `[data-testid="sign-in-gate-main"]` are `display: none`, all 18 article paragraphs are visible (last paragraph “*With Associated Press” / “Jason Okundaye is a Guardian columnist”), the first two paragraphs have no mask, and the document height grows from `3742px` to `4558px`.
- The override is scoped to `html:has([data-testid="sign-in-gate-main"])`, so pages without the gate are untouched.

### Reuters (inherited from the original extension)

- On a real Reuters article: Sophi `paywall.sophi.io/hosts/www.reuters.com/decisions/me` returned `outcome.wallType: "paywall"`, the page added the `restricted` class and mounted the subscription modal. After intercepting the decision, hiding the modal, and removing the truncation, all 14 body paragraphs were readable.
- Verified in a standalone browser that both fetch and XHR decision request paths return `wallVisibility: never`.

### Wowhead (inherited from the original extension)

- Real Chrome with Adblock Plus on `forever/cn/talent-calc`, `forever/world-map`, and the homepage: `__wowheadWallNeutralizer === true`, `googlefc.getAdBlockerStatus() === 1`, `__whAdblockRailDebug.detected === false`, the bait became `whn-bait` at 1×1, and promo slots were `display:none`.
- Verified in standalone Edge on a matching page structure that `/page-ok?...&b=1` was rewritten to `b=0` over both fetch and XHR.

# API contract: screenshots

Screenshots in the HTML come from the real app running locally against a **mock backend**. Nothing touches a hosted environment and every value on screen is fake. Screenshots are optional: a contract without them still builds (the builder reads `docs/assets/screens/manifest.json` only when it exists).

## Pieces

| Piece | Role |
| --- | --- |
| Mock backend | A local HTTP server the app is pointed at. Builds responses from the Swagger definitions with fake sample data, plus hand-made special cases (empty org, wrong login, role profiles). Logs `{ m, p, q }` per request to a file for [VERIFY.md](VERIFY.md) section 3. **Project-specific:** write or adapt one per project |
| Screen config | One entry per screenshot: page number, label, route, role, steps, hotspots. You write it as `docs/tools/capture-screens/screens.config.mjs` exporting `SCREENS` (an array of entries); `capture.mjs` imports it and it is not bundled |
| `scripts/capture-screens/capture.mjs`, `cdp.mjs` (bundled) | Drive headless Chrome through each screen with a minimal DevTools-protocol client (Node 22+ global `WebSocket`), write `<id>.webp` and `manifest.json` |
| `docs/assets/screens/` | Output in the project |

The bundled `capture.mjs` and `cdp.mjs` read the dev server URL, the mock token prefix, the seeded `localStorage` keys and the temp folder name from `contract.config.mjs`. A few things are still fixed in the code: the cookie names `access_token` and `refresh_token`, the Chrome debug port 9333 and the Vuetify selectors behind `fit`. Read [TOOLING.md](TOOLING.md) "What still depends on the project" before the first run in a new project.

## Run it (shape)

Each long-lived process in its own terminal or the background:

```bash
MOCK_LOG=/tmp/contract-requests.jsonl node <mock-server>
<app env vars pointing every API base at the mock> <dev server command>
node docs/tools/capture-screens/capture.mjs                  # every screen
node docs/tools/capture-screens/capture.mjs <id> <id>        # only these
DEBUG_MARKERS=1 node docs/tools/capture-screens/capture.mjs <id>   # also writes <tmpdir>/<name>/<id>.debug.png with hotspot boxes
node docs/tools/build-api-contract-html.mjs
```

- `MOCK_LOG` is a **file path** under `/tmp` or `$TMPDIR`; never set it to `1`, which creates a file named `1` in the working directory.
- Environment knobs of `capture.mjs`: `APP_URL` (default `capture.appUrl` in `contract.config.mjs`), `OUT_DIR` (default `paths.screens`), `CHROME_BIN`. The token is `<capture.tokenPrefix>-<role>` and `capture.localStorage` seeds the keys the app needs to treat it as a login.
- Stop the mock and dev server when done.
- The first request after starting a Vite dev server can land on a "load failed" error screen while dependencies are optimized: request the main entry once, wait a few seconds, then capture. Redo any capture whose route reads like `/error/load`.

## Screen entry

The example is from the source project: keep the shape, change the names and selectors.

```js
{
  id: 'workspace-json-import', page: 5, label: '<tab label>', path: '/orgs/personal/workspace',
  role: 'admin',
  steps: [
    ['click', { text: '<visible button text>', up: 2 }, 1500],
    ['type', 'textarea[placeholder*="<placeholder text>"]', '{"name":"example"}'],
  ],
  markers: [
    { at: { sel: '[data-testid="json-import-format"]' }, title: '<sentence: what the element does and which request it sends>', apis: [] },
  ],
}
```

| Field | Meaning |
| --- | --- |
| `id` | Unique, kebab-case, becomes `<id>.webp` |
| `page` | The `## หน้า N` ("page N") it appears under; the builder groups screens by it |
| `label` | Tab label above the image |
| `path` | Route after `APP_URL` |
| `auth: false` | Skip the login seed (login and error pages) |
| `role` | Which mock profile and token; default is the highest role |
| `steps` | Actions run before the shot |
| `markers` | Numbered hotspots |
| `height`, `settle` | Viewport height (default 900) and wait after navigation in ms (default 3500) |
| `fit: false` | Keep the viewport height. By default it grows to the content, up to 3600 px, unless a dialog or menu is open |
| `title`, `summary` | Optional text shown with the image |

Steps `[kind, arg, extra]`:

- `['click', locator, waitMs=900]` calls `.click()` on the element.
- `['mouse', locator, waitMs=900]` fires mousedown, mouseup, click: use it for select and autocomplete widgets that open on mousedown.
- `['type', cssSelector, text]` sets the value and fires `input` (fast; no key events).
- `['scroll', y]`, `['wait', ms]`, `['eval', 'js']`.

A `click`, `mouse` or `type` step whose target is missing throws and aborts the run (the manifest is still written for screens already captured). A hotspot locator that matches nothing only warns and the screen is saved without that hotspot.

Locator: a string (text match) or an object. The first match in document order wins unless `nth` says otherwise; only elements with a visible box (wider and taller than 2 px) count:

| Key | Meaning |
| --- | --- |
| `text` | Visible text contained in the element; the deepest matching element is used |
| `exact` | Text must equal, not just contain |
| `sel` | CSS selector; combine with `text` to filter |
| `nth` | Index among matches; negative counts from the end |
| `up` | Walk to the parent this many times |
| `closest` | Walk to the nearest ancestor matching this selector (applied before `up`) |

Prefer `closest`, a stable class or `data-testid` over long `up: N` chains.

## Hotspots

- Each marker is `{ at, title, apis, note? }`. `title` is a sentence saying what the element does and which request it sends. `apis` lists the Appendix A IDs the element triggers; `[]` for client-only behavior (say so in the title, in the contract's language; the source project writes `ทำงานในเครื่อง ไม่เรียก API`, "runs locally, no API call").
- Every ID must exist in the index; the check script fails otherwise.
- `capture.mjs` prints `! <id>: marker N not found` for a locator that matched nothing. Treat it as a failure: fix the locator, recapture.
- Mark each distinct behavior once per screen: 3 to 10 hotspots, not every element.

## Mock backend rules

- Roles by token (`demo-token-<role>`): each returns a profile and a menu list (the menu drives sidebar and route gating). An unknown token falls back to the highest role. To show another role or menu, extend the mock's role and menu tables.
- Keep one organization that returns empty lists for the "empty" screens, and a login that fails for the "wrong credentials" screen.
- Hand-make responses the generator cannot (nested previews, grouped data). When a screen looks empty or wrong, the cause is usually the generator: add a special case in the mock rather than editing the app.
- The mock logs `{ m, p, q }` per request to `MOCK_LOG`.
- Endpoints with status `เสนอ` or `ตกลงแล้ว` are not in Swagger: the mock answers them from the contract's response examples (lowest 2xx by default, `?__status=<code>` or the `X-Mock-Status` header for another), so screens that call a proposed endpoint can be captured before the backend exists. A proposed endpoint without a success example answers `200` with a null `data`.

## After capturing

1. Read the output: each line `ok <id> <path> markers N/N`. A path of an error route, or fewer markers than listed, means redo.
2. Open each new or changed `<id>.webp`: the right state, the right role, no half-loaded skeletons, hotspot boxes on the intended elements (`DEBUG_MARKERS=1`).
3. Rebuild the HTML. The screen count printed must equal the entries in the config.
4. `capture.mjs` writes only under `docs/assets/screens/` and the temp profile in `$TMPDIR`; do not commit anything else.

## Gotchas

- A dialog or menu teleported to `<body>` may miss the dialog-scoped typography rules; check text size in the screenshot.
- Multi-tenant apps take the tenant from the URL; use a tenant-specific path to show a tenant context.
- `fit` skips resizing while an overlay is open, so dialogs keep their natural centered look.
- Some in-app browser panes cannot open `file://`; look at the built HTML with headless Chrome or serve it over `http://127.0.0.1`.

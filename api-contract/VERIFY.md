# API contract: verification

Run the checks that match what changed. For an audit or a new contract, run all of them. Report failures with file and line, not a general "looks fine". Commands assume the tooling sits in `docs/tools/` ([TOOLING.md](TOOLING.md)).

## 1. Automated consistency

```bash
node docs/tools/check-api-contract.mjs
```

It exits 1 and lists problems when any of these fail:

- version line, reference line and newest changelog entry are well formed and agree (version, date, time).
- every endpoint in the Appendix A index has an Appendix B entry and the reverse; no duplicate IDs.
- the screenshot manifest and the image files match; every screenshot's page has a `## หน้า N` ("page N") section; every hotspot cites an existing endpoint ID.
- every non-body Swagger parameter of every endpoint appears in its entry (skipped with a notice when the Swagger files are missing).

It does not check prose, request values, role rules, or params the web sends that Swagger lacks. Sections 2 to 4 cover those. It also never compares the reference line with git: run `git branch --show-current` and `git rev-parse --short HEAD` and compare by eye.

## 2. Contract against code

Re-read the code; do not trust the old text.

| Claim in the contract | Check against |
| --- | --- |
| Route path and name, menu requirement, roles | The router files, guards and the menu or permission store |
| Which buttons each role sees | The view's conditional rendering and permission checks (for example `v-if` in Vue) and role values; also what is **not** gated |
| Form rules (required, max length, formats) | The validation schema and the logic that builds the request body |
| Defaults (filter, page size, sort, debounce) | The composable or controller's initial values and constants |
| Endpoint, method, params the web sends | The service file and the logic that calls it |
| Error messages | The error mappers: every key and every string, character for character |
| Enums, storage keys, query keys | The constants file, storage key constants, the code that reads the query |
| Limits shown in the UI (size, dimensions, types) | The view's hint text and `accept` attribute, the schema, and Swagger; if they disagree, say so |
| Option lists and defaults in a form | The default values, the options the component binds, and what an existing record shows |
| Bulk import: key list, count, per-key rules | The import schema's key list (the count in the md must equal its length), the import logic and its unit tests; for each endpoint it calls, the params in the request (the mock's calls in the test) against the entry's ✓ rows |

When code and Swagger disagree, the contract states the code's behavior and the note names the difference.

## 3. Runtime check (what the web really sends)

Static reading misses params added inside logic. Confirm with a request log:

1. Start the mock backend with a log file ([SCREENSHOTS.md](SCREENSHOTS.md)) and the app against it.
2. Walk the screens that call the endpoints (a capture run does most; open dialogs and submit forms for the rest, against the mock only).
3. Read the log: each line is `{ "m": method, "p": path, "q": [query keys] }`.
4. For every logged endpoint compare `q` with the entry's ✓ rows (column `FE ส่ง`, "frontend sends"): a key in the log without ✓ is a missing row; a ✓ row never seen needs a code reason (a conditional param) or must go.
5. For multipart or JSON bodies, run the flow in a browser and read the posted fields (patch `XMLHttpRequest.prototype.send`, or use DevTools) and compare with the entry's rows.

A capture run exercises only the endpoints its screens load, only a subset of them. State in the report which endpoints were checked at runtime and which only by reading code.

## 4. Built HTML

After `node docs/tools/build-api-contract-html.mjs`:

- The last line gives `N pages, M endpoints, K screens, R releases`. M equals the index rows, K the screen entries, R the changelog entries.
- The HTML contains the new version, update time and reference code, and the header chip shows the reference line with the "uncommitted" suffix when the md says so.
- Open the sections you changed and the screenshots of the changed pages in a browser; check the outline, the hotspots and the version timeline.
- The file is self-contained: no external requests when opened offline.
- Endpoint sheet and back pill: click an `.api-chip`, an `.eid-link` in text and a row id in Appendix A: a bottom sheet shows that Appendix B entry, the page does not jump (only a small scroll when the clicked element would sit under the sheet), the chip gets the outline, `Esc` closes it (lightbox first, then outline, then sheet). Ctrl/Cmd/Shift/Alt-click must not be intercepted. After a long jump through the outline or an internal link the "back to the previous position" pill (`กลับที่เดิม`) appears and returns to the exact previous scroll position; a short jump must not show it. Drag the grip bar on the sheet's top edge: the height follows the pointer, `body` padding follows it, the value survives a reload, double-click resets it, and the keyboard (ArrowUp/ArrowDown/Home/End) works on the focused grip. At 375 px width the sheet fits and nothing scrolls sideways.
- Exports: every endpoint heading has a "copy curl" button (`คัดลอก curl`, count equals M) and the header has a "download Postman collection" button (`ดาวน์โหลด Postman collection`). Serve the file over `http://127.0.0.1` (some browser panes cannot open `file://`) and click one of each: the curl starts with `curl`, contains only ✓ params, the default hosts (each service's `baseUrl` in `contract.config.mjs`) and the placeholder token, never a real token. Type a URL in each Base URL field and check the next copy and the downloaded collection's base variable use it; an invalid value (`ftp://x`, a value with a quote or space) is ignored and the field shows the red border. The collection has M requests in group folders, public endpoints with no auth.
- A conditional ✓ param (sent in one flow only) appears in every curl sample of its endpoint: confirm its description says it is conditional.
- A hash-only navigation may show stale HTML in some panes; add a `?v=<n>` query to force a reload.

## 5. Outside the contract

- If you changed project source, run the tests for the touched module; the contract never replaces them.
- If you changed the scripts, run `node --check` on each and format them only when the change is in scope.
- If you changed a script in a project's `docs/tools/`, run `node docs/tools/check-tools-sync.mjs` ([TOOLING.md](TOOLING.md)): the project and the skill's `scripts/` must not drift apart unnoticed.

## 6. Proposed and agreed endpoints (Design flow)

- `check-api-contract.mjs` prints the counts by status. It fails on an unknown status, on an example that is not valid JSON, on a live entry missing from Swagger, and on a proposed or agreed entry that is already in Swagger. It only warns when a proposed or agreed entry lacks a request example (when it has a body), a success example or an error example: treat every warning as work left, not as noise.
- Build the HTML and look at it: a `เสนอ` or `ตกลงแล้ว` badge on the heading, the Appendix A row, the API chips and the sheet title; the header status says how many endpoints are not live.
- Open the sheet of a proposed entry: the example blocks render and their copy buttons work.
- Copy its curl: the body is the request example. Download the Postman collection: the item name carries `[proposed]` or `[agreed]` and the saved responses match the response examples.
- Start the mock backend and call the endpoint: the default answer is the lowest 2xx example, `?__status=<code>` or the `X-Mock-Status` header returns that example (an unknown code returns that status with a stub message), and live endpoints still answer from Swagger.
- Never mark a design `ใช้งานจริง` to make a warning disappear: only Swagger and the runtime check decide that.

## What to report

In the user's language, three short lists: **Checked** (with how: script, code reading, runtime log, browser), **Fixed** (sections and IDs), **Not checked** (with the reason). Never state that the contract matches the code entirely unless sections 2 and 3 were done for every claim in scope.

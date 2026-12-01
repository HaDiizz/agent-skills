# API contract: tooling

The skill bundles the scripts that turn `docs/api-contract.md` into the HTML and the exports. They contain no project facts: everything that belongs to one project (backends, hosts, Swagger files, public endpoints, file locations, capture settings) is read from `docs/tools/contract.config.mjs`, which you create per project from `scripts/contract.config.example.mjs`. They assume the layout in [SPEC.md](SPEC.md): scripts two folders below the repo root and one main API with, optionally, further services whose endpoint groups are named in the config.

## Bundled files (`scripts/` next to this file)

| File | Role |
| --- | --- |
| `build-api-contract-html.mjs` | md → `docs/api-contract.html` (self-contained, offline): outline, version timeline, filterable endpoint index, screenshots with numbered hotspots, "copy curl" (`คัดลอก curl`), Postman download, Base URL fields, endpoint bottom sheet, back-to-previous-position pill, md download. Parses the md by the patterns in SPEC.md |
| `contract-export.mjs` | Parses Appendix B entries; builds curl commands and a Postman v2.1 collection. Imported by the builder |
| `check-api-contract.mjs` | Consistency checks ([VERIFY.md](VERIFY.md) section 1) |
| `contract-config.mjs` | Loads and validates `contract.config.mjs`, fills the defaults, exports `config`. Imported by every other script |
| `contract.config.example.mjs` | Template of the per-project settings file (copy it to `contract.config.mjs`) |
| `capture-screens/capture.mjs`, `cdp.mjs` | Screenshot engine ([SCREENSHOTS.md](SCREENSHOTS.md)); needs a mock backend and a screen config you write per project |
| `check-tools-sync.mjs` | Compares a project's `docs/tools/` with this folder and copies the differing files (`--pull`, `--push`); see "Editing the scripts" |

Node 22+ and Google Chrome (screenshots only) are the only requirements; there are no npm dependencies.

## Install in a project

1. Copy `scripts/*.mjs` to `<repo>/docs/tools/` (and `scripts/capture-screens/` to `<repo>/docs/tools/capture-screens/` if you want screenshots). The scripts locate the repo root as two folders above themselves, so keep that depth.
2. Copy `contract.config.example.mjs` to `contract.config.mjs` in the same folder and fill it in ([Project settings](#project-settings-contractconfigmjs)). The scripts stop with a list of what is wrong when a value is missing or invalid.
3. Write `docs/api-contract.md` per [SPEC.md](SPEC.md) (Create flow in SKILL.md).
4. `node docs/tools/build-api-contract-html.mjs` then `node docs/tools/check-api-contract.mjs`.
5. Add a short pointer to the contract and the two commands in the project's README or agent guide. If the project lints `docs/`, ignore `docs/tools/**` or format the copies.

Optional inputs: the app icon (`paths.icon`), the screenshot `manifest.json` and `*.webp` (`paths.screens`). Missing files are skipped.

## Project settings (`contract.config.mjs`)

One file per project, next to the scripts, never copied back into the skill. [contract-config.mjs](scripts/contract-config.mjs) validates it, so a typo names the option instead of breaking a script halfway.

| Option | Meaning | Used by |
| --- | --- | --- |
| `name` | Product name: header eyebrow (upper-cased), Postman collection title | builder, export |
| `fileBase` | Postman download file name and the screenshot temp folder (default: `name` in kebab-case) | builder, capture |
| `paths` | `contract`, `html`, `screens`, `icon`, relative to the repo root (defaults `docs/api-contract.md`, `docs/api-contract.html`, `docs/assets/screens`, `docs/assets/app-icon.png`) | all |
| `services[]` | The backends the web calls. Exactly one has no `groups` (it serves every endpoint group not claimed elsewhere); another lists the group letters it owns, e.g. `groups: ['V']` | export, builder, check |
| `services[].key`, `label`, `baseUrl` | Identifier (names the Base URL field and its `localStorage` entry), label of the field, default host used in curl and the Postman collection | export, builder |
| `services[].swagger` | Swagger file of this service, relative to the repo root; optional (the parameter check skips a service without one, and skips entirely when a configured file is missing) | check, mock |
| `services[].pathRewrite` | `{ from, to }`: contract path to real request path (a RegExp source and its replacement) | export |
| `services[].baseVariable`, `tokenVariable`, `tokenPlaceholder` | Postman variable names and the curl token placeholder; the default service gets `base_url` / `access_token`, others `<key>_base_url` / `<key>_token` | export |
| `publicEndpoints` | Endpoint IDs exported without `Authorization` | export |
| `capture.appUrl`, `tokenPrefix`, `localStorage` | Dev server URL including its base path (keep the `127.0.0.1` host), the mock token prefix (`<prefix>-<role>`), keys the app needs in `localStorage` to treat the seeded token as a login | capture |

A project with one backend lists one service and no groups. A second backend is one more entry; its Base URL field, curl host, Postman variables and Swagger check follow from the entry, with no script edit.

## What still depends on the project

| Where | What | Adapt to |
| --- | --- | --- |
| `capture-screens/screens.config.mjs` | Exports `SCREENS` (not bundled: write it, see SCREENSHOTS.md) | The project's screens |
| A mock backend | Not bundled; the capture needs one that answers the app's calls | The project's API |
| `capture-screens/capture.mjs` | Seeds `access_token`/`refresh_token` cookies on domain `127.0.0.1` (so `appUrl` must use `127.0.0.1`); Chrome debug port 9333; Vuetify selectors for the overlay check behind `fit` | The app's auth storage, port and selectors |
| `capture-screens/cdp.mjs` | Chrome path (macOS default) | `CHROME_BIN` |
| The builder's page chrome | Thai texts such as the status "checked against the code and Swagger" and the section labels | Edit the builder if the wording must differ |

## What the HTML offers, and what feeds it

| Feature | Fed by | Rule to keep |
| --- | --- | --- |
| "Copy curl" button (`คัดลอก curl`) on every endpoint heading | The endpoint's tables and note line (`หมายเหตุ:`) | Only ✓ rows of the "frontend sends" column (`FE ส่ง`) are sent. The command starts with `curl` (Bruno's paste parser needs that), uses literal URLs and the placeholder `<access_token>`, never shell variables (Bruno expands `$VAR` to empty and rejects the command) and never a comment line before `curl` |
| "Download Postman collection" button (`ดาวน์โหลด Postman collection`) | Same data | A folder per group letter; collection variables with the default hosts; Bruno imports the same file |
| Base URL fields | Each service's `baseUrl` in `contract.config.mjs` is the default | A typed value lives in the reader's `localStorage`, is validated (http/https only, no spaces, quotes, `$`, backticks, backslashes, `!`, credentials, query or fragment) and applied to copied curls and the collection; an invalid value is ignored and the field turns red |
| Endpoint bottom sheet | The Appendix B entry | Opens from an `.api-chip`, an `.eid-link` in prose or an Appendix A row; the page does not jump; `Esc` closes lightbox, then outline, then sheet; Ctrl/Cmd/Shift/Alt-click is not intercepted. A grip bar on its top edge resizes it: drag (mouse or touch), ArrowUp/ArrowDown (Shift = bigger step), Home/End (max/min), double-click or Enter to reset; height 140 px to 85% of the viewport, kept in `localStorage` key `contract-sheet-h` |
| Status badges (`เสนอ` proposed, `ตกลงแล้ว` agreed) | The entry's status line | On the heading, the Appendix A row, the API chips and the sheet title; hidden for live entries; the header status counts the endpoints that do not exist yet |
| "Back to the previous position" pill (`กลับที่เดิม`) | `scrollY` before a long jump (more than 0.8 of the viewport) | Returns to the exact previous position; hidden for short jumps |
| Outline | `##` and `###` headings | On opening, the list scrolls once to the current heading; while the pointer is over it the scroll-spy must not move it (a forced scroll under the cursor made the first click on a link get lost) |

## Statuses, examples and the mock

- `contract-export.mjs` parses `สถานะ:` and the `ตัวอย่างคำขอ:` / `ตัวอย่างผลลัพธ์ <code>:` blocks ([SPEC.md](SPEC.md)). A request example replaces the generated body in curl and Postman; response examples become saved Postman responses; a non-live entry is named `[proposed]` or `[agreed]` in the collection.
- `check-api-contract.mjs` takes the Swagger exemption from the status and validates the examples ([VERIFY.md](VERIFY.md), section 6).
- A mock backend should serve proposed and agreed endpoints from the response examples so the UI can be built and captured before the backend exists: default to the lowest 2xx example and let `?__status=<code>` (or the `X-Mock-Status` header) select another. The bundled scripts do not include a mock backend (it is project-specific); when the project has one, add this behavior with `parseEndpoints` from `contract-export.mjs`.

## Editing the scripts

- Keep `node --check <file>` clean. The builder's HTML is one big template literal: a stray backtick or `${` inside the inlined client script breaks the build, so run the builder after every change.
- After a change run the builder, the check script, and the browser checks for the feature you touched ([VERIFY.md](VERIFY.md) section 4), on `http://127.0.0.1` (some browser panes cannot open `file://`), at desktop and 375 px width.
- Follow the project's own code style and comment rules in the copies.
- **Keep the copies in sync.** The bundled files are the master for improvements that are not project-specific. The project's `docs/tools/check-tools-sync.mjs` (installed with the other scripts) compares every file under this folder's `scripts/` with the project's copy:

  ```bash
  node docs/tools/check-tools-sync.mjs           # report; exit 1 when they differ, names the newer side
  node docs/tools/check-tools-sync.mjs --push    # project -> skill, for an improvement made in the project
  node docs/tools/check-tools-sync.mjs --pull    # skill -> project, to take an improvement from the skill
  ```

  Read the difference (`diff -u`) before choosing a direction; the wrong one overwrites the newer work. Use `--ignore <path>` for a file that must differ in this project (for example the one holding its hosts), and `--skill <dir>` or `API_CONTRACT_SKILL_DIR` when the skill is not at `~/.claude/skills/api-contract`. Files that exist only in the project, such as a mock backend and a screen config, are listed and never compared. Add a new shared script by copying it into `scripts/` once.

  Only the spots in the table above should differ.

---
name: api-contract
description: Create, update, audit and publish an API contract document for a web frontend (`docs/api-contract.md` plus a generated self-contained `docs/api-contract.html` with screenshots, curl copy and a Postman collection). Use when a change touches a screen, an endpoint call or its params, role or menu gating, error handling or a form rule (ask the user first); to write the contract from scratch; to audit it against code and Swagger; or to recapture its screenshots.
---

The contract is the single source of truth for every screen, state, role rule, endpoint and error behavior of a frontend, written for the backend and handoff readers. The HTML is generated from the Markdown and never edited by hand. The bundled builder and the reference document format are Thai (headings, table headers and labels are Thai literals the scripts match); this skill is English, and every Thai string in backticks in it is such a literal, glossed in [SPEC.md](SPEC.md). To write the contract in another language, see [TOOLING.md](TOOLING.md).

## First, in any project

1. Read the project's own agent guide (`AGENTS.md`, `CLAUDE.md`, `.agents/`), its git rules and its test rules. They override anything here, including where files live.
2. Look for an existing contract (`docs/api-contract.md`) and its tooling (`docs/tools/`). If a project-local copy of this skill or notes for the contract exist (for example `.agents/skills/api-contract/`), read them too and let them win over this generic skill: they hold facts this skill cannot know (hosts, roles, mock backend, naming).
3. Pick the branch:

| Situation | Do |
| --- | --- |
| Contract exists, a code change touched something it describes | [Update flow](#update-flow) |
| No contract yet, or a section must be rewritten | [Create flow](#create-flow) |
| The user asks whether the contract is right | Run [VERIFY.md](VERIFY.md), report, change nothing in the repo (the builder rewrites the tracked HTML and a capture run writes the screenshots, so run them on a scratch copy of the docs or ask first) |
| Only screenshots or HTML are stale | Steps 6 and 7 of the update flow |
| The API does not exist yet (UI-first, FDD), a new feature needs endpoints, or a page has no API | [Design flow](DESIGN.md) |

References, read only when a step names them:

- [SPEC.md](SPEC.md): document structure, exact formats the builder parses, style, versioning.
- [TOOLING.md](TOOLING.md): the bundled scripts, how to install them in a project, what is project-specific, the HTML features (curl, Postman, Base URL, endpoint sheet, back pill).
- [SCREENSHOTS.md](SCREENSHOTS.md): mock backend, screen config, capture and hotspots.
- [VERIFY.md](VERIFY.md): checks against code, Swagger and the built HTML.
- [DESIGN.md](DESIGN.md): the Design flow for UI-first work: status lifecycle (`เสนอ` proposed, `ตกลงแล้ว` agreed, `ใช้งานจริง` live), API design rules, examples, pages without an API.

## Rules that never bend

1. **Ask before editing the docs.** Name the sections affected and the proposed version level, then wait for a yes. A yes covers that change only; a later tweak is asked again. Do not stage or commit unless the user asks (and follow the project's commit rules).
2. **Code wins over Swagger.** Document what the web sends and reads. A param the web sends that Swagger lacks is its own row plus a note ([SPEC.md](SPEC.md), Appendix B). A backend checkout next to the repo is read-only reference and may be older than the deployed API; do not edit it unless the user asks. A missing backend feature goes to the user as a request for the backend team, not as a change here. The exception is an entry whose status is `เสนอ` (proposed) or `ตกลงแล้ว` (agreed): it is a design the backend has not built yet, so Swagger cannot confirm it ([DESIGN.md](DESIGN.md)).
3. **Never hand-edit the generated HTML.** Change the md, rebuild.
4. **Fake data only.** Screenshots come from a local mock backend. Never call a hosted environment, never use a real token, account or organization.
5. **Every update touches the version, the update time and the reference code** together.
6. **State only what you verified** in source or Swagger. Unknown stays out or reads "not verified" in the contract's language (Thai: `ยังไม่ได้ตรวจ`). Proposed and agreed entries are designs, not verified facts; their status badge says so, and they never get `ใช้งานจริง` (live) before Swagger lists them.
7. **Tracked docs must not depend on gitignored paths.** Naming a Swagger file as the source is fine; linking to it as if every reader has it is not.

## Update flow

1. **Scope the change.** `git diff` and `git diff --cached`; map each touched file to contract sections. Typical mapping (adapt names to the project's layout):

   | Touched | Contract section |
   | --- | --- |
   | Views, components, route files | The page section and its screenshots |
   | API service files, the endpoint constants | Appendix A row, Appendix B entry, the page's `API ที่ใช้` ("APIs used") table |
   | Validation schemas, form logic | The form rule tables |
   | Route meta (roles, menus), permission checks | The page-and-button access section (`สิทธิ์เข้าหน้าและปุ่ม`) and the page's role notes |
   | Error mapping, HTTP client | The errors and navigation section (`ข้อผิดพลาดและการนำทาง`), the message table, the login page |
   | Constants, storage keys, URL query keys | Appendix C |
   | Defaults (period, page size, debounce) | The page text that states the default |
   | Form option lists and defaults | The form rule row, plus screenshots that show the old list |
   | A bulk-import or paste feature (keys, counts, lookups it calls) | Its bullets: key list and count, per-key behavior, endpoints called |

   If nothing maps, the contract does not change; say so and stop.

2. **Ask the user** in the user's language. Name the sections and the level ("minor", "patch"). Continue only after a yes.

3. **Edit the touched sections** per [SPEC.md](SPEC.md). Re-read the code you describe; do not copy from the old text. Keep endpoint IDs stable. Edit non-ASCII text with a small script that replaces exact strings and fails when a string matches zero or several times (Node is always present for the builder); in some sandboxes heredocs into Python or `sed` mangle non-ASCII (Thai) text, so prefer a script file.

4. **Bump the version** per SPEC.md "Versioning": from the contract change, not the diff size.

5. **Stamp the header and changelog.** Time from `date '+%Y-%m-%d %H:%M'` (contract times are Thai local time; the builder renders them as Asia/Bangkok whatever the machine zone is), read again at every edit session; header and newest changelog heading carry the same time. Reference line from `git branch --show-current` and `git rev-parse --short HEAD`, plus the "uncommitted" suffix when source is dirty. While the newest version is uncommitted and the new change is part of the same feature, extend that entry (more bullets, new time); a different change takes the next version. The newest version counts as uncommitted when `git show HEAD:docs/api-contract.md` still shows an older version line. If the extension raises the level (a patch entry gains a minor-level change), change the heading to the higher level and the version number with it.

6. **Recapture screenshots** when a screen or state changed, per [SCREENSHOTS.md](SCREENSHOTS.md). Look at every new image. When you skip a recapture, say in the report which images still show the old state.

7. **Rebuild and check.** Run the builder, the check script, and the "Built HTML" checks in [VERIFY.md](VERIFY.md).

8. **Report** in the user's language: sections changed, new version and time, screenshots recaptured, what was not verified. Do not stage or commit.

## Create flow

1. **Inventory the app**: routes, every view, the API service layer with its schemas, error mappers, constants, menu or permission store, any domain glossary, and the Swagger files. If the screens exist but the API does not, use the [Design flow](DESIGN.md) instead of reading Swagger.
2. **Install the tooling** if the project has none ([TOOLING.md](TOOLING.md)).
3. **Write the skeleton** in the order of [SPEC.md](SPEC.md), with changelog `1.0.0 · <date> · initial`.
4. **Fill the endpoint appendix from Swagger**, mark the "frontend sends" column (`FE ส่ง`) with ✓ from service code and a runtime request log, and put code-only params in the entry's note.
5. **Fill each page** from its view and logic: route and files, features, states, role rules, endpoints used, form rules from the schema.
6. **Add screenshots** ([SCREENSHOTS.md](SCREENSHOTS.md)), build, verify with all of [VERIFY.md](VERIFY.md), then point the project's README and agent guide at the contract.

## Done means

- The md reads correctly against the code re-read now, not against the old text.
- Version, update time, reference code and changelog entry changed together.
- The builder printed the expected counts and the HTML shows the new version and reference.
- Screenshots touched by the change were recaptured and looked at, or the report says they were not.
- Index and detail sections list the same IDs; every screenshot marker cites an existing ID.
- Nothing was staged or committed.

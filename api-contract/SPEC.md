# API contract: document spec and style

The format of `docs/api-contract.md`. The bundled builder parses several lines by exact pattern; those are marked **parsed**. The patterns are Thai (headings, labels, month names) because the reference contract is Thai. A project that writes the contract in another language changes the patterns in the scripts first ([TOOLING.md](TOOLING.md)); everything else here is language-independent. All examples use the source project's names (a Vue admin portal: `S2`, `business_id`, `src/modules/...`): keep the shapes and replace the names.

This skill is English. Every Thai string in backticks below is a literal that exists in the contract or that a script matches; copy it exactly and never translate it inside the contract.

## Glossary of fixed Thai strings

| Thai literal | Meaning | Used by |
| --- | --- | --- |
| `เวอร์ชัน`, `อัปเดต`, `เวลา`, `น.` | version, updated, time, o'clock suffix | version line (parsed) |
| `โค้ดอ้างอิง`, `สาขา`, `ยังไม่ commit` | reference code, branch, not yet committed | reference line (parsed) |
| `สารบัญ` | table of contents | skipped by the builder |
| `ข้อกำหนดร่วม` | common requirements | section heading |
| `หน้า N` | page N | page headings (parsed), "pages that use it" cells |
| `ภาคผนวก A/B/C` | appendix A/B/C | appendix headings (parsed) |
| `ประวัติการเปลี่ยนแปลง` | changelog | last section (parsed) |
| `รหัส`, `หน้าที่ใช้` | ID, pages that use it | Appendix A header row (parsed) |
| `กลุ่ม` | group | Appendix B group headings (parsed) |
| `สรุป:`, `หมายเหตุ:` | summary, note | Appendix B entry lines (parsed) |
| `พารามิเตอร์`, `ที่อยู่`, `ชนิด`, `จำเป็น`, `FE ส่ง`, `คำอธิบาย`, `ฟิลด์` | parameter, location, type, required, frontend sends, description, field | Appendix B table headers (parsed) |
| `ใช่` | yes (in the required column) | parsed |
| `ไม่มีใน Swagger:` | not in Swagger | start of the description of a code-only param |
| `ฟีเจอร์`, `API ที่ใช้`, `เมื่อไหร่`, `กฎ` | features, APIs used, when, rule | page subsections and tables |
| `เส้นทาง`, `ไฟล์`, `ต้องมีเมนู` | route, files, requires menu | first bullets of a page |
| `แก้ข้อมูลที่ผิด` | fixed wrong information | changelog bullet marker |
| `คัดลอก curl`, `ดาวน์โหลด Postman collection`, `กลับที่เดิม` | copy curl, download Postman collection, back to the previous position | visible labels in the generated HTML |
| `สถานะ:` | status | optional first line of an Appendix B entry (parsed) |
| `เสนอ`, `ตกลงแล้ว`, `ใช้งานจริง` | proposed, agreed, live | the only values of the status line; shown as badges `เสนอ` and `ตกลงแล้ว` in the HTML |
| `ตัวอย่างคำขอ:`, `ตัวอย่างผลลัพธ์ <code>:` | example request, example response for HTTP status `<code>` | labels of the fenced JSON blocks in an entry (parsed) |
| `ข้อมูลที่หน้าจอต้องใช้`, `มาจาก`, `ทำงานในเครื่อง` | data the screen needs, comes from, runs locally | the optional data table of a page section |

## Structure, in this order

1. `# <App name>: API contract และรายละเอียดหน้าจอ` (H1, one only; the Thai part means "and screen details")
2. **Version line (parsed):** `เวอร์ชัน X.Y.Z · อัปเดต 25 พฤศจิกายน 2569 เวลา 11:19 น.` Buddhist-era year, full Thai month name, 24-hour time.
3. **Reference line (parsed):** ``โค้ดอ้างอิง: สาขา `<branch>` · commit `<hash>` `` plus ` (+ ยังไม่ commit)` when source is dirty. Shown as a chip. Leave one blank line between the version line and the reference line: adjacent lines make the builder merge them and drop the chip.
4. **Lead paragraph:** the first other paragraph before the first `##`: what the document covers, which sources it follows (reference line, Swagger files), and the sentence "if the code and Swagger disagree, the code is authoritative" (written in Thai).
5. `## สารบัญ`: a bullet link to every `##` heading below (the builder skips it).
6. `## ข้อกำหนดร่วม` with `###` subsections: base URL and calls, result envelope, authentication, roles, page-and-button access, context (tenant / organization), errors and navigation, error messages the web translates, requirements for the backend. In the source contract these are `Base URL และการเรียก`, `โครงผลลัพธ์`, `การยืนยันตัวตน`, `บทบาท`, `สิทธิ์เข้าหน้าและปุ่ม`, `บริบท`, `ข้อผิดพลาดและการนำทาง`, `ข้อความผิดพลาดที่เว็บแปลเป็นไทย`, `ข้อกำหนดสำหรับ backend`.
7. One `## หน้า N: <title> (`<route>`)` per routed page. **Parsed:** `^หน้า (\d+): (.+)$`; a trailing `(`...`)` is dropped from the outline label. N is the `page` value in the screen config. Numbers are never reused or reordered; new pages go at the end.
8. `## ภาคผนวก A: ดัชนี endpoint` (endpoint index), `## ภาคผนวก B: รายละเอียด endpoint` (endpoint detail), `## ภาคผนวก C: ค่าคงที่และ storage` (constants and storage). The builder derives the appendix id from the letter A to C.
9. `## ประวัติการเปลี่ยนแปลง`, last (rendered as the version timeline).

Separate the major blocks with `---`.

## Page section template

```markdown
## หน้า 5: <page title> (Workspace)

- เส้นทาง: `/orgs/:orgId/workspace` (`home-applications`) · ไฟล์: `src/modules/workspace/views/WorkspaceView.vue`
- ต้องมีเมนู `home-applications`

### ฟีเจอร์

- <feature bullet>

### API ที่ใช้

| รหัส | เมื่อไหร่ |
| --- | --- |
| `S1` | <when the page calls it, and which context values it sends> |
```

Reading the template: the first bullet is "Route: ... (route name) · Files: ...", the second is "Requires menu ...", the subsections are "Features" and "APIs used" (an ID / when table).

Add `###` subsections only when the page has them: screen states (`สถานะหน้าจอ`), flow (`ลำดับการทำงาน`), form rules (`กฎฟอร์ม` or the form's name), tabs (`แท็บ`), rules (`กติกา`). A form rule table is `| ฟิลด์ | กฎ |` (field, rule). Every page states: route and route name, files, the menu it needs, role differences, empty, loading and error states, and which IDs it calls and when.

## Appendix A: endpoint index (parsed)

One row per endpoint:

```markdown
| รหัส | Method | Path | หน้าที่ใช้ |
| --- | --- | --- | --- |
| S2 | POST | `/v1/management/applications` | หน้า 3 (<menu label>), 5 (<form name>) |
```

The last cell lists the pages that use the endpoint, as `หน้า N (<where>)` joined by commas. Pattern: `^\| ([A-Z]\d{1,2}) \| (GET|POST|PUT|DELETE|PATCH) \| `path` \| pages \|$`. The path is relative to the API base URL, with the version prefix and `{param}` placeholders as in Swagger. A path that exists in code but no screen calls goes in the note under the table, not in the index. The table needs this exact header and separator row, otherwise the first data row is read as a header and the filter breaks.

## Appendix B: endpoint detail (parsed)

Group headings: `### กลุ่ม S: บริการ (Applications)` ("group S: services"; a letter per area: auth, menu, services, organizations, accounts, news, ... ; a new area gets a new letter).

Endpoint heading (**parsed**): ``#### S2 · `POST /v1/management/applications` ``. Then in this order:

```markdown
หน้าที่ใช้: หน้า 3 (<menu label>), 5 (<form name>) · สรุป: Create application

หมายเหตุ: multipart; <anything where the web differs from Swagger>

| พารามิเตอร์ | ที่อยู่ | ชนิด | จำเป็น | FE ส่ง | คำอธิบาย |
| --- | --- | --- | --- | --- | --- |
| `name` | formData | string | ใช่ | ✓ | Application name |
| `type` | formData | string (webview / deeplink / folder) | ใช่ | ✓ | Application type |

Response 200 `data` = `SrvApplicationModel`

`application_id`, `name`, `type`, ... (the fields the web reads, in backticks)
```

Column rules:

- **`ที่อยู่` (location):** `query`, `path`, `header`, `body`, `formData`.
- **`ชนิด` (type):** Swagger type; enums as `string (a / b / c)`.
- **`จำเป็น` (required):** `ใช่` (yes) or empty (from Swagger).
- **`FE ส่ง` (frontend sends):** `✓` only when the web actually sends it, from the service code and a runtime log. Empty means "in Swagger, not sent".
- **`คำอธิบาย` (description):** the Swagger text, kept as published.
- A param the web sends that Swagger lacks gets its own row with `FE ส่ง` ✓ and a note line (`หมายเหตุ:`) naming it. The description starts `ไม่มีใน Swagger:` ("not in Swagger:") and says when the web sends it and why. A param sent in one flow only still gets ✓; it then appears in every curl and Postman sample of that endpoint, so the description must say it is conditional. The check script verifies Swagger params against the entry, not this reverse direction: confirm such rows by code reading and the runtime log.

Copy the nearest existing entry with the same method and shape rather than inventing a layout.

**The tables feed the exports.** `contract-export.mjs` reads every entry to build the `คัดลอก curl` buttons and the Postman collection, so keep exact: the heading, the header rows `| พารามิเตอร์ | ที่อยู่ | ชนิด | จำเป็น | FE ส่ง | คำอธิบาย |` (params) and `| ฟิลด์ | ชนิด | จำเป็น | FE ส่ง |` (JSON body fields), the `✓` mark, the line `... · สรุป: <text>`, and enums as `string (a / b / c)`. A fixed value the web always sends goes in the note line (`หมายเหตุ:`) as ``field = `value` `` (example: ``type = `cid` ``); the export uses it for that field when the field is ✓. Only snake_case names (`[a-z_][a-z0-9_]*`) are recognised; a camelCase name is silently ignored. Path params are always exported; query, header, formData and body fields only when `FE ส่ง` is ✓. `formData` rows make the request multipart, body rows make it JSON. Endpoints listed in `publicEndpoints` of `contract.config.mjs` are exported without `Authorization`; an endpoint group claimed by a service in that file (`groups`) uses that service's host, token and path rewrite. The export recognises a table by its first header cell (`พารามิเตอร์` or `ฟิลด์`) and reads the other columns by position, so never reorder, add or remove columns. The builder stops with an error when parsed entries and the index differ.

### Status and examples (optional, used by the Design flow)

Two optional additions to an Appendix B entry, both read by `contract-export.mjs`, `check-api-contract.mjs`, the builder and the mock backend ([DESIGN.md](DESIGN.md) says when and why):

```markdown
#### N9 · `POST /v1/management/news/{id}/read-receipts`

สถานะ: เสนอ

หน้าที่ใช้: หน้า 8 · สรุป: Mark an announcement as read

<note line, parameter tables as above>

ตัวอย่างคำขอ:

```json
{ "source": "web" }
```

ตัวอย่างผลลัพธ์ 201:

```json
{ "code": 201, "message": "Created", "data": { "read_at": "2026-11-29T09:30:00Z" } }
```
```

- **Status line:** exactly `สถานะ: เสนอ`, `สถานะ: ตกลงแล้ว` or `สถานะ: ใช้งานจริง`, on its own line before `หน้าที่ใช้`. No line means live. Any other value fails the check and stops the builder. The line is `proposed`, `agreed` or `live` in the code.
- **Example blocks:** the label alone on a line (`ตัวอย่างคำขอ:` or `ตัวอย่างผลลัพธ์ 201:` with a three-digit HTTP status), then one fenced block of valid JSON. They work on live entries too. The request example replaces the generated placeholder body in curl and Postman (not for GET, not for multipart); each response example becomes a saved Postman response and is what the mock serves.
- **Index and badges:** Appendix A rows have no status column and the row format stays as above; the builder reads the status from the entry and shows a badge on the heading, the index row, the API chips and the endpoint sheet, and the header says how many endpoints are not live.
- **Swagger rules by status:** a live entry must be in Swagger; a proposed or agreed entry must not be (the check fails when it is, as a reminder to set it live).

### Pages without an API

A page that calls nothing keeps the full page section. Under `### API ที่ใช้` write one line saying the page calls no API, and add `### ข้อมูลที่หน้าจอต้องใช้` (`| ข้อมูล | ใช้ที่ไหน | มาจาก |`) with every `มาจาก` cell set to `ทำงานในเครื่อง` and the keys of the state it uses listed in Appendix C. See [DESIGN.md](DESIGN.md), "Pages without an API".

## IDs

Stable and append-only. Never renumber or reuse an ID: screenshot hotspots, other pages and the changelog cite them. The next ID in a group is the highest existing number plus one. When an endpoint is dropped from the app, remove its index row and entry and say so in the changelog.

## Common requirements: what goes where

- **Base URL and calls (`Base URL และการเรียก`):** table `| รายการ | ค่า |` (item, value): API hosts, images, timeout, headers, content type, credentials, and any other external fetch the web makes.
- **Error messages the web translates (`ข้อความผิดพลาดที่เว็บแปลเป็นไทย`):** the order in which the displayed message is chosen, then a table `| กลุ่ม | message จาก backend (key) | ข้อความที่แสดง |` (group, backend message key, displayed text) mirroring the error mappers exactly, every key and every string character for character.
- **Requirements for the backend (`ข้อกำหนดสำหรับ backend`):** a numbered list; each item is an instruction to the backend team with the web behavior that makes it necessary.
- **Page-and-button access (`สิทธิ์เข้าหน้าและปุ่ม`):** what is gated by role in the UI, and what is not gated (so the backend knows it must enforce).

## Appendix C

Enums the screens use, storage and cookie keys, URL query keys. Values come from the constants file and the code that reads them; if Swagger has extra values the web never uses, say so in the same cell.

## Changelog (parsed)

```markdown
## ประวัติการเปลี่ยนแปลง

<one sentence: compare with the previous version and take the highest level whose condition applies>

- **Major (X.0.0):** <condition>
- **Minor (X.Y.0):** <condition>
- **Patch (X.Y.Z):** <condition>

### 1.2.2 · 2026-11-25 11:19 · patch

- หน้า 5: <change>
```

The three rule lines state, in Thai, the conditions in "Versioning" below.

- Rule lines match `^- \*\*(Major|Minor|Patch) \(([^)]+)\):\*\* (.+)$`.
- Entry heading matches `^### ([\d.]+) · (\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2})?) · (\w+)$`. Newest first. First release is `1.0.0 · <date> · initial`.
- The changelog date is Common Era, the header is Buddhist era; use the same date and time.
- A bullet starting `<label ≤24 chars>: ` renders as a tag (`หน้า 5:` "page 5:", `ข้อกำหนดร่วม:` "common requirements:", `ภาคผนวก B:` "appendix B:").
- One bullet per change. A patch ends with a bullet saying that no path, field, enum or response shape of the contract changed. A fix of a wrong statement starts with `**แก้ข้อมูลที่ผิด:**` and says what was wrong.

## Versioning

Decide from the contract, not the code. Take the highest level that applies.

| Level | Condition | Examples |
| --- | --- | --- |
| Major | A path, field, enum value or response shape of the existing contract changed or was removed | An endpoint moves from `/v1` to `/v2`; a field is renamed; a required param added |
| Minor | A page, endpoint, requirement or heading was added without touching existing ones | New page, new endpoint, new backend requirement, new subsection |
| Patch | Wording, a wrong statement fixed, look-and-feel, or a client-side default or rule changed with the API unchanged | Default filter changed, form rule tightened locally, screenshots recaptured, an option removed from a dropdown and its default changed |

A new requirement the web gains (a new key accepted by a bulk import, a new lookup call) is Minor even when no backend field changes, because a reader gains something to implement or verify. Changing how an existing rule behaves with the same keys and endpoints is Patch. While the newest version is uncommitted, extend its entry for the same feature; another change takes the next version.

### Versioning of proposals

Entries with status `เสนอ` are the frontend's own draft: adding, rewriting or removing them is never above Minor (new page or endpoint) or Patch (rewrite), because nobody depends on them. From `ตกลงแล้ว` on, changing the agreed shape follows the table above like a live endpoint (a breaking change is Major) and the changelog names the decision. Changing the status itself (`เสนอ` to `ตกลงแล้ว`, or to live) with the shape unchanged is Patch.

## Writing style

- **Language:** prose in the contract's language; identifiers stay as written in code and go in backticks: paths, query and field names, route names, env vars, file paths, component names, enum values.
- **UI labels** are quoted exactly as the app shows them.
- **Describe what the web does**, present tense, active voice. Requirements for others live only in the backend-requirements section.
- **Be checkable.** Every number, limit, default and message is findable in code or Swagger (a size limit in MB, a timeout in seconds, a page size). No vague hedges ("about", "usually", "probably").
- **Short bullets, bold only the rule** a reader must not miss. No emoji. `✓` only for the `FE ส่ง` column.
- **Roles** are the code values. Say which buttons or routes each role sees, and which are not hidden in the UI.
- **Cite files** with repo-relative paths. Link other repo docs with relative links; never to gitignored files.
- **One fact, one place.** Put a rule in its home section and refer to it by name elsewhere.
- **Mark gaps honestly:** "not in Swagger" (`ไม่มีใน Swagger`), "not verified" (`ยังไม่ได้ตรวจ`). Never invent a value to fill a table cell.
- **No secrets or real data:** no tokens, keys, e-mails, national IDs or real organization names; examples are obviously fake.

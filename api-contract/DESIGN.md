# API contract: Design flow (UI-first, contract-first, FDD)

Use this flow when the API does not exist yet: a screen is being designed or built first and the contract is the proposal the backend reviews, or a page needs no API at all and the contract still has to describe it. The Update and Create flows in [SKILL.md](SKILL.md) document what code already does; this flow designs what the code will do.

The Thai strings in backticks are literals the scripts match, glossed in [SPEC.md](SPEC.md).

## Status lifecycle

Every endpoint entry in Appendix B carries a status. No status line means `ใช้งานจริง` (live), which is how all existing entries read.

| Literal | Name | Meaning | In Swagger? | Change rules |
| --- | --- | --- | --- | --- |
| `เสนอ` | proposed | The frontend's design. Nobody on the backend has accepted it. | No. `check-api-contract.mjs` fails if it is there. | Free to rewrite. Never Major, whatever you change. |
| `ตกลงแล้ว` | agreed | The backend reviewed it and accepted the shape. Frontend and backend both build to it. | No. Same check. | A change now needs the backend's yes, a changelog bullet naming the decision, and Major when it breaks the agreed shape. |
| `ใช้งานจริง` | live | In Swagger and called by real code. | Yes. | The normal rules of SKILL.md: code wins over Swagger, verified columns, versioning. |

The two rules of SKILL.md that say "state only what you verified" and "code wins over Swagger" apply to live entries only. A proposed or agreed entry is by definition not verified against anything; its honesty comes from the status badge, from the examples, and from never marking it `ใช้งานจริง` before Swagger shows it.

Going live: when Swagger lists the endpoint, remove the status line (or write `ใช้งานจริง`), compare the entry with Swagger, run the runtime check in [VERIFY.md](VERIFY.md), recheck every `FE ส่ง` mark against the code that now calls it, and recapture the screenshots that cite the ID. The check script reminds you: an endpoint that is in Swagger but still marked proposed or agreed fails.

## The flow

1. **Write the conventions card first.** Read the existing contract, Swagger and a few real responses, and write down in six lines how this backend already does: path prefix and versioning, naming style (snake_case or camelCase), the success and error envelope, pagination and sorting params, date format, id format, auth header and role model. Put the card in the review package (step 7). Every design choice below defers to it: a consistent API beats a textbook one.
2. **Inventory the screens.** For each page and each state it can show, list: the states (loading, empty, error, forbidden, partial), the user actions, and the data each state needs. Write the data table in the page section under `ข้อมูลที่หน้าจอต้องใช้` ("data the screen needs"):

   ```markdown
   ### ข้อมูลที่หน้าจอต้องใช้

   | ข้อมูล | ใช้ที่ไหน | มาจาก |
   | --- | --- | --- |
   | Announcement list with read flag | List page, row badge | `N1` |
   | Mark as read | Detail page, on open | `N9` |
   | Last selected filter | List page | ทำงานในเครื่อง (`localStorage`) |
   ```

   `มาจาก` ("comes from") is an endpoint ID, or `ทำงานในเครื่อง` ("runs locally") for state kept in the browser. A page whose every row is local is a UI-only page: see "Pages without an API".
3. **Reuse before inventing.** For each data need, search Appendix A and Swagger for an endpoint that already serves it. Extending a live endpoint with an optional field or filter is better than a new endpoint, and never breaks anyone. Name the candidates you rejected in the entry's note line (`หมายเหตุ:`) so the backend does not ask again.
4. **Derive the endpoints** from the data table: group by what a screen loads at once and by what a user action changes. One endpoint per resource operation. Avoid one endpoint per widget (the screen makes ten calls) and the god endpoint that returns everything (the backend cannot cache or secure it). Apply the design rules below.
5. **Write the entries** in [SPEC.md](SPEC.md) format with `สถานะ: เสนอ`. In the parameter tables the `FE ส่ง` mark means "the screen will send this". Add a request example, a success example, and one example per failure the screen handles differently (see "Examples").
6. **Build the screens against the mock.** The mock backend serves proposed and agreed endpoints from the JSON examples (`?__status=<code>` or the `X-Mock-Status` header picks an error example), so the UI can be built and screenshotted before the backend exists ([TOOLING.md](TOOLING.md)). Hotspots cite the proposed IDs like any other. Every UI state in step 2 should be reachable: loading (slow response), empty (an example with an empty list), each error.
7. **Hand a review package to the backend**: the conventions card, the list of proposed IDs with their pages, the open questions (each as a question, not a statement), and what the UI does in each error state. The HTML shows the status badges and the Postman collection contains the proposals with their saved example responses.
8. **Agree.** Record each answer in the entry and in one changelog bullet per decision, then set `สถานะ: ตกลงแล้ว`. An answer that changes the UI sends you back to step 2 for that page.
9. **Go live** as described above.

Ask the user before editing `docs/` as in every flow (SKILL.md rule 1). A new proposed endpoint or page is Minor; rewriting a proposed entry is Patch; see SPEC.md "Versioning".

## Design rules

The conventions card wins over every rule here. Where the backend has no convention, use these.

**Resources and paths**
- Paths name resources with plural nouns (`/news`, `/news/{id}`), never verbs. Keep nesting to two levels (`/businesses/{id}/roles`); deeper means a missing top-level resource.
- An operation that is not create, read, update or delete becomes a sub-resource or an action on the item (`POST /accounts/{id}/revoke-sessions`), named for the result, not the screen ("notification-badge" is a screen, "unread count" is data).
- One concept, one name across paths, params and fields. Do not call the same thing `business`, `organization` and `org` in different endpoints.

**Methods**
- `GET` is safe and cacheable and never changes state. `POST` creates or runs an action and is not idempotent. `PUT` replaces a whole resource and is idempotent. `PATCH` changes some fields. `DELETE` is idempotent: deleting an absent item answers 404 or 204, and the entry says which.
- Prefer `PATCH` for forms where the user edits a subset, `PUT` only when the web always sends the full object.

**Status codes** (the web branches on these; list the ones the entry can return)

| Code | Use | What the screen does |
| --- | --- | --- |
| 200 | Success with a body | Render |
| 201 | Created; return the new resource with its id | Navigate or append, no refetch |
| 202 | Accepted for later processing; return a status resource | Show progress |
| 204 | Success with no body (delete, mark-as-read) | Update locally |
| 400 | Malformed request or an invalid param | Show the message |
| 401 | Not signed in or token expired | Refresh or sign in |
| 403 | Signed in but not allowed | Forbidden state |
| 404 | The item does not exist, or exists outside the caller's scope | Not-found state |
| 409 | Conflict: duplicate, or an edit based on a stale version | Explain and offer reload |
| 422 | Valid syntax, failed validation; return field errors | Mark the fields |
| 429 | Rate limited; send `Retry-After` | Back off |
| 5xx | Server fault | Error page |

Use the codes the backend already uses for validation (400 or 422), not both.

**Errors**
- One error shape everywhere: a stable machine `code` or message key, a human `message`, and for validation a per-field map. The web must be able to branch on the key; text that marketing may reword cannot be that key. If the backend today keys errors by message text, keep those strings stable and list them in the contract's message table.
- Never leak internals (stack traces, SQL, hostnames) in `message`.

**Lists**
- Every list is paginated server-side with a documented default and a hard maximum page size. State the params (`page`/`limit`, or a cursor), the response fields (`total` or `has_more`), the default order (stable, with a tie-breaker such as the id) and the allowed `sort` values (a whitelist).
- Filters are query params named after the field they filter. `search` is one param with the searched fields listed. An empty result is `200` with an empty list and the same envelope, never 404.
- List items carry what the row needs and the id to open the detail; the detail endpoint carries the rest.

**Fields and types**
- Same casing as the rest of the API. Ids are strings. Timestamps are RFC 3339 in UTC (`2026-11-29T09:30:00Z`); the web formats them. Money and exact decimals are strings. Booleans are booleans, not `"Y"`/`1`.
- Enums are lowercase strings with the allowed values listed in the entry's type cell (`string (draft / published)`), never numbers with a legend.
- Decide null versus omitted once and say so: prefer omitting an unset optional field in requests and returning `null` for a known-empty field in responses.
- Never repurpose a field or change its meaning; add a new one.

**Writes**
- Validate on the server whatever the web validates; the server is authoritative. Return the created or updated resource so the screen does not refetch.
- Concurrent edits: return `updated_at` (or an ETag) and accept it back; answer 409 when it is stale. Retried creates and payments need an idempotency key (`Idempotency-Key` header) so a double click does not create twice.
- Bulk actions are explicit endpoints that answer per item (`{ id, ok, error }`), never an array in a single-item endpoint.
- File upload is `multipart/form-data` with the size limit, accepted types and the returned URL in the entry. Keep files out of JSON bodies.

**Authorization**
- State per endpoint which roles or menus may call it and what scope it enforces (for example the caller's organization). The server enforces it even when the UI hides the button.
- A resource outside the caller's scope answers 404 (do not reveal it exists) unless the screen needs the difference, then 403.
- Lists are filtered by scope before pagination, so `total` never leaks other scopes.

**Evolution**
- Additive changes (new optional field, new optional param, new endpoint) are safe. Removing, renaming, retyping or making a field required is breaking: add the new shape, keep the old one for a stated period, then remove, and bump the contract Major.
- Put a version prefix (`/v2`) on a path only for a breaking redesign of that resource.

**Limits and performance**
- State maximum lengths, sizes, counts and timeouts in the parameter's description. A screen cannot be built against "reasonable".
- Operations slower than a few seconds return 202 with a status resource instead of holding the request open.
- Read-mostly lookups say whether they may be cached and for how long.

**Security and privacy**
- No secrets or personal data in query strings (they land in logs). A secret the user must copy once (an API key) is returned once and never again; say so in the entry.
- Return the minimum personal data the screen shows (masked values where the full value is not needed).

## Examples

Write them in the entry, directly after the parameter tables, as labelled fenced JSON blocks. The labels are literals:

````markdown
ตัวอย่างคำขอ:

```json
{ "source": "web" }
```

ตัวอย่างผลลัพธ์ 201:

```json
{ "code": 201, "message": "Created", "data": { "news_id": "7f3c0d9e-0000-4000-8000-000000000001", "read_at": "2026-11-29T09:30:00Z" } }
```

ตัวอย่างผลลัพธ์ 404:

```json
{ "code": 404, "message": "news not found" }
```
````

- `ตัวอย่างคำขอ` ("example request") is the JSON body, and it replaces the generated placeholder body in the curl and Postman exports. `ตัวอย่างผลลัพธ์ <code>` ("example response <code>") is the full response body for that HTTP status, in the real envelope; the Postman collection saves each as an example response and the mock serves it.
- Use obviously fake data: Thai names and organizations that cannot belong to a real person, ids like `…0001`, dates in the near future of the document.
- A proposed endpoint needs: a request example when it has a body, a success example, and an example for each error the screen handles. The check script warns when one is missing.
- Examples must be valid JSON; the script fails otherwise. Use `null` and real values, never `...`.

## Pages without an API

A page that calls no endpoint still gets a full `## หน้า N` section in the usual order: route, files, menu, `### ฟีเจอร์`, screen states, role differences. Then:

- Under `### API ที่ใช้` write one line saying the page calls no API (do not leave the heading empty).
- Add `### ข้อมูลที่หน้าจอต้องใช้` with every `มาจาก` cell set to `ทำงานในเครื่อง`, and name where the state lives (`localStorage` or cookie keys go in Appendix C, URL query keys too).
- Screenshot hotspots use `apis: []` and a title saying the element works locally.
- If the page will gain an API later, add the proposed endpoint and change the `มาจาก` cells; the page number never changes.

## Worked example

Feature: the announcement detail page marks the announcement as read when it opens.

1. Conventions card: `/v1/management/...`, snake_case, envelope `{ code, message, data }`, errors keyed by `message`.
2. Data table row: "Mark as read | Detail page, on open | `N9`".
3. Reuse check: `N3` (announcement detail) could return a `read_at`, but marking is a write; a read-only GET must not change state, so a separate endpoint.
4. Entry (the whole entry as written in Appendix B, with the index row `| N9 | POST | `/v1/management/news/{id}/read-receipts` | หน้า 8 |` in Appendix A):

```markdown
#### N9 · `POST /v1/management/news/{id}/read-receipts`

สถานะ: เสนอ

หน้าที่ใช้: หน้า 8 · สรุป: Mark an announcement as read

หมายเหตุ: idempotent per account and announcement; a second call returns the first `read_at`; rejected candidate: `N3` (GET must not write)

| พารามิเตอร์ | ที่อยู่ | ชนิด | จำเป็น | FE ส่ง | คำอธิบาย |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | ใช่ | ✓ | Announcement ID |

| ฟิลด์ | ชนิด | จำเป็น | FE ส่ง |
| --- | --- | --- | --- |
| `source` | string (web / mobile) |  | ✓ |

ตัวอย่างคำขอ: (JSON block)
ตัวอย่างผลลัพธ์ 201: (JSON block)
ตัวอย่างผลลัพธ์ 404: (JSON block)
```

Choices to notice: `POST` on a sub-resource named for the result (`read-receipts`); safe to retry because the call is idempotent per account and announcement; 404 for an announcement outside the caller's organization; the success body returns what the screen needs (`read_at`) and nothing else.

## Checklist before `ตกลงแล้ว`

- [ ] The conventions card is written and the entry follows it.
- [ ] Reuse was checked and the rejected candidates are in the note line.
- [ ] Path, method and status codes follow the rules above; deviations are explained in the note line.
- [ ] Every parameter has type, required flag, limits and, for enums, the full value list.
- [ ] List endpoints state pagination defaults and maximum, sort whitelist, filters, and the empty response.
- [ ] Write endpoints state idempotency or concurrency behavior and what they return.
- [ ] Roles, menus and scope are stated.
- [ ] A request example, a success example and each handled error example exist and parse.
- [ ] Every UI state of the pages that use it is reachable through the mock.
- [ ] Nothing existing is changed in a breaking way.
- [ ] The backend's answers to every open question are recorded.

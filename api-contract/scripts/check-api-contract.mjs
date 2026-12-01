// MARK: - Consistency checks for the API contract (paths and Swagger files come from contract.config.mjs)
//
//   node docs/tools/check-api-contract.mjs
//
// Checks the md header, the endpoint index against the endpoint entries, screenshot hotspots against
// the endpoint IDs, the screenshot manifest against the files on disk, endpoint statuses and JSON
// examples, and (when the Swagger files exist locally) every non-body Swagger parameter of the live
// endpoints against its entry. Endpoints with status proposed or agreed may be absent from Swagger and
// fail once they appear there. Problems exit 1; warnings only print.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { config, fromRoot, serviceOf } from './contract-config.mjs'
import { exampleJson, parseEndpoints } from './contract-export.mjs'

const md = readFileSync(fromRoot(config.paths.contract), 'utf8')
const problems = []
const warnings = []
const fail = (message) => problems.push(message)
const warn = (message) => warnings.push(message)

const THAI_MONTHS = [
  'มกราคม',
  'กุมภาพันธ์',
  'มีนาคม',
  'เมษายน',
  'พฤษภาคม',
  'มิถุนายน',
  'กรกฎาคม',
  'สิงหาคม',
  'กันยายน',
  'ตุลาคม',
  'พฤศจิกายน',
  'ธันวาคม',
]

// MARK: - Header and changelog
const version = md.match(/^เวอร์ชัน ([\d.]+) · อัปเดต (\d+) (\S+) (\d{4}) เวลา (\d{2}):(\d{2}) น\.$/m)
const reference = md.match(/^โค้ดอ้างอิง: สาขา `([^`]+)` · commit `([0-9a-f]+)`(.*)$/m)
const latest = md.match(/^### ([\d.]+) · (\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}))? · (\w+)$/m)

if (!version) fail('version line missing or malformed (เวอร์ชัน X.Y.Z · อัปเดต D เดือน ปี พ.ศ. เวลา HH:MM น.)')
if (!reference) fail('reference line missing or malformed (โค้ดอ้างอิง: สาขา `branch` · commit `hash`)')
if (!latest) fail('no changelog entry found')
if (version && latest) {
  const month = THAI_MONTHS.indexOf(version[3]) + 1
  const headerStamp = `${Number(version[4]) - 543}-${String(month).padStart(2, '0')}-${version[2].padStart(2, '0')} ${version[5]}:${version[6]}`
  const entryStamp = `${latest[2]}-${latest[3]}-${latest[4]} ${latest[5] ?? '00'}:${latest[6] ?? '00'}`
  if (month === 0) fail(`unknown Thai month "${version[3]}"`)
  if (version[1] !== latest[1]) fail(`header version ${version[1]} differs from newest changelog entry ${latest[1]}`)
  if (latest[5] && headerStamp !== entryStamp) {
    fail(`header time ${headerStamp} differs from newest changelog entry ${entryStamp}`)
  }
}

// MARK: - Endpoint index and entries
const indexRows = [...md.matchAll(/^\| ([A-Z]\d{1,2}) \| (GET|POST|PUT|DELETE|PATCH) \| `([^`]+)` \|/gm)]
const indexIds = indexRows.map((row) => row[1])
const entryIds = [...md.matchAll(/^#### ([A-Z]\d+) · `/gm)].map((row) => row[1])
for (const id of indexIds.filter((value) => !entryIds.includes(value))) fail(`${id} is in the index but has no entry`)
for (const id of entryIds.filter((value) => !indexIds.includes(value))) fail(`${id} has an entry but is not in the index`)
const duplicates = indexIds.filter((id, i) => indexIds.indexOf(id) !== i)
for (const id of new Set(duplicates)) fail(`${id} appears more than once in the index`)

// MARK: - Statuses and examples
const parsed = parseEndpoints(md)
const byId = new Map(parsed.endpoints.map((endpoint) => [endpoint.id, endpoint]))
for (const endpoint of parsed.endpoints) {
  if (endpoint.status === 'unknown') fail(`${endpoint.id}: unknown status "${endpoint.statusRaw}" (use เสนอ, ตกลงแล้ว or ใช้งานจริง)`)
  if (endpoint.examples.request !== null && !exampleJson(endpoint.examples.request).ok) fail(`${endpoint.id}: the request example is not valid JSON`)
  for (const [code, raw] of Object.entries(endpoint.examples.responses)) {
    if (!exampleJson(raw).ok) fail(`${endpoint.id}: the ${code} response example is not valid JSON`)
  }
  if (endpoint.status === 'proposed' || endpoint.status === 'agreed') {
    const codes = Object.keys(endpoint.examples.responses)
    const sendsBody = endpoint.body.length > 0 && endpoint.method !== 'GET'
    if (sendsBody && endpoint.examples.request === null) warn(`${endpoint.id} (${endpoint.status}): no request example`)
    if (!codes.some((code) => code.startsWith('2'))) warn(`${endpoint.id} (${endpoint.status}): no success response example`)
    if (!codes.some((code) => /^[45]/.test(code))) warn(`${endpoint.id} (${endpoint.status}): no error response example`)
  }
}
const statusCounts = { live: 0, agreed: 0, proposed: 0 }
for (const endpoint of parsed.endpoints) if (endpoint.status in statusCounts) statusCounts[endpoint.status] += 1

// MARK: - Screenshots
const screenDir = fromRoot(config.paths.screens)
const manifestPath = join(screenDir, 'manifest.json')
if (existsSync(manifestPath)) {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const files = readdirSync(screenDir).filter((file) => file.endsWith('.webp'))
  const used = Object.values(manifest).map((screen) => screen.file)
  for (const file of files.filter((value) => !used.includes(value))) fail(`${file} is not in manifest.json`)
  for (const file of used.filter((value) => !files.includes(value))) fail(`manifest.json lists ${file} but the file is missing`)
  const pageNumbers = new Set([...md.matchAll(/^## หน้า (\d+): /gm)].map((row) => Number(row[1])))
  for (const screen of Object.values(manifest)) {
    if (!pageNumbers.has(screen.page)) fail(`screen ${screen.id} belongs to page ${screen.page}, which has no section`)
    for (const marker of screen.markers) {
      for (const api of marker.apis) {
        if (!indexIds.includes(api)) fail(`screen ${screen.id} hotspot cites unknown endpoint ${api}`)
      }
    }
  }
}

// MARK: - Swagger parameters
const swaggerServices = config.services.filter((service) => service.swagger)
const swagger = {}
for (const service of swaggerServices) {
  if (existsSync(fromRoot(service.swagger))) swagger[service.key] = JSON.parse(readFileSync(fromRoot(service.swagger), 'utf8'))
}
if (swaggerServices.length && Object.keys(swagger).length === swaggerServices.length) {
  for (const section of md.split(/^#### /m).slice(1)) {
    const head = section.match(/^([A-Z]\d+) · `([A-Z]+) (.+)`/)
    if (!head) continue
    const [, id, method, path] = head
    const service = serviceOf(config, id)
    if (!swagger[service.key]) continue
    const operation = swagger[service.key].paths[path]?.[method.toLowerCase()]
    const status = byId.get(id)?.status || 'live'
    if (status === 'proposed' || status === 'agreed') {
      if (operation) fail(`${id} ${method} ${path} is in Swagger now: change its status to ใช้งานจริง (live) or remove the status line`)
      continue
    }
    if (!operation) {
      fail(`${id} ${method} ${path} is not in Swagger (a live endpoint must be; use status เสนอ or ตกลงแล้ว for one that does not exist yet)`)
      continue
    }
    const entry = section.split(/^#{2,4} /m)[0]
    const missing = (operation.parameters || [])
      .filter((param) => param.in !== 'body')
      .map((param) => param.name)
      .filter((name) => !entry.includes(`\`${name}\``))
    if (missing.length) fail(`${id}: Swagger parameters missing in the entry: ${missing.join(', ')}`)
  }
} else {
  const wanted = swaggerServices.map((service) => service.swagger)
  console.log(wanted.length ? `Swagger files not found (${wanted.join(', ')}), skipped the parameter check` : 'No Swagger file configured, skipped the parameter check')
}

// MARK: - Result
console.log(`${indexIds.length} endpoints in the index, ${entryIds.length} entries (live ${statusCounts.live}, agreed ${statusCounts.agreed}, proposed ${statusCounts.proposed})`)
if (warnings.length) {
  console.log(`${warnings.length} warning(s):`)
  for (const message of warnings) console.log(`- ${message}`)
}
if (problems.length) {
  console.log(`${problems.length} problem(s):`)
  for (const message of problems) console.log(`- ${message}`)
  process.exit(1)
}
console.log('api-contract: all checks passed')

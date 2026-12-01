// MARK: - Request exports derived from the API contract (paths.contract in contract.config.mjs)
//
// Parses the endpoint entries of the contract (Appendix B) and turns what the web actually sends
// (path params, "FE ส่ง" ✓ rows, JSON body fields) into a curl command per endpoint and one
// Postman v2.1 collection. Bruno imports the same collection. Used by build-api-contract-html.mjs.

import { basename } from 'node:path'
import { config, serviceOf } from './contract-config.mjs'

// MARK: - Constants
const contractName = basename(config.paths.contract)
export const STATUS_LITERALS = { เสนอ: 'proposed', ตกลงแล้ว: 'agreed', ใช้งานจริง: 'live' }
const STATUS_TEXT = {
  200: 'OK',
  201: 'Created',
  202: 'Accepted',
  204: 'No Content',
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  409: 'Conflict',
  422: 'Unprocessable Entity',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
}
const POSTMAN_SCHEMA = 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json'

// MARK: - Parsing
const splitRow = (line) =>
  line
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((cell) => cell.trim().replace(/^`|`$/g, ''))

function parseType(raw) {
  const match = raw.match(/^([^\s(]+)(?: \((.+)\))?$/)
  const type = match ? match[1] : raw
  const options = match?.[2] && match[2].includes(' / ') ? match[2].split(' / ').map((value) => value.trim()) : []
  return { type, options }
}

function parseTable(lines, start) {
  const rows = []
  let i = start
  while (i < lines.length && lines[i].startsWith('|')) {
    rows.push(splitRow(lines[i]))
    i += 1
  }
  return { header: rows[0], body: rows.slice(2), end: i }
}

export function parseEndpoints(markdown) {
  const lines = markdown.split('\n')
  const groups = new Map()
  const endpoints = []
  let current = null
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const group = line.match(/^### กลุ่ม ([A-Z]): (.+)$/)
    if (group) {
      groups.set(group[1], group[2])
      continue
    }
    const head = line.match(/^#### ([A-Z]\d+) · `([A-Z]+) (.+)`$/)
    if (head) {
      current = {
        id: head[1],
        method: head[2],
        path: head[3],
        params: [],
        body: [],
        summary: '',
        note: '',
        status: 'live',
        statusRaw: '',
        examples: { request: null, responses: {} },
      }
      endpoints.push(current)
      continue
    }
    if (/^#{1,4} /.test(line)) {
      current = null
      continue
    }
    if (!current) continue
    const summary = line.match(/· สรุป: (.+)$/)
    if (summary) current.summary = summary[1]
    if (line.startsWith('หมายเหตุ: ')) current.note = `${current.note} ${line.slice('หมายเหตุ: '.length)}`.trim()
    const statusLine = line.match(/^สถานะ: (.+?)\s*$/)
    if (statusLine) {
      current.statusRaw = statusLine[1]
      current.status = STATUS_LITERALS[statusLine[1]] || 'unknown'
    }
    const requestLabel = /^ตัวอย่างคำขอ:\s*$/.test(line)
    const responseLabel = line.match(/^ตัวอย่างผลลัพธ์ (\d{3}):\s*$/)
    if (requestLabel || responseLabel) {
      let j = i + 1
      while (j < lines.length && !lines[j].trim()) j += 1
      if (j < lines.length && lines[j].startsWith('```')) {
        const block = []
        let k = j + 1
        while (k < lines.length && !lines[k].startsWith('```')) block.push(lines[k++])
        if (requestLabel) current.examples.request = block.join('\n')
        else current.examples.responses[responseLabel[1]] = block.join('\n')
        i = k
        continue
      }
    }
    if (!line.startsWith('|')) continue
    const { header, body, end } = parseTable(lines, i)
    i = end - 1
    if (header[0] === 'พารามิเตอร์') {
      for (const row of body) {
        const { type, options } = parseType(row[2])
        current.params.push({ name: row[0], in: row[1], type, options, required: row[3] === 'ใช่', sent: row[4] === '✓', description: row[5] || '' })
      }
    } else if (header[0] === 'ฟิลด์') {
      for (const row of body) {
        const { type, options } = parseType(row[1])
        current.body.push({ name: row[0], type, options, required: row[2] === 'ใช่', sent: row[3] === '✓' })
      }
    }
  }
  return { endpoints, groups }
}

// MARK: - Examples
export function exampleJson(text) {
  try {
    return { ok: true, value: JSON.parse(text) }
  } catch {
    return { ok: false, value: null }
  }
}

function jsonExample(endpoint) {
  if (endpoint.method === 'GET' || endpoint.examples.request === null) return null
  const parsed = exampleJson(endpoint.examples.request)
  return parsed.ok && parsed.value && typeof parsed.value === 'object' ? parsed.value : null
}

// MARK: - Request model
export function requestOf(endpoint) {
  const sentOnly = (rows) => rows.filter((row) => row.sent)
  const pathParams = endpoint.params.filter((param) => param.in === 'path')
  const query = sentOnly(endpoint.params.filter((param) => param.in === 'query'))
  const headers = sentOnly(endpoint.params.filter((param) => param.in === 'header'))
  const form = sentOnly(endpoint.params.filter((param) => param.in === 'formData'))
  const json = sentOnly(endpoint.body)
  const service = serviceOf(config, endpoint.id)
  return {
    pathParams,
    query,
    headers,
    form,
    json,
    kind: form.length ? 'multipart' : json.length || jsonExample(endpoint) ? 'json' : 'none',
    service,
    auth: config.publicEndpoints.includes(endpoint.id) ? 'none' : 'bearer',
    path: service.pathRewrite ? endpoint.path.replace(new RegExp(service.pathRewrite.from), service.pathRewrite.to) : endpoint.path,
  }
}

function fixedValues(endpoint) {
  const sent = new Set([...endpoint.params, ...endpoint.body].filter((row) => row.sent).map((row) => row.name))
  const fixed = new Map()
  for (const match of endpoint.note.matchAll(/`?\b([a-z_][a-z0-9_]*)\b`? = `([^`]+)`/g)) {
    if (sent.has(match[1]) && !fixed.has(match[1])) fixed.set(match[1], match[2])
  }
  return fixed
}

function coerce(field, raw) {
  if (field.type === 'integer' || field.type === 'number') return Number.isFinite(Number(raw)) && raw.trim() !== '' ? Number(raw) : raw
  if (field.type === 'boolean') return raw === 'true' ? true : raw === 'false' ? false : raw
  return raw
}

function sampleValue(field, fixed = new Map()) {
  if (fixed.has(field.name)) return coerce(field, fixed.get(field.name))
  if (field.options.length) return field.options[0]
  if (field.name === 'page') return 1
  if (field.name === 'limit') return 20
  if (field.type === 'integer' || field.type === 'number') return 0
  if (field.type === 'boolean') return false
  if (field.type.startsWith('array')) return [`<${field.name.replace(/s$/, '')}>`]
  return `<${field.name}>`
}

const asText = (value) => (Array.isArray(value) ? JSON.stringify(value) : String(value))
const shellDouble = (text) => text.replace(/[\\"$`]/g, (char) => `\\${char}`)
const shellSingle = (text) => text.replace(/'/g, `'\\''`)

// MARK: - curl
export function buildCurl(endpoint) {
  const request = requestOf(endpoint)
  const fixed = fixedValues(endpoint)
  const base = request.service.baseUrl
  const token = request.service.tokenPlaceholder
  const path = request.path.replace(/\{([^}]+)\}/g, '<$1>')
  const queryString = request.query.map((param) => `${param.name}=${asText(sampleValue(param, fixed))}`).join('&')
  const url = `"${shellDouble(`${base}${path}${queryString ? `?${queryString}` : ''}`)}"`
  const parts = [`curl ${endpoint.method === 'GET' ? '' : `-X ${endpoint.method} `}${url}`]
  if (request.auth !== 'none') parts.push(`-H "Authorization: Bearer ${token}"`)
  for (const header of request.headers) parts.push(`-H "${header.name}: ${shellDouble(asText(sampleValue(header, fixed)))}"`)
  if (request.kind === 'multipart') {
    for (const field of request.form) {
      parts.push(field.type === 'file' ? `-F "${field.name}=@/path/to/file"` : `-F "${field.name}=${shellDouble(asText(sampleValue(field, fixed)))}"`)
    }
  }
  if (request.kind === 'json') {
    const payload = jsonExample(endpoint) || Object.fromEntries(request.json.map((field) => [field.name, sampleValue(field, fixed)]))
    parts.push('-H "Content-Type: application/json"', `-d '${shellSingle(JSON.stringify(payload, null, 2))}'`)
  }
  return parts.join(' \\\n  ')
}

// MARK: - Postman collection
function postmanItem(endpoint) {
  const request = requestOf(endpoint)
  const fixed = fixedValues(endpoint)
  const baseVariable = `{{${request.service.baseVariable}}}`
  const segments = request.path.split('/').filter(Boolean).map((segment) => segment.replace(/^\{(.+)\}$/, ':$1'))
  const queryItems = request.query.map((param) => ({ key: param.name, value: asText(sampleValue(param, fixed)) }))
  const queryString = queryItems.map((item) => `${item.key}=${item.value}`).join('&')
  const item = {
    name: `${endpoint.id} · ${endpoint.status === 'live' ? '' : `[${endpoint.status}] `}${endpoint.summary || `${endpoint.method} ${endpoint.path}`}`,
    request: {
      method: endpoint.method,
      header: request.headers.map((header) => ({ key: header.name, value: asText(sampleValue(header, fixed)), type: 'text' })),
      url: {
        raw: `${baseVariable}/${segments.join('/')}${queryString ? `?${queryString}` : ''}`,
        host: [baseVariable],
        path: segments,
        ...(queryItems.length ? { query: queryItems } : {}),
        ...(request.pathParams.length ? { variable: request.pathParams.map((param) => ({ key: param.name, value: '', description: param.description })) } : {}),
      },
    },
  }
  if (request.kind === 'multipart') {
    item.request.body = {
      mode: 'formdata',
      formdata: request.form.map((field) => (field.type === 'file' ? { key: field.name, type: 'file', src: [] } : { key: field.name, type: 'text', value: asText(sampleValue(field, fixed)) })),
    }
  }
  if (request.kind === 'json') {
    const payload = jsonExample(endpoint) || Object.fromEntries(request.json.map((field) => [field.name, sampleValue(field, fixed)]))
    item.request.header.push({ key: 'Content-Type', value: 'application/json', type: 'text' })
    item.request.body = { mode: 'raw', raw: JSON.stringify(payload, null, 2), options: { raw: { language: 'json' } } }
  }
  if (request.auth === 'none') item.request.auth = { type: 'noauth' }
  if (request.auth === 'bearer' && !request.service.isDefault) {
    item.request.auth = { type: 'bearer', bearer: [{ key: 'token', value: `{{${request.service.tokenVariable}}}`, type: 'string' }] }
  }
  const statusNote = endpoint.status === 'live' ? '' : `\nสถานะ ${endpoint.status}: ยังไม่มีใน backend จริง ค่าตัวอย่างเป็นข้อเสนอจาก ${contractName}`
  item.request.description = `${endpoint.method} ${endpoint.path}${endpoint.summary ? ` · ${endpoint.summary}` : ''}\nส่งเฉพาะค่าที่เว็บส่งจริงตาม ${contractName} ค่าในรูป <ชื่อ> ต้องแทนด้วยค่าจริงก่อนยิง${statusNote}`
  const responses = Object.entries(endpoint.examples.responses)
  if (responses.length) {
    item.response = responses.map(([code, raw]) => {
      const parsed = exampleJson(raw)
      return {
        name: `${code} ${STATUS_TEXT[code] || 'response'}`,
        originalRequest: JSON.parse(JSON.stringify(item.request)),
        status: STATUS_TEXT[code] || '',
        code: Number(code),
        _postman_previewlanguage: 'json',
        header: [{ key: 'Content-Type', value: 'application/json' }],
        body: parsed.ok ? JSON.stringify(parsed.value, null, 2) : raw,
      }
    })
  }
  return item
}

export function buildPostmanCollection({ endpoints, groups }, { version }) {
  const folders = new Map()
  for (const endpoint of endpoints) {
    const key = endpoint.id[0]
    if (!folders.has(key)) folders.set(key, { name: `${key} · ${groups.get(key) || key}`, item: [] })
    folders.get(key).item.push(postmanItem(endpoint))
  }
  const [main, ...others] = [config.defaultService, ...config.services.filter((service) => !service.isDefault)]
  const variablesOf = (service) => `${service.baseVariable}, ${service.tokenVariable}`
  const extra = others.map((service) => `${variablesOf(service)} สำหรับกลุ่ม ${service.groups.join(', ')}`)
  return {
    info: {
      name: `${config.name} API v${version}`,
      description: `สร้างจาก ${config.paths.contract} ตั้งตัวแปร ${variablesOf(main)}${extra.length ? ` (และ ${extra.join('; ')})` : ''} ก่อนยิง`,
      schema: POSTMAN_SCHEMA,
    },
    auth: { type: 'bearer', bearer: [{ key: 'token', value: `{{${main.tokenVariable}}}`, type: 'string' }] },
    variable: config.services.flatMap((service) => [
      { key: service.baseVariable, value: service.baseUrl },
      { key: service.tokenVariable, value: '' },
    ]),
    item: [...folders.values()],
  }
}

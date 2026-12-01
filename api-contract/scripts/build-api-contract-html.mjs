// MARK: - Build the API contract HTML from the contract md (file locations come from contract.config.mjs)
//
//   node docs/tools/build-api-contract-html.mjs
//
// Output is a single self-contained file (no external assets): light/dark theme, right-side outline,
// screenshots with numbered API hotspots, version timeline, filterable endpoint index.
// Inputs: the contract md (source of truth), the app icon, and the screenshot manifest.json + *.webp
// (see capture-screens/); the paths are in contract.config.mjs.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { config, fromRoot, root } from './contract-config.mjs'
import { buildCurl, buildPostmanCollection, parseEndpoints } from './contract-export.mjs'

const source = readFileSync(fromRoot(config.paths.contract), 'utf8')
const iconPath = fromRoot(config.paths.icon)
const screensDir = fromRoot(config.paths.screens)
const manifestPath = join(screensDir, 'manifest.json')
const contractName = basename(config.paths.contract)
const scriptPath = relative(root, fileURLToPath(import.meta.url))
const jsString = (value) => JSON.stringify(value).replace(/</g, '\\u003c')
const dataUri = (file, mime) => `data:${mime};base64,${readFileSync(file).toString('base64')}`
const icon = existsSync(iconPath) ? dataUri(iconPath, 'image/png') : ''
const screens = existsSync(manifestPath) ? Object.values(JSON.parse(readFileSync(manifestPath, 'utf8'))) : []

// MARK: - Helpers
const escapeHtml = (text) =>
  String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function slug(text) {
  return text
    .replace(/`/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-')
}

const thaiDateTime = (iso) => {
  const [date, time] = iso.split(' ')
  const d = new Date(`${date}T00:00:00+07:00`)
  const day = new Intl.DateTimeFormat('th-TH-u-ca-buddhist', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Bangkok' }).format(d)
  return time ? `${day} เวลา ${time} น.` : day
}

// MARK: - Pass 1: endpoint index, pages, changelog
const lines = source.split('\n')
const endpoints = new Map()
for (const line of lines) {
  const row = line.match(/^\| ([A-Z]\d{1,2}) \| (GET|POST|PUT|DELETE|PATCH) \| `([^`]+)` \| (.*) \|$/)
  if (row) endpoints.set(row[1], { id: row[1], method: row[2], path: row[3], pages: row[4] })
}

const parsedEndpoints = parseEndpoints(source)
if (parsedEndpoints.endpoints.length !== endpoints.size) {
  throw new Error(`parsed ${parsedEndpoints.endpoints.length} endpoint entries but the index has ${endpoints.size}`)
}

for (const entry of parsedEndpoints.endpoints) {
  const ep = endpoints.get(entry.id)
  if (ep) ep.status = entry.status
  if (entry.status === 'unknown') throw new Error(`${entry.id}: unknown status "${entry.statusRaw}"`)
}
const statusCounts = { agreed: 0, proposed: 0 }
for (const entry of parsedEndpoints.endpoints) if (entry.status in statusCounts) statusCounts[entry.status] += 1
const STATUS_BADGE = { proposed: 'เสนอ', agreed: 'ตกลงแล้ว' }
const statusBadge = (status) => (STATUS_BADGE[status] ? `<b class="ep-status s-${status}">${STATUS_BADGE[status]}</b>` : '')

const changelog = []
const clStart = lines.findIndex((l) => l.startsWith('## ประวัติการเปลี่ยนแปลง'))
const clBodyLines = clStart >= 0 ? lines.slice(clStart + 1) : []
for (let n = 0; n < clBodyLines.length; n += 1) {
  const m = clBodyLines[n].match(/^### ([\d.]+) · (\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2})?) · (\w+)$/)
  if (!m) continue
  const items = []
  for (let k = n + 1; k < clBodyLines.length && !clBodyLines[k].startsWith('### '); k += 1) {
    if (clBodyLines[k].startsWith('- ')) items.push(clBodyLines[k].slice(2))
  }
  changelog.push({ version: m[1], when: m[2], bump: m[3], items })
}
const rulesHtml = []
for (const l of clBodyLines) {
  const m = l.match(/^- \*\*(Major|Minor|Patch) \(([^)]+)\):\*\* (.+)$/)
  if (m) rulesHtml.push({ kind: m[1].toLowerCase(), range: m[2], text: m[3] })
}

// MARK: - Inline markdown
function inline(text) {
  const codes = []
  let out = escapeHtml(text.replace(/`([^`]+)`/g, (_, code) => `\u0000${codes.push(code) - 1}\u0000`))
  out = out
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => {
      if (/^https?:/.test(href)) return `<a href="${href}" target="_blank" rel="noopener">${label}</a>`
      if (href.startsWith('#')) return label
      return `<span class="rel" title="${href}">${label}</span>`
    })
  return out.replace(/\u0000(\d+)\u0000/g, (_, i) => {
    const code = codes[Number(i)]
    const ep = endpoints.get(code)
    if (ep) {
      return `<a class="eid-link" href="#${code.toLowerCase()}" title="${ep.method} ${escapeHtml(ep.path)}"><code>${code}</code></a>`
    }
    return `<code>${escapeHtml(code)}</code>`
  })
}

// MARK: - Block parser
const html = []
const outline = []
const usedIds = new Set()
const stats = { pages: 0, endpoints: endpoints.size, screens: screens.length }
let meta = { version: '', updated: '', branch: '', commit: '', pending: false }
let title = 'API contract'
let lead = ''
let current = null
let skipSection = false
let i = 0

function uniqueId(base) {
  let id = base || 'sec'
  let n = 2
  while (usedIds.has(id)) id = `${base}-${n++}`
  usedIds.add(id)
  return id
}

function splitRow(line) {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replace(/\\\|/g, '|'))
}

function methodBadge(method) {
  return `<b class="method m-${method.toLowerCase()}">${method}</b>`
}

function renderTable(rows, kind) {
  const [head, , ...body] = rows
  const cell = (text, tag, col, row) => {
    if (kind === 'index' && tag === 'td' && col === 0) {
      return `<td><a class="eid-link" href="#${text.toLowerCase()}"><code>${text}</code></a>${statusBadge(endpoints.get(text)?.status)}</td>`
    }
    if (kind === 'index' && tag === 'td' && col === 1) return `<td>${methodBadge(text)}</td>`
    return `<${tag}>${inline(text)}</${tag}>`
  }
  const thead = `<thead><tr>${head.map((t, c) => cell(t, 'th', c)).join('')}</tr></thead>`
  const tbody = body
    .map((row) => {
      const attrs = kind === 'index' ? ` data-method="${row[1]}"` : ''
      return `<tr${attrs}>${row.map((t, c) => cell(t, 'td', c, row)).join('')}</tr>`
    })
    .join('')
  return `<div class="table-wrap"><table${kind === 'index' ? ' id="endpoint-index"' : ''}>${thead}<tbody>${tbody}</tbody></table></div>`
}

function apiChip(id) {
  const ep = endpoints.get(id)
  if (!ep) return ''
  return `<a class="api-chip" href="#${id.toLowerCase()}">${methodBadge(ep.method)}<span class="api-path">${escapeHtml(ep.path).replace(/\//g, '/<wbr>')}</span><span class="api-id">${id}</span>${statusBadge(ep.status)}</a>`
}

function renderScreens(pageNo) {
  const list = screens.filter((s) => s.page === pageNo)
  if (!list.length) return ''
  const chips = list.map((s, n) => `<button type="button" class="chip${n === 0 ? ' on' : ''}" data-shot="${s.id}">${escapeHtml(s.label)}</button>`).join('')
  const panes = list
    .map((s, n) => {
      const file = join(screensDir, s.file)
      if (!existsSync(file)) return ''
      const markers = s.markers
        .map((m) => {
          const r = m.rect
          const x = Math.max(0, r.x)
          const y = Math.max(0, r.y)
          const w = Math.min(s.w - x, r.w - (x - r.x))
          const h = Math.min(s.h - y, r.h - (y - r.y))
          return `<span class="hot" data-n="${m.n}" style="left:${((x / s.w) * 100).toFixed(2)}%;top:${((y / s.h) * 100).toFixed(2)}%;width:${((w / s.w) * 100).toFixed(2)}%;height:${((h / s.h) * 100).toFixed(2)}%"><i>${m.n}</i></span>`
        })
        .join('')
      const cards = s.markers.length
        ? s.markers
            .map(
              (m) =>
                `<div class="api-card" data-n="${m.n}"><span class="no">${m.n}</span><div><b>${escapeHtml(m.title)}</b>${m.apis.length ? `<div class="api-chips">${m.apis.map(apiChip).join('')}</div>` : '<div class="muted">ไม่เรียก API เพิ่ม</div>'}</div></div>`,
            )
            .join('')
        : `<div class="api-card plain"><div><b>หน้าจอนี้ไม่เรียก API</b><div class="muted">แสดงจากสถานะของเว็บเท่านั้น</div></div></div>`
      return `<div class="shot-pane${n === 0 ? ' on' : ''}" data-pane="${s.id}"><figure class="shot"><div class="shot-frame"><img src="${dataUri(file, 'image/webp')}" width="${s.w}" height="${s.h}" alt="ภาพหน้าจอ: ${escapeHtml(s.label)}" decoding="async">${markers}</div></figure><div class="api-cards">${cards}</div></div>`
    })
    .join('')
  const shotsId = uniqueId(`page-${pageNo}-shots`)
  current?.subs.push({ id: shotsId, label: 'ภาพหน้าจอและจุดที่เรียก API' })
  return `<section class="shots"><h3 id="${shotsId}">ภาพหน้าจอและจุดที่เรียก API</h3><p class="muted">เลือกสถานะของหน้าจอ แล้วชี้หมายเลขบนภาพหรือในรายการเพื่อดู endpoint ที่เกี่ยวข้อง คลิกรูปเพื่อขยาย ข้อมูลในภาพเป็นข้อมูลสมมติจากแอปที่รันกับ mock backend</p><div class="chips" role="tablist">${chips}</div>${panes}</section>`
}

while (i < lines.length) {
  const line = lines[i]
  if (!line.trim()) {
    i += 1
    continue
  }

  if (line.startsWith('```')) {
    const language = line.slice(3).trim()
    const code = []
    i += 1
    while (i < lines.length && !lines[i].startsWith('```')) code.push(lines[i++])
    i += 1
    if (!skipSection) {
      html.push(`<div class="code-wrap"><button type="button" class="copy" aria-label="คัดลอกโค้ด">คัดลอก</button><pre class="code" data-lang="${language}"><code>${escapeHtml(code.join('\n'))}</code></pre></div>`)
    }
    continue
  }

  const heading = line.match(/^(#{1,4}) (.+)$/)
  if (heading) {
    const level = heading[1].length
    const text = heading[2]
    i += 1
    if (level === 1) {
      title = text
      continue
    }
    if (level === 2) {
      skipSection = text === 'สารบัญ' || text === 'ประวัติการเปลี่ยนแปลง'
      if (skipSection) continue
      const pageMatch = text.match(/^หน้า (\d+): (.+)$/)
      if (pageMatch) {
        const no = Number(pageMatch[1])
        const label = pageMatch[2].replace(/\s*\(`[^`]*`\)\s*$/, '')
        const id = `page-${no}`
        usedIds.add(id)
        current = { id, no, label, subs: [] }
        outline.push(current)
        stats.pages += 1
        html.push(`<h2 class="page-title" id="${id}"><span class="nav-no">${no}</span>${inline(pageMatch[2])}</h2>`)
        html.push(renderScreens(no))
      } else {
        const id = uniqueId(
          text.startsWith('ข้อกำหนดร่วม') ? 'common' : text.startsWith('ภาคผนวก') ? `appx-${text.match(/ภาคผนวก ([A-C])/)?.[1].toLowerCase() || 'x'}` : slug(text),
        )
        current = { id, no: null, label: text, subs: [] }
        outline.push(current)
        html.push(`<h2 id="${id}">${inline(text)}</h2>`)
      }
      continue
    }
    if (skipSection) continue
    if (level === 3) {
      const id = uniqueId(`${current?.id || 'x'}-${slug(text)}`)
      current?.subs.push({ id, label: text.replace(/`/g, '') })
      html.push(`<h3 id="${id}">${inline(text)}</h3>`)
      continue
    }
    const ep = text.match(/^([A-Z]\d+) · `([A-Z]+) (.+)`$/)
    if (ep) {
      usedIds.add(ep[1].toLowerCase())
      html.push(
        `<h4 class="endpoint-h" id="${ep[1].toLowerCase()}"><span class="eid">${ep[1]}</span>${methodBadge(ep[2])}<code>${escapeHtml(ep[3])}</code>${statusBadge(endpoints.get(ep[1])?.status)}<button type="button" class="copy-curl" data-copy-curl="${ep[1]}">คัดลอก curl</button></h4>`,
      )
    } else {
      html.push(`<h4>${inline(text)}</h4>`)
    }
    continue
  }

  if (/^สถานะ: (เสนอ|ตกลงแล้ว|ใช้งานจริง)\s*$/.test(line)) {
    i += 1
    continue
  }

  if (/^---+$/.test(line.trim())) {
    if (!skipSection) html.push('<hr>')
    i += 1
    continue
  }

  if (line.startsWith('|')) {
    const rows = []
    while (i < lines.length && lines[i].startsWith('|')) rows.push(splitRow(lines[i++]))
    if (!skipSection) html.push(renderTable(rows, rows[0][0] === 'รหัส' && rows[0][1] === 'Method' ? 'index' : ''))
    continue
  }

  if (/^(- |\d+\. )/.test(line)) {
    const ordered = /^\d+\. /.test(line)
    const items = []
    while (i < lines.length && /^(- |\d+\. )/.test(lines[i])) {
      items.push(lines[i].replace(/^(- |\d+\. )/, ''))
      i += 1
    }
    const tag = ordered ? 'ol' : 'ul'
    if (!skipSection) html.push(`<${tag}>${items.map((item) => `<li>${inline(item)}</li>`).join('')}</${tag}>`)
    continue
  }

  const paragraph = []
  while (i < lines.length && lines[i].trim() && !/^(#{1,4} |\||```|- |\d+\. |---+$)/.test(lines[i])) {
    paragraph.push(lines[i++])
  }
  const text = paragraph.join(' ')
  const versionLine = text.match(/^เวอร์ชัน ([\d.]+) · อัปเดต (.+)$/)
  const referenceLine = text.match(/^โค้ดอ้างอิง: สาขา `([^`]+)` · commit `([0-9a-f]+)`(.*)$/)
  if (versionLine) {
    meta = { ...meta, version: versionLine[1], updated: versionLine[2] }
  } else if (referenceLine) {
    meta = { ...meta, branch: referenceLine[1], commit: referenceLine[2], pending: referenceLine[3].includes('ยังไม่ commit') }
  } else if (!current && !lead) {
    lead = text
  } else if (!current) {
    html.push(`<p class="source-note">${inline(text)}</p>`)
  } else if (!skipSection) {
    html.push(`<p>${inline(text)}</p>`)
  }
}

// MARK: - Fragments
const latest = changelog[0]
const bumpLabel = { major: 'Major', minor: 'Minor', patch: 'Patch', initial: 'ฉบับแรก' }

function renderRelease(entry, index) {
  const items = entry.items
    .map((item) => {
      const tag = item.match(/^([^:：]{2,24}): (.+)$/)
      return tag
        ? `<li><span class="tag">${inline(tag[1])}</span><span>${inline(tag[2])}</span></li>`
        : `<li><span>${inline(item)}</span></li>`
    })
    .join('')
  return `<li class="release${index === 0 ? ' latest' : ''}"><div class="release-head"><span class="ver">v${entry.version}</span><span class="bump b-${entry.bump}">${bumpLabel[entry.bump] || entry.bump}</span><time>${thaiDateTime(entry.when)}</time>${index === 0 ? '<span class="now">ล่าสุด</span>' : ''}</div><ul>${items}</ul></li>`
}

const changelogHtml = `<details class="changelog" id="changelog"><summary><span class="sum-label">ประวัติเวอร์ชัน</span><span class="sum-meta">${latest ? `v${latest.version} · ${thaiDateTime(latest.when)}` : ''}</span></summary><div class="changelog-body">${
  rulesHtml.length
    ? `<div class="rules">${rulesHtml.map((r) => `<div class="rule"><span class="bump b-${r.kind}">${r.kind[0].toUpperCase() + r.kind.slice(1)}</span><b>${r.range}</b><span>${inline(r.text)}</span></div>`).join('')}</div>`
    : ''
}<ol class="timeline">${changelog.map(renderRelease).join('')}</ol></div></details>`

const nav = outline
  .filter((o) => o.no)
  .map((o) => `<a href="#${o.id}"><span class="nav-no">${o.no}</span>${escapeHtml(o.label)}</a>`)
  .join('')

const outlineItems = outline
  .map((o) => {
    const mark = o.no ? `<span class="nav-no">${o.no}</span>` : '<span class="nav-no dot">§</span>'
    const subs = o.subs.length
      ? `<ul class="o-sub">${o.subs.map((s) => `<li><a class="o-link o-sec" data-target="${s.id}" href="#${s.id}"><span class="o-text">${escapeHtml(s.label)}</span></a></li>`).join('')}</ul>`
      : ''
    return `<li class="o-group" data-group="${o.id}"><a class="o-link o-page" data-target="${o.id}" href="#${o.id}">${mark}<span class="o-text">${escapeHtml(o.label.replace(/^ภาคผนวก /, 'ภาคผนวก '))}</span></a>${subs}</li>`
  })
  .join('')
const ticks = outline.map((o) => `<span class="tick" data-tick="${o.id}"></span>`).join('')

const baseFields = config.services
  .map(
    (service) =>
      `<label>${escapeHtml(service.label)}<input id="base-${service.key}" type="text" inputmode="url" autocomplete="off" spellcheck="false" placeholder="${escapeHtml(service.baseUrl)}" aria-label="Base URL ของ ${escapeHtml(service.label)}"></label>`,
  )
  .join('')

const exportData = {
  services: config.services.map(({ key, baseUrl, baseVariable }) => ({ key, baseUrl, baseVariable })),
  curl: Object.fromEntries(parsedEndpoints.endpoints.map((endpoint) => [endpoint.id, buildCurl(endpoint)])),
  postman: buildPostmanCollection(parsedEndpoints, { version: meta.version }),
}
const exportJson = JSON.stringify(exportData).replace(/</g, '\\u003c')
const mdForDownload = source.replace(/<\/script/gi, '<\\/script')

// MARK: - CSS
const css = `
:root{color-scheme:light;--ink:#1c2a21;--ink2:#33423a;--muted:#5d6b62;--line:#dfe6e0;--green:#2f6b3a;--green-soft:#eef5ee;--bg:#f6f8f6;--surface:#fff;--th:#fafcfa;--code:#eef1ee;--pre:#16201a;--shadow:rgba(28,42,33,.16);--focus:#8ab98f;--hot:#e8590c;--get:#1d6fb8;--post:#2f6b3a;--put:#a15c00;--delete:#b3261e;--warn-bg:#fff6e8;--warn-line:#f0d9a8}
:root[data-theme=dark]{color-scheme:dark;--ink:#ececf0;--ink2:#c9cad1;--muted:#9b9ca5;--line:#2d2e35;--green:#4cc9a0;--green-soft:#1f2b28;--bg:#17181c;--surface:#1d1e23;--th:#212228;--code:#26272e;--pre:#121316;--shadow:rgba(0,0,0,.55);--focus:#4cc9a0;--hot:#ff8a4c;--get:#6db3ee;--post:#4cc9a0;--put:#f0b45a;--delete:#ff8a80;--warn-bg:#2a2418;--warn-line:#5a4a22}
*{box-sizing:border-box}html{scroll-behavior:smooth;scroll-padding-top:72px}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.75 'Noto Sans Thai','Sarabun',Thonburi,system-ui,sans-serif}
code,pre{font-family:ui-monospace,'SF Mono',Menlo,Consolas,monospace;font-size:.86em}
code{background:var(--code);padding:1px 6px;border-radius:5px;overflow-wrap:anywhere}
a{color:var(--green)}.muted{color:var(--muted);font-size:13px}
.wrap{max-width:1120px;margin:0 auto;padding:0 76px 0 24px}
.top{background:var(--surface);border-bottom:1px solid var(--line);padding:30px 0 26px}
.brand{display:flex;align-items:center;gap:12px}.brand img{width:44px;height:44px;border-radius:11px;box-shadow:0 1px 4px var(--shadow)}
.eyebrow{margin:0;font-size:12px;letter-spacing:.08em;color:var(--muted);font-weight:700}
h1{margin:14px 0 6px;font-size:30px;line-height:1.4;letter-spacing:-.3px}
.lead{margin:0;max-width:820px;color:var(--ink2)}
.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:14px 24px;margin:22px 0 0}
.facts div{min-width:0}.facts dt{font-size:12px;color:var(--muted);margin:0}.facts dd{margin:2px 0 0;font-weight:600;overflow-wrap:anywhere}
.status{display:inline-block;white-space:nowrap;background:var(--green-soft);color:var(--green);border-radius:999px;padding:0 12px;font-size:13px}
.ver{background:var(--green-soft);color:var(--green);border-radius:999px;padding:1px 12px;font-size:13px;font-weight:700;white-space:nowrap}
.dl{font:inherit;font-weight:600;color:var(--green);background:none;border:0;padding:0;cursor:pointer;text-decoration:underline}
.stats{display:flex;flex-wrap:wrap;gap:10px;margin:20px 0 0}
.stats div{background:var(--bg);border:1px solid var(--line);border-radius:12px;padding:8px 18px}
.stats strong{display:block;font-size:22px;line-height:1.2;color:var(--green)}.stats span{font-size:12px;color:var(--muted)}
.pages{display:flex;flex-wrap:wrap;gap:8px;margin-top:20px}
.pages a{display:inline-flex;gap:8px;align-items:center;border:1px solid var(--line);background:var(--surface);color:var(--ink);border-radius:999px;padding:6px 16px 6px 8px;text-decoration:none;font-size:14px}
.pages a:hover{border-color:var(--green)}
.nav-no{display:inline-grid;place-items:center;width:22px;height:22px;border-radius:50%;background:var(--green-soft);color:var(--green);font:700 12px/1 system-ui,sans-serif;flex:none}
.nav-no.dot{font-weight:600}
.changelog{margin-top:22px;border:1px solid var(--line);border-radius:14px;background:var(--bg)}
.changelog>summary{cursor:pointer;list-style:none;display:flex;flex-wrap:wrap;gap:6px 14px;align-items:center;padding:12px 18px;font-weight:700}
.changelog>summary::-webkit-details-marker{display:none}
.changelog>summary::before{content:'▸';color:var(--green);transition:transform .15s}
.changelog[open]>summary::before{transform:rotate(90deg)}
.sum-meta{font-weight:500;font-size:13px;color:var(--muted)}
.changelog-body{padding:4px 18px 18px}
.rules{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px;margin:6px 0 20px}
.rule{display:flex;flex-direction:column;gap:4px;background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:10px 14px;font-size:13px;line-height:1.6}
.bump{display:inline-block;align-self:flex-start;border-radius:6px;padding:0 8px;font:700 12px/1.7 system-ui,sans-serif;color:#fff}
.b-major{background:var(--delete)}.b-minor{background:var(--get)}.b-patch{background:var(--post)}.b-initial{background:var(--muted)}
:root[data-theme=dark] .bump{color:#101214}
.timeline{list-style:none;margin:0;padding:0 0 0 22px;border-left:2px solid var(--line)}
.release{position:relative;margin:0 0 22px;padding:0 0 0 14px}
.release::before{content:'';position:absolute;left:-30px;top:8px;width:12px;height:12px;border-radius:50%;background:var(--surface);border:3px solid var(--green)}
.release.latest::before{background:var(--green)}
.release-head{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;margin-bottom:8px}
.release-head time{color:var(--muted);font-size:13px}.now{font-size:12px;color:var(--green);font-weight:700}
.release ul{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.release li{display:flex;gap:10px;align-items:baseline;background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:8px 12px;line-height:1.65}
.tag{flex:none;background:var(--green-soft);color:var(--green);border-radius:6px;padding:0 8px;font-size:12px;font-weight:700;white-space:nowrap}
main{padding-bottom:72px}
h2{font-size:22px;margin:52px 0 8px;line-height:1.5;padding-top:10px;border-top:2px solid var(--line)}
h2.page-title{display:flex;gap:12px;align-items:center;font-size:26px}h2.page-title .nav-no{width:32px;height:32px;font-size:15px}
h3{font-size:19px;margin:36px 0 6px;line-height:1.5}h4{font-size:17px;margin:28px 0 6px;line-height:1.5}
.endpoint-h{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:34px 0 8px;padding:10px 14px;background:var(--surface);border:1px solid var(--line);border-radius:12px}
.endpoint-h code{background:none;padding:0;font-size:.95em;font-weight:600}
.copy-curl{margin-left:auto;font:inherit;font-size:12.5px;font-weight:600;color:var(--green);background:var(--code);border:1px solid var(--line);border-radius:8px;padding:3px 10px;cursor:pointer}
.copy-curl:hover{border-color:var(--green)}
.status-note{display:block;margin-top:6px;font-size:12px;font-weight:600;color:var(--put)}
.ep-status{display:inline-block;font-size:11px;font-weight:700;line-height:1.5;border-radius:6px;padding:0 7px;white-space:nowrap}
.s-proposed{background:var(--warn-bg);color:var(--put);border:1px solid var(--warn-line)}
.s-agreed{background:var(--green-soft);color:var(--green);border:1px solid var(--focus)}
:root{--sheet-h:min(46vh,480px)}
body.ep-open{padding-bottom:var(--sheet-h)}
.sheet{position:fixed;left:0;right:76px;bottom:0;z-index:45;height:var(--sheet-h);display:flex;flex-direction:column;background:var(--surface);border:1px solid var(--line);border-bottom:0;border-radius:16px 16px 0 0;box-shadow:0 -10px 30px var(--shadow)}
.sheet{max-height:85vh}
.sheet.resizing{transition:none;user-select:none}
.sheet-grip{flex:none;height:22px;display:flex;align-items:center;justify-content:center;cursor:ns-resize;touch-action:none;border-radius:16px 16px 0 0}
.sheet-grip::before{content:"";width:48px;height:5px;border-radius:999px;background:var(--muted);opacity:.6}
.sheet-grip:hover::before,.sheet-grip:focus-visible::before,.sheet.resizing .sheet-grip::before{background:var(--green)}
.sheet-grip:focus-visible{outline:2px solid var(--green);outline-offset:-2px}
.sheet[hidden],.back-pill[hidden]{display:none}
.sheet-head{display:flex;flex-wrap:wrap;align-items:center;gap:8px 10px;padding:10px max(16px,calc((100% - 1020px) / 2));border-bottom:1px solid var(--line)}
.sheet-title{display:flex;flex:1 1 240px;min-width:0;flex-wrap:wrap;gap:8px;align-items:center}
.sheet-title code{background:none;padding:0;font-weight:600;overflow-wrap:anywhere}
.sheet-btn{font:inherit;font-size:12.5px;font-weight:600;color:var(--green);background:var(--code);border:1px solid var(--line);border-radius:8px;padding:4px 10px;cursor:pointer;text-decoration:none;white-space:nowrap}
.sheet-btn:hover{border-color:var(--green)}
.sheet-body{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;padding:4px 16px 24px}
.sheet-inner{max-width:1020px;margin:0 auto}
.api-chip.in-sheet{outline:2px solid var(--green)}
.back-pill{position:fixed;left:18px;bottom:24px;z-index:44;font:inherit;font-size:13.5px;font-weight:700;color:#fff;background:var(--green);border:0;border-radius:999px;padding:9px 16px;cursor:pointer;box-shadow:0 4px 14px var(--shadow)}
:root[data-theme=dark] .back-pill{color:#101214}
body.ep-open .back-pill{bottom:calc(var(--sheet-h) + 16px)}
.dl-note{margin-left:8px;color:var(--muted);font-size:13px}
.facts .fact-wide{grid-column:1/-1}
.base-fields{display:flex;flex-wrap:wrap;gap:8px 18px;align-items:center;font-weight:500}
.base-fields label{display:flex;flex:1 1 280px;gap:8px;align-items:center;font-size:13px;color:var(--muted);white-space:nowrap}
.base-fields input{flex:1 1 auto;min-width:0;font:inherit;font-size:13px;padding:5px 10px;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:var(--ink)}
.base-fields input:focus{outline:2px solid var(--focus);outline-offset:1px}
.base-fields input.bad{border-color:var(--delete)}
.base-note{flex:1 1 100%;font-size:12px;color:var(--muted);font-weight:400}
.eid{background:var(--green-soft);color:var(--green);border-radius:6px;padding:0 8px;font:700 13px/1.7 system-ui,sans-serif}
.method{display:inline-block;font:700 11px/1.8 system-ui,sans-serif;color:#fff;border-radius:6px;padding:0 7px;letter-spacing:.02em}
.m-get{background:var(--get)}.m-post{background:var(--post)}.m-put{background:var(--put)}.m-delete{background:var(--delete)}
:root[data-theme=dark] .method{color:#101214}
.eid-link{text-decoration:none}.eid-link code{background:var(--green-soft);color:var(--green);font-weight:700}
.eid-link:hover code{outline:1px solid var(--green)}
p{margin:8px 0;max-width:900px}ul,ol{margin:8px 0;padding-left:24px}li{margin:2px 0}
.source-note{background:var(--warn-bg);border:1px solid var(--warn-line);border-radius:12px;padding:12px 16px;max-width:none;font-size:14px}
.rel{border-bottom:1px dotted var(--muted)}
hr{border:0;border-top:1px solid var(--line);margin:32px 0}
.table-wrap{overflow-x:auto;margin:12px 0;border:1px solid var(--line);border-radius:12px;background:var(--surface)}
table{border-collapse:collapse;width:100%;font-size:14px}
td:first-child,th:first-child{min-width:5.5em}
th,td{text-align:left;padding:8px 12px;border-bottom:1px solid var(--line);vertical-align:top}
th{background:var(--th);font-size:13px;color:var(--muted);white-space:nowrap}tr:last-child td{border-bottom:0}
.code-wrap{position:relative;margin:12px 0}
pre.code{background:var(--pre);color:#e6efe8;border-radius:12px;padding:14px 18px;overflow-x:auto;line-height:1.55;margin:0}
pre.code code{background:none;padding:0;color:inherit}
.copy{position:absolute;top:8px;right:8px;font:600 12px system-ui,sans-serif;background:rgba(255,255,255,.12);color:#e6efe8;border:1px solid rgba(255,255,255,.2);border-radius:8px;padding:2px 10px;cursor:pointer;opacity:0;transition:opacity .15s}
.code-wrap:hover .copy,.copy:focus-visible{opacity:1}
.index-tools{display:flex;flex-wrap:wrap;gap:10px;margin:8px 0}
.index-tools input{flex:1 1 260px;min-width:0;font:inherit;font-size:14px;color:var(--ink);background:var(--surface);border:1px solid var(--line);border-radius:999px;padding:7px 16px}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}
.chip{font:inherit;font-size:13px;color:var(--ink);background:var(--surface);border:1px solid var(--line);border-radius:999px;padding:4px 14px;cursor:pointer}
.chip:hover{border-color:var(--green)}.chip.on{background:var(--green);border-color:var(--green);color:#fff}
:root[data-theme=dark] .chip.on{color:#101214}
.shots{margin:8px 0 12px}.shots>h3{margin-top:24px}
.shot-pane{display:none;grid-template-columns:minmax(0,1.75fr) minmax(250px,1fr);gap:22px;align-items:start;background:var(--bg);border:1px solid var(--line);border-radius:16px;padding:16px;margin-top:6px}
.shot-pane.on{display:grid}
.shot{margin:0;position:sticky;top:12px}
.shot-frame{position:relative;border-radius:10px;overflow:hidden;border:1px solid var(--line);background:#fff;cursor:zoom-in;line-height:0}
.shot-frame img{display:block;width:100%;height:auto}
.hot{position:absolute;border:2px dashed var(--hot);border-radius:8px;pointer-events:none;transition:background .12s}
.hot i{position:absolute;left:3px;top:3px;display:grid;place-items:center;min-width:22px;height:22px;border-radius:50%;background:var(--hot);color:#fff;font:700 12px/1 system-ui,sans-serif;box-shadow:0 1px 3px rgba(0,0,0,.3)}
.hot.on{background:rgba(232,89,12,.14);border-style:solid}
.api-cards{display:grid;gap:10px}
.api-card{display:flex;gap:12px;align-items:flex-start;background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:10px 12px;line-height:1.55;font-size:14px}
.api-card.on{border-color:var(--hot)}
.api-card .no{flex:none;display:grid;place-items:center;width:24px;height:24px;border-radius:50%;background:var(--hot);color:#fff;font:700 12px/1 system-ui,sans-serif;margin-top:2px}
:root[data-theme=dark] .api-card .no,:root[data-theme=dark] .hot i{color:#101214}
.api-card.plain{display:block}
.api-chips{display:flex;flex-direction:column;gap:5px;margin-top:6px;align-items:flex-start}
.api-chip{display:inline-flex;gap:8px;align-items:center;max-width:100%;text-decoration:none;color:var(--ink);background:var(--code);border-radius:8px;padding:2px 8px 2px 4px;font-size:12.5px}
.api-chip:hover{outline:1px solid var(--green)}
.api-path{font-family:ui-monospace,'SF Mono',Menlo,monospace;overflow-wrap:break-word;word-break:normal;min-width:0}.api-id{color:var(--muted);font-weight:700;font-size:11px}
.lightbox{position:fixed;inset:0;z-index:50;background:rgba(10,14,12,.86);display:none;align-items:center;justify-content:center;padding:24px;cursor:zoom-out}
.lightbox.on{display:flex}.lightbox img{max-width:100%;max-height:100%;border-radius:10px;background:#fff}
button:focus-visible,a:focus-visible,input:focus-visible,summary:focus-visible{outline:3px solid var(--focus);outline-offset:2px}
.theme-toggle{position:fixed;right:18px;bottom:24px;z-index:40;width:40px;height:40px;border-radius:50%;border:1px solid var(--line);background:var(--surface);color:var(--ink);font-size:18px;cursor:pointer;box-shadow:0 2px 8px var(--shadow)}
.theme-toggle:hover{border-color:var(--green)}
.outline{position:fixed;right:20px;top:0;bottom:0;width:36px;z-index:46;display:flex;align-items:center;pointer-events:none}
.outline-rail{pointer-events:auto;display:flex;flex-direction:column;gap:8px;align-items:center;width:36px;padding:14px 0;border:1px solid var(--line);border-radius:18px;background:var(--surface);cursor:pointer;box-shadow:0 2px 10px var(--shadow)}
.outline-rail:hover{border-color:var(--green)}
.tick{display:block;width:14px;height:3px;border-radius:2px;background:var(--line);transition:width .15s,background .15s}
.tick.on{width:20px;background:var(--green)}
.outline-panel{position:absolute;right:50px;top:50%;display:flex;flex-direction:column;width:min(384px,calc(100vw - 112px));height:min(680px,calc(100vh - 96px));overflow:hidden;background:var(--surface);border:1px solid var(--line);border-radius:18px;box-shadow:0 16px 48px var(--shadow);opacity:0;pointer-events:none;transform:translate(10px,-50%);transition:opacity .15s,transform .15s}
.outline-panel::before{content:'';position:absolute;right:-16px;top:0;bottom:0;width:16px}
.outline.open .outline-panel{opacity:1;pointer-events:auto;transform:translate(0,-50%)}
.outline-head{display:flex;justify-content:space-between;align-items:baseline;padding:14px 18px 8px;font-size:13px;font-weight:700;color:var(--muted)}
.outline-pct{font-variant-numeric:tabular-nums;color:var(--green)}
.outline-bar{height:3px;margin:0 18px 6px;border-radius:2px;background:var(--line);overflow:hidden}
.outline-bar i{display:block;height:100%;width:0;background:var(--green);border-radius:2px;transition:width .12s}
.outline-scroll{position:relative;flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:4px 10px 14px;scrollbar-width:thin;scrollbar-color:var(--line) transparent;--fade-t:0px;--fade-b:0px;-webkit-mask-image:linear-gradient(to bottom,transparent 0,#000 var(--fade-t),#000 calc(100% - var(--fade-b)),transparent 100%);mask-image:linear-gradient(to bottom,transparent 0,#000 var(--fade-t),#000 calc(100% - var(--fade-b)),transparent 100%)}
.outline-scroll::-webkit-scrollbar{width:6px}.outline-scroll::-webkit-scrollbar-thumb{background:var(--line);border-radius:3px}
.outline ol,.outline ul{list-style:none;margin:0;padding:0}
.o-link{display:flex;gap:10px;align-items:center;text-decoration:none;color:var(--ink);padding:6px 10px;border-radius:10px;line-height:1.4}
.o-link:hover{background:var(--green-soft)}
.o-page{font-weight:600;font-size:14.5px}
.o-page.on{background:var(--green-soft);color:var(--green)}
.o-page.on .nav-no{background:var(--green);color:var(--surface)}
.outline .o-sub{display:none;margin:2px 0 8px 21px;padding-left:12px;border-left:2px solid var(--line)}.o-group.open .o-sub{display:block}
.o-sec{position:relative;font-size:13px;font-weight:400;color:var(--ink2);padding:3px 10px}.o-sec.on{color:var(--green);font-weight:600;background:var(--green-soft)}
.o-sec.on::before{content:'';position:absolute;left:-14px;top:3px;bottom:3px;width:2px;border-radius:2px;background:var(--green)}
.outline-foot{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:9px 14px;border-top:1px solid var(--line);font-size:12.5px;background:var(--surface)}
.outline-foot a,.outline-foot button{font:inherit;color:var(--green);background:none;border:0;padding:3px 6px;border-radius:8px;cursor:pointer;text-decoration:none}
.outline-foot a:hover,.outline-foot button:hover{background:var(--green-soft)}
.doc-foot{margin-top:56px;padding-top:16px;border-top:1px solid var(--line);color:var(--muted);font-size:13px;text-align:center}
@media (max-width:900px){.shot-pane.on{grid-template-columns:minmax(0,1fr)}.shot{position:static}.wrap{padding:0 64px 0 16px}h1{font-size:25px}:root{--sheet-h:min(55vh,520px)}.sheet{right:64px}}
@media print{body.ep-open{padding-bottom:0}.theme-toggle,.outline,.index-tools,.copy,.sheet,.back-pill,.copy-curl{display:none!important}.changelog{break-inside:avoid}.shot-pane{display:grid!important;break-inside:avoid}.chips{display:none}.wrap{padding:0}}
`

// MARK: - Client script (no template literals inside)
const script = `
(function () {
  var root = document.documentElement;
  var toggle = document.querySelector('.theme-toggle');
  function paintToggle() {
    var dark = root.dataset.theme === 'dark';
    toggle.textContent = dark ? '\\u2600' : '\\u263E';
    toggle.setAttribute('aria-label', dark ? 'สลับเป็นโหมดสว่าง' : 'สลับเป็นโหมดมืด');
  }
  toggle.addEventListener('click', function () {
    var next = root.dataset.theme === 'dark' ? 'light' : 'dark';
    root.dataset.theme = next;
    try { localStorage.setItem('contract-theme', next); } catch (e) {}
    paintToggle();
  });
  paintToggle();

  // curl copy and Postman collection download
  var exportData = JSON.parse(document.getElementById('export-data').textContent);
  function copyText(text, done, fail) {
    if (navigator.clipboard && window.isSecureContext) { navigator.clipboard.writeText(text).then(done, fail); return; }
    var area = document.createElement('textarea');
    area.value = text; area.setAttribute('readonly', ''); area.style.position = 'fixed'; area.style.opacity = '0';
    document.body.appendChild(area); area.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    area.remove();
    if (ok) done(); else fail();
  }
  var BASE_KEY = 'contract-base-urls';
  var baseInputs = {};
  exportData.services.forEach(function (s) { baseInputs[s.key] = document.getElementById('base-' + s.key); });
  var baseNote = document.getElementById('base-note');
  var baseNoteText = baseNote.textContent;
  var FORBIDDEN = String.fromCharCode(32, 34, 39, 36, 96, 92, 33, 10, 13, 9);
  function cleanBase(value) {
    var v = (value || '').trim();
    while (v.charAt(v.length - 1) === '/') v = v.slice(0, -1);
    if (!v) return '';
    for (var i = 0; i < v.length; i++) { if (FORBIDDEN.indexOf(v.charAt(i)) !== -1) return null; }
    try {
      var u = new URL(v);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
      if (!u.hostname || u.username || u.password || u.search || u.hash) return null;
    } catch (e) { return null; }
    return v;
  }
  function readBases() {
    var out = {}, bad = false;
    Object.keys(baseInputs).forEach(function (key) {
      var cleaned = cleanBase(baseInputs[key].value);
      baseInputs[key].classList.toggle('bad', cleaned === null);
      if (cleaned === null) bad = true;
      out[key] = cleaned || '';
    });
    baseNote.textContent = bad ? 'Base URL ต้องขึ้นต้นด้วย http:// หรือ https:// และห้ามมีช่องว่างหรืออักขระพิเศษ (ค่าที่ไม่ถูกต้องจะไม่ถูกใช้)' : baseNoteText;
    return out;
  }
  try {
    var saved = JSON.parse(localStorage.getItem(BASE_KEY) || '{}');
    Object.keys(baseInputs).forEach(function (key) { if (typeof saved[key] === 'string') baseInputs[key].value = saved[key]; });
  } catch (e) {}
  readBases();
  Object.keys(baseInputs).forEach(function (key) {
    baseInputs[key].addEventListener('input', function () {
      var bases = readBases();
      try { localStorage.setItem(BASE_KEY, JSON.stringify(bases)); } catch (e) {}
    });
  });
  function withBases(text) {
    var bases = readBases();
    var ordered = exportData.services.slice().sort(function (a, b) { return b.baseUrl.length - a.baseUrl.length; });
    var out = text;
    ordered.forEach(function (s, i) { out = out.split(s.baseUrl).join('@@BASE' + i + '@@'); });
    ordered.forEach(function (s, i) { out = out.split('@@BASE' + i + '@@').join(bases[s.key] || s.baseUrl); });
    return out;
  }
  function copyCurlFor(id, button) {
    var text = withBases(exportData.curl[id]);
    if (!button.getAttribute('data-label')) button.setAttribute('data-label', button.textContent);
    var label = button.getAttribute('data-label');
    copyText(text, function () {
      button.textContent = 'คัดลอกแล้ว'; setTimeout(function () { button.textContent = label; }, 1400);
    }, function () {
      button.textContent = 'คัดลอกไม่ได้'; setTimeout(function () { button.textContent = label; }, 1400);
    });
  }
  document.querySelectorAll('[data-copy-curl]').forEach(function (button) {
    button.addEventListener('click', function () { copyCurlFor(button.getAttribute('data-copy-curl'), button); });
  });
  var postman = document.getElementById('postman-download');
  if (postman) postman.addEventListener('click', function () {
    var collection = JSON.parse(JSON.stringify(exportData.postman));
    var bases = readBases();
    collection.variable.forEach(function (v) {
      exportData.services.forEach(function (s) { if (v.key === s.baseVariable && bases[s.key]) v.value = bases[s.key]; });
    });
    var blob = new Blob([JSON.stringify(collection, null, 2)], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = ${jsString(`${config.fileBase}.postman_collection.json`)};
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  });

  // Markdown download
  var dl = document.getElementById('md-download');
  if (dl) dl.addEventListener('click', function () {
    var src = document.getElementById('md-src').textContent;
    var blob = new Blob([src], { type: 'text/markdown;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = ${jsString(contractName)};
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  });

  // Endpoint index: search + method chips
  var input = document.getElementById('index-filter');
  var table = document.getElementById('endpoint-index');
  var method = '';
  function filterIndex() {
    if (!table) return;
    var q = input ? input.value.trim().toLowerCase() : '';
    table.querySelectorAll('tbody tr').forEach(function (row) {
      var okMethod = !method || row.getAttribute('data-method') === method;
      var okText = !q || row.textContent.toLowerCase().indexOf(q) >= 0;
      row.hidden = !(okMethod && okText);
    });
  }
  if (input) input.addEventListener('input', filterIndex);
  document.querySelectorAll('[data-method-chip]').forEach(function (chip) {
    chip.addEventListener('click', function () {
      method = chip.getAttribute('data-method-chip');
      document.querySelectorAll('[data-method-chip]').forEach(function (c) { c.classList.toggle('on', c === chip); });
      filterIndex();
    });
  });

  // Copy code (delegated, so code blocks cloned into the endpoint sheet work too)
  document.addEventListener('click', function (e) {
    var btn = e.target.closest ? e.target.closest('.copy') : null;
    if (!btn) return;
    var text = btn.parentElement.querySelector('code').textContent;
    (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () {
      btn.textContent = 'คัดลอกแล้ว'; setTimeout(function () { btn.textContent = 'คัดลอก'; }, 1400);
    }, function () { btn.textContent = 'คัดลอกไม่ได้'; setTimeout(function () { btn.textContent = 'คัดลอก'; }, 1400); });
  });

  // Screenshots: variant chips, hotspot <-> card highlight, lightbox
  document.querySelectorAll('.shots').forEach(function (box) {
    var chips = box.querySelectorAll('[data-shot]');
    var panes = box.querySelectorAll('.shot-pane');
    chips.forEach(function (chip) {
      chip.addEventListener('click', function () {
        chips.forEach(function (c) { c.classList.toggle('on', c === chip); });
        panes.forEach(function (p) { p.classList.toggle('on', p.getAttribute('data-pane') === chip.getAttribute('data-shot')); });
      });
    });
    panes.forEach(function (pane) {
      function mark(n, on) {
        pane.querySelectorAll('[data-n="' + n + '"]').forEach(function (el) { el.classList.toggle('on', on); });
      }
      pane.querySelectorAll('.api-card[data-n]').forEach(function (card) {
        var n = card.getAttribute('data-n');
        card.addEventListener('mouseenter', function () { mark(n, true); });
        card.addEventListener('mouseleave', function () { mark(n, false); });
      });
      var frame = pane.querySelector('.shot-frame');
      frame.addEventListener('mousemove', function (e) {
        var rect = frame.getBoundingClientRect();
        var px = (e.clientX - rect.left) / rect.width * 100, py = (e.clientY - rect.top) / rect.height * 100;
        var hit = null;
        pane.querySelectorAll('.hot').forEach(function (h) {
          var l = parseFloat(h.style.left), t = parseFloat(h.style.top), w = parseFloat(h.style.width), hh = parseFloat(h.style.height);
          var inside = px >= l && px <= l + w && py >= t && py <= t + hh;
          if (inside && (!hit || w * hh < hit.area)) hit = { n: h.getAttribute('data-n'), area: w * hh };
        });
        pane.querySelectorAll('[data-n]').forEach(function (el) { el.classList.toggle('on', !!hit && el.getAttribute('data-n') === hit.n); });
      });
      frame.addEventListener('mouseleave', function () { pane.querySelectorAll('[data-n].on').forEach(function (el) { el.classList.remove('on'); }); });
      frame.addEventListener('click', function () {
        var lb = document.getElementById('lightbox');
        lb.querySelector('img').src = frame.querySelector('img').src;
        lb.classList.add('on');
      });
    });
  });
  var lightbox = document.getElementById('lightbox');
  lightbox.addEventListener('click', function () { lightbox.classList.remove('on'); });

  // Endpoint sheet: chips and endpoint codes open the entry from Appendix B in a bottom sheet instead of jumping
  var sheet = document.getElementById('ep-sheet');
  var sheetTitle = document.getElementById('sheet-title');
  var sheetBody = document.getElementById('sheet-body');
  var sheetBack = document.getElementById('sheet-back');
  var sheetCurl = document.getElementById('sheet-curl');
  var sheetGoto = document.getElementById('sheet-goto');
  var endpointHeads = {};
  document.querySelectorAll('.endpoint-h').forEach(function (el) { endpointHeads[el.id] = el; });
  var sheetId = null, sheetStack = [], sheetOpener = null;
  function paintSheet(id) {
    var head = endpointHeads[id];
    sheetTitle.textContent = '';
    head.querySelectorAll('.eid, .method, code, .ep-status').forEach(function (part) { sheetTitle.appendChild(part.cloneNode(true)); });
    sheetBody.textContent = '';
    var inner = document.createElement('div');
    inner.className = 'sheet-inner';
    var node = head.nextElementSibling;
    while (node && !/^(H2|H3|H4|HR)$/.test(node.tagName)) { inner.appendChild(node.cloneNode(true)); node = node.nextElementSibling; }
    sheetBody.appendChild(inner);
    sheetBody.scrollTop = 0;
    sheetCurl.setAttribute('data-id', id.toUpperCase());
    sheetGoto.setAttribute('href', '#' + id);
    sheetBack.hidden = sheetStack.length === 0;
    document.querySelectorAll('.api-chip.in-sheet').forEach(function (el) { el.classList.remove('in-sheet'); });
    document.querySelectorAll('.api-chip[href="#' + id + '"]').forEach(function (el) { el.classList.add('in-sheet'); });
    sheetId = id;
  }
  function keepVisible(el) {
    var limit = window.innerHeight - sheet.offsetHeight - 12;
    var bottom = el.getBoundingClientRect().bottom;
    if (bottom > limit) window.scrollBy({ top: bottom - limit + 8, behavior: 'smooth' });
  }
  function openSheet(id, opener, fromSheet) {
    if (!endpointHeads[id]) return;
    if (fromSheet && sheetId && sheetId !== id) sheetStack.push(sheetId);
    if (!fromSheet) { sheetStack = []; sheetOpener = opener; }
    paintSheet(id);
    sheet.hidden = false;
    document.body.classList.add('ep-open');
    syncGrip();
    try { sheetGrip.focus({ preventScroll: true }); } catch (e) {}
    if (!fromSheet && opener) keepVisible(opener);
  }
  function closeSheet() {
    if (sheet.hidden) return;
    sheet.hidden = true;
    document.body.classList.remove('ep-open');
    document.querySelectorAll('.api-chip.in-sheet').forEach(function (el) { el.classList.remove('in-sheet'); });
    sheetId = null; sheetStack = [];
    if (sheetOpener && document.body.contains(sheetOpener)) { try { sheetOpener.focus({ preventScroll: true }); } catch (e) {} }
    sheetOpener = null;
  }
  sheetBack.addEventListener('click', function () {
    var previous = sheetStack.pop();
    if (previous) paintSheet(previous);
  });
  sheetCurl.addEventListener('click', function () { copyCurlFor(sheetCurl.getAttribute('data-id'), sheetCurl); });
  document.getElementById('sheet-close').addEventListener('click', closeSheet);
  var sheetGrip = document.getElementById('sheet-grip');
  var SHEET_KEY = 'contract-sheet-h';
  var SHEET_MIN = 140;
  function sheetMax() { return Math.floor(window.innerHeight * 0.85); }
  function clampSheet(px) { return Math.max(SHEET_MIN, Math.min(sheetMax(), Math.round(px))); }
  function syncGrip() {
    var h = Math.round(sheet.getBoundingClientRect().height);
    sheetGrip.setAttribute('aria-valuemin', String(SHEET_MIN));
    sheetGrip.setAttribute('aria-valuemax', String(sheetMax()));
    sheetGrip.setAttribute('aria-valuenow', String(h));
  }
  var wantedHeight = null;
  function setSheetHeight(px, persist) {
    wantedHeight = Math.round(px);
    var h = clampSheet(px);
    root.style.setProperty('--sheet-h', h + 'px');
    if (persist) { try { localStorage.setItem(SHEET_KEY, String(h)); } catch (e) {} }
    syncGrip();
  }
  function resetSheetHeight() {
    wantedHeight = null;
    root.style.removeProperty('--sheet-h');
    try { localStorage.removeItem(SHEET_KEY); } catch (e) {}
    syncGrip();
  }
  try {
    var savedHeight = parseInt(localStorage.getItem(SHEET_KEY) || '', 10);
    if (savedHeight >= SHEET_MIN) { wantedHeight = savedHeight; root.style.setProperty('--sheet-h', clampSheet(savedHeight) + 'px'); }
  } catch (e) {}
  sheetGrip.addEventListener('pointerdown', function (e) {
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    sheetGrip.setPointerCapture(e.pointerId);
    sheet.classList.add('resizing');
    setSheetHeight(window.innerHeight - e.clientY + 8, false);
  });
  sheetGrip.addEventListener('pointermove', function (e) {
    if (!sheet.classList.contains('resizing')) return;
    setSheetHeight(window.innerHeight - e.clientY + 8, false);
  });
  function endResize(e) {
    if (!sheet.classList.contains('resizing')) return;
    sheet.classList.remove('resizing');
    try { sheetGrip.releasePointerCapture(e.pointerId); } catch (err) {}
    setSheetHeight(sheet.getBoundingClientRect().height, true);
  }
  sheetGrip.addEventListener('pointerup', endResize);
  sheetGrip.addEventListener('pointercancel', endResize);
  sheetGrip.addEventListener('lostpointercapture', endResize);
  sheetGrip.addEventListener('dblclick', resetSheetHeight);
  sheetGrip.addEventListener('keydown', function (e) {
    var step = e.shiftKey ? 120 : 40;
    var h = sheet.getBoundingClientRect().height;
    if (e.key === 'ArrowUp') setSheetHeight(h + step, true);
    else if (e.key === 'ArrowDown') setSheetHeight(h - step, true);
    else if (e.key === 'Home') setSheetHeight(sheetMax(), true);
    else if (e.key === 'End') setSheetHeight(SHEET_MIN, true);
    else if (e.key === 'Enter') resetSheetHeight();
    else return;
    e.preventDefault();
  });
  window.addEventListener('resize', function () {
    if (wantedHeight !== null) root.style.setProperty('--sheet-h', clampSheet(wantedHeight) + 'px');
    syncGrip();
  });

  // Back-to-position pill: after a long jump through a link, one click returns to where the reader was
  var pill = document.getElementById('back-pill');
  var returnY = 0, leftOrigin = false;
  function hidePill() { pill.hidden = true; }
  function armPill(fromY) { returnY = fromY; leftOrigin = false; pill.hidden = false; }
  pill.addEventListener('click', function () {
    window.scrollTo({ top: returnY, behavior: 'smooth' });
    hidePill();
  });
  window.addEventListener('scroll', function () {
    if (pill.hidden) return;
    var distance = Math.abs(window.scrollY - returnY);
    if (!leftOrigin) { if (distance > 300) leftOrigin = true; return; }
    if (distance < 120) hidePill();
  }, { passive: true });

  document.addEventListener('click', function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var link = e.target.closest ? e.target.closest('a[href^="#"]') : null;
    if (!link) return;
    var id;
    try { id = decodeURIComponent(link.getAttribute('href').slice(1)); } catch (err) { return; }
    if (!id) return;
    var isEndpointLink = link.classList.contains('api-chip') || link.classList.contains('eid-link');
    if (isEndpointLink && endpointHeads[id]) {
      e.preventDefault();
      openSheet(id, link, sheet.contains(link));
      return;
    }
    var target = document.getElementById(id);
    if (!target) return;
    var far = Math.abs(target.getBoundingClientRect().top) > window.innerHeight * 0.8;
    if (link === sheetGoto) closeSheet();
    if (far) armPill(window.scrollY);
  });

  // Outline (right rail): open on hover/focus/click, scroll spy, URL hash follows the section being read
  var outline = document.querySelector('.outline');
  var rail = outline.querySelector('.outline-rail');
  var scroller = document.getElementById('outline-scroll');
  var closeTimer = null;
  function openOutline() {
    clearTimeout(closeTimer);
    var wasOpen = outline.classList.contains('open');
    outline.classList.add('open');
    rail.setAttribute('aria-expanded', 'true');
    if (!wasOpen) reveal(true);
  }
  function closeOutline(delay) { clearTimeout(closeTimer); closeTimer = setTimeout(function () { outline.classList.remove('open'); rail.setAttribute('aria-expanded', 'false'); }, delay); }
  outline.addEventListener('mouseenter', openOutline);
  outline.addEventListener('mouseleave', function () { closeOutline(220); });
  outline.addEventListener('focusin', function (e) { if (e.target !== rail) openOutline(); });
  rail.addEventListener('click', function () { outline.classList.contains('open') ? closeOutline(0) : openOutline(); });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (lightbox.classList.contains('on')) { lightbox.classList.remove('on'); return; }
    if (outline.classList.contains('open')) { closeOutline(0); return; }
    closeSheet();
  });
  document.addEventListener('click', function (e) { if (!outline.contains(e.target)) closeOutline(0); });
  outline.querySelectorAll('a').forEach(function (a) { a.addEventListener('click', function () { closeOutline(0); }); });

  var copyLink = document.getElementById('copy-link');
  copyLink.addEventListener('click', function () {
    (navigator.clipboard ? navigator.clipboard.writeText(location.href) : Promise.reject()).then(function () {
      copyLink.textContent = 'คัดลอกแล้ว'; setTimeout(function () { copyLink.textContent = 'คัดลอกลิงก์ส่วนนี้'; }, 1400);
    }, function () { copyLink.textContent = 'คัดลอกไม่ได้'; });
  });

  // Anchors in document order: outline pages + sub-sections, plus every endpoint heading (hash only)
  var anchors = [];
  outline.querySelectorAll('.o-group').forEach(function (g) {
    var page = g.querySelector('.o-page');
    anchors.push({ el: document.getElementById(page.getAttribute('data-target')), page: page, group: g, sec: null });
    g.querySelectorAll('.o-sec').forEach(function (s) {
      anchors.push({ el: document.getElementById(s.getAttribute('data-target')), page: page, group: g, sec: s });
    });
  });
  anchors = anchors.filter(function (a) { return a.el; });
  document.querySelectorAll('.endpoint-h').forEach(function (el) { anchors.push({ el: el, endpoint: true }); });
  anchors.sort(function (x, y) { return x.el.compareDocumentPosition(y.el) & 4 ? -1 : 1; });
  var last = null;
  anchors.forEach(function (a) {
    if (a.endpoint && last) { a.page = last.page; a.group = last.group; a.sec = last.sec; }
    else if (!a.endpoint) last = a;
  });
  anchors = anchors.filter(function (a) { return a.group; });

  var LINE = 120;
  var shown = null, hashTimer = null;
  function currentHashId() { try { return decodeURIComponent(location.hash.slice(1)); } catch (e) { return ''; } }
  function pick() {
    var cur = null, k;
    for (k = 0; k < anchors.length; k++) { if (anchors[k].el.getBoundingClientRect().top <= LINE) cur = anchors[k]; else break; }
    var want = currentHashId();
    if (want) {
      for (k = 0; k < anchors.length; k++) {
        if (anchors[k].el.id === want) {
          var t = anchors[k].el.getBoundingClientRect().top;
          if (t > -4 && t <= LINE + 20) return anchors[k];
          break;
        }
      }
    }
    return cur;
  }
  function reveal(force) {
    if (!shown || !shown.group) return;
    if (!force && outline.matches(':hover')) return;
    var g = shown.group, view = scroller.clientHeight, want = scroller.scrollTop;
    var gTop = g.offsetTop, gBot = gTop + g.offsetHeight;
    if (gTop < want + 6 || gBot > want + view - 6) want = gTop - 6;
    if (shown.sec) {
      var st = shown.sec.offsetTop, sb = st + shown.sec.offsetHeight;
      if (sb > want + view - 30) want = sb - view + 30;
      if (st < want + 6) want = st - 6;
    }
    scroller.scrollTop = Math.max(0, want);
  }
  function fades() {
    var max = scroller.scrollHeight - scroller.clientHeight;
    scroller.style.setProperty('--fade-t', scroller.scrollTop > 2 ? '22px' : '0px');
    scroller.style.setProperty('--fade-b', max - scroller.scrollTop > 2 ? '26px' : '0px');
  }
  scroller.addEventListener('scroll', fades, { passive: true });
  var pct = document.getElementById('outline-pct'), fill = document.getElementById('outline-fill');
  function syncHash(id) {
    clearTimeout(hashTimer);
    hashTimer = setTimeout(function () {
      if (currentHashId() === (id || '')) return;
      try { history.replaceState(history.state, '', location.pathname + location.search + (id ? '#' + encodeURIComponent(id) : '')); } catch (e) {}
    }, 160);
  }
  var ticking = false;
  function spy() {
    ticking = false;
    var cur = pick();
    var doc = document.documentElement, max = doc.scrollHeight - window.innerHeight;
    var p = max > 0 ? Math.min(100, Math.max(0, Math.round(window.scrollY / max * 100))) : 0;
    pct.textContent = p + '%'; fill.style.width = p + '%';
    syncHash(cur ? cur.el.id : '');
    if (cur === shown) return;
    shown = cur;
    outline.querySelectorAll('.on').forEach(function (el) { el.classList.remove('on'); });
    outline.querySelectorAll('.o-group.open').forEach(function (el) { el.classList.remove('open'); });
    if (!cur) return;
    cur.page.classList.add('on'); cur.group.classList.add('open');
    if (cur.sec) cur.sec.classList.add('on');
    var tick = outline.querySelector('[data-tick="' + cur.group.getAttribute('data-group') + '"]');
    if (tick) tick.classList.add('on');
    reveal(false);
    fades();
  }
  window.addEventListener('scroll', function () { if (!ticking) { ticking = true; requestAnimationFrame(spy); } }, { passive: true });
  window.addEventListener('resize', function () { fades(); });
  spy();
  fades();
})();
`

// MARK: - Document
const faviconTag = icon ? `<link rel="icon" type="image/png" href="${icon}">` : ''
const methodChips = ['', 'GET', 'POST', 'PUT', 'DELETE']
  .map((m) => `<button type="button" class="chip${m === '' ? ' on' : ''}" data-method-chip="${m}">${m || 'ทั้งหมด'}</button>`)
  .join('')
const body = html
  .join('\n')
  .replace(
    '<div class="table-wrap"><table id="endpoint-index">',
    `<div class="index-tools"><input id="index-filter" type="search" placeholder="ค้นหา endpoint, path หรือหน้า…" aria-label="ค้นหา endpoint"></div><div class="chips">${methodChips}</div><div class="table-wrap"><table id="endpoint-index">`,
  )

const output = `<!doctype html>
<html lang="th">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}${meta.version ? ` v${meta.version}` : ''}</title>
${faviconTag}
<script>try{var s=localStorage.getItem('contract-theme');document.documentElement.dataset.theme=(s?s==='dark':matchMedia('(prefers-color-scheme: dark)').matches)?'dark':'light'}catch(e){document.documentElement.dataset.theme='light'}</script>
<style>${css}</style>
</head>
<body>
<header class="top"><div class="wrap">
<div class="brand">${icon ? `<img src="${icon}" alt="" width="44" height="44">` : ''}<p class="eyebrow">${escapeHtml(config.name.toUpperCase())}</p></div>
<h1>${escapeHtml(title)}</h1>
${lead ? `<p class="lead">${inline(lead)}</p>` : ''}
<dl class="facts">
<div><dt>สถานะ</dt><dd><span class="status">ตรวจกับโค้ดและ Swagger แล้ว</span>${statusCounts.proposed + statusCounts.agreed ? `<span class="status-note">ยกเว้น endpoint ที่ยังไม่มีจริง ${statusCounts.proposed + statusCounts.agreed} รายการ</span>` : ''}</dd></div>
<div><dt>เวอร์ชัน</dt><dd><span class="ver">v${meta.version}</span></dd></div>
<div><dt>อัปเดตล่าสุด</dt><dd><time>${escapeHtml(meta.updated)}</time></dd></div>
${meta.commit ? `<div><dt>โค้ดอ้างอิง</dt><dd><code>${escapeHtml(meta.branch)} · ${meta.commit}${meta.pending ? ' + ยังไม่ commit' : ''}</code></dd></div>` : ''}
<div class="fact-wide"><dt>Base URL สำหรับ curl และ Postman collection</dt><dd class="base-fields">${baseFields}<span class="base-note" id="base-note">เว้นว่างไว้ = ใช้ host UAT ตามค่าที่แสดง; เก็บในเบราว์เซอร์เครื่องนี้เท่านั้น ไม่เก็บ token</span></dd></div>
<div><dt>ทดสอบยิง API</dt><dd><button type="button" class="dl" id="postman-download">ดาวน์โหลด Postman collection</button><span class="dl-note">Bruno นำเข้าไฟล์เดียวกันได้</span></dd></div>
<div><dt>สำหรับ AI agent</dt><dd><button type="button" class="dl" id="md-download">ดาวน์โหลด ${escapeHtml(contractName)}</button></dd></div>
</dl>
${changelogHtml}
<nav class="pages" aria-label="หน้าจอ">${nav}</nav>
<div class="stats"><div><strong>${stats.pages}</strong><span>หน้าจอ</span></div><div><strong>${stats.endpoints}</strong><span>endpoint</span></div><div><strong>${stats.screens}</strong><span>ภาพหน้าจอ</span></div></div>
</div></header>
<main><div class="wrap">
${body}
<p class="doc-foot">สร้างจาก ${escapeHtml(config.paths.contract)} ด้วย ${escapeHtml(scriptPath)} · อัปเดตล่าสุด ${escapeHtml(meta.updated)}</p>
</div></main>
<aside class="outline" aria-label="สารบัญ">
<button class="outline-rail" type="button" aria-expanded="false" aria-controls="outline-panel" aria-label="สารบัญ">${ticks}</button>
<nav class="outline-panel" id="outline-panel" aria-label="สารบัญ"><div class="outline-head"><span>สารบัญ</span><span class="outline-pct" id="outline-pct" aria-hidden="true">0%</span></div><div class="outline-bar" aria-hidden="true"><i id="outline-fill"></i></div><div class="outline-scroll" id="outline-scroll"><ol>${outlineItems}</ol></div><div class="outline-foot"><a href="#top">↑ ขึ้นบนสุด</a><button type="button" id="copy-link">คัดลอกลิงก์ส่วนนี้</button></div></nav>
</aside>
<section class="sheet" id="ep-sheet" aria-label="รายละเอียด endpoint" hidden>
<div class="sheet-grip" id="sheet-grip" role="separator" aria-orientation="horizontal" tabindex="0" aria-label="ลากเพื่อปรับความสูง (ดับเบิลคลิกเพื่อคืนค่าเริ่มต้น)" title="ลากเพื่อปรับความสูง · ดับเบิลคลิกเพื่อคืนค่าเริ่มต้น"></div>
<div class="sheet-head"><button type="button" class="sheet-btn" id="sheet-back" hidden>‹ ก่อนหน้า</button><span class="sheet-title" id="sheet-title"></span><button type="button" class="sheet-btn" id="sheet-curl">คัดลอก curl</button><a class="sheet-btn" id="sheet-goto" href="#">ไปที่ตำแหน่งในเอกสาร</a><button type="button" class="sheet-btn" id="sheet-close" aria-label="ปิดรายละเอียด">✕</button></div>
<div class="sheet-body" id="sheet-body"></div>
</section>
<button type="button" class="back-pill" id="back-pill" hidden>↩ กลับที่เดิม</button>
<div class="lightbox" id="lightbox" role="dialog" aria-label="ภาพขยาย"><img alt=""></div>
<button class="theme-toggle" type="button"></button>
<script type="application/json" id="export-data">${exportJson}</script>
<script type="text/plain" id="md-src">${mdForDownload}</script>
<script>${script}</script>
</body>
</html>
`

writeFileSync(fromRoot(config.paths.html), output)
console.log(
  `${config.paths.html}: ${stats.pages} pages, ${stats.endpoints} endpoints${statusCounts.proposed + statusCounts.agreed ? ` (${statusCounts.agreed} agreed, ${statusCounts.proposed} proposed)` : ''}, ${stats.screens} screens, ${changelog.length} releases, ${(output.length / 1024).toFixed(0)} KB`,
)

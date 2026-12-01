// usage: node docs/tools/capture-screens/capture.mjs [id ...]   (no ids = all screens)
// Needs: mock-server.mjs running, the app dev server pointed at it, and Google Chrome (CHROME_BIN to override).
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { config, fromRoot } from '../contract-config.mjs'
import { launch } from './cdp.mjs'
import { SCREENS } from './screens.config.mjs'

const TMP = `${tmpdir()}/${config.fileBase}-capture`
const OUT = process.env.OUT_DIR || fromRoot(config.paths.screens)
const BASE = process.env.APP_URL || config.capture.appUrl
mkdirSync(TMP, { recursive: true })
mkdirSync(OUT, { recursive: true })

const LOC = `window.__loc = (spec) => {
  spec = typeof spec === 'string' ? { text: spec } : spec
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 2 && r.height > 2 }
  const has = (e) => (spec.exact ? e.textContent.trim() === spec.text : e.textContent.includes(spec.text))
  let els
  if (spec.sel) {
    els = [...document.querySelectorAll(spec.sel)]
    if (spec.text) els = els.filter(has)
  } else {
    els = [...document.querySelectorAll('body *')].filter((e) => vis(e) && has(e))
    els = els.filter((e) => ![...e.children].some((c) => vis(c) && has(c)))
  }
  els = els.filter(vis)
  const idx = spec.nth ?? 0
  let el = els[idx < 0 ? els.length + idx : idx]
  if (!el) return null
  if (spec.closest) el = el.closest(spec.closest) || el
  for (let i = 0; i < (spec.up || 0); i++) el = el.parentElement || el
  window.__lastEl = el
  const r = el.getBoundingClientRect()
  return { x: r.x, y: r.y, w: r.width, h: r.height }
}`

const manifestPath = `${OUT}/manifest.json`
const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : {}
const only = process.argv.slice(2)
const c = await launch(`${TMP}/chrome-profile`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const MAX_HEIGHT = 3600

// Grows the viewport to the page content so below-the-fold sections are visible.
// Skipped when a dialog/menu is open (an overlay centred in a tall viewport looks wrong) or fit:false.
async function fitHeight(screen, current) {
  if (screen.fit === false) return current
  if (await c.eval(`!!document.querySelector('.v-overlay--active .v-card, .v-overlay--active .v-list')`)) return current
  let height = current
  const measure = () => c.eval(`(document.querySelector('main.v-main') || document.documentElement).scrollHeight`)
  for (let pass = 0; pass < 3; pass++) {
    const first = await measure()
    await sleep(700)
    const content = Math.max(first, await measure())
    const target = Math.min(MAX_HEIGHT, Math.max(screen.height || 900, content))
    if (Math.abs(target - height) < 4) break
    height = target
    await c.setup({ width: 1440, height })
    await sleep(1400)
  }
  return height
}

async function step(s) {
  const [kind, a, b] = s
  if (kind === 'wait') return sleep(a)
  if (kind === 'eval') return c.eval(a)
  if (kind === 'click') {
    const r = await c.eval(`(${LOC.replace('window.__loc = ', '')})(${JSON.stringify(a)}) && (window.__lastEl.click(), true)`)
    if (!r) throw new Error(`click target not found: ${JSON.stringify(a)}`)
    return sleep(b ?? 900)
  }
  if (kind === 'mouse') {
    // full mousedown/mouseup/click sequence for widgets that open on mousedown (v-select, v-autocomplete)
    const r = await c.eval(`(${LOC.replace('window.__loc = ', '')})(${JSON.stringify(a)}) && (['mousedown', 'mouseup', 'click'].forEach((t) => window.__lastEl.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window }))), true)`)
    if (!r) throw new Error(`mouse target not found: ${JSON.stringify(a)}`)
    return sleep(b ?? 900)
  }
  if (kind === 'scroll') return c.eval(`window.scrollTo(0, ${a}); document.querySelectorAll('.v-main, main').forEach(m => m.scrollTop = ${a})`).then(() => sleep(400))
  if (kind === 'type') {
    const r = await c.eval(`(() => { const el = document.querySelector(${JSON.stringify(a)}); if (!el) return false; el.focus(); el.value = ${JSON.stringify(b)}; el.dispatchEvent(new Event('input', { bubbles: true })); return true })()`)
    if (!r) throw new Error(`type target not found: ${a}`)
    return sleep(700)
  }
  throw new Error(`unknown step ${kind}`)
}

try {
  for (const screen of SCREENS) {
    if (only.length && !only.includes(screen.id)) continue
    let height = screen.height || 900
    await c.setup({ width: 1440, height })
    await c.send('Network.enable')
    if (screen.auth !== false) await c.seedAuth('127.0.0.1', screen.role ? `${config.capture.tokenPrefix}-${screen.role}` : config.capture.tokenPrefix, config.capture.localStorage)
    await c.goto(`${BASE}${screen.path}`, screen.settle || 3500)
    await c.eval(LOC)
    for (const s of screen.steps || []) await step(s)
    height = await fitHeight(screen, height)
    const markers = []
    for (const [i, m] of (screen.markers || []).entries()) {
      const rect = await c.eval(`window.__loc(${JSON.stringify(m.at)})`)
      if (!rect) {
        console.warn(`  ! ${screen.id}: marker ${i + 1} not found`, JSON.stringify(m.at))
        continue
      }
      markers.push({ n: markers.length + 1, rect, title: m.title, apis: m.apis || [], note: m.note || '' })
    }
    const file = `${screen.id}.webp`
    await c.shot(`${OUT}/${file}`, { format: 'webp', quality: 78 })
    await c.eval(`(${JSON.stringify(markers.map((m) => ({ n: m.n, ...m.rect })))}).forEach((m) => { const d = document.createElement('div'); d.className = '__dbg'; d.style.cssText = 'position:fixed;z-index:99999;border:2px solid #e8590c;background:rgba(232,89,12,.08);left:' + m.x + 'px;top:' + m.y + 'px;width:' + m.w + 'px;height:' + m.h + 'px;pointer-events:none'; d.innerHTML = '<b style="position:absolute;left:-2px;top:-2px;background:#e8590c;color:#fff;font:700 12px system-ui;padding:1px 6px">' + m.n + '</b>'; document.body.appendChild(d) })`)
    if (process.env.DEBUG_MARKERS) await c.shot(`${TMP}/${screen.id}.debug.png`, { format: 'png' })
    manifest[screen.id] = {
      id: screen.id,
      page: screen.page,
      label: screen.label,
      title: screen.title || '',
      summary: screen.summary || '',
      file,
      w: 1440,
      h: height,
      markers,
    }
    console.log('ok', screen.id, await c.eval('location.pathname'), `markers ${markers.length}/${(screen.markers || []).length}`)
  }
} finally {
  // keep manifest in config order
  const ordered = {}
  for (const s of SCREENS) if (manifest[s.id]) ordered[s.id] = manifest[s.id]
  writeFileSync(manifestPath, JSON.stringify(ordered, null, 2))
  c.close()
}

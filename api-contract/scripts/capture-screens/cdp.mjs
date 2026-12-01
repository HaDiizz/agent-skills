// Minimal Chrome DevTools Protocol client (Node 22+ global WebSocket).
import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'

const CHROME = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export async function launch(profileDir, port = 9333) {
  const proc = spawn(
    CHROME,
    ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`, '--hide-scrollbars', '--no-first-run', '--force-color-profile=srgb', 'about:blank'],
    { stdio: 'ignore' },
  )
  for (let i = 0; i < 40; i++) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json()
      const page = targets.find((t) => t.type === 'page')
      if (page) return connect(page.webSocketDebuggerUrl, proc)
    } catch {
      /* retry */
    }
    await sleep(250)
  }
  throw new Error('chrome did not start')
}

function connect(url, proc) {
  const ws = new WebSocket(url)
  let id = 0
  const pending = new Map()
  const ready = new Promise((r) => ws.addEventListener('open', r))
  ws.addEventListener('message', (e) => {
    const msg = JSON.parse(e.data)
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result)
    }
  })
  const send = async (method, params = {}) => {
    await ready
    return new Promise((resolve, reject) => {
      const n = ++id
      pending.set(n, { resolve, reject })
      ws.send(JSON.stringify({ id: n, method, params }))
    })
  }
  const api = {
    send,
    async setup({ width = 1440, height = 900, dark = false } = {}) {
      await send('Page.enable')
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] })
    },
    async seedAuth(host = '127.0.0.1', token = 'demo-token', storage = {}) {
      for (const name of ['access_token', 'refresh_token']) {
        await send('Network.setCookie', { name, value: token, domain: host, path: '/' })
      }
      const seeds = Object.entries(storage).map(([key, value]) => `localStorage.setItem(${JSON.stringify(key)},${JSON.stringify(String(value))})`)
      if (seeds.length) await send('Page.addScriptToEvaluateOnNewDocument', { source: seeds.join(';') })
    },
    async goto(url, settle = 1800) {
      await send('Page.navigate', { url })
      await sleep(settle)
    },
    async eval(expression) {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval error')
      return r.result.value
    },
    async shot(file, { format = 'webp', quality = 80, clip } = {}) {
      const r = await send('Page.captureScreenshot', { format, quality, ...(clip ? { clip: { ...clip, scale: 1 } } : {}) })
      writeFileSync(file, Buffer.from(r.data, 'base64'))
    },
    sleep,
    close() {
      ws.close()
      proc.kill()
    },
  }
  return api
}

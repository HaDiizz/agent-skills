import { createReadStream, existsSync, realpathSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, resolve, sep } from 'node:path'
import { pmExecArgs, readTextSafe } from './shared.mjs'
import { isNodePackageManager } from './stacks.mjs'

// MARK: - Constants

export const PREVIEW_HOST = '127.0.0.1'
export const PREVIEW_PORT = 4173
const BASE_CONFIG_FILES = ['vite.config.js', 'vite.config.mjs', 'vite.config.ts', 'vite.config.mts', 'next.config.js', 'next.config.mjs', 'next.config.ts', 'nuxt.config.ts', 'nuxt.config.js', 'svelte.config.js', 'angular.json']
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm',
}

// MARK: - Base Path

export function normalizeBasePath(rawBase) {
  const cleaned = String(rawBase || '')
    .trim()
    .replace(/^\/+|\/+$/g, '')
  return cleaned ? `/${cleaned}/` : '/'
}

// vite `base`, Next `basePath`, Nuxt `app.baseURL`, SvelteKit `paths.base`, Angular `baseHref`.
export function detectBasePath(rootDir, distRelDir, config) {
  if (config.checks?.pentest?.basePath) return normalizeBasePath(config.checks.pentest.basePath)
  if (process.env.VITE_APP_BASE_URL) return normalizeBasePath(process.env.VITE_APP_BASE_URL)

  for (const cfgFile of BASE_CONFIG_FILES) {
    const content = readTextSafe(join(rootDir, cfgFile))
    if (!content) continue
    const match = content.match(/["']?\b(?:base|basePath|baseURL|baseHref)["']?\s*:\s*['"]([^'"]+)['"]/)
    if (match?.[1] && match[1].startsWith('/')) return normalizeBasePath(match[1])
  }

  const html = distRelDir ? readTextSafe(join(rootDir, distRelDir, 'index.html')) : null
  // Flutter web and other SPAs declare the base in <base href="/app/">.
  const baseTag = html?.match(/<base\s+href=["'](\/[^"']*)["']/i) || readTextSafe(join(rootDir, 'web', 'index.html'))?.match(/<base\s+href=["'](\/[^"'$]*)["']/i)
  if (baseTag?.[1]) return normalizeBasePath(baseTag[1])
  const assetMatch = html?.match(/(?:src|href)=["'](\/[a-zA-Z0-9_-]+\/)(?:assets|_next|_nuxt)\//)
  if (assetMatch?.[1]) return normalizeBasePath(assetMatch[1])
  return '/'
}

// MARK: - Preview Resolution

// How to serve the app locally for the DAST scan. Backend stacks (PHP, Go, Python, Ruby, Java, Rust, plain
// Node servers) are never previewed automatically: an asset server would be the wrong target.
export function resolvePreviewSpec(config) {
  const custom = config.checks?.pentest?.previewCmd
  if (custom?.cmd) return { kind: 'command', cmd: custom.cmd, args: custom.args || [], env: custom.env || {} }

  const stack = config.stack || {}
  const preview = stack.preview
  const pm = config.packageManager
  const port = String(PREVIEW_PORT)
  if (!preview) {
    return {
      kind: 'none',
      reason:
        `Cannot start a ${stack.label || 'project'} app automatically. Start it yourself, then run with ` +
        'PENTEST_TARGET_URL=http://localhost:<port>, or set checks.pentest.previewCmd in report.config.mjs.',
    }
  }
  if (preview.kind === 'static') return { kind: 'static', dir: preview.dir }
  if (!isNodePackageManager(pm)) return { kind: 'none', reason: 'A Node package manager is required to start the preview server.' }
  if (preview.kind === 'vite') {
    return { kind: 'command', cmd: pm, args: pmExecArgs(pm, ['vite', 'preview', '--host', PREVIEW_HOST, '--port', port, '--strictPort']), env: {} }
  }
  if (preview.kind === 'next') {
    return { kind: 'command', cmd: pm, args: pmExecArgs(pm, ['next', 'start', '-H', PREVIEW_HOST, '-p', port]), env: {} }
  }
  if (preview.kind === 'nuxt') {
    return {
      kind: 'command',
      cmd: process.execPath,
      args: ['.output/server/index.mjs'],
      env: { HOST: PREVIEW_HOST, PORT: port, NITRO_HOST: PREVIEW_HOST, NITRO_PORT: port },
    }
  }
  return { kind: 'none', reason: `Unknown preview kind "${preview.kind}"` }
}

// The folder whose existence means the app was built and can be previewed.
export function previewBuildDir(config) {
  const spec = config.stack?.preview
  if (spec?.kind === 'static') return spec.dir
  if (spec?.kind === 'next') return '.next'
  if (spec?.kind === 'nuxt') return '.output'
  return config.checks?.bundle?.distDir || 'dist'
}

// MARK: - Static Server

// Minimal single-page-app server for a built folder, bound to loopback. Unknown paths without an extension
// fall back to index.html; nothing outside the folder is ever served.
export function startStaticServer({ root, basePath = '/', host = PREVIEW_HOST, port = PREVIEW_PORT }) {
  const realRoot = realpathSync(resolve(root))
  const base = normalizeBasePath(basePath)

  const resolveInside = (relPath) => {
    const candidate = resolve(realRoot, `.${sep}${relPath}`)
    if (!existsSync(candidate)) return null
    const real = realpathSync(candidate)
    if (real !== realRoot && !real.startsWith(realRoot + sep)) return null
    const stat = statSync(real)
    if (stat.isDirectory()) {
      const index = join(real, 'index.html')
      return existsSync(index) ? index : null
    }
    return stat.isFile() ? real : null
  }

  const server = createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end()
      return
    }
    let pathname
    try {
      pathname = decodeURIComponent(new URL(req.url || '/', 'http://localhost').pathname)
    } catch {
      res.writeHead(400).end()
      return
    }
    if (pathname.includes('\0')) {
      res.writeHead(400).end()
      return
    }
    if (!pathname.startsWith(base) && `${pathname}/` !== base) {
      res.writeHead(404).end()
      return
    }
    const relPath = pathname.slice(base.length - 1).replace(/^\/+/, '')
    let file = resolveInside(relPath)
    if (!file && !extname(relPath)) file = resolveInside('index.html')
    if (!file) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found')
      return
    }
    res.writeHead(200, { 'Content-Type': MIME_TYPES[extname(file).toLowerCase()] || 'application/octet-stream' })
    if (req.method === 'HEAD') res.end()
    else createReadStream(file).on('error', () => res.destroy()).pipe(res)
  })

  return new Promise((resolvePromise, reject) => {
    server.once('error', reject)
    server.listen(port, host, () => resolvePromise(server))
  })
}

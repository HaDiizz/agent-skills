import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, realpathSync, statSync, unlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

// MARK: - Constants

// Scanner images are pinned by digest (checked 2026-12-02). Refresh deliberately with:
//   docker buildx imagetools inspect <image:tag>
// Prefer a release that has been out for a while over one published the same day.
export const TRIVY_IMAGE =
  'aquasec/trivy@sha256:8f6bb947dbc528902e11f2f5be52f7b519f6a39d5d148f41166f2040499768fb' // 0.76.2
export const TRIVY_CACHE_VOLUME = 'project-report-trivy-cache'
export const SONARQUBE_IMAGE =
  'sonarqube@sha256:f5be5543cbce13bce24f394c7c2b226bc400d99d834d10cd9a714a32721318e2' // sonarqube:community
export const SONAR_SCANNER_IMAGE =
  'sonarsource/sonar-scanner-cli@sha256:8bb84373f00346f9a579adb7ccb2999f8cd050ab7167fa9ae08a16069de03c84' // 12.5 (linux/amd64 only)
export const ZAP_IMAGE =
  'ghcr.io/zaproxy/zaproxy@sha256:d0fa70b1d435b883ed66ab97f8b50a5406dc75e9fbaeef80a8884293c8f9437c' // :stable
const DEFAULT_IGNORE_DIRS = new Set(['node_modules', '.git', 'dist', '.next', 'coverage', 'reports'])

const WIN_SHIM_BINS = new Set(['npm', 'pnpm', 'yarn', 'bun', 'npx'])
const REPORT_ENTRY_MAP = {
  report: 'scripts/report/index.mjs',
  'report:sonar': 'scripts/report/sonar-local.mjs',
  'report:pentest': 'scripts/report/pentest-baseline.mjs',
}

// MARK: - Secrets & Env Hygiene

const SECRET_ENV_KEYS = ['SONAR_TOKEN', 'SONAR_LOGIN', 'SONAR_PASSWORD']
// Test, lint and build output is stored in a report that gets shared, so well-known credential shapes are
// removed from it as well as the SonarQube ones.
const SECRET_PATTERNS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[REDACTED PRIVATE KEY]'],
  [/\bsq[a-z]_[A-Za-z0-9]{20,}\b/g, '[REDACTED]'],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/g, '[REDACTED]'],
  [/\bglpat-[A-Za-z0-9_-]{20,}/g, '[REDACTED]'],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, '[REDACTED]'],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, '[REDACTED]'],
  [/\bAIza[0-9A-Za-z_-]{35}\b/g, '[REDACTED]'],
  [/\bnpm_[A-Za-z0-9]{36}\b/g, '[REDACTED]'],
  [/\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{32,}/g, '[REDACTED]'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '[REDACTED JWT]'],
  [/\b([A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|PRIVATE_KEY|ACCESS_KEY)[A-Z0-9_]*)=(?!\[REDACTED)[^\s'"]+/g, '$1=[REDACTED]'],
  [/(\bAuthorization:\s*(?:Bearer|Basic|token)\s+)[^\s'"]+/gi, '$1[REDACTED]'],
  [/(:\/\/)[^\s/@]+@/g, '$1[REDACTED]@'],
]

// Child processes (lint, test, build, package managers) must never inherit the SonarQube credentials.
// Callers that really need them (scanner container, report refresh) pass them through `env` explicitly.
export function scrubbedEnv(base = process.env) {
  const out = { ...base }
  for (const key of SECRET_ENV_KEYS) delete out[key]
  return out
}

export function redactSecrets(text) {
  let out = String(text ?? '')
  for (const key of SECRET_ENV_KEYS) {
    const value = process.env[key]
    if (value && value.length >= 8) out = out.split(value).join('[REDACTED]')
  }
  for (const [pattern, replacement] of SECRET_PATTERNS) out = out.replace(pattern, replacement)
  return out
}

// Values a generated report must not carry when it is shared: credentials, and the absolute project and
// home paths that name the local user. Applied to every string of the report object before it is written.
export function sanitizeReportStrings(value, { rootDir = '', home = homedir() } = {}) {
  const replacements = []
  if (rootDir && rootDir.length > 1) replacements.push([rootDir, '.'])
  if (home && home.length > 1) replacements.push([home, '~'])
  const clean = (text) => {
    let out = redactSecrets(text)
    for (const [from, to] of replacements) out = out.split(from).join(to)
    return out
  }
  const walk = (node) => {
    if (typeof node === 'string') return clean(node)
    if (Array.isArray(node)) return node.map(walk)
    if (node && typeof node === 'object') {
      const out = {}
      for (const [key, val] of Object.entries(node)) out[key] = walk(val)
      return out
    }
    return node
  }
  return walk(value)
}

export function isLoopbackHost(hostname) {
  const host = String(hostname || '')
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
  return host === 'localhost' || host.endsWith('.localhost') || host === '::1' || /^127(?:\.\d{1,3}){3}$/.test(host)
}

// Returns null for anything that is not a plain http(s) URL. Credentials, query and fragment are removed.
export function sanitizeServerUrl(raw) {
  const text = String(raw ?? '').trim()
  if (!text) return null
  let parsed
  try {
    parsed = new URL(text)
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
  const hadCredentials = Boolean(parsed.username || parsed.password)
  parsed.username = ''
  parsed.password = ''
  const href = parsed.toString()
  parsed.search = ''
  parsed.hash = ''
  return {
    url: parsed.toString().replace(/\/+$/, ''),
    href,
    host: parsed.hostname,
    port: parsed.port,
    protocol: parsed.protocol,
    hadCredentials,
    loopback: isLoopbackHost(parsed.hostname),
  }
}

export function parseHostList(raw) {
  return String(raw || '')
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean)
}

// A SonarQube token may only be sent to a host the user chose: loopback, a host given through the real
// environment or ~/.config/project-report, a host listed in SONAR_TRUSTED_HOSTS, or a host that arrived in the
// same repo env file as the token. A host that only a committed repo file names (sonar-project.properties,
// report.config.mjs, another .env.sonar*) never receives a token that came from somewhere else.
export function evaluateSonarTrust({ host, hostOrigin, tokenOrigin, trustedHosts = [] }) {
  if (host.loopback) return { allowed: true, reason: '' }
  if (hostOrigin?.trust === 'env' || hostOrigin?.trust === 'home') return { allowed: true, reason: '' }
  if (trustedHosts.includes(host.host.toLowerCase())) return { allowed: true, reason: '' }
  if (hostOrigin && tokenOrigin && hostOrigin.source === tokenOrigin.source) return { allowed: true, reason: '' }
  return {
    allowed: false,
    reason:
      `Refusing to send SONAR_TOKEN to ${host.host} (host comes from ${hostOrigin?.source || 'repository files'}, token from ${tokenOrigin?.source || 'elsewhere'}). ` +
      `If you trust this server, set SONAR_HOST_URL in your shell or in ~/.config/project-report/sonar.env, or add "${host.host}" to SONAR_TRUSTED_HOSTS there.`,
  }
}

// Command that recreates a SonarQube container bound to loopback while reusing the volumes that hold its data.
// Returns null when no data volume can be identified (data inside the container layer would be lost on removal).
export function buildSonarRecreateCommand({ name, image, mounts = [], hostPort, internalPort = 9000 }) {
  const quote = (value) => (/^[\w./:@-]+$/.test(value) ? value : `'${value.replace(/'/g, "'\\''")}'`)
  const dataMounts = mounts.filter(
    (m) => /^\/opt\/sonarqube\/(?:data|extensions|logs)$/.test(m.Destination || '') && (m.Type === 'volume' ? m.Name : m.Source),
  )
  if (!dataMounts.some((m) => m.Destination === '/opt/sonarqube/data')) return null
  const volumeArgs = dataMounts.flatMap((m) => ['-v', quote(`${m.Type === 'volume' ? m.Name : m.Source}:${m.Destination}`)])
  return [
    `docker stop ${quote(name)} && docker rm ${quote(name)}`,
    `&& docker run -d --name ${quote(name)} -p 127.0.0.1:${hostPort}:${internalPort}`,
    ...volumeArgs,
    quote(image),
  ].join(' ')
}

// MARK: - Process & Network Helpers

// On POSIX each command runs in its own process group, so a timeout or Ctrl+C also stops what it started
// (vitest workers, a dev server under pnpm), not only the package manager in front of them.
const USE_PROCESS_GROUPS = process.platform !== 'win32'

function killProcessTree(child) {
  if (!child?.pid) return
  try {
    if (USE_PROCESS_GROUPS) process.kill(-child.pid, 'SIGKILL')
    else child.kill('SIGKILL')
  } catch {
    try {
      child.kill('SIGKILL')
    } catch {
      return
    }
  }
}

export function execCmd(cmd, args, { cwd, timeoutMs = 180_000, env } = {}) {
  const started = Date.now()
  return new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let settled = false
    let child
    let unregister = () => {}

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true
        killProcessTree(child)
        unregister()
        resolve({
          exitCode: 124,
          stdout,
          stderr: `${stderr}\nCommand timed out after ${timeoutMs}ms`,
          durationMs: Date.now() - started,
        })
      }
    }, timeoutMs)

    try {
      child = spawn(cmd, args, {
        cwd,
        env: { ...scrubbedEnv(), FORCE_COLOR: '0', NO_COLOR: '1', ...env },
        stdio: ['ignore', 'pipe', 'pipe'],
        shell: process.platform === 'win32' && WIN_SHIM_BINS.has(cmd),
        detached: USE_PROCESS_GROUPS,
      })
      unregister = registerCleanup(() => killProcessTree(child))
    } catch (err) {
      settled = true
      clearTimeout(timer)
      resolve({
        exitCode: 127,
        stdout: '',
        stderr: err?.message || String(err),
        durationMs: Date.now() - started,
      })
      return
    }

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString()
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString()
    })
    child.on('error', (err) => {
      unregister()
      if (!settled) {
        settled = true
        clearTimeout(timer)
        resolve({ exitCode: 127, stdout, stderr: err.message, durationMs: Date.now() - started })
      }
    })
    child.on('close', (code) => {
      unregister()
      if (!settled) {
        settled = true
        clearTimeout(timer)
        resolve({ exitCode: code ?? 1, stdout, stderr, durationMs: Date.now() - started })
      }
    })
  })
}

export async function whichTool(name) {
  const lookupBin = process.platform === 'win32' ? 'where' : 'which'
  const res = await execCmd(lookupBin, [name], { timeoutMs: 5000 })
  if (res.exitCode !== 0) return null
  const first = res.stdout.trim().split(/\r?\n/).map((s) => s.trim()).find(Boolean)
  return first || null
}

export function pmRunScriptCmd(pm, scriptName = 'report') {
  if (pm === 'pnpm' || pm === 'npm' || pm === 'bun') return `${pm} run ${scriptName}`
  if (pm === 'yarn') return `yarn ${scriptName}`
  return `node ${REPORT_ENTRY_MAP[scriptName] || REPORT_ENTRY_MAP.report}`
}

export async function getTrackedFiles(rootDir) {
  const res = await execCmd('git', ['-c', 'core.quotepath=false', 'ls-files', '-z'], { cwd: rootDir, timeoutMs: 8000 })
  if (res.exitCode !== 0) return []
  return res.stdout.split('\0').filter(Boolean)
}

export async function openInBrowser(targetPath) {
  if (process.platform === 'darwin') return execCmd('open', [targetPath], { timeoutMs: 5000 })
  if (process.platform === 'win32') return execCmd('cmd', ['/c', 'start', '', targetPath], { timeoutMs: 5000 })
  return execCmd('xdg-open', [targetPath], { timeoutMs: 5000 })
}

export function readTextSafe(filePath) {
  try {
    return readFileSync(filePath, 'utf8')
  } catch {
    return null
  }
}

export function readJsonSafe(filePath) {
  const raw = readTextSafe(filePath)
  if (!raw) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

export function unlinkSafe(filePath) {
  try {
    unlinkSync(filePath)
    return true
  } catch {
    return false
  }
}

export async function refreshProjectReport(rootDir, { env, timeoutMs = 300_000 } = {}) {
  const res = await execCmd(process.execPath, [join(rootDir, 'scripts', 'report', 'index.mjs')], {
    cwd: rootDir,
    env,
    timeoutMs,
  })
  if (res.stdout) process.stdout.write(res.stdout)
  if (res.stderr) process.stderr.write(res.stderr)
  return res
}

export async function fetchWithTimeout(url, options = {}, timeoutMs = 15_000) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  // A request that carries credentials must not follow a redirect to a host nobody vetted.
  const hasAuth = Object.keys(options.headers || {}).some((key) => key.toLowerCase() === 'authorization')
  const redirect = options.redirect ?? (hasAuth ? 'error' : 'follow')
  try {
    return await fetch(url, { ...options, redirect, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

export function pmExecArgs(pm, binArgs) {
  if (pm === 'npm') return ['exec', '--', ...binArgs]
  if (pm === 'bun') return ['x', ...binArgs]
  return ['exec', ...binArgs]
}

// MARK: - Filesystem & Formatting

export function walkFiles(dir, { matchFn = null, ignoreDirs = DEFAULT_IGNORE_DIRS, skipEnvFiles = false } = {}) {
  const out = []
  if (!existsSync(dir)) return out
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return out
  }

  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue
    if (entry.isDirectory()) {
      if (ignoreDirs.has(entry.name)) continue
      out.push(...walkFiles(join(dir, entry.name), { matchFn, ignoreDirs, skipEnvFiles }))
    } else if (entry.isFile()) {
      if (skipEnvFiles && /^\.env(\.|$)/i.test(entry.name)) continue
      const fullPath = join(dir, entry.name)
      let size
      try {
        size = statSync(fullPath).size
      } catch {
        continue
      }
      if (matchFn && !matchFn(fullPath, entry.name)) continue
      out.push({ path: fullPath, name: entry.name, size })
    }
  }
  return out
}

export function toPosixRel(rootDir, absPath) {
  return relative(rootDir, absPath).replace(/\\/g, '/')
}

export function formatBytes(bytes) {
  if (!bytes) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function escapeMdCell(value) {
  return String(value ?? '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\|/g, '\\|')
    .trim()
}

// MARK: - Docker & Trivy Runners

export function dockerSecurityArgs(workspaceRoot) {
  // Docker parses --mount as CSV: a comma or double quote in the path would change the mount.
  if (/[,"]/.test(workspaceRoot)) return null
  return [
    'run',
    '--rm',
    '--read-only',
    '--tmpfs',
    '/tmp:rw,noexec,nosuid,size=512m',
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges',
    '--mount',
    `type=bind,source=${workspaceRoot},target=/workspace,readonly`,
  ]
}

// A container reaches a service on the host's loopback differently per platform. Docker Desktop (macOS,
// Windows) forwards host.docker.internal to the host's loopback. On Linux host.docker.internal is the bridge
// gateway, which cannot reach a port published on 127.0.0.1, so the container shares the host network instead.
export function hostLoopbackNetworkArgs(platform = process.platform) {
  return platform === 'linux' ? ['--network', 'host'] : []
}

export function toContainerUrl(rawUrl, platform = process.platform) {
  const parsed = new URL(rawUrl)
  if (platform !== 'linux' && isLoopbackHost(parsed.hostname)) parsed.hostname = 'host.docker.internal'
  return parsed.toString()
}

// MARK: - Cleanup On Interrupt

const cleanupTasks = new Set()
let signalHandlersInstalled = false

function runCleanupTasks() {
  for (const task of Array.from(cleanupTasks)) {
    try {
      task()
    } catch {
      continue
    }
  }
  cleanupTasks.clear()
}

// Registers a synchronous task that runs when the process is interrupted (Ctrl+C / SIGTERM).
// Returns a function that unregisters it once the resource is gone.
export function registerCleanup(task) {
  cleanupTasks.add(task)
  if (!signalHandlersInstalled) {
    signalHandlersInstalled = true
    for (const [signal, code] of [
      ['SIGINT', 130],
      ['SIGTERM', 143],
    ]) {
      process.once(signal, () => {
        runCleanupTasks()
        process.exit(code)
      })
    }
    // A fatal error exits without a signal; commands still running in their own process group must stop too.
    process.once('exit', runCleanupTasks)
  }
  return () => cleanupTasks.delete(task)
}

export function removeContainerSync(docker, name) {
  spawnSync(docker, ['rm', '-f', name], { stdio: 'ignore', timeout: 20_000 })
}

export function uniqueContainerName(prefix) {
  return `${prefix}-${process.pid}-${Date.now().toString(36)}`
}

// `docker run --rm --name <name> ...` that removes the container when the run times out or the process is
// interrupted. Killing the docker CLI alone leaves the container running.
export async function runNamedContainer(docker, name, runArgs, options = {}) {
  const unregister = registerCleanup(() => removeContainerSync(docker, name))
  try {
    const res = await execCmd(docker, ['run', '--rm', '--name', name, ...runArgs], options)
    if (res.exitCode === 124) removeContainerSync(docker, name)
    return res
  } finally {
    unregister()
  }
}

function collectTrivySkipEnvFiles(rootDir) {
  const skipSet = new Set(['.env.sonar', '.env.sonar.local'])
  try {
    for (const entry of readdirSync(rootDir, { withFileTypes: true })) {
      if (entry.isFile() && /^\.env\.sonar(\.|$)/.test(entry.name)) {
        skipSet.add(entry.name)
      }
    }
  } catch {
    return Array.from(skipSet)
  }
  const customEnvFile = process.env.SONAR_ENV_FILE?.trim()
  if (customEnvFile) {
    const absEnv = resolve(rootDir, customEnvFile)
    const relEnv = toPosixRel(rootDir, absEnv)
    if (relEnv && !relEnv.startsWith('..') && !relEnv.startsWith('/')) {
      skipSet.add(relEnv)
    }
  }
  return Array.from(skipSet)
}

export async function runTrivyScan(config, { scanner, timeoutMs = 240_000 } = {}) {
  const localBin = await whichTool('trivy')
  const dockerEnabled = config.docker?.enabled !== false
  const dockerBin = dockerEnabled ? await whichTool('docker') : null
  const secArgs = dockerBin ? dockerSecurityArgs(config.rootDir) : null

  if (!localBin && (!dockerBin || !secArgs)) {
    return {
      scannerUsed: null,
      command: '',
      parsed: null,
      error: dockerEnabled ? 'Neither trivy nor Docker is available' : 'Docker disabled and local trivy binary not available',
    }
  }

  const cmd = localBin || dockerBin
  const scannerUsed = localBin ? 'trivy-local' : 'trivy-docker'
  const skipList = 'node_modules,dist,.next,coverage,.git,reports'
  const skipEnvFiles = collectTrivySkipEnvFiles(config.rootDir)
  const args = localBin
    ? [
        'fs',
        '--scanners',
        scanner,
        '--format',
        'json',
        '--skip-dirs',
        skipList,
        ...skipEnvFiles.flatMap((f) => ['--skip-files', f]),
        '.',
      ]
    : [
        ...secArgs,
        '--mount',
        `type=volume,source=${TRIVY_CACHE_VOLUME},target=/cache`,
        TRIVY_IMAGE,
        'fs',
        '--scanners',
        scanner,
        '--format',
        'json',
        '--cache-dir',
        '/cache',
        '--skip-dirs',
        skipList,
        ...skipEnvFiles.flatMap((f) => ['--skip-files', `/workspace/${f}`]),
        '/workspace',
      ]

  const command = `${cmd} ${args.join(' ')}`
  const res = await execCmd(cmd, args, { cwd: config.rootDir, timeoutMs })
  const trimmed = res.stdout.trim()

  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed)
      return {
        scannerUsed,
        command,
        parsed,
        error: res.exitCode !== 0 && parsed?.Results == null ? (res.stderr.trim() || `Exited with code ${res.exitCode}`).slice(0, 300) : null,
      }
    } catch (err) {
      return {
        scannerUsed,
        command,
        parsed: null,
        error: `Failed to parse Trivy ${scanner} JSON: ${err.message}`,
      }
    }
  }

  return {
    scannerUsed,
    command,
    parsed: null,
    error: res.exitCode !== 0 ? (res.stderr.trim() || `Trivy exited with code ${res.exitCode}`).slice(0, 300) : null,
  }
}

// MARK: - Env File Loader

function parseEnvLine(rawLine) {
  const line = rawLine.trim()
  if (!line || line.startsWith('#')) return null
  const normalized = line.startsWith('export ') ? line.slice(7).trim() : line
  const eqIdx = normalized.indexOf('=')
  if (eqIdx <= 0) return null
  const key = normalized.slice(0, eqIdx).trim()
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) return null

  let val = normalized.slice(eqIdx + 1).trim()
  if (
    (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
    (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
  ) {
    val = val.slice(1, -1)
  } else {
    val = val.replace(/\s+#.*$/, '').trim()
  }
  return { key, val }
}

// Keys a repository-controlled env file must never be able to set: they would widen what receives credentials.
const REPO_BLOCKED_ENV_KEYS = new Set(['SONAR_TRUSTED_HOSTS', 'SONAR_ENV_FILE'])

function isInsideDir(rootDir, absPath) {
  const rel = toPosixRel(rootDir, absPath)
  return rel !== '' && !rel.startsWith('..') && !/^[a-zA-Z]:/.test(rel) && !rel.startsWith('/')
}

// Where each key that an env file loaded came from, with the value that was loaded. A later change to
// process.env (a different value) means the user supplied it, so the record no longer applies.
const loadedEnvOrigins = new Map()

// Loads SONAR_* and PENTEST_TARGET_URL from env files without overriding the real environment.
// Use envOriginOf() afterwards to tell a value the user chose (environment, ~/.config/project-report)
// from one that a repository file supplied.
export function loadSonarEnvFiles(rootDir, projectName = '') {
  const home = homedir()
  const slug = String(projectName || '').replace(/[^a-zA-Z0-9._-]+/g, '-')
  const candidates = []

  if (process.env.SONAR_ENV_FILE) {
    const customPath = resolve(rootDir, process.env.SONAR_ENV_FILE)
    candidates.push({
      path: customPath,
      label: process.env.SONAR_ENV_FILE,
      trust: isInsideDir(rootDir, customPath) ? 'repo' : 'home',
    })
  }
  candidates.push({ path: join(rootDir, '.env.sonar.local'), label: '.env.sonar.local', trust: 'repo' })
  candidates.push({ path: join(rootDir, '.env.sonar'), label: '.env.sonar', trust: 'repo' })
  if (home) {
    if (slug) {
      candidates.push({
        path: join(home, '.config', 'project-report', `${slug}.env`),
        label: `~/.config/project-report/${slug}.env`,
        trust: 'home',
      })
    }
    candidates.push({
      path: join(home, '.config', 'project-report', 'sonar.env'),
      label: '~/.config/project-report/sonar.env',
      trust: 'home',
    })
  }

  const loadedFiles = []
  const seen = new Set()
  for (const item of candidates) {
    if (seen.has(item.path) || !existsSync(item.path)) continue
    seen.add(item.path)
    const content = readTextSafe(item.path)
    if (!content) continue
    let usedAnyKey = false
    for (const line of content.split('\n')) {
      const entry = parseEnvLine(line)
      if (!entry) continue
      if (!/^SONAR_/.test(entry.key) && entry.key !== 'PENTEST_TARGET_URL') continue
      if (item.trust === 'repo' && REPO_BLOCKED_ENV_KEYS.has(entry.key)) continue
      if (process.env[entry.key] === undefined || process.env[entry.key] === '') {
        process.env[entry.key] = entry.val
        loadedEnvOrigins.set(entry.key, { trust: item.trust, source: item.label, value: entry.val })
        usedAnyKey = true
      }
    }
    if (usedAnyKey) loadedFiles.push(item.label)
  }
  return { loadedFiles }
}

// Where a config value came from: a key that a file loaded, otherwise whatever the shell provided.
export function envOriginOf(key) {
  const loaded = loadedEnvOrigins.get(key)
  if (loaded && process.env[key] === loaded.value) return { trust: loaded.trust, source: loaded.source }
  if (process.env[key]) return { trust: 'env', source: 'environment' }
  return null
}

// MARK: - Report Folders

// The real path, also for a folder that does not exist yet (its nearest existing parent is resolved instead).
export function realpathSafe(path) {
  try {
    return realpathSync(path)
  } catch {
    const parent = dirname(path)
    return parent === path ? path : join(realpathSafe(parent), basename(path))
  }
}

// The report's own scripts are copied into the project and are full of the patterns the scanners look for.
export const REPORT_SCRIPTS_DIR = realpathSafe(dirname(fileURLToPath(import.meta.url)))

export function isReportScript(absPath, scriptsDir = REPORT_SCRIPTS_DIR) {
  const real = realpathSafe(absPath)
  return real === scriptsDir || real.startsWith(scriptsDir + sep)
}

// A folder of the report (its scripts, its output) as a POSIX path inside rootDir, or '' when it lies outside.
export function relativeInside(rootDir, dir) {
  if (!dir) return ''
  const rel = relative(realpathSafe(rootDir), realpathSafe(resolve(rootDir, dir)))
  if (!rel || rel.startsWith('..') || rel.startsWith(sep) || /^[a-zA-Z]:/.test(rel)) return ''
  return rel.split(sep).join('/')
}

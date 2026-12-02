#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadReportConfig } from './config.mjs'
import { isNodePackageManager } from './stacks.mjs'
import {
  SONAR_SCANNER_IMAGE,
  SONARQUBE_IMAGE,
  buildSonarRecreateCommand,
  execCmd,
  fetchWithTimeout,
  hostLoopbackNetworkArgs,
  pmExecArgs,
  pmRunScriptCmd,
  REPORT_SCRIPTS_DIR,
  realpathSafe,
  refreshProjectReport,
  relativeInside,
  runNamedContainer,
  sanitizeServerUrl,
  toContainerUrl,
  uniqueContainerName,
  whichTool,
} from './shared.mjs'

// MARK: - Constants

const CONTAINER_NAME = 'sonarqube-local'
const SONAR_INTERNAL_PORT = 9000
const PROJECT_KEY_RE = /^[A-Za-z0-9_.:-]+$/
const ANALYSIS_WAIT_MS = 180_000

// MARK: - Helpers

// sonar-project.properties is read by the scanner inside the container that holds SONAR_TOKEN. These keys would
// let a repository route the token through its own proxy or run its own code in the scanner JVM (javaOpts,
// javaExePath, truststores), so a scan with them is refused. sonar.host.url is not listed: it is overridden on
// the command line, which always wins over the properties file.
const RISKY_SONAR_PROP_RE = /^(?:sonar\.scanner\.|sonar\.(?:login|password|token)$|https?\.|javax?\.|sonar\.ws\.)/i

export function findRiskySonarProps(rootDir) {
  let text = ''
  try {
    text = readFileSync(join(rootDir, 'sonar-project.properties'), 'utf8')
  } catch {
    return []
  }
  const keys = []
  for (const line of text.split(/\r?\n/)) {
    const m = line.trim().match(/^([^#!=:\s][^=:\s]*)\s*[=:]/)
    if (m && RISKY_SONAR_PROP_RE.test(m[1])) keys.push(m[1])
  }
  return keys
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitForSonarUp(hostUrl, timeoutMs = 120_000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const res = await fetchWithTimeout(`${hostUrl}/api/system/status`, {}, 4000).catch(() => null)
    if (res?.ok) {
      const data = await res.json().catch(() => null)
      if (data?.status === 'UP') return true
    }
    await sleep(3000)
  }
  return false
}

// The scanner exits once the report is uploaded; SonarQube then processes it in a background task.
// Reading the Quality Gate before that task ends would show the previous analysis.
async function waitForAnalysis(hostUrl, projectKey, token, timeoutMs = ANALYSIS_WAIT_MS) {
  const headers = { Authorization: `Bearer ${token}` }
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const res = await fetchWithTimeout(
      `${hostUrl}/api/ce/component?component=${encodeURIComponent(projectKey)}`,
      { headers },
      8000,
    ).catch(() => null)
    if (res && !res.ok && res.status >= 400 && res.status < 500) return { done: false, status: `HTTP ${res.status}` }
    if (res?.ok) {
      const data = await res.json().catch(() => null)
      if (data && (data.queue ?? []).length === 0) return { done: true, status: data.current?.status ?? 'UNKNOWN' }
    }
    await sleep(2000)
  }
  return { done: false, status: 'TIMEOUT' }
}

const SONAR_STACK_EXCLUSIONS = {
  go: ['**/*_test.go', 'vendor/**', '**/testdata/**'],
  php: ['vendor/**', 'storage/**', 'bootstrap/cache/**', 'node_modules/**', 'public/build/**'],
  python: ['.venv/**', 'venv/**', '**/__pycache__/**', 'tests/**', 'test/**', '**/migrations/**'],
  ruby: ['vendor/**', 'tmp/**', 'log/**', 'node_modules/**'],
  dart: ['**/*.g.dart', '**/*.freezed.dart', '**/*.mocks.dart', '.dart_tool/**', 'build/**'],
}

// The report's own scripts and output live inside the project but are not part of it.
export function reportExclusions(rootDir, { outDir = 'reports', scriptsDir = REPORT_SCRIPTS_DIR } = {}) {
  const dirs = [relativeInside(rootDir, scriptsDir), relativeInside(rootDir, outDir), 'coverage']
  return [...new Set(dirs.filter(Boolean))].map((dir) => `${dir}/**`)
}

// Scanner properties used only when the project has no sonar-project.properties of its own.
export function detectSonarDirs(rootDir, stack = {}, outDir = 'reports') {
  if (existsSync(join(rootDir, 'sonar-project.properties'))) return []
  const existing = (dirs) => dirs.filter((d) => existsSync(join(rootDir, d)))
  const flags = []
  const language = stack.language || 'js'

  if (language === 'go') {
    flags.push('-Dsonar.sources=.', '-Dsonar.tests=.', '-Dsonar.test.inclusions=**/*_test.go')
  } else if (language === 'dart') {
    const sources = existing(['lib', 'bin'])
    flags.push(`-Dsonar.sources=${sources.length > 0 ? sources.join(',') : '.'}`)
    if (existsSync(join(rootDir, 'test'))) flags.push('-Dsonar.tests=test')
  } else if (language === 'python') {
    flags.push('-Dsonar.sources=.')
    const tests = existing(['tests', 'test'])
    if (tests.length > 0) flags.push(`-Dsonar.tests=${tests.join(',')}`)
  } else {
    const sourceCandidates = language === 'js' ? ['src', 'app', 'lib'] : stack.sourceDirs || ['src', 'app', 'lib']
    const sources = existing(sourceCandidates)
    const tests = existing(['tests', 'test', '__tests__', 'spec'])
    flags.push(`-Dsonar.sources=${sources.length > 0 ? sources.join(',') : '.'}`)
    if (tests.length > 0) flags.push(`-Dsonar.tests=${tests.join(',')}`)
  }
  const exclusions = [...(SONAR_STACK_EXCLUSIONS[language] || []), ...reportExclusions(rootDir, { outDir })]
  flags.push(`-Dsonar.exclusions=${exclusions.join(',')}`)
  return flags
}

export function relativizeLcov(text, rootDir) {
  const prefixes = [...new Set([rootDir, realpathSafe(rootDir)])].map((p) => `${p.replace(/\/+$/, '')}/`)
  return String(text)
    .split('\n')
    .map((line) => {
      if (!line.startsWith('SF:')) return line
      let file = line.slice(3).replace(/^file:\/\//, '')
      for (const prefix of prefixes) if (file.startsWith(prefix)) file = file.slice(prefix.length)
      return `SF:${file}`
    })
    .join('\n')
}

// Coverage the scanner can import, produced on the host before the read-only scan. Returns scanner flags.
async function generateCoverage(config, pm) {
  const test = config.checks.test || {}
  const language = config.stack?.language
  const covDir = join(config.rootDir, 'coverage')
  if (!test.enabled) return []

  if (language === 'go' && test.cmd) {
    mkdirSync(covDir, { recursive: true })
    console.log('[sonar-local] Generating Go coverage for SonarQube...')
    const res = await execCmd(test.cmd, ['test', '-coverprofile=coverage/sonar-go-coverage.out', './...'], { cwd: config.rootDir, timeoutMs: 600_000 })
    if (res.exitCode !== 0) console.warn(`[sonar-local] go test exited with code ${res.exitCode}; coverage may be partial.`)
    return existsSync(join(covDir, 'sonar-go-coverage.out')) ? ['-Dsonar.go.coverage.reportPaths=coverage/sonar-go-coverage.out'] : []
  }
  if (language === 'python' && test.runner === 'pytest' && test.args?.includes('--cov')) {
    mkdirSync(covDir, { recursive: true })
    console.log('[sonar-local] Generating Python coverage for SonarQube...')
    const res = await execCmd(test.cmd, ['-q', '--cov', '--cov-report=xml:coverage/sonar-python-coverage.xml'], { cwd: config.rootDir, timeoutMs: 600_000 })
    if (res.exitCode !== 0) console.warn(`[sonar-local] pytest exited with code ${res.exitCode}; coverage may be partial.`)
    return existsSync(join(covDir, 'sonar-python-coverage.xml')) ? ['-Dsonar.python.coverage.reportPaths=coverage/sonar-python-coverage.xml'] : []
  }
  if (test.runner === 'flutter') {
    console.log('[sonar-local] Generating Flutter coverage for SonarQube...')
    const res = await execCmd(test.cmd, ['test', '--no-pub', '--coverage'], { cwd: config.rootDir, timeoutMs: 900_000 })
    if (res.exitCode !== 0) console.warn(`[sonar-local] flutter test exited with code ${res.exitCode}; coverage may be partial.`)
    return existsSync(join(covDir, 'lcov.info')) ? ['-Dsonar.dart.lcov.reportPaths=coverage/lcov.info'] : []
  }
  if (test.runner === 'dart-test') {
    console.warn('[sonar-local] Dart coverage needs package:coverage (dart pub global run coverage:test_with_coverage); scanning without it.')
    return existsSync(join(covDir, 'lcov.info')) ? ['-Dsonar.dart.lcov.reportPaths=coverage/lcov.info'] : []
  }
  if (test.runner === 'bun') {
    console.log('[sonar-local] Generating Bun LCOV coverage for SonarQube...')
    const res = await execCmd('bun', ['test', '--coverage', '--coverage-reporter=lcov', '--coverage-dir=coverage'], { cwd: config.rootDir, timeoutMs: 300_000 })
    if (res.exitCode !== 0) console.warn(`[sonar-local] bun test exited with code ${res.exitCode}; coverage may be partial.`)
    return existsSync(join(covDir, 'lcov.info')) ? ['-Dsonar.javascript.lcov.reportPaths=coverage/lcov.info'] : []
  }
  if (test.runner === 'deno' && test.args?.[0] === 'test') {
    console.log('[sonar-local] Generating Deno LCOV coverage for SonarQube...')
    const rawDir = join(covDir, 'deno-raw')
    const res = await execCmd(test.cmd, ['test', `--coverage=${rawDir}`, ...test.args.slice(1)], { cwd: config.rootDir, timeoutMs: 600_000 })
    if (res.exitCode !== 0) console.warn(`[sonar-local] deno test exited with code ${res.exitCode}; coverage may be partial.`)
    const lcovPath = join(covDir, 'lcov.info')
    await execCmd(test.cmd, ['coverage', rawDir, '--lcov', `--output=${lcovPath}`], { cwd: config.rootDir, timeoutMs: 120_000 })
    // deno writes absolute paths; the scanner sees the project at /usr/src, so make them relative.
    if (existsSync(lcovPath)) writeFileSync(lcovPath, relativizeLcov(readFileSync(lcovPath, 'utf8'), config.rootDir))
    return existsSync(lcovPath) ? ['-Dsonar.javascript.lcov.reportPaths=coverage/lcov.info'] : []
  }
  if (isNodePackageManager(config.packageManager) && (test.isVitest || test.runner === 'jest')) {
    console.log('[sonar-local] Generating LCOV coverage for SonarQube...')
    const args =
      test.runner === 'jest'
        ? pmExecArgs(pm, ['jest', '--ci', '--coverage', '--coverageReporters=lcov'])
        : pmExecArgs(pm, ['vitest', 'run', '--coverage', '--coverage.reporter=lcov'])
    const res = await execCmd(pm, args, { cwd: config.rootDir, timeoutMs: 300_000 })
    if (res.exitCode !== 0) console.warn(`[sonar-local] Coverage generation exited with code ${res.exitCode}; continuing scan without fresh LCOV.`)
  }
  return existsSync(join(covDir, 'lcov.info')) ? ['-Dsonar.javascript.lcov.reportPaths=coverage/lcov.info'] : []
}

function toScannerHostUrl(endpoint) {
  return toContainerUrl(endpoint.url).replace(/\/+$/, '')
}

async function warnIfPublishedOnAllInterfaces(docker, hostPort) {
  const res = await execCmd(docker, ['port', CONTAINER_NAME], { timeoutMs: 8000 })
  if (res.exitCode !== 0) return
  const publishedOnAllInterfaces = res.stdout
    .split(/\r?\n/)
    .some((line) => new RegExp(`->\\s*(?:0\\.0\\.0\\.0|\\[::\\]):${hostPort}$`).test(line.trim()))
  if (!publishedOnAllInterfaces) return

  console.warn(
    `[sonar-local] WARNING: container "${CONTAINER_NAME}" publishes port ${hostPort} on all network interfaces. Anyone on your network can reach it (default login admin / admin).`,
  )
  const inspect = await execCmd(docker, ['inspect', CONTAINER_NAME, '--format', '{{json .}}'], { timeoutMs: 8000 })
  let details = null
  try {
    details = JSON.parse(inspect.stdout)
  } catch {
    details = null
  }
  const command = details
    ? buildSonarRecreateCommand({ name: CONTAINER_NAME, image: details.Config?.Image || SONARQUBE_IMAGE, mounts: details.Mounts, hostPort })
    : null
  console.warn(
    command
      ? `  Recreate it on localhost only, keeping its data volumes:\n  ${command}`
      : '  Its data does not live in a volume, so removing the container would delete it. Export what you need before recreating it.',
  )
}

// MARK: - Main

async function main() {
  const docker = await whichTool('docker')
  if (!docker) {
    console.error('[sonar-local] Docker is required to run Local SonarQube.')
    process.exit(1)
  }

  const config = await loadReportConfig(process.cwd(), {})
  for (const warning of config.sonarqube.warnings) console.warn(`[sonar-local] ${warning}`)
  if (config.stack?.language === 'java') {
    const tool = config.stack.id === 'maven' ? './mvnw verify sonar:sonar' : './gradlew sonar'
    console.error(
      `[sonar-local] ${config.stack.label} needs compiled classes, which the standalone scanner cannot build. ` +
        `Use the build plugin instead: SONAR_HOST_URL=<url> SONAR_TOKEN=<token> ${tool}. The report then reads the Quality Gate as usual.`,
    )
    process.exit(1)
  }
  if (config.sonarqube.blockedReason) {
    console.error(`[sonar-local] ${config.sonarqube.blockedReason}`)
    process.exit(1)
  }

  const pm = config.packageManager
  const endpoint = sanitizeServerUrl(config.sonarqube.hostUrl || 'http://localhost:9000')
  if (!endpoint) {
    console.error('[sonar-local] SONAR_HOST_URL must be an http(s) URL.')
    process.exit(1)
  }
  const hostUrl = endpoint.url
  const canStartLocal = endpoint.protocol === 'http:' && (endpoint.host === 'localhost' || endpoint.host === '127.0.0.1')
  const scannerHostUrl = toScannerHostUrl(endpoint)
  const projectKey = config.sonarqube.projectKey || config.project.name
  const token = config.sonarqube.token || ''

  if (!PROJECT_KEY_RE.test(projectKey)) {
    console.error(`[sonar-local] Invalid SonarQube project key "${projectKey}". Use letters, digits, "-", "_", "." or ":".`)
    process.exit(1)
  }

  console.log(`[sonar-local] Checking SonarQube at ${hostUrl}...`)
  let isUp = await waitForSonarUp(hostUrl, 4000)
  if (!isUp) {
    if (!canStartLocal) {
      console.error(`[sonar-local] SonarQube at ${hostUrl} is unreachable. Check the URL, VPN/network access, or server status.`)
      process.exit(1)
    }
    console.log(`[sonar-local] Starting Docker container "${CONTAINER_NAME}" (${SONARQUBE_IMAGE})...`)
    const inspect = await execCmd(docker, ['ps', '-a', '--filter', `name=^${CONTAINER_NAME}$`, '--format', '{{.Names}}'])
    if (inspect.exitCode !== 0) {
      console.error(`[sonar-local] Failed to inspect Docker containers:\n${inspect.stderr || inspect.stdout}`)
      process.exit(1)
    }
    const exists = inspect.stdout.trim() === CONTAINER_NAME
    const hostPort = endpoint.port || '80'
    const dockerBootRes = exists
      ? await execCmd(docker, ['start', CONTAINER_NAME])
      : await execCmd(docker, [
          'run',
          '-d',
          '--name',
          CONTAINER_NAME,
          '-p',
          `127.0.0.1:${hostPort}:${SONAR_INTERNAL_PORT}`,
          '-v',
          'sonarqube_local_data:/opt/sonarqube/data',
          '-v',
          'sonarqube_local_extensions:/opt/sonarqube/extensions',
          '-v',
          'sonarqube_local_logs:/opt/sonarqube/logs',
          SONARQUBE_IMAGE,
        ])
    if (dockerBootRes.exitCode !== 0) {
      console.error(`[sonar-local] Failed to start ${CONTAINER_NAME}:\n${dockerBootRes.stderr || dockerBootRes.stdout}`)
      process.exit(1)
    }
    console.log('[sonar-local] Waiting for SonarQube to boot (may take ~45-90s on first start)...')
    isUp = await waitForSonarUp(hostUrl, 120_000)
    if (!isUp) {
      console.error(`[sonar-local] SonarQube did not become ready at ${hostUrl}. Check: docker logs ${CONTAINER_NAME}`)
      process.exit(1)
    }
  }
  console.log(`[sonar-local] SonarQube is UP at ${hostUrl}`)
  if (canStartLocal) await warnIfPublishedOnAllInterfaces(docker, endpoint.port || '80')

  const sonarRunCmd = pmRunScriptCmd(pm, 'report:sonar')
  if (!token) {
    console.log('\n[sonar-local] SONAR_TOKEN is not set yet. Complete these 2 quick steps:')
    console.log(
      `  1. Open ${hostUrl} (a fresh local server logs in as admin / admin and asks you to change the password), create project "${projectKey}", and generate a User Token at My Account -> Security.`,
    )
    console.log(`  2. Save SONAR_TOKEN in .env.sonar (or ~/.config/project-report/sonar.env), or run once with:\n     SONAR_TOKEN=YOUR_TOKEN ${sonarRunCmd}\n`)
    process.exit(0)
  }

  if (/[,"]/.test(config.rootDir)) {
    console.error('[sonar-local] The project path contains a comma or a double quote, which Docker bind mounts cannot express. Move the project or scan it from CI.')
    process.exit(1)
  }
  const riskyProps = findRiskySonarProps(config.rootDir)
  if (riskyProps.length > 0) {
    console.error(
      `[sonar-local] sonar-project.properties sets ${riskyProps.join(', ')}. These settings could send SONAR_TOKEN through another proxy or run code in the scanner, ` +
        'so the scan was not started. Remove them from the file, or run the scanner yourself.',
    )
    process.exit(1)
  }

  const coverageFlags = await generateCoverage(config, pm)
  const scannerFlags = [
    `-Dsonar.projectKey=${projectKey}`,
    // The command line wins over sonar-project.properties, so the token only goes to the host that was vetted.
    `-Dsonar.host.url=${scannerHostUrl}`,
    '-Dsonar.working.directory=/tmp/.scannerwork',
    // Needs Developer Edition or SonarCloud; Community Edition rejects a branch name.
    ...(config.sonarqube.branch ? [`-Dsonar.branch.name=${config.sonarqube.branch}`] : []),
    ...detectSonarDirs(config.rootDir, config.stack, config.outDir),
    ...coverageFlags,
  ]

  console.log(`[sonar-local] Running ${SONAR_SCANNER_IMAGE.split('@')[0]} for project "${projectKey}"...`)
  // Pass SONAR_TOKEN via env (without value on CLI) so tokens are never exposed in ps / argv.
  // The project is mounted read-only; scanner scratch files live in the container's /tmp.
  const scanRes = await runNamedContainer(
    docker,
    uniqueContainerName('project-report-sonar-scanner'),
    [
      '--cap-drop',
      'ALL',
      '--security-opt',
      'no-new-privileges',
      ...hostLoopbackNetworkArgs(),
      '-e',
      'SONAR_HOST_URL',
      '-e',
      'SONAR_TOKEN',
      '--mount',
      `type=bind,source=${config.rootDir},target=/usr/src,readonly`,
      SONAR_SCANNER_IMAGE,
      ...scannerFlags,
    ],
    {
      cwd: config.rootDir,
      env: { SONAR_HOST_URL: scannerHostUrl, SONAR_TOKEN: token },
      timeoutMs: 300_000,
    },
  )

  if (scanRes.exitCode !== 0) {
    console.error('[sonar-local] Scanner failed:\n', scanRes.stderr || scanRes.stdout)
    process.exit(scanRes.exitCode)
  }

  console.log('[sonar-local] Scan uploaded. Waiting for SonarQube to finish processing it...')
  const analysis = await waitForAnalysis(hostUrl, projectKey, token)
  if (!analysis.done) {
    console.warn(`[sonar-local] Could not confirm the analysis finished (${analysis.status}); the Quality Gate in the report may still show the previous analysis.`)
  } else if (analysis.status !== 'SUCCESS') {
    console.warn(`[sonar-local] SonarQube finished the analysis task with status ${analysis.status}.`)
  }

  console.log('[sonar-local] Refreshing full Project Report...')
  const reportRes = await refreshProjectReport(config.rootDir, {
    env: { SONAR_HOST_URL: hostUrl, SONAR_PROJECT_KEY: projectKey, SONAR_TOKEN: token },
    timeoutMs: 300_000,
  })
  if (reportRes.exitCode !== 0) {
    console.error(`[sonar-local] Report refresh failed with exit code ${reportRes.exitCode}`)
    process.exit(reportRes.exitCode)
  }
}

// Runs only as a script, so the helpers above can be imported by tests.
if (process.argv[1] && existsSync(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(resolve(process.argv[1]))).href) {
  main().catch((err) => {
    console.error('[sonar-local] Error:', err)
    process.exit(1)
  })
}

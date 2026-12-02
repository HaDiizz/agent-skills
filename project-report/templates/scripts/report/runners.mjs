import { existsSync, mkdtempSync, realpathSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import {
  dockerSecurityArgs,
  execCmd,
  fetchWithTimeout,
  getTrackedFiles,
  pmRunScriptCmd,
  REPORT_SCRIPTS_DIR,
  readJsonSafe,
  readTextSafe,
  redactSecrets,
  relativeInside,
  runTrivyScan,
  toPosixRel,
  walkFiles,
  whichTool,
} from './shared.mjs'
import { emptyMetrics, parseCoverageText, parseDartTestJson, parseGoTestJson, parseLcov, parseTestSummary } from './test-output.mjs'

// MARK: - Constants & Re-exports

export { execCmd, whichTool, TRIVY_IMAGE } from './shared.mjs'
export const OSV_IMAGE =
  'ghcr.io/google/osv-scanner@sha256:a70ffffc2bfd33482953e5d6b64c6fcdb30239717a07b0f0d3ab2859ce3e4cde' // v2.7.1

// MARK: - Git & Standard Checks

export async function getGitInfo(rootDir) {
  const [branch, commit, status] = await Promise.all([
    execCmd('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: rootDir, timeoutMs: 5000 }),
    execCmd('git', ['rev-parse', '--short', 'HEAD'], { cwd: rootDir, timeoutMs: 5000 }),
    execCmd('git', ['status', '--porcelain'], { cwd: rootDir, timeoutMs: 5000 }),
  ])
  const dirtyCount = status.exitCode === 0 ? status.stdout.split('\n').filter((l) => l.trim()).length : 0
  return {
    branch: branch.exitCode === 0 ? branch.stdout.trim() : 'unknown',
    commit: commit.exitCode === 0 ? commit.stdout.trim() : 'unknown',
    dirtyFiles: dirtyCount,
  }
}

export async function runStandardCheck(id, cfg, rootDir) {
  if (!cfg?.enabled) {
    return {
      id,
      label: cfg?.label || id,
      status: 'skipped',
      durationMs: 0,
      summary: cfg?.reason || 'Not configured',
      command: '',
      output: '',
    }
  }
  const commandStr = `${cfg.cmd} ${(cfg.args || []).join(' ')}`.trim()
  const res = await execCmd(cfg.cmd, cfg.args || [], { cwd: rootDir, timeoutMs: cfg.timeoutMs || 300_000 })
  const combined = [res.stdout, res.stderr].filter(Boolean).join('\n').trim()
  let exitCode = res.exitCode
  let summary = ''
  // Some checkers (gofmt -l) list the offending files and still exit 0.
  if (exitCode === 0 && cfg.emptyOutputRequired) {
    const ignore = cfg.ignoreOutputRe ? new RegExp(cfg.ignoreOutputRe) : null
    const offending = res.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !(ignore && ignore.test(line)))
    if (offending.length > 0) {
      exitCode = 1
      summary = `${offending.length} file(s) need attention`
    }
  }
  return {
    id,
    label: cfg.label,
    status: exitCode === 0 ? 'passed' : 'failed',
    durationMs: res.durationMs,
    summary: summary || (exitCode === 0 ? 'Passed with zero errors' : `Exited with code ${exitCode}`),
    command: commandStr,
    output: redactSecrets(combined).slice(-12000),
  }
}

// MARK: - Unit Tests & Coverage

function parseVitestDetails(json, rootDir) {
  const suites = []
  const failedCases = []
  for (const suite of json.testResults || []) {
    const file = toPosixRel(rootDir, suite.name || '') || suite.name || 'unknown'
    const durationMs = Math.max(0, Math.round((suite.endTime ?? 0) - (suite.startTime ?? 0)))
    const assertions = suite.assertionResults || []
    suites.push({
      file,
      durationMs,
      tests: assertions.length,
      status: suite.status || 'passed',
    })
    for (const a of assertions) {
      if (a.status === 'failed') {
        failedCases.push({
          file,
          title: a.fullName || a.title || 'Unnamed test',
          message: (a.failureMessages || []).join('\n'),
        })
      }
    }
  }
  suites.sort((a, b) => b.durationMs - a.durationMs)
  return {
    slowestSuites: suites,
    failedCases,
  }
}

function parseCoverageFiles(covJson, rootDir) {
  const lowFiles = []
  for (const [filePath, data] of Object.entries(covJson || {})) {
    if (filePath === 'total') continue
    const linesPct = data?.lines?.pct ?? 100
    const branchesPct = data?.branches?.pct ?? 100
    const stmtsPct = data?.statements?.pct ?? 100
    const funcsPct = data?.functions?.pct ?? 100
    const minPct = Math.min(linesPct, branchesPct, stmtsPct, funcsPct)
    if (minPct < 100) {
      lowFiles.push({
        file: toPosixRel(rootDir, filePath) || filePath,
        lines: linesPct,
        branches: branchesPct,
        statements: stmtsPct,
        functions: funcsPct,
        minPct,
      })
    }
  }
  lowFiles.sort((a, b) => a.minPct - b.minPct)
  return lowFiles
}

function realRoot(rootDir) {
  try {
    return realpathSync(rootDir)
  } catch {
    return rootDir
  }
}

export async function runUnitTests(cfg, rootDir) {
  if (!cfg?.enabled) {
    return {
      check: {
        id: 'test',
        label: cfg?.label || 'Unit Tests',
        status: 'skipped',
        durationMs: 0,
        summary: cfg?.reason || 'No test script detected',
        command: '',
        output: '',
      },
      metrics: null,
    }
  }

  const runner = cfg.runner || (cfg.isVitest ? 'vitest' : 'other')
  // Machine-readable results go to a fresh temp dir: nothing from an earlier run can be mistaken for this
  // one, and the project's own coverage/ (lcov, cobertura for CI) is left untouched.
  const workDir = ['vitest', 'jest', 'go', 'bun', 'flutter', 'deno'].includes(runner) ? mkdtempSync(join(tmpdir(), 'project-report-')) : null
  try {
    return await runUnitTestsIn({ cfg, rootDir, runner, workDir })
  } finally {
    if (workDir) rmSync(workDir, { recursive: true, force: true })
  }
}

// The module path of go.mod; Go accepts it bare, "quoted" or `raw-quoted`.
export function goModulePath(goModText) {
  const match = String(goModText || '').match(/^module\s+(?:"([^"]+)"|`([^`]+)`|(\S+))/m)
  return match ? match[1] || match[2] || match[3] : ''
}

export function buildTestArgs(cfg, runner, workDir) {
  const base = [...(cfg.args || [])]
  const extra = []
  const paths = { vitestJsonPath: null, coverageDir: null, coverProfile: null, lcovPath: null, denoRawCoverage: null }
  if (runner === 'vitest') {
    paths.vitestJsonPath = join(workDir, 'vitest.json')
    paths.coverageDir = join(workDir, 'coverage')
    if (cfg.needsVitestRun) extra.push('run')
    extra.push(
      '--reporter=default',
      '--reporter=json',
      `--outputFile=${paths.vitestJsonPath}`,
      '--coverage.reporter=text',
      '--coverage.reporter=json-summary',
      `--coverage.reportsDirectory=${paths.coverageDir}`,
    )
  } else if (runner === 'jest') {
    extra.push('--ci')
    if (cfg.withCoverage) {
      paths.coverageDir = join(workDir, 'coverage')
      extra.push('--coverageReporters=text', '--coverageReporters=json-summary', `--coverageDirectory=${paths.coverageDir}`)
    }
  } else if (runner === 'angular') {
    // `ng test` watches by default and would run until the timeout.
    extra.push('--watch=false')
    if (cfg.karma) extra.push('--browsers=ChromeHeadless')
  } else if (runner === 'go') {
    paths.coverProfile = join(workDir, 'cover.out')
    const pkgIndex = base.findIndex((arg) => arg === '.' || arg.startsWith('./'))
    base.splice(pkgIndex === -1 ? base.length : pkgIndex, 0, `-coverprofile=${paths.coverProfile}`)
  } else if (runner === 'bun') {
    paths.coverageDir = join(workDir, 'coverage')
    paths.lcovPath = join(paths.coverageDir, 'lcov.info')
    extra.push('--coverage', '--coverage-reporter=text', '--coverage-reporter=lcov', `--coverage-dir=${paths.coverageDir}`)
  } else if (runner === 'flutter') {
    paths.lcovPath = join(workDir, 'lcov.info')
    base.push('--coverage', `--coverage-path=${paths.lcovPath}`)
  } else if (runner === 'deno' && base[0] === 'test') {
    // Only a direct `deno test`: flags appended to `deno task test` would go to the task's own command.
    paths.denoRawCoverage = join(workDir, 'deno-coverage')
    paths.lcovPath = join(workDir, 'lcov.info')
    base.splice(1, 0, `--coverage=${paths.denoRawCoverage}`)
  }
  const args = extra.length > 0 && cfg.cmd === 'npm' ? [...base, '--', ...extra] : [...base, ...extra]
  return { args, ...paths }
}

async function runUnitTestsIn({ cfg, rootDir, runner, workDir }) {
  const { args, vitestJsonPath, coverageDir, coverProfile, lcovPath, denoRawCoverage } = buildTestArgs(cfg, runner, workDir)
  // The stored command is the one a person reruns; the report-only flags stay out of it.
  const commandStr = `${cfg.cmd} ${(cfg.args || []).join(' ')}`.trim()
  const runStartedAt = Date.now()
  const res = await execCmd(cfg.cmd, args, { cwd: rootDir, timeoutMs: cfg.timeoutMs || 300_000 })
  let combined = [res.stdout, res.stderr].filter(Boolean).join('\n').trim()

  let metrics = null
  if (runner === 'go') {
    const modulePath = goModulePath(readTextSafe(join(rootDir, 'go.mod')))
    const parsed = parseGoTestJson(res.stdout, modulePath)
    metrics = parsed.metrics
    combined = [parsed.log, res.stderr].filter(Boolean).join('\n').trim()
  } else if (runner === 'flutter' || runner === 'dart-test') {
    const parsed = parseDartTestJson(res.stdout, realRoot(rootDir))
    metrics = parsed.metrics
    combined = [parsed.log, res.stderr].filter(Boolean).join('\n').trim()
  }
  if (denoRawCoverage && existsSync(denoRawCoverage)) {
    await execCmd(cfg.cmd, ['coverage', denoRawCoverage, '--lcov', `--output=${lcovPath}`], { cwd: rootDir, timeoutMs: 120_000 })
  }

  if (vitestJsonPath && existsSync(vitestJsonPath)) {
    const json = readJsonSafe(vitestJsonPath)
    if (json) {
      const details = parseVitestDetails(json, rootDir)
      metrics = {
        totalTests: json.numTotalTests ?? 0,
        passedTests: json.numPassedTests ?? 0,
        failedTests: json.numFailedTests ?? 0,
        skippedTests: json.numPendingTests ?? 0,
        totalSuites: json.numTotalTestSuites ?? 0,
        passedSuites: json.numPassedTestSuites ?? 0,
        failedSuites: json.numFailedTestSuites ?? 0,
        slowestSuites: details.slowestSuites,
        failedCases: details.failedCases,
        lowCoverageFiles: [],
        coverage: null,
      }
    }
  }

  if (!metrics) metrics = parseTestSummary(runner, combined)

  // A summary in the project's coverage/ only counts when this run wrote it.
  const covSummaryPath = join(coverageDir || join(rootDir, 'coverage'), 'coverage-summary.json')
  const covSummaryIsFresh =
    existsSync(covSummaryPath) && (Boolean(coverageDir) || statSync(covSummaryPath).mtimeMs >= runStartedAt - 2000)
  const covJson = covSummaryIsFresh ? readJsonSafe(covSummaryPath) : null
  if (covJson?.total) {
    const cov = covJson.total
    metrics = metrics || emptyMetrics()
    metrics.coverage = {
      statements: cov.statements?.pct ?? null,
      branches: cov.branches?.pct ?? null,
      functions: cov.functions?.pct ?? null,
      lines: cov.lines?.pct ?? null,
    }
    metrics.lowCoverageFiles = parseCoverageFiles(covJson, rootDir)
  } else if (lcovPath && existsSync(lcovPath)) {
    const lcov = parseLcov(readTextSafe(lcovPath), realRoot(rootDir))
    if (lcov) {
      metrics = metrics || emptyMetrics()
      metrics.coverage = lcov.coverage
      metrics.lowCoverageFiles = lcov.lowCoverageFiles
    }
  } else {
    let coverageText = combined
    if (coverProfile && existsSync(coverProfile)) {
      const coverRes = await execCmd(cfg.cmd, ['tool', 'cover', `-func=${coverProfile}`], { cwd: rootDir, timeoutMs: 60_000 })
      coverageText = coverRes.stdout
    }
    const coverage = parseCoverageText(coverageText)
    if (coverage) {
      metrics = metrics || emptyMetrics()
      metrics.coverage = coverage
    }
  }

  const summaryParts = []
  if (metrics?.totalTests) {
    const suites = metrics.totalSuites ? ` (${metrics.totalSuites} suites)` : ''
    summaryParts.push(`${metrics.passedTests}/${metrics.totalTests} tests passed${suites}`)
  }
  const covPct = metrics?.coverage?.lines ?? metrics?.coverage?.statements
  if (covPct != null) summaryParts.push(`${metrics.coverage.lines != null ? 'Lines' : 'Statements'} ${covPct}%`)

  return {
    check: {
      id: 'test',
      label: cfg.label,
      status: res.exitCode === 0 ? 'passed' : 'failed',
      durationMs: res.durationMs,
      summary: summaryParts.length > 0 ? summaryParts.join(' · ') : res.exitCode === 0 ? 'Tests passed' : `Exited with code ${res.exitCode}`,
      command: commandStr,
      output: redactSecrets(combined).slice(-12000),
    },
    metrics,
  }
}

// MARK: - Supply Chain Security (OSV & Trivy)

function extractFixedVersion(vuln) {
  for (const aff of vuln.affected || []) {
    for (const range of aff.ranges || []) {
      for (const ev of range.events || []) {
        if (ev.fixed) return ev.fixed
      }
    }
  }
  return null
}

function normalizeOsvFindings(lockfile, stdout) {
  const parsed = JSON.parse(stdout)
  if (!parsed || !Array.isArray(parsed.results)) return []
  const findings = []
  for (const result of parsed.results) {
    for (const pkg of result.packages || []) {
      const name = pkg.package?.name || 'unknown'
      const version = pkg.package?.version || 'unknown'
      for (const vuln of pkg.vulnerabilities || []) {
        const fixedVersion = extractFixedVersion(vuln)
        const dbSev = vuln.database_specific?.severity?.toUpperCase()
        const severity = dbSev === 'MODERATE' ? 'MEDIUM' : ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'].includes(dbSev) ? dbSev : 'UNKNOWN'
        findings.push({
          scanner: 'OSV',
          id: vuln.id || 'UNKNOWN',
          packageName: name,
          installedVersion: version,
          fixedVersion: fixedVersion || '—',
          severity,
          file: lockfile,
          title: vuln.summary || vuln.details?.slice(0, 120) || '',
          advisoryUrl: `https://osv.dev/vulnerability/${encodeURIComponent(vuln.id || '')}`,
        })
      }
    }
  }
  return findings
}

function normalizeTrivyFindings(parsed) {
  if (!parsed || !Array.isArray(parsed.Results)) return []
  const findings = []
  for (const result of parsed.Results) {
    const target = result.Target || 'workspace'
    for (const v of result.Vulnerabilities || []) {
      const cvssEntries = Object.values(v.CVSS || {})
      const scores = cvssEntries.flatMap((e) => [e?.V3Score, e?.V2Score]).filter((s) => typeof s === 'number')
      const cvss = scores.length > 0 ? Math.max(...scores).toFixed(1) : null
      findings.push({
        scanner: 'Trivy',
        id: v.VulnerabilityID || 'UNKNOWN',
        packageName: v.PkgName || 'unknown',
        installedVersion: v.InstalledVersion || 'unknown',
        fixedVersion: v.FixedVersion || '—',
        severity: (v.Severity || 'UNKNOWN').toUpperCase(),
        cvss,
        file: target,
        title: v.Title || '',
        advisoryUrl: v.PrimaryURL || `https://avd.aquasec.com/nvd/${encodeURIComponent((v.VulnerabilityID || '').toLowerCase())}`,
      })
    }
  }
  return findings
}

// Lockfiles osv-scanner cannot read: bun.lockb is binary (Bun 1.2+ writes the text bun.lock instead).
const OSV_UNREADABLE_LOCKFILES = new Set(['bun.lockb'])

export async function runOsvScanner(config) {
  const osvLockfiles = config.lockfiles.filter((lf) => !OSV_UNREADABLE_LOCKFILES.has(lf))
  if (config.checks.osv?.enabled && osvLockfiles.length === 0) {
    return {
      check: {
        id: 'osv',
        label: 'OSV-Scanner',
        status: 'skipped',
        durationMs: 0,
        summary: 'Only bun.lockb found, which osv-scanner cannot read; run "bun install --save-text-lockfile" to get bun.lock',
        command: '',
        output: '',
      },
      findings: [],
    }
  }
  if (!config.checks.osv?.enabled) {
    return {
      check: {
        id: 'osv',
        label: 'OSV-Scanner',
        status: 'skipped',
        durationMs: 0,
        summary: config.lockfiles.length === 0 ? 'No supported lockfiles found' : 'Skipped (--fast or disabled)',
        command: '',
        output: '',
      },
      findings: [],
    }
  }

  const localBin = await whichTool('osv-scanner')
  const dockerBin = config.docker.enabled ? await whichTool('docker') : null
  const secArgs = dockerBin ? dockerSecurityArgs(config.rootDir) : null

  if (!localBin && (!dockerBin || !secArgs)) {
    return {
      check: {
        id: 'osv',
        label: 'OSV-Scanner',
        status: 'skipped',
        durationMs: 0,
        summary: 'Neither osv-scanner nor Docker is available',
        command: '',
        output: 'Install via `brew install osv-scanner` or enable Docker.',
      },
      findings: [],
    }
  }

  const allFindings = []
  let totalDuration = 0
  let lastCmd = ''
  const errors = []

  for (const lf of osvLockfiles) {
    const cmd = localBin || dockerBin
    const args = localBin
      ? ['scan', '--format', 'json', '-L', lf]
      : [...secArgs, OSV_IMAGE, 'scan', '--format', 'json', '-L', `/workspace/${lf}`]
    lastCmd = `${cmd} ${args.join(' ')}`
    const res = await execCmd(cmd, args, { cwd: config.rootDir, timeoutMs: 180_000 })
    totalDuration += res.durationMs
    if (res.stdout.trim().startsWith('{')) {
      try {
        const parsed = normalizeOsvFindings(lf, res.stdout)
        allFindings.push(...parsed)
        // osv-scanner exits 1 on findings, non-1 on fatal scan error
        if (res.exitCode > 1) {
          errors.push(`${lf}: ${res.stderr.trim() || `Exit ${res.exitCode}`}`)
        }
      } catch (err) {
        errors.push(`${lf}: Failed to parse OSV JSON (${err.message})`)
      }
    } else if (res.exitCode !== 0) {
      errors.push(`${lf}: ${res.stderr.trim() || `Exit ${res.exitCode}`}`)
    }
  }

  const hasCritHigh = allFindings.some((f) => f.severity === 'CRITICAL' || f.severity === 'HIGH')
  const status = errors.length > 0 && allFindings.length === 0 ? 'warning' : hasCritHigh ? 'failed' : allFindings.length > 0 ? 'warning' : 'passed'

  return {
    check: {
      id: 'osv',
      label: `OSV-Scanner (${localBin ? 'Local' : 'Docker'})`,
      status,
      durationMs: totalDuration,
      summary:
        errors.length > 0 && allFindings.length === 0
          ? errors[0]
          : allFindings.length === 0
            ? `0 vulnerabilities across ${osvLockfiles.length} lockfile(s)`
            : `${allFindings.length} vulnerabilities found`,
      command: lastCmd,
      output: errors.join('\n') || `${allFindings.length} finding(s) parsed from ${osvLockfiles.join(', ')}`,
    },
    findings: allFindings,
  }
}

export async function runTrivyScanner(config) {
  if (!config.checks.trivy?.enabled) {
    return {
      check: {
        id: 'trivy',
        label: 'Trivy Security Scan',
        status: 'skipped',
        durationMs: 0,
        summary: 'Skipped (--fast or disabled)',
        command: '',
        output: '',
      },
      findings: [],
    }
  }

  const started = Date.now()
  const scan = await runTrivyScan(config, { scanner: 'vuln', timeoutMs: 240_000 })
  if (!scan.scannerUsed) {
    return {
      check: {
        id: 'trivy',
        label: 'Trivy Security Scan',
        status: 'skipped',
        durationMs: 0,
        summary: scan.error || 'Neither trivy nor Docker is available',
        command: '',
        output: 'Install via `brew install trivy` or enable Docker.',
      },
      findings: [],
    }
  }

  const findings = scan.parsed ? normalizeTrivyFindings(scan.parsed) : []
  const parseErr = scan.error || ''
  const hasCritHigh = findings.some((f) => f.severity === 'CRITICAL' || f.severity === 'HIGH')
  const status = parseErr ? 'warning' : hasCritHigh ? 'failed' : findings.length > 0 ? 'warning' : 'passed'

  return {
    check: {
      id: 'trivy',
      label: `Trivy (${scan.scannerUsed === 'trivy-local' ? 'Local' : 'Docker'})`,
      status,
      durationMs: Date.now() - started,
      summary: parseErr
        ? parseErr.slice(0, 120)
        : findings.length === 0
          ? '0 vulnerabilities found'
          : `${findings.length} vulnerabilities found`,
      command: scan.command,
      output: parseErr || `${findings.length} finding(s) from Trivy fs scan`,
    },
    findings,
  }
}

// MARK: - SonarQube Quality Gate

// SonarQube Server REST APIs enforce a hard 10,000 result window (p * ps <= 10000)
const SONAR_API_MAX_WINDOW = 10_000

async function fetchSonarPaged(buildPageUrl, headers, arrayKey, { pageSize = 100, maxItems = SONAR_API_MAX_WINDOW } = {}) {
  try {
    const ceiling = Math.min(maxItems, SONAR_API_MAX_WINDOW)
    const firstRes = await fetchWithTimeout(buildPageUrl(1, pageSize), { headers })
    if (!firstRes || !firstRes.ok) return null
    const firstData = await firstRes.json().catch(() => null)
    if (!firstData) return null

    const firstItems = Array.isArray(firstData[arrayKey]) ? firstData[arrayKey] : []
    const total = Number(firstData.paging?.total ?? firstData.total ?? firstItems.length)
    const targetTotal = Math.min(total, ceiling)
    const totalPages = Math.min(Math.ceil(targetTotal / pageSize), Math.floor(SONAR_API_MAX_WINDOW / pageSize))
    const collected = [...firstItems]

    if (totalPages > 1 && firstItems.length > 0) {
      for (let startPage = 2; startPage <= totalPages; startPage += 4) {
        const pageNums = []
        for (let p = startPage; p < startPage + 4 && p <= totalPages; p += 1) pageNums.push(p)
        const batch = await Promise.all(
          pageNums.map((p) =>
            fetchWithTimeout(buildPageUrl(p, pageSize), { headers })
              .then((res) => (res && res.ok ? res.json().catch(() => null) : null))
              .catch(() => null),
          ),
        )
        for (const pageData of batch) {
          if (!pageData || !Array.isArray(pageData[arrayKey])) continue
          collected.push(...pageData[arrayKey])
        }
        if (collected.length >= ceiling) break
      }
    }

    return {
      total,
      items: collected.slice(0, ceiling),
      raw: firstData,
    }
  } catch {
    return null
  }
}

export async function runSonarQube(config) {
  if (!config.checks.sonarqube?.enabled) {
    return {
      check: {
        id: 'sonarqube',
        label: 'SonarQube',
        status: 'skipped',
        durationMs: 0,
        summary: 'Skipped (--fast or disabled)',
        command: '',
        output: '',
      },
      sonar: null,
    }
  }

  const pm = config.packageManager
  const { hostUrl, projectKey, token, blockedReason, branch = '' } = config.sonarqube
  const branchParam = branch ? `&branch=${encodeURIComponent(branch)}` : ''
  if (blockedReason) {
    return {
      check: {
        id: 'sonarqube',
        label: 'SonarQube Quality Gate',
        status: 'warning',
        durationMs: 0,
        summary: 'SONAR_TOKEN was not sent: the server is not trusted',
        command: '',
        output: blockedReason,
      },
      sonar: null,
    }
  }
  if (!hostUrl || !token || !projectKey) {
    return {
      check: {
        id: 'sonarqube',
        label: 'SonarQube Quality Gate',
        status: 'skipped',
        durationMs: 0,
        summary: 'Not configured (set SONAR_HOST_URL, SONAR_TOKEN, SONAR_PROJECT_KEY)',
        command: '',
        output: 'Set SONAR_HOST_URL, SONAR_PROJECT_KEY, and SONAR_TOKEN environment variables to fetch Quality Gate & metrics.',
      },
      sonar: null,
    }
  }

  const started = Date.now()
  const base = hostUrl.replace(/\/$/, '')
  const headers = { Authorization: `Bearer ${token}` }
  const dirKey = basename(config.rootDir) || ''
  const candidates = process.env.SONAR_PROJECT_KEY
    ? [projectKey]
    : Array.from(new Set([projectKey, dirKey].filter(Boolean)))

  try {
    let activeKey = candidates[0]
    let qgRes = null
    let branchMissing = false
    for (const candidate of candidates) {
      activeKey = candidate
      qgRes = await fetchWithTimeout(`${base}/api/qualitygates/project_status?projectKey=${encodeURIComponent(candidate)}${branchParam}`, { headers })
      if (qgRes.status !== 404) break
      // A 404 with a branch may mean the project exists but that branch was never analysed.
      if (branch) {
        const projectRes = await fetchWithTimeout(`${base}/api/qualitygates/project_status?projectKey=${encodeURIComponent(candidate)}`, { headers })
        if (projectRes.status !== 404) {
          branchMissing = true
          break
        }
      }
    }

    if (!qgRes.ok) {
      const errJson = await qgRes.json().catch(() => null)
      const apiMsg = errJson?.errors?.map((e) => e.msg).join('; ') || `HTTP ${qgRes.status}`
      const sonarCmd = pmRunScriptCmd(pm, 'report:sonar')
      const hint = branchMissing
        ? `Branch "${branch}" of project "${activeKey}" has no analysis on ${base}. Scan it with SONAR_BRANCH=${branch} (needs Developer Edition or SonarCloud), or unset SONAR_BRANCH.`
        : qgRes.status === 404
          ? `Project "${activeKey}" not found or not scanned yet on ${base}. Run "SONAR_TOKEN=<token> ${sonarCmd}" or set SONAR_PROJECT_KEY.`
          : qgRes.status === 401 || qgRes.status === 403
            ? `Authentication failed (${apiMsg}). Verify SONAR_TOKEN permissions.`
            : apiMsg
      return {
        check: {
          id: 'sonarqube',
          label: 'SonarQube Quality Gate',
          status: 'warning',
          durationMs: Date.now() - started,
          summary: branchMissing
            ? `Branch "${branch}" not found in project "${activeKey}"`
            : qgRes.status === 404
              ? `Project "${activeKey}" not found / not scanned yet`
              : `SonarQube HTTP ${qgRes.status}: ${apiMsg}`,
          command: `GET ${base}/api/qualitygates/project_status?projectKey=${activeKey}${branchParam}`,
          output: `${hint}\nChecked projectKey(s): ${candidates.join(', ')}`,
        },
        sonar: null,
      }
    }

    const metricKeys = [
      'bugs',
      'vulnerabilities',
      'code_smells',
      'coverage',
      'duplicated_lines_density',
      'security_hotspots',
      'reliability_rating',
      'security_rating',
      'sqale_rating',
      'sqale_index',
      'ncloc',
    ].join(',')
    const [msRes, issuesPaged, treePaged, hotspotsPaged] = await Promise.all([
      fetchWithTimeout(`${base}/api/measures/component?component=${encodeURIComponent(activeKey)}&metricKeys=${metricKeys}${branchParam}`, { headers }),
      fetchSonarPaged(
        (p, ps) =>
          `${base}/api/issues/search?componentKeys=${encodeURIComponent(activeKey)}${branchParam}&resolved=false&s=SEVERITY&asc=false&p=${p}&ps=${ps}`,
        headers,
        'issues',
        { pageSize: 100, maxItems: SONAR_API_MAX_WINDOW },
      ),
      fetchSonarPaged(
        (p, ps) =>
          `${base}/api/measures/component_tree?component=${encodeURIComponent(activeKey)}${branchParam}&metricKeys=coverage,uncovered_lines,lines_to_cover,ncloc&qualifiers=FIL&s=metric&metricSort=coverage&metricSortFilter=withMeasuresOnly&asc=true&p=${p}&ps=${ps}`,
        headers,
        'components',
        { pageSize: 100, maxItems: SONAR_API_MAX_WINDOW },
      ),
      fetchSonarPaged(
        (p, ps) => `${base}/api/hotspots/search?projectKey=${encodeURIComponent(activeKey)}${branchParam}&status=TO_REVIEW&p=${p}&ps=${ps}`,
        headers,
        'hotspots',
        { pageSize: 100, maxItems: SONAR_API_MAX_WINDOW },
      ),
    ])
    const qgData = await qgRes.json()
    const msData = msRes.ok ? await msRes.json() : {}
    const measures = {}
    for (const m of msData.component?.measures || []) {
      measures[m.metric] = m.value
    }
    const conditions = (qgData.projectStatus?.conditions || []).map((c) => ({
      metricKey: c.metricKey,
      status: c.status,
      actualValue: c.actualValue,
      errorThreshold: c.errorThreshold,
      comparator: c.comparator,
    }))
    const issues = (issuesPaged?.items || []).map((iss) => ({
      key: iss.key,
      severity: iss.severity,
      type: iss.type,
      message: iss.message,
      file: (iss.component || '').replace(`${activeKey}:`, ''),
      line: iss.line ?? null,
      effort: iss.effort || '',
      rule: iss.rule || '',
    }))
    const parsedTreeFiles = (treePaged?.items || [])
      .map((c) => {
        const mMap = {}
        for (const m of c.measures || []) {
          mMap[m.metric] = m.value
        }
        const covVal = mMap.coverage
        const linesToCover = Number(mMap.lines_to_cover ?? 0)
        if (covVal === undefined || covVal === null || covVal === '' || linesToCover === 0) return null
        const coverage = Number(covVal)
        if (Number.isNaN(coverage)) return null
        return {
          file: (c.key || '').replace(`${activeKey}:`, ''),
          coverage,
          uncoveredLines: Number(mMap.uncovered_lines ?? 0),
          linesToCover,
          ncloc: Number(mMap.ncloc ?? 0),
        }
      })
      .filter((item) => item && item.coverage < 100)
    const srcLowCov = parsedTreeFiles.filter((item) => item.file.startsWith('src/'))
    const lowCoverageFiles = (srcLowCov.length > 0 ? srcLowCov : parsedTreeFiles).sort(
      (a, b) => a.coverage - b.coverage || b.uncoveredLines - a.uncoveredLines,
    )
    const hotspots = {
      total: hotspotsPaged?.total ?? (hotspotsPaged?.items?.length || 0),
      items: (hotspotsPaged?.items || []).map((h) => ({
        key: h.key,
        message: h.message,
        file: (h.component || '').replace(`${activeKey}:`, ''),
        line: h.line ?? null,
        vulnerabilityProbability: h.vulnerabilityProbability || 'MEDIUM',
        securityCategory: h.securityCategory || '',
      })),
    }
    const qgStatus = qgData.projectStatus?.status || 'UNKNOWN'
    // NONE: no gate was computed, because nothing was analysed yet or no quality gate is assigned. Only ERROR fails.
    const noGate = qgStatus === 'NONE' || qgStatus === 'UNKNOWN'
    const where = branch ? ` branch "${branch}"` : ' the main branch'
    return {
      check: {
        id: 'sonarqube',
        label: 'SonarQube Quality Gate',
        status: qgStatus === 'OK' ? 'passed' : qgStatus === 'ERROR' ? 'failed' : 'warning',
        durationMs: Date.now() - started,
        summary: noGate
          ? `Quality Gate: ${qgStatus} — no gate result for${where}: not analysed yet or no quality gate assigned${branch ? '' : ' (set SONAR_BRANCH for another branch)'}`
          : `Quality Gate: ${qgStatus} · Bugs: ${measures.bugs ?? 0} · Vulnerabilities: ${measures.vulnerabilities ?? 0} · Smells: ${measures.code_smells ?? 0}`,
        command: `GET ${base}/api/qualitygates/project_status?projectKey=${activeKey}${branchParam}`,
        output: JSON.stringify(
          {
            projectKey: activeKey,
            qualityGate: qgStatus,
            measures,
            openIssuesTotal: issuesPaged?.total ?? issues.length,
            lowCoverageFilesCount: lowCoverageFiles.length,
            hotspotsTotal: hotspots.total,
          },
          null,
          2,
        ),
      },
      sonar: {
        qualityGate: qgStatus,
        measures,
        conditions,
        openIssuesTotal: issuesPaged?.total ?? null,
        issues,
        lowCoverageFiles,
        hotspots,
        hostUrl: base,
        projectKey: activeKey,
        branch: branch || null,
      },
    }
  } catch (err) {
    return {
      check: {
        id: 'sonarqube',
        label: 'SonarQube Quality Gate',
        status: 'warning',
        durationMs: Date.now() - started,
        summary: `Connection failed: ${err.message}`,
        command: `GET ${base}/api/qualitygates/project_status`,
        output: `Could not reach ${base}. Is SonarQube running?\n${err.message}`,
      },
      sonar: null,
    }
  }
}

// MARK: - Repository Hygiene

const SOURCE_EXTENSIONS = {
  js: ['.js', '.mjs', '.cjs', '.ts', '.mts', '.cts', '.jsx', '.tsx', '.vue', '.svelte'],
  go: ['.go'],
  python: ['.py'],
  php: ['.php'],
  ruby: ['.rb', '.erb'],
  rust: ['.rs'],
  java: ['.java', '.kt', '.kts', '.groovy', '.scala'],
  dart: ['.dart'],
}
// Dependencies and fixtures can sit at any depth; build output and virtualenvs only at the project root, so a
// package named build, out or target inside the sources still counts.
const DEPENDENCY_DIRS = /(?:^|\/)(?:node_modules|vendor|testdata|fixtures|__pycache__)\//
const ROOT_OUTPUT_DIRS = /^(?:dist|build|out|target|coverage|\.venv|venv|\.dart_tool)\//
const TEST_PATH_RE =
  /(?:^|\/)(?:tests?|spec|__tests__)\/|\.(?:test|spec)\.[^/]+$|_test\.(?:go|py|dart|[cm]?[jt]sx?)$|(?:^|\/)test_[^/]+\.py$|_spec\.rb$|Tests?\.(?:java|kt)$/

export function isTestPath(relPath) {
  return TEST_PATH_RE.test(relPath)
}

// Paths that are never the project's own code: dependencies, build output, and the given folders (the report's
// scripts and output, which live inside the project).
function isNonSourcePath(relPath, excludedDirs = []) {
  if (DEPENDENCY_DIRS.test(relPath) || ROOT_OUTPUT_DIRS.test(relPath)) return true
  return excludedDirs.some((dir) => relPath.startsWith(`${dir}/`))
}

// A source file is code in the stack's language under one of its source folders; for stacks whose sources sit at
// the root (Go, Python, Deno) any such file outside non-source folders counts.
export function isSourcePath(relPath, stack = {}, excludedDirs = []) {
  if (isTestPath(relPath) || isNonSourcePath(relPath, excludedDirs)) return false
  const exts = SOURCE_EXTENSIONS[stack.language] || SOURCE_EXTENSIONS.js
  if (!exts.includes(extname(relPath).toLowerCase())) return false
  const dirs = stack.sourceDirs?.length ? stack.sourceDirs : ['src', 'app', 'lib']
  return dirs.some((dir) => dir === '.' || relPath.startsWith(`${dir.replace(/\/+$/, '')}/`))
}

export function isProjectTestPath(relPath, excludedDirs = []) {
  return isTestPath(relPath) && !isNonSourcePath(relPath, excludedDirs)
}

export async function runRepoInsights(config) {
  const started = Date.now()
  let trackedPaths = await getTrackedFiles(config.rootDir)
  if (trackedPaths.length === 0) {
    trackedPaths = walkFiles(config.rootDir, { skipEnvFiles: true }).map((f) => toPosixRel(config.rootDir, f.path))
  }

  const extCounts = new Map()
  const largestFiles = []
  let srcCount = 0
  let testCount = 0
  const excludedDirs = [relativeInside(config.rootDir, REPORT_SCRIPTS_DIR), relativeInside(config.rootDir, config.outDir)].filter(Boolean)

  for (const rel of trackedPaths) {
    const posixRel = rel.replace(/\\/g, '/')
    const abs = join(config.rootDir, posixRel)
    if (!existsSync(abs)) continue
    let size
    try {
      size = statSync(abs).size
    } catch {
      continue
    }
    const ext = extname(posixRel).toLowerCase() || '(no-ext)'
    const prev = extCounts.get(ext) || { ext, count: 0, bytes: 0 }
    prev.count += 1
    prev.bytes += size
    extCounts.set(ext, prev)
    largestFiles.push({ file: posixRel, size })
    if (isSourcePath(posixRel, config.stack, excludedDirs)) srcCount += 1
    if (isProjectTestPath(posixRel, excludedDirs)) testCount += 1
  }

  largestFiles.sort((a, b) => b.size - a.size)
  const fileBreakdown = Array.from(extCounts.values()).sort((a, b) => b.count - a.count)
  const listCap = config.limits?.maxListItems > 0 ? config.limits.maxListItems : Infinity

  let keyStack = []
  const pkgPath = join(config.rootDir, 'package.json')
  if (existsSync(pkgPath)) {
    const pkg = readJsonSafe(pkgPath)
    if (pkg) {
      const allDeps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) }
      const interesting = [
        'vue',
        'react',
        'next',
        'nuxt',
        'svelte',
        'vuetify',
        'vite',
        'pinia',
        'vue-router',
        'typescript',
        'vitest',
        'jest',
        'eslint',
        'prettier',
        'axios',
        'zod',
        'hono',
        'express',
        'fastify',
        'prisma',
      ]
      keyStack = interesting.filter((k) => allDeps[k]).map((k) => ({ name: k, version: allDeps[k] }))
    }
  }

  const distRel = config.checks?.bundle?.distDir || 'dist'
  const distDir = join(config.rootDir, distRel)
  let distInfo = null
  if (existsSync(distDir)) {
    const distFiles = walkFiles(distDir)
    const totalBytes = distFiles.reduce((sum, f) => sum + f.size, 0)
    const largestAssets = distFiles
      .map((f) => ({ file: toPosixRel(config.rootDir, f.path), size: f.size }))
      .sort((a, b) => b.size - a.size)
    distInfo = { fileCount: distFiles.length, totalBytes, largestAssets: largestAssets.slice(0, listCap) }
  }

  return {
    check: {
      id: 'hygiene',
      label: 'Repository Hygiene',
      status: config.lockfiles.length > 0 ? 'passed' : 'warning',
      durationMs: Date.now() - started,
      summary: `${trackedPaths.length} files (${srcCount} src · ${testCount} tests)${config.project.dependenciesCount === null ? '' : ` · ${config.project.dependenciesCount} deps`}`,
      command: 'git ls-files + package.json + build audit',
      output: `Lockfiles: ${config.lockfiles.join(', ') || 'none'}\nPackage Manager: ${config.packageManager}`,
    },
    insights: {
      trackedCount: trackedPaths.length,
      srcCount,
      testCount,
      fileBreakdown: fileBreakdown.slice(0, listCap),
      largestFiles: largestFiles.slice(0, listCap),
      keyStack,
      distInfo,
    },
  }
}

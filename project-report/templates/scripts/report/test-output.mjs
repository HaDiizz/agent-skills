// MARK: - Helpers

const toInt = (value) => (value === undefined || value === null || value === '' ? 0 : Number.parseInt(value, 10) || 0)

function lastMatch(text, re) {
  const flags = re.flags.includes('g') ? re.flags : `${re.flags}g`
  let found = null
  for (const m of String(text || '').matchAll(new RegExp(re.source, flags))) found = m
  return found
}

function countsFromPairs(text, re) {
  const counts = {}
  for (const m of String(text || '').matchAll(re)) counts[m[2].toLowerCase()] = (counts[m[2].toLowerCase()] || 0) + toInt(m[1])
  return counts
}

export function emptyMetrics() {
  return {
    totalTests: 0,
    passedTests: 0,
    failedTests: 0,
    skippedTests: 0,
    totalSuites: 0,
    passedSuites: 0,
    failedSuites: 0,
    slowestSuites: [],
    failedCases: [],
    lowCoverageFiles: [],
    coverage: null,
  }
}

function metricsFrom({ passed = 0, failed = 0, skipped = 0, total = null, suites = null }) {
  const metrics = emptyMetrics()
  metrics.passedTests = passed
  metrics.failedTests = failed
  metrics.skippedTests = skipped
  metrics.totalTests = total ?? passed + failed + skipped
  if (suites) Object.assign(metrics, suites)
  return metrics
}

// MARK: - Per-Runner Summaries

const PARSERS = {
  vitest(text) {
    const files = text.match(/Test Files\s+(?:(\d+)\s+failed\s*\|\s*)?(?:(\d+)\s+passed\s*)?\((\d+)\)/)
    const tests = text.match(/Tests\s+(?:(\d+)\s+failed\s*\|\s*)?(?:(\d+)\s+passed\s*)?(?:\|\s*(\d+)\s+skipped\s*)?\((\d+)\)/)
    if (!tests) return null
    return metricsFrom({
      failed: toInt(tests[1]),
      passed: toInt(tests[2]),
      skipped: toInt(tests[3]),
      total: toInt(tests[4]),
      suites: { failedSuites: toInt(files?.[1]), passedSuites: toInt(files?.[2]), totalSuites: toInt(files?.[3]) },
    })
  },

  jest(text) {
    const tests = lastMatch(text, /^Tests:\s+(.+?)(\d+) total/m)
    if (!tests) return null
    const c = countsFromPairs(tests[1], /(\d+) (failed|skipped|todo|passed|pending)/g)
    const suites = lastMatch(text, /^Test Suites:\s+(.+?)(\d+) total/m)
    const s = suites ? countsFromPairs(suites[1], /(\d+) (failed|skipped|passed)/g) : {}
    return metricsFrom({
      passed: c.passed || 0,
      failed: c.failed || 0,
      skipped: (c.skipped || 0) + (c.todo || 0) + (c.pending || 0),
      total: toInt(tests[2]),
      suites: suites ? { totalSuites: toInt(suites[2]), passedSuites: s.passed || 0, failedSuites: s.failed || 0 } : null,
    })
  },

  angular(text) {
    const karma = lastMatch(text, /Executed (\d+) of (\d+)(?: \((\d+) FAILED\))?(?: \(skipped (\d+)\))?/)
    if (karma) {
      const failed = toInt(karma[3])
      const skipped = toInt(karma[4])
      return metricsFrom({ passed: toInt(karma[1]) - failed, failed, skipped, total: toInt(karma[2]) })
    }
    return PARSERS.vitest(text) || PARSERS.jest(text)
  },

  pytest(text) {
    const line = lastMatch(text, /^=+ (.*\b(?:passed|failed|error|errors|skipped|no tests ran)\b.*) in [\d.]+s.* =+$/m)
    if (!line) return null
    const c = countsFromPairs(line[1], /(\d+) (passed|failed|errors?|skipped|xfailed|xpassed|deselected)/g)
    return metricsFrom({
      passed: (c.passed || 0) + (c.xpassed || 0),
      failed: (c.failed || 0) + (c.error || 0) + (c.errors || 0),
      skipped: (c.skipped || 0) + (c.xfailed || 0),
    })
  },

  django(text) {
    const ran = lastMatch(text, /^Ran (\d+) tests? in/m)
    if (!ran) return null
    const total = toInt(ran[1])
    const status = lastMatch(text, /^(?:OK|FAILED)(?: \((.+)\))?$/m)?.[1] || ''
    const failed = toInt(status.match(/failures=(\d+)/)?.[1]) + toInt(status.match(/errors=(\d+)/)?.[1])
    const skipped = toInt(status.match(/skipped=(\d+)/)?.[1])
    return metricsFrom({ passed: total - failed - skipped, failed, skipped, total })
  },

  phpunit(text) {
    const ok = lastMatch(text, /^OK \((\d+) tests?, \d+ assertions?\)/m)
    if (ok) return metricsFrom({ passed: toInt(ok[1]), total: toInt(ok[1]) })
    const summary = lastMatch(text, /^Tests: (\d+), Assertions: \d+(.*)$/m)
    if (summary) {
      const rest = summary[2]
      const failed = toInt(rest.match(/Failures: (\d+)/)?.[1]) + toInt(rest.match(/Errors: (\d+)/)?.[1])
      const skipped = toInt(rest.match(/Skipped: (\d+)/)?.[1]) + toInt(rest.match(/Incomplete: (\d+)/)?.[1])
      const total = toInt(summary[1])
      return metricsFrom({ passed: total - failed - skipped, failed, skipped, total })
    }
    // Pest / Laravel (Collision): "Tests:    2 failed, 1 skipped, 10 passed (30 assertions)"
    const pest = lastMatch(text, /^\s*Tests:\s+(.+?)\(\d+ assertions?\)/m)
    if (!pest) return null
    const c = countsFromPairs(pest[1], /(\d+) (failed|skipped|passed|risky|incomplete|todo)/g)
    return metricsFrom({
      passed: (c.passed || 0) + (c.risky || 0),
      failed: c.failed || 0,
      skipped: (c.skipped || 0) + (c.incomplete || 0) + (c.todo || 0),
    })
  },

  cargo(text) {
    const lines = [...String(text).matchAll(/test result: \w+\. (\d+) passed; (\d+) failed; (\d+) ignored/g)]
    if (lines.length === 0) return null
    return metricsFrom({
      passed: lines.reduce((sum, m) => sum + toInt(m[1]), 0),
      failed: lines.reduce((sum, m) => sum + toInt(m[2]), 0),
      skipped: lines.reduce((sum, m) => sum + toInt(m[3]), 0),
    })
  },

  maven(text) {
    const m = lastMatch(text, /Tests run: (\d+), Failures: (\d+), Errors: (\d+), Skipped: (\d+)/)
    if (!m) return null
    const total = toInt(m[1])
    const failed = toInt(m[2]) + toInt(m[3])
    const skipped = toInt(m[4])
    return metricsFrom({ passed: total - failed - skipped, failed, skipped, total })
  },

  rspec(text) {
    const m = lastMatch(text, /^(\d+) examples?, (\d+) failures?(?:, (\d+) pending)?/m)
    if (!m) return null
    const total = toInt(m[1])
    const failed = toInt(m[2])
    const skipped = toInt(m[3])
    return metricsFrom({ passed: total - failed - skipped, failed, skipped, total })
  },

  // bun test prints its summary on stderr: " 5 pass", " 1 fail", " 1 skip", " 1 todo", "Ran 8 tests across 2 files."
  bun(text) {
    const ran = lastMatch(text, /^Ran (\d+) tests? across (\d+) files?/m)
    const count = (word) => toInt(lastMatch(text, new RegExp(`^\\s*(\\d+) ${word}$`, 'm'))?.[1])
    if (!ran && !/^\s*\d+ (?:pass|fail)$/m.test(text)) return null
    const metrics = metricsFrom({
      passed: count('pass'),
      failed: count('fail'),
      skipped: count('skip') + count('todo'),
      total: ran ? toInt(ran[1]) : null,
      suites: ran ? { totalSuites: toInt(ran[2]) } : null,
    })
    metrics.failedCases = [...String(text).matchAll(/^\(fail\) (.+?)(?: \[[\d.]+m?s\])?$/gm)].map((m) => ({ file: '', title: m[1], message: '' }))
    return metrics
  },

  // "ok | 5 passed (2 steps) | 1 failed | 2 ignored (40ms)" or the older "test result: ok. 5 passed; 1 failed; 2 ignored"
  deno(text) {
    const line = lastMatch(text, /^(?:ok|FAILED) \|(.+)$/m) || lastMatch(text, /^test result: \w+\.(.+)$/m)
    if (!line) return null
    const num = (word) => toInt(line[1].match(new RegExp(`(\\d+) ${word}`))?.[1])
    const metrics = metricsFrom({ passed: num('passed'), failed: num('failed'), skipped: num('ignored') })
    const failures = String(text).split(/^FAILURES\s*$/m)[1] || ''
    metrics.failedCases = [...failures.matchAll(/^(.+?) => (\S+?):\d+:\d+$/gm)].map((m) => ({ file: m[2].replace(/^\.\//, ''), title: m[1].trim(), message: '' }))
    return metrics
  },

  minitest(text) {
    const m = lastMatch(text, /^(\d+) (?:runs|tests), \d+ assertions, (\d+) failures, (\d+) errors, (\d+) skips/m)
    if (!m) return null
    const total = toInt(m[1])
    const failed = toInt(m[2]) + toInt(m[3])
    const skipped = toInt(m[4])
    return metricsFrom({ passed: total - failed - skipped, failed, skipped, total })
  },
}

// MARK: - Public API

export function parseTestSummary(runner, text) {
  const parser = PARSERS[runner]
  if (parser) return parser(String(text || ''))
  for (const fallback of ['vitest', 'jest', 'pytest', 'phpunit', 'cargo', 'maven', 'rspec', 'minitest', 'bun', 'deno']) {
    const metrics = PARSERS[fallback](String(text || ''))
    if (metrics) return metrics
  }
  return null
}

// Coverage totals printed by the common text reporters. Only the line percentage is known for most of them.
export function parseCoverageText(text) {
  const source = String(text || '')
  const istanbul = source.match(/All files\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)/)
  if (istanbul) {
    return {
      statements: Number.parseFloat(istanbul[1]),
      branches: Number.parseFloat(istanbul[2]),
      functions: Number.parseFloat(istanbul[3]),
      lines: Number.parseFloat(istanbul[4]),
    }
  }
  const pytestCov = lastMatch(source, /^TOTAL\s+\d+\s+\d+(?:\s+\d+\s+\d+)?\s+(\d+(?:\.\d+)?)%/m)
  if (pytestCov) return { statements: null, branches: null, functions: null, lines: Number.parseFloat(pytestCov[1]) }
  const goTotal = lastMatch(source, /^total:\s+\(statements\)\s+([\d.]+)%/m)
  if (goTotal) return { statements: Number.parseFloat(goTotal[1]), branches: null, functions: null, lines: null }
  return null
}

// `go test -json` emits one event per line. Builds the metrics and a readable log from the events. Package
// paths are shown relative to the module (internal/store rather than example.com/app/internal/store).
export function parseGoTestJson(stdout, modulePath = '') {
  const metrics = emptyMetrics()
  const packages = new Map()
  const testsPerPackage = new Map()
  const pkgLabel = (pkg) => {
    const name = String(pkg || '')
    if (!modulePath) return name
    if (name === modulePath) return '.'
    return name.startsWith(`${modulePath}/`) ? name.slice(modulePath.length + 1) : name
  }
  const outputByTest = new Map()
  const log = []
  let sawEvent = false

  for (const line of String(stdout || '').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('{')) {
      if (trimmed) log.push(trimmed)
      continue
    }
    let ev
    try {
      ev = JSON.parse(trimmed)
    } catch {
      continue
    }
    sawEvent = true
    const key = `${ev.Package || ''}::${ev.Test || ''}`
    if (ev.Action === 'output' && ev.Output) {
      log.push(ev.Output.replace(/\n$/, ''))
      if (ev.Test) outputByTest.set(key, (outputByTest.get(key) || '') + ev.Output)
      continue
    }
    if (!['pass', 'fail', 'skip'].includes(ev.Action)) continue
    if (ev.Test) {
      if (ev.Test.includes('/')) continue
      metrics.totalTests += 1
      testsPerPackage.set(ev.Package, (testsPerPackage.get(ev.Package) || 0) + 1)
      if (ev.Action === 'pass') metrics.passedTests += 1
      else if (ev.Action === 'skip') metrics.skippedTests += 1
      else {
        metrics.failedTests += 1
        metrics.failedCases.push({ file: pkgLabel(ev.Package), title: ev.Test, message: (outputByTest.get(key) || '').trim().slice(-2000) })
      }
    } else if (ev.Package) {
      packages.set(ev.Package, { action: ev.Action, elapsed: ev.Elapsed || 0 })
    }
  }
  if (!sawEvent) return { metrics: null, log: log.join('\n') }

  for (const [pkg, info] of packages) {
    if (info.action === 'skip') continue
    metrics.totalSuites += 1
    if (info.action === 'pass') metrics.passedSuites += 1
    else metrics.failedSuites += 1
    metrics.slowestSuites.push({
      file: pkgLabel(pkg),
      durationMs: Math.round(info.elapsed * 1000),
      tests: testsPerPackage.get(pkg) || 0,
      status: info.action === 'pass' ? 'passed' : 'failed',
    })
  }
  metrics.slowestSuites.sort((a, b) => b.durationMs - a.durationMs)
  return { metrics, log: log.join('\n') }
}

// `dart test --reporter json` and `flutter test --machine` share the JSON reporter protocol. Hidden tests are
// the "loading <file>" entries; a failed one means the file did not compile and is reported as a failure.
export function parseDartTestJson(stdout, rootDir = '') {
  const metrics = emptyMetrics()
  const suites = new Map()
  const tests = new Map()
  const errors = new Map()
  const log = []
  let sawEvent = false
  const relPath = (path) => {
    const text = String(path || '')
    const prefix = rootDir ? `${rootDir.replace(/\/+$/, '')}/` : ''
    return prefix && text.startsWith(prefix) ? text.slice(prefix.length) : text
  }

  for (const line of String(stdout || '').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('{')) continue
    let ev
    try {
      ev = JSON.parse(trimmed)
    } catch {
      continue
    }
    if (!ev || typeof ev.type !== 'string') continue
    sawEvent = true
    if (ev.type === 'suite' && ev.suite) suites.set(ev.suite.id, { file: relPath(ev.suite.path), start: null, end: 0, tests: 0, failed: false })
    else if (ev.type === 'testStart' && ev.test) {
      tests.set(ev.test.id, { name: ev.test.name, suiteID: ev.test.suiteID })
      const suite = suites.get(ev.test.suiteID)
      if (suite && suite.start === null) suite.start = ev.time
    } else if (ev.type === 'error') {
      errors.set(ev.testID, `${errors.get(ev.testID) || ''}${ev.error || ''}\n${ev.stackTrace || ''}`.trim())
      log.push(ev.error || '')
    } else if (ev.type === 'print') log.push(ev.message || '')
    else if (ev.type === 'testDone') {
      const test = tests.get(ev.testID) || { name: `test ${ev.testID}`, suiteID: null }
      const suite = suites.get(test.suiteID)
      if (suite) suite.end = Math.max(suite.end, ev.time || 0)
      const failed = ev.result === 'failure' || ev.result === 'error'
      if (ev.hidden && !failed) continue
      if (suite) {
        suite.tests += 1
        if (failed) suite.failed = true
      }
      metrics.totalTests += 1
      if (failed) {
        metrics.failedTests += 1
        metrics.failedCases.push({ file: suite?.file || '', title: test.name, message: (errors.get(ev.testID) || '').slice(-2000) })
      } else if (ev.skipped) metrics.skippedTests += 1
      else metrics.passedTests += 1
    }
  }
  if (!sawEvent) return { metrics: null, log: String(stdout || '').trim() }

  for (const suite of suites.values()) {
    metrics.totalSuites += 1
    if (suite.failed) metrics.failedSuites += 1
    else metrics.passedSuites += 1
    metrics.slowestSuites.push({
      file: suite.file,
      durationMs: Math.max(0, Math.round(suite.end - (suite.start ?? suite.end))),
      tests: suite.tests,
      status: suite.failed ? 'failed' : 'passed',
    })
  }
  metrics.slowestSuites.sort((a, b) => b.durationMs - a.durationMs)
  return { metrics, log: log.filter(Boolean).join('\n') }
}

// LCOV totals and per-file percentages (Bun, Flutter, Deno, and any lcov reporter).
export function parseLcov(text, rootDir = '') {
  const pct = (hit, found) => (found > 0 ? Math.round((hit / found) * 10_000) / 100 : null)
  const totals = { LF: 0, LH: 0, FNF: 0, FNH: 0, BRF: 0, BRH: 0 }
  const files = []
  let current = null
  const prefix = rootDir ? `${rootDir.replace(/\/+$/, '')}/` : ''
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trim()
    if (line.startsWith('SF:')) {
      let file = line.slice(3).replace(/^file:\/\//, '')
      if (prefix && file.startsWith(prefix)) file = file.slice(prefix.length)
      current = { file, LF: 0, LH: 0, FNF: 0, FNH: 0, BRF: 0, BRH: 0 }
    } else if (line === 'end_of_record' && current) {
      for (const key of Object.keys(totals)) totals[key] += current[key]
      files.push(current)
      current = null
    } else if (current) {
      const m = line.match(/^(LF|LH|FNF|FNH|BRF|BRH):(\d+)$/)
      if (m) current[m[1]] = Number(m[2])
    }
  }
  if (files.length === 0) return null
  const coverage = {
    statements: null,
    branches: pct(totals.BRH, totals.BRF),
    functions: pct(totals.FNH, totals.FNF),
    lines: pct(totals.LH, totals.LF),
  }
  const lowCoverageFiles = files
    .map((f) => {
      const row = { file: f.file, lines: pct(f.LH, f.LF), branches: pct(f.BRH, f.BRF), statements: null, functions: pct(f.FNH, f.FNF) }
      const known = [row.lines, row.branches, row.functions].filter((v) => v !== null)
      return { ...row, minPct: known.length > 0 ? Math.min(...known) : 100 }
    })
    .filter((row) => row.minPct < 100)
    .sort((a, b) => a.minPct - b.minPct)
  return { coverage, lowCoverageFiles }
}

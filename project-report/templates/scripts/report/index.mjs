#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadReportConfig, parseCliArgs } from './config.mjs'
import { generateMarkdownReport } from './exporters.mjs'
import { buildHtmlReport } from './html-builder.mjs'
import {
  getGitInfo,
  runOsvScanner,
  runRepoInsights,
  runSonarQube,
  runStandardCheck,
  runTrivyScanner,
  runUnitTests,
} from './runners.mjs'
import { runBundleAnalysis, runDependencyAudit, runSecretAndEnvCheck } from './runners-audit.mjs'
import { readPentestBaseline, runAppSecAudit } from './runners-pentest.mjs'
import { openInBrowser, sanitizeReportStrings } from './shared.mjs'

// MARK: - Aggregators

function computeSummary(checks, wallDurationMs) {
  let passed = 0
  let failed = 0
  let warnings = 0
  let skipped = 0
  let sumDurationMs = 0

  for (const c of checks) {
    sumDurationMs += c.durationMs || 0
    if (c.status === 'passed') passed += 1
    else if (c.status === 'failed') failed += 1
    else if (c.status === 'warning') warnings += 1
    else skipped += 1
  }

  const active = passed + failed + warnings
  const score = active === 0 ? 100 : Math.round(((passed + warnings * 0.5) / active) * 100)
  const gate = failed > 0 ? 'failed' : warnings > 0 ? 'warning' : 'passed'
  return {
    passed,
    failed,
    warnings,
    skipped,
    active,
    score,
    gate,
    totalDurationMs: wallDurationMs,
    sumDurationMs,
  }
}

function summarizeSecurity(vulns) {
  const counts = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0, UNKNOWN: 0 }
  for (const v of vulns) {
    const key = v.severity in counts ? v.severity : 'UNKNOWN'
    counts[key] += 1
  }
  return counts
}

// MARK: - Main Orchestration

async function main() {
  const wallStart = Date.now()
  const cliArgs = parseCliArgs(process.argv.slice(2))
  const config = await loadReportConfig(process.cwd(), cliArgs)
  console.log(`\n[project-report] Running checks for ${config.project.displayName} (${config.stack.label} · ${config.packageManager})...`)
  for (const warning of config.sonarqube.warnings) console.warn(`[project-report] ${warning}`)
  if (cliArgs.unknown.length > 0) console.warn(`[project-report] Ignoring unknown option(s): ${cliArgs.unknown.join(' ')}`)

  const [git, lintCheck, formatCheck, typeCheck, buildCheck] = await Promise.all([
    getGitInfo(config.rootDir),
    runStandardCheck('lint', config.checks.lint, config.rootDir),
    runStandardCheck('format', config.checks.format, config.rootDir),
    runStandardCheck('typecheck', config.checks.typecheck, config.rootDir),
    runStandardCheck('build', config.checks.build, config.rootDir),
  ])

  const [bundleResult, repoInsights] = await Promise.all([
    runBundleAnalysis(config),
    runRepoInsights(config),
  ])

  const testResult = await runUnitTests(config.checks.test, config.rootDir)

  const runSerializedTrivyScans = async () => {
    const trivyResult = await runTrivyScanner(config)
    const secretResult = await runSecretAndEnvCheck(config)
    const appsecResult = await runAppSecAudit(config)
    return { trivyResult, secretResult, appsecResult }
  }

  const [osvResult, trivyBundle, sonarResult, depsResult, pentestResult] = await Promise.all([
    runOsvScanner(config),
    runSerializedTrivyScans(),
    runSonarQube(config),
    runDependencyAudit(config),
    readPentestBaseline(config),
  ])

  const { trivyResult, secretResult, appsecResult } = trivyBundle

  const checks = [
    lintCheck,
    formatCheck,
    typeCheck,
    testResult.check,
    buildCheck,
    bundleResult.check,
    osvResult.check,
    trivyResult.check,
    secretResult.check,
    appsecResult.check,
    pentestResult.check,
    depsResult.check,
    sonarResult.check,
    repoInsights.check,
  ]

  const vulnerabilities = [...osvResult.findings, ...trivyResult.findings]
  const severityOrder = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3, UNKNOWN: 4 }
  vulnerabilities.sort((a, b) => (severityOrder[a.severity] ?? 9) - (severityOrder[b.severity] ?? 9))

  const wallDurationMs = Date.now() - wallStart

  const rawReport = {
    schemaVersion: '1.3.0',
    generatedAt: new Intl.DateTimeFormat('sv-SE', {
      dateStyle: 'short',
      timeStyle: 'medium',
      timeZone: config.timeZone,
    }).format(new Date()),
    lang: config.lang,
    packageManager: config.packageManager,
    stack: { id: config.stack.id, label: config.stack.label, language: config.stack.language, framework: config.stack.framework },
    lockfiles: config.lockfiles,
    project: config.project,
    sonarqubeKey: config.sonarqube.projectKey,
    sonarqubeTeamHint: config.sonarqube.teamHostHint,
    theme: config.theme,
    git,
    summary: computeSummary(checks, wallDurationMs),
    testMetrics: testResult.metrics,
    bundle: bundleResult.bundle,
    depsAudit: depsResult.depsAudit,
    secretScan: secretResult.secretScan,
    appsec: appsecResult.appsec,
    pentest: pentestResult.pentest,
    sonar: sonarResult.sonar,
    insights: repoInsights.insights,
    securitySummary: summarizeSecurity(vulnerabilities),
    vulnerabilities,
    checks,
  }
  // Reports get shared: no credentials and no absolute paths that name the local user.
  const report = sanitizeReportStrings(rawReport, { rootDir: config.rootDir })

  mkdirSync(config.outDir, { recursive: true })
  const markdownText = generateMarkdownReport(report)
  const htmlText = buildHtmlReport(report, markdownText)

  const htmlPath = join(config.outDir, 'project-report.html')
  const mdPath = join(config.outDir, 'project-report.md')
  const jsonPath = join(config.outDir, 'project-report.json')

  writeFileSync(htmlPath, htmlText, 'utf8')
  writeFileSync(mdPath, markdownText, 'utf8')
  writeFileSync(jsonPath, JSON.stringify(report, null, 2), 'utf8')

  for (const c of checks) {
    const tag = c.status.toUpperCase().padEnd(7)
    console.log(`  [${tag}] ${c.label} — ${c.summary} (${(c.durationMs / 1000).toFixed(2)}s)`)
  }
  console.log(`\n[project-report] Gate: ${report.summary.gate.toUpperCase()} (${report.summary.score}%)`)
  console.log(`  HTML: ${htmlPath}`)
  console.log(`  MD:   ${mdPath}`)
  console.log(`  JSON: ${jsonPath}\n`)

  if (cliArgs.open) {
    await openInBrowser(htmlPath)
  }
  if (cliArgs.strict && report.summary.gate === 'failed') {
    console.error('[project-report] --strict: the gate failed, exiting with code 1.')
    process.exitCode = 1
  }
}

main().catch((err) => {
  console.error('[project-report] Fatal error:', err)
  process.exit(1)
})

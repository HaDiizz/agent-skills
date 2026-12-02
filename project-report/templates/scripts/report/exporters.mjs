import { escapeMdCell, formatBytes } from './shared.mjs'

// MARK: - Helpers

function formatDuration(ms) {
  if (!ms || ms < 1000) return `${ms || 0}ms`
  return `${(ms / 1000).toFixed(2)}s`
}

function formatAdvisoryCell(id, advisoryUrl) {
  const safeId = escapeMdCell(id)
  if (typeof advisoryUrl !== 'string') return safeId
  const trimmed = advisoryUrl.trim()
  if (!/^https?:\/\//i.test(trimmed)) return safeId
  try {
    const safeUrl = new URL(trimmed).toString().replace(/\)/g, '%29').replace(/\s+/g, '%20')
    return `[${safeId}](${safeUrl})`
  } catch {
    return safeId
  }
}

const STATUS_ICON = {
  passed: 'PASS',
  failed: 'FAIL',
  warning: 'WARN',
  skipped: 'SKIP',
}

// MARK: - Markdown Exporter

export function generateMarkdownReport(report) {
  const lines = []
  lines.push(`# Project Health Report: ${report.project.displayName}`)
  lines.push('')
  lines.push(
    `- **Version:** \`${report.project.version}\` | **Branch:** \`${report.git.branch}\` (\`${report.git.commit}\`) | **Generated:** ${report.generatedAt}`,
    `- **Stack:** ${escapeMdCell(report.stack?.label || 'Unknown')} | **Package manager:** \`${escapeMdCell(report.packageManager)}\``,
  )
  lines.push(
    `- **Overall Gate:** **${report.summary.gate.toUpperCase()}** (Score: ${report.summary.score}% — ${report.summary.passed} passed, ${report.summary.failed} failed, ${report.summary.warnings} warnings, ${report.summary.skipped} skipped)`,
  )
  lines.push('')
  lines.push('## Checks Summary')
  lines.push('')
  lines.push('| Check | Status | Duration | Summary |')
  lines.push('| --- | --- | --- | --- |')
  for (const c of report.checks) {
    lines.push(`| ${escapeMdCell(c.label)} | **${STATUS_ICON[c.status] || c.status}** | ${formatDuration(c.durationMs)} | ${escapeMdCell(c.summary)} |`)
  }
  lines.push('')

  if (report.testMetrics) {
    const m = report.testMetrics
    lines.push('## Unit Tests & Coverage')
    lines.push('')
    if (m.totalTests != null) {
      lines.push(`- **Tests:** ${m.passedTests}/${m.totalTests} passed across ${m.totalSuites ?? '—'} suites (${m.failedTests} failed, ${m.skippedTests} skipped)`)
    }
    if (m.coverage) {
      lines.push(
        `- **Coverage:** Statements \`${m.coverage.statements ?? '—'}%\` · Branches \`${m.coverage.branches ?? '—'}%\` · Functions \`${m.coverage.functions ?? '—'}%\` · Lines \`${m.coverage.lines ?? '—'}%\``,
      )
    }
    if (m.failedCases?.length) {
      lines.push('')
      lines.push('### Failed Test Cases')
      lines.push('')
      lines.push('| Test File | Case | Error |')
      lines.push('| --- | --- | --- |')
      for (const f of m.failedCases) {
        lines.push(`| \`${escapeMdCell(f.file)}\` | ${escapeMdCell(f.title)} | ${escapeMdCell(f.message)} |`)
      }
    }
    if (m.slowestSuites?.length) {
      lines.push('')
      lines.push('### Test Suites (by Duration)')
      lines.push('')
      lines.push('| Test File | Tests | Duration |')
      lines.push('| --- | --- | --- |')
      for (const s of m.slowestSuites) {
        lines.push(`| \`${escapeMdCell(s.file)}\` | ${s.tests} | ${formatDuration(s.durationMs)} |`)
      }
    }
    if (m.lowCoverageFiles?.length) {
      lines.push('')
      lines.push('### Files Below 100% Coverage (Unit Scope)')
      lines.push('')
      lines.push('| File | Lines | Branches | Functions |')
      lines.push('| --- | --- | --- | --- |')
      for (const f of m.lowCoverageFiles) {
        lines.push(`| \`${escapeMdCell(f.file)}\` | ${f.lines}% | ${f.branches}% | ${f.functions}% |`)
      }
    }
    lines.push('')
  }

  if (report.sonar) {
    lines.push('## SonarQube Quality Gate')
    lines.push('')
    lines.push(`- **Status:** ${report.sonar.qualityGate}`)
    for (const [k, v] of Object.entries(report.sonar.measures || {})) {
      lines.push(`- **${k}:** ${v}`)
    }
    if (report.sonar.issues?.length) {
      lines.push('')
      lines.push('### Open SonarQube Issues')
      lines.push('')
      lines.push('| Severity | Type | Location | Message |')
      lines.push('| --- | --- | --- | --- |')
      for (const iss of report.sonar.issues) {
        const loc = iss.line ? `${iss.file}:${iss.line}` : iss.file
        lines.push(`| ${escapeMdCell(iss.severity)} | ${escapeMdCell(iss.type)} | \`${escapeMdCell(loc)}\` | ${escapeMdCell(iss.message)} |`)
      }
    }
    if (report.sonar.hotspots?.items?.length) {
      lines.push('')
      lines.push(`### SonarQube Security Hotspots (${report.sonar.hotspots.total} to review)`)
      lines.push('')
      lines.push('| Probability | Category | Location | Message |')
      lines.push('| --- | --- | --- | --- |')
      for (const h of report.sonar.hotspots.items) {
        const loc = h.line ? `${h.file}:${h.line}` : h.file
        lines.push(`| ${escapeMdCell(h.vulnerabilityProbability)} | ${escapeMdCell(h.securityCategory)} | \`${escapeMdCell(loc)}\` | ${escapeMdCell(h.message)} |`)
      }
    }
    if (report.sonar.lowCoverageFiles?.length) {
      lines.push('')
      lines.push('### SonarQube Coverage Files')
      lines.push('')
      lines.push('| File | Coverage | Uncovered Lines | Lines to Cover |')
      lines.push('| --- | --- | --- | --- |')
      for (const f of report.sonar.lowCoverageFiles) {
        lines.push(`| \`${escapeMdCell(f.file)}\` | ${f.coverage}% | ${f.uncoveredLines} | ${f.linesToCover} |`)
      }
    }
    lines.push('')
  }

  if (report.secretScan) {
    lines.push('## Secret & Env Hygiene')
    lines.push('')
    lines.push(`- **Tracked .env files:** ${report.secretScan.trackedEnvFiles.length}`)
    lines.push(`- **Secret Findings (${report.secretScan.scannerUsed || 'none'}):** ${report.secretScan.findingsCount} in tracked files`)
    if (report.secretScan.localFindingsCount) lines.push(`- **Local untracked files:** ${report.secretScan.localFindingsCount} (git-ignored, not in the repository)`)
    if (report.secretScan.scanError) lines.push(`- **Note:** ${report.secretScan.scanError}`)
    if (report.secretScan.findings?.length) {
      lines.push('')
      lines.push('| Severity | Rule | Location | Title |')
      lines.push('| --- | --- | --- | --- |')
      for (const f of report.secretScan.findings) {
        lines.push(`| ${escapeMdCell(f.severity)} | \`${escapeMdCell(f.ruleId)}\` | \`${escapeMdCell(f.file)}:${f.line}\`${f.tracked === false ? ' (local)' : ''} | ${escapeMdCell(f.title)} |`)
      }
    }
    lines.push('')
  }

  if (report.appsec) {
    lines.push('## Pre-Pentest AppSec Audit')
    lines.push('')
    lines.push(
      `- **Code Findings:** ${report.appsec.summary?.codeFindings ?? 0} | **Missing Security Headers:** ${report.appsec.summary?.missingHeaders ?? 0} | **IaC Misconfigs:** ${report.appsec.summary?.misconfigsCount ?? 0}`,
    )
    if (report.appsec.headersApplicable && report.appsec.headers?.length) {
      lines.push('')
      lines.push('### Security Headers & Server Hardening')
      lines.push('')
      lines.push('| Status | Header | Target | Risk | Recommended Directive |')
      lines.push('| --- | --- | --- | --- | --- |')
      for (const h of report.appsec.headers) {
        lines.push(
          `| ${h.present ? 'PRESENT' : 'MISSING'} | ${escapeMdCell(h.label)} | \`${escapeMdCell(h.target || 'nginx')}\` | ${escapeMdCell(h.risk || '—')} | \`${escapeMdCell(h.snippet || '—')}\` |`,
        )
      }
    }
    if (report.appsec.findings?.length) {
      lines.push('')
      lines.push('### Frontend Code Findings')
      lines.push('')
      lines.push('| Severity | Rule | Location | Detail |')
      lines.push('| --- | --- | --- | --- |')
      for (const f of report.appsec.findings) {
        lines.push(`| ${escapeMdCell(f.severity)} | \`${escapeMdCell(f.rule)}\` | \`${escapeMdCell(f.file)}${f.line ? `:${f.line}` : ''}\` | ${escapeMdCell(f.detail)} |`)
      }
    }
    if (report.appsec.misconfigs?.length) {
      lines.push('')
      lines.push('### Container & IaC Misconfigurations')
      lines.push('')
      lines.push('| Severity | ID | File | Title | Resolution |')
      lines.push('| --- | --- | --- | --- | --- |')
      for (const m of report.appsec.misconfigs) {
        lines.push(
          `| ${escapeMdCell(m.severity)} | \`${escapeMdCell(m.id)}\` | \`${escapeMdCell(m.file)}\` | ${escapeMdCell(m.title)} | ${escapeMdCell(m.resolution || '—')} |`,
        )
      }
    }
    lines.push('')
  }

  if (report.pentest) {
    const pc = report.pentest.counts || { high: 0, medium: 0, low: 0, info: 0 }
    lines.push('## DAST Baseline (OWASP ZAP)')
    lines.push('')
    lines.push(`- **Target:** \`${report.pentest.targetUrl}\` | **Alerts:** High ${pc.high} · Medium ${pc.medium} · Low ${pc.low} · Info ${pc.info}`)
    if (report.pentest.alerts?.length) {
      lines.push('')
      lines.push('| Risk | Alert | Count | Solution |')
      lines.push('| --- | --- | --- | --- |')
      for (const a of report.pentest.alerts) {
        lines.push(`| ${escapeMdCell(a.riskdesc || a.riskcode)} | ${escapeMdCell(a.alert)} | ${a.count} | ${escapeMdCell(a.solution || '—')} |`)
      }
    }
    lines.push('')
  }

  if (report.bundle) {
    lines.push('## Bundle & Asset Budget')
    lines.push('')
    lines.push(
      `- **Total \`${report.bundle.distDir}/\`:** ${formatBytes(report.bundle.totalBytes)} (Gzipped est. ${formatBytes(report.bundle.totalGzipBytes)}) across ${report.bundle.fileCount} files`,
    )
    lines.push(`- **JS:** ${formatBytes(report.bundle.jsBytes)} | **CSS:** ${formatBytes(report.bundle.cssBytes)} | **Assets:** ${formatBytes(report.bundle.assetBytes)}`)
    if (report.bundle.topChunks?.length) {
      lines.push('')
      lines.push('| Chunk | Type | Raw Size | Gzipped | Budget |')
      lines.push('| --- | --- | --- | --- | --- |')
      for (const c of report.bundle.topChunks) {
        lines.push(`| \`${escapeMdCell(c.file)}\` | ${c.type.toUpperCase()} | ${formatBytes(c.bytes)} | ${formatBytes(c.gzipBytes)} | ${c.overBudget ? 'OVER' : 'OK'} |`)
      }
    }
    if (report.bundle.heavyAssets?.length) {
      lines.push('')
      lines.push('### Heavy Assets (>100 KB)')
      lines.push('')
      lines.push('| Asset | Size |')
      lines.push('| --- | --- |')
      for (const a of report.bundle.heavyAssets) {
        lines.push(`| \`${escapeMdCell(a.file)}\` | ${formatBytes(a.bytes)} |`)
      }
    }
    lines.push('')
  }

  if (report.depsAudit) {
    lines.push('## Dependencies & Licenses')
    lines.push('')
    const oc = report.depsAudit.outdatedCounts || { major: 0, minor: 0, patch: 0, total: 0 }
    lines.push(`- **Outdated Packages:** ${oc.total} (${oc.major} major, ${oc.minor} minor, ${oc.patch} patch)`)
    if (report.depsAudit.offlineNote) lines.push(`- **Note:** ${report.depsAudit.offlineNote}`)
    if (report.depsAudit.outdated?.length) {
      lines.push('')
      lines.push('| Package | Current | Wanted | Latest | Change |')
      lines.push('| --- | --- | --- | --- | --- |')
      for (const d of report.depsAudit.outdated) {
        lines.push(`| \`${escapeMdCell(d.name)}\` | ${escapeMdCell(d.current)} | ${escapeMdCell(d.wanted)} | ${escapeMdCell(d.latest)} | ${d.changeType.toUpperCase()} |`)
      }
    }
    if (report.depsAudit.licenses?.length) {
      lines.push('')
      lines.push(`- **Licenses:** ${report.depsAudit.licenses.map((l) => `${l.license} (${l.count})`).join(', ')}`)
    }
    if (report.depsAudit.flaggedLicenses?.length) {
      lines.push('')
      lines.push('### Flagged Licenses')
      lines.push('')
      lines.push('| Package | Version | License |')
      lines.push('| --- | --- | --- |')
      for (const f of report.depsAudit.flaggedLicenses) {
        lines.push(`| \`${escapeMdCell(f.name)}\` | ${escapeMdCell(f.version || '?')} | ${escapeMdCell(f.license)} |`)
      }
    }
    lines.push('')
  }

  lines.push('## Security Findings (OSV-Scanner & Trivy)')
  lines.push('')
  if (report.vulnerabilities.length === 0) {
    lines.push('No vulnerabilities reported.')
  } else {
    lines.push('| Scanner | Severity | Package | Installed | Fixed | Advisory |')
    lines.push('| --- | --- | --- | --- | --- | --- |')
    for (const v of report.vulnerabilities) {
      lines.push(
        `| ${escapeMdCell(v.scanner)} | **${escapeMdCell(v.severity)}** | \`${escapeMdCell(v.packageName)}\` | \`${escapeMdCell(v.installedVersion)}\` | \`${escapeMdCell(v.fixedVersion)}\` | ${formatAdvisoryCell(v.id, v.advisoryUrl)} |`,
      )
    }
  }
  lines.push('')

  if (report.insights) {
    lines.push('## Codebase & Stack')
    lines.push('')
    lines.push(
      `- **Tracked Files:** ${report.insights.trackedCount} (${report.insights.srcCount} in source dirs, ${report.insights.testCount} test files)`,
    )
    if (report.insights.keyStack?.length) {
      lines.push(`- **Key Packages:** ${report.insights.keyStack.map((s) => `${s.name}@${s.version}`).join(', ')}`)
    }
    if (report.insights.largestFiles?.length) {
      lines.push('')
      lines.push('| Tracked Files | Size |')
      lines.push('| --- | --- |')
      for (const f of report.insights.largestFiles) {
        lines.push(`| \`${escapeMdCell(f.file)}\` | ${formatBytes(f.size)} |`)
      }
    }
    lines.push('')
  }

  return lines.join('\n')
}

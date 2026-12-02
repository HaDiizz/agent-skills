import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname, join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { execCmd, formatBytes, getTrackedFiles, runTrivyScan, toPosixRel, walkFiles, whichTool } from './shared.mjs'
import { isNodePackageManager } from './stacks.mjs'

// MARK: - Constants & Helpers

const GZIP_EXTENSIONS = new Set(['.js', '.mjs', '.css', '.html', '.svg', '.json'])
const HEAVY_ASSET_THRESHOLD_BYTES = 100 * 1024
const ENV_FILE_RE = /(^|\/)\.env($|\.)/
const ENV_EXAMPLE_RE = /\.env\.(?:example|sample|template|dist|defaults?)$/
const FLAGGED_LICENSE_RE = /(GPL|AGPL|LGPL|UNKNOWN)/i

function parseSemverTuple(version) {
  if (typeof version !== 'string') return null
  const match = version.trim().match(/(\d+)\.(\d+)\.(\d+)/)
  if (!match) return null
  return [
    Number.parseInt(match[1], 10),
    Number.parseInt(match[2], 10),
    Number.parseInt(match[3], 10),
  ]
}

function classifySemverChange(current, latest) {
  const cur = parseSemverTuple(current)
  const lat = parseSemverTuple(latest)
  if (!cur || !lat) return 'patch'
  if (lat[0] > cur[0]) return 'major'
  if (lat[0] === cur[0] && lat[1] > cur[1]) return 'minor'
  return 'patch'
}

function normalizeOutdatedEntries(stdoutTrimmed, pm) {
  const entries = []
  if (pm === 'yarn') {
    for (const line of stdoutTrimmed.split('\n')) {
      const t = line.trim()
      if (!t.startsWith('{')) continue
      try {
        const msg = JSON.parse(t)
        if (msg.type === 'table' && Array.isArray(msg.data?.body)) {
          for (const row of msg.data.body) {
            if (!Array.isArray(row) || row.length < 4) continue
            entries.push({
              name: row[0] || '',
              current: row[1] || '',
              wanted: row[2] || '',
              latest: row[3] || '',
              dependencyType: row[4] || 'dependencies',
            })
          }
        }
      } catch {
        continue
      }
    }
    return entries.filter((e) => e.name).map((item) => ({ ...item, changeType: classifySemverChange(item.current, item.latest) }))
  }

  const parsed = JSON.parse(stdoutTrimmed)
  if (parsed && !Array.isArray(parsed) && parsed.error) {
    const errMsg = parsed.error.message || parsed.error.code || 'Outdated check returned error'
    throw new Error(errMsg.slice(0, 200))
  }
  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue
      const name = item.packageName || item.name
      if (!name) continue
      entries.push({
        name,
        current: item.current ?? '',
        wanted: item.wanted ?? '',
        latest: item.latest ?? '',
        dependencyType: item.dependencyType || 'dependencies',
      })
    }
  } else if (parsed && typeof parsed === 'object') {
    for (const [name, info] of Object.entries(parsed)) {
      if (!info || typeof info !== 'object') continue
      entries.push({
        name,
        current: info.current ?? '',
        wanted: info.wanted ?? '',
        latest: info.latest ?? '',
        dependencyType: info.dependencyType || 'dependencies',
      })
    }
  }
  return entries.map((item) => ({
    ...item,
    changeType: classifySemverChange(item.current, item.latest),
  }))
}

// `composer outdated --direct --format=json`
export function parseComposerOutdated(stdout) {
  const parsed = JSON.parse(stdout)
  return (parsed?.installed || [])
    .filter((item) => item?.name && item['latest-status'] !== 'up-to-date' && item.latest && item.latest !== item.version)
    .map((item) => ({
      name: item.name,
      current: item.version || '',
      wanted: item.latest || '',
      latest: item.latest || '',
      dependencyType: 'composer',
      changeType: classifySemverChange(item.version, item.latest),
    }))
}

// `bun outdated` table rows: | name (dev) | current | update | latest |, with ASCII or box-drawing borders.
export function parseBunOutdated(stdout) {
  const entries = []
  for (const line of String(stdout || '').split('\n')) {
    const cells = line.split(/[|│]/).map((cell) => cell.trim())
    if (cells.length < 6 || cells[1] === 'Package' || !cells[1] || /^[-─┼]+$/.test(cells[1])) continue
    const nameMatch = cells[1].match(/^(.+?)(?:\s+\((dev|peer|optional)\))?$/)
    const [current, , latest] = [cells[2], cells[3], cells[4]]
    if (!current || !latest || current === latest) continue
    entries.push({
      name: nameMatch[1],
      current,
      wanted: cells[3],
      latest,
      dependencyType: nameMatch[2] ? `${nameMatch[2]}Dependencies` : 'dependencies',
      changeType: classifySemverChange(current, latest),
    })
  }
  return entries
}

// `dart pub outdated --json` / `flutter pub outdated --json`: direct and dev packages only.
export function parsePubOutdated(stdout) {
  const parsed = JSON.parse(stdout)
  const entries = []
  const advisories = []
  const discontinued = []
  for (const pkg of parsed?.packages || []) {
    if (!pkg?.package || (pkg.kind !== 'direct' && pkg.kind !== 'dev')) continue
    if (pkg.isCurrentAffectedByAdvisory) advisories.push(pkg.package)
    if (pkg.isDiscontinued) discontinued.push(pkg.package)
    const current = pkg.current?.version
    const latest = pkg.latest?.version
    if (!current || !latest || current === latest) continue
    entries.push({
      name: pkg.package,
      current,
      wanted: pkg.resolvable?.version || latest,
      latest,
      dependencyType: pkg.kind === 'dev' ? 'dev_dependencies' : 'dependencies',
      changeType: classifySemverChange(current, latest),
    })
  }
  return { entries, advisories, discontinued }
}

function parsePnpmLicenses(stdout) {
  const trimmed = stdout.trim()
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
    return { licenses: [], flaggedLicenses: [], note: 'No license JSON returned' }
  }
  const parsed = JSON.parse(trimmed)
  if (parsed && !Array.isArray(parsed) && parsed.error) {
    return {
      licenses: [],
      flaggedLicenses: [],
      note: parsed.error.message || parsed.error.code || 'pnpm licenses error',
    }
  }

  const counts = new Map()
  const flaggedLicenses = []

  if (Array.isArray(parsed)) {
    for (const pkg of parsed) {
      if (!pkg || typeof pkg !== 'object') continue
      const license = pkg.license || 'UNKNOWN'
      counts.set(license, (counts.get(license) || 0) + 1)
      if (FLAGGED_LICENSE_RE.test(license)) {
        flaggedLicenses.push({
          name: pkg.name || 'unknown',
          license,
          version: pkg.version || (Array.isArray(pkg.versions) ? pkg.versions[0] || '' : ''),
        })
      }
    }
  } else if (parsed && typeof parsed === 'object') {
    for (const [licenseKey, pkgs] of Object.entries(parsed)) {
      if (!Array.isArray(pkgs)) continue
      counts.set(licenseKey, (counts.get(licenseKey) || 0) + pkgs.length)
      for (const pkg of pkgs) {
        const license = pkg?.license || licenseKey
        if (FLAGGED_LICENSE_RE.test(license)) {
          flaggedLicenses.push({
            name: pkg?.name || 'unknown',
            license,
            version: Array.isArray(pkg?.versions) ? pkg.versions[0] || '' : pkg?.version || '',
          })
        }
      }
    }
  }

  const licenses = Array.from(counts.entries())
    .map(([license, count]) => ({ license, count }))
    .sort((a, b) => b.count - a.count || a.license.localeCompare(b.license))

  return { licenses, flaggedLicenses, note: null }
}

// MARK: - Bundle & Asset Budget

export async function runBundleAnalysis(config) {
  const bundleCfg = config.checks?.bundle
  const distRelDir = bundleCfg?.distDir || 'dist'
  const distDir = join(config.rootDir, distRelDir)

  if (bundleCfg?.enabled === false) {
    return {
      check: {
        id: 'bundle',
        label: 'Bundle & Asset Budget',
        status: 'skipped',
        durationMs: 0,
        summary: bundleCfg?.reason || 'Skipped (disabled)',
        command: '',
        output: '',
      },
      bundle: null,
    }
  }

  if (!existsSync(distDir) || !statSync(distDir).isDirectory()) {
    const reason =
      config.checks?.build?.enabled === false
        ? `No ${distRelDir}/ directory (build skipped)`
        : `No ${distRelDir}/ directory found`
    return {
      check: {
        id: 'bundle',
        label: 'Bundle & Asset Budget',
        status: 'skipped',
        durationMs: 0,
        summary: reason,
        command: '',
        output: '',
      },
      bundle: null,
    }
  }

  const started = Date.now()
  const budgetBytes = (bundleCfg?.budgetKb ?? 500) * 1024
  const files = walkFiles(distDir, { ignoreDirs: new Set() })

  let totalBytes = 0
  let totalGzipBytes = 0
  let jsBytes = 0
  let cssBytes = 0
  let assetBytes = 0
  const chunks = []
  const heavyAssetsAll = []

  for (const entry of files) {
    const relPath = toPosixRel(distDir, entry.path)
    const ext = extname(entry.path).toLowerCase()
    const bytes = entry.size
    totalBytes += bytes

    let gzipBytes = 0
    if (GZIP_EXTENSIONS.has(ext)) {
      gzipBytes = gzipSync(readFileSync(entry.path)).length
      totalGzipBytes += gzipBytes
    }

    if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
      jsBytes += bytes
      chunks.push({ file: relPath, type: 'js', bytes, gzipBytes, overBudget: bytes > budgetBytes })
    } else if (ext === '.css') {
      cssBytes += bytes
      chunks.push({ file: relPath, type: 'css', bytes, gzipBytes, overBudget: bytes > budgetBytes })
    } else {
      assetBytes += bytes
      if (bytes > HEAVY_ASSET_THRESHOLD_BYTES) {
        heavyAssetsAll.push({ file: relPath, bytes })
      }
    }
  }

  chunks.sort((a, b) => b.bytes - a.bytes)
  heavyAssetsAll.sort((a, b) => b.bytes - a.bytes)

  const overBudgetCount = chunks.filter((c) => c.overBudget).length
  const topChunks = chunks
  const heavyAssets = heavyAssetsAll
  const fileCount = files.length
  const status = overBudgetCount > 0 ? 'warning' : 'passed'
  const durationMs = Date.now() - started
  const budgetKbLabel = Math.round(budgetBytes / 1024)

  const summary =
    overBudgetCount > 0
      ? `${fileCount} files · ${formatBytes(totalBytes)} (${formatBytes(totalGzipBytes)} gzip) · ${overBudgetCount} chunk(s) over ${budgetKbLabel} KB budget`
      : `${fileCount} files · ${formatBytes(totalBytes)} (${formatBytes(totalGzipBytes)} gzip) · within ${budgetKbLabel} KB budget`

  const outputLines = [
    `Directory: ${distRelDir}/ (${fileCount} files)`,
    `Total: ${formatBytes(totalBytes)} | Gzip (text/code): ${formatBytes(totalGzipBytes)}`,
    `Breakdown: JS ${formatBytes(jsBytes)} | CSS ${formatBytes(cssBytes)} | Assets ${formatBytes(assetBytes)}`,
    `Chunk Budget: ${budgetKbLabel} KB (${overBudgetCount} over budget)`,
  ]
  if (topChunks.length > 0) {
    outputLines.push('', 'Largest chunks:')
    for (const c of topChunks.slice(0, 15)) {
      outputLines.push(`  ${c.overBudget ? '[OVER]' : '[OK]  '} ${c.file} — ${formatBytes(c.bytes)} (${formatBytes(c.gzipBytes)} gzip)`)
    }
  }
  if (heavyAssets.length > 0) {
    outputLines.push('', 'Heavy assets (>100 KB):')
    for (const a of heavyAssets.slice(0, 15)) {
      outputLines.push(`  ${a.file} — ${formatBytes(a.bytes)}`)
    }
  }

  return {
    check: {
      id: 'bundle',
      label: 'Bundle & Asset Budget',
      status,
      durationMs,
      summary,
      command: `${distRelDir}/ static analysis`,
      output: outputLines.join('\n'),
    },
    bundle: {
      distDir: distRelDir,
      totalBytes,
      totalGzipBytes,
      jsBytes,
      cssBytes,
      assetBytes,
      fileCount,
      budgetBytes,
      overBudgetCount,
      topChunks,
      heavyAssets,
    },
  }
}

// MARK: - Dependencies & Licenses

// Outdated checks for ecosystems beyond npm/pnpm/yarn. Each returns { cmd, args, parse(stdout) }.
const EXTRA_OUTDATED = {
  composer: { tool: 'composer', args: ['outdated', '--direct', '--format=json', '--no-interaction', '--no-plugins'], parse: (out) => ({ entries: parseComposerOutdated(out) }) },
  flutter: { tool: 'flutter', args: ['pub', 'outdated', '--json'], parse: (out) => parsePubOutdated(out) },
  dart: { tool: 'dart', args: ['pub', 'outdated', '--json'], parse: (out) => parsePubOutdated(out) },
}

export async function runDependencyAudit(config) {
  const pm = config.packageManager
  const extraKey = config.stack?.language === 'php' ? 'composer' : EXTRA_OUTDATED[config.stack?.toolName] ? config.stack.toolName : null
  if (config.checks?.deps?.enabled === false || (!isNodePackageManager(pm) && !extraKey)) {
    return {
      check: {
        id: 'deps',
        label: 'Dependencies & Licenses',
        status: 'skipped',
        durationMs: 0,
        summary:
          config.checks?.deps?.reason ||
          (!isNodePackageManager(pm) && !extraKey
            ? `No outdated check for ${config.stack?.label || 'this stack'} (OSV covers known vulnerabilities)`
            : 'Skipped (--fast, --skip-security or disabled)'),
        command: '',
        output: '',
      },
      depsAudit: null,
    }
  }

  const started = Date.now()
  let allOutdated = []
  let offlineNote = null
  const advisories = []
  const discontinued = []
  const commandParts = []

  if (!isNodePackageManager(pm)) {
    // Not a Node project: only the ecosystem check below applies.
  } else if (pm === 'bun') {
    // bun outdated has no JSON output; its table is stable (| Package | Current | Update | Latest |).
    commandParts.push('bun outdated')
    const res = await execCmd('bun', ['outdated'], { cwd: config.rootDir, timeoutMs: 60_000 })
    if (res.exitCode !== 0 && !res.stdout.includes('Package')) {
      offlineNote = ((res.stderr || res.stdout).trim().split('\n')[0] || `bun outdated exited with code ${res.exitCode}`).slice(0, 200)
    } else {
      allOutdated = parseBunOutdated(res.stdout)
    }
  } else {
    const outdatedArgs = pm === 'pnpm' ? ['outdated', '--format', 'json'] : ['outdated', '--json']
    commandParts.push(`${pm} ${outdatedArgs.join(' ')}`)
    const outdatedRes = await execCmd(pm, outdatedArgs, { cwd: config.rootDir, timeoutMs: 30_000 })
    const stdoutTrimmed = outdatedRes.stdout.trim()

    if (stdoutTrimmed.startsWith('{') || stdoutTrimmed.startsWith('[')) {
      try {
        allOutdated = normalizeOutdatedEntries(stdoutTrimmed, pm)
      } catch (err) {
        offlineNote = err.message
      }
    } else if (outdatedRes.exitCode !== 0) {
      const errText = outdatedRes.stderr.trim() || stdoutTrimmed
      offlineNote = (errText.split('\n')[0] || `${pm} outdated exited with code ${outdatedRes.exitCode}`).slice(0, 200)
    }
  }

  if (extraKey) {
    const spec = EXTRA_OUTDATED[extraKey]
    const tool = await whichTool(spec.tool)
    if (!tool) {
      offlineNote = offlineNote || `${spec.tool} not found on PATH; ${extraKey} packages were not checked`
    } else {
      commandParts.push(`${spec.tool} ${spec.args.join(' ')}`)
      const res = await execCmd(tool, spec.args, { cwd: config.rootDir, timeoutMs: 120_000 })
      const out = res.stdout.trim()
      try {
        if (out.startsWith('{')) {
          const parsed = spec.parse(out)
          allOutdated = [...allOutdated, ...parsed.entries]
          advisories.push(...(parsed.advisories || []))
          discontinued.push(...(parsed.discontinued || []))
        } else if (res.exitCode !== 0) {
          offlineNote = offlineNote || ((res.stderr || res.stdout).trim().split('\n')[0] || `${spec.tool} exited with code ${res.exitCode}`).slice(0, 200)
        }
      } catch (err) {
        offlineNote = offlineNote || `Failed to parse ${spec.tool} output (${err.message})`
      }
    }
  }

  const changeWeight = { major: 0, minor: 1, patch: 2 }
  const outdatedCounts = { major: 0, minor: 0, patch: 0, total: allOutdated.length }
  for (const item of allOutdated) {
    outdatedCounts[item.changeType] += 1
  }

  allOutdated.sort(
    (a, b) => (changeWeight[a.changeType] ?? 9) - (changeWeight[b.changeType] ?? 9) || a.name.localeCompare(b.name),
  )
  const outdated = allOutdated

  let licenses = []
  let flaggedLicenses = []
  let licenseNote = null

  if (pm === 'pnpm') {
    const licArgs = ['licenses', 'list', '--json']
    commandParts.push(`${pm} ${licArgs.join(' ')}`)
    const licRes = await execCmd(pm, licArgs, { cwd: config.rootDir, timeoutMs: 20_000 })
    try {
      const parsedLic = parsePnpmLicenses(licRes.stdout)
      licenses = parsedLic.licenses
      flaggedLicenses = parsedLic.flaggedLicenses
      licenseNote = parsedLic.note
    } catch (err) {
      licenseNote = `Failed to parse pnpm licenses output (${err.message})`
    }
  }

  const durationMs = Date.now() - started
  const status =
    offlineNote || flaggedLicenses.length > 0 || outdatedCounts.major > 0 || advisories.length > 0 || discontinued.length > 0 ? 'warning' : 'passed'

  const summaryParts = []
  if (offlineNote) {
    summaryParts.push(`Outdated check offline/incomplete (${offlineNote.slice(0, 50)})`)
  } else if (outdatedCounts.total === 0) {
    summaryParts.push('0 outdated dependencies')
  } else {
    summaryParts.push(
      `${outdatedCounts.total} outdated (${outdatedCounts.major} major, ${outdatedCounts.minor} minor, ${outdatedCounts.patch} patch)`,
    )
  }

  if (advisories.length > 0) summaryParts.push(`${advisories.length} with a security advisory`)
  if (discontinued.length > 0) summaryParts.push(`${discontinued.length} discontinued`)
  if (licenses.length > 0) {
    summaryParts.push(`${licenses.length} license type(s)${flaggedLicenses.length > 0 ? ` · ${flaggedLicenses.length} flagged` : ''}`)
  } else if (licenseNote) {
    summaryParts.push('Licenses unavailable')
  }

  const outputLines = [
    `Outdated (${pm}): ${outdatedCounts.total} total (${outdatedCounts.major} major, ${outdatedCounts.minor} minor, ${outdatedCounts.patch} patch)`,
  ]
  if (offlineNote) outputLines.push(`Outdated Note: ${offlineNote}`)
  if (outdated.length > 0) {
    outputLines.push('', 'Top outdated packages:')
    for (const d of outdated.slice(0, 20)) {
      outputLines.push(`  [${d.changeType.toUpperCase()}] ${d.name}: ${d.current} -> ${d.latest} (${d.dependencyType})`)
    }
  }
  if (licenses.length > 0) {
    outputLines.push('', 'Licenses:')
    for (const l of licenses.slice(0, 15)) {
      outputLines.push(`  ${l.license}: ${l.count}`)
    }
  }
  if (advisories.length > 0) outputLines.push('', `Current version affected by a security advisory: ${advisories.join(', ')}`)
  if (discontinued.length > 0) outputLines.push('', `Discontinued packages: ${discontinued.join(', ')}`)
  if (licenseNote) outputLines.push(`License Note: ${licenseNote}`)
  if (flaggedLicenses.length > 0) {
    outputLines.push('', 'Flagged licenses:')
    for (const f of flaggedLicenses) {
      outputLines.push(`  ${f.name}@${f.version || '?'} (${f.license})`)
    }
  }

  return {
    check: {
      id: 'deps',
      label: 'Dependencies & Licenses',
      status,
      durationMs,
      summary: summaryParts.join(' · '),
      command: commandParts.join(' && '),
      output: outputLines.join('\n'),
    },
    depsAudit: {
      outdated,
      outdatedCounts,
      licenses,
      flaggedLicenses,
      offlineNote,
      advisories,
      discontinued,
    },
  }
}

// MARK: - Secret & Env Hygiene

export async function runSecretAndEnvCheck(config) {
  if (config.checks?.secrets?.enabled === false) {
    return {
      check: {
        id: 'secrets',
        label: 'Secret & Env Hygiene',
        status: 'skipped',
        durationMs: 0,
        summary: config.checks.secrets?.reason || 'Skipped (disabled)',
        command: '',
        output: '',
      },
      secretScan: null,
    }
  }

  const started = Date.now()
  const trackedPaths = await getTrackedFiles(config.rootDir)

  const trackedEnvFiles = trackedPaths.filter(
    (filePath) => ENV_FILE_RE.test(filePath) && !ENV_EXAMPLE_RE.test(filePath),
  )

  const scan = await runTrivyScan(config, { scanner: 'secret', timeoutMs: 240_000 })
  const commands = ['git ls-files']
  if (scan.command) commands.push(scan.command)

  // Trivy scans the working tree, so it also sees local files git ignores (.env.development, ...). Those are
  // not in the repository and only lower the result to a warning. Without git every file counts as tracked.
  const trackedSet = trackedPaths.length > 0 ? new Set(trackedPaths) : null
  const findings = []
  if (scan.parsed) {
    for (const result of scan.parsed.Results || []) {
      const target = (result.Target || 'workspace').replace(/^\/workspace\//, '')
      for (const secret of result.Secrets || []) {
        // Strip Match/Code content — store only redacted location metadata
        findings.push({
          ruleId: secret.RuleID || 'unknown',
          category: secret.Category || 'Secret',
          severity: secret.Severity || 'HIGH',
          title: secret.Title || 'Potential secret detected',
          file: target,
          line: secret.StartLine || 0,
          tracked: trackedSet ? trackedSet.has(target) : true,
        })
      }
    }
  }
  const trackedFindingsCount = findings.filter((f) => f.tracked).length
  const localFindingsCount = findings.length - trackedFindingsCount

  const durationMs = Date.now() - started
  const status =
    trackedEnvFiles.length > 0 || trackedFindingsCount > 0
      ? 'failed'
      : scan.error || localFindingsCount > 0
        ? 'warning'
        : 'passed'

  const summaryParts = [`${trackedEnvFiles.length} tracked .env file(s)`]
  if (scan.scannerUsed) {
    summaryParts.push(
      scan.error
        ? `Trivy scan error (${scan.error.slice(0, 60)})`
        : `${trackedFindingsCount} secret finding(s) in tracked files via ${scan.scannerUsed}`,
    )
    if (!scan.error && localFindingsCount > 0) summaryParts.push(`${localFindingsCount} in local untracked files`)
  } else {
    summaryParts.push('Secret scanner unavailable')
  }

  const outputLines = [
    `Tracked .env files (excluding .env.example/.sample/.template): ${trackedEnvFiles.length}`,
    ...trackedEnvFiles.map((f) => `  [ENV] ${f}`),
    `Scanner: ${scan.scannerUsed || 'none'}`,
  ]
  if (scan.error) outputLines.push(`Scan Note: ${scan.error}`)
  if (findings.length > 0) {
    outputLines.push(`Redacted Secret Findings (${findings.length}):`)
    for (const f of findings) {
      outputLines.push(`  [${f.severity}]${f.tracked ? '' : ' [LOCAL]'} ${f.file}:${f.line} — ${f.ruleId} (${f.title})`)
    }
  }

  return {
    check: {
      id: 'secrets',
      label: 'Secret & Env Hygiene',
      status,
      durationMs,
      summary: summaryParts.join(' · '),
      command: commands.join(' && '),
      output: outputLines.join('\n'),
    },
    secretScan: {
      trackedEnvFiles,
      findingsCount: trackedFindingsCount,
      localFindingsCount,
      findings,
      scannerUsed: scan.scannerUsed,
      scanError: scan.error,
    },
  }
}

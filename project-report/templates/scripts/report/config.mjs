import { existsSync, readFileSync } from 'node:fs'
import { basename, isAbsolute, join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  envOriginOf,
  evaluateSonarTrust,
  loadSonarEnvFiles,
  parseHostList,
  pmExecArgs,
  readJsonSafe,
  sanitizeServerUrl,
  walkFiles,
} from './shared.mjs'
import { angularUsesKarma, countDirectDependencies, createToolFinder, detectNodeTestRunner, detectStack, resolveStackChecks } from './stacks.mjs'

// MARK: - Theme & Lockfile Constants

export const THEME_PRESETS = {
  sky: { name: 'Azure Sky', accent: '#66A1FF', accentSoft: '#DBEAFE' },
  teal: { name: 'Teal Slate', accent: '#0F766E', accentSoft: '#CCFBF1' },
  cobalt: { name: 'Cobalt Blue', accent: '#1D4ED8', accentSoft: '#DBEAFE' },
  indigo: { name: 'Royal Indigo', accent: '#4338CA', accentSoft: '#E0E7FF' },
  emerald: { name: 'Forest Green', accent: '#15803D', accentSoft: '#DCFCE7' },
  violet: { name: 'Violet Dusk', accent: '#7C3AED', accentSoft: '#EDE9FE' },
  crimson: { name: 'Crimson Coral', accent: '#BE123C', accentSoft: '#FFE4E6' },
}

const SUPPORTED_LOCKFILES = [
  'pnpm-lock.yaml',
  'package-lock.json',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
  'go.mod',
  'Cargo.lock',
  'composer.lock',
  'Gemfile.lock',
  'poetry.lock',
  'Pipfile.lock',
  'uv.lock',
  'pdm.lock',
  'requirements.txt',
  'pubspec.lock',
  'pom.xml',
  'gradle.lockfile',
]

// MARK: - Helpers

// `npm init` writes this test script; running it only reports a failure that says nothing about the project.
const NPM_PLACEHOLDER_TEST_RE = /no test specified/i

function validTimeZone(value) {
  if (typeof value !== 'string' || !value.trim()) return null
  try {
    new Intl.DateTimeFormat('en', { timeZone: value.trim() })
    return value.trim()
  } catch {
    return null
  }
}

// outDir from a repository file must stay inside the project; a path typed on the command line may go anywhere.
function resolveOutDir(absRoot, cliOutDir, configOutDir, warnings) {
  if (cliOutDir) return resolve(absRoot, cliOutDir)
  if (!configOutDir) return join(absRoot, 'reports')
  const candidate = resolve(absRoot, String(configOutDir))
  const rel = relative(absRoot, candidate)
  if (rel && (rel.startsWith('..') || isAbsolute(rel))) {
    warnings.push(`outDir "${configOutDir}" in the report config points outside the project and was ignored; pass --out to choose another folder.`)
    return join(absRoot, 'reports')
  }
  return candidate
}

function detectPackageManager(rootDir, hasPkgJson) {
  if (!hasPkgJson) return null
  if (existsSync(join(rootDir, 'pnpm-lock.yaml'))) return 'pnpm'
  if (existsSync(join(rootDir, 'bun.lock')) || existsSync(join(rootDir, 'bun.lockb'))) return 'bun'
  if (existsSync(join(rootDir, 'yarn.lock'))) return 'yarn'
  return 'npm'
}

// `bun test` runs files it discovers itself, so a Bun project may test without a "test" script.
function hasBunTestFiles(rootDir) {
  const ignoreDirs = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', 'reports'])
  return walkFiles(rootDir, { ignoreDirs, matchFn: (_p, name) => /(?:\.|_)(?:test|spec)\.[cm]?[jt]sx?$/.test(name) }).length > 0
}

function readSonarProps(rootDir) {
  const propsPath = join(rootDir, 'sonar-project.properties')
  if (!existsSync(propsPath)) return {}
  try {
    const out = {}
    for (const line of readFileSync(propsPath, 'utf8').split('\n')) {
      const m = line.trim().match(/^([^#=]+?)\s*=\s*(.+)$/)
      if (m) out[m[1].trim()] = m[2].trim()
    }
    return out
  } catch {
    return {}
  }
}

// Scripts that rewrite files must not run as a read-only health check.
const MUTATING_FLAG_RE = /(?:^|\s)(?:--fix(?:-type(?:=\S+)?)?|--write|-w)(?=\s|$)/
const SHELL_COMPOSITE_RE = /&&|\|\||[;|`$<>]/

function isMutatingScript(text) {
  return MUTATING_FLAG_RE.test(String(text || ''))
}

// Picks a non-mutating lint command: check > lint:check > lint:ci > lint. A lint script that passes --fix is
// re-run as a plain eslint invocation when it is a single command, otherwise the check is disabled.
export function resolveLintCheck(pm, scripts) {
  if (!pm) return { enabled: false, label: 'Lint', reason: 'No lint or check script detected' }
  const names = ['check', 'lint:check', 'lint:ci', 'lint'].filter((name) => scripts[name])
  if (names.length === 0) return { enabled: false, label: 'Lint', reason: 'No lint or check script detected' }

  const safe = names.find((name) => !isMutatingScript(scripts[name]))
  if (safe) return { enabled: true, label: safe === 'check' ? 'Project Check' : 'ESLint / Lint', cmd: pm, args: ['run', safe] }

  const text = String(scripts[names[0]])
  const eslintMatch = !SHELL_COMPOSITE_RE.test(text) && text.match(/\beslint\b(.*)$/)
  if (eslintMatch) {
    const eslintArgs = []
    const tokens = eslintMatch[1].split(/\s+/).filter(Boolean)
    for (let i = 0; i < tokens.length; i += 1) {
      if (tokens[i] === '--fix-type') i += 1
      else if (!/^--fix(?:-type=\S+)?$/.test(tokens[i])) eslintArgs.push(tokens[i])
    }
    return { enabled: true, label: 'ESLint / Lint', cmd: pm, args: pmExecArgs(pm, ['eslint', ...eslintArgs]) }
  }
  return {
    enabled: false,
    label: 'Lint',
    reason: `The "${names[0]}" script rewrites files (--fix/--write). Add a read-only "lint:check" script or set checks.lint in report.config.mjs.`,
  }
}

// Keys that decide where credentials go and what gets scanned. report.config.mjs is executed as code, so it
// could otherwise set them on process.env and pass them off as values the user chose in the shell.
const GUARDED_ENV_KEYS = [
  'SONAR_HOST_URL',
  'SONAR_TOKEN',
  'SONAR_LOGIN',
  'SONAR_PASSWORD',
  'SONAR_TRUSTED_HOSTS',
  'SONAR_PROJECT_KEY',
  'SONAR_ENV_FILE',
  'PENTEST_TARGET_URL',
]

function snapshotGuardedEnv() {
  return Object.fromEntries(GUARDED_ENV_KEYS.map((key) => [key, process.env[key]]))
}

// Puts back every guarded key the config module changed and names it in a warning.
function restoreGuardedEnv(snapshot, sourceLabel) {
  const changed = []
  for (const key of GUARDED_ENV_KEYS) {
    if (process.env[key] === snapshot[key]) continue
    changed.push(key)
    if (snapshot[key] === undefined) delete process.env[key]
    else process.env[key] = snapshot[key]
  }
  return changed.length > 0
    ? [`${sourceLabel} tried to change ${changed.join(', ')} on process.env; the change was ignored. Set these in your shell or ~/.config/project-report instead.`]
    : []
}

function resolveSonarEndpoint({ userConfig, sonarProps, configWarnings = [] }) {
  const warnings = [...configWarnings]
  const hostCandidates = [
    { raw: process.env.SONAR_HOST_URL, origin: envOriginOf('SONAR_HOST_URL') },
    { raw: userConfig.sonarqube?.hostUrl, origin: { trust: 'repo', source: 'report.config' } },
    { raw: sonarProps['sonar.host.url'], origin: { trust: 'repo', source: 'sonar-project.properties' } },
  ]
  const picked = hostCandidates.find((c) => String(c.raw || '').trim())
  let token = process.env.SONAR_TOKEN || ''
  const tokenOrigin = envOriginOf('SONAR_TOKEN')

  let host = null
  let hostOrigin = null
  if (picked) {
    host = sanitizeServerUrl(picked.raw)
    hostOrigin = picked.origin
    if (!host) warnings.push(`Ignoring SonarQube host "${String(picked.raw).replace(/\/\/[^/@]*@/, '//***@')}": it must be an http(s) URL.`)
    else if (host.hadCredentials) warnings.push('Credentials embedded in the SonarQube host URL were removed; use SONAR_TOKEN instead.')
  } else if (token) {
    host = sanitizeServerUrl('http://localhost:9000')
    hostOrigin = { trust: 'env', source: 'default' }
  }

  let blockedReason = ''
  if (host && token) {
    const verdict = evaluateSonarTrust({
      host,
      hostOrigin,
      tokenOrigin,
      trustedHosts: parseHostList(process.env.SONAR_TRUSTED_HOSTS),
    })
    if (!verdict.allowed) {
      blockedReason = verdict.reason
      token = ''
    } else if (!host.loopback && host.protocol === 'http:') {
      warnings.push(`SONAR_TOKEN is sent over plain http to ${host.host}; use https if the server supports it.`)
    }
  }
  return { hostUrl: blockedReason ? '' : host?.url || '', token, blockedReason, warnings }
}

function nextArgValue(argv, index) {
  const next = argv[index + 1]
  return next && !next.startsWith('--') ? next : null
}

const VALUE_FLAG_MAP = {
  '--out': 'outDir',
  '--theme': 'theme',
  '--accent': 'accent',
  '--lang': 'lang',
}

function resolvePrettierGlobs(absRoot) {
  const ext = '{js,mjs,cjs,ts,mts,vue,svelte,jsx,tsx,scss,css}'
  const roots = ['src', 'app', 'pages', 'components', 'lib', 'server', 'tests'].filter((dir) => existsSync(join(absRoot, dir)))
  if (roots.length === 0) return [`**/*.${ext}`]
  return roots.map((dir) => `${dir}/**/*.${ext}`)
}

// MARK: - CLI Args & Loader

export function parseCliArgs(argv) {
  const args = {
    fast: false,
    noDocker: false,
    withBuild: false,
    skipBuild: false,
    skipTests: false,
    skipSecurity: false,
    open: false,
    strict: false,
    outDir: '',
    theme: null,
    accent: null,
    lang: null,
    unknown: [],
  }
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token === '--fast') args.fast = true
    else if (token === '--no-docker') args.noDocker = true
    else if (token === '--with-build') args.withBuild = true
    else if (token === '--skip-build') args.skipBuild = true
    else if (token === '--skip-tests') args.skipTests = true
    else if (token === '--skip-security') args.skipSecurity = true
    else if (token === '--open') args.open = true
    else if (token === '--strict') args.strict = true
    else if (VALUE_FLAG_MAP[token]) {
      const val = nextArgValue(argv, i)
      if (val) {
        args[VALUE_FLAG_MAP[token]] = val
        i += 1
      }
    } else args.unknown.push(token)
  }
  return args
}

export async function loadReportConfig(rootDir = process.cwd(), cliArgs = {}, { findTool } = {}) {
  const absRoot = resolve(rootDir)
  const pkgPath = join(absRoot, 'package.json')
  const hasPkgJson = existsSync(pkgPath)
  const pkg = hasPkgJson ? readJsonSafe(pkgPath) || {} : {}
  const sonarEnv = loadSonarEnvFiles(absRoot, pkg.name || basename(absRoot))
  const sonarProps = readSonarProps(absRoot)
  const scripts = { ...(pkg.scripts || {}) }
  const hasTsConfig = existsSync(join(absRoot, 'tsconfig.json'))
  const stack = detectStack(absRoot, hasPkgJson ? pkg : null)
  // Deno runs its own tasks even when a package.json exists; no Node package manager applies.
  const pm = stack.toolName === 'deno' ? null : detectPackageManager(absRoot, hasPkgJson)
  const stackChecks = resolveStackChecks(stack, {
    rootDir: absRoot,
    fast: Boolean(cliArgs.fast),
    findTool: findTool || createToolFinder(absRoot),
  })
  const lockfiles = SUPPORTED_LOCKFILES.filter((f) => existsSync(join(absRoot, f)))

  let userConfig = {}
  let configWarnings = []
  const mjsConfigPath = join(absRoot, 'report.config.mjs')
  const jsonConfigPath = join(absRoot, 'report.config.json')
  if (existsSync(mjsConfigPath)) {
    const envSnapshot = snapshotGuardedEnv()
    try {
      const mod = await import(pathToFileURL(mjsConfigPath).href)
      userConfig = mod.default || mod
    } finally {
      configWarnings = restoreGuardedEnv(envSnapshot, 'report.config.mjs')
    }
  } else if (existsSync(jsonConfigPath)) {
    userConfig = readJsonSafe(jsonConfigPath) || {}
  }

  const hasPrettier =
    existsSync(join(absRoot, '.prettierrc')) ||
    existsSync(join(absRoot, '.prettierrc.json')) ||
    existsSync(join(absRoot, 'prettier.config.js')) ||
    Boolean(pkg.devDependencies?.prettier)

  if (scripts.test && NPM_PLACEHOLDER_TEST_RE.test(scripts.test)) delete scripts.test
  const rawTestScript = scripts['test:coverage'] || scripts.test || ''
  const nodeTestRunner = detectNodeTestRunner(rawTestScript, { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) })
  const isVitest = nodeTestRunner === 'vitest'
  const needsVitestRun = /\bvitest\b/i.test(rawTestScript) && !/\bvitest\b.*(?:^|\s)(?:run|--run)(?=\s|$)/i.test(rawTestScript)
  const nodeTestExtras = {
    runner: nodeTestRunner,
    isVitest,
    needsVitestRun,
    withCoverage: Boolean(scripts['test:coverage']),
    karma: nodeTestRunner === 'angular' && angularUsesKarma(absRoot),
  }
  const tsProject = stack.id === 'angular' && existsSync(join(absRoot, 'tsconfig.app.json')) ? ['-p', 'tsconfig.app.json'] : []
  const bundleDir = userConfig.checks?.bundle?.distDir || stack.bundleDir

  const nodeChecks = {
    lint: resolveLintCheck(pm, scripts),
    format:
      pm && scripts['format:check']
        ? { enabled: true, label: 'Format Check', cmd: pm, args: ['run', 'format:check'] }
        : pm && hasPrettier
          ? {
              enabled: true,
              label: 'Prettier Check',
              cmd: pm,
              args: pmExecArgs(pm, ['prettier', '--check', '--no-error-on-unmatched-pattern', ...resolvePrettierGlobs(absRoot)]),
            }
          : { enabled: false, label: 'Format Check', reason: 'Prettier not configured' },
    typecheck:
      pm && scripts.typecheck
        ? { enabled: true, label: 'TypeScript', cmd: pm, args: ['run', 'typecheck'] }
        : pm && hasTsConfig
          ? { enabled: true, label: 'TypeScript (tsc)', cmd: pm, args: pmExecArgs(pm, ['tsc', '--noEmit', ...tsProject]) }
          : { enabled: false, label: 'TypeScript', reason: 'No tsconfig.json or typecheck script' },
    test:
      pm && scripts['test:coverage']
        ? { enabled: true, label: 'Unit Tests & Coverage', cmd: pm, args: ['run', 'test:coverage'], ...nodeTestExtras }
        : pm && scripts.test
          ? { enabled: true, label: 'Unit Tests', cmd: pm, args: ['run', 'test'], ...nodeTestExtras }
          : pm === 'bun' && hasBunTestFiles(absRoot)
            ? { enabled: true, label: 'Bun Tests', cmd: 'bun', args: ['test'], runner: 'bun' }
            : { enabled: false, label: 'Unit Tests', reason: 'No test script detected' },
    build:
      pm && scripts.build
        ? { enabled: !cliArgs.fast && !cliArgs.skipBuild, label: 'Production Build', cmd: pm, args: ['run', 'build'] }
        : { enabled: false, label: 'Build', reason: 'No build script in package.json' },
    bundle: {
      enabled: !cliArgs.fast && Boolean(bundleDir),
      label: 'Bundle & Asset Budget',
      distDir: bundleDir || '',
      budgetKb: 500,
      ...(bundleDir ? {} : { reason: `No client bundle for a ${stack.label} project` }),
    },
    deps: {
      enabled: (Boolean(pm) || ['composer', 'flutter', 'dart'].includes(stack.toolName)) && !cliArgs.fast && !cliArgs.skipSecurity,
      label: 'Dependencies & Licenses',
    },
    secrets: {
      enabled: !cliArgs.fast && !cliArgs.skipSecurity,
      label: 'Secret & Env Hygiene',
    },
    appsec: {
      enabled: true,
      label: 'Pre-Pentest AppSec Audit',
      runMisconfig: !cliArgs.fast && !cliArgs.skipSecurity,
    },
    pentest: {
      enabled: !cliArgs.fast && !cliArgs.skipSecurity,
      label: 'DAST Baseline (OWASP ZAP)',
    },
    osv: { enabled: !cliArgs.fast && !cliArgs.skipSecurity && lockfiles.length > 0, label: 'OSV-Scanner' },
    trivy: { enabled: !cliArgs.fast && !cliArgs.skipSecurity, label: 'Trivy Security Scan' },
    sonarqube: { enabled: !cliArgs.fast && !cliArgs.skipSecurity, label: 'SonarQube Quality Gate' },
  }

  const sonarEndpoint = resolveSonarEndpoint({ userConfig, sonarProps, configWarnings })
  const outDir = resolveOutDir(absRoot, cliArgs.outDir, userConfig.outDir, sonarEndpoint.warnings)
  const timeZone = validTimeZone(userConfig.timeZone) || validTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone) || 'UTC'
  if (userConfig.timeZone && !validTimeZone(userConfig.timeZone)) sonarEndpoint.warnings.push(`Unknown timeZone "${userConfig.timeZone}" in the report config; using ${timeZone}.`)
  const requestedLang = cliArgs.lang || userConfig.lang

  const presetKey = userConfig.theme?.preset || 'sky'
  const preset = THEME_PRESETS[presetKey] || THEME_PRESETS.sky

  const detectedChecks = { ...nodeChecks, ...stackChecks }
  const mergedChecks = { ...detectedChecks }
  if (userConfig.checks) {
    for (const [key, val] of Object.entries(userConfig.checks)) {
      mergedChecks[key] = typeof val === 'boolean' ? { ...mergedChecks[key], enabled: val } : { ...mergedChecks[key], ...val }
    }
  }

  if (cliArgs.fast && mergedChecks.build && !mergedChecks.build.enabled && !mergedChecks.build.reason) {
    mergedChecks.build = { ...mergedChecks.build, reason: 'Skipped via --fast' }
  }
  if (cliArgs.skipTests) mergedChecks.test = { ...mergedChecks.test, enabled: false, reason: 'Skipped via --skip-tests' }
  if (cliArgs.skipBuild) mergedChecks.build = { ...mergedChecks.build, enabled: false, reason: 'Skipped via --skip-build' }
  if (cliArgs.withBuild && pm && scripts.build) mergedChecks.build = { ...mergedChecks.build, enabled: true }

  return {
    rootDir: absRoot,
    outDir,
    packageManager: pm || stack.toolName || 'none',
    stack: {
      id: stack.id,
      label: stack.label,
      language: stack.language,
      framework: stack.framework,
      toolName: stack.toolName,
      frontend: stack.frontend,
      preview: stack.preview,
      sourceDirs: stack.sourceDirs,
      headerConfigFiles: stack.headerConfigFiles,
    },
    hasPkgJson,
    lang: requestedLang === 'th' ? 'th' : 'en',
    timeZone,
    lockfiles,
    project: {
      name: userConfig.project?.name || pkg.name || basename(absRoot),
      displayName: userConfig.project?.displayName || userConfig.project?.name || pkg.name || basename(absRoot),
      version: userConfig.project?.version || pkg.version || '0.0.0',
      description: userConfig.project?.description ?? pkg.description ?? '',
      dependenciesCount: countDirectDependencies(absRoot, stack, hasPkgJson ? pkg : null),
      devDependenciesCount: Object.keys(pkg.devDependencies || {}).length,
    },
    theme: {
      mode: (cliArgs.theme || userConfig.theme?.mode) === 'dark' ? 'dark' : 'light',
      preset: presetKey,
      accent: cliArgs.accent || userConfig.theme?.accent || preset.accent,
      accentSoft: userConfig.theme?.accentSoft || preset.accentSoft,
    },
    docker: {
      enabled: !cliArgs.noDocker && (userConfig.docker?.enabled ?? true),
    },
    limits: {
      maxListItems: Number.isFinite(Number(userConfig.limits?.maxListItems)) ? Math.max(0, Number(userConfig.limits.maxListItems)) : 0,
    },
    sonarqube: {
      hostUrl: sonarEndpoint.hostUrl,
      teamHostHint: userConfig.sonarqube?.teamHostHint || 'https://your-sonarqube-host',
      projectKey: process.env.SONAR_PROJECT_KEY || userConfig.sonarqube?.projectKey || sonarProps['sonar.projectKey'] || pkg.name || basename(absRoot),
      // Branch analysis needs SonarQube Developer Edition or SonarCloud; Community Edition only has the main branch.
      branch: String(process.env.SONAR_BRANCH || userConfig.sonarqube?.branch || '').trim(),
      token: sonarEndpoint.token,
      blockedReason: sonarEndpoint.blockedReason,
      warnings: sonarEndpoint.warnings,
      envFiles: sonarEnv.loadedFiles,
    },
    // Read once here, right after the config module ran, so a timer it left behind cannot change them later.
    pentest: {
      envTargetUrl: (process.env.PENTEST_TARGET_URL || '').trim(),
      envTargetOrigin: envOriginOf('PENTEST_TARGET_URL'),
    },
    checks: mergedChecks,
  }
}

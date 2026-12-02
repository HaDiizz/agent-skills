import { existsSync, readFileSync } from 'node:fs'
import { delimiter, isAbsolute, join } from 'node:path'

// MARK: - Constants

const NODE_PMS = new Set(['npm', 'pnpm', 'yarn', 'bun'])
const MUTATING_FLAG_RE = /(?:^|\s)(?:--fix(?:-type(?:=\S+)?)?|--write|-w)(?=\s|$)/
const HEADER_CONFIG_FILES = [
  'next.config.js',
  'next.config.mjs',
  'next.config.ts',
  'nuxt.config.js',
  'nuxt.config.ts',
  'vercel.json',
  'netlify.toml',
  '_headers',
  'public/_headers',
  'static/_headers',
  'staticwebapp.config.json',
  'firebase.json',
]
// Directories that hold dependencies, build output or caches in the supported ecosystems.
export const STACK_IGNORE_DIRS = [
  'vendor',
  '.venv',
  'venv',
  '__pycache__',
  '.tox',
  '.mypy_cache',
  '.pytest_cache',
  '.ruff_cache',
  'target',
  '.gradle',
  'build',
  'out',
  'storage',
  'bootstrap',
  'tmp',
  'log',
  '.bundle',
  '.svelte-kit',
  '.nuxt',
  '.output',
  '.angular',
  '.dart_tool',
]
const NODE_LOCKFILES = ['pnpm-lock.yaml', 'package-lock.json', 'yarn.lock', 'bun.lock', 'bun.lockb']
// Node frameworks that serve an app (no client bundle of their own, no static preview).
const NODE_SERVER_FRAMEWORKS = {
  '@nestjs/core': 'NestJS',
  express: 'Express',
  fastify: 'Fastify',
  koa: 'Koa',
  elysia: 'Elysia',
  '@adonisjs/core': 'AdonisJS',
}

// MARK: - Helpers

function readText(path) {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return ''
  }
}

function readTextOrNull(path) {
  return existsSync(path) ? readText(path) : null
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

export function isNodePackageManager(pm) {
  return NODE_PMS.has(pm)
}

function firstExisting(rootDir, candidates) {
  return candidates.find((rel) => existsSync(join(rootDir, rel))) || null
}

function profile(fields) {
  return {
    language: null,
    framework: null,
    toolName: null,
    frontend: false,
    bundleDir: null,
    preview: null,
    sourceDirs: ['src', 'app', 'pages', 'components', 'lib'],
    headerConfigFiles: [],
    ...fields,
  }
}

// Angular writes to angular.json's outputPath, and the application builder adds a browser/ folder.
function resolveAngularOutput(rootDir) {
  const ws = readJson(join(rootDir, 'angular.json'))
  const projects = ws?.projects || {}
  const name = ws?.defaultProject && projects[ws.defaultProject] ? ws.defaultProject : Object.keys(projects)[0]
  const options = name ? projects[name]?.architect?.build?.options || projects[name]?.targets?.build?.options : null
  const rawOutput = options?.outputPath
  const base = typeof rawOutput === 'string' ? rawOutput : rawOutput?.base || (name ? `dist/${name}` : 'dist')
  const browser = typeof rawOutput === 'object' && rawOutput?.browser !== undefined ? rawOutput.browser : 'browser'
  const withBrowser = browser ? `${base.replace(/\/+$/, '')}/${browser}` : base
  return existsSync(join(rootDir, withBrowser)) ? withBrowser : base.replace(/\/+$/, '')
}

function nextIsStaticExport(rootDir) {
  const file = firstExisting(rootDir, ['next.config.js', 'next.config.mjs', 'next.config.ts'])
  return file ? /\boutput\s*:\s*['"]export['"]/.test(readText(join(rootDir, file))) : false
}

function detectNodeDistDir(rootDir) {
  return firstExisting(rootDir, ['dist', 'build', 'out']) || 'dist'
}

// Reads deno.json / deno.jsonc. JSONC comments are removed outside strings before parsing.
export function readDenoConfig(rootDir) {
  for (const name of ['deno.json', 'deno.jsonc']) {
    const raw = readText(join(rootDir, name))
    if (!raw) continue
    let out = ''
    let inString = false
    for (let i = 0; i < raw.length; i += 1) {
      const ch = raw[i]
      if (inString) {
        out += ch
        if (ch === '\\') {
          out += raw[i + 1] ?? ''
          i += 1
        } else if (ch === '"') inString = false
      } else if (ch === '"') {
        inString = true
        out += ch
      } else if (ch === '/' && raw[i + 1] === '/') {
        while (i < raw.length && raw[i] !== '\n') i += 1
        out += '\n'
      } else if (ch === '/' && raw[i + 1] === '*') {
        i += 2
        while (i < raw.length && !(raw[i] === '*' && raw[i + 1] === '/')) i += 1
        i += 1
      } else out += ch
    }
    try {
      return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'))
    } catch {
      return {}
    }
  }
  return null
}

// MARK: - Stack Detection

// Backend manifests win over package.json: a Laravel or Django app that bundles assets with Vite is still a
// PHP or Python application, and its DAST target is the backend, not the asset preview.
export function detectStack(rootDir, pkg = null) {
  const has = (rel) => existsSync(join(rootDir, rel))
  const deps = { ...(pkg?.dependencies || {}), ...(pkg?.devDependencies || {}) }
  const hasPkg = Boolean(pkg)

  if (has('composer.json')) {
    const composer = readJson(join(rootDir, 'composer.json')) || {}
    const laravel = has('artisan') || Boolean(composer.require?.['laravel/framework'])
    if (laravel) {
      return profile({
        id: 'laravel',
        label: 'Laravel',
        language: 'php',
        framework: 'laravel',
        toolName: 'composer',
        frontend: hasPkg,
        bundleDir: hasPkg ? 'public/build' : null,
        sourceDirs: ['app', 'routes', 'resources', 'config', 'database'],
        headerConfigFiles: ['app/Http/Middleware', 'bootstrap/app.php'],
      })
    }
    return profile({ id: 'php', label: 'PHP', language: 'php', toolName: 'composer', sourceDirs: ['src', 'app', 'lib', 'public', 'templates'] })
  }
  if (has('go.mod')) return profile({ id: 'go', label: 'Go', language: 'go', toolName: 'go', sourceDirs: ['.'] })
  if (has('Cargo.toml')) return profile({ id: 'rust', label: 'Rust', language: 'rust', toolName: 'cargo', sourceDirs: ['src'] })
  if (has('pom.xml')) return profile({ id: 'maven', label: 'Java (Maven)', language: 'java', toolName: 'maven', sourceDirs: ['src/main'] })
  if (has('build.gradle') || has('build.gradle.kts')) {
    return profile({ id: 'gradle', label: 'JVM (Gradle)', language: 'java', toolName: 'gradle', sourceDirs: ['src/main', 'app/src/main'] })
  }
  if (has('Gemfile')) {
    const rails = has('config/application.rb')
    return profile({
      id: rails ? 'rails' : 'ruby',
      label: rails ? 'Ruby on Rails' : 'Ruby',
      language: 'ruby',
      framework: rails ? 'rails' : null,
      toolName: 'bundler',
      sourceDirs: rails ? ['app', 'config', 'lib'] : ['lib', 'app'],
    })
  }
  if (has('manage.py')) {
    return profile({ id: 'django', label: 'Django', language: 'python', framework: 'django', toolName: 'pip', sourceDirs: ['.'] })
  }
  if (['pyproject.toml', 'requirements.txt', 'setup.py', 'Pipfile'].some(has)) {
    return profile({ id: 'python', label: 'Python', language: 'python', toolName: 'pip', sourceDirs: ['.'] })
  }

  if (has('pubspec.yaml')) {
    const flutter = /\bsdk:\s*flutter\b/.test(readText(join(rootDir, 'pubspec.yaml')))
    const web = flutter && has('web')
    return profile({
      id: flutter ? 'flutter' : 'dart',
      label: flutter ? 'Flutter' : 'Dart',
      language: 'dart',
      framework: flutter ? 'flutter' : null,
      toolName: flutter ? 'flutter' : 'dart',
      frontend: web,
      bundleDir: web ? 'build/web' : null,
      preview: web ? { kind: 'static', dir: 'build/web' } : null,
      sourceDirs: flutter ? ['lib'] : ['lib', 'bin'],
    })
  }

  // A Deno project has deno.json and no Node lockfile (a package.json alone is allowed in Deno 2).
  const denoConfig = readDenoConfig(rootDir)
  if (denoConfig && !NODE_LOCKFILES.some(has)) {
    const imports = JSON.stringify(denoConfig.imports || {})
    const hono = /hono/.test(imports) || Boolean(deps.hono)
    const fresh = /\$fresh|@fresh\/core/.test(imports)
    return profile({
      id: 'deno',
      label: hono ? 'Hono (Deno)' : fresh ? 'Fresh (Deno)' : 'Deno',
      language: 'js',
      framework: hono ? 'hono' : fresh ? 'fresh' : null,
      toolName: 'deno',
      sourceDirs: ['.'],
      headerConfigFiles: HEADER_CONFIG_FILES,
    })
  }

  if (!hasPkg) return profile({ id: 'unknown', label: 'Unknown', sourceDirs: ['src', 'app', 'lib'] })

  const nodeBase = { language: 'js', headerConfigFiles: HEADER_CONFIG_FILES }
  if (deps.next) {
    const staticExport = nextIsStaticExport(rootDir)
    return profile({
      ...nodeBase,
      id: 'next',
      label: 'Next.js',
      framework: 'next',
      frontend: true,
      bundleDir: staticExport ? 'out' : '.next/static',
      preview: staticExport ? { kind: 'static', dir: 'out' } : { kind: 'next' },
      sourceDirs: ['src', 'app', 'pages', 'components', 'lib'],
    })
  }
  if (deps.nuxt || deps.nuxt3) {
    return profile({
      ...nodeBase,
      id: 'nuxt',
      label: 'Nuxt',
      framework: 'nuxt',
      frontend: true,
      bundleDir: '.output/public',
      preview: has('.output/server/index.mjs') ? { kind: 'nuxt' } : { kind: 'static', dir: '.output/public' },
      sourceDirs: ['app', 'pages', 'components', 'composables', 'layouts', 'plugins', 'server', 'utils', 'src'],
    })
  }
  if (deps['@angular/core']) {
    const output = resolveAngularOutput(rootDir)
    return profile({
      ...nodeBase,
      id: 'angular',
      label: 'Angular',
      framework: 'angular',
      frontend: true,
      bundleDir: output,
      preview: { kind: 'static', dir: output },
      sourceDirs: ['src', 'projects'],
    })
  }
  if (deps['@sveltejs/kit']) {
    return profile({
      ...nodeBase,
      id: 'sveltekit',
      label: 'SvelteKit',
      framework: 'sveltekit',
      frontend: true,
      bundleDir: has('build') ? 'build' : '.svelte-kit/output/client',
      preview: { kind: 'vite' },
      sourceDirs: ['src'],
    })
  }
  // Hono (also with @hono/vite-dev-server or HonoX) serves the app: no client bundle budget, no static preview.
  if (deps.hono || deps.honox) {
    return profile({
      ...nodeBase,
      id: 'hono',
      label: deps.honox ? 'HonoX' : 'Hono',
      framework: 'hono',
      sourceDirs: ['src', 'app', 'lib', 'routes'],
    })
  }
  const hasViteConfig = ['vite.config.js', 'vite.config.mjs', 'vite.config.ts', 'vite.config.mts'].some(has)
  if (deps.vite || hasViteConfig) {
    return profile({ ...nodeBase, id: 'vite', label: 'Vite', framework: 'vite', frontend: true, bundleDir: 'dist', preview: { kind: 'vite' } })
  }
  const serverDep = Object.keys(NODE_SERVER_FRAMEWORKS).find((name) => deps[name])
  if (serverDep) {
    return profile({ ...nodeBase, id: 'node-server', label: NODE_SERVER_FRAMEWORKS[serverDep], framework: serverDep.replace(/^@|\/core$/g, '') })
  }
  const distDir = detectNodeDistDir(rootDir)
  return profile({
    ...nodeBase,
    id: 'node',
    label: 'Node.js',
    frontend: existsSync(join(rootDir, distDir, 'index.html')),
    bundleDir: distDir,
    // Only a folder with an index.html is a static site; anything else is a server the user starts.
    preview: existsSync(join(rootDir, distDir, 'index.html')) ? { kind: 'static', dir: distDir } : null,
  })
}

// MARK: - Tool Lookup

// Project folders a package manager installs tools into, and the tools each one may provide. A folder only
// serves its own ecosystem: a `go` or `gofmt` committed under .venv/bin is never picked over the real one.
const PYTHON_TOOLS = new Set(['python', 'python3', 'pytest', 'ruff', 'flake8', 'black', 'mypy'])
const LOCAL_TOOL_DIRS = [
  { dir: 'vendor/bin', tools: new Set(['phpstan', 'pint', 'php-cs-fixer', 'pest', 'phpunit']) },
  { dir: '.venv/bin', tools: PYTHON_TOOLS },
  { dir: 'venv/bin', tools: PYTHON_TOOLS },
  { dir: '.venv/Scripts', tools: PYTHON_TOOLS },
  { dir: 'venv/Scripts', tools: PYTHON_TOOLS },
  { dir: '.fvm/flutter_sdk/bin', tools: new Set(['flutter', 'dart']) },
]

// Finds a tool the project pins locally (vendor/bin, .venv/bin, .fvm) before one on PATH.
export function createToolFinder(rootDir, { pathEnv = process.env.PATH || '', platform = process.platform } = {}) {
  const exts = platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : ['']
  // Relative PATH entries (".", "bin") would resolve inside the project, so only absolute ones count.
  const pathDirs = pathEnv.split(delimiter).filter((dir) => dir && isAbsolute(dir))
  // Returns what to spawn (with the project root as cwd): a project-relative path for a pinned tool, the bare
  // name for one on PATH. Both resolve the same way when run, and neither puts a machine path in the report.
  return function findTool(name, { localOnly = false } = {}) {
    for (const { dir, tools } of LOCAL_TOOL_DIRS) {
      if (!tools.has(name)) continue
      for (const ext of exts) {
        if (existsSync(join(rootDir, dir, `${name}${ext}`))) return `./${dir}/${name}${ext}`
      }
    }
    if (localOnly) return null
    for (const dir of pathDirs) {
      for (const ext of exts) {
        if (existsSync(join(dir, `${name}${ext}`))) return name
      }
    }
    return null
  }
}

function missing(label, tools) {
  return { enabled: false, label, reason: `${tools} not found (project vendor/venv or PATH)` }
}

function composerScriptText(value) {
  return Array.isArray(value) ? value.join(' && ') : String(value || '')
}

// MARK: - Checks Per Stack

// Lint, format, typecheck, test and build commands for stacks that are not driven by package.json.
// Returns only the keys this stack defines; the caller keeps package.json checks for the rest.
export function resolveStackChecks(stack, { rootDir, fast = false, findTool }) {
  const checks = {}
  const fileHas = (rel, re) => re.test(readText(join(rootDir, rel)))
  const has = (rel) => existsSync(join(rootDir, rel))

  if (stack.language === 'go') {
    const go = findTool('go')
    if (!go) return { lint: missing('Go Vet', 'go'), format: missing('gofmt', 'go'), test: missing('Go Tests', 'go'), build: missing('Go Build', 'go') }
    const golangci = findTool('golangci-lint')
    checks.lint = golangci
      ? { enabled: true, label: 'golangci-lint', cmd: golangci, args: ['run', './...'] }
      : { enabled: true, label: 'Go Vet', cmd: go, args: ['vet', './...'] }
    const gofmt = findTool('gofmt')
    checks.format = gofmt
      ? { enabled: true, label: 'gofmt', cmd: gofmt, args: ['-l', '.'], emptyOutputRequired: true, ignoreOutputRe: '^vendor/' }
      : missing('gofmt', 'gofmt')
    checks.typecheck = { enabled: false, label: 'Type Check', reason: 'Go type checking happens in go vet / go build' }
    checks.test = { enabled: true, label: 'Go Tests & Coverage', cmd: go, args: ['test', '-json', './...'], runner: 'go', timeoutMs: 600_000 }
    checks.build = { enabled: !fast, label: 'Go Build', cmd: go, args: ['build', './...'], timeoutMs: 600_000 }
    return checks
  }

  if (stack.language === 'php') {
    const composerJson = readJson(join(rootDir, 'composer.json')) || {}
    const scripts = composerJson.scripts || {}
    const composer = findTool('composer')
    const php = findTool('php')
    const composerScript = (names) => {
      const name = names.find((n) => scripts[n] && !MUTATING_FLAG_RE.test(composerScriptText(scripts[n])))
      return name && composer ? { cmd: composer, args: ['run-script', name, '--no-interaction'] } : null
    }

    const phpstan = findTool('phpstan', { localOnly: true })
    const lintScript = composerScript(['lint', 'analyse', 'analyze', 'phpstan'])
    checks.lint = lintScript
      ? { enabled: true, label: 'Composer Lint', ...lintScript }
      : phpstan
        ? { enabled: true, label: 'PHPStan', cmd: phpstan, args: ['analyse', '--no-progress', '--no-interaction'] }
        : { enabled: false, label: 'PHP Lint', reason: 'No composer lint/analyse script or vendor/bin/phpstan' }

    const pint = findTool('pint', { localOnly: true })
    const csFixer = findTool('php-cs-fixer', { localOnly: true })
    checks.format = pint
      ? { enabled: true, label: 'Laravel Pint', cmd: pint, args: ['--test'] }
      : csFixer
        ? { enabled: true, label: 'PHP CS Fixer', cmd: csFixer, args: ['fix', '--dry-run', '--diff'] }
        : { enabled: false, label: 'Format Check', reason: 'No vendor/bin/pint or vendor/bin/php-cs-fixer' }

    checks.typecheck = { enabled: false, label: 'Type Check', reason: 'Covered by the PHP lint step (PHPStan)' }

    const testScript = composerScript(['test'])
    const pest = findTool('pest', { localOnly: true })
    const phpunit = findTool('phpunit', { localOnly: true })
    if (testScript) checks.test = { enabled: true, label: 'PHP Tests', ...testScript, runner: 'phpunit' }
    else if (stack.framework === 'laravel' && php && has('artisan')) {
      checks.test = { enabled: true, label: 'Laravel Tests', cmd: php, args: ['artisan', 'test'], runner: 'phpunit' }
    } else if (pest) checks.test = { enabled: true, label: 'Pest', cmd: pest, args: [], runner: 'phpunit' }
    else if (phpunit) checks.test = { enabled: true, label: 'PHPUnit', cmd: phpunit, args: [], runner: 'phpunit' }
    else checks.test = { enabled: false, label: 'PHP Tests', reason: 'No composer test script, artisan, pest or phpunit' }
    return checks
  }

  if (stack.language === 'python') {
    const ruff = findTool('ruff')
    const python = findTool('python', { localOnly: true }) || findTool('python3') || findTool('python')
    checks.lint = ruff
      ? { enabled: true, label: 'Ruff', cmd: ruff, args: ['check', '.'] }
      : findTool('flake8')
        ? { enabled: true, label: 'Flake8', cmd: findTool('flake8'), args: ['.'] }
        : missing('Python Lint', 'ruff / flake8')
    checks.format = ruff
      ? { enabled: true, label: 'Ruff Format', cmd: ruff, args: ['format', '--check', '.'] }
      : findTool('black')
        ? { enabled: true, label: 'Black', cmd: findTool('black'), args: ['--check', '.'] }
        : missing('Format Check', 'ruff / black')
    const mypyConfigured = has('mypy.ini') || has('.mypy.ini') || fileHas('pyproject.toml', /\[tool\.mypy\]/) || fileHas('setup.cfg', /\[mypy\]/)
    const mypy = findTool('mypy')
    checks.typecheck =
      mypyConfigured && mypy
        ? { enabled: true, label: 'mypy', cmd: mypy, args: ['.'] }
        : { enabled: false, label: 'Type Check', reason: mypyConfigured ? 'mypy is configured but not installed' : 'mypy is not configured' }
    const pytest = findTool('pytest')
    const declaresPytestCov = ['pyproject.toml', 'requirements.txt', 'requirements-dev.txt', 'setup.cfg', 'Pipfile'].some((f) => fileHas(f, /pytest-cov/))
    if (pytest) {
      checks.test = { enabled: true, label: 'pytest', cmd: pytest, args: ['-q', ...(declaresPytestCov ? ['--cov', '--cov-report=term'] : [])], runner: 'pytest' }
    } else if (stack.framework === 'django' && python) {
      checks.test = { enabled: true, label: 'Django Tests', cmd: python, args: ['manage.py', 'test'], runner: 'django' }
    } else checks.test = missing('Python Tests', 'pytest')
    return checks
  }

  if (stack.language === 'rust') {
    const cargo = findTool('cargo')
    if (!cargo) return { lint: missing('Clippy', 'cargo'), format: missing('rustfmt', 'cargo'), test: missing('Cargo Tests', 'cargo'), build: missing('Cargo Build', 'cargo') }
    checks.lint = findTool('cargo-clippy')
      ? { enabled: true, label: 'Clippy', cmd: cargo, args: ['clippy', '--all-targets', '--quiet'], timeoutMs: 600_000 }
      : missing('Clippy', 'cargo-clippy')
    checks.format = findTool('cargo-fmt') ? { enabled: true, label: 'rustfmt', cmd: cargo, args: ['fmt', '--check'] } : missing('rustfmt', 'cargo-fmt')
    checks.typecheck = { enabled: false, label: 'Type Check', reason: 'Rust type checking happens in cargo build / clippy' }
    checks.test = { enabled: true, label: 'Cargo Tests', cmd: cargo, args: ['test'], runner: 'cargo', timeoutMs: 900_000 }
    checks.build = { enabled: !fast, label: 'Cargo Build', cmd: cargo, args: ['build'], timeoutMs: 900_000 }
    return checks
  }

  if (stack.language === 'java') {
    const isMaven = stack.id === 'maven'
    const wrapper = isMaven ? (has('mvnw') ? './mvnw' : null) : has('gradlew') ? './gradlew' : null
    const tool = wrapper || findTool(isMaven ? 'mvn' : 'gradle')
    const label = isMaven ? 'Maven' : 'Gradle'
    if (!tool) return { test: missing(`${label} Tests`, isMaven ? 'mvnw / mvn' : 'gradlew / gradle'), build: missing(`${label} Build`, isMaven ? 'mvn' : 'gradle') }
    checks.lint = { enabled: false, label: 'Lint', reason: `Configure a ${label} lint task (checkstyle, spotbugs) in report.config.mjs` }
    checks.format = { enabled: false, label: 'Format Check', reason: `Configure a ${label} format task (spotless) in report.config.mjs` }
    checks.typecheck = { enabled: false, label: 'Type Check', reason: 'Java type checking happens in the build' }
    checks.test = isMaven
      ? { enabled: true, label: 'Maven Tests', cmd: tool, args: ['-B', 'test'], runner: 'maven', timeoutMs: 900_000 }
      : { enabled: true, label: 'Gradle Tests', cmd: tool, args: ['test', '--console=plain'], runner: 'gradle', timeoutMs: 900_000 }
    checks.build = isMaven
      ? { enabled: !fast, label: 'Maven Package', cmd: tool, args: ['-B', '-DskipTests', 'package'], timeoutMs: 900_000 }
      : { enabled: !fast, label: 'Gradle Assemble', cmd: tool, args: ['assemble', '--console=plain'], timeoutMs: 900_000 }
    return checks
  }

  if (stack.language === 'dart') {
    const isFlutter = stack.framework === 'flutter'
    const toolLabel = isFlutter ? 'flutter' : 'dart'
    const main = findTool(toolLabel)
    if (!main) {
      return {
        lint: missing(`${stack.label} Analyze`, toolLabel),
        format: missing('dart format', 'dart'),
        test: missing(`${stack.label} Tests`, toolLabel),
        build: { enabled: false, label: 'Build', reason: `${toolLabel} not found (project .fvm or PATH)` },
      }
    }
    const dart = findTool('dart') || (isFlutter ? null : main)
    // The report never fetches packages (that can rewrite pubspec.lock), so it needs a prior `pub get`.
    const pubReady = has('.dart_tool/package_config.json')
    const notReady = (label) => ({ enabled: false, label, reason: `Run "${toolLabel} pub get" first; the report does not fetch packages` })
    checks.lint = pubReady
      ? { enabled: true, label: `${stack.label} Analyze`, cmd: main, args: isFlutter ? ['analyze', '--no-pub'] : ['analyze'] }
      : notReady(`${stack.label} Analyze`)
    checks.format = dart
      ? { enabled: true, label: 'dart format', cmd: dart, args: ['format', '--output=none', '--set-exit-if-changed', '.'] }
      : missing('dart format', 'dart')
    checks.typecheck = { enabled: false, label: 'Type Check', reason: `Dart type checking happens in ${toolLabel} analyze` }
    const pubspec = readText(join(rootDir, 'pubspec.yaml'))
    if (!has('test')) checks.test = { enabled: false, label: `${stack.label} Tests`, reason: 'No test/ directory' }
    else if (!pubReady) checks.test = notReady(`${stack.label} Tests`)
    else if (isFlutter) checks.test = { enabled: true, label: 'Flutter Tests', cmd: main, args: ['test', '--no-pub', '--machine'], runner: 'flutter', timeoutMs: 900_000 }
    else if (/^\s+test:/m.test(pubspec)) checks.test = { enabled: true, label: 'Dart Tests', cmd: main, args: ['test', '--reporter', 'json'], runner: 'dart-test', timeoutMs: 900_000 }
    else checks.test = { enabled: false, label: 'Dart Tests', reason: 'package:test is not in pubspec.yaml' }
    checks.build =
      isFlutter && has('web')
        ? { enabled: !fast, label: 'Flutter Web Build', cmd: main, args: ['build', 'web', '--no-pub'], timeoutMs: 900_000 }
        : { enabled: false, label: 'Build', reason: isFlutter ? 'No web/ target; set checks.build for another platform (flutter build apk, ipa, ...)' : 'Not applicable to a Dart package' }
    return checks
  }

  if (stack.toolName === 'deno') {
    const deno = findTool('deno')
    if (!deno) return { lint: missing('Deno Lint', 'deno'), format: missing('deno fmt', 'deno'), typecheck: missing('deno check', 'deno'), test: missing('Deno Tests', 'deno') }
    const tasks = readDenoConfig(rootDir)?.tasks || {}
    const taskText = (value) => (typeof value === 'string' ? value : value?.command || '')
    const task = (names) => names.find((name) => tasks[name] && !MUTATING_FLAG_RE.test(taskText(tasks[name])))
    const viaTask = (name, label, extra = {}) => ({ enabled: true, label, cmd: deno, args: ['task', name], ...extra })
    const lintTask = task(['lint:check', 'lint'])
    checks.lint = lintTask ? viaTask(lintTask, 'Deno Lint') : { enabled: true, label: 'Deno Lint', cmd: deno, args: ['lint'] }
    const fmtTask = task(['fmt:check', 'format:check'])
    checks.format = fmtTask ? viaTask(fmtTask, 'deno fmt') : { enabled: true, label: 'deno fmt', cmd: deno, args: ['fmt', '--check'] }
    const checkTask = task(['check', 'typecheck'])
    checks.typecheck = checkTask ? viaTask(checkTask, 'deno check') : { enabled: true, label: 'deno check', cmd: deno, args: ['check', '.'] }
    const testTask = task(['test'])
    // Without a task, tests get the same rights they would have under Node (-A); a task sets its own permissions.
    checks.test = testTask
      ? viaTask(testTask, 'Deno Tests', { runner: 'deno', timeoutMs: 600_000 })
      : { enabled: true, label: 'Deno Tests', cmd: deno, args: ['test', '-A'], runner: 'deno', timeoutMs: 600_000 }
    const buildTask = task(['build'])
    checks.build = buildTask
      ? viaTask(buildTask, 'Deno Build', { enabled: !fast, timeoutMs: 600_000 })
      : { enabled: false, label: 'Build', reason: 'No "build" task in deno.json' }
    return checks
  }

  if (stack.language === 'ruby') {
    const bundle = findTool('bundle')
    if (!bundle) return { lint: missing('RuboCop', 'bundle'), test: missing('Ruby Tests', 'bundle') }
    const lock = readText(join(rootDir, 'Gemfile.lock'))
    checks.lint = /^\s{4}rubocop \(/m.test(lock)
      ? { enabled: true, label: 'RuboCop', cmd: bundle, args: ['exec', 'rubocop'] }
      : { enabled: false, label: 'Lint', reason: 'rubocop is not in Gemfile.lock' }
    checks.format = { enabled: false, label: 'Format Check', reason: 'Formatting is covered by RuboCop' }
    checks.typecheck = { enabled: false, label: 'Type Check', reason: 'Not applicable to Ruby' }
    if (has('spec') && /^\s{4}rspec-core \(/m.test(lock)) checks.test = { enabled: true, label: 'RSpec', cmd: bundle, args: ['exec', 'rspec'], runner: 'rspec' }
    else if (stack.framework === 'rails') checks.test = { enabled: true, label: 'Rails Tests', cmd: bundle, args: ['exec', 'rails', 'test'], runner: 'minitest' }
    else if (has('Rakefile')) checks.test = { enabled: true, label: 'Rake Tests', cmd: bundle, args: ['exec', 'rake', 'test'], runner: 'minitest' }
    else checks.test = { enabled: false, label: 'Ruby Tests', reason: 'No spec/ with rspec, Rails app or Rakefile' }
    return checks
  }

  return checks
}

// MARK: - Direct Dependencies

// Indented `key:` entries of one top-level YAML block, skipping SDK packages (flutter: { sdk: flutter }).
function pubspecBlockKeys(text, block) {
  const lines = String(text || '').split(/\r?\n/)
  const start = lines.findIndex((line) => line.replace(/\s+#.*$/, '').trimEnd() === `${block}:`)
  if (start < 0) return []
  const keys = []
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i]
    if (/^\S/.test(line)) break
    const match = line.match(/^ {2}([A-Za-z0-9_]+):/)
    if (!match) continue
    const body = []
    for (let j = i + 1; j < lines.length && /^ {4,}\S|^\s*$/.test(lines[j]); j += 1) body.push(lines[j])
    if (!body.some((entry) => /^\s+sdk:/.test(entry))) keys.push(match[1])
  }
  return keys
}

// Keys of one TOML table: `name = ...` lines plus `[table.name]` sub-tables.
function tomlTableKeys(text, table) {
  const keys = new Set()
  let inTable = false
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, '').trim()
    const header = line.match(/^\[([^\]]+)\]$/)
    if (header) {
      inTable = header[1] === table
      if (header[1].startsWith(`${table}.`)) keys.add(header[1].slice(table.length + 1))
      continue
    }
    const key = inTable && line.match(/^["']?([A-Za-z0-9_.-]+)["']?\s*=/)
    if (key) keys.add(key[1])
  }
  return [...keys]
}

function countPythonDeps(rootDir) {
  const pyproject = readTextOrNull(join(rootDir, 'pyproject.toml'))
  // `dependencies = [...]` inside the [project] table only: the lookahead stops at the next table header.
  const pep621 = pyproject?.match(/^\[project\]\s*$(?:(?!^\[)[\s\S])*?^dependencies\s*=\s*\[([\s\S]*?)\]/m)
  if (pep621) return (pep621[1].match(/["'][^"']+["']/g) || []).length
  const poetry = tomlTableKeys(pyproject, 'tool.poetry.dependencies').filter((name) => name !== 'python')
  if (poetry.length) return poetry.length
  const requirements = readTextOrNull(join(rootDir, 'requirements.txt'))
  if (requirements !== null) return requirements.split(/\r?\n/).filter((line) => /^[A-Za-z0-9]/.test(line.trim())).length
  const pipfile = readTextOrNull(join(rootDir, 'Pipfile'))
  return pipfile === null ? null : tomlTableKeys(pipfile, 'packages').length
}

function countGemfileDeps(text) {
  let count = 0
  let devDepth = 0
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim()
    if (/^group\b.*\bdo\b/.test(line)) {
      if (devDepth || /:(?:development|test)\b/.test(line)) devDepth += 1
    } else if (devDepth && /^end\b/.test(line)) devDepth -= 1
    else if (!devDepth && /^gem\s+["']/.test(line) && !/\bgroups?:\s*[[:]*\s*:?(?:development|test)\b/.test(line)) count += 1
  }
  return count
}

// Runtime (non-dev) dependencies declared in the stack's own manifest; null when there is none to read.
export function countDirectDependencies(rootDir, stack, pkg = null) {
  const read = (rel) => readTextOrNull(join(rootDir, rel))
  const pkgDeps = pkg ? Object.keys(pkg.dependencies || {}) : null
  switch (stack?.toolName) {
    case 'composer': {
      const composer = readJson(join(rootDir, 'composer.json'))
      return composer ? Object.keys(composer.require || {}).filter((name) => name !== 'php' && !name.startsWith('ext-')).length : null
    }
    case 'go': {
      const gomod = read('go.mod')
      if (gomod === null) return null
      const entries = []
      for (const block of gomod.matchAll(/^require\s*\(([\s\S]*?)^\)/gm)) entries.push(...block[1].split(/\r?\n/))
      for (const single of gomod.matchAll(/^require\s+([^\s(].*)$/gm)) entries.push(single[1])
      return entries.filter((line) => /^\s*\S+\s+v\S+/.test(line) && !/\/\/\s*indirect\b/.test(line)).length
    }
    case 'cargo': {
      const cargo = read('Cargo.toml')
      return cargo === null ? null : tomlTableKeys(cargo, 'dependencies').length
    }
    case 'maven': {
      const pom = read('pom.xml')
      if (pom === null) return null
      const withoutManaged = pom.replace(/<dependencyManagement>[\s\S]*?<\/dependencyManagement>/g, '')
      return (withoutManaged.match(/<dependency>[\s\S]*?<\/dependency>/g) || []).filter((dep) => !/<scope>\s*test\s*<\/scope>/.test(dep)).length
    }
    case 'gradle': {
      const gradle = read('build.gradle.kts') ?? read('build.gradle') ?? read('app/build.gradle.kts') ?? read('app/build.gradle')
      return gradle === null ? null : (gradle.match(/^\s*(?:implementation|api|compileOnly|runtimeOnly)\s*[(\s'"]/gm) || []).length
    }
    case 'bundler': {
      const gemfile = read('Gemfile')
      return gemfile === null ? null : countGemfileDeps(gemfile)
    }
    case 'pip':
      return countPythonDeps(rootDir)
    case 'flutter':
    case 'dart': {
      const pubspec = read('pubspec.yaml')
      return pubspec === null ? null : pubspecBlockKeys(pubspec, 'dependencies').length
    }
    case 'deno': {
      const imports = Object.keys(readDenoConfig(rootDir)?.imports || {})
      return new Set([...imports, ...(pkgDeps || [])]).size
    }
    default:
      return pkgDeps ? pkgDeps.length : null
  }
}

// MARK: - Node Test Runner Detection

export function detectNodeTestRunner(scriptText, deps = {}) {
  const text = String(scriptText || '')
  if (/\bvitest\b/.test(text)) return 'vitest'
  if (/\bjest\b/.test(text)) return 'jest'
  if (/\bng\s+test\b/.test(text)) return 'angular'
  if (/\bbun\s+test\b/.test(text)) return 'bun'
  if (/\b(mocha|ava|node\s+--test|playwright|cypress)\b/.test(text)) return 'other'
  if (deps.vitest) return 'vitest'
  if (deps.jest) return 'jest'
  return 'other'
}

export function angularUsesKarma(rootDir) {
  if (existsSync(join(rootDir, 'karma.conf.js'))) return true
  return /:karma"/.test(readText(join(rootDir, 'angular.json')))
}

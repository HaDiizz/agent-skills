---
name: project-report
description: Bootstrap or run a portable, zero-dependency Project Health Report (`pnpm run report`, or `node scripts/report/index.mjs` in any repository) that generates a customizable interactive HTML, Markdown, and JSON report covering lint/format, type checks, unit tests & coverage, build, OSV-Scanner, Trivy, SonarQube, bundle & license audit, secret hygiene, and pre-pentest AppSec/DAST baseline. Detects the stack (Vite, Next.js, Nuxt, Angular, SvelteKit, Hono, Node servers, Bun, Deno, Laravel/PHP, Go, Python/Django, Rust, Maven/Gradle, Ruby/Rails, Flutter/Dart) and picks its commands. Use when the user asks to add a project health report, security/test report generator, or run a report across different repositories.
---

# Project Report Generator (`project-report`)

Portable, zero-dependency, config-driven project health & AppSec report generator. Produces self-contained **HTML**, **Markdown**, and **JSON** reports with interactive search/filtering, TH/EN UI switching, customizable theme/accent presets, and client-side PNG/Markdown/JSON/PDF export.

Requires Node.js 18 or newer (built-in `fetch`) and nothing else: the scripts import only Node built-ins, so a project installs no package for them. Docker is optional (OSV-Scanner, Trivy, SonarQube scanner, ZAP). The portable templates live in this skill's own folder (the folder that holds this `SKILL.md`, for example `~/.claude/skills/project-report/`): `templates/scripts/report/` (13 modules), `templates/report.config.example.mjs` and `templates/.env.sonar.example`.

## Core Architecture (`scripts/report/`)

1. **`shared.mjs`** — Shared non-rejecting process runner (`execCmd`; on macOS/Linux each command runs in its own process group, so a timeout, Ctrl+C or crash also stops what it started, such as test workers), `whichTool`, `fetchWithTimeout`, package manager exec helper (`pmExecArgs`), `walkFiles`, `toPosixRel`, `formatBytes`, `escapeMdCell`, Docker hardening flags (`dockerSecurityArgs`), host-loopback networking (`hostLoopbackNetworkArgs`, `toContainerUrl`: `--network host` on Linux, `host.docker.internal` on Docker Desktop), named containers removed on timeout or Ctrl+C (`runNamedContainer`), report sanitizing (`sanitizeReportStrings`), digest-pinned scanner images (Trivy, OSV, SonarQube, sonar-scanner, ZAP), unified `runTrivyScan`, and the credential helpers (`scrubbedEnv`, `redactSecrets`, `sanitizeServerUrl`, `evaluateSonarTrust`, env-file origin tracking).
2. **`config.mjs`** — Detects the stack (through `stacks.mjs`), the Node package manager (`pnpm`, `bun`, `yarn`, `npm`) or the stack's own tool (`go`, `composer`, `pip`, `cargo`, `maven`, `gradle`, `bundler`), lockfiles (`pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`, `bun.lock*`, `go.mod`, `Cargo.lock`, `composer.lock`, `Gemfile.lock`, `poetry.lock`, `Pipfile.lock`, `uv.lock`, `pdm.lock`, `requirements.txt`, `pom.xml`, `gradle.lockfile`), `tsconfig.json`, the bundle folder, `sonar-project.properties`, and merges optional `report.config.mjs` or `report.config.json` (which always wins). The lint check runs `check`, `lint:check`, `lint:ci` or `lint` (first one that does not rewrite files); a script containing `--fix` / `--write` is re-run as plain `eslint` or skipped, so a report never edits the working tree.
3. **`runners.mjs`** — Core pipeline runners:
   - **Code Quality & Build:** `lint`, `format`, `typecheck`, `build` (gracefully skipped when unconfigured)
   - **Unit Tests & Coverage:** per-runner counts and coverage (see *Supported stacks*); machine-readable results go to a temp dir, so the project's own `coverage/` (lcov, cobertura) is left untouched. npm's placeholder `test` script ("no test specified") counts as no tests
   - **Supply Chain & Vulnerability Scanning:** OSV-Scanner and Trivy FS via local binary or read-only Docker
   - **SonarQube Quality Gate:** Conditions, A–E ratings, Security Hotspots, open issues, and project-wide coverage gap via SonarQube Web API (auto-loads `.env.sonar` if present). `SONAR_BRANCH` (or `sonarqube.branch` in `report.config.mjs`) reads another branch, which needs Developer Edition or SonarCloud. A gate of `NONE` (nothing analysed on that project or branch yet, or no quality gate assigned) is a warning; only `ERROR` fails. A `SONAR_BRANCH` that the project has never analysed is reported as a missing branch, not a missing project
   - **Repository Hygiene:** Tracked file stats (source files in the stack's language and folders, e.g. `cmd/` and `internal/` for Go; test files per language convention; dependencies, root build output and the report's own scripts and output folder are not counted), language breakdown, largest files, and lockfile check. Go suites are listed per package, relative to the module path, with their test counts
4. **`runners-audit.mjs`** — Extended engineering audits:
   - **Bundle & Asset Budget:** Scans build output (`distDir`) raw & gzipped sizes, flags chunks exceeding `budgetKb` (default `500 KB`)
   - **Dependencies & License Compliance:** Outdated packages (`pnpm` / `npm` / `yarn` NDJSON / `bun outdated` / `composer outdated --no-plugins` / `pub outdated --json`) + license risk classification (`GPL`/`AGPL`/unknown, pnpm only)
   - **Secret Scan & Env Hygiene:** Tracked `.env*` git check + Trivy secret scanner (redacted results)
5. **`runners-pentest.mjs`** — Security engineering checks:
   - **Pre-Pentest AppSec Audit:** Per-language line rules over the stack's source folders, never over the copied `scripts/report/` itself (frontend XSS sinks such as `v-html` without `DOMPurify.sanitize()` and `dangerouslySetInnerHTML`, unescaped template output, shell/eval execution, unsafe deserialization, disabled TLS verification, `target="_blank"` tabnabbing), the security-header audit (nginx config, framework header config or HTML meta CSP), and Trivy IaC/Dockerfile misconfiguration scan. Each finding is a pointer for a reviewer, not proof
   - **OWASP ZAP Baseline Reader:** Ingests `reports/pentest-baseline.json` into the dashboard
6. **`sonar-local.mjs`** — Reads `.env.sonar` safely (`SONAR_TOKEN`, `SONAR_HOST_URL`, `SONAR_PROJECT_KEY`), runs the SonarQube scanner via Docker (project mounted read-only; on Linux the scanner shares the host network so it reaches a server published on `127.0.0.1`) or starts a local SonarQube Community container published on `127.0.0.1` only, runs coverage, waits for SonarQube to finish processing the analysis, and refreshes the report. Without a `sonar-project.properties`, the scan excludes the copied scripts folder, the report output folder (`outDir`, `reports/` by default) and `coverage/**` besides the stack's own exclusions; `SONAR_BRANCH` becomes `-Dsonar.branch.name`. The vetted host is passed as `-Dsonar.host.url` (the command line wins over `sonar-project.properties`), and a scan is refused when `sonar-project.properties` sets `sonar.scanner.*` (proxy, `javaOpts`, truststore), `http(s).*`, `java(x).*`, `sonar.ws.*` or a credential, since those could route the token elsewhere or run code next to it. It warns when an existing `sonarqube-local` container is published on all network interfaces and prints a recreate command that reuses that container's own data volumes (never a bare `docker rm`).
7. **`pentest-baseline.mjs`** — Starts the local preview server (or uses `PENTEST_TARGET_URL`), waits for HTTP readiness, runs OWASP ZAP passive baseline scan (`zap-baseline.py`) via Docker, writes `reports/pentest-baseline.json`, cleanly tears down spawned process groups, and regenerates the report.
8. **`exporters.mjs`** — Generates comprehensive GitHub/GitLab-ready Markdown (`project-report.md`) including failed test cases, SonarQube coverage gap, IaC misconfigs, heavy assets, flagged licenses, and largest files.
9. **`html-builder.mjs`** — Builds a single-file interactive HTML dashboard (`project-report.html`) with safe opaque-origin `localStorage` fallback, TH/EN i18n, section tabs, search & pill filters, contextual help popovers, output modal, light/dark modes, 7 accent presets (`#66A1FF` Azure Sky default), minimal scrollbars, and PNG/MD/JSON/PDF export.
10. **`stacks.mjs`** — Stack detection and per-stack commands (see *Supported stacks*). Backend manifests (`composer.json`, `go.mod`, `Cargo.toml`, `pom.xml`, `build.gradle*`, `Gemfile`, `manage.py`, `pyproject.toml`/`requirements.txt`, `pubspec.yaml`, `deno.json` without a Node lockfile) win over `package.json`, so a Laravel or Django app that bundles assets with Vite is still treated as PHP or Python. Tools are looked up in the project first (`vendor/bin`, `.venv/bin`, `.fvm/flutter_sdk/bin`, `mvnw`, `gradlew`), then on `PATH`; a missing tool skips its check with the reason. Commands in the report use the bare tool name or a `./relative` path, never a machine path. Also counts runtime dependencies from each stack's own manifest (`pubspec.yaml`, `go.mod`, `composer.json`, `Cargo.toml`, `pyproject.toml`/`requirements.txt`/`Pipfile`, `Gemfile`, `pom.xml`, `build.gradle*`, `deno.json` imports).
11. **`test-output.mjs`** — Test summaries for Vitest, Jest, Angular/Karma, Bun, Deno, pytest, Django, PHPUnit/Pest/Laravel, Cargo, Maven Surefire, RSpec and Minitest; `go test -json` and `flutter test --machine` / `dart test --reporter json` events; coverage from istanbul text, LCOV (Bun, Flutter, Deno), pytest-cov and `go tool cover`.
12. **`preview.mjs`** — Chooses how `report:pentest` serves the app: `vite preview`, `next start`, the Nuxt server, or a built-in loopback-only static server (Angular, static exports, built SPAs). Backend stacks are never previewed automatically.
13. **`index.mjs`** — Orchestrator wiring parallel checks while serializing shared Trivy DB cache scans and ordering `build` before `bundle`/`insights`, tracking wall-clock `totalDurationMs`.

## Supported stacks

| Stack | Lint / format / types | Tests (counts, coverage) | Build & bundle | DAST preview |
| --- | --- | --- | --- | --- |
| Vite (Vue, React, Svelte) | `package.json` scripts, Prettier, `tsc` | Vitest JSON + coverage summary; Jest | `dist/` | `vite preview` |
| Next.js | scripts, `tsc` | Vitest / Jest | `.next/static/` only (or `out/` for `output: 'export'`) | `next start` (static server for export) |
| Nuxt | scripts | Vitest | `.output/public/` | `.output/server/index.mjs` or static |
| Angular | scripts, `tsc -p tsconfig.app.json` | `ng test --watch=false` (+ `--browsers=ChromeHeadless` with Karma) | `angular.json` `outputPath` (`/browser`) | built-in static server |
| SvelteKit | scripts | Vitest | `build/` or `.svelte-kit/output/client` | `vite preview` |
| Hono (Node / Bun) | scripts | Vitest / Jest / `bun test` | — (server code, no client bundle) | none: set `PENTEST_TARGET_URL` |
| Node servers (NestJS, Express, Fastify, Koa, Elysia, AdonisJS) | scripts | Vitest / Jest / generic | — | none |
| Node.js (other) | scripts | Vitest / Jest / generic | `dist`/`build`/`out` | static server only if it has an `index.html` |
| Bun (any of the above) | scripts run with `bun run` | `bun test` with LCOV coverage, also when there is no `test` script but `*.test.*` files exist | as the framework | as the framework |
| Deno (incl. Hono, Fresh) | `deno.json` tasks (`lint:check`, `fmt:check`, `check`; tasks that rewrite files are skipped), else `deno lint`, `deno fmt --check`, `deno check .` | `deno test -A --coverage` → `deno coverage --lcov`, or the `test` task (counts only) | `build` task | none |
| Flutter | `flutter analyze --no-pub`, `dart format --set-exit-if-changed` | `flutter test --machine` + `--coverage-path` LCOV | `flutter build web` → `build/web/` when `web/` exists | built-in static server (`<base href>` honoured) |
| Dart | `dart analyze`, `dart format --set-exit-if-changed` | `dart test --reporter json` (counts; coverage needs `package:coverage`) | — | none |
| Laravel / PHP | composer `lint`/`analyse` script or PHPStan; Pint or PHP CS Fixer (`--test`/`--dry-run`) | composer `test` script, `php artisan test`, Pest, PHPUnit | `npm run build` → `public/build/` | none: set `PENTEST_TARGET_URL` |
| Go | `golangci-lint` or `go vet`; `gofmt -l` | `go test -json` + `-coverprofile` | `go build ./...` | none |
| Python / Django | Ruff or Flake8; Ruff format or Black; mypy when configured | pytest (`--cov` when pytest-cov is declared) or `manage.py test` | — | none |
| Rust | Clippy, `cargo fmt --check` | `cargo test` | `cargo build` | none |
| Java (Maven / Gradle) | configure in `report.config.mjs` | `mvnw -B test` (Surefire counts) / `gradlew test` | `package` / `assemble` | none |
| Ruby / Rails | RuboCop (when in `Gemfile.lock`) | RSpec, `rails test`, `rake test` | — | none |

Flutter and Dart need `.dart_tool/package_config.json`: run `flutter pub get` / `dart pub get` first, since the report never fetches packages.

Every stack gets OSV-Scanner, Trivy (vulnerabilities, secrets, IaC), SonarQube, the per-language AppSec rules (XSS sinks and unescaped template output, shell/eval execution, unsafe deserialization, disabled TLS verification, Django `DEBUG = True`), and the security-header audit, which reads nginx config, `next.config.*`, `nuxt.config.*`, `vercel.json`, `netlify.toml`, `_headers`, `staticwebapp.config.json`, `firebase.json` and Laravel middleware, and suggests fixes in that file's syntax. Composer and pub (`flutter pub outdated --json`, `dart pub outdated --json`) packages are checked for updates like npm packages; pub also flags discontinued packages and versions affected by an advisory. Bun uses `bun outdated`. OSV-Scanner reads `pubspec.lock` and `bun.lock` but not `bun.lockb` (that check is skipped with the hint `bun install --save-text-lockfile`) or `deno.lock` (not supported by OSV; Trivy still scans the workspace). A backend app has no automatic DAST preview: start it, then `PENTEST_TARGET_URL=http://localhost:<port> node scripts/report/pentest-baseline.mjs`, or set `checks.pentest.previewCmd`. `report:sonar` generates coverage for Vitest, Jest, Bun, Deno, Flutter (`sonar.dart.lcov.reportPaths`), Go and pytest-cov, with LCOV paths made relative for the containerised scanner; Maven/Gradle projects are pointed to the build plugin (`mvnw verify sonar:sonar`, `gradlew sonar`) because the standalone scanner cannot compile Java.

## Bootstrapping Into a New Project

1. Copy all files from `templates/scripts/report/` in this skill's folder into `<target-repo>/scripts/report/`.
2. For JS/TS projects, add scripts to `<target-repo>/package.json`:
   ```json
   "report": "node scripts/report/index.mjs",
   "report:fast": "node scripts/report/index.mjs --fast",
   "report:sonar": "node scripts/report/sonar-local.mjs",
   "report:pentest": "node scripts/report/pentest-baseline.mjs"
   ```
   (For projects without a `package.json` (Go, Rust, Python, PHP, Java, Ruby, Flutter/Dart, Deno), run `node scripts/report/index.mjs`, `node scripts/report/sonar-local.mjs` and `node scripts/report/pentest-baseline.mjs` directly; Node.js 18+ is the only requirement. A `Makefile`, `composer.json` script or task runner entry can wrap them.)
3. Optionally copy `templates/report.config.example.mjs` to `<target-repo>/report.config.mjs` to customize `lang` (`'en'` or `'th'`), `timeZone`, `project.displayName`, `theme`, `sonarqube.teamHostHint`, `checks.bundle.distDir`, custom check commands (any check's `cmd`/`args` replaces the detected one, for example `staticcheck` or `checkstyle`), `checks.pentest.previewCmd` (how to start a backend for DAST), or `limits.maxListItems` (cap the file and asset lists in very large repositories; default `0` keeps every entry).
4. Add `reports/`, `.env.sonar` and `.env.sonar.local` to `<target-repo>/.gitignore`.

## Environment Variables & SonarQube Auth

To avoid typing tokens on every CLI command, `config.mjs` and `sonar-local.mjs` automatically load `SONAR_*` (and `PENTEST_TARGET_URL`) variables in priority order (never overriding existing shell/CI `process.env` values):

1. Path set in `SONAR_ENV_FILE` (if specified)
2. `<target-repo>/.env.sonar.local` (git-ignored, skipped by Trivy workspace secret scan when untracked)
3. `<target-repo>/.env.sonar` (git-ignored, skipped by Trivy workspace secret scan when untracked)
4. `~/.config/project-report/<project-name>.env` (outside repo)
5. `~/.config/project-report/sonar.env` (outside repo)

Starter template (`templates/.env.sonar.example`):

```env
SONAR_HOST_URL=https://sonarqube.example.com
SONAR_PROJECT_KEY=my-project
SONAR_TOKEN=squ_your_token_here
# SONAR_BRANCH=develop
```

`SONAR_BRANCH` (optional) picks the branch the report reads and the scanner analyses; branch analysis needs Developer Edition or SonarCloud. Leave it unset for the main branch.

For DAST baseline against a staging environment you are allowed to test:

```bash
PENTEST_TARGET_URL=https://staging.example.com pnpm run report:pentest
```

### Credential and target safety

Treat the repository you run this in as untrusted input: it can contain `.env.sonar*`, `sonar-project.properties` and `report.config.mjs`.

**Run it only in repositories you trust.** `report.config.mjs`, the package scripts it runs (lint, test, build) and `scripts/report/` itself are code from the repository, and `report.config.mjs` runs in the same process that holds `SONAR_TOKEN`. The guards below stop a repository *file* from redirecting your token or scan target; they cannot stop repository *code* that reads the token directly. Changes `report.config.mjs` makes to `SONAR_*` or `PENTEST_TARGET_URL` on `process.env` are undone and reported as a warning.

- **Token only goes to a host you chose.** `SONAR_TOKEN` is sent to loopback servers, to a host from your shell or `~/.config/project-report/*.env`, to a host listed in `SONAR_TRUSTED_HOSTS` (comma separated; honoured only from the shell or the home config, never from a repo file), or to a host that arrived in the same repo env file as the token. A host that only `sonar-project.properties`, `report.config.*` or another repo env file names never receives a token that came from elsewhere. The report then shows a warning and no request is sent.
- **No credentials in child processes.** `SONAR_TOKEN`, `SONAR_LOGIN` and `SONAR_PASSWORD` are removed from the environment of lint, test, build and package-manager commands, and known token shapes are redacted from the output stored in the report. Only the scanner container and the report refresh receive the token.
- **URLs are cleaned.** `user:pass@` credentials, query strings and fragments are stripped from SonarQube and DAST URLs; only `http(s)` is accepted. A token sent over plain `http` to a non-loopback host triggers a warning.
- **Shell credentials on refresh.** `report:pentest --refresh-report` passes SonarQube credentials on to the refreshed report only when they came from the shell; values from a file are loaded and vetted again by the child.
- **DAST target guard.** `report:pentest` scans a non-local `PENTEST_TARGET_URL` only when you set it in your shell or home config. A target named by a repository file is refused unless you pass `--allow-external-target`. Only scan systems you own or have written permission to test.
- **Docker.** SonarQube, sonar-scanner and ZAP images are pinned by digest like Trivy and OSV; refresh them deliberately (`docker buildx imagetools inspect <image:tag>`). The scanner mounts the project read-only and drops all capabilities. The scanner and ZAP run as named containers that are removed when they time out or when you press Ctrl+C, and the ZAP preview server is stopped too.
- **Shareable output.** Before the report is written, every string in it is redacted for credentials (SonarQube, GitHub, GitLab, AWS, Slack, Google, npm and OpenAI/Anthropic-style token shapes, JWTs, private key blocks, `*_TOKEN=`/`*_SECRET=`/`*_PASSWORD=`/`*_API_KEY=` assignments, `Authorization` headers, `user@`/`user:pass@` URL credentials, the configured token value) and the absolute project and home paths become `.` and `~`. Redaction is pattern based: read a report before sharing it outside the team. Requests that carry the token refuse HTTP redirects.
- **Config values are checked.** `theme.accent` must be a hex color, `theme.mode` is `light` or `dark`, `lang` is `en` or `th`, an unknown `timeZone` falls back with a warning, and an `outDir` from a config file must stay inside the project (only `--out` can point elsewhere).
- **Project tools.** A tool is taken from a project folder only when the folder belongs to its ecosystem (`vendor/bin` for PHP tools, `.venv`/`venv` for Python tools, `.fvm` for Flutter/Dart), and relative `PATH` entries are ignored. The lint, test and build commands themselves are the project's code.
- **DAST scope.** A baseline against `vite preview`, `next start` or the built-in static server reports the headers of that preview server, not of the production server or CDN. Treat header alerts from a preview as a reminder; scan staging (`PENTEST_TARGET_URL`) for the real answer.
- **Secret scan scope.** A secret in a file git tracks fails the check; one only in a local, git-ignored file (`.env.development`, ...) is listed as `local` and lowers the check to a warning.

## CLI Flags

- `--fast` — Skip build, bundle/deps audits, Docker security scans (OSV/Trivy/IaC), and SonarQube for instant local feedback.
- `--no-docker` — Use local `osv-scanner` / `trivy` binaries only; never invoke Docker.
- `--with-build` / `--skip-build` — Force or skip the production `build` step (default enables `build` whenever `scripts.build` exists).
- `--skip-tests` / `--skip-security` — Skip unit tests or security/audit scanners.
- `--theme light|dark` / `--accent #hex` / `--lang en|th` — Override default report appearance and UI language.
- `--out <dir>` — Custom output directory (default: `reports`).
- `report:pentest` with a backend stack — prints how to set `PENTEST_TARGET_URL` instead of serving the wrong thing.
- `report:pentest --allow-external-target` — Confirm that a non-local target named by a repository file may be scanned; `--refresh-report` regenerates the report afterwards.
- `--open` — Open the generated HTML report in the default browser (macOS, Windows, Linux).
- `--strict` — Exit with code 1 when the overall gate is `failed` (for CI). Without it the command exits 0 whenever the report was written.
- Unknown options are listed in a warning and ignored.

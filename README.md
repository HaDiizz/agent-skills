# agent-skills

Skills for coding agents (tested with Claude Code). A skill is a folder with a `SKILL.md` that tells the agent when to use it, plus the reference files and scripts it reads on demand.

## Skills

| Skill | What it does |
| --- | --- |
| [`api-contract`](api-contract/SKILL.md) | Writes, updates and audits a frontend API contract: one document per screen that says which endpoints the page calls, when, and with what parameters. Generates a self-contained HTML page with screenshots, copy-curl buttons and a Postman collection, and checks the contract against the code and Swagger. |
| [`project-report`](project-report/SKILL.md) | Adds a project health report to a repository: lint, format, types, tests and coverage, build, bundle size, outdated packages and licenses, OSV-Scanner, Trivy, secrets, SonarQube, a static AppSec pass and an OWASP ZAP baseline, in one HTML, Markdown and JSON report. Detects the stack (Vite, Next.js, Nuxt, Angular, SvelteKit, Node servers, Hono, Bun, Deno, Laravel/PHP, Go, Python/Django, Rust, Maven/Gradle, Ruby/Rails, Flutter/Dart) and picks its commands. |

## Install

```bash
git clone https://github.com/HaDiizz/agent-skills.git ~/agent-skills
~/agent-skills/install.sh
```

`install.sh` links every skill folder in this repo into `~/.claude/skills/` (set `CLAUDE_SKILLS_DIR` to use another folder). It never overwrites an existing skill of the same name. Update with `git pull`; the links keep pointing at the repo.

To use a skill in one project only, link or copy its folder into that project's `.claude/skills/`.

No git? Use "Download ZIP" on GitHub, unzip, and copy the skill folder (for example `api-contract/`) into `~/.claude/skills/`. Copy the whole folder, not just `SKILL.md`: the other files are read when needed.

For other agents, put the contents of `SKILL.md` into the agent's instructions and make the other files readable. Only Claude Code has been tried.

## api-contract notes

- Needs Node 22 or newer for the scripts. Screenshots also need Chrome. The Markdown files work without the scripts.
- The contract is written in Thai: the HTML builder matches Thai headings and labels exactly, and the Thai UI text is inside the scripts. Writing the contract in another language means changing those patterns first.
- Per-project values (backend hosts, Swagger file, endpoints without a token) live in `contract.config.mjs`, copied from `scripts/contract.config.example.mjs` into the project. See `api-contract/TOOLING.md`, section "Install in a project".
- Screenshots need a mock backend and a `screens.config.mjs` written for your project.
- The skill does not make a document correct by itself. It makes the steps people tend to skip happen every time; someone who knows the system still has to review the result.

## project-report notes

- Needs Node 18 or newer and no npm packages: the scripts in `project-report/templates/scripts/report/` import only Node built-ins. Copy them into the project's `scripts/report/`.
- Docker is optional. Without it, the scans that need OSV-Scanner, Trivy, the SonarQube scanner or ZAP use local binaries or are skipped with the reason. The scanner images are pinned by digest.
- The report runs the project's own lint, test and build commands, and `report.config.mjs` is code. Run it only in repositories you trust. `SKILL.md`, section "Credential and target safety", lists what the scripts guard against and what they cannot.
- The report is meant to be shared: credentials are redacted and absolute paths become `.` and `~`. Redaction is pattern based, so read a report before sending it outside your team.
- The ZAP baseline scans a local preview, a running backend you point it at, or a staging URL you set yourself. Only scan systems you own or are allowed to test.
- Tested on macOS with Vite, Go, Rust, Python, Flutter and Bun/Hono projects. Linux and Windows paths are written but not tried yet.

## License

MIT, see [LICENSE](LICENSE).

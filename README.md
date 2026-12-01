# agent-skills

Skills for coding agents (tested with Claude Code). A skill is a folder with a `SKILL.md` that tells the agent when to use it, plus the reference files and scripts it reads on demand.

## Skills

| Skill | What it does |
| --- | --- |
| [`api-contract`](api-contract/SKILL.md) | Writes, updates and audits a frontend API contract: one document per screen that says which endpoints the page calls, when, and with what parameters. Generates a self-contained HTML page with screenshots, copy-curl buttons and a Postman collection, and checks the contract against the code and Swagger. |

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

## License

MIT, see [LICENSE](LICENSE).

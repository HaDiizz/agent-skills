// MARK: - Check that the project's contract tools match the api-contract skill's bundled scripts
//
//   node docs/tools/check-tools-sync.mjs                 report only (exit 1 when the copies differ)
//   node docs/tools/check-tools-sync.mjs --pull          copy skill -> project for every file that differs
//   node docs/tools/check-tools-sync.mjs --push          copy project -> skill for every file that differs
//   node docs/tools/check-tools-sync.mjs --skill <dir>   skill folder (default: $API_CONTRACT_SKILL_DIR,
//                                                        then ~/.claude/skills/api-contract)
//   node docs/tools/check-tools-sync.mjs --ignore <file> skip a file that may differ on purpose; repeatable,
//                                                        path relative to the scripts folder
//
// The files under <skill>/scripts/ are the shared set: each must exist here and be byte-identical.
// Files that only exist in the project (mock server, screen config) are listed and never compared.
// A new shared file is added once by copying it into <skill>/scripts/ by hand. Without --pull or --push
// nothing is written. A missing skill folder is skipped (exit 0) unless --skill named it (exit 2).
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

// MARK: - Setup
const toolsDir = dirname(fileURLToPath(import.meta.url))
let options
try {
  options = parseArgs({
    options: {
      skill: { type: 'string' },
      ignore: { type: 'string', multiple: true, default: [] },
      pull: { type: 'boolean', default: false },
      push: { type: 'boolean', default: false },
    },
    strict: true,
  }).values
} catch (error) {
  console.error(`check-tools-sync: ${error.message}`)
  process.exit(2)
}

if (options.pull && options.push) {
  console.error('check-tools-sync: use --pull or --push, not both')
  process.exit(2)
}

const skillDir = resolve(
  options.skill ??
    process.env.API_CONTRACT_SKILL_DIR ??
    join(homedir(), '.claude', 'skills', 'api-contract'),
)
const scriptsDir = join(skillDir, 'scripts')

if (!existsSync(scriptsDir)) {
  const message = `check-tools-sync: no scripts folder at ${scriptsDir}`
  if (options.skill) {
    console.error(message)
    process.exit(2)
  }
  console.log(`${message}; skipped (pass --skill <dir> to check a skill elsewhere)`)
  process.exit(0)
}

if (realpathSync(scriptsDir) === realpathSync(toolsDir)) {
  console.log('check-tools-sync: this folder is the skill scripts folder; nothing to compare')
  process.exit(0)
}

// MARK: - Helpers
function listFiles(dir, base = dir) {
  const files = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) files.push(...listFiles(path, base))
    else if (entry.isFile()) files.push(relative(base, path))
  }
  return files.sort()
}

function copy(from, to) {
  mkdirSync(dirname(to), { recursive: true })
  copyFileSync(from, to)
}

const ignored = new Set(options.ignore.map((name) => name.replace(/^\.?\//, '')))
const sharedFiles = listFiles(scriptsDir).filter((name) => !ignored.has(name))
const projectOnly = listFiles(toolsDir).filter(
  (name) => !ignored.has(name) && !sharedFiles.includes(name),
)

// MARK: - Compare
function compare() {
  const result = { same: [], differs: [], missingInProject: [] }
  for (const name of sharedFiles) {
    const inSkill = join(scriptsDir, name)
    const inProject = join(toolsDir, name)
    if (!existsSync(inProject)) result.missingInProject.push(name)
    else if (readFileSync(inSkill).equals(readFileSync(inProject))) result.same.push(name)
    else result.differs.push(name)
  }
  return result
}

function newerSide(name) {
  const skillTime = statSync(join(scriptsDir, name)).mtimeMs
  const projectTime = statSync(join(toolsDir, name)).mtimeMs
  if (projectTime > skillTime) return 'project copy is newer'
  if (skillTime > projectTime) return 'skill copy is newer'
  return 'same modification time'
}

// MARK: - Apply (only with --pull or --push)
let found = compare()
const applied = options.pull || options.push

if (options.pull) {
  for (const name of [...found.differs, ...found.missingInProject]) {
    copy(join(scriptsDir, name), join(toolsDir, name))
    console.log(`pulled  ${name}  (skill -> project)`)
  }
} else if (options.push) {
  for (const name of found.differs) {
    copy(join(toolsDir, name), join(scriptsDir, name))
    console.log(`pushed  ${name}  (project -> skill)`)
  }
}

if (applied) {
  const before = found
  found = compare()
  if (options.push && before.missingInProject.length) {
    console.log(
      `not pushed (missing in the project, nothing to push): ${before.missingInProject.join(', ')}; use --pull to copy them in`,
    )
  }
}

// MARK: - Report
const { same, differs, missingInProject } = found

if (!applied) {
  for (const name of differs) console.log(`DIFFERS  ${name}  (${newerSide(name)})`)
  for (const name of missingInProject)
    console.log(`MISSING  ${name}  (in the skill, not in the project)`)
}

if (projectOnly.length) console.log(`project only (not compared): ${projectOnly.join(', ')}`)
console.log(
  `${sharedFiles.length} shared files: ${same.length} identical, ${differs.length} differ, ${missingInProject.length} missing in the project`,
)

if (differs.length || missingInProject.length) {
  console.log(
    'Fix: --pull copies skill -> project, --push copies project -> skill; review the diff first.',
  )
  process.exit(1)
}
console.log(
  applied ? 'check-tools-sync: copies are in sync' : 'check-tools-sync: all shared files match',
)

// End-to-end proof of the run driver, with no model and no network.
//
// A stub `claude` (test/fixtures/bin/claude, a Node script) sits first on PATH.
// It emits canned stream-json chosen by a `[[stub:<name>]]` keyword in the
// prompt and appends one line per call to $HOME/stub-calls.jsonl, which is how
// this file reads what the driver actually sent. The fixture is a throwaway
// harness root holding one task (T1), a tiny snapshot, a pre-materialized
// hidden test and oracle, and fixture arms. Nothing here touches kettle.
//
// Phases driven (each through `node bin/run.mjs <phase.json>`):
//   e2e-main    two arms x one task: run-directory layout, gate and repeat
//               resumes, work branch, scaffold commit, plan step, flags, the
//               end-of-run commit, then a regrade with `bin/grade.mjs`
//   e2e-stops   stalled (gate limit, shell exit 2) and capped (budget, max
//               turns before any edit, wall-clock kill), then a resume of the
//               same phase that must spawn nothing
//   e2e-shell   a shell step whose child outruns the step budget
//   e2e-harness the four harness_failure causes
//   e2e-usage-limit, e2e-shell-usage-limit, e2e-shell-prose-limit
//               a usage limit in a claude step and in a shell step stops the
//               phase with exit 75 and no row; a shell step whose transcript
//               only names a limit is stalled as usual
//   e2e-refused-token, e2e-overloaded, e2e-shell-refused-token, e2e-shell-no-connection
//               the API refuses the token, is overloaded or cannot be reached: the phase stops with
//               no row for that cell, exit 1 for the token and 75 for the others, and the next start
//               makes the cell
//   e2e-no-contract  a task without contract.md is refused at precondition 1
//   e2e-opsx    arms shaped like arms/openspec (discovery, a resumed planning pair, a repeat
//               taken from the shipped arm.json, a task list): the recipe's loop end to end, and
//               the three ways it stops short
//   e2e-gate-*  an arm that declares a readiness probe: the phase is refused until a passing
//               verdict on the phase's CLI exists, and a phase without the arm is not gated
//   e2e-kettle-tree  a kettle run's work tree before its scaffold: the snapshot and .git only
//   gx-*        a third harness root, griddle-shaped: a project folder, an install, a session note and
//               a starting commit. The four arms of the three-way comparison, each with the stage
//               names, the commit declaration and the task list its shipped recipe declares, run on
//               one task with the stub claude and a stand-in `interlock-run`; then bin/report.mjs
//               renders their rows as a smoke phase and as a comparison phase. Its target declares a
//               living-spec directory: a phase that sets `livingSpecsFor` withholds it from an arm
//   fxt-*       a second harness root whose task belongs to a target of its own, with a project
//               directory and a stub install: the dependency copy is in the work tree before the
//               scaffold and in none of the driver's commits, a failed copy is a setup failure, and
//               a missing entry or a Node below the floor refuses the phase
//
// Contract this file assumes of the code under test (written before it, so
// these are the names tasks 2.x and 3.x must provide, or amend here on purpose):
//   - CHRONOMETER_ROOT names the harness root that holds arms/, tasks/,
//     phases/, probes/, .cache/, runs/ and results/ (default: the repository).
//   - The materialization cache holds, per task, `.cache/kettle/<task>/hidden/<path>`
//     and `.cache/kettle/<task>/oracle/<path>`, and snapshots live at
//     `.cache/kettle/snapshots/<snapshot id>/`. A cached file whose SHA-256
//     equals the task.json entry is used as is, so no kettle checkout is needed.
//   - phase.json keys: id, arms, tasks, repetitions, model, cli, permissionMode,
//     authVariable, workRoot, ceilingUsd, stepBudgetUsd, stepTurns, stepMinutes
//     (fractions allowed), gateRepeatLimit.
//   - task.json keys: id, snapshot, sourceCommit, hidden and oracle (each a map
//     of relative path to SHA-256).
//   - arm.json keys: name, source (null), load {method}, expectedPlugins,
//     expectedSkills, bootstrapMarker, branch, discover {token: {glob, lastSegment}},
//     evidence [glob], steps [{kind, prompt|command, flags, resume, permissionMode,
//     repeatUntil {glob, max, continuePrompt}}].
//   - probes/builtin-skills.json: {"cli": <version>, "skills": [...]}.
//   - ledger row keys: phase, task, arm, rep, status, reason, gradingBase,
//     gateHits, repeats, gateQuestions [{step, text}], steps [{subtype, exitCode,
//     permissionMode}].
//   - meta.json keys: baseline, gradingBase, head, commits [{sha, subject}],
//     remotes, worktrees.
//   - grades.json is a criteria array, or an object holding one under
//     `criteria`; each criterion has `id` and `status`. The hidden fail-to-pass
//     criterion's id contains "hidden".
//   - bin/grade.mjs phase <phase id> regrades every stored run of a phase.
//   - The stub's `claude --version` prints `2.1.307 (Claude Code)`.
//
// The `run-isolation` scenario "User-level skills do not leak in" cannot be
// proved here: the stub never loads ~/.claude. The proof-arm-fired check
// covers it on every real run, and test/audit.test.mjs pins that check.

import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { abandonedRuns } from '../lib/abandoned.mjs'
import { ARM_NAMES } from '../lib/catalog.mjs'
import { installDeps } from '../lib/deps.mjs'
import { MODEL_PRICES } from '../lib/prices.mjs'
import { buildArchiveSnapshot } from '../lib/snapshot.mjs'
import { loadTargets, snapshotOf } from '../lib/targets.mjs'
import { git, initBaseline, rebuildRun } from '../lib/workdir.mjs'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const STUB_BIN = join(REPO, 'test', 'fixtures', 'bin')
const SHELL_STEP = join(STUB_BIN, 'shell-step.mjs')
const RUN = join(REPO, 'bin', 'run.mjs')
const GRADE = join(REPO, 'bin', 'grade.mjs')

const MODEL = 'claude-opus-5-5'
const CLI = '2.1.307'
const AUTH = 'CLAUDE_CODE_OAUTH_TOKEN'
const GATE_ANSWER = 'No human is available. Take your own recommended answer, record it, and continue.'
const STEP_BUDGET = 5
const STEP_TURNS = 50
const GATE_LIMIT = 2

// What the OpenSpec fixture arms take from the shipped recipe, so a change to it is seen here.
const SHIPPED_OPENSPEC = JSON.parse(readFileSync(join(REPO, 'arms', 'openspec', 'arm.json'), 'utf8'))
const OPSX_REPEAT = SHIPPED_OPENSPEC.steps[2].repeatUntil

const sha256 = text => createHash('sha256').update(text).digest('hex')

// ---------------------------------------------------------------- fixtures

const BRIEF = 'Add a hello() that returns the greeting.\n\ntests required, node:test, no sleeping, no ports\n'
const CONTRACT = 'Module `src/hello.mjs` exports `hello()`.\n'
const SNAPSHOT = {
  'package.json': JSON.stringify({ name: 'fixture-target', private: true, type: 'module', scripts: { test: 'node --test test/' } }, null, 2) + '\n',
  'CLAUDE.md': '# Fixture target\n\nNode, zero dependencies.\n',
  'README.md': '# Fixture target\n\n| Route | Purpose |\n| --- | --- |\n',
  'CHANGELOG.md': '# Changelog\n\n## Unreleased\n',
  'src/index.mjs': 'export const base = () => 1\n',
  'test/base.test.mjs':
    "import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { base } from '../src/index.mjs'\n\ntest('base is one', () => assert.equal(base(), 1))\n",
}
const HIDDEN = {
  'test/hello.test.mjs':
    "import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { hello } from '../src/hello.mjs'\n\ntest('hello greets', () => assert.equal(hello(), 'hello'))\n",
}
const ORACLE = { 'src/hello.mjs': "export const hello = () => 'hello'\n" }
const AUTONOMY =
  'No human is available. Take your own recommended answer and record it. Never push, open pull requests or create worktrees.\n'

const claudeStep = (keyword, extra = {}) => ({ kind: 'claude', prompt: `[[stub:${keyword}]] {brief}`, flags: [], resume: 'none', ...extra })
const shellCommand = command => ({ kind: 'shell', command })
const shellStep = mode => ({ kind: 'shell', command: `'${process.execPath}' '${SHELL_STEP}' ${mode}` })
/** A shell step that drives the stub `claude` itself, as the interlock arm's `interlock-run` does. */
const shellClaude = keyword => ({
  kind: 'shell',
  command: `'${process.execPath}' '${join(STUB_BIN, 'claude')}' -p --output-format stream-json --verbose '[[stub:${keyword}]] shell step'`,
})

/**
 * An arm shaped like arms/openspec: a setup that leaves an archive folder and a skill file in the
 * scaffold, beside an archived change with an open task that no run may be judged on, one discovered change, a planning pair in one session, then an apply step in a new
 * session with the recipe's own repeat. The keywords pick what the stub does in each half.
 */
const opsxArm = (name, plan, apply) => ({
  setupBody:
    '#!/bin/sh\nset -e\n' +
    `echo "arm=${name} task=${'$'}CHRONOMETER_TASK" > fixture-setup.txt\n` +
    'mkdir -p openspec/changes/archive/2026-01-01-old .claude/skills/openspec-apply-change\n' +
    ': > openspec/changes/archive/.gitkeep\n' +
    "printf '%s\\n' '- [x] 1.1 old' '- [ ] 1.2 left open' > openspec/changes/archive/2026-01-01-old/tasks.md\n" +
    'echo skill > .claude/skills/openspec-apply-change/SKILL.md\n',
  discover: { change: SHIPPED_OPENSPEC.discover.change },
  evidence: SHIPPED_OPENSPEC.evidence,
  taskList: SHIPPED_OPENSPEC.taskList,
  steps: [
    claudeStep(plan),
    { kind: 'claude', prompt: 'propose the change explored above', flags: [], resume: 'last' },
    { kind: 'claude', prompt: `/openspec-apply-change {change} [[stub:${apply}]]`, flags: [], resume: 'none', repeatUntil: OPSX_REPEAT },
  ],
})

/** Fixture arms. `setupExit` makes setup.sh fail with that code. */
const ARMS = {
  'fx-opsx': opsxArm('fx-opsx', 'opsx-plan', 'opsx-apply'),
  'fx-opsx-empty': opsxArm('fx-opsx-empty', 'opsx-plan-empty', 'opsx-apply'),
  'fx-opsx-stuck': opsxArm('fx-opsx-stuck', 'opsx-plan', 'opsx-apply-stuck'),
  'fx-opsx-claims': opsxArm('fx-opsx-claims', 'opsx-plan', 'opsx-apply-claims'),
  'fx-opsx-quiet': opsxArm('fx-opsx-quiet', 'opsx-plan', 'opsx-apply-quiet'),
  // Declares a readiness probe, so the driver gates every phase that lists it.
  'fx-gated': { probes: ['project-skill'], steps: [claudeStep('plain')] },
  'fx-gated-more': { probes: ['openspec-chain', 'plugin-slash', 'interlock-chain'], steps: [claudeStep('plain')] },
  'fx-plain': { steps: [claudeStep('plain')] },
  'fx-flow': {
    evidence: ['done.txt'],
    steps: [
      claudeStep('gate'),
      claudeStep('repeat', { repeatUntil: { glob: 'done.txt', max: 3, continuePrompt: 'CONTINUE-PLEASE' } }),
    ],
  },
  'fx-plan': {
    branch: 'eval/{task}',
    discover: { planFile: { glob: '{cfg}/plans/*.md' } },
    evidence: ['{cfg}/plans/*.md'],
    steps: [
      claudeStep('plan', { permissionMode: 'plan' }),
      { kind: 'claude', prompt: 'Implement the plan at {planFile}', flags: [], resume: 'last' },
    ],
  },
  'fx-gate-stall': { steps: [claudeStep('gate-forever')] },
  'fx-shell-exit': { steps: [shellStep('exit2')] },
  'fx-budget': { steps: [claudeStep('budget')] },
  'fx-turns': { steps: [claudeStep('max-turns')] },
  'fx-hang': { steps: [claudeStep('hang')] },
  'fx-shell-burn': { steps: [shellStep('burn')] },
  // The clone's cli/ is first on PATH: its fx-tool must win over the one on the driver's PATH.
  'fx-path-prepend': {
    load: { method: 'none', pathPrepend: 'cli' },
    setupBody:
      '#!/bin/sh\nset -e\nmkdir -p "$CHRONOMETER_ARM_DIR/cli"\nprintf \'#!/bin/sh\\necho clone-ran > clone-ran\\n\' > "$CHRONOMETER_ARM_DIR/cli/fx-tool"\nchmod +x "$CHRONOMETER_ARM_DIR/cli/fx-tool"\n',
    steps: [shellCommand('fx-tool')],
  },
  // What a step finds in its environment and whether git takes a commit, for the run conditions.
  'fx-conditions': {
    commits: true,
    steps: [
      shellCommand('echo "model=${ANTHROPIC_MODEL-unset} workers=${VITEST_MAX_WORKERS-unset} name=$(git config --local user.name || echo none)"; echo x > x.txt; git add x.txt; git -c user.useConfigOnly=true commit -qm "feat: add x" || echo refused'),
    ],
  },
  'fx-conditions-on': {
    commits: true,
    steps: [
      shellCommand('echo "model=${ANTHROPIC_MODEL-unset} workers=${VITEST_MAX_WORKERS-unset} name=$(git config --local user.name || echo none)"; echo x > x.txt; git add x.txt; git -c user.useConfigOnly=true commit -qm "feat: add x" || echo refused'),
    ],
  },
  // Its setup lists the work tree as it stands before anything is added to it.
  'fx-tree': {
    setupBody: '#!/bin/sh\nset -e\nls -A > "$HOME/kettle-top.txt"\nfind . -path ./.git -prune -o -type f -print > "$HOME/kettle-tree.txt"\n',
    steps: [shellCommand('true')],
  },
  // Three steps, a shell step between two claude steps, each named; the shell step edits one file
  // the task does not allow. Its setup writes the three target variables it was given.
  'fx-stages': {
    setupBody: `#!/bin/sh
set -e
printf '%s\\n' "$CHRONOMETER_TARGET" "$CHRONOMETER_TARGET_RUNNER" "$CHRONOMETER_TARGET_PROJECT_DIR" > "$HOME/stages-target.txt"
`,
    steps: [
      claudeStep('staged', { stage: 'plan' }),
      { kind: 'shell', stage: 'build', command: `sleep 0.3 && printf "export const hello = () => 'hello'\\n" > src/hello.mjs && echo extra > extra.txt` },
      claudeStep('staged', { stage: 'implement', resume: 'none' }),
    ],
  },
  // The same stub keyword, no stage name anywhere.
  'fx-nostage': { steps: [claudeStep('staged')] },
  'fx-bad-setup': { setupExit: 1, steps: [claudeStep('plain')] },
  'fx-spawn': { steps: [claudeStep('die-early')] },
  'fx-subtype': { steps: [claudeStep('weird-subtype')] },
  'fx-deny': { steps: [claudeStep('deny')] },
  'fx-safety-deny': { steps: [claudeStep('safety-deny')] },
  'fx-api-error': { steps: [claudeStep('api-error')] },
  'fx-usage-limit': { steps: [claudeStep('usage-limit')] },
  'fx-shell-usage-limit': { steps: [shellClaude('usage-limit')] },
  'fx-refused-token': { steps: [claudeStep('refused-token')] },
  'fx-overloaded': { steps: [claudeStep('overloaded')] },
  'fx-shell-refused-token': { steps: [shellClaude('refused-token')] },
  'fx-shell-no-connection': { steps: [shellClaude('no-connection')] },
  'fx-shell-prose-limit': { steps: [shellStep('prose-limit')] },
}

function writeTree(base, files) {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(base, path)), { recursive: true })
    writeFileSync(join(base, path), content)
  }
}

function writeArm(root, name, spec) {
  const dir = join(root, 'arms', name)
  mkdirSync(dir, { recursive: true })
  const arm = {
    name,
    source: null,
    load: spec.load ?? { method: 'none' },
    expectedPlugins: [],
    expectedSkills: [],
    bootstrapMarker: null,
    discover: spec.discover ?? {},
    evidence: spec.evidence ?? [],
    steps: spec.steps,
  }
  if (spec.branch) arm.branch = spec.branch
  if (spec.taskList) arm.taskList = spec.taskList
  if (spec.probes) arm.probes = spec.probes
  if (spec.commits !== undefined) arm.commits = spec.commits
  if (spec.source) arm.source = spec.source
  if (spec.pins) arm.pins = spec.pins
  writeFileSync(join(dir, 'arm.json'), JSON.stringify(arm, null, 2) + '\n')
  // The setup file lands in the scaffold commit, so it must stay out of diff.patch.
  const setup = spec.setupBody
    ? spec.setupBody
    : spec.setupExit
    ? `#!/bin/sh\necho "fixture setup failing on purpose" >&2\nexit ${spec.setupExit}\n`
    : `#!/bin/sh\nset -e\n[ -n "${'$'}{CHRONOMETER_TASK:-}" ] || { echo "CHRONOMETER_TASK is not set" >&2; exit 7; }\necho "arm=${name} task=${'$'}CHRONOMETER_TASK branch=$(git rev-parse --abbrev-ref HEAD)" > fixture-setup.txt\n`
  writeFileSync(join(dir, 'setup.sh'), setup, { mode: 0o755 })
  writeFileSync(join(dir, 'CLAUDE.append.md'), `${AUTONOMY}\n<!-- arm-specific -->\nFixture arm ${name}.\n`)
}

/** A throwaway harness root with one task, one snapshot and the fixture arms. */
function buildRoot(base) {
  const root = join(base, 'root')
  mkdirSync(root, { recursive: true })
  mkdirSync(join(root, 'arms', '_shared'), { recursive: true })
  writeFileSync(join(root, 'arms', '_shared', 'autonomy.md'), AUTONOMY)
  for (const [name, spec] of Object.entries(ARMS)) writeArm(root, name, spec)

  const task = join(root, 'tasks', 'T1')
  mkdirSync(task, { recursive: true })
  writeFileSync(join(task, 'brief.md'), BRIEF)
  writeFileSync(join(task, 'contract.md'), CONTRACT)
  writeFileSync(join(task, 'allowed.txt'), 'src/hello.mjs\ntest/**\nREADME.md\nCHANGELOG.md\n')
  const hashes = files => Object.fromEntries(Object.entries(files).map(([path, text]) => [path, sha256(text)]))
  writeFileSync(
    join(task, 'task.json'),
    JSON.stringify({ id: 'T1', target: 'kettle', snapshot: 'fixture', sourceCommit: 'fixture', hidden: hashes(HIDDEN), oracle: hashes(ORACLE) }, null, 2) + '\n',
  )

  const cache = join(root, '.cache', 'kettle')
  writeTree(join(cache, 'snapshots', 'fixture'), SNAPSHOT)
  writeTree(join(cache, 'T1', 'hidden'), HIDDEN)
  writeTree(join(cache, 'T1', 'oracle'), ORACLE)

  mkdirSync(join(root, 'probes'), { recursive: true })
  writeFileSync(join(root, 'probes', 'builtin-skills.json'), JSON.stringify({ cli: CLI, skills: [] }))
  mkdirSync(join(root, 'phases'), { recursive: true })
  return root
}

function writePhase(env, id, arms, overrides = {}) {
  const phase = {
    id,
    arms,
    tasks: ['T1'],
    repetitions: 1,
    model: MODEL,
    cli: CLI,
    permissionMode: 'bypassPermissions',
    authVariable: AUTH,
    workRoot: env.workRoot,
    ceilingUsd: 1000,
    stepBudgetUsd: STEP_BUDGET,
    stepTurns: STEP_TURNS,
    stepMinutes: 5,
    gateRepeatLimit: GATE_LIMIT,
    ...overrides,
  }
  const path = join(env.root, 'phases', `${id}.json`)
  writeFileSync(path, JSON.stringify(phase, null, 2) + '\n')
  return path
}

/** The environment the driver is started with: no node:test context, no gateway. `extra` overrides it. */
function driverEnv(env, extraPath = STUB_BIN, extra = {}) {
  return {
    HOME: env.home,
    USER: 'fixture',
    TERM: 'dumb',
    // The stub dir goes first; the rest is the caller's PATH, so node and git resolve as usual.
    PATH: `${extraPath}:${dirname(process.execPath)}:${process.env.PATH ?? '/usr/bin:/bin'}`,
    [AUTH]: 'fixture-token',
    CHRONOMETER_DISPOSABLE_RUNNER: '1',
    CHRONOMETER_ROOT: env.root,
    // The driver makes its config directories under tmpdir(); keep the caller's, which may be the only writable one.
    ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
    ...extra,
  }
}

function node(env, script, args, extraPath, extra) {
  return spawnSync(process.execPath, [script, ...args], { env: driverEnv(env, extraPath, extra), cwd: env.root, encoding: 'utf8', timeout: 240_000 })
}

function runPhase(env, phasePath) {
  const result = node(env, RUN, [phasePath])
  assert.equal(result.status, 0, `bin/run.mjs exited ${result.status}\nstdout: ${result.stdout?.slice(-1500)}\nstderr: ${result.stderr?.slice(-1500)}`)
  return result
}

// ----------------------------------------------------------------- readers

const readJsonl = path =>
  existsSync(path)
    ? readFileSync(path, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map(line => JSON.parse(line))
    : []
const ledger = env => readJsonl(join(env.root, 'results', 'runs.jsonl'))
const rowOf = (env, phase, arm) => {
  const rows = ledger(env).filter(r => r.phase === phase && r.arm === arm)
  assert.equal(rows.length, 1, `expected exactly one ledger row for ${phase}/${arm}, found ${rows.length}`)
  return rows[0]
}
const stubCalls = env => readJsonl(join(env.home, 'stub-calls.jsonl'))
const callsOf = (env, arm) => stubCalls(env).filter(c => c.arm === arm)

function runDirOf(env, task, arm) {
  const runs = join(env.root, 'runs')
  const found = []
  for (const stamp of existsSync(runs) ? readdirSync(runs) : []) {
    const armDir = join(runs, stamp, task, arm)
    if (!existsSync(armDir)) continue
    for (const n of readdirSync(armDir)) found.push(join(armDir, n))
  }
  assert.equal(found.length, 1, `expected one run directory for ${task}/${arm}, found ${found.length}`)
  return found[0]
}
const readJson = path => JSON.parse(readFileSync(path, 'utf8'))
const listFiles = dir =>
  readdirSync(dir, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? listFiles(join(dir, e.name)) : [join(dir, e.name)]))

function criteriaOf(runDir) {
  const path = join(runDir, 'grades.json')
  assert.ok(existsSync(path), `graders did not run: ${path} is missing`)
  const grades = readJson(path)
  return Array.isArray(grades) ? grades : grades.criteria
}
const hiddenOf = runDir => {
  const hit = criteriaOf(runDir).find(c => /hidden/.test(c.id))
  assert.ok(hit, `no hidden fail-to-pass criterion in ${runDir}`)
  return hit
}
const statusMap = runDir => Object.fromEntries(criteriaOf(runDir).map(c => [c.id, c.status]))

/** meta.json keeps `git remote` and `git worktree list` output as text or as a list of lines. */
const lines = value =>
  [value ?? []]
    .flat()
    .join('\n')
    .split('\n')
    .filter(l => l.trim())

const flagValue = (argv, name) => {
  const i = argv.indexOf(name)
  return i === -1 ? undefined : argv[i + 1]
}

function alive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
async function waitUntil(predicate, ms) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (predicate()) return true
    await new Promise(r => setTimeout(r, 100))
  }
  return predicate()
}

// ------------------------------------------------------------------- suite

describe('driver end to end', { timeout: 600_000 }, () => {
  const base = mkdtempSync(join(tmpdir(), 'chronometer-e2e-'))
  const env = { base, root: null, home: join(base, 'home'), workRoot: join(base, 'work') }
  mkdirSync(env.home, { recursive: true })
  // A login shell with no profile lets macOS path_helper put /usr/local/bin first, so an old node there would run the stub.
  const profile = `export PATH="${dirname(process.execPath)}:$PATH"\n`
  for (const name of ['.zprofile', '.profile']) writeFileSync(join(env.home, name), profile)
  mkdirSync(env.workRoot, { recursive: true })
  env.root = buildRoot(base)

  after(() => {
    // Never leave a sleeping grandchild behind if an assertion bailed early.
    const pidFile = join(env.home, 'stub-grandchild.pid')
    if (existsSync(pidFile)) {
      try {
        process.kill(Number(readFileSync(pidFile, 'utf8')), 'SIGKILL')
      } catch {}
    }
    rmSync(base, { recursive: true, force: true })
  })

  describe('a shell step on an arm that prepends the clone to PATH', () => {
    const PHASE = 'e2e-path-prepend'
    test("the clone's fx-tool wins over the one on the driver's PATH", () => {
      const decoy = join(env.base, 'decoy-bin')
      mkdirSync(decoy, { recursive: true })
      writeFileSync(join(decoy, 'fx-tool'), '#!/bin/sh\necho path-ran > path-ran\n', { mode: 0o755 })
      const result = node(env, RUN, [writePhase(env, PHASE, ['fx-path-prepend'])], `${decoy}:${STUB_BIN}`)
      assert.equal(result.status, 0, `bin/run.mjs exited ${result.status}\nstdout: ${result.stdout?.slice(-1500)}\nstderr: ${result.stderr?.slice(-1500)}`)
      const row = rowOf(env, PHASE, 'fx-path-prepend')
      assert.equal(row.status, 'ok', `${row.status} ${row.reason ?? ''}`)
      const patch = readFileSync(join(runDirOf(env, 'T1', 'fx-path-prepend'), 'diff.patch'), 'utf8')
      assert.match(patch, /clone-ran/)
      assert.doesNotMatch(patch, /path-ran/)
    })
  })

  describe('the run conditions a phase switches on', () => {
    test('none is on by default: no model in the shell step, and git refuses a commit for want of an identity', () => {
      runPhase(env, writePhase(env, 'e2e-no-conditions', ['fx-conditions']))
      const row = rowOf(env, 'e2e-no-conditions', 'fx-conditions')
      assert.deepEqual([row.conditions, row.armWorkers, row.graderRules], [[], null, 1])
      assert.equal(row.lastMessage.kind, 'shell')
      assert.match(row.lastMessage.text, /^model=unset workers=unset name=none\nrefused\n$/)
      assert.equal(row.armCommits, 0)
    })

    test('with them the shell step knows the phase\'s model, the commit is taken, and the row says so', () => {
      const conditions = ['git-identity', 'test-workers', 'shell-model']
      runPhase(env, writePhase(env, 'e2e-conditions', ['fx-conditions-on'], { conditions, graderRules: 2 }))
      const row = rowOf(env, 'e2e-conditions', 'fx-conditions-on')
      assert.deepEqual([row.conditions, row.armWorkers, row.graderRules], [conditions, null, 2], 'kettle declares no cap')
      assert.equal(row.lastMessage.text, `model=${MODEL} workers=unset name=chronometer\n`)
      assert.equal(row.armCommits, 1)
      const runDir = runDirOf(env, 'T1', 'fx-conditions-on')
      assert.equal(readJson(join(runDir, 'meta.json')).graderRules, 2)
      const own = criteriaOf(runDir).find(c => c.id === 'own-suite')
      assert.deepEqual([own.runs, own.redRuns], [5, 0], own.detail)
      assert.deepEqual(row.ownSuite, { runs: 5, redRuns: 0, failingTests: [] })
    })
  })

  describe('what setup receives and what a step records', () => {
    const PHASE = 'e2e-stages'
    before(() => {
      runPhase(env, writePhase(env, PHASE, ['fx-stages', 'fx-nostage']))
    }, { timeout: 300_000 })

    test('setup.sh of a kettle task receives the three target variables', () => {
      assert.equal(readFileSync(join(env.home, 'stages-target.txt'), 'utf8'), 'kettle\nnode-test\n.\n')
    })

    test('every step of a three-step arm with a shell step holds its stage and its wall clock', () => {
      const row = rowOf(env, PHASE, 'fx-stages')
      assert.equal(row.status, 'ok', `${row.status} ${row.reason ?? ''}`)
      assert.deepEqual(row.steps.map(step => step.stage), ['plan', 'build', 'implement'])
      assert.deepEqual(row.steps.map(step => step.kind), ['claude', 'shell', 'claude'])
      for (const step of row.steps) assert.ok(Number.isInteger(step.wallMs) && step.wallMs >= 0, `step ${step.index}: wallMs ${step.wallMs}`)
      assert.ok(row.steps[1].wallMs >= 250, `the shell step slept 0.3 s, recorded ${row.steps[1].wallMs} ms`)
      assert.ok(row.steps.reduce((sum, step) => sum + step.wallMs, 0) <= row.wallMs, 'the steps fit inside the run clock')
    })

    test('an arm that names no stage records none, and still records the wall clock', () => {
      const row = rowOf(env, PHASE, 'fx-nostage')
      assert.equal(row.steps.length, 1)
      assert.ok(!('stage' in row.steps[0]), 'no stage key')
      assert.ok(Number.isInteger(row.steps[0].wallMs))
    })

    test('the row carries the scope classes of the scope criterion', () => {
      const row = rowOf(env, PHASE, 'fx-stages')
      assert.deepEqual(row.scopeClasses.otherEdits, { files: 1, added: 1, removed: 0 })
      assert.deepEqual(row.scopeClasses.specEdits, { files: 0, added: 0, removed: 0 })
      assert.deepEqual(row.scopeClasses.versionBumps, { files: 0, added: 0, removed: 0 })
      assert.equal(row.outOfScopeLines, 1)
    })
  })

  describe('a two-arm, one-task phase', () => {
    const PHASE = 'e2e-main'
    before(() => {
      runPhase(env, writePhase(env, PHASE, ['fx-flow', 'fx-plan']))
    }, { timeout: 300_000 })

    test('both runs are ok and scored, with a ledger row each', () => {
      for (const arm of ['fx-flow', 'fx-plan']) {
        const row = rowOf(env, PHASE, arm)
        assert.equal(row.status, 'ok', `${arm}: ${row.status} ${row.reason ?? ''}`)
        assert.equal(row.task, 'T1')
        assert.equal(row.rep, 1)
        assert.match(row.gradingBase, /^[0-9a-f]{40}$/)
        assert.equal(row.steps.length, 2)
        for (const step of row.steps) {
          assert.equal(step.subtype, 'success')
          assert.equal(step.exitCode, 0)
        }
        assert.equal(hiddenOf(runDirOf(env, 'T1', arm)).status, 'pass')
        assert.equal(row.cost.status, 'observed', `${arm}: cost ${row.cost.status} ${row.cost.reason ?? ''}`)
        assert.ok(row.cost.reason.includes(MODEL_PRICES.id), `${arm}: cost reason "${row.cost.reason}" does not name ${MODEL_PRICES.id}`)
      }
    })

    test('the run directory holds the diff, the bundle, every step and the transcripts', () => {
      for (const arm of ['fx-flow', 'fx-plan']) {
        const dir = runDirOf(env, 'T1', arm)
        for (const name of ['diff.patch', 'run.bundle', 'meta.json']) assert.ok(existsSync(join(dir, name)), `${arm}: ${name} missing`)

        const stepDirs = readdirSync(join(dir, 'steps')).sort()
        assert.equal(stepDirs.length, 2, `${arm}: one directory per step`)
        for (const step of stepDirs) {
          const stream = readJsonl(join(dir, 'steps', step, 'stream.jsonl'))
          assert.ok(
            stream.some(e => e.type === 'system' && e.subtype === 'init'),
            `${arm} step ${step}: stream.jsonl has no init event`,
          )
          assert.ok(
            stream.some(e => e.type === 'result'),
            `${arm} step ${step}: stream.jsonl has no result event`,
          )
          assert.equal(readJson(join(dir, 'steps', step, 'result.json')).type, 'result')
        }

        const transcripts = listFiles(join(dir, 'transcripts')).filter(f => f.endsWith('.jsonl'))
        assert.ok(transcripts.length > 0, `${arm}: transcripts/ holds no .jsonl`)
      }
    })

    test('meta.json records the baseline, grading base, commits, remotes and worktrees', () => {
      for (const arm of ['fx-flow', 'fx-plan']) {
        const dir = runDirOf(env, 'T1', arm)
        const meta = readJson(join(dir, 'meta.json'))
        assert.match(meta.baseline, /^[0-9a-f]{40}$/)
        assert.match(meta.gradingBase, /^[0-9a-f]{40}$/)
        assert.match(meta.head, /^[0-9a-f]{40}$/)
        assert.notEqual(meta.gradingBase, meta.baseline, 'the scaffold commit sits on the baseline')
        assert.equal(meta.gradingBase, rowOf(env, PHASE, arm).gradingBase)

        const subjects = meta.commits.map(c => c.subject)
        for (const c of meta.commits) assert.match(c.sha, /^[0-9a-f]{40}$/)
        assert.ok(subjects.includes('baseline'), `${arm}: ${subjects}`)
        assert.ok(subjects.includes(`scaffold: ${arm}`), `${arm}: ${subjects}`)
        assert.ok(subjects.includes('feat: add hello'), `${arm}: ${subjects}`)
        assert.equal(meta.commits.find(c => c.subject === `scaffold: ${arm}`).sha, meta.gradingBase)

        assert.deepEqual(lines(meta.remotes), [], `${arm}: no remotes`)
        assert.equal(lines(meta.worktrees).length, 1, `${arm}: only the work directory is a worktree`)

        // run.bundle carries every ref and has the baseline commit as its only prerequisite.
        const header = readFileSync(join(dir, 'run.bundle')).subarray(0, 4096).toString('latin1')
        const prerequisites = header.split('\n').filter(l => /^-[0-9a-f]{40}/.test(l))
        assert.equal(prerequisites.length, 1, `${arm}: bundle prerequisites`)
        assert.ok(prerequisites[0].startsWith(`-${meta.baseline}`))
      }
    })

    test('a gate resume carries the shared answer, and a repeat resume carries the step continuePrompt', () => {
      const calls = callsOf(env, 'fx-flow')
      assert.equal(calls.length, 4, `fx-flow calls: ${calls.map(c => c.prompt.slice(0, 40))}`)
      const [ask, answer, working, again] = calls

      assert.match(ask.prompt, /\[\[stub:gate\]\]/)
      assert.equal(flagValue(ask.argv, '--resume'), undefined)
      // {brief} is the brief followed by the contract: the hidden tests import what the contract names.
      assert.ok(ask.prompt.endsWith(`${BRIEF.trim()}\n\n${CONTRACT.trim()}`), `the prompt ends with brief then contract: ${JSON.stringify(ask.prompt)}`)

      // The step changed nothing and ended with a question in its last paragraph.
      assert.ok(answer.argv.includes('--resume') || answer.argv.includes('--continue'))
      assert.equal(answer.prompt, GATE_ANSWER)

      // A new session for the second step: it writes notes.md and asks nothing,
      // yet the repeat rule resumes because done.txt does not exist yet.
      assert.match(working.prompt, /\[\[stub:repeat\]\]/)
      assert.ok(again.argv.includes('--resume') || again.argv.includes('--continue'))
      assert.equal(again.prompt, 'CONTINUE-PLEASE')

      const row = rowOf(env, PHASE, 'fx-flow')
      assert.equal(row.gateHits, 1, 'the repeat is not a gate hit')
      assert.equal(row.repeats, 1, 'the gate answer is not a repeat')
      assert.equal(row.gateQuestions.length, 1)
      assert.equal(row.gateQuestions[0].text, 'I looked around.\n\nWhich design do you prefer, A or B?')
      assert.equal(typeof row.gateQuestions[0].step, 'number')
    })

    test('the work branch is checked out before step 1, and the setup file sits in the scaffold commit', () => {
      const [first] = callsOf(env, 'fx-plan')
      assert.equal(first.branch, 'eval/T1')
      for (const arm of ['fx-flow', 'fx-plan']) {
        const [call] = callsOf(env, arm)
        assert.equal(call.headSubject, `scaffold: ${arm}`, `${arm}: step 1 starts on the scaffold commit`)
        assert.equal(call.porcelain, '', `${arm}: the scaffold commit leaves the tree clean`)
        assert.ok(call.tracked.includes('fixture-setup.txt'), `${arm}: setup file is in the scaffold commit`)
        assert.equal(call.setupTask, 'T1', `${arm}: setup.sh received CHRONOMETER_TASK`)
        assert.ok(call.claudeMdHasAutonomy, `${arm}: CLAUDE.append.md was appended to CLAUDE.md`)

        const patch = readFileSync(join(runDirOf(env, 'T1', arm), 'diff.patch'), 'utf8')
        assert.match(patch, /src\/hello\.mjs/)
        assert.doesNotMatch(patch, /fixture-setup\.txt/, `${arm}: scaffold files are outside the graded diff`)
        assert.doesNotMatch(patch, /CLAUDE\.md/, `${arm}: the autonomy block is outside the graded diff`)
      }
    })

    test('a plan step spawns in plan mode and the next step in the phase mode, both recorded on the row', () => {
      const [plan, implement] = callsOf(env, 'fx-plan')
      assert.equal(flagValue(plan.argv, '--permission-mode'), 'plan')
      assert.equal(flagValue(implement.argv, '--permission-mode'), 'bypassPermissions')
      assert.ok(implement.argv.includes('--resume') || implement.argv.includes('--continue'))
      assert.match(implement.prompt, /\/plans\/plan\.md/, 'the discovered {planFile} is substituted')
      assert.doesNotMatch(implement.prompt, /\{planFile\}/)

      const row = rowOf(env, PHASE, 'fx-plan')
      assert.deepEqual(
        row.steps.map(s => s.permissionMode),
        ['plan', 'bypassPermissions'],
      )
      assert.deepEqual(
        rowOf(env, PHASE, 'fx-flow').steps.map(s => s.permissionMode),
        ['bypassPermissions', 'bypassPermissions'],
      )
    })

    test('every claude spawn carries the step caps, --strict-mcp-config and the pins', () => {
      const calls = stubCalls(env).filter(c => ['fx-flow', 'fx-plan'].includes(c.arm))
      assert.equal(calls.length, 6)
      for (const call of calls) {
        assert.ok(call.argv.includes('-p'), 'headless')
        assert.ok(call.argv.includes('--strict-mcp-config'), `--strict-mcp-config missing: ${call.argv}`)
        assert.equal(Number(flagValue(call.argv, '--max-budget-usd')), STEP_BUDGET)
        assert.equal(Number(flagValue(call.argv, '--max-turns')), STEP_TURNS)
        assert.equal(flagValue(call.argv, '--model'), MODEL)
        assert.equal(flagValue(call.argv, '--output-format'), 'stream-json')
        assert.ok(flagValue(call.argv, '--permission-mode'), 'every spawn names its permission mode')
        for (const key of ['HOME', 'USER', 'PATH', 'TERM', AUTH, 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_DISABLE_AUTO_MEMORY', 'DISABLE_UPDATES'])
          assert.ok(call.envKeys.includes(key), `${key} missing from the child env`)
        assert.ok(!call.envKeys.includes('CHRONOMETER_ROOT'), 'driver settings do not leak into the child')
        assert.ok(!call.envKeys.includes('NODE_TEST_CONTEXT'))
      }
    })

    test('each run gets its own config directory and work directory, both gone after cleanup', () => {
      const flow = callsOf(env, 'fx-flow')
      const plan = callsOf(env, 'fx-plan')
      assert.equal(new Set(flow.map(c => c.cfg)).size, 1, 'one config dir per run')
      assert.notEqual(flow[0].cfg, plan[0].cfg)
      for (const call of [flow[0], plan[0]]) {
        assert.ok(!existsSync(call.cfg), `config dir left behind: ${call.cfg}`)
        assert.ok(!existsSync(call.cwd), `work dir left behind: ${call.cwd}`)
      }
    })

    test('the driver commits a dirty tree as "eval: end of run"', () => {
      // The repeat step leaves notes.md and done.txt uncommitted.
      const meta = readJson(join(runDirOf(env, 'T1', 'fx-flow'), 'meta.json'))
      assert.equal(meta.commits.filter(c => c.subject === 'eval: end of run').length, 1)
      assert.equal(meta.commits.find(c => c.sha === meta.head)?.subject, 'eval: end of run', 'the driver commit is HEAD')
      assert.match(readFileSync(join(runDirOf(env, 'T1', 'fx-flow'), 'diff.patch'), 'utf8'), /done\.txt/)

      // fx-plan's arm committed everything, so the driver adds nothing.
      const clean = readJson(join(runDirOf(env, 'T1', 'fx-plan'), 'meta.json'))
      assert.equal(clean.commits.filter(c => c.subject === 'eval: end of run').length, 0)
    })

    test('a regrade with bin/grade.mjs gives the same grades and never spawns claude', () => {
      const runs = ['fx-flow', 'fx-plan'].map(arm => runDirOf(env, 'T1', arm))
      const before = runs.map(statusMap)
      for (const dir of runs) rmSync(join(dir, 'grades.json'))

      const marker = join(env.home, 'forbidden-claude-called')
      const callsBefore = stubCalls(env).length
      // STUB_BIN stays on PATH: the regrade must find the same stub static tools the driver graded with.
      const regrade = node(env, GRADE, ['phase', PHASE], `${join(STUB_BIN, 'forbidden')}:${STUB_BIN}`)
      assert.equal(regrade.status, 0, `bin/grade.mjs exited ${regrade.status}\n${regrade.stdout?.slice(-1000)}\n${regrade.stderr?.slice(-1000)}`)

      assert.ok(!existsSync(marker), 'regrading spawned claude')
      assert.equal(stubCalls(env).length, callsBefore, 'regrading spawned the stub claude')
      assert.deepEqual(runs.map(statusMap), before)
    })
  })

  describe('runs that stop early', () => {
    const PHASE = 'e2e-stops'
    const ARM_NAMES = ['fx-gate-stall', 'fx-shell-exit', 'fx-budget', 'fx-turns', 'fx-hang']
    let ledgerLines
    let runStamps

    before(() => {
      // 0.05 minutes is a 3 second wall-clock limit: long enough for a stub to
      // start and write, short enough that fx-hang is killed rather than finished.
      runPhase(env, writePhase(env, PHASE, ARM_NAMES, { stepMinutes: 0.05 }))
      ledgerLines = ledger(env).length
      runStamps = readdirSync(join(env.root, 'runs')).length
    }, { timeout: 300_000 })

    test('the gate limit stalls the run, keeps the questions, and still grades', () => {
      const row = rowOf(env, PHASE, 'fx-gate-stall')
      assert.equal(row.status, 'stalled')
      assert.match(row.reason, new RegExp(`^gate: limit ${GATE_LIMIT} at step \\d+`))
      assert.equal(row.gateHits, GATE_LIMIT)
      assert.ok(row.gateQuestions.length >= GATE_LIMIT)
      assert.ok(row.gateQuestions.every(q => q.text.endsWith('What now?') && typeof q.step === 'number'))
      assert.equal(callsOf(env, 'fx-gate-stall').length, GATE_LIMIT + 1, 'the first ask plus one call per resume')
      assert.equal(hiddenOf(runDirOf(env, 'T1', 'fx-gate-stall')).status, 'fail')
    })

    test('a shell step exiting 2 stalls the run as "shell: exit 2", and still grades', () => {
      const row = rowOf(env, PHASE, 'fx-shell-exit')
      assert.equal(row.status, 'stalled')
      assert.match(row.reason, /^shell: exit 2 at step \d+/)
      assert.equal(row.steps[0].exitCode, 2)
      assert.equal(hiddenOf(runDirOf(env, 'T1', 'fx-shell-exit')).status, 'fail')
    })

    test('error_max_budget_usd is capped, not zero, and the graders run on the edited tree', () => {
      const row = rowOf(env, PHASE, 'fx-budget')
      assert.equal(row.status, 'capped')
      assert.match(row.reason, /^cap: error_max_budget_usd at step \d+$/)
      assert.equal(row.steps[0].subtype, 'error_max_budget_usd')
      // The stub wrote src/hello.mjs before stopping: the fraction is shown, the run is not scored.
      assert.equal(hiddenOf(runDirOf(env, 'T1', 'fx-budget')).status, 'pass')
    })

    test('error_max_turns before any edit is still a capped row, graded at the grading base', () => {
      const row = rowOf(env, PHASE, 'fx-turns')
      assert.equal(row.status, 'capped')
      assert.match(row.reason, /^cap: error_max_turns at step \d+$/)
      const dir = runDirOf(env, 'T1', 'fx-turns')
      const meta = readJson(join(dir, 'meta.json'))
      assert.equal(meta.head, meta.gradingBase, 'nothing changed after the scaffold commit')
      assert.equal(hiddenOf(dir).status, 'fail')
      // eval-report, Quality measures of rows graded before, "A new row": a graded row holds both entries,
      // each the criterion's values or `unobserved` with its reason
      assert.deepEqual(Object.keys(row.quality).sort(), ['change-complexity', 'change-duplication'])
      for (const [id, entry] of Object.entries(row.quality)) {
        assert.ok(entry.status === 'unobserved' ? typeof entry.reason === 'string' && entry.reason.length > 0 : entry.status === 'pass', id)
      }
    })

    test('a stub that sleeps is killed at the wall-clock limit, grandchildren included', async () => {
      const row = rowOf(env, PHASE, 'fx-hang')
      assert.equal(row.status, 'capped')
      assert.match(row.reason, /^cap: wall-clock at step \d+$/)
      assert.equal(row.steps[0].subtype, 'none', 'a killed step has no result subtype')
      assert.equal(hiddenOf(runDirOf(env, 'T1', 'fx-hang')).status, 'fail')

      const pid = Number(readFileSync(join(env.home, 'stub-grandchild.pid'), 'utf8'))
      assert.ok(await waitUntil(() => !alive(pid), 5000), `process group not killed: the stub's child ${pid} is still running`)
    })

    test('resuming the finished phase skips every cell, including the one capped before an edit', () => {
      const callsBefore = stubCalls(env).length
      runPhase(env, join(env.root, 'phases', `${PHASE}.json`))
      assert.equal(ledger(env).length, ledgerLines, 'no new ledger row')
      assert.equal(stubCalls(env).length, callsBefore, 'no claude spawn')
      assert.equal(readdirSync(join(env.root, 'runs')).length, runStamps, 'no new run directory')
    })
  })

  describe('a shell step that outruns the budget', () => {
    const PHASE = 'e2e-shell'

    test('the transcript watchdog kills it and the run is capped', () => {
      const started = Date.now()
      // The shell child writes a transcript priced far past the budget and then
      // sleeps for two minutes. The watchdog checks at least every 15 seconds.
      runPhase(env, writePhase(env, PHASE, ['fx-shell-burn']))
      const elapsed = Date.now() - started
      assert.ok(elapsed < 90_000, `the step ran ${elapsed} ms: the watchdog did not kill it`)

      const row = rowOf(env, PHASE, 'fx-shell-burn')
      assert.equal(row.status, 'capped')
      assert.match(row.reason, /^cap: shell budget at step \d+$/)
      assert.equal(hiddenOf(runDirOf(env, 'T1', 'fx-shell-burn')).status, 'fail')
    })
  })

  describe('harness failures', () => {
    // Two arms a phase: with a cell still open, two failures in a row would stop the driver.
    const PAIRS = [['fx-plain', 'fx-spawn'], ['fx-subtype', 'fx-deny'], ['fx-safety-deny', 'fx-api-error']]
    const phaseOf = arm => `e2e-harness-${PAIRS.findIndex(pair => pair.includes(arm)) + 1}`
    before(() => {
      for (const pair of PAIRS) runPhase(env, writePhase(env, phaseOf(pair[0]), pair))
    }, { timeout: 300_000 })

    test('a setup.sh that fails stops the phase with exit 75 and no row, no step spawns, and the next start tries the cell again', () => {
      const PHASE = 'e2e-harness-setup'
      const rows = () => ledger(env).filter(r => r.phase === PHASE).map(row => [row.arm, row.status])
      const phasePath = writePhase(env, PHASE, ['fx-plain', 'fx-bad-setup', 'fx-safety-deny'])
      for (const start of [1, 2]) {
        const result = node(env, RUN, [phasePath])
        assert.equal(result.status, 75, `start ${start}: ${result.stdout?.slice(-1500)}\n${result.stderr?.slice(-1500)}`)
        const [, log] = result.stdout.match(/^failed setup at T1\/fx-bad-setup\/1: setup\.sh exited 1; its output is in (\S+setup\.log)$/m) ?? assert.fail(result.stdout)
        assert.ok(existsSync(log), log)
        assert.match(result.stdout, /no step had started, so nothing was spent/)
        assert.deepEqual(rows(), [['fx-plain', 'ok']], 'the first cell keeps its row, the second has none and the third is not started')
      }
      assert.deepEqual(callsOf(env, 'fx-bad-setup'), [], 'no claude step of the failed setup spawned')
      const left = abandonedRuns({ runsDir: join(env.root, 'runs'), rows: ledger(env), phaseId: PHASE })
      assert.deepEqual(left.map(run => run.spendUsd), [0, 0])
    })

    test('a stub that exits before its first event is "spawn"', () => {
      const row = rowOf(env, phaseOf('fx-spawn'), 'fx-spawn')
      assert.equal(row.status, 'harness_failure')
      assert.match(row.reason, /^spawn/)
    })

    test('an unknown result subtype is "subtype" with the raw value kept', () => {
      const row = rowOf(env, phaseOf('fx-subtype'), 'fx-subtype')
      assert.equal(row.status, 'harness_failure')
      assert.match(row.reason, /^subtype: fixture_unknown_subtype at step \d+$/)
      assert.equal(row.steps[0].subtype, 'fixture_unknown_subtype')
    })

    test('permission_denials under bypass is "permission"', () => {
      const row = rowOf(env, phaseOf('fx-deny'), 'fx-deny')
      assert.equal(row.status, 'harness_failure')
      assert.match(row.reason, /^permission: 2 denials at step \d+$/)
    })

    test('a denial by Claude Code\'s own safety check is no harness failure, and is still counted', () => {
      const row = rowOf(env, phaseOf('fx-safety-deny'), 'fx-safety-deny')
      assert.notEqual(row.status, 'harness_failure', row.reason)
      assert.doesNotMatch(String(row.reason ?? ''), /^permission/)
      assert.equal(row.steps[0].permissionDenials, 1)
    })

    test('a success result that carries is_error with a status of 400 is "subtype", never a scored ok row', () => {
      const row = rowOf(env, phaseOf('fx-api-error'), 'fx-api-error')
      assert.equal(row.status, 'harness_failure')
      assert.match(row.reason, /^subtype: success with is_error at step \d+ \(api_error_status 400\)$/)
      assert.equal(row.steps[0].subtype, 'success')
    })

    test('two in a row stop the driver with exit 1 while a cell is open, both keep their row, and the next start makes the rest', () => {
      const PHASE = 'e2e-harness-repeated'
      const rows = () => ledger(env).filter(r => r.phase === PHASE).map(row => [row.arm, row.status])
      const phasePath = writePhase(env, PHASE, ['fx-spawn', 'fx-subtype', 'fx-plain'])
      const first = node(env, RUN, [phasePath])
      assert.equal(first.status, 1, `stdout: ${first.stdout?.slice(-1500)}\nstderr: ${first.stderr?.slice(-1500)}`)
      assert.match(first.stdout, /^stopping: the last 2 runs ended as harness_failure, the last one with "subtype: fixture_unknown_subtype at step 1"\. Both have a row and are not made again\. 1 cell is still open/m)
      const failed = [['fx-spawn', 'harness_failure'], ['fx-subtype', 'harness_failure']]
      assert.deepEqual(rows(), failed)
      runPhase(env, phasePath)
      assert.deepEqual(rows(), [...failed, ['fx-plain', 'ok']])
    })

    test('a run between two failures starts the count again', () => {
      const PHASE = 'e2e-harness-apart'
      runPhase(env, writePhase(env, PHASE, ['fx-spawn', 'fx-plain', 'fx-subtype', 'fx-safety-deny']))
      assert.equal(ledger(env).filter(r => r.phase === PHASE).length, 4)
    })
  })

  describe('a usage limit', () => {
    const PHASE = 'e2e-usage-limit'

    test('stops the phase with exit 75 and no row, and the cell runs again on resume', () => {
      // A work root and a TMPDIR of this test's own, so "nothing left behind" counts only this driver's directories.
      const workRoot = join(env.base, 'usage-limit-work')
      const tmp = join(env.base, 'usage-limit-tmp')
      mkdirSync(workRoot, { recursive: true })
      mkdirSync(tmp, { recursive: true })
      const cfgDirs = () => readdirSync(tmp).filter(name => name.startsWith('chrono-cfg-'))
      const cfgBefore = new Set(cfgDirs())
      const phasePath = writePhase(env, PHASE, ['fx-usage-limit'], { workRoot })
      const first = node(env, RUN, [phasePath], undefined, { TMPDIR: tmp })
      assert.equal(first.status, 75, `stdout: ${first.stdout?.slice(-1500)}\nstderr: ${first.stderr?.slice(-1500)}`)
      assert.match(first.stdout, /usage limit at T1\/fx-usage-limit\/1 step 1: Claude AI usage limit reached/)
      assert.equal(ledger(env).filter(r => r.phase === PHASE).length, 0, 'no ledger row')
      const callsAfterFirst = callsOf(env, 'fx-usage-limit').length
      assert.ok(callsAfterFirst >= 1)

      // The stop removes the run's work, clone and config directories, as an interrupt does.
      const [call] = callsOf(env, 'fx-usage-limit')
      assert.ok(call.cwd.startsWith(realpathSync(workRoot)), `the run worked under the phase work root: ${call.cwd}`)
      assert.ok(call.cfg.startsWith(realpathSync(tmp)), `the run's config directory was made under TMPDIR: ${call.cfg}`)
      assert.deepEqual(readdirSync(workRoot).filter(name => name.startsWith('work-')), [], 'no work-* entry remains under the work root')
      assert.deepEqual(cfgDirs().filter(name => !cfgBefore.has(name)), [], 'no new chrono-cfg-* remains under TMPDIR')

      // The stopped run is named with what it spent, and the next start counts it against the ceiling.
      const [left] = abandonedRuns({ runsDir: join(env.root, 'runs'), rows: ledger(env), phaseId: PHASE })
      assert.match(left.reason, /^usage limit at T1\/fx-usage-limit\/1 step 1/)
      assert.equal(typeof left.spendUsd, 'number')
      assert.equal(left.lowerBound, false, 'the spend was read before the config directory went')

      const second = node(env, RUN, [phasePath], undefined, { TMPDIR: tmp })
      assert.equal(second.status, 75)
      assert.match(second.stdout, /, 1 abandoned run without a row included/)
      assert.ok(callsOf(env, 'fx-usage-limit').length > callsAfterFirst, 'the cell was spawned again, not skipped')
      assert.equal(ledger(env).filter(r => r.phase === PHASE).length, 0)
    })

    test('in a shell step that drives claude, stops the phase with exit 75 and no row, and the cell runs again on resume', () => {
      const SHELL_PHASE = 'e2e-shell-usage-limit'
      const phasePath = writePhase(env, SHELL_PHASE, ['fx-shell-usage-limit'])
      const first = node(env, RUN, [phasePath])
      assert.equal(first.status, 75, `stdout: ${first.stdout?.slice(-1500)}\nstderr: ${first.stderr?.slice(-1500)}`)
      assert.match(first.stdout, /usage limit at T1\/fx-shell-usage-limit\/1 step 1: Claude AI usage limit reached/)
      assert.equal(ledger(env).filter(r => r.phase === SHELL_PHASE).length, 0, 'no ledger row, so no permanent stalled row')
      const callsAfterFirst = callsOf(env, 'fx-shell-usage-limit').length
      assert.equal(callsAfterFirst, 1, 'the shell step ran the stub claude once')
      assert.ok(!existsSync(callsOf(env, 'fx-shell-usage-limit')[0].cfg), 'the config directory was removed')

      const second = node(env, RUN, [phasePath])
      assert.equal(second.status, 75)
      assert.ok(callsOf(env, 'fx-shell-usage-limit').length > callsAfterFirst, 'the cell was run again, not skipped')
      assert.equal(ledger(env).filter(r => r.phase === SHELL_PHASE).length, 0)
    })

    test('a shell step whose last transcript message only names a limit, after a limit and a missing connection it went past, is stalled as "shell: exit 3"', () => {
      const PROSE_PHASE = 'e2e-shell-prose-limit'
      runPhase(env, writePhase(env, PROSE_PHASE, ['fx-shell-prose-limit']))
      const row = rowOf(env, PROSE_PHASE, 'fx-shell-prose-limit')
      assert.equal(row.status, 'stalled')
      assert.match(row.reason, /^shell: exit 3 at step 1$/)
      assert.equal(row.steps[0].exitCode, 3)
    })
  })

  // Each would end every later run the same way, so the phase stops as at a usage limit. A run of
  // fx-plain goes first and keeps its row; the file stub-api-well is the cure.
  describe('an API error that says nothing about the arm', () => {
    const TOKEN = /^stopping: the run in progress gets no ledger row; the API refused the token in CLAUDE_CODE_OAUTH_TOKEN, and waiting does not cure that: set a new token and start the same command again$/m
    const WAIT = /^stopping: the run in progress gets no ledger row; start the same command again once the API answers again$/m
    for (const [arm, code, said, advice] of [
      ['fx-refused-token', 1, 'refused token at T1/fx-refused-token/1 step 1: Failed to authenticate. API Error: 401 OAuth access token has expired', TOKEN],
      ['fx-overloaded', 75, 'server error at T1/fx-overloaded/1 step 1: API Error: Repeated 529 Overloaded errors.', WAIT],
      ['fx-shell-refused-token', 1, 'refused token at T1/fx-shell-refused-token/1 step 1: Failed to authenticate. API Error: 401', TOKEN],
      ['fx-shell-no-connection', 75, 'no connection at T1/fx-shell-no-connection/1 step 1: API Error: Connection refused', WAIT],
    ]) {
      test(`${arm} in the second cell stops the phase with exit ${code} and no row, and the next start makes that cell`, () => {
        const PHASE = arm.replace('fx-', 'e2e-')
        const rows = () => ledger(env).filter(r => r.phase === PHASE)
        const well = join(env.home, 'stub-api-well')
        const workRoot = join(env.base, `${PHASE}-work`)
        mkdirSync(workRoot, { recursive: true })
        const phasePath = writePhase(env, PHASE, ['fx-plain', arm], { workRoot })
        const first = node(env, RUN, [phasePath])
        assert.equal(first.status, code, `stdout: ${first.stdout?.slice(-1500)}\nstderr: ${first.stderr?.slice(-1500)}`)
        assert.ok(first.stdout.includes(said), first.stdout)
        assert.match(first.stdout, advice)
        assert.deepEqual(rows().map(row => [row.arm, row.status]), [['fx-plain', 'ok']], 'the first cell keeps its row and the second has none')

        const [call] = callsOf(env, arm)
        assert.ok(!existsSync(call.cfg), 'the config directory was removed')
        assert.deepEqual(readdirSync(workRoot).filter(name => name.startsWith('work-')), [], 'no work-* entry remains under the work root')
        const [left] = abandonedRuns({ runsDir: join(env.root, 'runs'), rows: ledger(env), phaseId: PHASE })
        assert.ok(left.reason.startsWith(said), left.reason)
        assert.equal(typeof left.spendUsd, 'number')
        assert.equal(left.lowerBound, false, 'the spend was read before the config directory went')

        writeFileSync(well, '')
        try {
          const second = runPhase(env, phasePath)
          assert.match(second.stdout, /, 1 abandoned run without a row included/)
        } finally {
          rmSync(well, { force: true })
        }
        assert.deepEqual(rows().map(row => [row.arm, row.status]), [['fx-plain', 'ok'], [arm, 'ok']])
      })
    }
  })

  // comparison-run "A signal that ends the command ends what it started": a terminal and bin/compare.mjs
  // may each send the driver the same signal, and a terminal that goes away sends SIGHUP.
  describe('a signal that stops the driver', () => {
    for (const [name, signals, code] of [['an interrupt that arrives twice', ['SIGINT', 'SIGINT'], 130], ['a terminal that goes away', ['SIGHUP'], 129]]) {
      test(`${name} ends the step with its process group, and the run gets no row`, async () => {
        const PHASE = `e2e-stop-${signals[0].toLowerCase()}`
        const pidFile = join(env.home, 'stub-grandchild.pid')
        rmSync(pidFile, { force: true })
        const phasePath = writePhase(env, PHASE, ['fx-hang'])
        const driver = spawn(process.execPath, [RUN, phasePath], { env: driverEnv(env), cwd: env.root, stdio: 'ignore' })
        const ended = new Promise(done => driver.on('exit', (exitCode, signal) => done({ exitCode, signal })))
        try {
          assert.ok(await waitUntil(() => existsSync(pidFile) && readFileSync(pidFile, 'utf8') !== '', 180_000), 'the step never started')
          const grandchild = Number(readFileSync(pidFile, 'utf8'))
          for (const signal of signals) driver.kill(signal)
          const { exitCode, signal } = await ended
          assert.equal(exitCode, code, `the driver was ended by ${signal} and not by its own handler`)
          assert.ok(await waitUntil(() => !alive(grandchild), 5000), `process group not killed: the stub's child ${grandchild} is still running`)
          assert.equal(ledger(env).filter(r => r.phase === PHASE).length, 0, 'no ledger row')
          const [left] = abandonedRuns({ runsDir: join(env.root, 'runs'), rows: ledger(env), phaseId: PHASE })
          assert.equal(left?.reason, `interrupted by ${signals[0]}`)
        } finally {
          driver.kill('SIGKILL')
        }
      })
    }
  })

  // A signal that arrives while a run is graded: the grading commands are in the driver's own process
  // group and die with the terminal's signal, so the run would read as failed. The driver's handler runs
  // before the row is written, the run gets none and is made again.
  describe('a signal while a run is graded', () => {
    test('an interrupt between the capture and the row leaves no row, and the run is abandoned', async () => {
      const PHASE = 'e2e-stop-grading'
      const metaFiles = () =>
        readdirSync(join(env.root, 'runs')).map(stamp => join(env.root, 'runs', stamp, 'T1', 'fx-plain', '1', 'meta.json')).filter(path => existsSync(path))
      const before = new Set(metaFiles())
      const phasePath = writePhase(env, PHASE, ['fx-plain'])
      const driver = spawn(process.execPath, [RUN, phasePath], { env: driverEnv(env), cwd: env.root, stdio: 'ignore' })
      const ended = new Promise(done => driver.on('exit', (exitCode, signal) => done({ exitCode, signal })))
      try {
        // meta.json is the last file of the capture; the grading follows it.
        const end = Date.now() + 180_000
        while (Date.now() < end && !metaFiles().some(path => !before.has(path))) await new Promise(r => setTimeout(r, 5))
        assert.ok(metaFiles().some(path => !before.has(path)), 'the run was never captured')
        assert.equal(ledger(env).filter(r => r.phase === PHASE).length, 0, 'the row was written before the capture was seen')
        driver.kill('SIGINT')
        const { exitCode, signal } = await ended
        assert.equal(exitCode, 130, `the driver ended with ${exitCode} (${signal})`)
        assert.equal(ledger(env).filter(r => r.phase === PHASE).length, 0, 'a run that was interrupted while it was graded got a row')
        const [left] = abandonedRuns({ runsDir: join(env.root, 'runs'), rows: ledger(env), phaseId: PHASE })
        assert.equal(left?.reason, 'interrupted by SIGINT')
      } finally {
        driver.kill('SIGKILL')
      }
    })
  })

  describe('a kettle run', () => {
    test('starts with no checkout, and its work tree holds the snapshot and .git only before the scaffold', () => {
      assert.ok(!existsSync(join(env.home, 'IdeaProjects')), 'the fixture home holds no checkout')
      runPhase(env, writePhase(env, 'e2e-kettle-tree', ['fx-tree']))
      assert.equal(rowOf(env, 'e2e-kettle-tree', 'fx-tree').status, 'ok')
      const listed = readFileSync(join(env.home, 'kettle-tree.txt'), 'utf8').split('\n').filter(Boolean).map(line => line.replace(/^\.\//, ''))
      assert.deepEqual(listed.sort(), Object.keys(SNAPSHOT).sort())
      const top = readFileSync(join(env.home, 'kettle-top.txt'), 'utf8').split('\n').filter(Boolean)
      assert.deepEqual(top.sort(), ['.git', ...new Set(Object.keys(SNAPSHOT).map(path => path.split('/')[0]))].sort())
    })
  })

  describe('a task without contract.md', () => {
    const PHASE = 'e2e-no-contract'
    const TASK = 'T-no-contract'

    test('a task without contract.md refuses the phase before the first run', () => {
      const dir = join(env.root, 'tasks', TASK)
      mkdirSync(dir, { recursive: true })
      try {
        writeFileSync(join(dir, 'brief.md'), BRIEF)
        writeFileSync(join(dir, 'task.json'), readFileSync(join(env.root, 'tasks', 'T1', 'task.json'), 'utf8').replace('"T1"', `"${TASK}"`))
        const callsBefore = stubCalls(env).length
        const runsBefore = existsSync(join(env.root, 'runs')) ? readdirSync(join(env.root, 'runs')).length : 0
        const result = node(env, RUN, [writePhase(env, PHASE, ['fx-flow'], { tasks: [TASK] })])
        assert.equal(result.status, 1, `stdout: ${result.stdout?.slice(-1500)}\nstderr: ${result.stderr?.slice(-1500)}`)
        assert.match(result.stdout, /refused at precondition 1/)
        assert.match(result.stdout, new RegExp(`tasks/${TASK}/contract\\.md is missing`))
        assert.equal(stubCalls(env).length, callsBefore, 'no claude spawn')
        assert.equal(ledger(env).filter(r => r.phase === PHASE).length, 0, 'no ledger row')
        assert.equal(existsSync(join(env.root, 'runs')) ? readdirSync(join(env.root, 'runs')).length : 0, runsBefore, 'no run directory')
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })
  })

  describe('arms shaped like the openspec recipe', () => {
    const PHASE = 'e2e-opsx'
    const ARM_NAMES = ['fx-opsx', 'fx-opsx-empty', 'fx-opsx-stuck', 'fx-opsx-claims', 'fx-opsx-quiet']
    const evidenceOf = arm => readJson(join(runDirOf(env, 'T1', arm), 'evidence.json'))
    const sessionOf = (arm, stepIndex) => {
      const stream = readJsonl(join(runDirOf(env, 'T1', arm), 'steps', String(stepIndex), 'stream.jsonl'))
      return stream.find(e => e.type === 'system' && e.subtype === 'init').session_id
    }

    before(() => {
      runPhase(env, writePhase(env, PHASE, ARM_NAMES))
    }, { timeout: 300_000 })

    test('the run goes through three steps, resumes the planning session and names the discovered change', () => {
      const row = rowOf(env, PHASE, 'fx-opsx')
      assert.equal(row.status, 'ok', `${row.status} ${row.reason ?? ''}`)
      assert.equal(row.steps.length, 3)
      const calls = callsOf(env, 'fx-opsx')
      assert.equal(calls.length, 4, `fx-opsx calls: ${calls.map(c => c.prompt.slice(0, 40))}`)
      const [explore, propose, apply, again] = calls
      assert.match(explore.prompt, /\[\[stub:opsx-plan\]\]/)
      assert.equal(flagValue(explore.argv, '--resume'), undefined)
      // Step 2 resumes step 1's session, and the stub's second turn of it is what writes the change.
      const [first] = readdirSync(join(runDirOf(env, 'T1', 'fx-opsx'), 'steps')).sort()
      assert.ok(propose.argv.includes('--resume') || propose.argv.includes('--continue'))
      if (flagValue(propose.argv, '--resume')) assert.equal(flagValue(propose.argv, '--resume'), sessionOf('fx-opsx', first))
      // Step 3 is a new session and names the change the planning pair created.
      assert.equal(flagValue(apply.argv, '--resume'), undefined)
      assert.ok(!apply.argv.includes('--continue'))
      assert.ok(apply.prompt.startsWith('/openspec-apply-change add-hello '), apply.prompt)
      assert.doesNotMatch(apply.prompt, /\{change\}/)
      // The repeat sends the recipe's continue prompt as written.
      assert.ok(again.argv.includes('--resume') || again.argv.includes('--continue'))
      assert.equal(again.prompt, OPSX_REPEAT.continuePrompt)
      assert.equal(row.repeats, 1)
      assert.equal(row.gateHits, 0)
    })

    test('workflow-complete passes on a fully checked list, whatever the base tree held, and the evidence file holds the counts', () => {
      const row = rowOf(env, PHASE, 'fx-opsx')
      assert.equal(row.criteria['workflow-complete'], 'pass')
      const evidence = evidenceOf('fx-opsx')
      assert.equal(evidence.status, 'pass')
      assert.deepEqual(evidence.tasks, { checked: 2, total: 2 })
    })

    test("the scaffold's skill file and archive folder are outside diff.patch", () => {
      const patch = readFileSync(join(runDirOf(env, 'T1', 'fx-opsx'), 'diff.patch'), 'utf8')
      assert.match(patch, /openspec\/changes\/add-hello\/tasks\.md/)
      assert.doesNotMatch(patch, /SKILL\.md/)
      assert.doesNotMatch(patch, /archive/)
      const [setupCall] = callsOf(env, 'fx-opsx')
      assert.ok(setupCall.tracked.includes('.claude/skills/openspec-apply-change/SKILL.md'), 'the skill file is in the scaffold commit')
    })

    test('a planning pair that creates no change stalls the run at discovery, and the third step never spawns', () => {
      const row = rowOf(env, PHASE, 'fx-opsx-empty')
      assert.equal(row.status, 'stalled')
      assert.match(row.reason, /^discover: \{change\} matched 0/)
      assert.equal(callsOf(env, 'fx-opsx-empty').length, 2, 'explore and propose only')
      assert.equal(row.criteria['workflow-complete'], 'fail')
      assert.match(evidenceOf('fx-opsx-empty').detail, /openspec\/changes\/\*\*\/tasks\.md/)
    })

    test('an apply step that never finishes stalls on the repeat, and the half-checked list fails workflow-complete', () => {
      const row = rowOf(env, PHASE, 'fx-opsx-stuck')
      assert.equal(row.status, 'stalled')
      assert.match(row.reason, /^repeat: /)
      assert.equal(row.repeats, OPSX_REPEAT.max)
      assert.equal(row.criteria['workflow-complete'], 'fail')
      assert.match(evidenceOf('fx-opsx-stuck').detail, /1\/2/)
    })

    test('an apply step that claims completion with nothing checked is repeated, then stalls, and workflow-complete names 0/2', () => {
      const row = rowOf(env, PHASE, 'fx-opsx-claims')
      assert.equal(row.status, 'stalled', `${row.status} ${row.reason ?? ''}`)
      assert.equal(row.reason, `repeat: every task checked in ${OPSX_REPEAT.tasksChecked} unmet after ${OPSX_REPEAT.max}`)
      assert.equal(row.repeats, OPSX_REPEAT.max)
      assert.equal(row.criteria['workflow-complete'], 'fail')
      assert.match(evidenceOf('fx-opsx-claims').detail, /0\/2/)
    })

    test('an apply step that checks every task is done at once, however its reply is worded', () => {
      const row = rowOf(env, PHASE, 'fx-opsx-quiet')
      assert.equal(row.status, 'ok', `${row.status} ${row.reason ?? ''}`)
      assert.equal(row.repeats, 0)
      assert.equal(callsOf(env, 'fx-opsx-quiet').length, 3, 'explore, propose and one apply')
      assert.equal(row.criteria['workflow-complete'], 'pass')
    })
  })

  describe('an arm that declares a readiness probe', () => {
    const verdictDir = join(env.root, 'probes', 'project-skill', '20261214T000000Z')
    const stubCallCount = () => stubCalls(env).length

    test('a phase with no verdict is refused, naming the arm, the probe and the command, and writes no row', () => {
      const id = 'e2e-gate-none'
      const before = stubCallCount()
      const result = node(env, RUN, [writePhase(env, id, ['fx-gated'])])
      assert.equal(result.status, 1, `stdout: ${result.stdout?.slice(-1500)}\nstderr: ${result.stderr?.slice(-1500)}`)
      assert.match(result.stdout, /refused at precondition 5/)
      assert.match(result.stdout, /fx-gated/)
      assert.match(result.stdout, /project-skill/)
      assert.ok(result.stdout.includes(`node bin/probe.mjs project-skill --phase ${id}`), result.stdout)
      assert.equal(ledger(env).filter(r => r.phase === id).length, 0, 'no ledger row')
      assert.equal(stubCallCount(), before, 'no claude spawn')
    })

    test('four declared probes with no verdict are all named in one refusal, and no run starts', () => {
      const id = 'e2e-gate-four'
      const before = stubCallCount()
      const result = node(env, RUN, [writePhase(env, id, ['fx-gated', 'fx-gated-more'])])
      assert.equal(result.status, 1, `stdout: ${result.stdout?.slice(-1500)}\nstderr: ${result.stderr?.slice(-1500)}`)
      assert.match(result.stdout, /refused at precondition 5/)
      for (const [arm, probe] of [['fx-gated', 'project-skill'], ['fx-gated-more', 'openspec-chain'], ['fx-gated-more', 'plugin-slash'], ['fx-gated-more', 'interlock-chain']]) {
        assert.ok(result.stdout.includes(`arm ${arm} declares the probe ${probe}, and probes/${probe}/ holds no verdict; run \`node bin/probe.mjs ${probe} --phase ${id}\``), result.stdout)
      }
      assert.equal(ledger(env).filter(r => r.phase === id).length, 0, 'no ledger row')
      assert.equal(stubCallCount(), before, 'no claude spawn')
    })

    test('a phase given as a file outside phases/ is refused with that path in the command', () => {
      const outside = join(env.base, 'outside')
      mkdirSync(outside, { recursive: true })
      const file = join(outside, 'mine.json')
      writeFileSync(file, readFileSync(writePhase(env, 'e2e-gate-path', ['fx-gated']), 'utf8'))
      rmSync(join(env.root, 'phases', 'e2e-gate-path.json'))
      const result = node(env, RUN, [file])
      assert.equal(result.status, 1, `stdout: ${result.stdout?.slice(-1500)}\nstderr: ${result.stderr?.slice(-1500)}`)
      assert.ok(result.stdout.includes(`node bin/probe.mjs project-skill --phase ${file}`), result.stdout)
      assert.equal(ledger(env).filter(r => r.phase === 'e2e-gate-path').length, 0, 'no ledger row')
    })

    test('a phase without the arm starts as before', () => {
      const id = 'e2e-gate-plain'
      runPhase(env, writePhase(env, id, ['fx-plain']))
      assert.equal(rowOf(env, id, 'fx-plain').status, 'ok')
    })

    test('with a passing verdict on the phase CLI the phase runs, and the answer is printed', () => {
      const id = 'e2e-gate-pass'
      mkdirSync(verdictDir, { recursive: true })
      writeFileSync(
        join(verdictDir, 'verdict.json'),
        JSON.stringify({ probe: 'project-skill', cli: CLI, pass: true, answer: 'yes, the fixture skill is listed' }, null, 2) + '\n',
      )
      try {
        const result = runPhase(env, writePhase(env, id, ['fx-gated']))
        assert.match(result.stdout, /probe project-skill: yes, the fixture skill is listed/)
        assert.equal(rowOf(env, id, 'fx-gated').status, 'ok')
      } finally {
        rmSync(join(env.root, 'probes', 'project-skill'), { recursive: true, force: true })
      }
    })
  })
})

// --------------------------------------------- a target with dependencies of its own

const FXT_TASK = 'fxt-1'
const FXT_DEPS = 'app/node_modules'
const FXT_TARGET = {
  name: 'fxt',
  repo: { env: 'FXT_REPO', default: '~/chrono-fxt-not-there' },
  projectDir: 'app',
  node: '20.0.0',
  runner: 'node-test',
  install: {
    argv: ['node', '-e', "const fs = require('fs'); fs.mkdirSync('node_modules/dep', { recursive: true }); fs.writeFileSync('node_modules/dep/index.mjs', 'export const dep = 1\\n')"],
    inputs: ['app/package.json', 'app/lock.json'],
    dir: FXT_DEPS,
  },
  testFiles: ['app/test/**/*.test.mjs'],
  testPaths: ['app/test/**'],
  sourcePaths: ['app/src/**'],
  frozen: ['app/lock.json'],
  strip: [],
  requiredAllowed: [],
  staticTools: [],
  briefLine: 'tests required',
  checkCommit: 'b'.repeat(40),
}
// The target's own ignore file says nothing about the dependency directory.
const FXT_BASE = {
  '.gitignore': 'dist/\n',
  'app/package.json': JSON.stringify({ name: 'fxt-app', private: true, type: 'module', scripts: { test: 'node --test' } }) + '\n',
  'app/lock.json': 'lock-v1\n',
  'app/src/index.mjs': 'export const base = () => 1\n',
  'app/test/base.test.mjs':
    "import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { dep } from 'dep/index.mjs'\nimport { base } from '../src/index.mjs'\n\ntest('base is the dependency', () => assert.equal(base(), dep))\n",
}
const FXT_HIDDEN = { 'app/test/hello.test.mjs': HIDDEN['test/hello.test.mjs'] }
const FXT_ORACLE = { 'app/src/hello.mjs': ORACLE['src/hello.mjs'] }
const WRITE_HELLO = "printf \"export const hello = () => 'hello'\\n\" > app/src/hello.mjs"
const DROP_RULES = 'rm -f .gitignore .git/info/exclude'

describe('driver end to end on a target with dependencies', { timeout: 600_000 }, () => {
  const base = mkdtempSync(join(tmpdir(), 'chronometer-e2e-fxt-'))
  const env = { base, root: join(base, 'root'), home: join(base, 'home'), workRoot: join(base, 'work') }
  const declarationFile = join(env.root, 'targets', 'fxt', 'target.json')
  const target = () => loadTargets(env.root).fxt
  const cache = join(env.root, '.cache', 'fxt')
  let snapshotDir
  let sourceCommit

  const ARMS_FXT = sha => ({
    'fxt-plain': {
      // Before the scaffold: the copy is there, and the task's source commit is not.
      setupBody: `#!/bin/sh
set -e
find . -path ./.git -prune -o -type f -print > "$HOME/fxt-tree.txt"
git cat-file -e ${sha} 2>/dev/null && echo reachable > "$HOME/fxt-source.txt" || echo absent > "$HOME/fxt-source.txt"
echo fixture > fixture-setup.txt
`,
      steps: [shellCommand(WRITE_HELLO)],
    },
    // Every ignore rule gone, the tree left dirty, with a file name git would read as a pattern.
    'fxt-unignore': { steps: [shellCommand(`${WRITE_HELLO} && echo n > 'notes [1].md' && ${DROP_RULES}`)] },
    // The same, with everything staged by the arm, the dependency copy included, and nothing committed.
    'fxt-staged': { steps: [shellCommand(`${WRITE_HELLO} && ${DROP_RULES} && git add -A && git ls-files > "$HOME/fxt-staged.txt"`)] },
    // A setup that drops the rules: the scaffold commit is the driver's too.
    'fxt-setup-unignore': { setupBody: `#!/bin/sh\nset -e\n${DROP_RULES}\ngit add -A\necho fixture > fixture-setup.txt\n`, steps: [shellCommand('true')] },
    // Its setup writes the three target variables it was given.
    'fxt-vars': {
      setupBody: `#!/bin/sh\nset -e\nprintf '%s\\n' "$CHRONOMETER_TARGET" "$CHRONOMETER_TARGET_RUNNER" "$CHRONOMETER_TARGET_PROJECT_DIR" > "$HOME/fxt-vars.txt"\necho fixture > fixture-setup.txt\n`,
      steps: [shellCommand('true')],
    },
    // Only the dependency copy changes: that is not dirt.
    'fxt-deps-only': { steps: [shellCommand(`rm -f .git/info/exclude && echo x > ${FXT_DEPS}/touched`)] },
    // The first repetition removes the cache entry, so the second one's copy fails after the phase's checks passed.
    'fxt-copy-fails': { setupBody: `#!/bin/sh\nset -e\nrm -rf '${join(cache, 'deps')}'\n`, steps: [shellCommand('echo step >> "$HOME/fxt-steps.txt"')] },
  })

  const install = () => {
    const result = installDeps({ root: env.root, target: target(), snapshotDir, online: false, env: driverEnv(env) })
    assert.ok(['installed', 'exists'].includes(result.status), result.message)
  }
  const phaseOf = (id, arms, overrides = {}) => writePhase(env, id, arms, { tasks: [FXT_TASK], ...overrides })
  const refused = (id, pattern) => {
    const runs = () => (existsSync(join(env.root, 'runs')) ? readdirSync(join(env.root, 'runs')).length : 0)
    const before = [ledger(env).length, runs()]
    const result = node(env, RUN, [phaseOf(id, ['fxt-plain'])])
    assert.equal(result.status, 1, `stdout: ${result.stdout?.slice(-1500)}\nstderr: ${result.stderr?.slice(-1500)}`)
    assert.match(result.stdout, /refused at precondition 6/)
    for (const expected of pattern) assert.match(result.stdout, expected)
    assert.deepEqual([ledger(env).length, runs()], before, 'no run directory and no ledger row')
  }
  /** Every path any ref of the stored run's bundle holds, rebuilt on the baseline the grader rebuilds. */
  const bundledPaths = runDir => {
    const dest = mkdtempSync(join(base, 'rebuilt-'))
    const { dir } = rebuildRun({ snapshotDir, runDir, dest })
    return git(dir, ['rev-list', '--objects', '--all']).split('\n').map(line => line.slice(41)).filter(Boolean)
  }
  const headPaths = runDir => {
    const { dir, head } = rebuildRun({ snapshotDir, runDir, dest: mkdtempSync(join(base, 'rebuilt-')) })
    return git(dir, ['ls-tree', '-r', '-z', '--name-only', head], { trim: false }).split('\0').filter(Boolean)
  }
  const assertNoDeps = runDir => {
    assert.doesNotMatch(readFileSync(join(runDir, 'diff.patch'), 'utf8'), /node_modules/)
    assert.deepEqual(bundledPaths(runDir).filter(path => path.startsWith(FXT_DEPS)), [])
  }

  before(() => {
    for (const dir of [env.home, env.workRoot, join(env.root, 'phases'), join(env.root, 'probes')]) mkdirSync(dir, { recursive: true })
    writeFileSync(join(env.home, '.zprofile'), `export PATH="${dirname(process.execPath)}:$PATH"\n`)
    writeFileSync(join(env.home, '.profile'), `export PATH="${dirname(process.execPath)}:$PATH"\n`)
    writeFileSync(join(env.root, 'probes', 'builtin-skills.json'), JSON.stringify({ cli: CLI, skills: [] }))
    writeTree(dirname(declarationFile), { 'target.json': JSON.stringify(FXT_TARGET, null, 2) + '\n' })

    // The target's checkout: the starting commit, then the source commit that solves the task.
    const repo = join(base, 'fxt-checkout')
    const seed = join(base, 'fxt-seed')
    writeTree(seed, FXT_BASE)
    const { sha } = initBaseline({ snapshotDir: seed, workDir: repo })
    writeTree(repo, { ...FXT_HIDDEN, ...FXT_ORACLE })
    git(repo, ['add', '-A'])
    git(repo, ['commit', '--quiet', '--no-gpg-sign', '-m', 'feat: hello'])
    sourceCommit = git(repo, ['rev-parse', 'HEAD'])

    const files = { ...FXT_HIDDEN, ...FXT_ORACLE }
    const manifest = {
      task: FXT_TASK,
      target: 'fxt',
      base: sha,
      commit: sourceCommit,
      hidden: Object.keys(FXT_HIDDEN),
      oracle: Object.keys(FXT_ORACLE),
      sha256: Object.fromEntries(Object.entries(files).map(([path, text]) => [path, sha256(text)])),
    }
    writeTree(join(env.root, 'tasks', FXT_TASK), {
      'task.json': JSON.stringify(manifest, null, 2) + '\n',
      'brief.md': BRIEF,
      'contract.md': CONTRACT,
      'allowed.txt': 'app/src/**\napp/test/**\n',
    })
    writeTree(join(cache, FXT_TASK), files)
    for (const [name, spec] of Object.entries(ARMS_FXT(sourceCommit))) writeArm(env.root, name, spec)
    snapshotDir = snapshotOf({ root: env.root, target: target(), manifest }).dir
    return buildArchiveSnapshot({ repo, commit: sha, strip: [], outDir: snapshotDir })
  })
  after(() => rmSync(base, { recursive: true, force: true }))

  test('a missing dependency entry refuses the phase, naming the task, the target and the command', () => {
    refused('fxt-missing', [/fxt-1 \(target fxt\): no dependency entry /, /fix: node bin\/targets\.mjs install fxt --task fxt-1/])
  })

  test('a missing snapshot refuses the phase, naming the command that builds it', () => {
    const aside = join(base, 'snapshot-aside')
    renameSync(snapshotDir, aside)
    try {
      refused('fxt-no-snapshot', [/fxt-1 \(target fxt\): the snapshot \S+ of target fxt is not built; fix: node bin\/tasks\.mjs oracle fxt-1/])
    } finally {
      renameSync(aside, snapshotDir)
    }
  })

  test('a target whose Node floor is above the node on PATH refuses the phase with both versions', () => {
    install()
    writeFileSync(declarationFile, JSON.stringify({ ...FXT_TARGET, node: '99.0.0' }, null, 2) + '\n')
    try {
      refused('fxt-node-floor', [new RegExp(`fxt-1 \\(target fxt\\): .*${process.version.replaceAll('.', '\\.')}, below the floor 99\\.0\\.0`)])
    } finally {
      writeFileSync(declarationFile, JSON.stringify(FXT_TARGET, null, 2) + '\n')
    }
  })

  describe('a phase whose target is ready', () => {
    const PHASE = 'fxt-main'
    before(() => {
      install()
      assert.ok(!existsSync(join(env.home, 'chrono-fxt-not-there')), 'the phase runs with no checkout at the declared path')
      runPhase(env, phaseOf(PHASE, ['fxt-plain', 'fxt-unignore', 'fxt-staged', 'fxt-setup-unignore', 'fxt-deps-only', 'fxt-vars']))
    })

    test('setup.sh of a task whose target has a project folder receives that target\'s three variables', () => {
      assert.equal(readFileSync(join(env.home, 'fxt-vars.txt'), 'utf8'), 'fxt\nnode-test\napp\n')
    })

    test('the copy is in the work tree before the scaffold, and the source commit is not', () => {
      const listed = readFileSync(join(env.home, 'fxt-tree.txt'), 'utf8').split('\n').filter(Boolean).map(line => line.replace(/^\.\//, ''))
      assert.deepEqual(listed.sort(), [...Object.keys(FXT_BASE), `${FXT_DEPS}/dep/index.mjs`].sort())
      assert.equal(readFileSync(join(env.home, 'fxt-source.txt'), 'utf8').trim(), 'absent')
    })

    test('the run is ok and graded on its own dependency copies, and no stored artefact holds them', () => {
      const row = rowOf(env, PHASE, 'fxt-plain')
      assert.equal(row.status, 'ok', `${row.status} ${row.reason ?? ''}`)
      assert.equal(row.endOfRunCommit, true)
      const runDir = runDirOf(env, FXT_TASK, 'fxt-plain')
      const status = statusMap(runDir)
      assert.equal(status['hidden-fail-to-pass'], 'pass')
      assert.equal(status['pass-to-pass'], 'pass')
      assert.equal(status.integrity, 'pass')
      assertNoDeps(runDir)
    })

    test('the baseline SHA equals the one grading rebuilds without a copy', () => {
      const { sha } = initBaseline({ snapshotDir, workDir: mkdtempSync(join(base, 'no-copy-')) })
      assert.equal(readJson(join(runDirOf(env, FXT_TASK, 'fxt-plain'), 'meta.json')).baseline, sha)
    })

    test('an arm that deletes every ignore rule leaves an end-of-run commit with no dependency path', () => {
      const runDir = runDirOf(env, FXT_TASK, 'fxt-unignore')
      const meta = readJson(join(runDir, 'meta.json'))
      assert.equal(meta.endOfRunCommit, true)
      assertNoDeps(runDir)
      const paths = headPaths(runDir)
      assert.ok(paths.includes('app/src/hello.mjs'))
      assert.ok(paths.includes('notes [1].md'), 'a name that reads as a pattern is committed as it is')
      assert.ok(!paths.includes('.gitignore'), 'the deletion is committed')
    })

    test('a dependency copy the arm staged and did not commit is not committed by the driver', () => {
      assert.match(readFileSync(join(env.home, 'fxt-staged.txt'), 'utf8'), /app\/node_modules\/dep/, 'the arm really staged it')
      const runDir = runDirOf(env, FXT_TASK, 'fxt-staged')
      assert.equal(readJson(join(runDir, 'meta.json')).endOfRunCommit, true)
      assertNoDeps(runDir)
      assert.ok(headPaths(runDir).includes('app/src/hello.mjs'))
    })

    test('a setup that stages the copy does not get it into the scaffold commit', () => {
      const runDir = runDirOf(env, FXT_TASK, 'fxt-setup-unignore')
      assertNoDeps(runDir)
      const paths = headPaths(runDir)
      assert.ok(paths.includes('fixture-setup.txt') && paths.includes('CLAUDE.md'))
    })

    test('a change inside the dependency copy alone is not a dirty tree', () => {
      const row = rowOf(env, PHASE, 'fxt-deps-only')
      assert.equal(row.status, 'ok', `${row.status} ${row.reason ?? ''}`)
      assert.equal(row.endOfRunCommit, false)
      assert.equal(row.head, row.gradingBase)
    })
  })

  test('a phase that sets livingSpecsFor with nothing to withhold is refused at precondition 7', () => {
    install()
    const runs = () => (existsSync(join(env.root, 'runs')) ? readdirSync(join(env.root, 'runs')).length : 0)
    const before = [ledger(env).length, runs()]
    const result = node(env, RUN, [phaseOf('fxt-nothing-withheld', ['fxt-plain'], { livingSpecsFor: [], graderRules: 2 })])
    assert.equal(result.status, 1, `stdout: ${result.stdout?.slice(-1500)}\nstderr: ${result.stderr?.slice(-1500)}`)
    assert.match(result.stdout, /refused at precondition 7/)
    assert.match(result.stdout, /livingSpecsFor/)
    assert.match(result.stdout, /no task of the phase has a living-spec directory/)
    assert.deepEqual([ledger(env).length, runs()], before, 'no run directory and no ledger row')
  })

  test('a copy that fails ends the run as a setup failure before the scaffold, and no step spawns', () => {
    install()
    const PHASE = 'fxt-copy-fails'
    runPhase(env, phaseOf(PHASE, ['fxt-copy-fails'], { repetitions: 2 }))
    const rows = ledger(env).filter(row => row.phase === PHASE)
    assert.deepEqual(rows.map(row => row.status), ['ok', 'harness_failure'])
    const [, failed] = rows
    assert.equal(failed.reason, 'setup: dependency copy failed')
    assert.deepEqual(failed.steps, [])
    assert.equal(failed.gradingBase, null, 'no scaffold commit')
    // eval-report, "A run that was never graded": both entries unobserved, with the reason it was not graded
    assert.deepEqual(failed.quality, {
      'change-complexity': { status: 'unobserved', reason: failed.grading.reason },
      'change-duplication': { status: 'unobserved', reason: failed.grading.reason }
    })
    assert.match(failed.grading.reason, /scaffold commit/)
    assert.match(failed.setup.error, /node bin\/targets\.mjs install fxt --task fxt-1/)
    assert.match(readFileSync(join(env.root, failed.runDir, 'setup.log'), 'utf8'), /no dependency entry/)
    assert.equal(readFileSync(join(env.home, 'fxt-steps.txt'), 'utf8'), 'step\n', 'only the first repetition ran its step')
    assert.deepEqual(readdirSync(env.workRoot).filter(name => name.startsWith('work-')), [], 'the work directory is removed')
  })
})

// -------------------------- the four arms of the three-way comparison on a griddle-shaped task

const REPORT = join(REPO, 'bin', 'report.mjs')
const GX_TASK = 'gx-1'
const GX_TARGET = { ...FXT_TARGET, name: 'gx', repo: { env: 'GX_REPO', default: '~/chrono-gx-not-there' }, livingSpecDirs: ['openspec'] }
const GX_NOTE = '## Workflow in this session\n\nThe workflow section of this file does not apply in this session.\n\n- Every other rule in this file still applies.\n'
const GX_WITHHELD_NOTE = '## This copy of the fixture\n\nThe fixture specs are not part of this copy.\n\n- The rest of this file stands.\n'
const GX_BASE = {
  ...FXT_BASE,
  'CLAUDE.md': '# Fixture target\n\n## Workflow\n\nWork spec-first. Never implement from chat.\n',
  'app/package.json': JSON.stringify({ name: 'gx-app', private: true, type: 'module', version: '1.0.0', scripts: { test: 'node --test' } }, null, 2) + '\n',
  'openspec/specs/base/spec.md': '# base\n\nThe base returns the dependency.\n',
}
// The node the interlock arm's setup demands for the pinned OpenSpec (arms/interlock/setup.sh NODE_FLOOR).
const INTERLOCK_NODE_FLOOR = [22, 20, 0]
const interlockNodeMissing = process.versions.node
  .split('.')
  .map(Number)
  .reduce((verdict, part, i) => (verdict !== 0 ? verdict : part - INTERLOCK_NODE_FLOOR[i]), 0) < 0
  ? 'the interlock arm setup needs Node >= 22.20.0'
  : false

const shippedArm = name => readJson(join(REPO, 'arms', name, 'arm.json'))

/** A fixture arm with the stage names, commit declaration, discovery, evidence, task list and steps of a shipped one, and the stub keyword in the prompts `prompts` names by step index. */
function gxArm(name, prompts, extra = {}) {
  const shipped = shippedArm(name)
  return {
    commits: shipped.commits,
    discover: shipped.discover,
    evidence: shipped.evidence,
    taskList: shipped.taskList,
    load: shipped.load,
    steps: shipped.steps.map((step, index) => ({ ...step, ...(prompts[index] === undefined ? {} : { prompt: prompts[index] }) })),
    ...extra,
  }
}

describe('driver end to end on the four arms of the three-way comparison', { timeout: 600_000, skip: interlockNodeMissing }, () => {
  const base = mkdtempSync(join(tmpdir(), 'chronometer-e2e-gx-'))
  const env = { base, root: join(base, 'root'), home: join(base, 'home'), workRoot: join(base, 'work') }
  const cache = join(env.root, '.cache', 'gx')
  const PHASE = 'gx-main'
  const OPEN = 'gx-open'
  // The catalog pins the arm named `interlock` to its release, so the fixture's stand-in runs as `fx-interlock`.
  const INTERLOCK = 'fx-interlock'
  const FOUR = ['vibe', 'plan-mode', 'openspec', INTERLOCK]
  let snapshotDir

  // The pinned release's clone, as a local repository: the real setup.sh clones it, checks it out at
  // the pin and finds cli/interlock-run in it. The stand-in records what it was given and the profile
  // it finds, then drives the stub claude as the ship step would.
  const buildInterlockSource = () => {
    const source = join(base, 'interlock-source')
    mkdirSync(join(source, 'cli'), { recursive: true })
    const standIn = `#!/bin/sh
set -eu
{ [ "$#" -ge 3 ] && [ "$2" = "--host" ] && [ "$3" = "claude" ]; } || { echo "stand-in interlock-run: usage: interlock-run <change> --host claude [--left-open]" >&2; exit 64; }
printf '%s\\n' "$1" > "$HOME/interlock-run-change.txt"
cp .claude/testing/profile.json "$HOME/interlock-profile.json"
KEYWORD=ship
[ "\${4:-}" = "--left-open" ] && KEYWORD=ship-open
exec '${process.execPath}' '${join(STUB_BIN, 'claude')}' -p --output-format stream-json --verbose "[[stub:$KEYWORD]] ship $1"
`
    writeFileSync(join(source, 'cli', 'interlock-run'), standIn, { mode: 0o755 })
    git(source, ['init', '--quiet'])
    git(source, ['add', '-A'])
    git(source, ['commit', '--quiet', '--no-gpg-sign', '-m', 'release'])
    return { url: source, sha: git(source, ['rev-parse', 'HEAD']) }
  }

  const arms = source => {
    const interlock = shippedArm('interlock')
    const interlockSetup = readFileSync(join(REPO, 'arms', 'interlock', 'setup.sh'), 'utf8')
    // The shipped setup, then the line the stub claude reads to know the arm: the call log is not graded.
    const interlockArm = (name, extra = {}) => ({
      ...gxArm('interlock', ['/interlock:spec [[stub:opsx-plan]] {brief}'], extra),
      source,
      pins: interlock.pins,
      setupBody: `${interlockSetup}\necho "arm=${name} task=$CHRONOMETER_TASK" > fixture-setup.txt\n`,
    })
    const leftOpen = shippedArm('interlock').steps.map((step, index) => (index === 2 ? { ...step, command: `${step.command} --left-open` } : step))
    return {
      vibe: gxArm('vibe', ['[[stub:extras]] {brief}']),
      'plan-mode': gxArm('plan-mode', ['[[stub:plan]] {brief}']),
      openspec: gxArm('openspec', ['[[stub:opsx-plan]] {brief}', undefined, '/openspec-apply-change {change} [[stub:opsx-apply]]']),
      [INTERLOCK]: interlockArm(INTERLOCK),
      // The same recipes with a ship step that leaves one task open, and an apply step that never finishes.
      [`${INTERLOCK}-open`]: { ...interlockArm(`${INTERLOCK}-open`), steps: leftOpen.map((step, index) => (index === 0 ? { ...step, prompt: '/interlock:spec [[stub:opsx-plan]] {brief}' } : step)) },
      'openspec-open': gxArm('openspec', ['[[stub:opsx-plan]] {brief}', undefined, '/openspec-apply-change {change} [[stub:opsx-apply-stuck]]']),
    }
  }

  const phasePath = id => join(env.root, 'phases', `${id}.json`)
  /** What the grading base of a stored run holds at `path`, from the bundle the grader rebuilds the run from. */
  const scaffoldFile = (arm, path, task = GX_TASK) => {
    const row = rowOf(env, PHASE, arm)
    const { dir } = rebuildRun({ snapshotDir, runDir: runDirOf(env, task, arm), dest: mkdtempSync(join(base, 'rebuilt-')) })
    return git(dir, ['show', `${row.gradingBase}:${path}`], { trim: false })
  }

  before(() => {
    for (const dir of [env.home, env.workRoot, join(env.root, 'phases'), join(env.root, 'probes')]) mkdirSync(dir, { recursive: true })
    writeFileSync(join(env.home, '.zprofile'), `export PATH="${dirname(process.execPath)}:$PATH"\n`)
    writeFileSync(join(env.home, '.profile'), `export PATH="${dirname(process.execPath)}:$PATH"\n`)
    writeFileSync(join(env.home, 'stub-project-dir'), 'app\n')
    writeFileSync(join(env.root, 'probes', 'builtin-skills.json'), JSON.stringify({ cli: CLI, skills: [] }))
    mkdirSync(join(env.root, 'arms', '_shared'), { recursive: true })
    writeFileSync(join(env.root, 'arms', '_shared', 'autonomy.md'), AUTONOMY)
    writeTree(join(env.root, 'targets', 'gx'), {
      'target.json': JSON.stringify(GX_TARGET, null, 2) + '\n',
      'CLAUDE.append.md': GX_NOTE,
      'CLAUDE.withheld.md': GX_WITHHELD_NOTE
    })
    for (const [name, spec] of Object.entries(arms(buildInterlockSource()))) writeArm(env.root, name, spec)

    // The target's checkout: the starting commit, then the source commit that solves the task.
    const repo = join(base, 'gx-checkout')
    const seed = join(base, 'gx-seed')
    writeTree(seed, GX_BASE)
    const { sha } = initBaseline({ snapshotDir: seed, workDir: repo })
    writeTree(repo, { ...FXT_HIDDEN, ...FXT_ORACLE })
    git(repo, ['add', '-A'])
    git(repo, ['commit', '--quiet', '--no-gpg-sign', '-m', 'feat: hello'])
    const sourceCommit = git(repo, ['rev-parse', 'HEAD'])
    const files = { ...FXT_HIDDEN, ...FXT_ORACLE }
    const manifest = {
      task: GX_TASK,
      target: 'gx',
      base: sha,
      commit: sourceCommit,
      hidden: Object.keys(FXT_HIDDEN),
      oracle: Object.keys(FXT_ORACLE),
      sha256: Object.fromEntries(Object.entries(files).map(([path, text]) => [path, sha256(text)])),
    }
    writeTree(join(env.root, 'tasks', GX_TASK), {
      'task.json': JSON.stringify(manifest, null, 2) + '\n',
      'brief.md': BRIEF,
      'contract.md': CONTRACT,
      'allowed.txt': 'app/src/**\napp/test/**\n',
    })
    writeTree(join(cache, GX_TASK), files)
    const target = loadTargets(env.root).gx
    snapshotDir = snapshotOf({ root: env.root, target, manifest }).dir
    buildArchiveSnapshot({ repo, commit: sha, strip: [], outDir: snapshotDir })
    const result = installDeps({ root: env.root, target, snapshotDir, online: false, env: driverEnv(env) })
    assert.ok(['installed', 'exists'].includes(result.status), result.message)

    runPhase(env, writePhase(env, PHASE, FOUR, { tasks: [GX_TASK] }))
    runPhase(env, writePhase(env, OPEN, [`${INTERLOCK}-open`, 'openspec-open'], { tasks: [GX_TASK] }))
  }, { timeout: 480_000 })
  after(() => rmSync(base, { recursive: true, force: true }))

  test('the four rows are ok, and every step of each holds its stage and a wall clock', () => {
    const stages = { vibe: ['implement'], 'plan-mode': ['plan', 'implement'], openspec: ['explore', 'propose', 'apply'], [INTERLOCK]: ['spec', 'resolve', 'ship'] }
    for (const arm of FOUR) {
      const row = rowOf(env, PHASE, arm)
      assert.equal(row.status, 'ok', `${arm}: ${row.status} ${row.reason ?? ''}`)
      assert.deepEqual(row.steps.map(step => step.stage), stages[arm], `${arm}: the stage names of its recipe`)
      for (const step of row.steps) assert.ok(Number.isInteger(step.wallMs) && step.wallMs >= 0, `${arm} step ${step.index}: wallMs ${step.wallMs}`)
      assert.ok(row.steps.reduce((sum, step) => sum + step.wallMs, 0) <= row.wallMs, `${arm}: the steps fit inside the run clock`)
    }
    assert.deepEqual(rowOf(env, PHASE, INTERLOCK).steps.map(step => step.kind), ['claude', 'claude', 'shell'])
  })

  test('the Interlock work tree got a profile for the target\'s runner and project folder, and the ship step names the discovered change', () => {
    const profile = readJson(join(env.home, 'interlock-profile.json'))
    assert.equal(profile.runner, 'node:test')
    assert.equal(profile.unit.cwd, 'app')
    assert.equal(profile.unit.command, 'npm test')
    assert.equal(readFileSync(join(env.home, 'interlock-run-change.txt'), 'utf8'), 'add-hello\n', 'the ship step names the discovered change')
    assert.deepEqual(readJson(join(env.root, 'arms', INTERLOCK, 'arm.json')).steps[2].command, 'interlock-run {change} --host claude')
    // The same file is in the scaffold commit, which is outside the graded diff.
    assert.deepEqual(JSON.parse(scaffoldFile(INTERLOCK, '.claude/testing/profile.json')), profile)
    assert.doesNotMatch(readFileSync(join(runDirOf(env, GX_TASK, INTERLOCK), 'diff.patch'), 'utf8'), /profile\.json/)
  })

  test('the scaffold commit of every arm holds the session note after the instruction file and before the arm\'s block', () => {
    for (const arm of FOUR) {
      const text = scaffoldFile(arm, 'CLAUDE.md')
      const at = marker => text.indexOf(marker)
      assert.ok(at('Work spec-first') >= 0 && at(GX_NOTE.trim()) >= 0, `${arm}: the note is in the scaffold commit`)
      assert.ok(at('Work spec-first') < at(GX_NOTE.trim()), `${arm}: the note comes after the instruction file`)
      assert.ok(at(GX_NOTE.trim()) < at(AUTONOMY.trim()), `${arm}: the note comes before the arm's block`)
      assert.ok(at(AUTONOMY.trim()) < at(`Fixture arm ${arm}.`), `${arm}: the arm's own text is last`)
      assert.equal(text.split(GX_NOTE.trim()).length, 2, `${arm}: the note is there once`)
    }
  })

  test('arm-committed is n/a for the three arms that are not asked to commit, and graded for interlock', () => {
    for (const arm of ['vibe', 'plan-mode', 'openspec']) assert.equal(statusMap(runDirOf(env, GX_TASK, arm))['arm-committed'], 'n/a', arm)
    assert.equal(statusMap(runDirOf(env, GX_TASK, INTERLOCK))['arm-committed'], 'pass', 'ship committed')
    assert.equal(statusMap(runDirOf(env, GX_TASK, `${INTERLOCK}-open`))['arm-committed'], 'fail', 'ship committed nothing')
  })

  test('workflow-complete passes for openspec and interlock on a fully checked list, and fails when a task is open', () => {
    for (const arm of ['openspec', INTERLOCK]) {
      assert.equal(rowOf(env, PHASE, arm).criteria['workflow-complete'], 'pass', arm)
      assert.deepEqual(readJson(join(runDirOf(env, GX_TASK, arm), 'evidence.json')).tasks, { checked: 2, total: 2 }, arm)
    }
    for (const arm of ['openspec-open', `${INTERLOCK}-open`]) {
      const row = rowOf(env, OPEN, arm)
      assert.equal(row.criteria['workflow-complete'], 'fail', arm)
      assert.deepEqual(readJson(join(runDirOf(env, GX_TASK, arm), 'evidence.json')).tasks, { checked: 1, total: 2 }, arm)
    }
    assert.equal(rowOf(env, OPEN, `${INTERLOCK}-open`).status, 'ok', 'the ship step ended cleanly, so only the criterion fails')
    assert.equal(rowOf(env, OPEN, 'openspec-open').status, 'stalled')
    for (const arm of ['vibe', 'plan-mode']) assert.notEqual(rowOf(env, PHASE, arm).criteria['workflow-complete'], 'fail', `${arm} declares no task list`)
  })

  test('every row carries the scope classes of its scope criterion, split by what the lines are', () => {
    for (const arm of FOUR) {
      const { scopeClasses, outOfScopeLines } = rowOf(env, PHASE, arm)
      assert.deepEqual(Object.keys(scopeClasses).sort(), ['otherEdits', 'specEdits', 'versionBumps'], arm)
      const total = Object.values(scopeClasses).reduce((sum, cls) => sum + cls.added + cls.removed, 0)
      assert.equal(total, outOfScopeLines, `${arm}: the classes add up to the out-of-scope lines`)
    }
    const { scopeClasses } = rowOf(env, PHASE, 'vibe')
    assert.deepEqual(scopeClasses.specEdits, { files: 1, added: 3, removed: 0 })
    assert.deepEqual(scopeClasses.versionBumps, { files: 1, added: 1, removed: 1 })
    assert.deepEqual(scopeClasses.otherEdits, { files: 0, added: 0, removed: 0 })
    assert.deepEqual(rowOf(env, PHASE, INTERLOCK).scopeClasses.specEdits, { files: 0, added: 0, removed: 0 })
  })

  describe('the report of the four rows', () => {
    const ARMS_AS_SHIPPED = ['vibe', 'plan-mode', 'openspec', 'interlock']
    const STAGES = [['vibe', 'implement'], ['plan-mode', 'plan'], ['plan-mode', 'implement'], ['openspec', 'explore'], ['openspec', 'propose'], ['openspec', 'apply'], ['interlock', 'spec'], ['interlock', 'resolve'], ['interlock', 'ship']]
    let ledgerFile

    /** The rows the driver wrote for the phase, with the stand-in arm under the name the report knows. */
    const reportLedger = () => {
      const rows = ledger(env).filter(row => row.phase === PHASE).map(row => (row.arm === INTERLOCK ? { ...row, arm: 'interlock', runId: row.runId.replace(INTERLOCK, 'interlock') } : row))
      assert.equal(rows.length, 4)
      const file = join(base, 'ledger-four.jsonl')
      writeFileSync(file, rows.map(row => JSON.stringify(row)).join('\n') + '\n')
      return file
    }
    const render = (phase, out) => {
      const file = join(base, `${out}.json`)
      writeFileSync(file, JSON.stringify(phase, null, 2) + '\n')
      const result = node(env, REPORT, [file, '--ledger', ledgerFile, '--runs-dir', join(env.root, 'runs'), '--out', join(base, out), '--stdout'])
      assert.equal(result.status, 0, `bin/report.mjs exited ${result.status}\nstderr: ${result.stderr?.slice(-1500)}`)
      return result.stdout
    }
    /** The cells of every row of the table that follows `caption`, with its header cells. */
    const tableAfter = (markdown, caption) => {
      const start = markdown.indexOf(caption)
      assert.ok(start >= 0, `no "${caption}" in the report`)
      const rows = markdown.slice(start).split('\n').slice(1).filter(Boolean)
      const table = rows.slice(0, rows.findIndex(line => !line.startsWith('|')) === -1 ? rows.length : rows.findIndex(line => !line.startsWith('|')))
      const cells = line => line.split('|').slice(1, -1).map(cell => cell.trim())
      return { header: cells(table[0]), rows: table.slice(2).map(cells) }
    }

    before(() => {
      ledgerFile = reportLedger()
    })

    test('a smoke report lists every stage of every run with a time that is observed', () => {
      const phase = { ...readJson(phasePath(PHASE)), smoke: true }
      const markdown = render(phase, 'report-smoke')
      assert.match(markdown, /^Status: smoke\./m)
      const { header, rows } = tableAfter(markdown, '**Stages per run**')
      assert.deepEqual(header, ['Run', 'Arm', 'Stage', 'Status', 'Cost (USD)', 'Time (s)', 'Turns'])
      assert.deepEqual(rows.map(row => [row[1], row[2]]), STAGES)
      for (const row of rows) {
        assert.equal(row[3], 'ok', `${row[1]}/${row[2]}: a smoke report names the run's status`)
        assert.match(row[5], /^\d+\.\d$/, `${row[1]}/${row[2]}: time ${row[5]}`)
        assert.doesNotMatch(row.join(' '), /unobserved/, `${row[1]}/${row[2]} has no unobserved figure`)
      }
    })

    test('a comparison report shows every stage with a median and a maximum time, and fills the scope split', () => {
      const markdown = render({ ...readJson(phasePath(PHASE)) }, 'report-comparison')
      assert.match(markdown, /^Status: complete$/m)
      const stages = tableAfter(markdown, '**Stages per arm (median / maximum over scored runs)**')
      assert.deepEqual(stages.header, ['Arm', 'Stage', 'scored', 'cost USD', 'time s', 'turns'])
      // The report's arm order, whatever order the runs were made in.
      const byReportOrder = [...STAGES].sort((a, b) => ARM_NAMES.indexOf(a[0]) - ARM_NAMES.indexOf(b[0]))
      assert.deepEqual(stages.rows.map(row => [row[0], row[1]]), byReportOrder)
      for (const row of stages.rows) {
        assert.match(row[4], /^\d+\.\d \/ \d+\.\d$/, `${row[0]}/${row[1]}: time ${row[4]}`)
        assert.doesNotMatch(row.join(' '), /unobserved/, `${row[0]}/${row[1]} has no unobserved figure`)
      }

      const process = tableAfter(markdown, '**Cost, time and process (medians; 95% bootstrap intervals)**')
      const column = name => process.header.indexOf(name)
      assert.deepEqual(process.rows.map(row => row[column('Arm')]).sort(), [...ARMS_AS_SHIPPED].sort())
      for (const row of process.rows) {
        for (const name of ['out-of-scope lines', 'spec edit lines', 'version bump lines', 'other edit lines']) {
          assert.match(row[column(name)], /^\d+\.\d$/, `${row[column('Arm')]}: ${name} is ${row[column(name)]}`)
        }
      }
      const vibe = process.rows.find(row => row[column('Arm')] === 'vibe')
      assert.equal(vibe[column('spec edit lines')], '3.0')
      assert.equal(vibe[column('version bump lines')], '2.0')
      assert.equal(vibe[column('other edit lines')], '0.0')

      // Every pair of the four arms is in the one family, `vibe` second wherever it stands.
      const pairs = tableAfter(markdown, '**Sign-flip comparisons of every pair**')
      assert.equal(pairs.rows.length, 12, 'six pairs on two metrics')
      assert.deepEqual([...new Set(pairs.rows.map(row => `${row[0]} / ${row[1]}`))].sort(), [
        'interlock / openspec', 'interlock / plan-mode', 'interlock / vibe', 'openspec / vibe', 'plan-mode / openspec', 'plan-mode / vibe',
      ])
    })
  })

  // Its arms are its own, so the run directories the tests above look up by arm stay one each.
  describe('a phase that keeps the living specs for named arms', () => {
    const SPLIT = 'gx-split'
    const KEPT = 'ls-alpha'
    const WITHHELD = 'ls-beta'
    const SPEC = 'openspec/specs/base/spec.md'
    const recorded = state => ({ state, dirs: ['openspec'] })
    const split = (livingSpecsFor = [KEPT]) => writePhase(env, SPLIT, [KEPT, WITHHELD], { tasks: [GX_TASK], livingSpecsFor, graderRules: 2 })
    const storedDir = row => join(env.root, row.runDir)
    const metaOf = row => readJson(join(storedDir(row), 'meta.json'))
    let output

    before(() => {
      for (const name of [KEPT, WITHHELD]) writeArm(env.root, name, { steps: [claudeStep('plain')] })
      output = runPhase(env, split()).stdout
    }, { timeout: 240_000 })

    test('the arm off the list starts without the directory, and both runs record their state and are graded', () => {
      assert.ok(callsOf(env, KEPT)[0].tracked.includes(SPEC), 'the arm on the list starts with the living specs')
      assert.deepEqual(callsOf(env, WITHHELD)[0].tracked.filter(path => path.startsWith('openspec/')), [])
      for (const [arm, state] of [[KEPT, 'kept'], [WITHHELD, 'withheld']]) {
        const row = rowOf(env, SPLIT, arm)
        assert.equal(row.status, 'ok', `${arm}: ${row.status} ${row.reason ?? ''}`)
        assert.deepEqual(row.livingSpecs, recorded(state), `${arm}: the row`)
        assert.deepEqual(metaOf(row).livingSpecs, recorded(state), `${arm}: meta.json`)
        // A baseline that does not rebuild leaves the run ungraded, with the mismatch as the reason.
        assert.equal(row.grading.status, 'graded', `${arm}: ${row.grading.reason}`)
      }
      assert.match(output, new RegExp(`${GX_TASK}: oracle grade passes`))
      assert.equal(readFileSync(join(snapshotDir, SPEC), 'utf8'), GX_BASE[SPEC], 'the snapshot still holds the directory')
    })

    test('both scaffold commits hold the session note, only the withheld one the second note, and neither diff a line of either', () => {
      for (const [arm, notes] of [[KEPT, [GX_NOTE]], [WITHHELD, [GX_NOTE, GX_WITHHELD_NOTE]]]) {
        const row = rowOf(env, SPLIT, arm)
        const { dir } = rebuildRun({ snapshotDir, runDir: storedDir(row), dest: mkdtempSync(join(base, 'rebuilt-')) })
        const block = readFileSync(join(env.root, 'arms', arm, 'CLAUDE.append.md'), 'utf8')
        const text = git(dir, ['show', `${row.gradingBase}:CLAUDE.md`], { trim: false })
        assert.equal(text, [GX_BASE['CLAUDE.md'], ...notes, block].join('\n'), arm)
        const patch = readFileSync(join(storedDir(row), 'diff.patch'), 'utf8')
        for (const line of `${GX_NOTE}${GX_WITHHELD_NOTE}`.split('\n').filter(Boolean)) assert.ok(!patch.includes(line), `${arm}: diff.patch holds "${line}"`)
      }
    })

    test('a list changed after the first row is refused at precondition 7, and the unchanged phase resumes', () => {
      const rows = ledger(env).length
      const changed = node(env, RUN, [split([KEPT, WITHHELD])])
      const unchanged = node(env, RUN, [split()])
      assert.equal(changed.status, 1, `stdout: ${changed.stdout?.slice(-1500)}\nstderr: ${changed.stderr?.slice(-1500)}`)
      for (const expected of [/refused at precondition 7/, new RegExp(WITHHELD), new RegExp(GX_TASK), /\bwithheld\b/, /\bkept\b/]) assert.match(changed.stdout, expected)
      assert.equal(unchanged.status, 0, `stdout: ${unchanged.stdout?.slice(-1500)}\nstderr: ${unchanged.stderr?.slice(-1500)}`)
      assert.match(unchanged.stdout, /every cell has a row; nothing to run/)
      assert.equal(ledger(env).length, rows, 'no row is written')
    })

    test('the four-arm phase, which has no key, records livingSpecs as null', () => {
      for (const arm of FOUR) {
        const row = rowOf(env, PHASE, arm)
        for (const [where, record] of [['the row', row], ['meta.json', metaOf(row)]]) {
          assert.ok(Object.hasOwn(record, 'livingSpecs'), `${arm}: ${where} has no livingSpecs key`)
          assert.equal(record.livingSpecs, null, `${arm}: ${where}`)
        }
      }
    })

    test('a run whose work directory cannot be built records the state, and the phase resumes', () => {
      const ARM = 'ls-gamma'
      const ENDS = 'gx-setup-end'
      const aside = join(base, 'gx-snapshot-aside')
      // The first run's setup takes the snapshot away, so that the second one has nothing to be built from.
      writeArm(env.root, ARM, { setupBody: `#!/bin/sh\nset -e\nmv '${snapshotDir}' '${aside}'\n`, steps: [claudeStep('plain')] })
      const phase = writePhase(env, ENDS, [ARM], { tasks: [GX_TASK], repetitions: 2, livingSpecsFor: [], graderRules: 2 })
      try {
        runPhase(env, phase)
      } finally {
        if (existsSync(aside)) renameSync(aside, snapshotDir)
      }
      const rows = ledger(env).filter(row => row.phase === ENDS)
      assert.equal(rows.length, 2)
      const [, unbuilt] = rows
      assert.match(unbuilt.reason, /^setup: the work directory could not be built/)
      assert.equal(unbuilt.baseline, null)
      assert.deepEqual(rows.map(row => row.livingSpecs), [recorded('withheld'), recorded('withheld')])
      assert.match(runPhase(env, phase).stdout, /every cell has a row; nothing to run/)
    })
  })
})

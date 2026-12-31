// Pins the driver plumbing (specs: run-isolation, run-driver, arm-recipes).
//
// Written before the code (task 1.4). Every module is imported inside its test
// so a module that does not exist yet fails only the tests that need it. It
// fixes these surfaces, which tasks 2.2, 2.5 and 2.15 must provide:
//
//   lib/env.mjs       cleanChildEnv({ parentEnv, authVar, runEnv }) -> env
//                     throws, naming authVar, when parentEnv lacks it or holds ''
//   lib/scratch.mjs   assertScratchRootOutside(root, protectedRoots) -> realpath
//                     throws, naming the resolved path, when root resolves to a
//                     protected root or inside one (symlinks followed)
//   lib/workdir.mjs   createWorkDir({ base, protectedRoots }) -> path
//                     createConfigDir({ base? }) -> path     (fresh, empty)
//                     initBaseline({ snapshotDir, workDir }) -> { sha }
//                     allocateRunDir({ runsDir, stamp, task, arm, rep }) -> path
//                       (creates runs/<stamp>/<task>/<arm>/<rep>; throws if it exists)
//   lib/phase.mjs     validatePhase(phase) -> { errors: string[] }
//                     assertBypassGuard(phase, env)
//                     assertClaudeCli({ pathEnv, pin }) -> { path, version }
//                     interleave({ tasks, arms, repetitions }) -> [{ task, arm, rep }]
//                     executeMatrix({ cells, ceilingUsd, spentUsd, runCell })
//                       -> { ran, total, partial, spentUsd, header }
//   lib/ledger.mjs    RUN_STATUS { statuses: { <status>: { prefixes, scored } },
//                                  precedence }
//                     reasonPrefix(reason), assertOutcome({ status, reason }),
//                     resolveStatus(outcomes), isScored(status)
//                     appendRow(file, row), readRows(file), cellKey(cell),
//                     pendingCells(cells, rows, phaseId),
//                     assertRecipeFrozen({ rows, phase, arm, hash })
//   lib/claude-p.mjs  checkPins({ init, phase }) -> { ok } | { ok:false, status, reason }
//                     classifyStep, classifyShellStep({ outcome, stepNumber }), isUsageLimit(result),
//                     transcriptUsageLimit({ cfgDir, sinceMs }) -> { file, text } | null
//                     apiStop(result) -> 'usage limit' | 'refused token' | 'server error' | 'no connection' | null
//                     transcriptApiStop({ cfgDir, sinceMs }) -> { kind, file, text } | null
//   lib/catalog.mjs   recipeHash(armDir), validateArm(arm, { name }) -> string[],
//                     substitute(template, vars),
//                     discoverToken({ name, spec, workDir, cfgDir, baseTree })
//
// Rows, cells and phases use these field names: phase / task / arm / rep /
// status / reason / recipeHash, and id / arms / tasks / repetitions / model /
// cli / permissionMode / authVar / workRoot / ceilingUsd / stepBudgetUsd /
// stepMaxTurns / stepWallClockMinutes / gateRepeatLimit.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  existsSync,
  statSync,
  symlinkSync,
  realpathSync,
  chmodSync,
  rmSync
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'

const load = rel => import(new URL(rel, import.meta.url))

const tmp = prefix => realpathSync(mkdtempSync(join(tmpdir(), `chrono-drv-${prefix}-`)))
const cleanup = (...dirs) => dirs.forEach(d => rmSync(d, { recursive: true, force: true }))

function put(root, rel, body = 'x\n', mode) {
  const target = join(root, rel)
  mkdirSync(join(target, '..'), { recursive: true })
  writeFileSync(target, body)
  if (mode) chmodSync(target, mode)
}

const HERMETIC_GIT = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1'
}
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: HERMETIC_GIT }).trim()

/** assert.rejects that also accepts a function that throws synchronously. */
const rejects = (fn, expected) => assert.rejects(async () => fn(), expected)

// --- clean child environment ------------------------------------------------

const PARENT = {
  HOME: '/home/runner',
  USER: 'runner',
  PATH: '/usr/local/bin:/usr/bin:/bin',
  TERM: 'xterm-256color',
  LANG: 'en_US.UTF-8',
  CLAUDE_CODE_OAUTH_TOKEN: 'oauth-secret',
  ANTHROPIC_API_KEY: 'api-key-secret',
  ANTHROPIC_BASE_URL: 'https://gateway.example',
  ANTHROPIC_MODEL: 'claude-sonnet-5-5',
  ANTHROPIC_SMALL_FAST_MODEL: 'claude-haiku-4-5',
  NODE_TEST_CONTEXT: 'child-v8',
  GITHUB_TOKEN: 'ghp_secret',
  CLAUDE_CONFIG_DIR: '/home/runner/.claude'
}

test('the child env holds only HOME, USER, PATH, TERM, one auth variable and the run variables', async () => {
  const { cleanChildEnv } = await load('../lib/env.mjs')
  const env = cleanChildEnv({
    parentEnv: PARENT,
    authVar: 'CLAUDE_CODE_OAUTH_TOKEN',
    runEnv: { CLAUDE_CONFIG_DIR: '/tmp/cfg/run1', SUPERPOWERS_DISABLE_TELEMETRY: '1' }
  })
  assert.deepEqual(Object.keys(env).sort(), [
    'CLAUDE_CODE_DISABLE_AUTO_MEMORY',
    'CLAUDE_CODE_OAUTH_TOKEN',
    'CLAUDE_CONFIG_DIR',
    'DISABLE_UPDATES',
    'HOME',
    'OPENSPEC_TELEMETRY',
    'PATH',
    'SUPERPOWERS_DISABLE_TELEMETRY',
    'TERM',
    'USER'
  ])
  assert.equal(env.HOME, '/home/runner')
  assert.equal(env.USER, 'runner')
  assert.equal(env.PATH, PARENT.PATH)
  assert.equal(env.TERM, 'xterm-256color')
  assert.equal(env.CLAUDE_CODE_OAUTH_TOKEN, 'oauth-secret')
})

test('auto memory and updates are disabled in every child env', async () => {
  const { cleanChildEnv } = await load('../lib/env.mjs')
  const env = cleanChildEnv({ parentEnv: PARENT, authVar: 'CLAUDE_CODE_OAUTH_TOKEN', runEnv: {} })
  assert.equal(env.CLAUDE_CODE_DISABLE_AUTO_MEMORY, '1')
  assert.equal(env.DISABLE_UPDATES, '1')
})

test('OpenSpec telemetry is off in every child, whatever the parent or the run sets', async () => {
  const { cleanChildEnv, gradingEnv } = await load('../lib/env.mjs')
  const fromParent = cleanChildEnv({
    parentEnv: { ...PARENT, OPENSPEC_TELEMETRY: '1' },
    authVar: 'CLAUDE_CODE_OAUTH_TOKEN',
    runEnv: {}
  })
  assert.equal(fromParent.OPENSPEC_TELEMETRY, '0')
  const fromRun = cleanChildEnv({
    parentEnv: { ...PARENT, OPENSPEC_TELEMETRY: '1' },
    authVar: 'CLAUDE_CODE_OAUTH_TOKEN',
    runEnv: { OPENSPEC_TELEMETRY: '1' }
  })
  assert.equal(fromRun.OPENSPEC_TELEMETRY, '0')
  const grading = gradingEnv({
    parentEnv: { ...PARENT, OPENSPEC_TELEMETRY: '1' },
    authVars: ['CLAUDE_CODE_OAUTH_TOKEN'],
    runEnv: { OPENSPEC_TELEMETRY: '1' }
  })
  assert.equal(grading.OPENSPEC_TELEMETRY, '0')
  for (const name of ['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY']) assert.ok(!(name in grading))
})

test('gateway, model, node-test and unrelated variables in the parent never reach the child', async () => {
  const { cleanChildEnv } = await load('../lib/env.mjs')
  const env = cleanChildEnv({
    parentEnv: PARENT,
    authVar: 'CLAUDE_CODE_OAUTH_TOKEN',
    runEnv: { CLAUDE_CONFIG_DIR: '/tmp/cfg/run1' }
  })
  for (const name of [
    'ANTHROPIC_BASE_URL',
    'ANTHROPIC_MODEL',
    'ANTHROPIC_SMALL_FAST_MODEL',
    'NODE_TEST_CONTEXT',
    'GITHUB_TOKEN',
    'LANG'
  ]) {
    assert.ok(!(name in env), `${name} must not reach the child`)
  }
  // The run's own config dir replaces the one inherited from the parent.
  assert.equal(env.CLAUDE_CONFIG_DIR, '/tmp/cfg/run1')
})

test('exactly one authentication variable is passed', async () => {
  const { cleanChildEnv } = await load('../lib/env.mjs')
  const env = cleanChildEnv({ parentEnv: PARENT, authVar: 'CLAUDE_CODE_OAUTH_TOKEN', runEnv: {} })
  assert.ok('CLAUDE_CODE_OAUTH_TOKEN' in env)
  assert.ok(!('ANTHROPIC_API_KEY' in env))

  const other = cleanChildEnv({ parentEnv: PARENT, authVar: 'ANTHROPIC_API_KEY', runEnv: {} })
  assert.equal(other.ANTHROPIC_API_KEY, 'api-key-secret')
  assert.ok(!('CLAUDE_CODE_OAUTH_TOKEN' in other))
})

test('a missing or empty auth variable is refused by name', async () => {
  const { cleanChildEnv } = await load('../lib/env.mjs')
  const { CLAUDE_CODE_OAUTH_TOKEN: _dropped, ...withoutAuth } = PARENT
  await rejects(
    () => cleanChildEnv({ parentEnv: withoutAuth, authVar: 'CLAUDE_CODE_OAUTH_TOKEN', runEnv: {} }),
    /CLAUDE_CODE_OAUTH_TOKEN/
  )
  await rejects(
    () => cleanChildEnv({ parentEnv: { ...PARENT, CLAUDE_CODE_OAUTH_TOKEN: '' }, authVar: 'CLAUDE_CODE_OAUTH_TOKEN', runEnv: {} }),
    /CLAUDE_CODE_OAUTH_TOKEN/
  )
})

// --- work root --------------------------------------------------------------

test('a work root inside this repository is refused, naming the resolved path', async () => {
  const { assertScratchRootOutside } = await load('../lib/scratch.mjs')
  const base = tmp('root')
  try {
    const repo = join(base, 'repo')
    const inside = join(repo, 'scratch')
    const outside = join(base, 'elsewhere')
    mkdirSync(inside, { recursive: true })
    mkdirSync(outside)

    await rejects(() => assertScratchRootOutside(inside, [repo]), err => err.message.includes(inside))
    await rejects(() => assertScratchRootOutside(repo, [repo]), err => err.message.includes(repo))
    assert.equal(await assertScratchRootOutside(outside, [repo]), outside)
  } finally {
    cleanup(base)
  }
})

test('a work root reached through a symlink is refused by its resolved path and nothing is created inside', async () => {
  const { createWorkDir } = await load('../lib/workdir.mjs')
  const base = tmp('symlink')
  try {
    const repo = join(base, 'repo')
    const inner = join(repo, 'inner')
    mkdirSync(inner, { recursive: true })
    const link = join(base, 'link')
    symlinkSync(inner, link)

    await rejects(() => createWorkDir({ base: link, protectedRoots: [repo] }), err => err.message.includes(inner))
    assert.deepEqual(readdirSync(inner), [], 'no directory may be created inside the repository')
  } finally {
    cleanup(base)
  }
})

test('a work root outside every protected root is created fresh', async () => {
  const { createWorkDir } = await load('../lib/workdir.mjs')
  const base = tmp('ok')
  try {
    const repo = join(base, 'repo')
    const scratch = join(base, 'scratch')
    mkdirSync(repo)
    mkdirSync(scratch)
    const a = await createWorkDir({ base: scratch, protectedRoots: [repo] })
    const b = await createWorkDir({ base: scratch, protectedRoots: [repo] })
    assert.notEqual(a, b)
    assert.ok(statSync(a).isDirectory())
    assert.ok(realpathSync(a).startsWith(scratch))
    assert.deepEqual(readdirSync(a), [])
  } finally {
    cleanup(base)
  }
})

// --- fresh repo per run -----------------------------------------------------

function makeSnapshot(root) {
  put(root, 'package.json', '{"name":"kettle-fixture","type":"module"}\n')
  put(root, 'src/orders.mjs', 'export const orders = []\n')
  put(root, 'src/deep/nested/file.mjs', 'export default 1\n')
  put(root, 'test/orders.test.mjs', "import { test } from 'node:test'\ntest('x', () => {})\n")
  put(root, 'bin/run.sh', '#!/bin/sh\necho hi\n', 0o755)
}

test('a fresh run repo has exactly one baseline commit, no remote and a real .git directory', async () => {
  const { initBaseline } = await load('../lib/workdir.mjs')
  const snap = tmp('snap')
  const work = tmp('work')
  try {
    makeSnapshot(snap)
    const { sha } = await initBaseline({ snapshotDir: snap, workDir: work })

    assert.equal(git(work, 'log', '--all', '--format=%H %s'), `${sha} baseline`)
    assert.equal(git(work, 'remote'), '')
    assert.ok(statSync(join(work, '.git')).isDirectory(), '.git is a directory, not a worktree file')
    assert.ok(!existsSync(join(work, '.git', 'objects', 'info', 'alternates')), 'no shared object store')
    assert.equal(git(work, 'status', '--porcelain'), '', 'the baseline commit holds the whole snapshot')
    assert.equal(readFileSync(join(work, 'src/deep/nested/file.mjs'), 'utf8'), 'export default 1\n')
  } finally {
    cleanup(snap, work)
  }
})

test('the baseline SHA is identical across two builds even with commit.gpgsign=true in the global git config', async () => {
  const { initBaseline } = await load('../lib/workdir.mjs')
  const snap = tmp('snap')
  const home = tmp('home')
  const workA = tmp('workA')
  const workB = tmp('workB')
  const saved = {
    HOME: process.env.HOME,
    XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
    GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL
  }
  try {
    makeSnapshot(snap)
    // A hostile global config: signing demanded with a program that always fails,
    // a different identity, and a different default branch.
    const gitconfig = join(home, '.gitconfig')
    writeFileSync(
      gitconfig,
      '[commit]\n\tgpgsign = true\n[gpg]\n\tprogram = /usr/bin/false\n[user]\n\tname = Someone Else\n\temail = else@example.com\n[init]\n\tdefaultBranch = trunk\n'
    )
    process.env.HOME = home
    process.env.XDG_CONFIG_HOME = join(home, '.config')
    process.env.GIT_CONFIG_GLOBAL = gitconfig

    const a = await initBaseline({ snapshotDir: snap, workDir: workA })
    const b = await initBaseline({ snapshotDir: snap, workDir: workB })
    assert.match(a.sha, /^[0-9a-f]{40}$/)
    assert.equal(a.sha, b.sha)
    assert.equal(git(workA, 'log', '-1', '--format=%an <%ae>'), git(workB, 'log', '-1', '--format=%an <%ae>'))
    assert.ok(!/Someone Else/.test(git(workA, 'log', '-1', '--format=%an')), 'the user identity must not leak in')
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    cleanup(snap, home, workA, workB)
  }
})

// --- a target with dependencies ----------------------------------------------

const DEPS_TARGET = {
  name: 'fixture',
  repo: { env: 'FIXTURE_REPO', default: '~/chrono-fixture-not-there' },
  projectDir: 'app',
  node: '20.0.0',
  runner: 'node-test',
  install: { argv: ['node', '-e', "require('fs').mkdirSync('node_modules'); require('fs').writeFileSync('node_modules/dep.js', '1')"], inputs: ['app/lock.json'], dir: 'app/node_modules' },
  testFiles: ['app/test/**'],
  testPaths: ['app/test/**'],
  sourcePaths: ['app/src/**'],
  frozen: [],
  strip: [],
  requiredAllowed: [],
  staticTools: [],
  briefLine: 'tests required',
  checkCommit: 'b'.repeat(40)
}

test("the driver's protected roots hold every declared target's checkout, the root's own targets included", async () => {
  const { runProtectedRoots } = await load('../bin/run.mjs')
  const root = tmp('roots')
  const checkouts = tmp('checkouts')
  try {
    put(root, 'targets/fixture/target.json', JSON.stringify(DEPS_TARGET))
    const env = { KETTLE_REPO: join(checkouts, 'kettle'), GRIDDLE_REPO: join(checkouts, 'griddle'), FIXTURE_REPO: join(checkouts, 'fixture') }
    const roots = runProtectedRoots({ root, env })
    for (const path of [...Object.values(env), root, join(root, '.cache'), join(root, 'runs')]) assert.ok(roots.includes(path), `${path} is not protected: ${roots}`)
    assert.equal(new Set(roots).size, roots.length, 'no root is listed twice')
  } finally {
    cleanup(root, checkouts)
  }
})

test('the baseline SHA is the same with and without a dependency copy, and the copy is ignored by the arm\'s git', async () => {
  const { initBaseline } = await load('../lib/workdir.mjs')
  const { installDeps, placeDeps } = await load('../lib/deps.mjs')
  const root = tmp('deps-root')
  const snapshotDir = tmp('deps-snap')
  const works = tmp('deps-work')
  try {
    put(snapshotDir, 'app/lock.json', 'lock\n')
    put(snapshotDir, 'app/src/a.mjs')
    assert.equal(installDeps({ root, target: DEPS_TARGET, snapshotDir, online: false, env: process.env }).status, 'installed')
    const withCopy = join(works, 'with')
    const without = join(works, 'without')
    const a = initBaseline({ snapshotDir, workDir: withCopy })
    placeDeps({ root, target: DEPS_TARGET, snapshotDir, treeDir: withCopy })
    const b = initBaseline({ snapshotDir, workDir: without })
    assert.equal(a.sha, b.sha)
    assert.equal(git(withCopy, 'rev-parse', 'HEAD'), a.sha, 'placing the copy commits nothing')
    assert.ok(existsSync(join(withCopy, 'app/node_modules/dep.js')))
    assert.equal(git(withCopy, 'status', '--porcelain', '--untracked-files=all'), '')
  } finally {
    cleanup(root, snapshotDir, works)
  }
})

test('every run gets a fresh, empty config directory that did not exist before', async () => {
  const { createConfigDir } = await load('../lib/workdir.mjs')
  const a = await createConfigDir()
  const b = await createConfigDir()
  try {
    assert.notEqual(a, b)
    for (const dir of [a, b]) {
      assert.ok(statSync(dir).isDirectory())
      assert.deepEqual(readdirSync(dir), [])
      assert.ok(realpathSync(dir).startsWith(realpathSync(tmpdir())), 'under the system temporary directory')
    }
  } finally {
    cleanup(a, b)
  }
})

// --- permission mode guard --------------------------------------------------

const VALID_PHASE = {
  id: 'phase-test',
  arms: ['vibe', 'plan-mode'],
  tasks: ['T1'],
  repetitions: 1,
  model: 'claude-opus-5-5',
  cli: '2.1.307',
  permissionMode: 'bypassPermissions',
  authVar: 'CLAUDE_CODE_OAUTH_TOKEN',
  workRoot: '/tmp/chrono-work',
  ceilingUsd: 400,
  stepBudgetUsd: 5,
  stepMaxTurns: 200,
  stepWallClockMinutes: 60,
  gateRepeatLimit: 3
}

test('bypassPermissions is refused unless CHRONOMETER_DISPOSABLE_RUNNER is 1, and the message explains why', async () => {
  const { assertBypassGuard } = await load('../lib/phase.mjs')
  await rejects(() => assertBypassGuard(VALID_PHASE, {}), /CHRONOMETER_DISPOSABLE_RUNNER/)
  await rejects(() => assertBypassGuard(VALID_PHASE, {}), /disposable/i)
  await rejects(() => assertBypassGuard(VALID_PHASE, { CHRONOMETER_DISPOSABLE_RUNNER: 'true' }), /CHRONOMETER_DISPOSABLE_RUNNER/)
  await rejects(() => assertBypassGuard(VALID_PHASE, { CHRONOMETER_DISPOSABLE_RUNNER: '' }), /CHRONOMETER_DISPOSABLE_RUNNER/)
  // A declared runner passes.
  await assertBypassGuard(VALID_PHASE, { CHRONOMETER_DISPOSABLE_RUNNER: '1' })
})

test('a phase naming any mode other than bypassPermissions is refused even on a declared runner', async () => {
  const { assertBypassGuard, validatePhase } = await load('../lib/phase.mjs')
  for (const mode of ['dontAsk', 'acceptEdits', 'plan', 'default']) {
    const phase = { ...VALID_PHASE, permissionMode: mode }
    await rejects(() => assertBypassGuard(phase, { CHRONOMETER_DISPOSABLE_RUNNER: '1' }), /bypassPermissions/)
    const { errors } = validatePhase(phase)
    assert.ok(errors.some(e => /bypassPermissions/.test(e)), `validatePhase must name the only accepted mode for ${mode}`)
  }
})

test('a step permissionMode other than plan fails arm validation, naming the arm and step', async () => {
  const { validateArm } = await load('../lib/catalog.mjs')
  const arm = step => ({
    name: 'demo',
    source: null,
    discover: {},
    evidence: [],
    steps: [{ kind: 'claude', prompt: 'first {brief}', resume: 'none' }, step]
  })
  const bad = validateArm(
    arm({ kind: 'claude', prompt: 'second', resume: 'last', permissionMode: 'bypassPermissions' }),
    { name: 'demo' }
  )
  const hit = bad.find(e => /permissionMode/.test(e))
  assert.ok(hit, `expected a permissionMode error, got ${JSON.stringify(bad)}`)
  assert.match(hit, /demo/)
  assert.match(hit, /step/i)

  const plan = validateArm(
    arm({ kind: 'claude', prompt: 'second', resume: 'last', permissionMode: 'plan' }),
    { name: 'demo' }
  )
  assert.ok(!plan.some(e => /permissionMode/.test(e)), 'plan is the one accepted override')
})

test('repeatUntil takes exactly one of glob, resultPattern and tasksChecked', async () => {
  const { validateArm } = await load('../lib/catalog.mjs')
  const arm = repeatUntil => ({
    name: 'demo',
    source: null,
    discover: {},
    evidence: [],
    steps: [{ kind: 'claude', prompt: 'first {brief}', resume: 'none', repeatUntil: { max: 3, continuePrompt: 'go', ...repeatUntil } }]
  })
  const repeatErrors = errors => errors.filter(e => /repeatUntil/.test(e))
  assert.deepEqual(repeatErrors(validateArm(arm({ tasksChecked: 'openspec/changes/**/tasks.md' }), { name: 'demo' })), [])
  const two = repeatErrors(validateArm(arm({ tasksChecked: 'a/tasks.md', resultPattern: 'done' }), { name: 'demo' }))
  assert.ok(two.some(e => /exactly one non-empty glob, resultPattern or tasksChecked/.test(e)), JSON.stringify(two))
  const none = repeatErrors(validateArm(arm({}), { name: 'demo' }))
  assert.ok(none.some(e => /exactly one/.test(e)), JSON.stringify(none))
  const unknown = validateArm(arm({ tasksChecked: 'openspec/changes/{nope}/tasks.md' }), { name: 'demo' })
  assert.ok(unknown.some(e => /nope/.test(e)), `a tasksChecked token is checked as other templates are: ${JSON.stringify(unknown)}`)
})

// --- pins -------------------------------------------------------------------

test('a model mismatch from system/init is a pin harness failure with both values', async () => {
  const { checkPins } = await load('../lib/claude-p.mjs')
  const result = checkPins({
    init: { model: 'claude-sonnet-5-5', claude_code_version: '2.1.307' },
    phase: { model: 'claude-opus-5-5', cli: '2.1.307' }
  })
  assert.equal(result.ok, false)
  assert.equal(result.status, 'harness_failure')
  assert.equal(result.reason, 'pin: model mismatch: expected claude-opus-5-5, got claude-sonnet-5-5')
})

test('a CLI version mismatch from system/init is a pin harness failure with both versions', async () => {
  const { checkPins } = await load('../lib/claude-p.mjs')
  const result = checkPins({
    init: { model: 'claude-opus-5-5', claude_code_version: '2.1.400' },
    phase: { model: 'claude-opus-5-5', cli: '2.1.307' }
  })
  assert.equal(result.ok, false)
  assert.equal(result.status, 'harness_failure')
  assert.match(result.reason, /^pin:/)
  assert.match(result.reason, /2\.1\.307/)
  assert.match(result.reason, /2\.1\.400/)
})

test('matching pins pass', async () => {
  const { checkPins } = await load('../lib/claude-p.mjs')
  const result = checkPins({
    init: { model: 'claude-opus-5-5', claude_code_version: '2.1.307' },
    phase: { model: 'claude-opus-5-5', cli: '2.1.307' }
  })
  assert.equal(result.ok, true)
})

function stubClaude(dir, versionLine) {
  put(dir, 'claude', `#!/bin/sh\necho "${versionLine}"\n`, 0o755)
}

test('a claude on the child PATH at the pinned version is accepted', async () => {
  const { assertClaudeCli } = await load('../lib/phase.mjs')
  const bin = tmp('bin')
  try {
    stubClaude(bin, '2.1.307 (Claude Code)')
    const found = await assertClaudeCli({ pathEnv: bin, pin: '2.1.307' })
    assert.equal(found.version, '2.1.307')
    assert.equal(found.path, join(bin, 'claude'))
  } finally {
    cleanup(bin)
  }
})

test('no claude on the child PATH refuses the phase and names the PATH searched', async () => {
  const { assertClaudeCli } = await load('../lib/phase.mjs')
  const empty = tmp('nobin')
  try {
    await rejects(() => assertClaudeCli({ pathEnv: empty, pin: '2.1.307' }), err => err.message.includes(empty))
  } finally {
    cleanup(empty)
  }
})

test('a claude --version other than the pin refuses the phase and names both versions', async () => {
  const { assertClaudeCli } = await load('../lib/phase.mjs')
  const bin = tmp('bin')
  try {
    stubClaude(bin, '2.1.300 (Claude Code)')
    await rejects(
      () => assertClaudeCli({ pathEnv: bin, pin: '2.1.307' }),
      err => err.message.includes('2.1.300') && err.message.includes('2.1.307')
    )
  } finally {
    cleanup(bin)
  }
})

// --- phase validation -------------------------------------------------------

test('a phase with every cap set validates clean', async () => {
  const { validatePhase } = await load('../lib/phase.mjs')
  assert.deepEqual(validatePhase(VALID_PHASE).errors, [])
})

test('effort is optional, and when set must be a level claude --effort accepts', async () => {
  const { validatePhase, EFFORT_LEVELS } = await load('../lib/phase.mjs')
  for (const effort of EFFORT_LEVELS) assert.deepEqual(validatePhase({ ...VALID_PHASE, effort }).errors, [], effort)
  for (const bad of ['HIGH', 'ultra', '', null, 3]) {
    const { errors } = validatePhase({ ...VALID_PHASE, effort: bad })
    assert.equal(errors.filter(e => e.startsWith('effort')).length, 1, `effort=${JSON.stringify(bad)} must be refused`)
  }
})

test('the claude argv carries --effort right after the model only when the phase pins one', async () => {
  const { buildClaudeArgv } = await load('../lib/claude-p.mjs')
  const without = buildClaudeArgv({ phase: VALID_PHASE, prompt: 'go' })
  assert.ok(!without.includes('--effort'))
  const withEffort = buildClaudeArgv({ phase: { ...VALID_PHASE, effort: 'high' }, prompt: 'go' })
  const at = withEffort.indexOf('--model')
  assert.deepEqual(withEffort.slice(at, at + 4), ['--model', VALID_PHASE.model, '--effort', 'high'])
  assert.deepEqual(withEffort.filter(a => a !== '--effort' && a !== 'high'), without)
})

test('validation lists every null cap, including the wall-clock limit', async () => {
  const { validatePhase } = await load('../lib/phase.mjs')
  const phase = {
    ...VALID_PHASE,
    ceilingUsd: null,
    stepBudgetUsd: null,
    stepMaxTurns: null,
    stepWallClockMinutes: null
  }
  const { errors } = validatePhase(phase)
  for (const cap of ['ceilingUsd', 'stepBudgetUsd', 'stepMaxTurns', 'stepWallClockMinutes']) {
    assert.equal(errors.filter(e => e.includes(cap)).length, 1, `exactly one error names ${cap}`)
  }
})

test('zero and negative caps are refused like null ones', async () => {
  const { validatePhase } = await load('../lib/phase.mjs')
  for (const cap of ['ceilingUsd', 'stepBudgetUsd', 'stepMaxTurns', 'stepWallClockMinutes']) {
    for (const bad of [0, -1, -0.5]) {
      const { errors } = validatePhase({ ...VALID_PHASE, [cap]: bad })
      assert.ok(errors.some(e => e.includes(cap)), `${cap}=${bad} must be refused`)
    }
  }
  // Setting one cap clears only that cap's error.
  const { errors } = validatePhase({ ...VALID_PHASE, ceilingUsd: null, stepMaxTurns: 0 })
  assert.equal(errors.length, 2)
})

// --- interleave and ceiling -------------------------------------------------

const labels = cells => cells.map(c => `${c.task}/${c.arm}/${c.rep}`)

test('the matrix runs task by task, rotating the first arm each repetition round', async () => {
  const { interleave } = await load('../lib/phase.mjs')
  const cells = interleave({ tasks: ['T1', 'T3'], arms: ['A', 'B', 'C'], repetitions: 2 })
  assert.deepEqual(labels(cells), [
    'T1/A/1', 'T1/B/1', 'T1/C/1', 'T1/B/2', 'T1/C/2', 'T1/A/2',
    'T3/A/1', 'T3/B/1', 'T3/C/1', 'T3/B/2', 'T3/C/2', 'T3/A/2'
  ])
})

test('round r starts at arm index r mod the arm count', async () => {
  const { interleave } = await load('../lib/phase.mjs')
  const cells = interleave({ tasks: ['T1'], arms: ['A', 'B', 'C'], repetitions: 4 })
  const firsts = cells.filter((_, i) => i % 3 === 0).map(c => c.arm)
  assert.deepEqual(firsts, ['A', 'B', 'C', 'A'])
  assert.equal(cells.length, 12)
})

test('the ceiling stops the driver after the run that reaches it and marks the phase partial', async () => {
  const { interleave, executeMatrix } = await load('../lib/phase.mjs')
  const cells = interleave({ tasks: ['T1'], arms: ['A', 'B', 'C'], repetitions: 1 })
  const started = []
  const result = await executeMatrix({
    cells,
    ceilingUsd: 400,
    spentUsd: 398,
    runCell: async cell => {
      started.push(`${cell.task}/${cell.arm}/${cell.rep}`)
      return { spendUsd: 5 }
    }
  })
  // $398 is under the $400 ceiling, so the next run starts. $403 is over it.
  assert.deepEqual(started, ['T1/A/1'])
  assert.equal(result.ran, 1)
  assert.equal(result.total, 3)
  assert.equal(result.partial, true)
  assert.equal(result.spentUsd, 403)
  assert.equal(result.header, 'partial: ceiling reached after 1 of 3 runs')
})

test('a phase that never reaches the ceiling runs every cell and is not partial', async () => {
  const { interleave, executeMatrix } = await load('../lib/phase.mjs')
  const cells = interleave({ tasks: ['T1'], arms: ['A', 'B', 'C'], repetitions: 1 })
  let inFlight = 0
  let maxInFlight = 0
  const order = []
  const result = await executeMatrix({
    cells,
    ceilingUsd: 100,
    spentUsd: 0,
    runCell: async cell => {
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      order.push(cell.arm)
      await Promise.resolve()
      inFlight -= 1
      return { spendUsd: 10 }
    }
  })
  assert.equal(result.ran, 3)
  assert.equal(result.partial, false)
  assert.equal(maxInFlight, 1, 'concurrency one')
  assert.deepEqual(order, ['A', 'B', 'C'])
})

test('spend already at the ceiling starts no run and marks the phase partial', async () => {
  const { interleave, executeMatrix } = await load('../lib/phase.mjs')
  const cells = interleave({ tasks: ['T1'], arms: ['A', 'B'], repetitions: 1 })
  let called = 0
  const result = await executeMatrix({
    cells,
    ceilingUsd: 400,
    spentUsd: 400,
    runCell: async () => {
      called += 1
      return { spendUsd: 1 }
    }
  })
  assert.equal(called, 0)
  assert.equal(result.partial, true)
  assert.equal(result.header, 'partial: ceiling reached after 0 of 2 runs')
})

// --- ledger -----------------------------------------------------------------

const row = (over = {}) => ({
  phase: 'phase-test',
  task: 'T1',
  arm: 'A',
  rep: 1,
  status: 'ok',
  reason: null,
  recipeHash: 'h-a',
  ...over
})

test('RUN_STATUS is the one status vocabulary: statuses, reason prefixes, scored flag, precedence', async () => {
  const { RUN_STATUS } = await load('../lib/ledger.mjs')
  const sorted = list => [...list].sort()
  assert.deepEqual(sorted(Object.keys(RUN_STATUS.statuses)), [
    'capped', 'contaminated', 'harness_failure', 'ok', 'stalled'
  ])
  assert.deepEqual(sorted(RUN_STATUS.statuses.ok.prefixes), [])
  assert.deepEqual(sorted(RUN_STATUS.statuses.capped.prefixes), ['cap'])
  assert.deepEqual(sorted(RUN_STATUS.statuses.stalled.prefixes), ['discover', 'gate', 'repeat', 'shell'])
  assert.deepEqual(
    sorted(RUN_STATUS.statuses.harness_failure.prefixes),
    ['fired', 'permission', 'pin', 'setup', 'spawn', 'subtype']
  )
  assert.deepEqual(sorted(RUN_STATUS.statuses.contaminated.prefixes), ['leakage'])
  assert.deepEqual(
    Object.entries(RUN_STATUS.statuses).filter(([, v]) => v.scored).map(([k]) => k),
    ['ok'],
    'only ok runs are scored'
  )
  assert.deepEqual(RUN_STATUS.precedence, ['contaminated', 'harness_failure', 'capped', 'stalled', 'ok'])
})

test('classifyStep: a denial by Claude Code\'s own safety check leaves the run ok; any other denial under bypass is a harness failure', async () => {
  const { classifyStep, denialOf, safetyCheckDenials } = await load('../lib/claude-p.mjs')
  const base = { init: { model: 'claude-opus-5-5' }, permissionMode: 'bypassPermissions', exitCode: 0 }
  // The event as 2.1.337 streamed it in open-tasks-pilot, griddle-7.
  const safety = denialOf({
    type: 'system',
    subtype: 'permission_denied',
    tool_name: 'Bash',
    tool_use_id: 'toolu_a',
    decision_reason_type: 'safetyCheck',
    decision_reason: 'Dangerous rm operation on statically-unresolvable target: command substitution output'
  })
  assert.deepEqual(safety, { toolUseId: 'toolu_a', tool: 'Bash', reasonType: 'safetyCheck', reason: 'Dangerous rm operation on statically-unresolvable target: command substitution output' })
  const rule = denialOf({ type: 'system', subtype: 'permission_denied', tool_name: 'Bash', tool_use_id: 'toolu_b', decision_reason_type: 'rule' })
  const result = denials => ({ subtype: 'success', is_error: false, permission_denials: denials.map(id => ({ tool_name: 'Bash', tool_use_id: id, tool_input: {} })) })

  assert.deepEqual(classifyStep({ outcome: { ...base, result: result(['toolu_a']), deniedBy: [safety] }, stepNumber: 1 }), { status: 'ok', reason: null })
  assert.equal(safetyCheckDenials(result(['toolu_a', 'toolu_b']), [safety, rule]), 1)
  assert.deepEqual(classifyStep({ outcome: { ...base, result: result(['toolu_a', 'toolu_b']), deniedBy: [safety, rule] }, stepNumber: 2 }), {
    status: 'harness_failure',
    reason: 'permission: 1 denials at step 2'
  })
  // Without the stream event the denial's cause is unknown, and it still excludes the run.
  assert.deepEqual(classifyStep({ outcome: { ...base, result: result(['toolu_a']) }, stepNumber: 3 }), { status: 'harness_failure', reason: 'permission: 1 denials at step 3' })
  // A safety-check event for another tool call excuses nothing.
  assert.deepEqual(classifyStep({ outcome: { ...base, result: result(['toolu_c']), deniedBy: [safety] }, stepNumber: 4 }), { status: 'harness_failure', reason: 'permission: 1 denials at step 4' })
})

test('classifyStep: a success result that carries is_error is a subtype harness failure, with the api status when given', async () => {
  const { classifyStep } = await load('../lib/claude-p.mjs')
  const base = { init: { model: 'claude-opus-5-5' }, permissionMode: 'bypassPermissions', exitCode: 0 }
  const ok = classifyStep({ outcome: { ...base, result: { subtype: 'success', is_error: false, permission_denials: [] } }, stepNumber: 1 })
  assert.deepEqual(ok, { status: 'ok', reason: null })
  const bare = classifyStep({ outcome: { ...base, result: { subtype: 'success', is_error: true, result: 'Invalid API key' } }, stepNumber: 2 })
  assert.deepEqual(bare, { status: 'harness_failure', reason: 'subtype: success with is_error at step 2' })
  const withStatus = classifyStep({
    outcome: { ...base, result: { subtype: 'success', is_error: true, api_error_status: 400, result: 'API Error: 400 messages: at least one message is required' } },
    stepNumber: 3
  })
  assert.deepEqual(withStatus, { status: 'harness_failure', reason: 'subtype: success with is_error at step 3 (api_error_status 400)' })
  // a cap subtype still wins over is_error, which the CLI sets on every error subtype
  const capped = classifyStep({ outcome: { ...base, result: { subtype: 'error_max_turns', is_error: true } }, stepNumber: 4 })
  assert.equal(capped.status, 'capped')
})

test('classifyShellStep: each outcome of a finished shell step, in the order the driver judges them', async () => {
  const { classifyShellStep } = await load('../lib/claude-p.mjs')
  const { assertOutcome } = await load('../lib/ledger.mjs')
  const clean = { overBudget: false, timedOut: false, spawnError: null, exitCode: 0, signal: null }
  const classify = (outcome, stepNumber = 3) => classifyShellStep({ outcome: { ...clean, ...outcome }, stepNumber })
  assert.deepEqual(classify({}), { status: 'ok', reason: null })
  assert.deepEqual(classify({ overBudget: true, exitCode: null, signal: 'SIGKILL' }), { status: 'capped', reason: 'cap: shell budget at step 3' })
  assert.deepEqual(classify({ timedOut: true, exitCode: null, signal: 'SIGKILL' }, 2), { status: 'capped', reason: 'cap: wall-clock at step 2' })
  assert.deepEqual(classify({ spawnError: 'ENOENT' }), { status: 'harness_failure', reason: 'spawn: the shell step could not start: ENOENT' })
  assert.deepEqual(classify({ exitCode: 2 }), { status: 'stalled', reason: 'shell: exit 2 at step 3' })
  assert.deepEqual(classify({ exitCode: null, signal: 'SIGTERM' }), { status: 'stalled', reason: 'shell: exit SIGTERM at step 3' })
  // over budget wins over a timeout, a timeout over a spawn error, a spawn error over an exit code
  assert.equal(classify({ overBudget: true, timedOut: true, exitCode: 1 }).reason, 'cap: shell budget at step 3')
  assert.equal(classify({ timedOut: true, spawnError: 'x', exitCode: 1 }).reason, 'cap: wall-clock at step 3')
  assert.equal(classify({ spawnError: 'x', exitCode: 1 }).status, 'harness_failure')
  for (const outcome of [classify({}), classify({ overBudget: true }), classify({ spawnError: 'x' }), classify({ exitCode: 1 })]) assertOutcome(outcome)
})

test('classifyStep: a context-window or output-length error is the arm\'s own cap, "cap: context", and counts as capped', async () => {
  const { classifyStep } = await load('../lib/claude-p.mjs')
  const { assertOutcome } = await load('../lib/ledger.mjs')
  const base = { init: { model: 'claude-opus-5-5' }, permissionMode: 'bypassPermissions', exitCode: 1 }
  const classify = (result, stepNumber = 1) => classifyStep({ outcome: { ...base, result: { subtype: 'success', is_error: true, ...result } }, stepNumber })
  const context = classify({ result: 'Context limit reached · /compact or /clear to continue' })
  assert.deepEqual(context, { status: 'capped', reason: 'cap: context at step 1' })
  assertOutcome(context)
  assert.deepEqual(classify({ api_error_status: 400, result: 'Prompt is too long' }, 2), { status: 'capped', reason: 'cap: context at step 2' })
  for (const text of [
    'prompt is too long: 212000 tokens > 200000 maximum',
    "API Error: Claude's response exceeded the 32000 output token maximum. To configure this behavior, set the CLAUDE_CODE_MAX_OUTPUT_TOKENS environment variable.",
    'API Error: 400 input length and `max_tokens` exceed context limit: 190000 + 32000 > 200000',
    'The conversation no longer fits the context window'
  ]) {
    assert.deepEqual(classify({ result: text }, 3), { status: 'capped', reason: 'cap: context at step 3' }, text)
  }
  // without is_error the same words are the model's own prose
  assert.deepEqual(classifyStep({ outcome: { ...base, result: { subtype: 'success', is_error: false, result: 'The prompt is too long to read aloud.', permission_denials: [] } }, stepNumber: 1 }), { status: 'ok', reason: null })
})

test('isUsageLimit: a 429 or the limit wording on an is_error result, nothing else', async () => {
  const { isUsageLimit } = await load('../lib/claude-p.mjs')
  assert.equal(isUsageLimit({ subtype: 'success', is_error: true, api_error_status: 429, result: '' }), true)
  assert.equal(isUsageLimit({ subtype: 'success', is_error: true, result: 'Claude AI usage limit reached|1767225600' }), true)
  assert.equal(isUsageLimit({ subtype: 'success', is_error: true, result: "You've hit your limit · resets 3pm" }), true)
  // every limit wording the pinned CLI carries, with no api_error_status to lean on
  for (const text of [
    'Usage limit reached · resets 3pm',
    'Fast mode disabled · usage credit limit reached',
    'spend limit reached · resets Jan 1',
    'Fable limit reached · resets 3pm',
    "You've hit your usage limit · resets 3pm",
    "You've hit your session limit · resets 3pm",
    "You've hit your monthly spend limit · /usage-credits to raise it",
    '5-hour limit reached · resets 3pm',
    'weekly limit reached · resets Monday',
    'Opus limit reached · resets Monday',
    'API Error: Rate limit reached'
  ]) {
    assert.equal(isUsageLimit({ subtype: 'success', is_error: true, result: text }), true, text)
  }
  // the CLI's other "limit reached" messages are no usage limit: the arm's failure or a harness one
  for (const text of [
    'Context limit reached · /compact or /clear to continue',
    'Concurrent subagent limit reached',
    'recursion limit reached',
    'Budget limit reached',
    'Subagent nesting limit reached (depth 3)',
    'Prompt is too long'
  ]) {
    assert.equal(isUsageLimit({ subtype: 'success', is_error: true, result: text }), false, text)
  }
  assert.equal(isUsageLimit({ subtype: 'success', is_error: true, api_error_status: 401, result: 'Invalid API key' }), false)
  // the wording alone, on a result that is not an error, is the model's own text
  assert.equal(isUsageLimit({ subtype: 'success', is_error: false, result: 'I hit your limit of 3 retries' }), false)
  assert.equal(isUsageLimit(null), false)
})

// The messages of Claude Code 2.1.354 for a connection that was never made; they come without an api_error_status.
const NO_CONNECTIONS = [
  'API Error: Connection refused — a firewall or proxy may be blocking it (ECONNREFUSED)',
  "API Error: Can't reach the API server — check your internet or DNS (ENOTFOUND)",
  'API Error: No internet route — check your connection or VPN (EHOSTUNREACH)',
  "API Error: Couldn't connect through your proxy (ERR_PROXY_TUNNEL) — the proxy refused the tunnel: check its credentials and that it allows this host",
  'Request timed out. Check your internet connection and proxy settings',
  'API Error: Unable to connect to API: SSL certificate has expired',
  'API Error: Unable to connect to API: Self-signed certificate detected (SELF_SIGNED_CERT_IN_CHAIN).'
]

test('apiStop: a 401, a revoked token, a status of 500 and above, a usage limit, or the CLI\'s wording where there is no status', async () => {
  const { apiStop } = await load('../lib/claude-p.mjs')
  const stop = (status, text) => apiStop({ subtype: 'success', is_error: true, api_error_status: status, result: text })
  for (const [status, kind] of [[401, 'refused token'], [500, 'server error'], [502, 'server error'], [503, 'server error'], [529, 'server error'], [429, 'usage limit']]) {
    assert.equal(stop(status, 'API Error'), kind, String(status))
    assert.equal(apiStop({ subtype: 'success', is_error: true, api_error_status: status }), kind, `${status} without a text`)
  }
  assert.equal(stop(null, 'Claude AI usage limit reached|1767225600'), 'usage limit')
  for (const text of NO_CONNECTIONS) {
    assert.equal(stop(null, text), 'no connection', text)
    assert.equal(stop(undefined, text), 'no connection', text)
  }
  for (const text of [
    'API Error: 500 Internal server error. This is a server-side issue, usually temporary — try again in a moment.',
    'API Error: 502 Bad Gateway',
    'API Error: Repeated 529 Overloaded errors. The API is at capacity — this is usually temporary.'
  ]) {
    assert.equal(stop(null, text), 'server error', text)
  }
  const revoked = 'Failed to authenticate: OAuth token revoked. Set CLAUDE_CODE_OAUTH_TOKEN to a new token from `claude setup-token`, or unset it and run `claude auth login`.'
  for (const [status, text] of [
    [null, 'Failed to authenticate. API Error: 401 OAuth access token has expired'],
    [null, 'Please run /login · API Error: 401 Invalid authentication credentials'],
    [null, revoked],
    [403, revoked]
  ]) {
    assert.equal(stop(status, text), 'refused token', text)
  }
})

test('apiStop: what a run can cause by itself stops no phase, or its cell would stop it at every start', async () => {
  const { apiStop } = await load('../lib/claude-p.mjs')
  const stop = (status, text) => apiStop({ subtype: 'success', is_error: true, api_error_status: status, result: text })
  for (const [status, text] of [
    // a 403 is about what was asked for, and the CLI only guesses at the network
    [403, 'Failed to authenticate. API Error: 403 Your API key does not have permission to use the specified resource'],
    [403, "API Error: Request blocked before it reached Anthropic's API (HTTP 403) · the network this request came from isn't allowed: usually an unsupported region, or a VPN, proxy or hosting network"],
    // an answer that takes too long takes too long again
    [504, 'API Error: 504 The request timed out while processing'],
    [524, 'API Error: 524'],
    [500, 'API Error: 500 Request timed out'],
    [null, 'Request timed out. If the API is slow to answer, or a proxy or gateway holds responses, set API_TIMEOUT_MS above 1.'],
    [null, 'Request timed out'],
    [null, 'API Error: No response from API (waited 3m, then 10m on the retry).'],
    [null, 'API Error: The response stopped arriving. The response above may be incomplete.'],
    [null, 'API Error: The response stalled before a response was produced. Try again.'],
    [null, 'API Error: Stream idle timeout - no chunks received'],
    // the request was sent, and nothing says why the connection ended
    [null, 'API Error: Connection to the API was lost (ECONNRESET). A VPN, firewall, or security software can cause this.'],
    [null, 'API Error: Connection lost mid-response. The response above may be incomplete.'],
    [null, 'API Error: Server error mid-response. The response above may be incomplete.'],
    [null, 'API Error: Unable to connect to API (EPROTO)'],
    [400, 'API Error: 400 messages: at least one message is required'],
    [413, 'Request too large (max 32MB).'],
    [null, 'Context limit reached · /compact or /clear to continue'],
    [null, 'Prompt is too long'],
    [null, 'API Error: Output blocked by content filtering policy']
  ]) {
    assert.equal(stop(status, text), null, text)
    // a transcript has the text alone
    assert.equal(stop(null, text), null, `${text} (without its status)`)
  }
  for (const status of [400, 403, 404, 413, 504]) assert.equal(stop(status, NO_CONNECTIONS[0]), null, `a status of ${status} decides, whatever the text says`)
})

test('apiStop: the arm\'s own words, a command it ran and an error it does not know are none', async () => {
  const { apiStop } = await load('../lib/claude-p.mjs')
  const stop = text => apiStop({ subtype: 'success', is_error: true, api_error_status: null, result: text })
  for (const text of [
    'something the driver does not know',
    '',
    'npm error code ECONNREFUSED: connect ECONNREFUSED 127.0.0.1:4873',
    'Connection refused by the test server, so I could not finish.',
    'The deploy failed with API Error: Connection refused — a firewall or proxy may be blocking it (ECONNREFUSED)',
    'The upstream answered API Error: 529 and my retry loop gave up.',
    'I failed to authenticate. API Error: 401 came back from the service I built.'
  ]) {
    assert.equal(stop(text), null, text)
  }
  // on a result that is not an error, the wording is the model's own text
  assert.equal(apiStop({ subtype: 'success', is_error: false, result: NO_CONNECTIONS[0] }), null)
  assert.equal(apiStop({ subtype: 'error_max_budget_usd', is_error: true }), null)
  assert.equal(apiStop(null), null)
})

test('transcriptApiStop: only a <synthetic> message that ends a transcript written since the step began, a usage limit first', async () => {
  const { transcriptApiStop } = await load('../lib/claude-p.mjs')
  const { utimesSync } = await import('node:fs')
  const cfg = mkdtempSync(join(tmpdir(), 'chrono-stop-'))
  const dir = join(cfg, 'projects', '-work')
  mkdirSync(dir, { recursive: true })
  const line = (model, text) => JSON.stringify({ type: 'assistant', message: { role: 'assistant', model, content: [{ type: 'text', text }] } })
  const synthetic = text => line('<synthetic>', text)
  const real = text => line('claude-opus-5-6', text)
  const write = (name, ...lines) => writeFileSync(join(dir, name), lines.join('\n') + '\n')
  const sinceMs = Date.now() - 60_000
  const read = () => transcriptApiStop({ cfgDir: cfg, sinceMs })
  try {
    assert.equal(read(), null, 'no transcripts')
    write('a-retried.jsonl', synthetic(NO_CONNECTIONS[0]), real('Done after the retry.'))
    write('b-prose.jsonl', real('API Error: 529 is what the service I tested answers.'))
    write('c-refused.jsonl', synthetic('API Error: 400 messages: at least one message is required'))
    write('d-context.jsonl', synthetic('Prompt is too long'))
    write('d-slow.jsonl', synthetic('Request timed out. If the API is slow to answer, set API_TIMEOUT_MS above 600000.'))
    write('e-command.jsonl', real('Installing.'), JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: NO_CONNECTIONS[0] }] } }))
    write('f-old.jsonl', synthetic(NO_CONNECTIONS[0]))
    const past = new Date(sinceMs - 3_600_000)
    utimesSync(join(dir, 'f-old.jsonl'), past, past)
    assert.equal(read(), null, 'an error the session went past, the model\'s prose, a 400, a context error, a timeout, a command\'s output and an older step are none')

    write('g-ended.jsonl', real('Working.'), synthetic(NO_CONNECTIONS[0]))
    assert.deepEqual(read(), { kind: 'no connection', file: join(dir, 'g-ended.jsonl'), text: NO_CONNECTIONS[0] })
    write('g-ended.jsonl', real('Working.'), synthetic('Failed to authenticate. API Error: 401 OAuth access token has expired'))
    assert.equal(read().kind, 'refused token')
    write('g-ended.jsonl', real('Working.'), synthetic('API Error: 500 Internal server error.'))
    assert.equal(read().kind, 'server error')
    write('h-limit.jsonl', synthetic("You've hit your session limit · resets 3pm"))
    assert.deepEqual(read(), { kind: 'usage limit', file: join(dir, 'h-limit.jsonl'), text: "You've hit your session limit · resets 3pm" })
  } finally {
    rmSync(cfg, { recursive: true, force: true })
  }
})

test('transcriptUsageLimit: only a <synthetic> limit message that ends a transcript written since the step began', async () => {
  const { transcriptUsageLimit } = await load('../lib/claude-p.mjs')
  const { utimesSync } = await import('node:fs')
  const cfg = mkdtempSync(join(tmpdir(), 'chrono-limit-'))
  const dir = join(cfg, 'projects', '-work')
  mkdirSync(join(dir, 'subagents'), { recursive: true })
  const zero = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
  // the line the real CLI writes for an API error: <synthetic>, zero usage, isApiErrorMessage
  const synthetic = (id, text) =>
    JSON.stringify({ type: 'assistant', isApiErrorMessage: true, message: { id, role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text }], usage: zero } })
  const real = (id, text) =>
    JSON.stringify({ type: 'assistant', message: { id, role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text }], usage: { ...zero, input_tokens: 10 } } })
  const write = (name, lines) => writeFileSync(join(dir, name), lines.join('\n') + '\n')
  const sinceMs = Date.now() - 60_000
  try {
    assert.equal(transcriptUsageLimit({ cfgDir: cfg, sinceMs }), null, 'no transcripts')
    write('retried.jsonl', [synthetic('a1', 'API Error: Rate limit reached'), real('a2', 'Done after the retry.')])
    write('prose.jsonl', [real('b1', "I hit your limit of three retries, so the usage limit reached message is mine")])
    write('context.jsonl', [synthetic('c1', 'Context limit reached · /compact or /clear to continue')])
    write('user-last.jsonl', [real('d1', 'Working.'), JSON.stringify({ type: 'user', message: { role: 'user', content: 'Claude AI usage limit reached' } })])
    assert.equal(transcriptUsageLimit({ cfgDir: cfg, sinceMs }), null, 'a retried limit, the model\'s prose, a context error and a user turn are no usage limit')

    write('old.jsonl', [synthetic('e1', 'Claude AI usage limit reached|1767225600')])
    const past = new Date(sinceMs - 3_600_000)
    utimesSync(join(dir, 'old.jsonl'), past, past)
    assert.equal(transcriptUsageLimit({ cfgDir: cfg, sinceMs }), null, 'a transcript older than the step is not the step\'s')
    assert.equal(transcriptUsageLimit({ cfgDir: cfg })?.text, 'Claude AI usage limit reached|1767225600', 'with no sinceMs it counts')

    writeFileSync(join(dir, 'subagents', 'agent-1.jsonl'), [real('f1', 'Looking.'), synthetic('f2', "You've hit your session limit · resets 3pm")].join('\n') + '\n')
    const hit = transcriptUsageLimit({ cfgDir: cfg, sinceMs })
    assert.deepEqual(hit, { file: join(dir, 'subagents', 'agent-1.jsonl'), text: "You've hit your session limit · resets 3pm" })
  } finally {
    rmSync(cfg, { recursive: true, force: true })
  }
})

test('a reason prefix is the text before the first colon', async () => {
  const { reasonPrefix } = await load('../lib/ledger.mjs')
  assert.equal(reasonPrefix('gate: limit 3 at step 2'), 'gate')
  assert.equal(reasonPrefix('shell: exit 2 at step 1'), 'shell')
  assert.equal(reasonPrefix('pin: model mismatch: expected a, got b'), 'pin')
  assert.equal(reasonPrefix(null), null)
})

test('an outcome whose reason prefix is outside its status list is rejected', async () => {
  const { assertOutcome } = await load('../lib/ledger.mjs')
  const good = [
    ['ok', null],
    ['capped', 'cap: error_max_budget_usd at step 1'],
    ['stalled', 'gate: limit 3 at step 2'],
    ['stalled', 'repeat: docs/*.md unmet after 3'],
    ['stalled', 'discover: {planFile} matched 0'],
    ['stalled', 'shell: exit 2 at step 3'],
    ['harness_failure', 'setup: exit 1'],
    ['harness_failure', 'spawn: exited before first event'],
    ['harness_failure', 'subtype: error_during_execution at step 1'],
    ['harness_failure', 'pin: model mismatch: expected a, got b'],
    ['harness_failure', 'fired: arm did not fire: superpowers missing'],
    ['harness_failure', 'permission: 2 denials at step 1'],
    ['contaminated', 'leakage: Read of /home/dev/kettle/src/a.mjs']
  ]
  for (const [status, reason] of good) assertOutcome({ status, reason })

  const bad = [
    ['capped', 'gate: limit 3 at step 2'],
    ['stalled', 'cap: wall-clock at step 1'],
    ['harness_failure', 'leakage: Read of x'],
    ['contaminated', 'fired: arm did not fire'],
    ['capped', 'because I said so'],
    ['capped', null],
    ['ok', 'cap: nope'],
    ['mystery', null]
  ]
  for (const [status, reason] of bad) {
    assert.throws(() => assertOutcome({ status, reason }), `${status} / ${reason} must be rejected`)
  }
})

test('when several statuses apply the first in precedence wins', async () => {
  const { resolveStatus, isScored } = await load('../lib/ledger.mjs')
  const o = (status, reason) => ({ status, reason })
  assert.deepEqual(resolveStatus([]), { status: 'ok', reason: null })
  assert.equal(resolveStatus([o('ok', null), o('stalled', 'gate: limit 3 at step 1')]).status, 'stalled')
  assert.equal(resolveStatus([o('stalled', 'gate: limit 3 at step 1'), o('capped', 'cap: wall-clock at step 2')]).status, 'capped')
  assert.equal(resolveStatus([o('capped', 'cap: wall-clock at step 2'), o('harness_failure', 'permission: 1 denials at step 1')]).status, 'harness_failure')
  const all = resolveStatus([
    o('capped', 'cap: wall-clock at step 2'),
    o('contaminated', 'leakage: Read of /x'),
    o('harness_failure', 'fired: arm did not fire'),
    o('stalled', 'gate: limit 3 at step 1')
  ])
  assert.equal(all.status, 'contaminated')
  assert.equal(all.reason, 'leakage: Read of /x')
  assert.equal(isScored('ok'), true)
  for (const status of ['capped', 'stalled', 'harness_failure', 'contaminated']) assert.equal(isScored(status), false)
})

test('the ledger appends one JSON row per line and never rewrites earlier rows', async () => {
  const { appendRow, readRows } = await load('../lib/ledger.mjs')
  const dir = tmp('ledger')
  try {
    const file = join(dir, 'results', 'runs.jsonl')
    assert.deepEqual(readRows(file), [], 'a missing ledger reads as no rows')

    appendRow(file, row({ arm: 'A' }))
    const afterFirst = readFileSync(file, 'utf8')
    appendRow(file, row({ arm: 'B', rep: 2, status: 'capped', reason: 'cap: error_max_turns at step 1' }))
    const afterSecond = readFileSync(file, 'utf8')

    assert.ok(afterSecond.startsWith(afterFirst), 'earlier rows are untouched')
    assert.equal(afterSecond.trimEnd().split('\n').length, 2)
    const rows = readRows(file)
    assert.deepEqual(rows.map(r => r.arm), ['A', 'B'])
    assert.equal(rows[1].reason, 'cap: error_max_turns at step 1')
  } finally {
    cleanup(dir)
  }
})

test('the ledger refuses a row whose reason prefix is outside its status list and writes nothing', async () => {
  const { appendRow } = await load('../lib/ledger.mjs')
  const dir = tmp('ledger-bad')
  try {
    const file = join(dir, 'runs.jsonl')
    assert.throws(() => appendRow(file, row({ status: 'capped', reason: 'gate: limit 3 at step 1' })))
    assert.ok(!existsSync(file) || readFileSync(file, 'utf8') === '')
  } finally {
    cleanup(dir)
  }
})

test('resume skips every cell with a row, whatever its status, including a cap before any edit', async () => {
  const { interleave } = await load('../lib/phase.mjs')
  const { pendingCells } = await load('../lib/ledger.mjs')
  const cells = interleave({ tasks: ['T1'], arms: ['A', 'B', 'C'], repetitions: 2 })
  // T1/A/1 ok, T1/B/1 capped on error_max_turns before any file changed,
  // T1/C/1 a setup failure. T1/B/2 has no row: the driver was interrupted there.
  const rows = [
    row({ arm: 'A', rep: 1 }),
    row({ arm: 'B', rep: 1, status: 'capped', reason: 'cap: error_max_turns at step 1' }),
    row({ arm: 'C', rep: 1, status: 'harness_failure', reason: 'setup: exit 1' }),
    row({ phase: 'another-phase', arm: 'B', rep: 2 })
  ]
  const pending = pendingCells(cells, rows, 'phase-test')
  assert.deepEqual(labels(pending), ['T1/B/2', 'T1/C/2', 'T1/A/2'])
})

test('a cell with no row is rerun in a new run directory and a directory is never reused', async () => {
  const { allocateRunDir } = await load('../lib/workdir.mjs')
  const runsDir = tmp('runs')
  try {
    const first = await allocateRunDir({ runsDir, stamp: '20261022-100000', task: 'T1', arm: 'A', rep: 2 })
    assert.equal(first, join(runsDir, '20261022-100000', 'T1', 'A', '2'))
    assert.ok(statSync(first).isDirectory())
    // The interrupted attempt left its directory behind. The resumed driver has a new stamp.
    const rerun = await allocateRunDir({ runsDir, stamp: '20261022-130000', task: 'T1', arm: 'A', rep: 2 })
    assert.notEqual(rerun, first)
    assert.ok(statSync(first).isDirectory(), 'the interrupted directory is left alone')
    await rejects(() => allocateRunDir({ runsDir, stamp: '20261022-130000', task: 'T1', arm: 'A', rep: 2 }), /exist/i)
  } finally {
    cleanup(runsDir)
  }
})

// --- recipe freeze ----------------------------------------------------------

test('the recipe hash covers arm.json, setup.sh and CLAUDE.append.md and nothing else', async () => {
  const { recipeHash } = await load('../lib/catalog.mjs')
  const dir = tmp('arm')
  try {
    put(dir, 'arm.json', '{"name":"demo"}\n')
    put(dir, 'setup.sh', '#!/bin/sh\nexit 0\n', 0o755)
    put(dir, 'CLAUDE.append.md', 'autonomy\n')
    put(dir, 'NOTES.md', 'notes\n')
    const base = await recipeHash(dir)
    assert.match(base, /^[0-9a-f]{64}$/)
    assert.equal(await recipeHash(dir), base, 'stable')

    put(dir, 'NOTES.md', 'edited notes\n')
    assert.equal(await recipeHash(dir), base, 'NOTES.md is not part of the recipe')

    for (const [file, body] of [
      ['arm.json', '{"name":"demo","x":1}\n'],
      ['setup.sh', '#!/bin/sh\nexit 1\n'],
      ['CLAUDE.append.md', 'autonomy, edited\n']
    ]) {
      const original = readFileSync(join(dir, file), 'utf8')
      writeFileSync(join(dir, file), body)
      assert.notEqual(await recipeHash(dir), base, `${file} must change the hash`)
      writeFileSync(join(dir, file), original)
    }
    assert.equal(await recipeHash(dir), base)
  } finally {
    cleanup(dir)
  }
})

test('a changed arm recipe is refused new rows in a phase that already has rows for it', async () => {
  const { assertRecipeFrozen } = await load('../lib/ledger.mjs')
  const rows = [row({ arm: 'vibe', recipeHash: 'h1' }), row({ arm: 'plan-mode', recipeHash: 'p1' })]

  await assertRecipeFrozen({ rows, phase: 'phase-test', arm: 'vibe', hash: 'h1' })
  await rejects(
    () => assertRecipeFrozen({ rows, phase: 'phase-test', arm: 'vibe', hash: 'h2' }),
    err => /vibe/.test(err.message) && /new phase id/i.test(err.message)
  )
  // Another phase id, another arm, or an arm with no rows yet are all unaffected.
  await assertRecipeFrozen({ rows, phase: 'phase-next', arm: 'vibe', hash: 'h2' })
  await assertRecipeFrozen({ rows, phase: 'phase-test', arm: 'plan-mode', hash: 'p1' })
  await assertRecipeFrozen({ rows, phase: 'phase-test', arm: 'superpowers', hash: 'anything' })
  await assertRecipeFrozen({ rows: [], phase: 'phase-test', arm: 'vibe', hash: 'h2' })
})

// --- template substitution and discovery ------------------------------------

test('built-in tokens are substituted in one pass', async () => {
  const { substitute } = await load('../lib/catalog.mjs')
  assert.equal(
    substitute('Do {brief} for {task} in {cfg}', { brief: 'the thing', task: 'T3', cfg: '/tmp/cfg' }),
    'Do the thing for T3 in /tmp/cfg'
  )
  // A substituted value that itself looks like a token is not substituted again.
  assert.equal(substitute('{brief}', { brief: 'use {task}', task: 'T1' }), 'use {task}')
  await rejects(() => substitute('x {ghost}', { brief: 'b' }), /ghost/)
})

test('an undeclared token in a template fails catalog validation', async () => {
  const { validateArm } = await load('../lib/catalog.mjs')
  const arm = discover => ({
    name: 'demo',
    source: null,
    discover,
    evidence: [],
    steps: [
      { kind: 'claude', prompt: 'Do {brief}', resume: 'none' },
      { kind: 'claude', prompt: 'Now read {ghost}', resume: 'last' }
    ]
  })
  const undeclared = validateArm(arm({}), { name: 'demo' })
  assert.ok(undeclared.some(e => e.includes('{ghost}')), JSON.stringify(undeclared))
  assert.ok(!undeclared.some(e => e.includes('{brief}')), 'built-in tokens need no declaration')

  const declared = validateArm(arm({ ghost: { glob: 'docs/*.md' } }), { name: 'demo' })
  assert.ok(!declared.some(e => e.includes('{ghost}')))
})

test('a declared token resolves to exactly one new path in the work tree', async () => {
  const { discoverToken } = await load('../lib/catalog.mjs')
  const work = tmp('work')
  const cfg = tmp('cfg')
  try {
    put(work, 'docs/superpowers/plans/2026-10-22-plan.md')
    put(work, 'docs/superpowers/plans/old.md')
    const baseTree = new Set(['docs', 'docs/superpowers', 'docs/superpowers/plans', 'docs/superpowers/plans/old.md'])
    const found = await discoverToken({
      name: 'planFile',
      spec: { glob: 'docs/superpowers/plans/*.md' },
      workDir: work,
      cfgDir: cfg,
      baseTree
    })
    assert.equal(found.ok, true)
    assert.equal(found.value, 'docs/superpowers/plans/2026-10-22-plan.md')
  } finally {
    cleanup(work, cfg)
  }
})

test('a token marked lastSegment substitutes the last segment of the new directory', async () => {
  const { discoverToken } = await load('../lib/catalog.mjs')
  const work = tmp('work')
  const cfg = tmp('cfg')
  try {
    put(work, 'openspec/changes/existing/proposal.md')
    put(work, 'openspec/changes/add-sold-out/proposal.md')
    put(work, 'openspec/changes/add-sold-out/tasks.md')
    const baseTree = new Set(['openspec', 'openspec/changes', 'openspec/changes/existing', 'openspec/changes/existing/proposal.md'])
    const found = await discoverToken({
      name: 'change',
      spec: { glob: 'openspec/changes/*', lastSegment: true },
      workDir: work,
      cfgDir: cfg,
      baseTree
    })
    assert.equal(found.ok, true)
    assert.equal(found.value, 'add-sold-out')
  } finally {
    cleanup(work, cfg)
  }
})

test('an excluded path is never a candidate: the archive folder beside one new change leaves one match', async () => {
  const { discoverToken, validateArm } = await load('../lib/catalog.mjs')
  const work = tmp('work')
  const cfg = tmp('cfg')
  try {
    put(work, 'openspec/changes/add-shared-sold-out-list/proposal.md')
    put(work, 'openspec/changes/archive/.keep')
    const baseTree = new Set()
    const spec = { glob: 'openspec/changes/*', lastSegment: true }
    const without = await discoverToken({ name: 'change', spec, workDir: work, cfgDir: cfg, baseTree })
    assert.equal(without.ok, false)
    assert.match(without.reason, /matched 2/)
    const found = await discoverToken({ name: 'change', spec: { ...spec, exclude: ['openspec/changes/archive'] }, workDir: work, cfgDir: cfg, baseTree })
    assert.equal(found.ok, true)
    assert.equal(found.value, 'add-shared-sold-out-list')
    const bad = validateArm({ name: 'demo', discover: { change: { glob: 'x/*', exclude: 'x/archive' } } }, { name: 'demo' })
    assert.ok(bad.some(e => e.includes('exclude must be a list of globs')), bad.join('; '))
  } finally {
    cleanup(work, cfg)
  }
})

test('the interlock arm excludes OpenSpec\'s archive folder from {change}', () => {
  const arm = JSON.parse(readFileSync(new URL('../arms/interlock/arm.json', import.meta.url), 'utf8'))
  assert.deepEqual(arm.discover.change.exclude, ['openspec/changes/archive'])
})

test('a {cfg}/ glob is matched against the config directory', async () => {
  const { discoverToken } = await load('../lib/catalog.mjs')
  const work = tmp('work')
  const cfg = tmp('cfg')
  try {
    put(cfg, 'plans/quiet-otter.md')
    const found = await discoverToken({
      name: 'planFile',
      spec: { glob: '{cfg}/plans/*.md' },
      workDir: work,
      cfgDir: cfg,
      baseTree: new Set()
    })
    assert.equal(found.ok, true)
    assert.equal(found.value, join(cfg, 'plans', 'quiet-otter.md'))
  } finally {
    cleanup(work, cfg)
  }
})

test('zero matches stalls the run with the discover prefix', async () => {
  const { discoverToken } = await load('../lib/catalog.mjs')
  const { assertOutcome } = await load('../lib/ledger.mjs')
  const work = tmp('work')
  const cfg = tmp('cfg')
  try {
    const none = await discoverToken({
      name: 'planFile',
      spec: { glob: '{cfg}/plans/*.md' },
      workDir: work,
      cfgDir: cfg,
      baseTree: new Set()
    })
    assert.equal(none.ok, false)
    assert.equal(none.status, 'stalled')
    assert.equal(none.reason, 'discover: {planFile} matched 0')
    assert.deepEqual(none.matches, [])
    assertOutcome({ status: none.status, reason: none.reason })
  } finally {
    cleanup(work, cfg)
  }
})

test('two matches stall the run and list both paths', async () => {
  const { discoverToken } = await load('../lib/catalog.mjs')
  const work = tmp('work')
  const cfg = tmp('cfg')
  try {
    put(work, 'openspec/changes/add-a/proposal.md')
    put(work, 'openspec/changes/add-b/proposal.md')
    const two = await discoverToken({
      name: 'change',
      spec: { glob: 'openspec/changes/*', lastSegment: true },
      workDir: work,
      cfgDir: cfg,
      baseTree: new Set(['openspec', 'openspec/changes'])
    })
    assert.equal(two.ok, false)
    assert.equal(two.status, 'stalled')
    assert.equal(two.reason, 'discover: {change} matched 2')
    assert.deepEqual([...two.matches].sort(), ['openspec/changes/add-a', 'openspec/changes/add-b'])
  } finally {
    cleanup(work, cfg)
  }
})

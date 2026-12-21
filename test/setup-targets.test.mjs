// lib/setup-targets.mjs: a task's state, the clone, the task commands in their order and the oracle
// grade, over a fixture harness root with local git repositories and a bundle this file makes.
// The commands under bin/ run for real; the fixture target's snapshot builder is played by the spawn.
// Spec: guided-setup. Design: D14, D15, D23.

import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, describe, test } from 'node:test'

import { targetCheck } from '../bin/doctor.mjs'
import { alternateIdentity, oracleCacheFile, oracleCached } from '../bin/tasks.mjs'
import { StepError, childEnv } from '../lib/setup-steps.mjs'
import { cloneTarget, fetchIntoCheckout, gradeTask, harnessVariables, prepareTasks, readTaskStates } from '../lib/setup-targets.mjs'
import { CODE_ROOT, loadTargets } from '../lib/targets.mjs'
import { git, isHarnessCall, lineOf, makeCheckout, makePartialCheckout, recordingSpawn, runHarnessCall, treeOf, writeFixtureTarget } from './fixtures/setup-world.mjs'

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'chrono-setup-targets-')))
after(() => rmSync(TMP, { recursive: true, force: true }))

const FULL = makeCheckout(join(TMP, 'full'))
const SECRET = 'sk-ant-oat01-SETUP-TARGETS-SECRET'
const ORACLE = { oracleCached, oracleCacheFile, alternateIdentity }

/** A harness root with the fixture target, its default path under a home, and the calls it records. */
function world({ checkout = FULL, variable = true, answer = () => undefined, ...target } = {}) {
  const base = mkdtempSync(join(TMP, 'w-'))
  const root = join(base, 'root')
  const home = join(base, 'home')
  const dest = join(home, 'IdeaProjects', 'fixture')
  writeFixtureTarget(root, { checkout: FULL, defaultPath: '~/IdeaProjects/fixture', ...target })
  const targets = loadTargets(root)
  const starting = { CHRONOMETER_ROOT: root, CLAUDE_CODE_OAUTH_TOKEN: SECRET, ANTHROPIC_API_KEY: SECRET, ...(variable ? { FIXTURE_REPO: checkout.repo } : {}) }
  const login = { HOME: home, USER: 'runner', TERM: 'dumb', PATH: `${dirname(process.execPath)}:${process.env.PATH}` }
  const passed = harnessVariables({ env: starting, targets })
  const checkEnv = { ...login, ...passed }
  const { spawn, calls } = recordingSpawn((call, real) => answer(call) ?? (isHarnessCall(call) ? runHarnessCall(call, real, { temp: join(base, 'temp'), defaultPath: dest }) : undefined))
  const manifests = Object.keys(target.tasks ?? { 'fx-1': 'start' }).map(id => JSON.parse(readFileSync(join(root, 'tasks', id, 'task.json'), 'utf8')))
  const context = { target: targets.fixture, root, home, checkEnv, spawn }
  const harness = { ...context, oracle: ORACLE, env: childEnv({ login, runEnv: passed }) }
  return {
    base, root, home, dest, calls, manifests,
    states: () => readTaskStates({ root, env: checkEnv, home, oracle: ORACLE, entries: [{ target: targets.fixture, manifests }] }),
    prepare: (only = manifests) => prepareTasks({ ...harness, manifests: only }),
    clone: source => cloneTarget({ ...context, manifests, source, dest, env: childEnv({ login }), targetCheck }),
    fetch: source => fetchIntoCheckout({ ...context, manifests, source, dest, env: childEnv({ login }), targetCheck }),
    grade: task => gradeTask({ task, spawn, env: harness.env })
  }
}

const failure = fn => {
  try {
    fn()
  } catch (error) {
    assert.ok(error instanceof StepError, error.stack)
    return error
  }
  return assert.fail('the step did not fail')
}

describe('A target clone is complete before it is put in place', () => {
  test('The clone stores no credential: the helper is off, -- comes before the source, the history is whole', () => {
    const w = world({ variable: false })
    w.clone(FULL.repo)
    assert.equal(w.calls.length, 1)
    const [call] = w.calls
    assert.equal(call.program, 'git')
    assert.deepEqual(call.args.slice(0, 5), ['-c', 'credential.helper=', 'clone', '--', FULL.repo])
    assert.equal(dirname(call.args[5]), dirname(w.dest), 'the new folder sits beside the default path')
    assert.ok(!lineOf(call).includes('--depth') && !lineOf(call).includes('--single-branch'))
    assert.ok(call.timeout > 0)
    for (const name of ['CHRONOMETER_ROOT', 'FIXTURE_REPO', 'CLAUDE_CODE_OAUTH_TOKEN']) assert.ok(!(name in call.env), name)
    assert.equal(git(w.dest, 'rev-parse', `${FULL.commit}^{commit}`), FULL.commit)
    assert.deepEqual(readdirSync(dirname(w.dest)), ['fixture'])
    assert.equal(statSync(w.dest).mode, statSync(dirname(w.dest)).mode, 'the mode of any new folder, not that of mkdtemp')
  })

  test('A source without the task source commit: nothing is left, the commit and the bundle route are named', () => {
    const w = world({ variable: false })
    const partial = makePartialCheckout(join(w.base, 'partial'), FULL.repo)
    const error = failure(() => w.clone(partial))
    assert.ok(error.message.includes(`the task source commit ${FULL.commit.slice(0, 7)} is missing`), error.message)
    assert.match(error.message, /git bundle create <file> --all/)
    assert.equal(existsSync(w.dest), false)
    assert.deepEqual(readdirSync(dirname(w.dest)), [])
  })

  test('An existing checkout is left alone: no command runs', () => {
    const w = world({ variable: false })
    makePartialCheckout(w.dest, FULL.repo)
    const before = treeOf(w.dest)
    assert.match(failure(() => w.clone(FULL.repo)).message, /never written to/)
    assert.equal(w.calls.length, 0)
    assert.deepEqual(treeOf(w.dest), before)
  })

  test('A bundle file made with every branch and tag is cloned into the default path', () => {
    const w = world({ variable: false })
    const bundle = join(w.base, 'fixture.bundle')
    git(FULL.repo, 'bundle', 'create', '-q', bundle, '--all')
    w.clone(bundle)
    assert.equal(git(w.dest, 'rev-parse', 'start^{commit}'), FULL.base)
    assert.equal(git(w.dest, 'rev-parse', `${FULL.commit}^{commit}`), FULL.commit)
  })

  test('a source git cannot read fails the step and leaves nothing', () => {
    const w = world({ variable: false })
    const error = failure(() => w.clone(join(w.base, 'nothing-here')))
    assert.match(error.message, /exited 128/)
    assert.deepEqual(readdirSync(dirname(w.dest)), [])
  })
})

describe('An incomplete checkout gets the refs it lacks, and nothing else', () => {
  /** What a fetch must leave as it was: the files outside .git, the branch, HEAD and the index. */
  const workOf = dir => ({
    files: Object.fromEntries(Object.entries(treeOf(dir)).filter(([name]) => name !== '.git' && !name.startsWith('.git/'))),
    branch: git(dir, 'symbolic-ref', 'HEAD'),
    head: git(dir, 'rev-parse', 'HEAD'),
    status: git(dir, 'status', '--porcelain')
  })
  const bundleOf = w => {
    const bundle = join(w.base, 'fixture.bundle')
    git(FULL.repo, 'bundle', 'create', '-q', bundle, '--all')
    return bundle
  }

  test('the task source commit arrives from a bundle; the branch, HEAD, index and files are as they were', () => {
    const w = world({ variable: false })
    makePartialCheckout(w.dest, FULL.repo)
    git(w.dest, 'config', 'user.email', 'r@example.invalid')
    writeFileSync(join(w.dest, 'note.txt'), 'uncommitted\n')
    const before = workOf(w.dest)
    w.fetch(bundleOf(w))
    assert.equal(git(w.dest, 'rev-parse', `${FULL.commit}^{commit}`), FULL.commit)
    assert.deepEqual(workOf(w.dest), before)
    const [call] = w.calls
    assert.deepEqual(call.args.slice(0, 7), ['-C', w.dest, '-c', 'credential.helper=', 'fetch', '--quiet', '--no-tags'])
    assert.ok(call.args.includes('refs/tags/*:refs/tags/*') && !call.args.includes('+refs/tags/*:refs/tags/*'), 'a tag is never forced')
    for (const name of ['CHRONOMETER_ROOT', 'FIXTURE_REPO', 'CLAUDE_CODE_OAUTH_TOKEN']) assert.ok(!(name in call.env), name)
  })

  test('a tag of the checkout on another commit is not moved, and the step fails', () => {
    const w = world({ variable: false })
    makePartialCheckout(w.dest, FULL.repo)
    writeFileSync(join(w.dest, 'other.txt'), 'other\n')
    git(w.dest, 'add', 'other.txt')
    git(w.dest, 'commit', '-q', '-m', 'other')
    git(w.dest, 'tag', '-f', 'start', 'HEAD')
    const moved = git(w.dest, 'rev-parse', 'start')
    failure(() => w.fetch(bundleOf(w)))
    assert.equal(git(w.dest, 'rev-parse', 'start'), moved)
  })

  test('a source without the commit: the step fails and names it, and the bundle route', () => {
    const w = world({ variable: false })
    makePartialCheckout(w.dest, FULL.repo)
    const partial = makePartialCheckout(join(w.base, 'partial'), FULL.repo)
    const error = failure(() => w.fetch(partial))
    assert.ok(error.message.includes(`the task source commit ${FULL.commit.slice(0, 7)} is missing`), error.message)
    assert.match(error.message, /git bundle create <file> --all/)
  })

  test('no checkout: nothing runs', () => {
    const w = world({ variable: false })
    assert.match(failure(() => w.fetch(FULL.repo)).message, /does not exist/)
    assert.equal(w.calls.length, 0)
  })
})

describe('Tasks in scope are prepared', () => {
  const START = 'node targets/fixture/snapshot.mjs start'

  test('A kettle phase: the declared snapshot builder, then the oracle check, and the task is prepared', () => {
    const w = world()
    const [before] = w.states()
    assert.equal(before.prepared, false)
    assert.deepEqual(before.findings.map(finding => finding.kind), ['snapshot-missing'])
    const ran = w.prepare()
    assert.deepEqual(ran, [START, 'node bin/tasks.mjs oracle fx-1'])
    assert.deepEqual(w.calls.map(lineOf), ran)
    assert.deepEqual(w.states().map(({ materialized, oracleCached: cached, prepared }) => ({ materialized, cached, prepared })), [{ materialized: true, cached: true, prepared: true }])
  })

  test('A second phase on a snapshot that exists: the oracle check alone, and the new files are in the cache', () => {
    const w = world({ tasks: { 'fx-1': 'start', 'fx-3': 'start' } })
    w.prepare([w.manifests[0]])
    w.calls.length = 0
    assert.deepEqual(w.states().map(state => state.prepared), [true, false])
    assert.deepEqual(w.prepare(), ['node bin/tasks.mjs oracle fx-3'])
    assert.ok(existsSync(join(w.root, '.cache', 'fixture', 'fx-3', 'app', 'test', 'thing.test.mjs')))
    assert.ok(existsSync(join(w.root, '.cache', 'fixture', 'fx-3', 'app', 'src', 'thing.mjs')))
  })

  test('Dependency installs are online', () => {
    const w = world({ install: true })
    assert.deepEqual(w.prepare(), [START, 'node bin/targets.mjs install fixture --task fx-1 --online', 'node bin/tasks.mjs oracle fx-1'])
    assert.equal(w.states()[0].prepared, true)
  })

  test('A task cut from a starting commit: the install with --task, then the oracle check, and no snapshot builder', () => {
    const w = world({ install: true, tasks: { 'fx-1': 'base' } })
    assert.deepEqual(w.states()[0].findings.map(finding => finding.kind), ['snapshot-missing', 'deps-missing'])
    assert.deepEqual(w.prepare(), ['node bin/targets.mjs install fixture --task fx-1 --online', 'node bin/tasks.mjs oracle fx-1'])
    assert.equal(w.states()[0].prepared, true)
  })

  test('An oracle check that failed before runs again, and a failure stops the tasks after it', () => {
    let broken = true
    const w = world({ tasks: { 'fx-1': 'start', 'fx-2': 'start' }, answer: call => (broken && call.args.includes('oracle') ? { status: 1, stdout: '', stderr: 'fx-1: oracle check FAILED' } : undefined) })
    const error = failure(() => w.prepare())
    assert.equal(error.command, 'node bin/tasks.mjs oracle fx-1')
    assert.ok(error.output.endsWith('oracle check FAILED'))
    assert.ok(!w.calls.some(call => call.args.includes('fx-2')))
    broken = false
    w.calls.length = 0
    assert.deepEqual(w.prepare(), ['node bin/tasks.mjs oracle fx-1', 'node bin/tasks.mjs oracle fx-2'])
  })

  test('a cached pass with missing files is materialized, not checked again', () => {
    const w = world()
    w.prepare()
    rmSync(join(w.root, '.cache', 'fixture', 'fx-1'), { recursive: true })
    assert.equal(w.states()[0].prepared, false)
    assert.deepEqual(w.prepare(), ['node bin/tasks.mjs materialize fx-1'])
    assert.deepEqual(w.prepare(), [], 'a prepared task needs no command')
  })

  test('a command that exits 0 and leaves its finding is a failure', () => {
    const w = world({ answer: call => (call.args[0].startsWith('targets/') ? { status: 0, stdout: 'built elsewhere\n', stderr: '' } : undefined) })
    const error = failure(() => w.prepare())
    assert.match(error.message, /still missing for fx-1: .*snapshot start .* is not built/)
    assert.equal(w.calls.length, 1)
  })

  test('declared snapshots are built in the order the declaration lists them, before any task command', () => {
    const w = world({ tasks: { 'fx-2': 'base', 'fx-1': 'start' } })
    assert.deepEqual(w.prepare(), [START, 'node bin/tasks.mjs oracle fx-2', 'node bin/tasks.mjs oracle fx-1'])
  })

  test("reading a task's state leaves the harness root byte-identical, before and after it is prepared", () => {
    const w = world({ install: true })
    for (const prepared of [false, true]) {
      const before = treeOf(w.root)
      assert.equal(w.states()[0].prepared, prepared)
      assert.deepEqual(treeOf(w.root), before)
      w.prepare()
    }
  })

  test('a second answer belongs to the task: its files and its identity are part of the state', () => {
    const w = world({ tasks: { 'fx-1': 'start', 'fx-2': 'start' } })
    w.prepare([w.manifests[0]])
    const manifest = { ...w.manifests[0], alternate: 'fx-2' }
    const [state] = readTaskStates({ root: w.root, env: { HOME: w.home, PATH: process.env.PATH, FIXTURE_REPO: FULL.repo }, home: w.home, oracle: ORACLE, entries: [{ target: loadTargets(w.root).fixture, manifests: [manifest] }] })
    assert.deepEqual(state.unmaterialized, ['fx-2'])
    assert.equal(state.oracleCached, false, 'the cached pass did not cover the second answer')
  })
})

describe('what harness commands receive', () => {
  test('A checkout variable reaches the build, The harness root is passed on, and a token stays where it was', () => {
    const w = world({ install: true })
    w.prepare()
    assert.equal(w.grade('fx-1').ok, true)
    assert.equal(w.calls.length, 4)
    for (const call of w.calls) {
      assert.equal(call.program, 'node', 'the node on the login PATH')
      assert.equal(call.cwd, CODE_ROOT)
      assert.equal(call.env.FIXTURE_REPO, FULL.repo)
      assert.equal(call.env.CHRONOMETER_ROOT, w.root)
      assert.ok(call.timeout > 0)
      assert.ok(!JSON.stringify(call.env).includes(SECRET))
      for (const name of ['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY']) assert.ok(!(name in call.env), name)
    }
  })

  test('only the harness root and declared checkout variables are passed on, made absolute', () => {
    const targets = { a: { repo: { env: 'A_REPO' } }, b: { repo: { env: 'B_REPO' } } }
    assert.deepEqual(harnessVariables({ env: { A_REPO: '/a', B_REPO: '', OTHER: '/x', CHRONOMETER_ROOT: 'rel' }, targets }), { CHRONOMETER_ROOT: join(process.cwd(), 'rel'), A_REPO: '/a' })
  })
})

describe('Every task in scope is graded before the report', () => {
  test('A grade that fails is a result that names the failing criterion, and writes nothing to the root', () => {
    const w = world({ allowed: 'app/test/**\n' })
    w.prepare()
    const before = treeOf(w.root)
    const grade = w.grade('fx-1')
    assert.equal(grade.ok, false)
    assert.equal(grade.command, 'node bin/grade.mjs oracle fx-1')
    assert.match(grade.output, /fx-1: oracle grade FAILS/)
    assert.match(grade.output, /scope fail: .*app\/src\/thing\.mjs/)
    assert.deepEqual(treeOf(w.root), before)
  })

  test('A task left unprepared is not called prepared, so it is named and not graded', () => {
    const w = world({ variable: false })
    const [state] = w.states()
    assert.equal(state.prepared, false)
    assert.equal(state.target, 'fixture')
    assert.equal(w.calls.length, 0, 'reading starts nothing through spawn')
  })
})

test('lib/setup-targets.mjs and lib/setup-steps.mjs import nothing from bin/', () => {
  for (const file of ['setup-targets.mjs', 'setup-steps.mjs']) assert.doesNotMatch(readFileSync(join(CODE_ROOT, 'lib', file), 'utf8'), /from '\.\.\/bin\//)
})

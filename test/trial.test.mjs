// The command bin/trial.mjs (task-catalog "A trial answer is built and graded by the harness", "Grading
// leaves a trial tree as it was", "A trial tree becomes an answer the review can read"; design 6,
// D15, D43, D47, D48).
//
// Written before the code (task 1.7). Every test drives the command in a child process, in a throwaway
// harness root under os.tmpdir(): one `node-test` target whose project lies in `app/`, with a dependency
// entry made by hand, and for `pack` one adopted task with its snapshot and materialized files. Each
// call gets its own TMPDIR and HOME, and a `claude` on PATH that only records that it was started.
// It fixes these surfaces:
//
//   build --target <t> --start <dir> --brief <file> --contract <file> --out <dir> [--with-specs]
//   grade --target <t> --tree <dir> --hidden <dir> --behaviours <file>
//         <dir> of --hidden holds the hidden tests at their paths in the repository; <file> is JSON with
//         a `behaviours` object, so a draft's task.json serves. The result is one new JSON file beside
//         the tree, holding the tally of lib/behaviours.mjs, at its top level or under `behaviours`.
//   pack  --task <id> (--tree <dir> | --reference) --out <dir>
//
// No target source is read.

import { after, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

import { depsKey, inputsFromSnapshot, nodeMajorOf } from '../lib/deps.mjs'
import { readMeta } from '../lib/grade-run.mjs'
import { git, rebuildRun } from '../lib/workdir.mjs'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const COMMAND = join(REPO, 'bin', 'trial.mjs')
const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'chrono-trial-test-')))
after(() => rmSync(TMP, { recursive: true, force: true }))

const TASK = 'fxt-1'
const TARGET = {
  name: 'fxt',
  repo: { env: 'FXT_REPO', default: '~/chrono-fxt-not-there' },
  projectDir: 'app',
  node: '22.13.0',
  runner: 'node-test',
  install: { argv: ['true'], inputs: ['app/package.json'], dir: 'app/node_modules' },
  testFiles: ['app/test/**/*.test.mjs'],
  testPaths: ['app/test/**'],
  sourcePaths: ['app/src/**'],
  frozen: [],
  strip: [],
  livingSpecDirs: ['openspec', 'docs/living'],
  requiredAllowed: [],
  staticTools: [],
  briefLine: 'tests required',
  checkCommit: 'a'.repeat(40)
}

const BASE_TEST = "import test from 'node:test'\ntest('baseline', () => {})\n"
const START = {
  '.gitignore': 'node_modules/\n*.log\n',
  '.claude/settings.json': '{}\n',
  'CLAUDE.md': 'project rules\n',
  'docs/living/rules.md': '# rules\n',
  'docs/readme.md': '# docs\n',
  'openspec/specs/x/spec.md': '# x\n',
  'openspec/changes/archive/old/proposal.md': '# old\n',
  'app/package.json': '{ "type": "module" }\n',
  'app/src/low.mjs': 'export const low = (grams, level) => grams < level\n',
  'app/src/old.mjs': 'export const old = 1\n',
  'app/test/base.test.mjs': BASE_TEST
}
const DEPENDENCY = {
  'fxdep/package.json': '{ "name": "fxdep", "type": "module", "exports": "./index.js" }\n',
  'fxdep/index.js': 'export default 5\n'
}
const ANSWER_LOW = 'export const low = (grams, level) => grams <= level\n'

function put(dir, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
  return dir
}

/** Every file under `dir` as { relative path: text }, without `.git` and without a dependency folder. */
function filesOf(dir, prefix = '') {
  const found = {}
  for (const entry of readdirSync(join(dir, prefix), { withFileTypes: true })) {
    const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`
    if (entry.name === '.git' || entry.name === 'node_modules') continue
    if (entry.isDirectory()) Object.assign(found, filesOf(dir, path))
    else found[path] = readFileSync(join(dir, path), 'utf8')
  }
  return found
}

const under = (files, ...dirs) => Object.keys(files).filter(path => dirs.some(dir => path.startsWith(`${dir}/`))).sort()
const without = (files, ...paths) => Object.fromEntries(Object.entries(files).filter(([path]) => !paths.includes(path)))
const entries = dir => (existsSync(dir) ? readdirSync(dir).sort() : [])

/** A harness root with the target and its dependency entry, and the environment of a call in it. */
function harness() {
  const base = mkdtempSync(join(TMP, 'h-'))
  const root = join(base, 'root')
  put(root, { 'targets/fxt/target.json': JSON.stringify(TARGET) })
  const home = join(base, 'home')
  const temp = join(base, 'tmp')
  const fake = join(base, 'fake-bin')
  for (const dir of [home, temp]) mkdirSync(dir)
  put(fake, { claude: '#!/bin/sh\necho called >> "$HOME/claude-was-called"\nexit 1\n' })
  chmodSync(join(fake, 'claude'), 0o755)
  const env = {
    PATH: `${fake}:${process.env.PATH}`,
    HOME: home,
    TMPDIR: temp,
    CHRONOMETER_ROOT: root,
    CHRONOMETER_DISPOSABLE_RUNNER: '1',
    CLAUDE_CODE_OAUTH_TOKEN: 'not-a-token',
    ANTHROPIC_API_KEY: 'not-a-key'
  }
  const start = put(join(base, 'start'), START)
  const key = depsKey({ target: TARGET, inputs: inputsFromSnapshot({ target: TARGET, snapshotDir: start }), nodeMajor: nodeMajorOf(env) })
  put(join(root, '.cache', 'fxt', 'deps', key, 'app', 'node_modules'), DEPENDENCY)
  return { base, root, home, temp, env, start, trees: join(base, 'trees'), scratch: join(temp, 'chronometer-trial') }
}

/** The environment without the run-code switch. */
const offRunner = env => without(env, 'CHRONOMETER_DISPOSABLE_RUNNER')

function node(script, args, env) {
  const run = spawnSync(process.execPath, [script, ...args], { env, encoding: 'utf8', timeout: 90_000 })
  return { code: run.status, said: `${run.stdout}${run.stderr}` }
}

const trial = (h, args, env = h.env) => node(COMMAND, args, env)

function succeeded(run) {
  assert.equal(run.code, 0, run.said)
  return run
}

// --- build -------------------------------------------------------------------------------------

const BRIEF = 'Let an officer record a low stock level.\n'
const CONTRACT = 'The level is read by `low(grams, level)` in app/src/low.mjs.\n'

function build(h, name, ...flags) {
  const notes = put(join(h.base, 'notes'), { 'brief.md': BRIEF, 'contract.md': CONTRACT })
  const out = join(h.trees, name)
  succeeded(trial(h, ['build', '--target', 'fxt', '--start', h.start, '--brief', join(notes, 'brief.md'), '--contract', join(notes, 'contract.md'), '--out', out, ...flags]))
  return out
}

describe('the command', () => {
  it('--help prints the three and reads nothing', () => {
    const h = harness()
    const run = succeeded(trial(h, ['--help'], { ...h.env, CHRONOMETER_ROOT: join(h.base, 'no-such-root') }))
    for (const name of ['build', 'grade', 'pack']) assert.match(run.said, new RegExp(`\\b${name}\\b`))
  })
})

describe('build', () => {
  it('A tree without the specs', () => {
    const h = harness()
    const tree = build(h, 'without')
    const files = filesOf(tree)
    assert.deepEqual(under(files, 'openspec', 'docs/living', '.claude'), [])
    assert.equal(existsSync(join(tree, '.claude')), false)
    assert.ok(files['REQUEST.md']?.includes(BRIEF.trim()), 'REQUEST.md holds the brief')
    assert.ok(files['REQUEST.md'].includes(CONTRACT.trim()), 'REQUEST.md holds the interface note')
    const kept = Object.fromEntries(Object.entries(START).filter(([path]) => !/^(openspec|docs\/living|\.claude)\//.test(path)))
    assert.deepEqual(without(files, 'REQUEST.md'), kept)
    assert.equal(readFileSync(join(tree, 'app/node_modules/fxdep/index.js'), 'utf8'), DEPENDENCY['fxdep/index.js'])
    assert.deepEqual(filesOf(h.start), START, 'the start is left as it was')
  })

  it('A tree with the specs', () => {
    const h = harness()
    const bare = filesOf(build(h, 'without'))
    const full = filesOf(build(h, 'with', '--with-specs'))
    const specs = under(START, 'openspec', 'docs/living')
    assert.deepEqual(without(full, ...specs), bare, 'nothing else differs')
    assert.deepEqual(under(full, 'openspec', 'docs/living'), specs)
    for (const path of specs) assert.equal(full[path], START[path], path)
  })
})

// --- grade -------------------------------------------------------------------------------------

const testFile = (...body) =>
  ["import test from 'node:test'", "import assert from 'node:assert/strict'", "import { writeFileSync } from 'node:fs'", ...body, ''].join('\n')

const KINDS = { B1: 'stated', B2: 'implied', B3: 'established', B4: 'stated' }

/** A trial answer made by hand, so that grading does not wait for `build`. Its own test fails and carries an id. */
function answerTree(h, name = 'answer') {
  const tree = join(h.trees, name)
  put(tree, {
    ...START,
    'REQUEST.md': BRIEF,
    'app/src/low.mjs': ANSWER_LOW,
    'app/test/own.test.mjs': testFile("test('B1: its own, which is not hidden', () => assert.fail('the tree’s own test ran'))")
  })
  put(join(tree, 'app', 'node_modules'), DEPENDENCY)
  return tree
}

/** Write hidden tests and the behaviours file, and give the arguments of `grade`. */
function gradeArgs(h, tree, hidden, behaviours) {
  const dir = mkdtempSync(join(h.base, 'hidden-'))
  put(dir, hidden)
  const file = join(dir, '..', `${TASK}-${entries(h.base).length}.json`)
  writeFileSync(file, JSON.stringify({ task: TASK, behaviours }))
  return ['grade', '--target', 'fxt', '--tree', tree, '--hidden', dir, '--behaviours', file]
}

/** Grade, and read the one new file beside the tree. */
function grade(h, tree, hidden, behaviours, env = h.env) {
  const before = entries(dirname(tree))
  const run = trial(h, gradeArgs(h, tree, hidden, behaviours), env)
  const made = entries(dirname(tree)).filter(name => !before.includes(name))
  assert.equal(made.length, 1, `one result file beside the tree, found [${made.join(', ')}]\n${run.said}`)
  const result = JSON.parse(readFileSync(join(dirname(tree), made[0]), 'utf8'))
  return { ...run, tally: result.behaviours ?? result }
}

/** Tests that pass on the answer tree: they need the answer's source, the dependency copy and a hidden helper. */
const PASSING = {
  'app/test/helper.mjs': 'export const five = 5\n',
  'app/test/one.test.mjs': testFile(
    "import level from 'fxdep'",
    "import { five } from './helper.mjs'",
    "import { low } from '../src/low.mjs'",
    "writeFileSync(`${process.env.HOME}/saw.json`, JSON.stringify({ cwd: process.cwd(), tmpdir: process.env.TMPDIR ?? null, token: process.env.CLAUDE_CODE_OAUTH_TOKEN ?? null, key: process.env.ANTHROPIC_API_KEY ?? null }))",
    "test('B1: at the level', () => assert.equal(low(five, level), true))",
    "test('B2: above the level', () => assert.equal(low(6, level), false))"
  )
}

describe('grade', () => {
  it('A graded tree holds no hidden test', () => {
    const h = harness()
    const tree = answerTree(h)
    // A tree may hold a file of its own at a hidden path: the copy takes the hidden one, the tree keeps its own.
    put(tree, { 'app/test/one.test.mjs': testFile("test('B1: the answer wrote this', () => assert.fail())") })
    const before = filesOf(tree)
    const run = succeeded(grade(h, tree, PASSING, { B1: 'stated', B2: 'implied' }))
    assert.deepEqual([run.tally.met, run.tally.total, run.tally.unmet], [2, 2, []])
    assert.deepEqual(filesOf(tree), before)
    const saw = JSON.parse(readFileSync(join(h.home, 'saw.json'), 'utf8'))
    assert.ok(saw.cwd.startsWith(`${h.scratch}/`), `the tests ran in a copy under chronometer-trial/, not in ${saw.cwd}`)
    assert.deepEqual(entries(h.scratch), [], 'the copy is removed')
  })

  it('TMPDIR is passed on when set, and no sign-in variable is', () => {
    const h = harness()
    succeeded(grade(h, answerTree(h), PASSING, { B1: 'stated', B2: 'implied' }))
    const saw = JSON.parse(readFileSync(join(h.home, 'saw.json'), 'utf8'))
    assert.deepEqual([saw.tmpdir, saw.token, saw.key], [h.temp, null, null])
  })

  it('a behaviour is met only when every test of it passed, and one no test names is unmet', () => {
    const h = harness()
    const hidden = {
      'app/test/mixed.test.mjs': testFile(
        "test('B1: holds', () => {})",
        "test('B2: holds once', () => {})",
        "test('B2: fails once', () => assert.fail())",
        "test('B3: holds', () => {})"
      )
    }
    const { tally } = grade(h, answerTree(h), hidden, KINDS)
    assert.deepEqual([tally.met, tally.total, tally.unmet], [2, 4, ['B2', 'B4']])
    assert.deepEqual(tally.kinds, { stated: { met: 1, total: 2 }, implied: { met: 0, total: 1 }, established: { met: 1, total: 1 } })
  })

  it('A skipped test meets nothing', () => {
    const h = harness()
    const hidden = {
      'app/test/skipped.test.mjs': testFile(
        "test('B1: holds', () => {})",
        "test('B2: left out', { skip: true }, () => {})",
        "test('B3: to do', { todo: true }, () => {})"
      )
    }
    const { tally } = grade(h, answerTree(h), hidden, { B1: 'stated', B2: 'implied', B3: 'established' })
    assert.deepEqual([tally.met, tally.unmet], [1, ['B2', 'B3']])
  })

  it('A test file that does not load', () => {
    const h = harness()
    const hidden = {
      'app/test/loads.test.mjs': testFile("test('B1: holds', () => {})"),
      'app/test/broken.test.mjs': testFile("import '../src/absent.mjs'", "test('B2: never runs', () => {})", "test('B3: never runs', () => {})")
    }
    const run = grade(h, answerTree(h), hidden, { B1: 'stated', B2: 'implied', B3: 'established' })
    assert.notEqual(run.code, 0, run.said)
    assert.match(run.said, /broken\.test\.mjs/)
    assert.match(run.said, /load/i)
    assert.deepEqual([run.tally.met, run.tally.unmet], [1, ['B2', 'B3']])
  })

  it('Off the runner, no trial is graded', () => {
    const h = harness()
    const tree = answerTree(h)
    const mark = "import { writeFileSync } from 'node:fs'\nwriteFileSync(`${process.env.HOME}/code-ran`, '')\n"
    put(tree, { 'app/src/low.mjs': `${mark}${ANSWER_LOW}` })
    const beside = entries(h.trees)
    const run = trial(h, gradeArgs(h, tree, PASSING, { B1: 'stated', B2: 'implied' }), offRunner(h.env))
    assert.notEqual(run.code, 0, run.said)
    assert.match(run.said, /disposable runner/)
    assert.equal(existsSync(join(h.home, 'code-ran')), false, 'no code of the tree ran')
    assert.equal(existsSync(join(h.home, 'saw.json')), false, 'no hidden test ran')
    assert.deepEqual(entries(h.trees), beside, 'a grading that did not happen leaves no score')
  })

  it('A trial leaves no record in the ledger', () => {
    const h = harness()
    const ledger = join(h.root, 'results', 'runs.jsonl')
    put(h.root, { 'results/runs.jsonl': '{"phase":"other"}\n' })
    const tree = build(h, 'built')
    put(tree, { 'app/src/low.mjs': ANSWER_LOW })
    // Neither needs an adopted task: the root has no tasks/ folder at all.
    succeeded(grade(h, tree, PASSING, { B1: 'stated', B2: 'implied' }))
    assert.equal(readFileSync(ledger, 'utf8'), '{"phase":"other"}\n')
    assert.deepEqual(entries(dirname(ledger)), ['runs.jsonl'], 'the result lies beside the tree, not under results/')
    assert.equal(existsSync(join(h.home, 'claude-was-called')), false, 'no model was called')
  })

  for (const signal of ['SIGINT', 'SIGTERM']) {
    it(`A grading that is interrupted (${signal})`, async () => {
      const h = harness()
      const tree = answerTree(h)
      const before = filesOf(tree)
      const hidden = {
        'app/test/waits.test.mjs': testFile(
          "import { spawn } from 'node:child_process'",
          "import { renameSync } from 'node:fs'",
          "test('B1: waits', async () => {",
          "  const child = spawn('sleep', ['600'], { stdio: 'ignore' })",
          '  writeFileSync(`${process.env.HOME}/pids.tmp`, JSON.stringify([process.ppid, process.pid, child.pid]))',
          '  renameSync(`${process.env.HOME}/pids.tmp`, `${process.env.HOME}/pids`)',
          "  await new Promise(done => child.on('exit', done))",
          '})'
        )
      }
      const args = gradeArgs(h, tree, hidden, { B1: 'stated' })
      const beside = entries(h.trees)
      const child = spawn(process.execPath, [COMMAND, ...args], { env: h.env, stdio: ['ignore', 'pipe', 'pipe'] })
      let said = ''
      for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { said += chunk })
      const ended = new Promise(done => child.on('exit', (code, by) => done({ code, by })))
      const pidFile = join(h.home, 'pids')
      const pids = () => (existsSync(pidFile) ? JSON.parse(readFileSync(pidFile, 'utf8')) : [])
      const alive = pid => { try { process.kill(pid, 0); return true } catch (error) { return error.code !== 'ESRCH' } }
      const until = async (what, holds, limitMs) => {
        const end = Date.now() + limitMs
        while (!holds()) {
          if (Date.now() > end) assert.fail(`waited ${limitMs} ms for ${what}\n${said}`)
          await sleep(50)
        }
      }
      try {
        await until('the hidden test to start', () => pids().length > 0 || child.exitCode !== null, 30_000)
        assert.equal(pids().length, 3, `the hidden test never started\n${said}`)
        assert.ok(pids().every(alive))
        child.kill(signal)
        await until('grade to end', () => child.exitCode !== null || child.signalCode !== null, 15_000)
        const { code, by } = await ended
        assert.equal(by, null, `it exits by itself\n${said}`)
        assert.notEqual(code, 0, said)
        await until('its test processes to end', () => !pids().some(alive), 5000)
        assert.deepEqual(entries(h.scratch), [], 'the copy is removed')
        assert.deepEqual(filesOf(tree), before)
        assert.deepEqual(entries(h.trees), beside, 'a grading that was stopped leaves no score')
      } finally {
        child.kill('SIGKILL')
        for (const pid of pids()) { try { process.kill(pid, 'SIGKILL') } catch { /* it has ended, as it should */ } }
      }
    })
  }
})

// --- pack --------------------------------------------------------------------------------------

// What a hidden test of the adopted task writes when anything runs it.
const HIDDEN_TEST = testFile("writeFileSync(`${process.env.HOME}/code-ran`, '')", "test('B1: holds', () => {})")
// A baseline test the task replaces: its path is hidden too, and the snapshot holds its old version.
const REPLACED_TEST = testFile("writeFileSync(`${process.env.HOME}/code-ran`, '')", "test('baseline, changed', () => {})")
const ORACLE = { 'app/src/low.mjs': ANSWER_LOW, 'app/src/ref.mjs': 'export const ref = 2\n' }
const HIDDEN = { 'app/test/hidden.test.mjs': HIDDEN_TEST, 'app/test/base.test.mjs': REPLACED_TEST }

/** A harness whose root also holds the adopted task, its snapshot (the start) and its materialized files. */
function adopted() {
  const h = harness()
  const sha = text => createHash('sha256').update(text).digest('hex')
  const snapshotDir = put(join(h.root, '.cache', 'fxt', 'snapshots', 'base'), START)
  put(join(h.root, '.cache', 'fxt', TASK), { ...ORACLE, ...HIDDEN })
  put(join(h.root, 'tasks', TASK), {
    'task.json': JSON.stringify({
      task: TASK,
      target: 'fxt',
      snapshot: 'base',
      behaviours: { B1: 'stated' },
      hidden: Object.keys(HIDDEN),
      oracle: Object.keys(ORACLE),
      sha256: Object.fromEntries(Object.entries({ ...ORACLE, ...HIDDEN }).map(([path, text]) => [path, sha(text)]))
    }),
    'allowed.txt': 'app/src/**\napp/test/**\n'
  })
  return { ...h, start: snapshotDir, snapshotDir }
}

function pack(h, name, ...from) {
  const out = join(h.base, 'packed', name)
  succeeded(trial(h, ['pack', '--task', TASK, ...from, '--out', out]))
  return out
}

/** The tree a packed answer rebuilds to, as a stored run is rebuilt. */
function rebuilt(h, runDir) {
  const dest = join(h.base, `rebuilt-${entries(h.base).length}`)
  rebuildRun({ snapshotDir: h.snapshotDir, runDir, dest })
  return dest
}

describe('pack', () => {
  it('A packed answer rebuilds', () => {
    const h = adopted()
    const tree = build(h, 'trial')
    put(tree, { 'app/src/low.mjs': ANSWER_LOW, 'app/src/added.mjs': 'export const added = 3\n', 'app/src/kept.log': 'ignored by git, part of the tree\n' })
    rmSync(join(tree, 'app/src/old.mjs'))
    const before = filesOf(tree)

    const runDir = pack(h, 'answer', '--tree', tree)
    const meta = readMeta(runDir)
    assert.equal(meta.task, TASK)
    assert.equal(meta.gradingBase, meta.baseline, 'the snapshot is the base')
    const patch = readFileSync(join(runDir, 'diff.patch'), 'utf8')
    assert.match(patch, /app\/src\/added\.mjs/)
    assert.doesNotMatch(patch, /REQUEST\.md|node_modules\//)

    const dest = rebuilt(h, runDir)
    assert.equal(git(dest, ['rev-list', '--count', `${meta.baseline}..${meta.head}`]), '1')
    assert.deepEqual(filesOf(dest), without(before, 'REQUEST.md'))
    assert.equal(existsSync(join(dest, 'app/node_modules')), false)
    assert.deepEqual(filesOf(tree), before, 'the tree is left as it was')
    assert.deepEqual(entries(h.scratch), [])
  })

  it('The reference answer holds no hidden test', () => {
    const h = adopted()
    const dest = rebuilt(h, pack(h, 'reference', '--reference'))
    // The replaced baseline test keeps the snapshot's version: its hidden one is left out, and it is not deleted.
    assert.deepEqual(filesOf(dest), { ...START, ...ORACLE })
  })

  it('A tree that still holds a hidden test', () => {
    const h = adopted()
    const tree = build(h, 'trial')
    put(tree, { 'app/src/low.mjs': ANSWER_LOW, 'app/test/hidden.test.mjs': HIDDEN_TEST })
    const dest = rebuilt(h, pack(h, 'answer', '--tree', tree))
    assert.equal(existsSync(join(dest, 'app/test/hidden.test.mjs')), false)
    assert.equal(readFileSync(join(dest, 'app/src/low.mjs'), 'utf8'), ANSWER_LOW)
  })

  it('A packed answer is not exempt from the gate', () => {
    const h = adopted()
    const tree = build(h, 'trial')
    put(tree, { 'app/src/low.mjs': ANSWER_LOW })
    for (const runDir of [pack(h, 'answer', '--tree', tree), pack(h, 'reference', '--reference')]) {
      assert.notEqual(readMeta(runDir).oracle, true)
      succeeded(node(join(REPO, 'bin', 'grade.mjs'), ['run', runDir, '--task', TASK, '--work-root', join(h.base, 'work')], offRunner(h.env)))
      const { criteria } = JSON.parse(readFileSync(join(runDir, 'grades.json'), 'utf8'))
      assert.equal(criteria.find(item => item.id === 'hidden-fail-to-pass').status, 'unobserved')
      assert.equal(existsSync(join(h.home, 'code-ran')), false, 'no code of the packed answer ran')
    }
  })

  it('A task that is not adopted', () => {
    const h = adopted()
    const tree = build(h, 'trial')
    const out = join(h.base, 'packed', 'nope')
    for (const from of [['--tree', tree], ['--reference']]) {
      const run = trial(h, ['pack', '--task', 'fxt-9', ...from, '--out', out])
      assert.notEqual(run.code, 0, run.said)
      assert.match(run.said, /fxt-9/)
      assert.equal(existsSync(out), false)
    }
  })
})

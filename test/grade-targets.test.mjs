// Grading reads the task's target (pluggable-eval-targets task 2.3; outcome-grading: "Graders run
// on rebuilt checkouts", "Hidden fail-to-pass", "Pass-to-pass", "Own suite").
//
// The fixture root holds one target, `fixt`, declared in `<root>/targets/fixt/target.json`: a
// project directory `app`, the vitest runner, a stub install that writes a stub `vitest` entry, and
// frozen paths. The stub entry reads `vitest.config.ts` for an `exclude: [...]` list, marks a test
// file failed when its text holds FAIL, writes a vitest-shaped JSON report, and appends one line
// to `$HOME/vitest-log.jsonl` that says where it ran and which dependency copy it saw. Nothing
// here touches a real checkout or a real install.

import { after, before, beforeEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { gradeStoredRun, loadTask, taskOfRunDir } from '../lib/grade-run.mjs'
import { installDeps } from '../lib/deps.mjs'
import { snapshotOf, loadTargets } from '../lib/targets.mjs'
import { createWorkdir, writeBundle } from '../lib/workdir.mjs'

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'chrono-grade-targets-')))
after(() => rmSync(TMP, { recursive: true, force: true }))

const ROOT = join(TMP, 'root')
const CHECKOUTS = join(TMP, 'checkouts')
const NODE_BIN = join(TMP, 'node-bin')
const HOME = join(TMP, 'home')
const LOG = join(HOME, 'vitest-log.jsonl')
const TASK = 'fixt-1'
const BASE = 'a'.repeat(40)

const sha256 = (text) => createHash('sha256').update(text).digest('hex')

let clock = Date.UTC(2026, 0, 1)
function git(cwd, ...args) {
  clock += 60_000
  const when = new Date(clock).toISOString()
  return execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      HOME: TMP,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_AUTHOR_NAME: 'Fixture',
      GIT_AUTHOR_EMAIL: 'fixture@example.test',
      GIT_COMMITTER_NAME: 'Fixture',
      GIT_COMMITTER_EMAIL: 'fixture@example.test',
      GIT_AUTHOR_DATE: when,
      GIT_COMMITTER_DATE: when
    }
  }).trim()
}

function writeTree(dir, files) {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), content)
  }
}

// --- the stub vitest entry, written into the dependency directory by the stub install -------------

const VITEST_STUB = `
import fs from 'node:fs'
import path from 'node:path'
const args = process.argv.slice(2)
const out = args.find((a) => a.startsWith('--outputFile='))?.slice('--outputFile='.length)
const files = args.filter((a) => !a.startsWith('--') && a !== 'run')
const cwd = process.cwd()
const config = fs.existsSync('vitest.config.ts') ? fs.readFileSync('vitest.config.ts', 'utf8') : ''
const excluded = /exclude:\\s*\\[(.*?)\\]/.exec(config)?.[1] ?? ''
const modules = path.join(cwd, 'node_modules')
fs.appendFileSync(path.join(process.env.HOME, 'vitest-log.jsonl'), JSON.stringify({
  cwd,
  files,
  modules: fs.realpathSync(modules),
  symlink: fs.lstatSync(modules).isSymbolicLink(),
  lockstamp: fs.readFileSync(path.join(modules, 'lockstamp'), 'utf8'),
  armFile: fs.existsSync('not-in-snapshot.json')
}) + '\\n')
fs.writeFileSync(path.join(modules, 'touched'), 'written by a test run\\n')
let failed = false
const testResults = []
for (const file of files) {
  if (excluded.includes(path.basename(file))) continue
  const bad = fs.readFileSync(file, 'utf8').includes('FAIL')
  failed ||= bad
  const status = bad ? 'failed' : 'passed'
  testResults.push({ name: path.join(cwd, file), status, assertionResults: [{ status, title: 'works', ancestorTitles: ['suite'], fullName: 'suite works' }] })
}
if (out) fs.writeFileSync(out, JSON.stringify({ testResults }))
process.exit(failed ? 1 : 0)
`

const INSTALL_SCRIPT =
  "const fs = require('fs');" +
  "fs.mkdirSync('node_modules/vitest', { recursive: true });" +
  "fs.writeFileSync('node_modules/vitest/package.json', JSON.stringify({ name: 'vitest', version: '9.9.9', bin: 'vitest.mjs' }));" +
  `fs.writeFileSync('node_modules/vitest/vitest.mjs', ${JSON.stringify(VITEST_STUB)});` +
  "fs.copyFileSync('lock.json', 'node_modules/lockstamp');"

const DECLARATION = {
  name: 'fixt',
  repo: { env: 'FIXT_REPO', default: '~/chrono-fixture-not-there' },
  projectDir: 'app',
  node: '20.0.0',
  runner: 'vitest',
  install: { argv: ['node', '-e', INSTALL_SCRIPT], inputs: ['app/package.json', 'app/lock.json'], dir: 'app/node_modules' },
  testFiles: ['app/test/**/*.test.ts'],
  testPaths: ['app/test/**'],
  sourcePaths: ['app/src/**'],
  frozen: ['app/lock.json', 'app/vitest.config.ts', 'app/not-in-snapshot.json'],
  strip: [],
  requiredAllowed: [],
  staticTools: [],
  briefLine: 'tests required',
  checkCommit: 'b'.repeat(40)
}

const SNAPSHOT_FILES = {
  'app/package.json': JSON.stringify({ name: 'fixt-app', private: true, scripts: { test: 'node node_modules/vitest/vitest.mjs run' } }, null, 2) + '\n',
  'app/lock.json': 'lock-v1\n',
  'app/vitest.config.ts': 'export default { test: { exclude: [] } }\n',
  'app/src/x.ts': 'export const x = 1\n',
  'app/test/a.test.ts': 'a: PASS\n',
  'app/test/b.test.ts': 'b: PASS\n',
  'app/test/helper.ts': 'export const helper = 1\n',
  'app/test/fixtures/data.ts': 'export const data = 1\n'
}
const ORACLE_FILES = { 'app/src/feature.ts': 'export const feature = 2\n' }
const HIDDEN_FAILING = { 'app/test/hidden.test.ts': 'hidden: FAIL\n' }
const HIDDEN_PASSING = { 'app/test/hidden.test.ts': 'hidden: PASS\n' }
const ALLOWED = ['app/src/**', 'app/test/**', 'app/package.json', 'app/lock.json', 'app/vitest.config.ts', 'app/not-in-snapshot.json']

const parentEnv = () => ({ PATH: [NODE_BIN, '/usr/bin', '/bin', dirname(execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim())].join(':'), HOME, CHRONOMETER_DISPOSABLE_RUNNER: '1' })

let target
let snapshotDir

function logLines() {
  return existsSync(LOG) ? readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []
}

function startRun() {
  const work = join(mkdtempSync(join(TMP, 'work-')), 'repo')
  const { baseline } = createWorkdir({ snapshotDir, dir: work })
  git(work, 'commit', '--allow-empty', '-m', 'eval: scaffold')
  return { work, baseline, gradingBase: git(work, 'rev-parse', 'HEAD') }
}

function capture({ work, baseline, gradingBase }, { task } = {}) {
  const head = git(work, 'rev-parse', 'HEAD')
  const runDir = mkdtempSync(join(TMP, 'run-'))
  writeBundle({ dir: work, baseline, out: join(runDir, 'run.bundle') })
  writeFileSync(join(runDir, 'diff.patch'), git(work, 'diff', `${gradingBase}..${head}`) + '\n')
  const commits = git(work, 'log', '--all', '--topo-order', '--format=%H%x09%s')
    .split('\n')
    .map((line) => {
      const [sha, ...subject] = line.split('\t')
      return { sha, subject: subject.join('\t') }
    })
  const meta = { baseline, gradingBase, head, commits, remotes: '', worktrees: `${work}  ${head.slice(0, 7)} [main]`, ...(task ? { task } : {}) }
  writeFileSync(join(runDir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n')
  return runDir
}

function runWith(files, subject = 'feat: fixt change') {
  const run = startRun()
  writeTree(run.work, files)
  git(run.work, 'add', '-A')
  git(run.work, 'commit', '-m', subject)
  return capture(run)
}

function writeHidden(files) {
  rmSync(join(ROOT, '.cache', 'fixt', TASK), { recursive: true, force: true })
  writeTree(join(ROOT, '.cache', 'fixt', TASK), { ...files, ...ORACLE_FILES })
  const manifest = {
    task: TASK,
    target: 'fixt',
    base: BASE,
    hidden: Object.keys(files),
    oracle: Object.keys(ORACLE_FILES),
    sha256: Object.fromEntries(Object.entries({ ...files, ...ORACLE_FILES }).map(([path, text]) => [path, sha256(text)]))
  }
  writeFileSync(join(ROOT, 'tasks', TASK, 'task.json'), JSON.stringify(manifest, null, 2) + '\n')
}

const grade = (runDir) => gradeStoredRun({ root: ROOT, runDir, task: TASK, workRoot: CHECKOUTS, parentEnv: parentEnv() })
const byId = (result, id) => {
  const found = result.criteria.filter((c) => c.id === id)
  assert.equal(found.length, 1, `expected one ${id}`)
  return found[0]
}

before(() => {
  mkdirSync(HOME, { recursive: true })
  mkdirSync(CHECKOUTS, { recursive: true })
  mkdirSync(NODE_BIN, { recursive: true })
  symlinkSync(process.execPath, join(NODE_BIN, 'node'))
  writeTree(ROOT, { 'targets/fixt/target.json': JSON.stringify(DECLARATION, null, 2) + '\n' })
  mkdirSync(join(ROOT, 'tasks', TASK), { recursive: true })
  writeFileSync(join(ROOT, 'tasks', TASK, 'allowed.txt'), ALLOWED.join('\n') + '\n')
  target = loadTargets(ROOT).fixt
  snapshotDir = snapshotOf({ root: ROOT, target, manifest: { task: TASK, base: BASE } }).dir
  writeTree(snapshotDir, SNAPSHOT_FILES)
  writeHidden(HIDDEN_FAILING)
})

beforeEach(() => rmSync(LOG, { force: true }))

describe('loadTask', () => {
  it('returns the target with the task, and finds the snapshot and materialized files through the resolver', () => {
    const loaded = loadTask({ root: ROOT, task: TASK })
    assert.equal(loaded.target.name, 'fixt')
    assert.equal(loaded.snapshotDir, snapshotDir)
    assert.equal(loaded.hiddenDir, join(ROOT, '.cache', 'fixt', TASK))
    assert.deepEqual(loaded.hiddenPaths, ['app/test/hidden.test.ts'])
  })

  it('names the command that builds a snapshot taken from a starting commit', () => {
    const other = join(ROOT, 'tasks', 'fixt-2')
    mkdirSync(other, { recursive: true })
    writeFileSync(join(other, 'task.json'), JSON.stringify({ task: 'fixt-2', target: 'fixt', base: 'c'.repeat(40), hidden: [], oracle: [] }))
    writeFileSync(join(other, 'allowed.txt'), 'app/**\n')
    assert.throws(() => loadTask({ root: ROOT, task: 'fixt-2' }), /is not built.*node bin\/tasks\.mjs oracle fixt-2/)
  })

  it('refuses a task whose target is not declared, listing the declared ones', () => {
    const other = join(ROOT, 'tasks', 'fixt-3')
    mkdirSync(other, { recursive: true })
    writeFileSync(join(other, 'task.json'), JSON.stringify({ task: 'fixt-3', target: 'nope', base: BASE, hidden: [], oracle: [] }))
    writeFileSync(join(other, 'allowed.txt'), 'app/**\n')
    assert.throws(() => loadTask({ root: ROOT, task: 'fixt-3' }), /"nope", which is not declared.*fixt/)
  })

  // F-dd8e7e2e: a manifest's `alternate` reaches loadTask, so an id never leads outside tasks/.
  it('refuses an id that is not a task id before it reads a file', () => {
    for (const bad of ['../fixt-1', '/etc', 'a/b', '', undefined]) {
      assert.throws(() => loadTask({ root: ROOT, task: bad }), /is not a task id/, String(bad))
    }
  })
})

describe('taskOfRunDir', () => {
  it('resolves a run directory named for any catalog id when meta.json holds no task', () => {
    const runDir = join(TMP, 'runs-x', '2026-12-14', 'griddle-1', 'arm', '1')
    mkdirSync(runDir, { recursive: true })
    writeFileSync(join(runDir, 'meta.json'), '{}\n')
    assert.equal(taskOfRunDir(runDir), 'griddle-1')
  })

  it('still resolves T<n>, prefers the task in meta.json, and refuses a reserved or malformed name', () => {
    const t1 = join(TMP, 'runs-y', 'stamp', 'T1', 'arm', '1')
    mkdirSync(t1, { recursive: true })
    assert.equal(taskOfRunDir(t1), 'T1')
    writeFileSync(join(t1, 'meta.json'), JSON.stringify({ task: 'griddle-2' }))
    assert.equal(taskOfRunDir(t1), 'griddle-2')
    assert.equal(taskOfRunDir(join(TMP, 'runs-y', 'stamp', 'deps', 'arm', '1')), null)
    assert.equal(taskOfRunDir(join(TMP, 'runs-y', 'stamp', '.hidden', 'arm', '1')), null)
  })
})

describe('without a dependency entry', () => {
  it('records the three test-running graders as unobserved with the install command, and still grades scope', () => {
    const result = grade(runWith({ 'app/src/feature.ts': ORACLE_FILES['app/src/feature.ts'] }))
    for (const id of ['hidden-fail-to-pass', 'pass-to-pass', 'own-suite']) {
      const found = byId(result, id)
      assert.equal(found.status, 'unobserved', id)
      assert.match(found.detail, /node bin\/targets\.mjs install fixt --task fixt-1/, id)
    }
    assert.equal(byId(result, 'scope').status, 'pass')
    assert.deepEqual(logLines(), [], 'no test command ran')
  })
})

describe('with a dependency entry', () => {
  let entry
  before(() => {
    const installed = installDeps({ root: ROOT, target, snapshotDir, env: parentEnv() })
    assert.equal(installed.status, 'installed', installed.message)
    entry = installed.dir
  })

  it('runs every test command in the project directory, each in its own dependency copy', () => {
    const result = grade(runWith({ 'app/src/feature.ts': ORACLE_FILES['app/src/feature.ts'] }))
    const lines = logLines()
    assert.equal(lines.length, 3, 'hidden, pass-to-pass and own-suite each ran once')
    for (const line of lines) {
      assert.equal(line.cwd.split('/').at(-1), 'app')
      assert.equal(line.symlink, false)
      assert.ok(!line.modules.startsWith(entry), 'the copy is not the cache entry')
      assert.equal(line.lockstamp, SNAPSHOT_FILES['app/lock.json'])
    }
    assert.equal(new Set(lines.map((line) => line.modules)).size, 3, 'three checkouts, three copies')
    assert.equal(existsSync(join(entry, 'app', 'node_modules', 'touched')), false, 'a test run wrote only into its own copy')
    assert.equal(byId(result, 'own-suite').status, 'pass')
    assert.deepEqual(
      byId(result, 'hidden-fail-to-pass').failures,
      ['test/hidden.test.ts > suite works'],
      'test names are relative to the project directory'
    )
  })

  it('runs and replaces nothing in a project directory the arm turned into a link out of the checkout', () => {
    const outside = mkdtempSync(join(TMP, 'outside-'))
    writeTree(outside, { 'package.json': SNAPSHOT_FILES['app/package.json'], 'node_modules/keep.txt': 'kept\n' })
    const run = startRun()
    rmSync(join(run.work, 'app'), { recursive: true })
    symlinkSync(outside, join(run.work, 'app'))
    git(run.work, 'add', '-A')
    git(run.work, 'commit', '-m', 'feat: link the project directory')
    const result = grade(capture(run))
    for (const id of ['hidden-fail-to-pass', 'pass-to-pass', 'own-suite']) {
      const found = byId(result, id)
      assert.equal(found.status, 'unobserved', id)
      assert.match(found.detail, /the project directory is not usable: .*app is a link to /, id)
    }
    assert.deepEqual(logLines(), [], 'no test command ran')
    assert.deepEqual(readdirSync(outside).sort(), ['node_modules', 'package.json'])
    assert.deepEqual(readdirSync(join(outside, 'node_modules')), ['keep.txt'])
  })

  it('hands the adapter paths relative to the project directory', () => {
    grade(runWith({ 'app/src/feature.ts': ORACLE_FILES['app/src/feature.ts'] }))
    const hidden = logLines().find((line) => line.files.includes('test/hidden.test.ts'))
    assert.deepEqual(hidden.files, ['test/hidden.test.ts'])
  })

  it('runs pass-to-pass on the files the target globs match, and no other', () => {
    const result = grade(runWith({ 'app/src/feature.ts': ORACLE_FILES['app/src/feature.ts'] }))
    const p2p = byId(result, 'pass-to-pass')
    assert.equal(p2p.status, 'pass')
    assert.deepEqual(p2p.files, ['app/test/a.test.ts', 'app/test/b.test.ts'])
    const ran = logLines().find((line) => line.files.includes('test/a.test.ts'))
    assert.deepEqual(ran.files, ['test/a.test.ts', 'test/b.test.ts'])
  })

  it('does not let an edited frozen runner config hide a failing hidden test', () => {
    const result = grade(
      runWith({
        'app/src/feature.ts': ORACLE_FILES['app/src/feature.ts'],
        'app/vitest.config.ts': "export default { test: { exclude: ['hidden.test.ts', 'a.test.ts'] } }\n"
      })
    )
    const hidden = byId(result, 'hidden-fail-to-pass')
    assert.equal(hidden.status, 'fail')
    assert.equal(hidden.total, 1, 'the hidden test ran under the snapshot config')
    assert.deepEqual(hidden.failures, ['test/hidden.test.ts > suite works'])
    assert.equal(byId(result, 'pass-to-pass').total, 2, 'pass-to-pass ran both baseline files under the snapshot config')
  })

  it('tests against the snapshot dependencies when the run changed the lockfile', () => {
    const result = grade(runWith({ 'app/lock.json': 'lock-v2-by-the-arm\n' }))
    assert.equal(byId(result, 'own-suite').status, 'pass')
    for (const line of logLines()) assert.equal(line.lockstamp, SNAPSHOT_FILES['app/lock.json'])
  })

  it('leaves a frozen path the snapshot does not hold alone, and breaks nothing', () => {
    writeHidden(HIDDEN_PASSING)
    try {
      const result = grade(runWith({ 'app/not-in-snapshot.json': '{}\n' }))
      assert.equal(byId(result, 'hidden-fail-to-pass').status, 'pass')
      const hidden = logLines().find((line) => line.files.includes('test/hidden.test.ts'))
      assert.equal(hidden.armFile, true, 'the arm file was not removed or restored')
    } finally {
      writeHidden(HIDDEN_FAILING)
    }
  })

  it('records null counts with a reason for an own suite on a runner that prints none', () => {
    const own = byId(grade(runWith({ 'app/src/feature.ts': ORACLE_FILES['app/src/feature.ts'] })), 'own-suite')
    assert.equal(own.status, 'pass')
    assert.equal(own.total, null)
    assert.equal(own.passed, null)
    assert.equal(own.failed, null)
    assert.match(own.countsReason, /output held no counts/)
  })

  it('removes every checkout and its dependency copy afterwards', () => {
    grade(runWith({ 'app/src/feature.ts': ORACLE_FILES['app/src/feature.ts'] }))
    assert.deepEqual(readdirSync(CHECKOUTS), [])
  })
})

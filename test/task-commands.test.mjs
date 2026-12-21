// bin/tasks.mjs and bin/grade.mjs resolve everything through the target (pluggable-eval-targets
// task 2.7; task-catalog "Oracle check"; eval-targets "Targets resolve in one place").
//
// The fixture root declares one target, `fixture`: a project directory `app`, the node-test runner
// and a stub install that writes `app/node_modules/mode.txt`. Its checkout is a two-commit git
// repository (the starting commit and the commit that holds the oracle and the hidden test). The
// task ids are `fx-1` and `fx-2`, never `T<n>`. Nothing here reads kettle or runs a package manager.

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, describe, test } from 'node:test'

import { main as gradeMain } from '../bin/grade.mjs'
import { main as targetsMain } from '../bin/targets.mjs'
import { failureLines, main, oracleCacheFile, oracleCached, oracleCheck, runOracleSuite } from '../bin/tasks.mjs'
import { CODE_ROOT, loadTargets } from '../lib/targets.mjs'

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'chrono-task-commands-')))
after(() => rmSync(TMP, { recursive: true, force: true }))

const sha256 = text => createHash('sha256').update(text).digest('hex')
const write = (path, text) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

const GIT_ENV = {
  PATH: process.env.PATH,
  HOME: TMP,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@example.invalid',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@example.invalid'
}
const git = (repo, ...args) => execFileSync('git', ['-c', 'commit.gpgsign=false', '-C', repo, ...args], { env: GIT_ENV, encoding: 'utf8' }).trim()

// The stub install: the project directory gets a dependency directory with one marker file.
const INSTALL = "const fs = require('node:fs'); fs.mkdirSync('node_modules', { recursive: true }); fs.writeFileSync('node_modules/mode.txt', 'stub')"

// The baseline test and the hidden test both fail unless they run in `app` with the copy placed.
const BASELINE_TEST = `import { test } from 'node:test'
import assert from 'node:assert/strict'
import { basename } from 'node:path'
test('the baseline test runs in the project directory', () => assert.equal(basename(process.cwd()), 'app'))
`
const HIDDEN_TEST = `import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { value } from '../src/thing.mjs'
test('the dependency copy is placed', () => assert.ok(existsSync('node_modules/mode.txt')))
test('the oracle source is overlaid', () => assert.equal(value, 1))
`
const SOURCE_BASE = 'export const value = 0\n'
const SOURCE_ORACLE = 'export const value = 1\n'

const HIDDEN = 'app/test/thing.test.mjs'
const ORACLE = 'app/src/thing.mjs'

/** A harness root with the fixture target, two tasks and a checkout; returns the pieces and a runner. */
function fixture({ hiddenTest = HIDDEN_TEST, oracleFiles = { [ORACLE]: SOURCE_ORACLE }, contract = 'app/src/thing.mjs holds the value.\n' } = {}) {
  const repo = join(mkdtempSync(join(TMP, 'repo-')), 'checkout')
  const root = mkdtempSync(join(TMP, 'root-'))
  mkdirSync(repo, { recursive: true })
  git(repo, 'init', '-q', '-b', 'main')
  write(join(repo, 'app', 'lock.json'), '{}\n')
  write(join(repo, 'app', 'package.json'), `${JSON.stringify({ name: 'fixture-app', private: true, scripts: { test: 'node --test' } }, null, 2)}\n`)
  write(join(repo, 'app', 'src', 'thing.mjs'), SOURCE_BASE)
  write(join(repo, 'app', 'test', 'a.test.mjs'), BASELINE_TEST)
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'base')
  const base = git(repo, 'rev-parse', 'HEAD')
  for (const [path, text] of Object.entries(oracleFiles)) write(join(repo, path), text)
  write(join(repo, HIDDEN), hiddenTest)
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'feature')
  const commit = git(repo, 'rev-parse', 'HEAD')

  const declaration = {
    name: 'fixture',
    repo: { env: 'FIXTURE_REPO', default: join(repo, 'unused') },
    projectDir: 'app',
    node: '20.0.0',
    runner: 'node-test',
    install: { argv: ['node', '-e', INSTALL], inputs: ['app/lock.json'], dir: 'app/node_modules' },
    testFiles: ['app/test/**/*.test.mjs'],
    testPaths: ['app/test/**'],
    sourcePaths: ['app/src/**'],
    frozen: [],
    strip: [],
    requiredAllowed: [],
    staticTools: [],
    briefLine: 'fixture',
    checkCommit: base
  }
  write(join(root, 'targets', 'fixture', 'target.json'), `${JSON.stringify(declaration, null, 2)}\n`)
  for (const task of ['fx-1', 'fx-2']) {
    const manifest = {
      task,
      target: 'fixture',
      base,
      commit,
      hidden: [HIDDEN],
      oracle: Object.keys(oracleFiles),
      sha256: { [HIDDEN]: sha256(hiddenTest), ...Object.fromEntries(Object.entries(oracleFiles).map(([path, text]) => [path, sha256(text)])) }
    }
    write(join(root, 'tasks', task, 'task.json'), `${JSON.stringify(manifest, null, 2)}\n`)
    write(join(root, 'tasks', task, 'allowed.txt'), 'app/src/**\napp/test/**\n')
    write(join(root, 'tasks', task, 'brief.md'), 'Make the value one.\n\nfixture\n')
    write(join(root, 'tasks', task, 'contract.md'), contract)
  }

  const env = { PATH: process.env.PATH, HOME: TMP, FIXTURE_REPO: repo }
  const out = []
  const err = []
  const run = (...argv) => main(argv, { env, root, log: line => out.push(line), error: line => err.push(line) })
  const install = (...argv) => targetsMain(argv, { env, root, log: line => out.push(line), error: line => err.push(line) })
  const text = () => [...out, ...err].join('\n')
  return { repo, root, env, base, commit, run, install, out, err, text, target: () => loadTargets(root).fixture }
}

describe('oracle: the suite runs through the runner adapter in the project directory', () => {
  test('a missing dependency entry is not a pass, is not recorded, and names the install command', async () => {
    const f = fixture()
    assert.equal(await f.run('oracle', 'fx-1'), 1)
    assert.match(f.text(), /node bin\/targets\.mjs install fixture --task fx-1/)
    assert.ok(!f.out.some(line => /oracle check passed/.test(line)), f.text())
    const file = oracleCacheFile(f.root, f.target())
    const recorded = existsSync(file) ? Object.keys(JSON.parse(readFileSync(file, 'utf8'))) : []
    assert.deepEqual(recorded, [], 'a failed check records nothing')
  })

  test('with the dependency entry placed, the hidden and baseline tests pass from the project directory', async () => {
    const f = fixture()
    await f.run('oracle', 'fx-1')
    assert.equal(await f.install('install', 'fixture', '--task', 'fx-1'), 0, f.text())
    f.out.length = 0
    f.err.length = 0
    assert.equal(await f.run('oracle', 'fx-1'), 0, f.text())
    assert.deepEqual(f.out, ['fx-1: oracle check passed'])
  })

  test('runOracleSuite takes the target and reports every test it ran', async () => {
    const f = fixture()
    await f.run('materialize', 'fx-1')
    await f.run('oracle', 'fx-1')
    await f.install('install', 'fixture', '--task', 'fx-1')
    const snapshotDir = join(f.root, '.cache', 'fixture', 'snapshots', readdirSync(join(f.root, '.cache', 'fixture', 'snapshots'))[0])
    const manifest = JSON.parse(readFileSync(join(f.root, 'tasks', 'fx-1', 'task.json'), 'utf8'))
    const ran = runOracleSuite({
      manifest,
      target: f.target(),
      snapshotDir,
      materializedDir: join(f.root, '.cache', 'fixture', 'fx-1'),
      parentEnv: f.env,
      repoRoot: f.root,
      scratchBase: mkdtempSync(join(TMP, 'scratch-'))
    })
    assert.deepEqual(ran, { passed: true, output: '3 tests passed' })
  })
})

describe('precheck: the hidden tests fail without the oracle, and the contract names what they import', () => {
  const NEW_MODULE = 'app/src/confirm.mjs'
  const importing = (names, from) => `import { test } from 'node:test'\nimport { ${names} } from '${from}'\ntest('uses it', () => {})\n`

  /** Run the precheck of fx-1 once to build its snapshot, place the dependency entry, run again. */
  async function precheck(f) {
    await f.run('precheck', 'fx-1')
    assert.equal(await f.install('install', 'fixture', '--task', 'fx-1'), 0, f.text())
    f.out.length = 0
    f.err.length = 0
    return f.run('precheck', 'fx-1')
  }

  test('a task that still needs solving passes and prints a count, no test text', async () => {
    const f = fixture()
    assert.equal(await precheck(f), 0, f.text())
    assert.equal(f.out[0], 'fx-1: precheck: 1 of 2 hidden tests fail without the oracle files')
    assert.doesNotMatch(f.text(), /the oracle source is overlaid|the dependency copy is placed/)
  })

  test('a missing dependency entry fails and names the install command', async () => {
    const f = fixture()
    assert.equal(await f.run('precheck', 'fx-1'), 1)
    assert.match(f.text(), /fx-1: precheck FAILED: .*node bin\/targets\.mjs install fixture --task fx-1/)
  })

  test('a task whose snapshot already solves it fails and says so', async () => {
    const f = fixture({ hiddenTest: importing('value', '../src/thing.mjs') })
    assert.equal(await precheck(f), 1)
    assert.match(f.text(), /fx-1: precheck FAILED: the snapshot already solves the task/)
  })

  test('a module the contract leaves out fails, naming the task and the path', async () => {
    const f = fixture({ hiddenTest: importing('confirmMany', '../src/confirm.mjs'), oracleFiles: { [NEW_MODULE]: 'export const confirmMany = () => 1\n' } })
    assert.equal(await precheck(f), 1)
    assert.match(f.text(), new RegExp(`fx-1: contract\\.md does not name the module ${NEW_MODULE}`))
    assert.match(f.text(), /does not name confirmMany/)
  })

  test('a contract that names the module and the export passes', async () => {
    const f = fixture({
      hiddenTest: importing('confirmMany', '../src/confirm.mjs'),
      oracleFiles: { [NEW_MODULE]: 'export const confirmMany = () => 1\n' },
      contract: `## ${NEW_MODULE}\n\n- \`confirmMany(ids)\`\n`
    })
    assert.equal(await precheck(f), 0, f.text())
  })

  test('a new export of an existing module is checked too', async () => {
    const hiddenTest = importing('value, attendedCount', '../src/thing.mjs')
    const oracleFiles = { [ORACLE]: 'export const value = 1\nexport const attendedCount = () => 2\n' }
    const f = fixture({ hiddenTest, oracleFiles })
    assert.equal(await precheck(f), 1)
    assert.match(f.text(), new RegExp(`fx-1: contract\\.md does not name attendedCount, which ${HIDDEN} imports from ${ORACLE}`))
    assert.doesNotMatch(f.text(), /does not name value/)
    const named = fixture({ hiddenTest, oracleFiles, contract: 'app/src/thing.mjs adds `attendedCount()`.\n' })
    assert.equal(await precheck(named), 0, named.text())
  })

  test('a helper under the test paths is not asked of the contract', async () => {
    const helper = 'app/test/helper.mjs'
    const f = fixture({ hiddenTest: importing('help', './helper.mjs'), oracleFiles: { [helper]: 'export const help = 1\n' } })
    assert.equal(await precheck(f), 0, f.text())
  })

  test('it writes nothing to the oracle cache and leaves the oracle command as it was', async () => {
    const f = fixture()
    assert.equal(await precheck(f), 0, f.text())
    assert.ok(!existsSync(oracleCacheFile(f.root, f.target())), 'precheck recorded no oracle pass')
    f.out.length = 0
    assert.equal(await f.run('oracle', 'fx-1'), 0, f.text())
    assert.deepEqual(f.out, ['fx-1: oracle check passed'])
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(oracleCacheFile(f.root, f.target()), 'utf8'))), ['fx-1'])
  })

  test('`all` runs every task, and the usage line lists the command', async () => {
    const f = fixture()
    await f.run('precheck', 'all')
    await f.install('install', 'fixture', '--task', 'fx-1')
    f.out.length = 0
    f.err.length = 0
    assert.equal(await f.run('precheck', 'all'), 0, f.text())
    assert.deepEqual(f.out.filter(line => /precheck:/.test(line)).map(line => line.split(':')[0]), ['fx-1', 'fx-2'])
    f.err.length = 0
    assert.equal(await f.run('nope'), 2)
    assert.match(f.err[0], /precheck <task\|all>/)
  })
})

describe('oracle cache and snapshots are per target', () => {
  test('the cache file is <cacheDir>/oracle-cache.json, and a second run reuses the pass', async () => {
    const f = fixture()
    await f.run('oracle', 'fx-1')
    await f.install('install', 'fixture', '--task', 'fx-1')
    assert.equal(await f.run('oracle', 'fx-1'), 0, f.text())

    const file = oracleCacheFile(f.root, f.target())
    assert.equal(file, join(f.root, '.cache', 'fixture', 'oracle-cache.json'))
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(file, 'utf8'))), ['fx-1'])
    assert.ok(!existsSync(join(f.root, '.cache', 'kettle')), 'nothing was written under another target')

    f.out.length = 0
    assert.equal(await f.run('oracle', 'fx-1'), 0)
    assert.match(f.out[0], /reusing the cached pass/)
  })

  test('the snapshot of a base task is built from the base commit under the target cache', async () => {
    const f = fixture()
    await f.run('oracle', 'fx-1')
    const snapshots = join(f.root, '.cache', 'fixture', 'snapshots')
    const [id] = readdirSync(snapshots)
    assert.match(id, new RegExp(`^${f.base.slice(0, 12)}-[0-9a-f]{8}$`))
    assert.ok(existsSync(join(snapshots, id, 'app', 'src', 'thing.mjs')))
    assert.equal(readFileSync(join(snapshots, id, 'app', 'src', 'thing.mjs'), 'utf8'), SOURCE_BASE)
  })
})

describe('oracleCached: whether oracleCheck would reuse a pass, asked without running anything', () => {
  const manifest = { task: 'fx-1', snapshot: 's', hidden: ['a.test.mjs'], sha256: { 'a.test.mjs': 'a'.repeat(64) } }
  const dir = join(TMP, 'oracle-cached')
  const cacheFile = join(dir, 'oracle-cache.json')
  const pass = () => oracleCheck({ manifest, snapshotHash: 'h1', cacheFile, run: async () => ({ passed: true, output: '' }) })

  test('with no cache file it is false and no file appears', () => {
    const missing = join(dir, 'none', 'oracle-cache.json')
    assert.equal(oracleCached({ manifest, snapshotHash: 'h1', cacheFile: missing }), false)
    assert.equal(existsSync(missing), false)
    assert.equal(oracleCached({ manifest, snapshotHash: 'h1', cacheFile: undefined }), false)
  })

  test('after a cached pass it is true, and false for another snapshot hash or another manifest', async () => {
    assert.equal((await pass()).passed, true)
    const before = readFileSync(cacheFile)
    assert.equal(oracleCached({ manifest, snapshotHash: 'h1', cacheFile }), true)
    assert.deepEqual(readFileSync(cacheFile), before, 'a true answer writes nothing')
    assert.equal(oracleCached({ manifest, snapshotHash: 'h2', cacheFile }), false)
    assert.deepEqual(readFileSync(cacheFile), before, 'a false answer writes nothing')
    assert.equal(oracleCached({ manifest: { ...manifest, hidden: [] }, snapshotHash: 'h1', cacheFile }), false)
    assert.deepEqual(readFileSync(cacheFile), before)
  })

  test('it agrees with oracleCheck: a call that is true is the call that reuses the pass', async () => {
    const reused = await oracleCheck({ manifest, snapshotHash: 'h1', cacheFile, run: async () => { throw new Error('must not run') } })
    assert.equal(reused.cached, true)
  })
})

describe('a task id that is not T<n>', () => {
  test('materialize accepts it, and `all` means every directory under tasks/', async () => {
    const f = fixture()
    assert.equal(await f.run('materialize', 'fx-1'), 0, f.text())
    assert.deepEqual(readFileSync(join(f.root, '.cache', 'fixture', 'fx-1', ORACLE), 'utf8'), SOURCE_ORACLE)
    assert.ok(!existsSync(join(f.root, '.cache', 'fixture', 'fx-2')))
    assert.equal(await f.run('materialize', 'all'), 0, f.text())
    assert.ok(existsSync(join(f.root, '.cache', 'fixture', 'fx-2', HIDDEN)))
  })

  test('an id that is not a directory under tasks/ is refused with the list', async () => {
    const f = fixture()
    await assert.rejects(f.run('materialize', 'T1'), /T1 is not a task; use one of fx-1, fx-2 or "all"/)
    await assert.rejects(f.run('oracle', 'nope'), /use one of fx-1, fx-2/)
  })

  test('oracle accepts it, and `all` runs every task', async () => {
    const f = fixture()
    await f.run('oracle', 'all')
    await f.install('install', 'fixture', '--task', 'fx-1')
    f.out.length = 0
    f.err.length = 0
    assert.equal(await f.run('oracle', 'all'), 0, f.text())
    assert.deepEqual(f.out.map(line => line.split(':')[0]), ['fx-1', 'fx-2'])
  })

  test('grade oracle accepts it, and `all` grades every task', async () => {
    const f = fixture()
    await f.run('materialize', 'all')
    await f.run('oracle', 'all')
    await f.install('install', 'fixture', '--task', 'fx-1')
    const lines = []
    const code = gradeMain(['oracle', 'all', '--work-root', mkdtempSync(join(TMP, 'work-'))], {
      env: { ...f.env, CHRONOMETER_ROOT: f.root },
      log: line => lines.push(line)
    })
    assert.equal(code, 0, lines.join('\n'))
    assert.deepEqual(lines.filter(line => /oracle grade/.test(line)).map(line => line.split(':')[0]), ['fx-1', 'fx-2'])
    assert.ok(lines.every(line => !/not a defined task|not a task/.test(line)), lines.join('\n'))
  })
})

describe('validate', () => {
  test('prints the task count and the target count of the shipped catalog', async () => {
    const out = []
    assert.equal(await main(['validate'], { env: {}, log: line => out.push(line), error: line => out.push(line) }), 0, out.join('\n'))
    // kettle's ten, griddle-1 to griddle-6, and every other folder of tasks/ as an open task
    const folders = readdirSync(join(CODE_ROOT, 'tasks'), { withFileTypes: true }).filter(entry => entry.isDirectory()).length
    assert.equal(folders >= 16, true)
    assert.deepEqual(out, [`catalog valid: ${folders} tasks, 2 targets`])
  })
})

describe('failureLines: why each failing test failed, when the runner said', () => {
  test('one indented line per failing test with a reason, in the order of the failures', () => {
    const reasons = new Map([['b', 'Error: Test timed out in 5000ms.'], ['a', 'expected 1 to be 2'], ['passed', 'ignored']])
    assert.equal(failureLines(['a', 'c', 'b'], reasons), '  a: expected 1 to be 2\n  b: Error: Test timed out in 5000ms.\n')
  })

  test('nothing when the runner gave no reason', () => {
    assert.equal(failureLines(['a'], new Map()), '')
    assert.equal(failureLines(['a']), '')
  })
})

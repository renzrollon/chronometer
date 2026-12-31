// The probes of a review, lib/probe.mjs (answer-review "A probe is one new test file that the runner
// picks up" to "An assertion is told by the kind of error").
//
//   probeProblem({ path, text, target, snapshotDir, answerDir, contract, entry })
//     why a probe may not run, or null. `answerDir` is a checkout of the answer; `contract` is the text
//     of the task's contract, '' for an open task; `entry` is the task's list of entry files.
//   runProbes({ root, runDir, snapshotDir, target, probes, scratchDir, timeoutMs, env })
//     an async iterable of one { id, status, reason } for each of `probes` ({ id, path, text }), in
//     their order, as each run ends. The copies lie under `scratchDir`.
//
// Everything is a throwaway harness root under os.tmpdir(): one target on `node-test`, its snapshot,
// and a stored run made the way the driver stores it. No griddle test runs here.

import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { depsEntryDir, depsKey, inputsFromSnapshot, nodeMajorOf } from '../lib/deps.mjs'
import { gradingEnv } from '../lib/env.mjs'
import { probeProblem, runProbes } from '../lib/probe.mjs'
import { git, initBaseline, writeBundle } from '../lib/workdir.mjs'

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'chrono-probe-test-')))
after(() => rmSync(TMP, { recursive: true, force: true }))

const TARGET = {
  name: 'fxp',
  repo: { env: 'FXP_REPO', default: '~/chrono-fxp-not-there' },
  projectDir: '.',
  node: '20.0.0',
  runner: 'node-test',
  install: null,
  testFiles: ['test/**/*.test.mjs'],
  testPaths: ['test/**'],
  sourcePaths: ['src/**'],
  frozen: ['config.json'],
  strip: [],
  requiredAllowed: [],
  staticTools: [],
  briefLine: 'tests required',
  checkCommit: 'a'.repeat(40)
}

const PACKAGE = {
  name: 'fxp',
  type: 'module',
  scripts: { test: 'node --test' },
  dependencies: { dep: '1.0.0' },
  devDependencies: { '@scope/dev': '1.0.0' },
  peerDependencies: { 'dep-peer': '1.0.0' },
  optionalDependencies: { 'dep-opt': '1.0.0' }
}

const SNAPSHOT = {
  'package.json': `${JSON.stringify(PACKAGE)}\n`,
  'lock.json': '{}\n',
  'config.json': '{ "limit": 5 }\n',
  '.gitignore': '*.log\n',
  'src/low.mjs': 'export function low(grams, level) {\n  return grams <= level\n}\n',
  'src/gone.mjs': 'export const gone = 1\n',
  'src/rates.json': '{ "rate": 2 }\n',
  'test/low.test.mjs': "import test from 'node:test'\ntest('base', () => {})\n",
  'test/probe-base.test.mjs': "import test from 'node:test'\ntest('base', () => {})\n",
  'test/helpers/stock.mjs': 'export const stock = () => 3\n'
}

function writeTree(dir, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
}

// --- the policy ------------------------------------------------------------------------------

describe('which probes may run', () => {
  const snapshotDir = join(TMP, 'policy', 'snapshot')
  const answerDir = join(TMP, 'policy', 'answer')
  const PROBE = 'test/probe-p1.test.mjs'
  const inTest = body => `import test from 'node:test'\ntest('probe', async () => {\n  ${body}\n})\n`
  const atTop = line => `${line}\n${inTest('')}`
  const problem = (text, more = {}) => probeProblem({ path: PROBE, text, target: TARGET, snapshotDir, answerDir, contract: '', entry: [], ...more })
  const refused = (text, pattern, more) => assert.match(String(problem(text, more)), pattern, text)
  const allowed = (text, more) => assert.equal(problem(text, more), null, text)

  before(() => {
    writeTree(snapshotDir, SNAPSHOT)
    cpSync(snapshotDir, answerDir, { recursive: true })
    writeTree(answerDir, {
      'package.json': `${JSON.stringify({ ...PACKAGE, dependencies: { ...PACKAGE.dependencies, 'answer-only': '1.0.0' } })}\n`,
      'src/bulk.mjs': 'export const bulkConfirm = () => true\nexport const bulkCancel = () => true\n',
      'src/stock/new-module.mjs': 'export const x = 1\n',
      'src/routes/bulk.mjs': 'export const route = 1\n',
      'src/new-rates.json': '{}\n',
      'scripts/new.mjs': 'export const x = 1\n',
      'test/helpers/new-fixture.mjs': 'export const fixture = 1\n',
      'test/fixtures/new.json': '{}\n',
      'test/probe-old.test.mjs': 'kept\n'
    })
    symlinkSync(join(TMP, 'policy', 'nowhere'), join(answerDir, 'test', 'probe-link.test.mjs'))
  })

  it('A probe that leans on the answer\'s own module: refused by every way of loading it, and the module is named', () => {
    for (const line of [
      "import { bulkConfirm } from '../src/bulk.mjs'",
      "import * as bulk from '../src/bulk.mjs'",
      "import '../src/bulk.mjs'",
      "export * from '../src/bulk.mjs'",
      "const bulk = require('../src/bulk.mjs')",
      "vi.mock('../src/bulk.mjs')"
    ]) refused(atTop(line), /bulk/)
    refused(inTest("await import('../src/bulk.mjs')"), /bulk/)
    refused(inTest('await import(`../src/bulk.mjs`)'), /bulk/)
    refused(atTop("import x from '../../outside.mjs'"), /outside/)
  })

  it('The answer\'s own module through an alias: an import, a mock and import() are refused and named', () => {
    const named = /@\/stock\/new-module/
    refused(atTop("import { x } from '@/stock/new-module'"), named)
    refused(atTop("vi.mock('@/stock/new-module')"), named)
    refused(inTest("await import('@/stock/new-module')"), named)
  })

  it('a specifier that is no built-in and no listed package is refused, whatever its form', () => {
    for (const specifier of ['#internal/low', 'https://example.invalid/x.mjs', 'file:///etc/hosts', join(snapshotDir, 'src', 'low.mjs'), 'fxp', 'fxp/src/low.mjs', 'left-pad', 'dep-other', 'answer-only', 'node:no-such-builtin']) {
      assert.ok(String(problem(atTop(`import x from '${specifier}'`))).includes(specifier), specifier)
    }
  })

  it('A path that is no literal: a variable, a template with an expression and the other computed loaders are refused', () => {
    const literal = /literal/i
    refused(inTest("const name = '../src/low.mjs'\n  await import(name)"), literal)
    refused(inTest("const name = 'low'\n  await import(`../src/${name}.mjs`)"), literal)
    refused(inTest("const name = '../src/low.mjs'\n  require(name)"), literal)
    refused(inTest("const name = '../src/low.mjs'\n  vi.mock(name)"), literal)
    refused(atTop("import { createRequire } from 'node:module'"), /createRequire/)
    refused(inTest("import.meta.glob('../src/*.mjs')"), /import\.meta\.glob/)
    refused(inTest("await import(import.meta.resolve('../src/low.mjs'))"), /literal|import\.meta\.resolve/i)
    refused(inTest("import.meta.resolve('../src/low.mjs')"), /import\.meta\.resolve/)
  })

  it('A test helper the answer added, and a data file the answer added, are refused and named', () => {
    refused(atTop("import { fixture } from './helpers/new-fixture.mjs'"), /new-fixture/)
    refused(inTest("await import('./helpers/new-fixture.mjs')"), /new-fixture/)
    refused(atTop("import data from './fixtures/new.json' with { type: 'json' }"), /new\.json/)
    refused(atTop("import rates from '../src/new-rates.json' with { type: 'json' }"), /new-rates/)
    refused(atTop("import { fixture } from './helpers/new-fixture.mjs'"), /new-fixture/, { contract: 'Add `src/bulk.mjs`.' })
  })

  it('Built-ins and listed packages are allowed, and so is every file the snapshot holds', () => {
    allowed([
      "import test from 'node:test'",
      "import assert from 'node:assert/strict'",
      "import { readFileSync } from 'fs'",
      "import dep from 'dep'",
      "import dev from '@scope/dev'",
      "import peer from 'dep-peer'",
      "import opt from 'dep-opt'",
      "import { low } from '../src/low.mjs'",
      "import { stock } from './helpers/stock.mjs'",
      "import rates from '../src/rates.json' with { type: 'json' }",
      "// import { bulkConfirm } from '../src/bulk.mjs'",
      "test('probe', () => assert.ok(low(1, 2)))"
    ].join('\n'))
  })

  it('a name the snapshot\'s module does not export is refused, unless the contract names it', () => {
    const text = atTop("import { low, lowest } from '../src/low.mjs'")
    refused(text, /lowest/)
    allowed(text, { contract: 'Export `lowest` from `src/low.mjs`.' })
  })

  it('An entry file is allowed by a dynamic import() in a test, and a static import of it is refused', () => {
    const more = { entry: ['src/routes/bulk.mjs'] }
    allowed(inTest("const { route } = await import('../src/routes/bulk.mjs')"), more)
    refused(atTop("import { route } from '../src/routes/bulk.mjs'"), /entry|static/i, more)
    refused(atTop("import '../src/routes/bulk.mjs'"), /entry|static/i, more)
    refused(inTest("await import('../src/bulk.mjs')"), /bulk/, more)
  })

  it('a task with a contract: the module the contract names is allowed, and no other the snapshot lacks', () => {
    const contract = 'Add the module `src/bulk.mjs`, which exports `bulkConfirm`.'
    const text = atTop("import { bulkConfirm } from '../src/bulk.mjs'")
    allowed(text, { contract })
    refused(text, /bulk/)
    refused(atTop("import { bulkCancel } from '../src/bulk.mjs'"), /bulkCancel/, { contract })
    refused(atTop("import { x } from '../src/stock/new-module.mjs'"), /new-module/, { contract })
    refused(atTop("import { x } from '../scripts/new.mjs'"), /scripts\/new/, { contract })
  })

  it('the package.json that counts is that of the target\'s project directory', () => {
    const snapshot = join(TMP, 'policy', 'nested')
    writeTree(snapshot, {
      'package.json': JSON.stringify({ dependencies: { 'root-only': '1.0.0' } }),
      'app/package.json': JSON.stringify({ dependencies: { 'app-only': '1.0.0' } })
    })
    const target = { ...TARGET, projectDir: 'app', testFiles: ['app/test/**/*.test.mjs'], testPaths: ['app/test/**'], sourcePaths: ['app/src/**'] }
    const more = { path: 'app/test/probe-p1.test.mjs', target, snapshotDir: snapshot, answerDir: snapshot }
    allowed(atTop("import a from 'app-only'"), more)
    refused(atTop("import r from 'root-only'"), /root-only/, more)
  })

  it('A probe that would replace a file of the answer or of the snapshot is refused', () => {
    const text = inTest('')
    refused(text, /probe-old/, { path: 'test/probe-old.test.mjs' })
    refused(text, /probe-link/, { path: 'test/probe-link.test.mjs' })
    refused(text, /probe-base/, { path: 'test/probe-base.test.mjs' })
    // The answer deleted the snapshot's file: the path is still not a new one.
    rmSync(join(answerDir, 'test', 'probe-base.test.mjs'))
    refused(text, /probe-base/, { path: 'test/probe-base.test.mjs' })
    assert.equal(readFileSync(join(answerDir, 'test', 'probe-old.test.mjs'), 'utf8'), 'kept\n')
  })

  it('A probe outside the test paths is refused, also by a path that only begins inside them', () => {
    for (const path of ['src/inventory.mjs', 'src/probe-p1.test.mjs', 'test/../src/probe-p1.test.mjs', '../test/probe-p1.test.mjs', join(answerDir, 'test', 'probe-abs.test.mjs')]) {
      assert.equal(typeof problem(inTest(''), { path }), 'string', path)
    }
    allowed(inTest(''), { path: 'test/new-folder/probe-p1.test.mjs' })
  })

  it('A probe the runner would not pick up, and a name that does not begin with probe-, are refused', () => {
    refused(inTest(''), /test file pattern/i, { path: 'test/probe-stock.mjs' })
    refused(inTest(''), /probe-/, { path: 'test/stock.test.mjs' })
    refused(inTest(''), /probe-/, { path: 'test/probe-dir/stock.test.mjs' })
  })

  it('A probe written from a replaced name is refused', () => {
    refused(inTest("const change = '[redacted]'"), /replaced name/i)
    refused(`${inTest('')}// see [redacted] D5\n`, /replaced name/i)
  })
})

// --- runs ------------------------------------------------------------------------------------

/** A harness root with the target and its snapshot, and the call's environment on a disposable runner. */
function harness(name, { target = TARGET } = {}) {
  const base = join(TMP, name)
  const root = join(base, 'root')
  const snapshotDir = join(root, '.cache', 'fxp', 'snapshots', 'base')
  writeTree(root, { 'targets/fxp/target.json': JSON.stringify(target) })
  writeTree(snapshotDir, SNAPSHOT)
  const home = join(base, 'home')
  mkdirSync(home)
  const env = { PATH: process.env.PATH, HOME: home, TMPDIR: tmpdir(), CHRONOMETER_DISPOSABLE_RUNNER: '1' }
  return { base, root, snapshotDir, target, home, env, scratchDir: join(base, 'scratch') }
}

/** Store one run: what the answer left is the snapshot with `files` written, `remove` removed and `links` made. */
function storeRun(h, { files = {}, remove = [], links = {} } = {}) {
  const dir = mkdtempSync(join(h.base, 'work-'))
  const { sha: baseline } = initBaseline({ snapshotDir: h.snapshotDir, workDir: dir })
  const commit = subject => { git(dir, ['add', '-A']); git(dir, ['commit', '--quiet', '--allow-empty', '-m', subject]); return git(dir, ['rev-parse', 'HEAD']) }
  const gradingBase = commit('scaffold')
  for (const path of remove) rmSync(join(dir, path), { recursive: true })
  writeTree(dir, files)
  for (const [path, to] of Object.entries(links)) symlinkSync(to, join(dir, path))
  const head = commit('feat: answer')
  const runDir = join(h.root, 'runs', '2026-01-01T00-00-00-000Z', 'fxp-1', 'vibe', '1')
  writeTree(runDir, { 'meta.json': JSON.stringify({ task: 'fxp-1', arm: 'vibe', baseline, gradingBase, head, commits: [] }) })
  writeBundle({ dir, baseline, out: join(runDir, 'run.bundle') })
  return { runDir }
}

const HEADER = [
  "import test, { describe } from 'node:test'",
  "import assert from 'node:assert/strict'",
  "import { spawn } from 'node:child_process'",
  "import { existsSync, readFileSync, writeFileSync } from 'node:fs'",
  "const note = (name, value) => writeFileSync(`${process.env.HOME}/${name}`, String(value))",
  ''
].join('\n')
const probe = (id, body, path = `test/probe-${id.toLowerCase()}.test.mjs`) => ({ id, path, text: `${HEADER}${body}\n` })
const testing = (id, body) => probe(id, `test('probe', async () => {\n${body}\n})`)

const probesOf = (h, stored, probes, more = {}) =>
  runProbes({ root: h.root, runDir: stored.runDir, snapshotDir: h.snapshotDir, target: h.target, probes, scratchDir: h.scratchDir, timeoutMs: 60_000, env: h.env, ...more })

async function results(h, stored, probes, more) {
  const all = []
  for await (const result of probesOf(h, stored, probes, more)) all.push(result)
  return all
}

const statuses = all => all.map(({ id, status }) => `${id} ${status}`)
const left = h => (existsSync(h.scratchDir) ? readdirSync(h.scratchDir) : [])
const noted = (h, name) => readFileSync(join(h.home, name), 'utf8')

/** Whether the process is still there; one that has ended and is not yet reaped may still count, so callers wait. */
const alive = pid => { try { process.kill(pid, 0); return true } catch (error) { return error.code !== 'ESRCH' } }
async function gone(pid, limitMs = 5000) {
  const end = Date.now() + limitMs
  while (alive(pid)) {
    if (Date.now() > end) return false
    await sleep(50)
  }
  return true
}
const SPAWN_CHILD = name => `const child = spawn('sleep', ['600'], { stdio: 'ignore' })\nchild.unref()\nnote('${name}', child.pid)`
const HANG = 'await new Promise(done => setTimeout(done, 600_000))'

describe('how a probe runs', () => {
  it('A probe runs without the token, with TMPDIR passed on when set, in a copy under the scratch directory', async () => {
    const h = harness('environment')
    const stored = storeRun(h)
    const temp = join(h.base, 'temp')
    mkdirSync(temp)
    const env = { ...h.env, TMPDIR: temp, CLAUDE_CODE_OAUTH_TOKEN: 'secret-1', ANTHROPIC_API_KEY: 'secret-2', MY_AUTH_VAR: 'secret-3' }
    const record = name => testing('P1', `note('${name}', JSON.stringify({ env: process.env, cwd: process.cwd() }))`)
    assert.deepEqual(statuses(await results(h, stored, [record('set')], { env })), ['P1 not-shown'])
    const set = JSON.parse(noted(h, 'set'))
    assert.doesNotMatch(JSON.stringify(set.env), /secret-/)
    assert.equal(set.env.TMPDIR, temp)
    assert.ok(set.cwd.startsWith(`${h.scratchDir}/`), set.cwd)

    const { TMPDIR, ...without } = h.env
    await results(h, stored, [record('unset')], { env: without })
    assert.equal(JSON.parse(noted(h, 'unset')).env.TMPDIR, undefined)
  })

  it('a scratch directory inside a protected root is refused, and no code runs', async () => {
    const h = harness('protected')
    const stored = storeRun(h)
    await assert.rejects(results(h, stored, [testing('P1', "note('ran', 1)")], { scratchDir: join(h.root, '.cache', 'scratch') }), /protected root/)
    assert.equal(existsSync(join(h.home, 'ran')), false)
  })

  it('A probe runs on the answer as it was written, with the frozen files restored', async () => {
    const h = harness('as-written')
    const stored = storeRun(h, {
      files: { 'src/by.mjs': "export const by = 'made with superpowers'\n", 'config.json': '{ "limit": 99 }\n' }
    })
    // src/by.mjs is the answer's own module, which the policy would refuse; the run does not judge that.
    const all = await results(h, stored, [testing('P1', [
      "assert.equal(readFileSync('src/by.mjs', 'utf8'), \"export const by = 'made with superpowers'\\n\")",
      "assert.deepEqual(JSON.parse(readFileSync('config.json', 'utf8')), { limit: 5 })"
    ].join('\n'))])
    assert.deepEqual(statuses(all), ['P1 not-shown'], all[0]?.reason)
  })

  it('A test folder that is a link: nothing is written through it, and the problem is undecided', async () => {
    const h = harness('linked')
    const outside = join(h.base, 'outside')
    mkdirSync(outside)
    const stored = storeRun(h, { remove: ['test'], links: { test: outside } })
    const all = await results(h, stored, [testing('P1', "note('ran', 1)")])
    assert.deepEqual(statuses(all), ['P1 undecided'])
    assert.match(all[0].reason, /link/i)
    assert.deepEqual(readdirSync(outside), [])
    assert.equal(existsSync(join(h.home, 'ran')), false)
    assert.deepEqual(left(h), [])
  })

  it('One probe cannot change what the next one sees, and each result comes before the next probe runs', async () => {
    const h = harness('apart')
    const stored = storeRun(h)
    const probes = [
      testing('P1', "writeFileSync('left.log', 'x')\nwriteFileSync('src/low.mjs', 'changed')\nnote('first', 1)"),
      testing('P2', "note('second', 1)\nassert.equal(existsSync('left.log'), false)\nassert.equal(existsSync('test/probe-p1.test.mjs'), false)\nassert.match(readFileSync('src/low.mjs', 'utf8'), /grams <= level/)")
    ]
    const seen = []
    for await (const result of probesOf(h, stored, probes)) {
      seen.push({ id: result.id, status: result.status, second: existsSync(join(h.home, 'second')) })
    }
    assert.deepEqual(seen, [{ id: 'P1', status: 'not-shown', second: false }, { id: 'P2', status: 'not-shown', second: true }])
  })

  it('Nothing of a probe run is left behind: no copy and no process, after a pass, a failure and a time limit', async () => {
    const h = harness('left-behind')
    const stored = storeRun(h)
    const runBefore = readdirSync(stored.runDir).sort()
    const pids = () => ['passed', 'failed', 'hung'].filter(name => existsSync(join(h.home, name))).map(name => Number(noted(h, name)))
    try {
      const all = await results(h, stored, [
        testing('P1', SPAWN_CHILD('passed')),
        testing('P2', `${SPAWN_CHILD('failed')}\nassert.equal(1, 2)`),
        testing('P3', `${SPAWN_CHILD('hung')}\n${HANG}`)
      ], { timeoutMs: 5000 })
      assert.deepEqual(statuses(all), ['P1 not-shown', 'P2 shown', 'P3 undecided'])
      assert.match(all[2].reason, /time limit|timed out/i)
      assert.equal(pids().length, 3)
      for (const pid of pids()) assert.equal(await gone(pid), true, `process ${pid} is still running`)
      assert.deepEqual(left(h), [])
      assert.deepEqual(readdirSync(stored.runDir).sort(), runBefore)
    } finally {
      for (const pid of pids()) { try { process.kill(pid, 'SIGKILL') } catch { /* it has ended, as it should */ } }
    }
  })
})

describe('the dependency folder of a probe copy', () => {
  const target = { ...TARGET, install: { argv: ['node', '-e', '0'], inputs: ['lock.json'], dir: 'node_modules' } }

  /** A harness whose cache holds a small entry for the snapshot, as `targets install` would leave it. */
  function installed(name) {
    const h = harness(name, { target })
    const key = depsKey({ target, inputs: inputsFromSnapshot({ target, snapshotDir: h.snapshotDir }), nodeMajor: nodeMajorOf(gradingEnv({ parentEnv: h.env })) })
    const entry = depsEntryDir({ root: h.root, target, key })
    writeTree(entry, {
      'node_modules/dep/package.json': '{ "name": "dep", "type": "module", "main": "index.js" }\n',
      'node_modules/dep/index.js': 'export default 7\n'
    })
    return { ...h, entry }
  }
  const uses = body => `const { default: dep } = await import('dep')\nassert.equal(dep, 7)\n${body}`

  it('is carried from one probe copy to the next, and the cache entry stays as it was', async () => {
    const h = installed('carried')
    const stored = storeRun(h)
    const all = await results(h, stored, [
      testing('P1', uses("writeFileSync('node_modules/mark', '1')")),
      testing('P2', uses("assert.equal(existsSync('node_modules/mark'), true)"))
    ])
    assert.deepEqual(statuses(all), ['P1 not-shown', 'P2 not-shown'], all.map(r => r.reason).join('; '))
    assert.deepEqual(readdirSync(join(h.entry, 'node_modules')), ['dep'])
    assert.deepEqual(left(h), [])
  })

  it('is copied anew after a probe that was stopped', async () => {
    const h = installed('stopped')
    const stored = storeRun(h)
    const all = await results(h, stored, [
      testing('P1', uses(`writeFileSync('node_modules/mark', '1')\nwriteFileSync('node_modules/dep/index.js', 'half written')\n${HANG}`)),
      testing('P2', uses("assert.equal(existsSync('node_modules/mark'), false)"))
    ], { timeoutMs: 5000 })
    assert.deepEqual(statuses(all), ['P1 undecided', 'P2 not-shown'], all.map(r => r.reason).join('; '))
    assert.deepEqual(readdirSync(join(h.entry, 'node_modules')), ['dep'])
    assert.equal(readFileSync(join(h.entry, 'node_modules', 'dep', 'index.js'), 'utf8'), 'export default 7\n')
    assert.deepEqual(left(h), [])
  })
})

describe('off the runner, probes wait', () => {
  it('runs no code of the answer unless the call\'s environment says the runner is disposable', async () => {
    const h = harness('off-runner')
    const stored = storeRun(h)
    const probes = [testing('P1', "note('ran', 1)"), testing('P2', "note('ran', 2)")]
    const { CHRONOMETER_DISPOSABLE_RUNNER, ...without } = h.env
    const own = process.env.CHRONOMETER_DISPOSABLE_RUNNER
    // The parent process saying yes is not the call saying yes.
    process.env.CHRONOMETER_DISPOSABLE_RUNNER = '1'
    try {
      for (const env of [without, { ...without, CHRONOMETER_DISPOSABLE_RUNNER: '0' }, { ...without, CHRONOMETER_DISPOSABLE_RUNNER: 'true' }]) {
        for (const result of await results(h, stored, probes, { env })) {
          assert.equal(result.status, 'undecided')
          assert.match(result.reason, /not run/i)
        }
        assert.equal(existsSync(join(h.home, 'ran')), false)
        assert.deepEqual(left(h), [])
      }
    } finally {
      if (own === undefined) delete process.env.CHRONOMETER_DISPOSABLE_RUNNER
      else process.env.CHRONOMETER_DISPOSABLE_RUNNER = own
    }
  })
})

describe('a probe\'s result is read mechanically', () => {
  const PROBES = [
    testing('fails', "const { low } = await import('../src/low.mjs')\nassert.equal(low(5, 5), true)"),
    testing('message', "assert.equal(200, 422, 'the second request is accepted')"),
    testing('imitates', "throw new Error('AssertionError: expected 1 to be 2')"),
    testing('passes', "const { low } = await import('../src/low.mjs')\nassert.equal(low(1, 5), true)"),
    probe('outside', "test('probe', () => {})\nsetTimeout(() => { throw new Error('outside any test') }, 50)"),
    probe('load', "import { gone } from '../src/gone.mjs'\ntest('probe', () => assert.equal(gone, 1))"),
    testing('type', "const order = undefined\nassert.equal(order.total, 0)"),
    probe('skipped', "test('one', () => {})\ntest('two', { skip: true }, () => {})"),
    probe('todo', "test.todo('one', () => assert.equal(1, 2))"),
    probe('empty', ''),
    probe('suite', "describe('nothing', () => {})"),
    probe('both', "test('one', () => assert.equal(1, 2))\ntest('two', () => { throw new TypeError('broken set-up') })"),
    probe('mixed', "test('one', () => {})\ntest('two', () => assert.equal(1, 2, 'two differ'))")
  ]
  const byId = new Map()

  before(async () => {
    const h = harness('results')
    const stored = storeRun(h, { remove: ['src/gone.mjs'], files: { 'src/low.mjs': 'export function low(grams, level) {\n  return grams < level\n}\n' } })
    const all = await results(h, stored, PROBES)
    assert.deepEqual(all.map(r => r.id), PROBES.map(p => p.id))
    for (const result of all) byId.set(result.id, result)
  })

  const is = (id, status, reason) => {
    const result = byId.get(id)
    assert.equal(result.status, status, `${id}: ${result.reason}`)
    if (reason) assert.match(result.reason, reason, id)
  }

  it('An assertion fails: shown, with the first line of the failure', () => is('fails', 'shown', /^Expected values to be strictly equal:$/))
  it('An assertion with a message of its own: shown, with that line', () => is('message', 'shown', /^the second request is accepted$/))
  it('A message that only reads like an assertion: undecided', () => is('imitates', 'undecided', /AssertionError: expected 1 to be 2/))
  it('The probe passes: not-shown', () => is('passes', 'not-shown'))
  it('The runner fails after the tests passed: undecided, with the exit code', () => is('outside', 'undecided', /exit\D{0,20}1\b/i))
  it('The probe does not load: undecided, naming the error', () => is('load', 'undecided', /ERR_MODULE_NOT_FOUND|Cannot find module/))
  it('An error that is no assertion: undecided', () => is('type', 'undecided', /Cannot read properties/))
  it('a skipped test, a todo test, a file with no test and a suite with none are undecided, never not-shown or shown', () => {
    for (const id of ['skipped', 'todo', 'empty', 'suite']) {
      is(id, 'undecided')
      assert.ok(byId.get(id).reason, `${id} gives no reason`)
    }
  })
  it('one assertion beside one crash is undecided', () => is('both', 'undecided'))
  it('one assertion beside a passing test is shown, with the line of the failed one', () => is('mixed', 'shown', /^two differ$/))
})

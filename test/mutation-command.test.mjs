// The command bin/mutation.mjs over stored runs (outcome-grading "Mutation score"): which runs a name
// stands for, what it writes beside each, what it leaves alone, and what an interrupt leaves behind.
//
// Everything is a throwaway harness root under os.tmpdir(): one target with no install, one task, its
// snapshot, and stored runs made the way the driver stores them (a baseline, a scaffold commit, the
// arm's commit, then meta.json and run.bundle).

import { after, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

import { main } from '../bin/mutation.mjs'
import { DEFAULT_MAX_FAULTS, MUTATION_SCHEMA } from '../lib/mutation-run.mjs'
import { git, initBaseline, writeBundle } from '../lib/workdir.mjs'

const COMMAND = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'bin', 'mutation.mjs')
const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'chrono-mutation-command-')))
after(() => rmSync(TMP, { recursive: true, force: true }))

const TASK = 'fxm-1'
const STAMP = '2026-01-01T00-00-00-000Z'
const TARGET = {
  name: 'fxm',
  repo: { env: 'FXM_REPO', default: '~/chrono-fxm-not-there' },
  projectDir: '.',
  node: '20.0.0',
  runner: 'node-test',
  install: null,
  testFiles: ['test/**/*.test.mjs'],
  testPaths: ['test/**'],
  sourcePaths: ['src/**'],
  frozen: [],
  strip: [],
  requiredAllowed: [],
  staticTools: [],
  briefLine: 'tests required',
  checkCommit: 'a'.repeat(40)
}
const LOW = 'export function low(grams, level) {\n  return grams <= level\n}\n'
const testOf = body => `import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { low } from '../src/low.mjs'\n${body}\n`
const EDGES = testOf("test('edges', () => { assert.equal(low(5, 5), true); assert.equal(low(6, 5), false) })")
const INSIDE = testOf("test('inside', () => assert.equal(low(1, 5), true))")

function writeTree(dir, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
}

/** A harness root with the target, the task and its snapshot, whose `scripts.test` is `testCommand`. */
function harness(name, { testCommand = 'node --test' } = {}) {
  const base = join(TMP, name)
  const root = join(base, 'root')
  const snapshotDir = join(root, '.cache', 'fxm', 'snapshots', 'base')
  writeTree(root, {
    'targets/fxm/target.json': JSON.stringify(TARGET),
    [`tasks/${TASK}/task.json`]: JSON.stringify({ task: TASK, target: 'fxm', snapshot: 'base', hidden: [], oracle: [], sha256: {} }),
    [`tasks/${TASK}/allowed.txt`]: 'src/**\ntest/**\n',
    'phases/fxm-main.json': JSON.stringify({ id: 'fxm-main' })
  })
  writeTree(snapshotDir, { 'package.json': `${JSON.stringify({ type: 'module', scripts: { test: testCommand } })}\n` })
  const home = join(base, 'home')
  mkdirSync(home)
  const env = { PATH: process.env.PATH, HOME: home, TMPDIR: tmpdir(), CHRONOMETER_ROOT: root, CHRONOMETER_DISPOSABLE_RUNNER: '1' }
  return { base, root, snapshotDir, home, env, workRoot: join(base, 'scratch') }
}

/** Store one run of the task: what the arm left is `files`, on top of a scaffold that is not the arm's. `meta` adds to its meta.json. */
function storeRun(h, { arm, files, meta = {} }) {
  const dir = join(h.base, `work-${arm}`)
  const { sha: baseline } = initBaseline({ snapshotDir: h.snapshotDir, workDir: dir })
  const commit = subject => { git(dir, ['add', '-A']); git(dir, ['commit', '--quiet', '-m', subject]); return git(dir, ['rev-parse', 'HEAD']) }
  writeTree(dir, { 'src/scaffold.mjs': 'export const scaffold = n => n > 1\n' })
  const gradingBase = commit('scaffold')
  writeTree(dir, files)
  const head = commit('feat: low')
  const runDir = join(h.root, 'runs', STAMP, TASK, arm, '1')
  writeTree(runDir, { 'meta.json': JSON.stringify({ task: TASK, arm, baseline, gradingBase, head, commits: [], ...meta }) })
  writeBundle({ dir, baseline, out: join(runDir, 'run.bundle') })
  return { runDir, gradingBase, file: join(runDir, 'mutation.json') }
}

const ledger = (h, rows) => writeTree(h.root, { 'results/runs.jsonl': rows.map(row => `${JSON.stringify({ task: TASK, rep: 1, ...row })}\n`).join('') })

async function command(h, ...argv) {
  const said = []
  const code = await main([...argv, '--work-root', h.workRoot], { env: h.env, log: line => said.push(line) })
  return { code, said }
}

const read = file => JSON.parse(readFileSync(file, 'utf8'))

describe('measuring stored runs', () => {
  it('by run directory: the record is written beside meta.json, a second call leaves it, --force measures again', async () => {
    const h = harness('by-dir')
    const run = storeRun(h, { arm: 'vibe', files: { 'src/low.mjs': LOW, 'test/low.test.mjs': INSIDE } })
    const first = await command(h, run.runDir)
    assert.deepEqual(first, { code: 0, said: [`${run.runDir}: 0 of 1 planted faults noticed`] })
    const record = read(run.file)
    assert.deepEqual(record, {
      schema: MUTATION_SCHEMA,
      base: run.gradingBase,
      max: DEFAULT_MAX_FAULTS,
      skippedLinks: 0,
      status: 'observed',
      candidates: 1,
      planted: 1,
      caught: 0,
      score: 0,
      unjudged: 0,
      timeouts: 0,
      missed: [{ path: 'src/low.mjs', line: 2, column: 15, length: 2, rule: 'boundary', from: '<=', to: '<' }]
    })
    assert.deepEqual(readdirSync(h.workRoot), [], 'the scratch directory is removed')

    writeFileSync(run.file, '{ "mark": 1 }\n')
    assert.deepEqual(await command(h, run.runDir), { code: 0, said: [`${run.runDir}: already measured`] })
    assert.deepEqual(read(run.file), { mark: 1 })
    assert.equal((await command(h, run.runDir, '--force', '--max', '1')).code, 0)
    assert.deepEqual(read(run.file), { ...record, max: 1 })
  })

  it('by phase id: every row of that phase with a stored run is measured, and a row without one is named', async () => {
    const h = harness('by-phase')
    const vibe = storeRun(h, { arm: 'vibe', files: { 'src/low.mjs': LOW, 'test/low.test.mjs': INSIDE } })
    const interlock = storeRun(h, { arm: 'interlock', files: { 'src/low.mjs': LOW, 'test/low.test.mjs': EDGES } })
    const other = storeRun(h, { arm: 'openspec', files: { 'src/low.mjs': LOW, 'test/low.test.mjs': EDGES } })
    ledger(h, [
      { phase: 'fxm-main', arm: 'vibe', status: 'ok', runDir: join('runs', STAMP, TASK, 'vibe', '1') },
      { phase: 'fxm-main', arm: 'interlock', status: 'ok' },
      { phase: 'fxm-main', arm: 'spec-kit', status: 'harness_failure', reason: 'setup exited 1' },
      { phase: 'another', arm: 'openspec', status: 'ok' }
    ])
    assert.deepEqual(await command(h, 'fxm-main'), {
      code: 0,
      said: [
        `${TASK}/spec-kit/1: no stored run (harness_failure: setup exited 1)`,
        `${TASK}/vibe/1: 0 of 1 planted faults noticed`,
        `${TASK}/interlock/1: 1 of 1 planted faults noticed`
      ]
    })
    assert.deepEqual([read(vibe.file).score, read(interlock.file).score], [0, 1])
    assert.equal(existsSync(other.file), false, 'a run of another phase is left alone')
    assert.deepEqual((await command(h, 'fxm-main')).said.slice(1), [`${TASK}/vibe/1: already measured`, `${TASK}/interlock/1: already measured`])
  })

  it('a run that cannot be rebuilt is named, gets no record and makes the exit code 1; the next one is still measured', async () => {
    const h = harness('broken')
    const broken = storeRun(h, { arm: 'vibe', files: { 'src/low.mjs': LOW, 'test/low.test.mjs': EDGES } })
    const whole = storeRun(h, { arm: 'interlock', files: { 'src/low.mjs': LOW, 'test/low.test.mjs': EDGES } })
    writeFileSync(join(broken.runDir, 'meta.json'), JSON.stringify({ ...read(join(broken.runDir, 'meta.json')), baseline: 'b'.repeat(40) }))
    ledger(h, [{ phase: 'fxm-main', arm: 'vibe', status: 'ok' }, { phase: 'fxm-main', arm: 'interlock', status: 'ok' }])
    const { code, said } = await command(h, 'fxm-main')
    assert.equal(code, 1)
    assert.match(said[0], /vibe\/1: NOT MEASURED: baseline mismatch/)
    assert.deepEqual([existsSync(broken.file), read(whole.file).caught], [false, 1])
    assert.deepEqual(readdirSync(h.workRoot), [])
  })

  it('refuses more faults than the spec allows, and a name that stands for nothing', async () => {
    const h = harness('refused')
    ledger(h, [])
    const above = await command(h, 'fxm-main', '--max', String(DEFAULT_MAX_FAULTS + 1))
    assert.equal(above.code, 2)
    assert.match(above.said.join('\n'), /--max .*40/)
    assert.equal((await command(h, 'fxm-main', '--max', '0')).code, 2)
    const usage = []
    assert.equal(await main([], { env: h.env, log: line => usage.push(line) }), 2)
    assert.match(usage.join('\n'), /--max N, at most 40/)
    assert.deepEqual(await command(h, 'fxm-main', '--max', '40'), { code: 1, said: ['the ledger holds no row for phase fxm-main'] })
    assert.equal((await command(h, 'no-such-phase')).code, 1)
  })
})

describe('a phase that plants a fault at every site', () => {
  const SITES = DEFAULT_MAX_FAULTS + 20
  // Each line is one site; the test checks the first one.
  const files = {
    'src/over.mjs': Array.from({ length: SITES }, (_, i) => `export const over${i} = (a, b) => a > b\n`).join(''),
    'test/over.test.mjs': "import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { over0 } from '../src/over.mjs'\ntest('over', () => assert.equal(over0(1, 1), false))\n"
  }
  const everySite = h => writeTree(h.root, { 'phases/fxm-every.json': JSON.stringify({ id: 'fxm-every', everyFaultSite: true }) })

  it('a fault at every site: by the name of the phase and by the directory of the run alike', async () => {
    const h = harness('every-site', { testCommand: 'node test/over.test.mjs' })
    everySite(h)
    const run = storeRun(h, { arm: 'vibe', files, meta: { phase: 'fxm-every' } })
    ledger(h, [{ phase: 'fxm-every', arm: 'vibe', status: 'ok' }])
    assert.deepEqual(await command(h, 'fxm-every'), { code: 0, said: [`${TASK}/vibe/1: 1 of ${SITES} planted faults noticed`] })
    const byPhase = read(run.file)
    assert.deepEqual([byPhase.max, byPhase.candidates, byPhase.planted], [null, SITES, SITES])
    assert.equal((await command(h, run.runDir, '--force')).code, 0)
    assert.deepEqual(read(run.file), byPhase)
  })

  it('a limit for a phase that has none: --max is refused by name, by file and by run directory, and nothing is measured', async () => {
    const h = harness('every-site-max')
    everySite(h)
    const run = storeRun(h, { arm: 'vibe', files, meta: { phase: 'fxm-every' } })
    ledger(h, [{ phase: 'fxm-every', arm: 'vibe', status: 'ok' }])
    for (const name of ['fxm-every', join(h.root, 'phases', 'fxm-every.json'), run.runDir]) {
      for (const max of ['40', '10']) {
        const { code, said } = await command(h, name, '--max', max)
        assert.equal(code, 2, name)
        assert.match(said.join('\n'), /scores taken with different limits cannot be compared/)
      }
    }
    assert.equal(existsSync(run.file), false)
    assert.equal(existsSync(h.workRoot), false, 'no tree was built')
  })

  it('a run measured with a limit before: it is measured again without --force, and a record at every site is left alone', async () => {
    const h = harness('every-site-again')
    everySite(h)
    const run = storeRun(h, { arm: 'vibe', files: { 'src/low.mjs': LOW, 'test/low.test.mjs': INSIDE }, meta: { phase: 'fxm-every' } })
    ledger(h, [{ phase: 'fxm-every', arm: 'vibe', status: 'ok' }])
    const cell = `${TASK}/vibe/1`
    for (const [stored, why, name] of [['{ "max": 40, "mark": 1 }', 'its limit was 40', 'fxm-every'], ['{ "mark": 1 }', 'names no limit', 'fxm-every'], ['{ "max": 4', 'could not be read', run.runDir]]) {
      writeFileSync(run.file, stored)
      const { code, said } = await command(h, name)
      assert.equal(code, 0, stored)
      assert.equal(said.length, 2, said.join('\n'))
      assert.ok(said[0].includes(why), said[0])
      assert.match(said[0], /measured again.*every site/)
      assert.match(said[1], /0 of 1 planted faults noticed/)
      assert.deepEqual([read(run.file).max, read(run.file).planted], [null, 1], stored)
    }
    writeFileSync(run.file, '{ "max": null, "mark": 1 }')
    assert.deepEqual(await command(h, 'fxm-every'), { code: 0, said: [`${cell}: already measured`] })
    assert.deepEqual(read(run.file), { max: null, mark: 1 })
  })

  it('a run measured with a limit in a phase without the key is left alone', async () => {
    const h = harness('limited-stays')
    const run = storeRun(h, { arm: 'vibe', files: { 'src/low.mjs': LOW }, meta: { phase: 'fxm-main' } })
    ledger(h, [{ phase: 'fxm-main', arm: 'vibe', status: 'ok' }])
    for (const max of [40, 10, null]) {
      writeFileSync(run.file, JSON.stringify({ max }))
      for (const [name, cell] of [['fxm-main', `${TASK}/vibe/1`], [run.runDir, run.runDir]]) assert.deepEqual(await command(h, name), { code: 0, said: [`${cell}: already measured`] })
      assert.deepEqual(read(run.file), { max })
    }
  })

  it('a run whose phase file is gone: one line says that the usual limit is used, and why', async () => {
    const h = harness('phase-gone')
    const run = storeRun(h, { arm: 'vibe', files: { 'src/low.mjs': LOW, 'test/low.test.mjs': INSIDE }, meta: { phase: 'fxm-gone' } })
    const { code, said } = await command(h, run.runDir)
    assert.equal(code, 0)
    assert.equal(said.length, 2, said.join('\n'))
    assert.match(said[0], /fxm-gone\.json is not there.*usual limit of 40/)
    assert.equal(said[1], `${run.runDir}: 0 of 1 planted faults noticed`)
    assert.equal(read(run.file).max, DEFAULT_MAX_FAULTS)
  })

  it('the limit of 40 stands for a run whose phase lacks the key or that names no phase', async () => {
    const h = harness('usual-limit')
    everySite(h)
    for (const [arm, meta] of [['vibe', { phase: 'fxm-main' }], ['openspec', {}]]) {
      const run = storeRun(h, { arm, files: { 'src/low.mjs': LOW, 'test/low.test.mjs': INSIDE }, meta })
      assert.equal((await command(h, run.runDir)).code, 0, arm)
      assert.equal(read(run.file).max, DEFAULT_MAX_FAULTS, arm)
    }
    ledger(h, [{ phase: 'fxm-main', arm: 'vibe', status: 'ok' }])
    assert.equal((await command(h, 'fxm-main', '--force', '--max', '1')).code, 0)
    assert.equal(read(join(h.root, 'runs', STAMP, TASK, 'vibe', '1', 'mutation.json')).max, 1)
  })
})

describe('an interrupt', () => {
  /** Whether any process of the group is left; one that has ended and is not yet reaped may still count, so callers wait. */
  const groupLeft = pid => { try { process.kill(-pid, 0); return true } catch (error) { return error.code !== 'ESRCH' } }
  async function until(what, holds, limitMs = 20_000) {
    const end = Date.now() + limitMs
    while (!holds()) {
      if (Date.now() > end) assert.fail(`waited ${limitMs} ms for ${what}`)
      await sleep(50)
    }
  }

  for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
    it(`${signal} ends every suite under way, removes the scratch trees and exits ${code}`, async () => {
      // Each suite writes its group's id down and then waits for a child that outlives any test.
      const h = harness(`stop-${signal}`, { testCommand: 'echo $$ > "$HOME/group-$(basename "$PWD")"; sleep 600 & wait' })
      const run = storeRun(h, { arm: 'vibe', files: { 'src/low.mjs': LOW } })
      const child = spawn(process.execPath, [COMMAND, run.runDir, '--work-root', h.workRoot], { env: h.env, stdio: ['ignore', 'pipe', 'pipe'] })
      let said = ''
      for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { said += chunk })
      const ended = new Promise(done => child.on('exit', (exitCode, by) => done({ exitCode, by })))
      const groups = () => readdirSync(h.home).filter(name => name.startsWith('group-')).map(name => Number(readFileSync(join(h.home, name), 'utf8'))).filter(Boolean)
      try {
        await until('a suite in each of the four trees', () => groups().length === 4 || child.exitCode !== null)
        assert.equal(groups().length, 4, said)
        assert.ok(groups().every(groupLeft))
        assert.equal(readdirSync(h.workRoot).length, 1)
        child.kill(signal)
        assert.deepEqual(await ended, { exitCode: code, by: null }, said)
        assert.match(said, new RegExp(signal))
        await until('the suites to end', () => !groups().some(groupLeft), 5000)
        assert.deepEqual(readdirSync(h.workRoot), [])
        assert.equal(existsSync(run.file), false)
      } finally {
        child.kill('SIGKILL')
        for (const pid of groups()) { try { process.kill(-pid, 'SIGKILL') } catch { /* it has ended, as it should */ } }
      }
    })
  }

  it('leaves no signal handler behind for a caller that imports the command', async () => {
    const h = harness('handlers')
    const run = storeRun(h, { arm: 'vibe', files: { 'src/names.mjs': "export const name = 'x'\n" } })
    const count = () => ['SIGINT', 'SIGTERM'].map(signal => process.listenerCount(signal))
    const before = count()
    assert.equal((await command(h, run.runDir)).code, 0)
    assert.equal(read(run.file).status, 'unobserved')
    assert.deepEqual(count(), before)
  })
})

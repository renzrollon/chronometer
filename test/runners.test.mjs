// Runner adapters (eval-targets spec: Test runner adapters; Test names do not depend on the
// checkout). Reports and TAP here are hand-written; no target source is tracked.

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, it } from 'node:test'

import * as nodeTest from '../lib/runners/node-test.mjs'
import * as vitest from '../lib/runners/vitest.mjs'

const root = mkdtempSync(join(tmpdir(), 'runners-'))
after(() => rmSync(root, { recursive: true, force: true }))

function report(name, body) {
  const file = join(root, name)
  writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body))
  return file
}

const assertion = (title, status, ancestorTitles = []) => ({
  ancestorTitles,
  title,
  fullName: [...ancestorTitles, title].join(' '),
  status
})
const fileEntry = (dir, rel, status, assertionResults) => ({ name: `${dir}/${rel}`, status, message: '', assertionResults })

const TAP = [
  'TAP version 13',
  'ok 1 - first',
  'not ok 2 - second',
  'ok 3 - third',
  '1..3',
  '# tests 3',
  '# pass 2',
  '# fail 1'
].join('\n')

// Real `node --test --test-reporter=tap` output (Node 22) of a describe 'B1: group' holding 'counts',
// a skipped 'B2: later' and a describe 'inner' holding 'B4: deep', then a top-level 'B3: top'.
const NESTED_TAP = [
  'TAP version 13',
  '# Subtest: B1: group',
  '    # Subtest: counts',
  '    ok 1 - counts',
  '    # Subtest: B2: later',
  '    ok 2 - B2: later # SKIP',
  '    # Subtest: inner',
  '        # Subtest: B4: deep',
  '        ok 1 - B4: deep',
  '    ok 3 - inner',
  'ok 1 - B1: group',
  '# Subtest: B3: top',
  'ok 2 - B3: top',
  '1..2'
].join('\n')

const threeTests = (dir) => ({
  testResults: [
    fileEntry(dir, 'test/a.test.ts', 'failed', [
      assertion('first', 'passed', ['suite']),
      assertion('second', 'failed', ['suite']),
      assertion('third', 'passed')
    ])
  ]
})

describe('node-test adapter', () => {
  it('argv is the pinned node --test command, files last', () => {
    assert.deepEqual(nodeTest.argv({ files: ['a.test.mjs', 'b.test.mjs'] }), [
      'node', '--test', '--test-reporter=tap', 'a.test.mjs', 'b.test.mjs'
    ])
    assert.throws(() => nodeTest.argv({ files: [] }))
  })

  it('argv caps the workers with --test-concurrency before the files when the target declares workers', () => {
    assert.deepEqual(nodeTest.argv({ files: ['a.test.mjs'], workers: 3 }), [
      'node', '--test', '--test-reporter=tap', '--test-concurrency=3', 'a.test.mjs'
    ])
    assert.throws(() => nodeTest.argv({ files: ['a.test.mjs'], workers: 0 }), /positive whole number/)
  })

  it('parse reads three outcomes, two passed, with the failing name', () => {
    const out = nodeTest.parse({ stdout: TAP })
    assert.equal(out.tests.length, 3)
    assert.equal(out.tests.filter((t) => t.passed).length, 2)
    assert.deepEqual(out.tests.filter((t) => !t.passed).map((t) => t.name), ['second'])
  })

  it('parse counts a skipped test apart', () => {
    const out = nodeTest.parse({ stdout: 'ok 1 - a\nok 2 - b # SKIP later\n' })
    assert.equal(out.tests.length, 1)
    assert.equal(out.skipped, 1)
  })

  it('parse yields no outcomes from unreadable output', () => {
    assert.deepEqual(nodeTest.parse({ stdout: 'garbage' }), { tests: [], leaves: [], skipped: 0, todo: 0 })
    assert.deepEqual(nodeTest.parse({}), { tests: [], leaves: [], skipped: 0, todo: 0 })
  })

  it('leaves give each test its own title, its describe titles and whether it ran; tests stay as they were', () => {
    const out = nodeTest.parse({ stdout: NESTED_TAP })
    assert.deepEqual(out.tests, [
      { name: 'counts', passed: true },
      { name: 'B4: deep', passed: true },
      { name: 'B3: top', passed: true }
    ])
    assert.deepEqual(out.leaves, [
      { name: 'counts', title: 'counts', ancestors: ['B1: group'], passed: true, ran: true },
      { name: 'B2: later', title: 'B2: later', ancestors: ['B1: group'], passed: false, ran: false },
      { name: 'B4: deep', title: 'B4: deep', ancestors: ['B1: group', 'inner'], passed: true, ran: true },
      { name: 'B3: top', title: 'B3: top', ancestors: [], passed: true, ran: true }
    ])
  })

  it('counts reads printed counts', () => {
    const c = nodeTest.counts(TAP, { exitCode: 1 })
    assert.equal(c.total, 3)
    assert.equal(c.passed, 2)
    assert.equal(c.failed, 1)
  })

  it('counts takes failed as 0 on exit 0 with no printed counts, and null otherwise', () => {
    assert.equal(nodeTest.counts('all fine\n', { exitCode: 0 }).failed, 0)
    assert.equal(nodeTest.counts('all fine\n', { exitCode: 0 }).total, null)
    assert.equal(nodeTest.counts('boom\n', { exitCode: 2 }).failed, null)
  })
})

describe('vitest adapter', () => {
  const deps = join(root, 'deps')
  mkdirSync(join(deps, 'vitest'), { recursive: true })
  writeFileSync(join(deps, 'vitest', 'package.json'), JSON.stringify({ name: 'vitest', version: '9.9.9', bin: { vitest: './vitest.mjs' } }))

  it('argv runs the entry from the dependency copy and writes the report to the given file', () => {
    assert.deepEqual(vitest.argv({ files: ['test/a.test.ts'], depsDir: deps, reportFile: '/scratch/r.json' }), [
      'node', join(deps, 'vitest', 'vitest.mjs'), 'run', '--reporter=json', '--outputFile=/scratch/r.json', 'test/a.test.ts'
    ])
    assert.equal(vitest.version({ depsDir: deps }), '9.9.9')
    assert.equal(vitest.version({ depsDir: join(root, 'nowhere') }), null)
    assert.throws(() => vitest.argv({ files: [], depsDir: deps, reportFile: 'r' }))
  })

  it('argv caps the workers with --maxWorkers before the files when the target declares workers', () => {
    assert.deepEqual(vitest.argv({ files: ['test/a.test.ts'], depsDir: deps, reportFile: '/scratch/r.json', workers: 2 }), [
      'node', join(deps, 'vitest', 'vitest.mjs'), 'run', '--reporter=json', '--outputFile=/scratch/r.json', '--maxWorkers=2', 'test/a.test.ts'
    ])
    for (const workers of [0, -1, 1.5, '2']) assert.throws(() => vitest.argv({ files: ['x'], depsDir: deps, reportFile: 'r', workers }), /positive whole number/)
  })

  it('workerEnv caps a command the adapter did not build with VITEST_MAX_WORKERS, and is empty without a cap', () => {
    assert.deepEqual(vitest.workerEnv(2), { VITEST_MAX_WORKERS: '2' })
    assert.deepEqual(vitest.workerEnv(undefined), {})
    assert.throws(() => vitest.workerEnv(0), /positive whole number/)
    assert.deepEqual(nodeTest.workerEnv(3), {})
  })

  it('argv accepts a string bin', () => {
    const d = join(root, 'deps2')
    mkdirSync(join(d, 'vitest'), { recursive: true })
    writeFileSync(join(d, 'vitest', 'package.json'), JSON.stringify({ bin: './cli.mjs' }))
    assert.equal(vitest.argv({ files: ['x'], depsDir: d, reportFile: 'r' })[1], join(d, 'vitest', 'cli.mjs'))
  })

  it('counts is null', () => {
    assert.equal(vitest.counts('anything'), null)
  })

  it('returns the same shape as node-test: three outcomes, two passed, the failing name', () => {
    const projectDir = join(root, 'co1', 'hub')
    const reportFile = report('three.json', threeTests(projectDir))
    const out = vitest.parse({ reportFile, files: ['test/a.test.ts'], projectDir })
    assert.equal(out.tests.length, 3)
    assert.equal(out.tests.filter((t) => t.passed).length, 2)
    assert.deepEqual(out.tests.filter((t) => !t.passed).map((t) => t.name), ['test/a.test.ts > suite second'])
  })

  it('names are the same in two checkouts under different scratch directories', () => {
    const a = join(root, 'scratch-one', 'hub')
    const b = join(root, 'scratch-two-longer', 'hub')
    const outA = vitest.parse({ reportFile: report('a.json', threeTests(a)), files: ['test/a.test.ts'], projectDir: a })
    const outB = vitest.parse({ reportFile: report('b.json', threeTests(b)), files: ['test/a.test.ts'], projectDir: b })
    assert.deepEqual(outA, outB)
    assert.ok(outA.tests.every((t) => t.name.startsWith('test/a.test.ts')))
  })

  it('a file that cannot load is one failing test named after the file', () => {
    const projectDir = join(root, 'co2')
    const reportFile = report('broken.json', {
      testResults: [{ ...fileEntry(projectDir, 'test/broken.test.ts', 'failed', []), message: 'Cannot find module' }]
    })
    const out = vitest.parse({ reportFile, files: ['test/broken.test.ts'], projectDir })
    assert.deepEqual(out.tests, [{ name: 'test/broken.test.ts', passed: false }])
    assert.deepEqual(out.leaves, [{ name: 'test/broken.test.ts', title: '', ancestors: [], passed: false, ran: true }])
  })

  it('an unreadable or missing report returns no outcomes', () => {
    const empty = { tests: [], leaves: [], skipped: 0, todo: 0 }
    const args = { files: ['test/a.test.ts'], projectDir: root }
    assert.deepEqual(vitest.parse({ ...args, reportFile: join(root, 'missing.json') }), empty)
    assert.deepEqual(vitest.parse({ ...args, reportFile: report('bad.json', '{not json') }), empty)
    assert.deepEqual(vitest.parse({ ...args, reportFile: report('shape.json', { other: 1 }) }), empty)
  })

  it('a skipped test is neither passed nor failed', () => {
    const projectDir = join(root, 'co3')
    const reportFile = report('skip.json', {
      testResults: [fileEntry(projectDir, 'test/a.test.ts', 'passed', [assertion('ok', 'passed'), assertion('later', 'skipped')])]
    })
    const out = vitest.parse({ reportFile, files: ['test/a.test.ts'], projectDir })
    assert.equal(out.tests.length, 1)
    assert.equal(out.skipped, 1)
  })

  it('failureReasons gives the first line of each failing test\'s message, named as parse names it', () => {
    const projectDir = join(root, 'co6')
    const timedOut = '\u001b[31mError: Test timed out in 5000ms.\u001b[39m\nIf this is a long-running test, pass a timeout value.\n    at test/a.test.ts:380:29'
    const reportFile = report('reasons.json', {
      testResults: [
        fileEntry(projectDir, 'test/a.test.ts', 'failed', [
          assertion('fine', 'passed'),
          { ...assertion('slow', 'failed', ['B10: group']), failureMessages: [`\n  ${timedOut}`, 'a second message'] },
          { ...assertion('silent', 'failed'), failureMessages: [] },
          { ...assertion('long', 'failed'), failureMessages: ['x'.repeat(400)] }
        ]),
        { ...fileEntry(projectDir, 'test/broken.test.ts', 'failed', []), message: 'Cannot find module ../src/missing\nstack' },
        { ...fileEntry(projectDir, 'test/other.test.ts', 'failed', [{ ...assertion('not asked', 'failed'), failureMessages: ['no'] }]) }
      ]
    })
    const reasons = vitest.failureReasons({ reportFile, files: ['test/a.test.ts', 'test/broken.test.ts'], projectDir })
    assert.deepEqual([...reasons.keys()], ['test/a.test.ts > B10: group slow', 'test/a.test.ts > long', 'test/broken.test.ts'])
    assert.equal(reasons.get('test/a.test.ts > B10: group slow'), 'Error: Test timed out in 5000ms.')
    assert.equal(reasons.get('test/a.test.ts > long'), `${'x'.repeat(300)}...`)
    assert.equal(reasons.get('test/broken.test.ts'), 'Cannot find module ../src/missing')
    const failing = vitest.parse({ reportFile, files: ['test/a.test.ts', 'test/broken.test.ts'], projectDir }).tests.filter((t) => !t.passed).map((t) => t.name)
    assert.ok([...reasons.keys()].every((name) => failing.includes(name)), 'every reason belongs to a failing test parse names')
  })

  it('failureReasons is empty for a missing or unreadable report', () => {
    const args = { files: ['test/a.test.ts'], projectDir: root }
    assert.equal(vitest.failureReasons({ ...args, reportFile: join(root, 'missing.json') }).size, 0)
    assert.equal(vitest.failureReasons({ ...args, reportFile: report('bad-reasons.json', '{not json') }).size, 0)
  })

  it('leaves keep the own title apart from the describe titles, and hold the tests that did not run', () => {
    const projectDir = join(root, 'co5')
    const reportFile = report('leaves.json', {
      testResults: [fileEntry(projectDir, 'test/a.test.ts', 'passed', [
        assertion('counts', 'passed', ['B1: group']),
        assertion('B2: later', 'skipped'),
        assertion('B3: soon', 'todo')
      ])]
    })
    const out = vitest.parse({ reportFile, files: ['test/a.test.ts'], projectDir })
    assert.deepEqual(out.tests, [{ name: 'test/a.test.ts > B1: group counts', passed: true }])
    assert.deepEqual(out.leaves, [
      { name: 'test/a.test.ts > B1: group counts', title: 'counts', ancestors: ['B1: group'], passed: true, ran: true },
      { name: 'test/a.test.ts > B2: later', title: 'B2: later', ancestors: [], passed: false, ran: false },
      { name: 'test/a.test.ts > B3: soon', title: 'B3: soon', ancestors: [], passed: false, ran: false }
    ])
  })

  it('a file that was not requested is left out, even when its name starts with the requested one', () => {
    const projectDir = join(root, 'co4')
    const reportFile = report('prefix.json', {
      testResults: [
        fileEntry(projectDir, 'test/a.test.ts', 'passed', [assertion('a', 'passed')]),
        fileEntry(projectDir, 'test/ab.test.ts', 'failed', [assertion('ab', 'failed')])
      ]
    })
    const out = vitest.parse({ reportFile, files: ['test/a.test.ts'], projectDir })
    assert.deepEqual(out.tests, [{ name: 'test/a.test.ts > a', passed: true }])
  })
})

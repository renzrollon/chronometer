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

// `failures` (answer-review: An assertion is told by the kind of error).
//
// The TAP below is what `node --test --test-reporter=tap` prints (Node 26.12.1) for throwaway tests,
// with paths, durations and most stack lines taken out.
const notOk = (number, name, keys, indent = '') => [
  `# Subtest: ${name}`,
  `not ok ${number} - ${name}`,
  '  ---',
  "  type: 'test'",
  "  location: '/x/t.test.mjs:1:1'",
  ...keys.map((line) => `  ${line}`),
  '  ...'
].map((line) => indent + line)

const asserted = (error, extra = []) => [
  "failureType: 'testCodeFailure'",
  ...error,
  "code: 'ERR_ASSERTION'",
  "name: 'AssertionError'",
  ...extra,
  'stack: |-',
  '  TestContext.<anonymous> (file:///x/t.test.mjs:1:1)'
]

const didNotLoad = (number, file, output) => [
  ...output.map((line) => `# ${line}`),
  ...notOk(number, file, ["failureType: 'testCodeFailure'", 'exitCode: 1', 'signal: ~', "error: 'test failed'", "code: 'ERR_TEST_FAILURE'"])
]

const FAILING_TAP = [
  'TAP version 13',
  ...didNotLoad(1, 'broken.test.mjs', [
    'node:internal/modules/esm/resolve:241',
    '    throw new ERR_MODULE_NOT_FOUND(',
    '          ^',
    "Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/x/nope.mjs' imported from /x/broken.test.mjs",
    '    at finalizeResolution (node:internal/modules/esm/resolve:241:11)',
    "  code: 'ERR_MODULE_NOT_FOUND',",
    '}',
    'Node.js v26.12.1'
  ]),
  ...didNotLoad(2, 'torn.test.mjs', ['file:///x/torn.test.mjs:1', 'export const = 1', '             ^', "SyntaxError: Unexpected token '='", 'Node.js v26.12.1']),
  ...notOk(3, 'plain equal', asserted(['error: |-', '  Expected values to be strictly equal:', '  ', '  1 !== 2', '  '], ['expected: 2', 'actual: 1', "operator: 'strictEqual'"])),
  ...notOk(4, 'own message', asserted(['error: |-', '  the second request is accepted', '  ', '  200 !== 422', '  '], ['expected: 422', 'actual: 200'])),
  ...notOk(5, 'rejects', asserted(["error: 'Missing expected rejection.'"], ["operator: 'rejects'"])),
  ...notOk(6, 'type error', ["failureType: 'testCodeFailure'", `error: "Cannot read properties of null (reading 'x')"`, "code: 'ERR_TEST_FAILURE'", "name: 'TypeError'"]),
  ...notOk(7, 'imitation', [
    "failureType: 'testCodeFailure'",
    'error: |-',
    '  boom',
    "  code: 'ERR_ASSERTION'",
    "  name: 'AssertionError'",
    "  failureType: 'testCodeFailure'",
    "code: 'ERR_TEST_FAILURE'"
  ]),
  '# Subtest: hooked',
  ...notOk(1, 'behind a hook', ["failureType: 'hookFailed'", 'error: |-', '  in the hook', '  ', "code: 'ERR_ASSERTION'", "name: 'AssertionError'"], '    '),
  '    1..1',
  'not ok 8 - hooked',
  '  ---',
  "  type: 'suite'",
  "  failureType: 'subtestsFailed'",
  "  error: '1 subtest failed'",
  "  code: 'ERR_TEST_FAILURE'",
  '  ...',
  '# Subtest: group',
  ...notOk(1, 'nested equal', asserted(["error: 'nested says no'"]), '    '),
  '    1..1',
  'not ok 9 - group',
  '  ---',
  "  type: 'suite'",
  "  failureType: 'subtestsFailed'",
  "  error: '1 subtest failed'",
  "  code: 'ERR_TEST_FAILURE'",
  '  ...',
  ...notOk(10, 'slow', ["failureType: 'testTimeoutFailure'", "error: 'test timed out after 20ms'", "code: 'ERR_TEST_FAILURE'"]),
  'not ok 11 - later # TODO',
  'ok 12 - fine',
  '1..12'
].join('\n')

describe('node-test failures', () => {
  it('gives each failing test parse names its reason, and tells an assertion by the keys of its block', () => {
    const got = nodeTest.failures({ stdout: FAILING_TAP })
    assert.deepEqual(got.map((f) => f.name), nodeTest.parse({ stdout: FAILING_TAP }).tests.filter((t) => !t.passed).map((t) => t.name))
    assert.deepEqual(got.map((f) => [f.name, f.assertion, f.reason]), [
      ['broken.test.mjs', false, "Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/x/nope.mjs' imported from /x/broken.test.mjs"],
      ['torn.test.mjs', false, "SyntaxError: Unexpected token '='"],
      ['plain equal', true, 'Expected values to be strictly equal:'],
      ['own message', true, 'the second request is accepted'],
      ['rejects', true, 'Missing expected rejection.'],
      ['type error', false, "Cannot read properties of null (reading 'x')"],
      ['imitation', false, 'boom'],
      ['behind a hook', false, 'in the hook'],
      ['nested equal', true, 'nested says no'],
      ['slow', false, 'test timed out after 20ms']
    ])
  })

  it('gives none for a run with no failing test', () => {
    assert.deepEqual(nodeTest.failures({ stdout: 'TAP version 13\nok 1 - a\n1..1\n' }), [])
  })
})

describe('vitest failures', () => {
  const projectDir = join(root, 'co7')
  const stack = (head) => `${head}\n    at /x/test/a.test.ts:3:5\n    at /x/node_modules/vitest/run.js:1:1`
  const failed = (title, ...failureMessages) => ({ ...assertion(title, 'failed'), failureMessages })

  it('gives each failing test parse names its reason, and tells an assertion by the error name every message begins with', () => {
    const reportFile = report('failures.json', {
      testResults: [
        fileEntry(projectDir, 'test/a.test.ts', 'failed', [
          assertion('fine', 'passed'),
          assertion('later', 'skipped'),
          failed('expect', stack('AssertionError: expected 1 to be 2 // Object.is equality')),
          failed('own message', stack('AssertionError: the second request is accepted: expected 200 to be 422')),
          failed('node assert', stack('AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:\n\n1 !== 2')),
          failed('type error', stack("TypeError: Cannot read properties of null (reading 'x')")),
          failed('imitation', stack('Error: AssertionError: expected 1 to be 2')),
          failed('two, one of them no assertion', stack('AssertionError: expected 1 to be 2'), stack('TypeError: x is not a function'))
        ]),
        { ...fileEntry(projectDir, 'test/broken.test.ts', 'failed', []), message: 'Cannot find module ../src/missing\n    at /x/a.js:1:1' }
      ]
    })
    const args = { reportFile, files: ['test/a.test.ts', 'test/broken.test.ts'], projectDir }
    const got = vitest.failures(args)
    assert.deepEqual(got.map((f) => f.name), vitest.parse(args).tests.filter((t) => !t.passed).map((t) => t.name))
    assert.deepEqual(got.map((f) => [f.name, f.assertion, f.reason]), [
      ['test/a.test.ts > expect', true, 'AssertionError: expected 1 to be 2 // Object.is equality'],
      ['test/a.test.ts > own message', true, 'AssertionError: the second request is accepted: expected 200 to be 422'],
      ['test/a.test.ts > node assert', true, 'AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:'],
      ['test/a.test.ts > type error', false, "TypeError: Cannot read properties of null (reading 'x')"],
      ['test/a.test.ts > imitation', false, 'Error: AssertionError: expected 1 to be 2'],
      ['test/a.test.ts > two, one of them no assertion', false, 'AssertionError: expected 1 to be 2'],
      ['test/broken.test.ts', false, 'Cannot find module ../src/missing']
    ])
  })

  it('gives none for a report that cannot be read', () => {
    assert.deepEqual(vitest.failures({ reportFile: join(root, 'missing.json'), files: ['test/a.test.ts'], projectDir }), [])
  })
})

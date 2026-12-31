// The third behaviour kind, `established`, and the limit of twenty for a spec-backed task. Spec:
// task-catalog (Behaviours are declared). Change prepare-spec-backed-3, design section 4: the
// validator alone closes the set of kinds; every other reader takes whatever kinds it is given.
//
// Before the code the four validator tests fail and the tests marked (guard) pass. Two scenarios of
// the requirement keep the pins they have: "Larger than the tasks before it" in
// test/spec-backed.test.mjs, and the other pair in test/open-task-rules.test.mjs.
//
// Every directory is built under os.tmpdir(); no target source is read.

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, describe, test } from 'node:test'

import { gradeConventions } from '../graders/conventions.mjs'
import { main as gradeMain } from '../bin/grade.mjs'
import { renderReport } from '../bin/report.mjs'
import { gradeFields } from '../bin/run.mjs'
import { behaviourProblems } from '../bin/tasks.mjs'
import { tallyBehaviours } from '../lib/behaviours.mjs'
import { validateTaskDir } from '../lib/catalog.mjs'
import { buildOracleRun, loadTask } from '../lib/grade-run.mjs'

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'chrono-established-')))
after(() => rmSync(TMP, { recursive: true, force: true }))

const sha256 = text => createHash('sha256').update(text).digest('hex')
const write = (path, text) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, typeof text === 'string' ? text : `${JSON.stringify(text, null, 2)}\n`)
}

/** B1, B2, ... : first the stated ones, then the implied, then the established. */
function declared(stated, implied, established = 0) {
  const kinds = [...Array(stated).fill('stated'), ...Array(implied).fill('implied'), ...Array(established).fill('established')]
  return Object.fromEntries(kinds.map((kind, i) => [`B${i + 1}`, kind]))
}

// --- the validator ----------------------------------------------------------------------------------

const HIDDEN = 'app/test/warn.test.mjs'
const ORACLE = 'app/src/app.mjs'
const LINE = 'tests required'
const SPEC_BACKED = { capabilities: ['orders', 'stock-levels', 'price_list', 'sign-in'] }

// The target declares living specs, so a task is refused the third kind only for its own manifest.
const DECLARATION = {
  name: 'fixture',
  repo: { env: 'FIXTURE_REPO', default: join(TMP, 'no-checkout') },
  projectDir: 'app',
  node: '20.0.0',
  runner: 'node-test',
  install: { argv: ['node', '-e', '0'], inputs: ['app/lock.json'], dir: 'app/node_modules' },
  testFiles: ['app/test/**/*.test.mjs'],
  testPaths: ['app/test/**'],
  sourcePaths: ['app/src/**'],
  frozen: [],
  strip: [],
  requiredAllowed: [],
  staticTools: [],
  briefLine: LINE,
  checkCommit: 'a'.repeat(40),
  livingSpecDirs: ['openspec']
}

/** The problems validateTaskDir reports for one open task of the fixture target; spec-backed unless `specBacked` is null. */
function problemsOf(behaviours, { specBacked = SPEC_BACKED } = {}) {
  const root = mkdtempSync(join(TMP, 'root-'))
  write(join(root, 'targets', 'fixture', 'target.json'), DECLARATION)
  const dir = join(root, 'tasks', 'fx-1')
  write(join(dir, 'task.json'), {
    task: 'fx-1',
    target: 'fixture',
    style: 'open',
    base: 'b'.repeat(40),
    commit: 'c'.repeat(40),
    behaviours,
    hidden: [HIDDEN],
    oracle: [ORACLE],
    sha256: { [HIDDEN]: '1'.repeat(64), [ORACLE]: '2'.repeat(64) },
    ...(specBacked ? { specBacked } : {})
  })
  write(join(dir, 'brief.md'), `# Warn me\n\nI want a warning.\n\n${LINE}\n`)
  write(join(dir, 'contract.md'), '- `GET /warn` is the warning\n')
  write(join(dir, 'allowed.txt'), 'app/src/**\napp/test/**\n')
  return validateTaskDir(dir, { root })
}

describe('the validator: a third kind and up to twenty behaviours', () => {
  test('a spec-backed task with established behaviours', async () => {
    const sixteen = declared(5, 4, 7)
    assert.deepEqual(await problemsOf(sixteen), [])
    assert.deepEqual(await problemsOf(declared(2, 2, 2)), [], 'the lower limit stays six')
    assert.deepEqual(await problemsOf(declared(7, 6, 7)), [], 'twenty are accepted')
    assert.deepEqual(await problemsOf(declared(7, 6)), [], 'the higher limit does not need the third kind')

    const tally = tallyBehaviours({ declared: sixteen, tests: Object.keys(sixteen).map(id => ({ name: `${id}: x`, passed: true })) })
    assert.deepEqual(tally.kinds, { stated: { met: 5, total: 5 }, implied: { met: 4, total: 4 }, established: { met: 7, total: 7 } })
  })

  test('twenty-one behaviours are refused', async () => {
    for (const behaviours of [declared(8, 6, 7), declared(11, 10)]) {
      const errors = await problemsOf(behaviours)
      assert.equal(errors.length, 1, errors.join('\n'))
      assert.match(errors[0], /^fx-1: .*\b21\b/)
      assert.match(errors[0], /\b(20|twenty)\b/)
    }
  })

  test('a third kind on a task that is not spec-backed', async () => {
    for (const behaviours of [declared(4, 3, 1), declared(7, 6)]) {
      const errors = await problemsOf(behaviours, { specBacked: null })
      assert.equal(errors.length, 1, errors.join('\n'))
      assert.match(errors[0], /^fx-1: .*spec-?backed/i)
    }
  })

  test('established behaviours alone are refused', async () => {
    for (const [behaviours, lacking] of [[declared(6, 0, 2), /\bimplied\b/], [declared(0, 6, 2), /\bstated\b/]]) {
      const errors = await problemsOf(behaviours)
      assert.equal(errors.length, 1, errors.join('\n'))
      assert.match(errors[0], lacking)
    }
    // With no behaviour of either pair, the kind is allowed and the pair is still missing.
    const errors = await problemsOf(declared(0, 0, 8))
    assert.ok(errors.length > 0, 'a task of established behaviours alone passed')
    assert.ok(errors.every(e => !/has the kind/.test(e)), errors.join('\n'))
    assert.match(errors.join('\n'), /\bimplied\b/)
  })

  test('(guard) a list of behaviours passes, and the limits of other tasks stay', async () => {
    assert.deepEqual(await problemsOf(declared(5, 3)), [])
    assert.deepEqual(await problemsOf(declared(6, 6), { specBacked: null }), [])
    const five = await problemsOf(declared(3, 2))
    assert.equal(five.length, 1, five.join('\n'))
    assert.match(five[0], /^fx-1: .*\b5\b/)
  })

  test('(guard) a spec-backed task takes no other kind and no second pair', async () => {
    for (const extra of ['unreported', 'implicit']) {
      const errors = await problemsOf({ ...declared(4, 4), B8: extra })
      assert.ok(errors.length > 0, `${extra} was accepted`)
    }
    const bugs = await problemsOf({ ...declared(0, 0, 6), B7: 'reported', B8: 'unreported' })
    assert.ok(bugs.length > 0, 'established was accepted beside reported and unreported')
  })
})

// --- the readers of a kind (guards) -----------------------------------------------------------------

const THREE = { B1: 'stated', B2: 'implied', B3: 'established', B4: 'established' }
const KINDS_OF_THREE = { stated: { met: 1, total: 1 }, implied: { met: 1, total: 1 }, established: { met: 1, total: 2 } }

describe('(guard) tallyBehaviours', () => {
  test('gives a count for each of three kinds', () => {
    const tests = [
      { name: 'B1: a', passed: true },
      { name: 'B2: a', passed: true },
      { name: 'B3: a', passed: true },
      { name: 'B4: a', passed: false }
    ]
    const tally = tallyBehaviours({ declared: THREE, tests })
    assert.deepEqual(tally.kinds, KINDS_OF_THREE)
    assert.deepEqual(tally.unmet, ['B4'])
  })
})

describe('(guard) a graded run with established behaviours', () => {
  const HIDDEN_PATH = 'test/open-x.test.mjs'
  const HIDDEN_TEST = [
    "import { test } from 'node:test'",
    "import assert from 'node:assert/strict'",
    "import { one, two, three, four } from '../src/x.mjs'",
    "test('B1: one', () => assert.equal(one(), 1))",
    "test('B2: two', () => assert.equal(two(), 2))",
    "test('B3: three', () => assert.equal(three(), 3))",
    "test('B4: four', () => assert.equal(four(), 4))",
    ''
  ].join('\n')
  const answer = four => `export const one = () => 1\nexport const two = () => 2\nexport const three = () => 3\nexport const four = () => ${four}\n`

  const lines = []
  let row

  before(() => {
    const root = join(TMP, 'grade-root')
    const work = join(TMP, 'grade-work')
    mkdirSync(work, { recursive: true })
    write(join(root, '.cache', 'kettle', 'snapshots', 'baseline', 'package.json'), '{ "name": "mini", "type": "module", "private": true }\n')
    write(join(root, '.cache', 'kettle', 'snapshots', 'baseline', 'README.md'), '# mini\n')
    write(join(root, 'tasks', 'T11', 'task.json'), {
      task: 'T11',
      target: 'kettle',
      style: 'open',
      snapshot: 'baseline',
      commit: 'c'.repeat(40),
      behaviours: THREE,
      hidden: [HIDDEN_PATH],
      oracle: ['src/x.mjs'],
      sha256: { [HIDDEN_PATH]: sha256(HIDDEN_TEST), 'src/x.mjs': sha256(answer(4)) }
    })
    write(join(root, 'tasks', 'T11', 'allowed.txt'), 'src/**\ntest/**\nREADME.md\nCHANGELOG.md\n')
    write(join(root, '.cache', 'kettle', 'T11', HIDDEN_PATH), HIDDEN_TEST)
    write(join(root, '.cache', 'kettle', 'T11', 'src/x.mjs'), answer(4))

    // A stored run that gets one of the two established behaviours wrong.
    const wrong = { ...loadTask({ root, task: 'T11' }), oracleDir: join(TMP, 'wrong-answer') }
    write(join(wrong.oracleDir, 'src/x.mjs'), answer(5))
    const env = { PATH: process.env.PATH, HOME: TMP, CHRONOMETER_DISPOSABLE_RUNNER: '1' }
    const { runDir } = buildOracleRun({ loaded: wrong, outDir: join(TMP, 'run-wrong'), workRoot: work, repoRoot: root, parentEnv: env })

    const saved = process.env.CHRONOMETER_DISPOSABLE_RUNNER
    process.env.CHRONOMETER_DISPOSABLE_RUNNER = '1'
    try {
      const code = gradeMain(['run', runDir, '--task', 'T11', '--work-root', work], { env: { ...process.env, CHRONOMETER_ROOT: root }, log: line => lines.push(line) })
      assert.equal(code, 0, lines.join('\n'))
    } finally {
      if (saved === undefined) delete process.env.CHRONOMETER_DISPOSABLE_RUNNER
      else process.env.CHRONOMETER_DISPOSABLE_RUNNER = saved
    }
    const { criteria } = JSON.parse(readFileSync(join(runDir, 'grades.json'), 'utf8'))
    row = gradeFields(criteria)
  })

  test('the result and the row built from it hold the third kind', () => {
    assert.deepEqual(row.hidden.behaviours, { met: 3, total: 4, kinds: KINDS_OF_THREE, unmet: ['B4'] })
  })

  test('the behaviours line of the grade command prints it', () => {
    assert.ok(lines.some(line => line.includes('behaviours met 3/4 (stated 1/1, implied 1/1, established 1/2); unmet B4')), lines.join('\n'))
  })
})

describe('(guard) the Behaviours table of the report', () => {
  test('shows established beside stated and implied', () => {
    const ledgerRow = (rep, established, unmet) => ({
      runId: `fx-1-vibe-${rep}`,
      phase: 'p',
      task: 'fx-1',
      arm: 'vibe',
      rep,
      status: 'ok',
      hidden: {
        passed: 20,
        total: 20,
        pass: unmet.length === 0,
        status: unmet.length === 0 ? 'pass' : 'fail',
        behaviours: {
          met: 9 + established,
          total: 16,
          kinds: { stated: { met: 5, total: 5 }, implied: { met: 4, total: 4 }, established: { met: established, total: 7 } },
          unmet
        }
      }
    })
    const rows = [ledgerRow(1, 7, []), ledgerRow(2, 4, ['B10', 'B11', 'B12'])]
    const { markdown } = renderReport({ rows, phase: { id: 'p', repetitions: 2 } })
    assert.ok(markdown.includes('| fx-1 | vibe | 2 | 2 | 14.5 of 16 | 5.0 of 5 stated, 4.0 of 4 implied, 5.5 of 7 established |'), markdown)
  })
})

describe('(guard) the precheck of a task with established behaviours', () => {
  const check = tests => behaviourProblems({
    task: 'fx-1',
    manifest: { task: 'fx-1', hidden: [HIDDEN], behaviours: { B1: 'stated', B2: 'implied', B3: 'established' } },
    target: DECLARATION,
    snapshotDir: join(TMP, 'no-snapshot'),
    tests
  })
  const failing = id => ({ name: `${id}: x`, title: `${id}: x`, passed: false, ran: true })

  test('tallies the third kind, and passes when none is met on the snapshot', () => {
    const { problems, tally } = check([failing('B1'), failing('B2'), failing('B3')])
    assert.deepEqual(problems, [])
    assert.deepEqual(tally.kinds.established, { met: 0, total: 1 })
  })

  test('names an established behaviour that no test carries, and one already met', () => {
    const untested = check([failing('B1'), failing('B2')])
    assert.equal(untested.problems.length, 1, untested.problems.join('\n'))
    assert.match(untested.problems[0], /no hidden test carries B3/)

    const met = check([failing('B1'), failing('B2'), { ...failing('B3'), passed: true }])
    assert.equal(met.problems.length, 1, met.problems.join('\n'))
    assert.match(met.problems[0], /B3 already met/)
  })
})

describe('(guard) isBugHunt', () => {
  test('stays false for a task with established behaviours, so readme-route is still graded', () => {
    const route = gradeConventions({
      dir: TMP,
      base: 'a'.repeat(40),
      commits: [],
      allowed: ['src/**', 'src/router.mjs', 'README.md', 'CHANGELOG.md'],
      behaviours: THREE,
      diff: []
    }).find(c => c.id === 'readme-route')
    assert.equal(route.status, 'fail', route.detail)
  })
})

// Behaviours: the tag, the tally, the grader's criterion, the ledger fields and what the grade
// command prints. Spec: outcome-grading (Behaviours met; The grade command prints behaviours);
// task-catalog (Replaced baseline files carry no behaviour id, the grader half). Every directory
// is built under os.tmpdir(); no target source is read.

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, describe, test } from 'node:test'

import { main as gradeMain } from '../bin/grade.mjs'
import { gradeFields } from '../bin/run.mjs'
import { behaviourOf, tallyBehaviours } from '../lib/behaviours.mjs'
import { gradeConventions } from '../graders/conventions.mjs'
import { gradeHiddenFailToPass } from '../graders/hidden.mjs'
import { STATUS, criterion } from '../lib/criterion.mjs'
import { buildOracleRun, exemptHiddenPaths, gradeOracle, loadTask, writeGrades } from '../lib/grade-run.mjs'
import { loadTargets } from '../lib/targets.mjs'

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'chrono-behaviours-')))
after(() => rmSync(TMP, { recursive: true, force: true }))

const t = (name, passed = true) => ({ name, passed })
/** A vitest leaf: the full name, the test's own title, its describe titles, whether it ran. */
const leaf = (file, title, { passed = true, ancestors = [], ran = true } = {}) => ({ name: `${file} > ${[...ancestors, title].join(' ')}`, title, ancestors, passed, ran })

describe('behaviourOf', () => {
  test('reads the tag at the start of a name', () => {
    assert.equal(behaviourOf('B3: a warning is raised once'), 'B3')
    assert.equal(behaviourOf('B12: twelve'), 'B12')
  })

  test('reads the tag only at the start of the test\'s own title', () => {
    assert.equal(behaviourOf('B4: refuses nonsense', ['the till']), 'B4')
    assert.equal(behaviourOf('the till B2: counts'), null)
    assert.equal(behaviourOf('test/x.test.ts > B4: refuses nonsense'), null)
  })

  test('a tag in a describe title above the test leaves it untagged, whatever its own title holds', () => {
    assert.equal(behaviourOf('counts', ['B3: outer']), null)
    assert.equal(behaviourOf('B4: inner', ['B3: outer']), null)
    assert.equal(behaviourOf('B4: inner', ['outer', 'middle']), 'B4')
  })

  test('a name with no tag, or a tag inside a word, has none', () => {
    assert.equal(behaviourOf('counts a delivery'), null)
    assert.equal(behaviourOf('AB1: not a tag'), null)
    assert.equal(behaviourOf('B1 without the colon'), null)
    assert.equal(behaviourOf('B1:no space'), null)
    assert.equal(behaviourOf(''), null)
    assert.equal(behaviourOf(undefined), null)
  })

  test('a title with two tags has none', () => {
    assert.equal(behaviourOf('B3: outer > B4: inner'), null)
    assert.equal(behaviourOf('B1: B2: both'), null)
  })
})

describe('tallyBehaviours', () => {
  const declared = { B1: 'stated', B2: 'stated', B3: 'implied', B4: 'implied' }

  test('one failing test of three leaves the behaviour unmet', () => {
    const tally = tallyBehaviours({
      declared,
      tests: [t('B1: a'), t('B2: a'), t('B2: b', false), t('B2: c'), t('B3: a'), t('B4: a')]
    })
    assert.equal(tally.met, 3)
    assert.equal(tally.total, 4)
    assert.deepEqual(tally.unmet, ['B2'])
    assert.deepEqual(tally.untested, [])
  })

  test('kinds are counted apart', () => {
    const tally = tallyBehaviours({ declared, tests: [t('B1: a'), t('B2: a', false), t('B3: a'), t('B4: a', false)] })
    assert.deepEqual(tally.kinds, { stated: { met: 1, total: 2 }, implied: { met: 1, total: 2 } })
  })

  test('an id no test carries is unmet and untested', () => {
    const tally = tallyBehaviours({ declared, tests: [t('B1: a'), t('B2: a'), t('B3: a')] })
    assert.deepEqual(tally.unmet, ['B4'])
    assert.deepEqual(tally.untested, ['B4'])
  })

  test('an id a test carries and declared lacks is undeclared, and counts for nothing', () => {
    const tally = tallyBehaviours({ declared, tests: [t('B1: a'), t('B9: a'), t('B9: b', false)] })
    assert.deepEqual(tally.undeclared, ['B9'])
    assert.equal(tally.met, 1)
    assert.equal(tally.total, 4)
  })

  test('a test without an id is counted as untagged', () => {
    const tally = tallyBehaviours({ declared, tests: [t('plain'), t('B1: a'), t('B3: x > B4: y')] })
    assert.equal(tally.untagged, 2)
  })

  test('the unmet ids come in numeric order', () => {
    const big = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`B${i + 1}`, 'stated']))
    assert.deepEqual(tallyBehaviours({ declared: big, tests: [] }).unmet, Object.keys(big))
  })

  test('an exempt file\'s untagged tests are left out of every count', () => {
    const tests = [
      leaf('test/migrations.test.ts', 'counts the migrations', { passed: false }),
      leaf('test/migrations.test.ts', 'another'),
      leaf('test/new.test.ts', 'B1: a'),
      leaf('test/new.test.ts', 'B2: a'),
      leaf('test/new.test.ts', 'B3: a'),
      leaf('test/new.test.ts', 'B4: a')
    ]
    const tally = tallyBehaviours({ declared, tests, exempt: ['test/migrations.test.ts'] })
    assert.equal(tally.met, 4)
    assert.equal(tally.untagged, 0)
    assert.equal(tallyBehaviours({ declared, tests }).untagged, 2)
  })

  test('an exempt file that failed to load is left out too', () => {
    const tally = tallyBehaviours({ declared, tests: [t('test/migrations.test.ts', false), t('B1: a')], exempt: ['test/migrations.test.ts'] })
    assert.equal(tally.untagged, 0)
  })

  // outcome-grading "Behaviours met": every test that carries the id passes, so one that did not run leaves it unmet.
  test('a test that did not run leaves its behaviour unmet, though its other test passed', () => {
    const tests = [
      leaf('test/new.test.ts', 'B1: a'),
      leaf('test/new.test.ts', 'B2: a'),
      leaf('test/new.test.ts', 'B2: b', { passed: false, ran: false }),
      leaf('test/new.test.ts', 'B3: a'),
      leaf('test/new.test.ts', 'B4: a')
    ]
    const tally = tallyBehaviours({ declared, tests })
    assert.deepEqual(tally.unmet, ['B2'])
    assert.equal(tally.notRun, 1)
    assert.equal(tally.met, 3)
  })

  test('the tests under a tagged describe count as untagged, not as its behaviour', () => {
    const tests = [leaf('test/new.test.ts', 'counts', { ancestors: ['B1: group'] }), leaf('test/new.test.ts', 'B2: a')]
    const tally = tallyBehaviours({ declared, tests })
    assert.equal(tally.untagged, 1)
    assert.ok(tally.untested.includes('B1'))
  })

  test('a file that fails to load meets nothing', () => {
    const tally = tallyBehaviours({ declared, tests: [t('test/new.test.ts', false)] })
    assert.equal(tally.met, 0)
    assert.equal(tally.untagged, 1)
    assert.deepEqual(tally.unmet, ['B1', 'B2', 'B3', 'B4'])
  })
})

// --- the grader on a real (node:test) run ----------------------------------------------------------

const sha256 = (text) => createHash('sha256').update(text).digest('hex')
const write = (path, text) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

const HIDDEN_PATH = 'test/open-x.test.mjs'
const HIDDEN_TEST = [
  "import { test } from 'node:test'",
  "import assert from 'node:assert/strict'",
  "import { one, two, three } from '../src/x.mjs'",
  "test('B1: one', () => assert.equal(one(), 1))",
  "test('B2: two, first', () => assert.equal(two(), 2))",
  "test('B2: two, second', () => assert.equal(two() + 0, 2))",
  "test('B3: three', () => assert.equal(three(), 3))",
  ''
].join('\n')
const ORACLE_GOOD = 'export const one = () => 1\nexport const two = () => 2\nexport const three = () => 3\n'
const ORACLE_BAD = 'export const one = () => 1\nexport const two = () => 2\nexport const three = () => 4\n'
const DECLARED = { B1: 'stated', B2: 'stated', B3: 'implied' }

const ROOT = join(TMP, 'root')
const WORK = join(TMP, 'work')
const parentEnv = { PATH: process.env.PATH, HOME: TMP, CHRONOMETER_DISPOSABLE_RUNNER: '1' }
let loaded

function task(id, extra = {}) {
  const manifest = {
    task: id,
    target: 'kettle',
    style: 'open',
    snapshot: 'baseline',
    commit: 'c'.repeat(40),
    ...extra,
    hidden: [HIDDEN_PATH],
    oracle: ['src/x.mjs'],
    sha256: { [HIDDEN_PATH]: sha256(HIDDEN_TEST), 'src/x.mjs': sha256(ORACLE_GOOD) }
  }
  write(join(ROOT, 'tasks', id, 'task.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  write(join(ROOT, 'tasks', id, 'allowed.txt'), 'src/**\ntest/**\nREADME.md\nCHANGELOG.md\n')
  write(join(ROOT, '.cache', 'kettle', id, HIDDEN_PATH), HIDDEN_TEST)
  write(join(ROOT, '.cache', 'kettle', id, 'src/x.mjs'), ORACLE_GOOD)
}

before(() => {
  write(join(ROOT, '.cache', 'kettle', 'snapshots', 'baseline', 'package.json'), '{ "name": "mini", "type": "module", "private": true }\n')
  write(join(ROOT, '.cache', 'kettle', 'snapshots', 'baseline', 'README.md'), '# mini\n')
  task('T11', { behaviours: DECLARED })
  task('T20')
  mkdirSync(WORK, { recursive: true })
  loaded = loadTask({ root: ROOT, task: 'T11' })
})

describe('the hidden grader records behaviours', () => {
  const hiddenOn = (oracleText, extra = {}) => {
    const dir = join(TMP, `checkout-${Math.random().toString(36).slice(2)}`)
    write(join(dir, 'src/x.mjs'), oracleText)
    write(join(dir, 'package.json'), '{ "type": "module" }\n')
    return gradeHiddenFailToPass({
      dir,
      hiddenDir: join(ROOT, '.cache', 'kettle', 'T11'),
      hiddenPaths: [HIDDEN_PATH],
      snapshotDir: join(ROOT, '.cache', 'kettle', 'snapshots', 'baseline'),
      target: loadTargets().kettle,
      oracle: true,
      parentEnv,
      ...extra
    })
  }

  test('all met on the right answer, with the counts as they are today', () => {
    const result = hiddenOn(ORACLE_GOOD, { behaviours: DECLARED })
    assert.equal(result.status, STATUS.PASS)
    assert.deepEqual(result.behaviours, { met: 3, total: 3, kinds: { stated: { met: 2, total: 2 }, implied: { met: 1, total: 1 } }, unmet: [] })
    assert.equal(result.passed, 4)
    assert.equal(result.total, 4)
  })

  test('one wrong test leaves one behaviour unmet and the criterion fail', () => {
    const result = hiddenOn(ORACLE_BAD, { behaviours: DECLARED })
    assert.equal(result.status, STATUS.FAIL)
    assert.equal(result.behaviours.met, 2)
    assert.deepEqual(result.behaviours.unmet, ['B3'])
    assert.deepEqual(result.behaviours.kinds, { stated: { met: 2, total: 2 }, implied: { met: 0, total: 1 } })
    assert.equal(result.passed, 3)
  })

  test('the criterion carries neither untested, undeclared nor untagged', () => {
    const result = hiddenOn(ORACLE_GOOD, { behaviours: { ...DECLARED, B4: 'implied' } })
    assert.deepEqual(Object.keys(result.behaviours).sort(), ['kinds', 'met', 'total', 'unmet'])
    assert.deepEqual(result.behaviours.unmet, ['B4'])
  })

  test('a file that cannot load meets nothing and gives the error as it does today', () => {
    const result = hiddenOn('export const one = () => 1\nthrow new Error("the till does not start")\n', { behaviours: DECLARED })
    assert.equal(result.status, STATUS.FAIL)
    assert.equal(result.behaviours.met, 0)
    assert.deepEqual(result.behaviours.unmet, ['B1', 'B2', 'B3'])
  })

  test('an exempt hidden file counts for the status and not for the tally', () => {
    const dir = join(TMP, 'checkout-exempt')
    write(join(dir, 'src/x.mjs'), ORACLE_GOOD)
    write(join(dir, 'package.json'), '{ "type": "module" }\n')
    const hiddenDir = join(TMP, 'hidden-exempt')
    write(join(hiddenDir, HIDDEN_PATH), HIDDEN_TEST)
    write(join(hiddenDir, 'test/replaced.test.mjs'), "import { test } from 'node:test'\ntest('a baseline test, no id', () => { throw new Error('x') })\n")
    const result = gradeHiddenFailToPass({
      dir,
      hiddenDir,
      hiddenPaths: [HIDDEN_PATH, 'test/replaced.test.mjs'],
      snapshotDir: join(ROOT, '.cache', 'kettle', 'snapshots', 'baseline'),
      target: loadTargets().kettle,
      behaviours: DECLARED,
      exempt: ['test/replaced.test.mjs'],
      oracle: true,
      parentEnv
    })
    assert.equal(result.status, STATUS.FAIL)
    assert.equal(result.total, 5)
    assert.equal(result.behaviours.met, 3)
  })

  test('an unobserved criterion records no behaviours', () => {
    const result = hiddenOn(ORACLE_GOOD, { behaviours: DECLARED, oracle: false, parentEnv: { PATH: process.env.PATH } })
    assert.equal(result.status, STATUS.UNOBSERVED)
    assert.equal('behaviours' in result, false)
  })

  test('a task without behaviours grades as before', () => {
    const result = hiddenOn(ORACLE_GOOD)
    assert.equal('behaviours' in result, false)
    assert.deepEqual(gradeFields([result]).hidden, { passed: 4, total: 4, pass: true, status: 'pass', reason: '4/4 passed' })
  })

  test('the ledger row copies the tally to hidden.behaviours', () => {
    const result = hiddenOn(ORACLE_BAD, { behaviours: DECLARED })
    const { hidden } = gradeFields([result])
    assert.deepEqual(hidden.behaviours, result.behaviours)
    assert.equal(hidden.pass, false)
  })

  test('an unobserved hidden result gives a row with no behaviours', () => {
    const { hidden } = gradeFields([criterion('hidden-fail-to-pass', { status: STATUS.UNOBSERVED, detail: 'not run' })])
    assert.deepEqual(hidden, { status: 'unobserved', reason: 'not run' })
  })

  // eval-report, Quality measures of rows graded before: "A new row", "A run that was never graded"
  test('the row always holds the quality field: the values of a criterion that was taken', () => {
    const taken = criterion('change-complexity', { status: STATUS.PASS, detail: 'words', addedCodeLines: 40, touchedFunctions: 3 })
    const { quality } = gradeFields([taken], { status: 'graded', reason: null })
    const entry = quality['change-complexity']
    assert.equal(entry.status, 'pass')
    assert.deepEqual([entry.addedCodeLines, entry.touchedFunctions], [40, 3])
    assert.ok(!('id' in entry) && !('detail' in entry), 'the values only')
    assert.deepEqual(quality['change-duplication'], { status: 'unobserved', reason: 'the grader recorded no change-duplication' })
  })

  test('an unobserved criterion keeps its reason in the quality field', () => {
    const lacking = criterion('change-duplication', { status: STATUS.UNOBSERVED, detail: 'jscpd not found on PATH' })
    const { quality } = gradeFields([lacking], { status: 'graded', reason: null })
    assert.deepEqual(quality['change-duplication'], { status: 'unobserved', reason: 'jscpd not found on PATH' })
  })

  test('a run no grader ran for has both entries unobserved with the reason in grading', () => {
    const grading = { status: 'unobserved', reason: 'the run ended before its scaffold commit, so it has no grading base' }
    assert.deepEqual(gradeFields([], grading).quality, {
      'change-complexity': { status: 'unobserved', reason: grading.reason },
      'change-duplication': { status: 'unobserved', reason: grading.reason }
    })
    assert.deepEqual(Object.keys(gradeFields([]).quality).sort(), ['change-complexity', 'change-duplication'])
  })

  test('exemptHiddenPaths lists the hidden paths the snapshot holds', () => {
    const snapshotDir = join(ROOT, '.cache', 'kettle', 'snapshots', 'baseline')
    assert.deepEqual(exemptHiddenPaths({ hiddenPaths: ['README.md', HIDDEN_PATH], snapshotDir }), ['README.md'])
  })
})

describe('regrade, oracle grade and the grade command', () => {
  test('an oracle grade of an open task passes and carries the tally', () => {
    const outcome = gradeOracle({ root: ROOT, task: 'T11', workRoot: WORK, loaded, parentEnv })
    assert.equal(outcome.ok, true, JSON.stringify(outcome.failing))
    const hidden = outcome.criteria.find((c) => c.id === 'hidden-fail-to-pass')
    assert.equal(hidden.behaviours.met, 3)
  })

  test('an oracle grade of a task without behaviours has none', () => {
    const outcome = gradeOracle({ root: ROOT, task: 'T20', workRoot: WORK, parentEnv })
    assert.equal(outcome.criteria.find((c) => c.id === 'hidden-fail-to-pass').behaviours, undefined)
  })

  test('bin/grade.mjs run prints the behaviours met and the unmet ids, and writes them to grades.json', () => {
    const wrong = { ...loaded, oracleDir: join(TMP, 'oracle-bad') }
    write(join(wrong.oracleDir, 'src/x.mjs'), ORACLE_BAD)
    const { runDir } = buildOracleRun({ loaded: wrong, outDir: join(TMP, 'run-bad'), workRoot: WORK, repoRoot: ROOT, parentEnv })
    const lines = []
    const saved = { ...process.env }
    process.env.CHRONOMETER_DISPOSABLE_RUNNER = '1'
    let code
    try {
      code = gradeMain(['run', runDir, '--task', 'T11', '--work-root', WORK], { env: { ...process.env, CHRONOMETER_ROOT: ROOT }, log: (line) => lines.push(line) })
    } finally {
      for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
      Object.assign(process.env, saved)
    }
    assert.equal(code, 0)
    assert.ok(lines.some((line) => /behaviours met 2\/3 \(stated 2\/2, implied 0\/1\); unmet B3/.test(line)), lines.join('\n'))
    const grades = JSON.parse(readFileSync(join(runDir, 'grades.json'), 'utf8'))
    assert.deepEqual(grades.criteria.find((c) => c.id === 'hidden-fail-to-pass').behaviours.unmet, ['B3'])
  })

  test('bin/grade.mjs prints no behaviours line for a task without behaviours', () => {
    const lines = []
    const code = gradeMain(['oracle', 'T20', '--work-root', WORK], { env: { ...process.env, CHRONOMETER_ROOT: ROOT, CHRONOMETER_DISPOSABLE_RUNNER: '1' }, log: (line) => lines.push(line) })
    assert.equal(code, 0, lines.join('\n'))
    assert.ok(!lines.some((line) => /behaviours/.test(line)))
  })

  test('writeGrades is untouched: a result without behaviours writes the same keys', () => {
    const dir = join(TMP, 'wg')
    mkdirSync(dir, { recursive: true })
    writeGrades(dir, { gradingBase: 'a', head: 'b', oracle: false, criteria: [], tally: {} })
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(dir, 'grades.json'), 'utf8'))), ['gradingBase', 'head', 'oracle', 'tally', 'criteria'])
  })
})

describe('readme-route for a bug hunt', () => {
  const run = (behaviours) =>
    gradeConventions({
      dir: TMP,
      base: 'a'.repeat(40),
      commits: [],
      allowed: ['src/**', 'src/router.mjs', 'README.md', 'CHANGELOG.md'],
      behaviours,
      diff: []
    }).find((c) => c.id === 'readme-route')

  test('is n/a when the kinds are reported and unreported', () => {
    const result = run({ B1: 'reported', B2: 'unreported' })
    assert.equal(result.status, STATUS.NOT_APPLICABLE)
    assert.match(result.detail, /adds no route/)
  })

  test('is graded as before for an open task that adds a route', () => {
    assert.equal(run({ B1: 'stated', B2: 'implied' }).status, STATUS.FAIL)
    assert.equal(run(null).status, STATUS.FAIL)
    assert.equal(run(undefined).status, STATUS.FAIL)
  })
})

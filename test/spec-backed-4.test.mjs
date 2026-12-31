// The fourth spec-backed comparison: its two phases and its plan (eval-report "A phase names its main
// measure"; task-catalog "The tasks of the third spec-backed comparison", "A spec-backed task is tried
// with and without the living specs"; docs/spec-backed-4-plan.md). The two tasks were written for the
// third comparison, whose phase files are removed. What needs their folders skips until both are in
// the catalog. Nothing here reads a snapshot, an audit record or a trial answer, which only the
// authoring machine holds.

import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { validateTaskDir } from '../lib/catalog.mjs'
import { controlProblems, interleave, validatePhase } from '../lib/phase.mjs'
import { stratifiedPermutationTest } from '../lib/stats.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (...parts) => readFileSync(join(ROOT, ...parts), 'utf8')
const phaseOf = id => JSON.parse(read('phases', `${id}.json`))
const manifestOf = id => JSON.parse(read('tasks', id, 'task.json'))
const TASKS = ['griddle-10', 'griddle-11']
const missing = TASKS.filter(id => !existsSync(join(ROOT, 'tasks', id, 'task.json')))
const skip = missing.length ? `${missing.join(' and ')} ${missing.length === 1 ? 'is' : 'are'} not in the catalog yet` : false
const control = phaseOf('spec-backed-4-control')
const main = phaseOf('spec-backed-4')
const runsOf = phase => interleave(phase)
const SPEC_ARMS = ['openspec', 'interlock']
const ONCE = ['vibe', 'plan-mode', 'spec-kit', 'superpowers']

// The plan is read inside each test, so the phases are checked whether or not it is there.
const plan = () => read('docs', 'spec-backed-4-plan.md')

/** The rows of the first table of the plan whose header holds every name of `columns`. */
function tableRows(columns) {
  const cellsOf = line => line.split('|').slice(1, -1).map(cell => cell.trim().replaceAll('`', ''))
  const lines = plan().split('\n')
  for (let at = 0; at < lines.length; at += 1) {
    if (!lines[at].startsWith('|') || !/^\|[\s:|-]+\|$/.test(lines[at + 1] ?? '')) continue
    const header = cellsOf(lines[at]).map(name => name.toLowerCase())
    if (!columns.every(name => header.includes(name))) continue
    const rows = []
    for (let row = at + 2; lines[row]?.startsWith('|'); row += 1) {
      const cells = cellsOf(lines[row])
      rows.push(Object.fromEntries(header.map((name, index) => [name, cells[index] ?? ''])))
    }
    return rows
  }
  assert.fail(`the plan has no table with the columns ${columns.join(', ')}`)
}

const matchAll = (text, patterns) => {
  for (const pattern of patterns) assert.match(text, pattern)
}

describe('the phases of the fourth spec-backed comparison', () => {
  test('both are valid, run the two tasks twice and differ from their ids on', () => {
    for (const [phase, id] of [[control, 'spec-backed-4-control'], [main, 'spec-backed-4']]) {
      assert.deepEqual(validatePhase(phase).errors, [], id)
      assert.deepEqual([phase.id, phase.tasks, phase.repetitions], [id, TASKS, 2])
    }
  })

  test('the comparison holds the six arms, and only the two spec arms keep the specs', () => {
    assert.deepEqual(main.arms, phaseOf('spec-backed').arms)
    assert.deepEqual(main.livingSpecsFor, SPEC_ARMS)
    assert.deepEqual([main.focusArm, main.focusAgainst], ['interlock', ['vibe', 'plan-mode', 'openspec']])
    assert.deepEqual([main.control, main.smoke, main.ceilingUsd], [control.id, undefined, 400])
  })

  test('planted faults decide, and no review is part of it', () => {
    assert.equal(main.mainMeasure, 'plantedFaults')
    for (const phase of [control, main]) {
      assert.equal(phase.reviewedProblems, undefined, `${phase.id} reviewedProblems`)
      assert.equal(phase.reviewChecklists, undefined, `${phase.id} reviewChecklists`)
    }
  })

  test('the control holds the two spec arms without the specs, and fits the comparison', () => {
    assert.deepEqual(control.arms, SPEC_ARMS)
    assert.deepEqual(control.livingSpecsFor, [])
    assert.deepEqual([control.smoke, control.ceilingUsd], [true, 200])
    assert.deepEqual(controlProblems(main, control), [])
  })

  test('neither differs from spec-backed in anything an arm can feel', () => {
    const first = phaseOf('spec-backed')
    for (const phase of [control, main]) {
      for (const key of ['model', 'effort', 'cli', 'permissionMode', 'authVar', 'workRoot', 'conditions', 'graderRules', 'stepBudgetUsd', 'stepMaxTurns', 'stepWallClockMinutes', 'gateRepeatLimit']) {
        assert.deepEqual(phase[key], first[key], `${phase.id} ${key}`)
      }
    }
  })

  test('the four arms outside the test run once, so the phases hold 16 runs and 8', () => {
    assert.deepEqual(main.onceFor, ONCE)
    assert.equal(control.onceFor, undefined)
    assert.equal(runsOf(main).length, 16)
    assert.equal(runsOf(control).length, 8)
    for (const task of TASKS) {
      for (const arm of main.arms) {
        const runs = runsOf(main).filter(run => run.task === task && run.arm === arm).length
        assert.equal(runs, SPEC_ARMS.includes(arm) ? 2 : 1, `${arm} on ${task}`)
      }
    }
  })

  test('the phases of the third comparison are gone', () => {
    for (const id of ['spec-backed-3-control', 'spec-backed-3']) assert.equal(existsSync(join(ROOT, 'phases', `${id}.json`)), false, id)
  })
})

describe('the plan of the fourth spec-backed comparison', () => {
  test('it gives the runs and the ceiling of each phase as the phase files hold them', () => {
    const rows = tableRows(['phase', 'runs', 'ceiling'])
    for (const phase of [control, main]) {
      const row = rows.find(candidate => candidate.phase === phase.id)
      assert.deepEqual([row?.runs, row?.ceiling], [String(runsOf(phase).length), `$${phase.ceilingUsd}`], phase.id)
    }
  })

  test('it names the one test, its measure, its smallest p and what a clean split in three and in two strata gives', () => {
    // Four strata, an arm and a task each: `split` of them clean, the rest tied.
    const pOf = split => stratifiedPermutationTest([0, 1, 2, 3].map(at => [[1, 1], at < split ? [0, 0] : [1, 1]])).p
    const [four, three, two] = [pOf(4).toFixed(4), pOf(3).toFixed(3), pOf(2).toFixed(3)]
    assert.deepEqual([four, three, two], ['0.0015', '0.009', '0.056'])
    const text = plan()
    matchAll(text, [/\bone test\b/i, /two-sided/i, /\bexact\b/i, /8 runs against 8/, /share of planted faults noticed/, /"mainMeasure": "plantedFaults"/])
    for (const [strata, p] of [['all four', four], ['three', three], ['two', two]]) {
      assert.match(text, new RegExp(`\\b${strata}\\b[^\\n]*${p.replace('.', '\\.')}\\b`, 'i'), `${strata} strata give ${p}`)
    }
    assert.match(text, /0\.056\b[^\n]*not shown/)
  })

  test('it names the two measures beside the test, in one family', () => {
    matchAll(plan(), [/one Holm family/, /share of behaviours met/, /`established` behaviours/])
  })

  test('it says how large a difference the test would find, and that the figures are simulated', () => {
    matchAll(plan(), [/0\.05 about one time in five/, /0\.10 about two times in three/, /0\.15 nearly always/, /simulated, not measured/])
  })

  test('it fixes the readings, in the order they are tried', () => {
    assert.match(plan(), /tried in this order/)
    const rows = plan().split('\n').filter(line => line.startsWith('|'))
    const readings = [
      [/p below 0\.05, kept higher/, /noticed more/],
      [/p below 0\.05, kept lower/, /noticed less/],
      [/smaller than 0\.10/, /within what two runs of one arm differed by/],
      [/not shown otherwise/, /no proof of equality/]
    ]
    const at = readings.map(patterns => {
      const found = rows.findIndex(row => patterns.every(pattern => pattern.test(row)))
      assert.notEqual(found, -1, `no reading row holds ${patterns.join(' and ')}`)
      return found
    })
    assert.deepEqual(at, [...at].sort((a, b) => a - b), 'the readings are out of order')
    assert.equal(new Set(at).size, readings.length)
  })

  test('it says that no pair of arms can pass', () => {
    matchAll(plan(), [/no pair of arms can pass/i, /\b0\.11\b/])
  })

  test('it says that the measure was chosen on results, and what a result would not mean', () => {
    matchAll(plan(), [/this choice was made on results/i, /no count of mistakes/, /does not show whether they lead to fewer mistakes/])
  })

  test('it gives the rule for a task, says that it reads no label, and gives each task its figures', () => {
    matchAll(plan(), [
      /before the first answer was measured/,
      /at least four of every six have a score/,
      /span at least 0\.10/,
      /at most half of them reach 0\.95/,
      /the rule reads no label/i,
      /No trial agent was told that its tests would be measured/
    ])
    const rows = tableRows(['task', 'answers', 'with a score', 'lowest', 'highest', 'at 0.95 or more', 'decision'])
    assert.deepEqual(rows.map(row => row.task), TASKS)
    for (const row of rows) {
      const [answers, scored, lowest, highest, top] = [row.answers, row['with a score'], row.lowest, row.highest, row['at 0.95 or more']].map(Number)
      assert.ok([answers, scored, lowest, highest, top].every(Number.isFinite), `${row.task}: ${JSON.stringify(row)}`)
      // The rule, applied to the figures the plan gives.
      const room = scored * 6 >= answers * 4 && highest - lowest >= 0.10 - 1e-9 && top * 2 <= scored
      assert.match(row.decision, room ? /^kept\b/ : /^left out\b/, `${row.task}: the decision is not what the rule gives`)
    }
  })

  test('it reads the control before the comparison is paid for, by a rule', () => {
    matchAll(plan(), [
      /read before the comparison is paid for/i,
      /at most one of its four runs of the control does not/,
      /each task has one that does/,
      /this plan is changed before anything else is paid for/,
      /`node bin\/compare\.mjs spec-backed-4`/
    ])
  })

  test('it says who knew what', () => {
    matchAll(plan(), [
      /^\| Authors and checkers of the two tasks \|[^\n]*how any arm did on any task/m,
      /^\| The trial agents \|[^\n]*that their own tests would be measured/m,
      /^\| Whoever chose the measure and wrote this plan, the phases and the harness \| every result of `spec-backed`[^|\n]*\| nothing \|/m
    ])
  })

  test('it names the limits', () => {
    const limits = plan().split(/^## /m).find(section => /^limits/i.test(section.split('\n')[0]))
    assert.ok(limits, 'the plan has no section of limits')
    matchAll(limits, [
      /chosen after correctness had shown no room/i,
      /fewer mistakes/,
      /production lines a run added/,
      /suite is red/,
      /differ in time/i,
      /`openspec\/` folder[^\n]*archived changes/i,
      /`CLAUDE\.md`/,
      /models of one family/i
    ])
  })

  test('it says that one revision of griddle-10 was not blind', () => {
    assert.match(plan(), /one revision of `griddle-10` was not blind/i)
  })

  test('nothing in it is left as a placeholder', () => {
    assert.doesNotMatch(plan(), /@@/)
  })
})

describe('the tasks of the fourth spec-backed comparison', { skip }, () => {
  const countOf = (id, kind) => Object.values(manifestOf(id).behaviours).filter(value => value === kind).length
  const sizeOf = id => Object.keys(manifestOf(id).behaviours).length

  test('they pass the validator', async () => {
    for (const id of TASKS) assert.deepEqual(await validateTaskDir(join(ROOT, 'tasks', id), { root: ROOT }), [], id)
  })

  test('The size of a new task', () => {
    for (const id of TASKS) {
      assert.ok(sizeOf(id) >= 14 && sizeOf(id) <= 20, `${id} declares ${sizeOf(id)} behaviours`)
      assert.ok(countOf(id, 'implied') >= 4, `${id} implied`)
      assert.ok(countOf(id, 'established') >= 6, `${id} established`)
      assert.ok(new Set(manifestOf(id).specBacked.capabilities).size >= 4, `${id} capabilities`)
    }
  })

  test('The plan states what the manifests hold', () => {
    const rows = tableRows(['task', 'behaviours', 'stated', 'implied', 'established', 'capabilities'])
    for (const id of TASKS) {
      const row = rows.find(candidate => candidate.task === id)
      assert.deepEqual(
        [row?.behaviours, row?.stated, row?.implied, row?.established, row?.capabilities],
        [sizeOf(id), countOf(id, 'stated'), countOf(id, 'implied'), countOf(id, 'established'), new Set(manifestOf(id).specBacked.capabilities).size].map(String),
        id
      )
    }
  })

  test("The plan gives the audit's counts", () => {
    const rows = tableRows(['task', 'agrees', 'silent'])
    for (const id of TASKS) {
      const row = rows.find(candidate => candidate.task === id)
      assert.match(`${row?.agrees} ${row?.silent}`, /^\d+ \d+$/, id)
      assert.equal(Number(row.agrees) + Number(row.silent), sizeOf(id), `${id}: every behaviour is agrees or silent`)
    }
    matchAll(plan(), [/none is marked `contradicts`/i, /no living spec of either start describes its feature/i])
  })
})

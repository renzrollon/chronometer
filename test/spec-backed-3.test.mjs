// The third spec-backed comparison: its two phases and its plan (task-catalog "The tasks of the third
// spec-backed comparison", "The living specs are audited against each behaviour";
// docs/spec-backed-3-plan.md). The two tasks reach this repository when the owner adopts them; what
// needs them skips until both are there. Nothing here reads a snapshot or an audit record, which only
// the authoring machine holds.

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
const skip = missing.length ? `the owner has not adopted ${missing.join(' and ')} yet` : false
const control = phaseOf('spec-backed-3-control')
const main = phaseOf('spec-backed-3')
const runsOf = phase => interleave(phase)
const SPEC_ARMS = ['openspec', 'interlock']
const ONCE = ['vibe', 'plan-mode', 'spec-kit', 'superpowers']

// The plan is read inside each test, so the phases are checked whether or not it is there.
const plan = () => read('docs', 'spec-backed-3-plan.md')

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

describe('the phases of the third spec-backed comparison', () => {
  test('both are valid, run the two new tasks twice and differ from their ids on', () => {
    for (const [phase, id] of [[control, 'spec-backed-3-control'], [main, 'spec-backed-3']]) {
      assert.deepEqual(validatePhase(phase).errors, [], id)
      assert.deepEqual([phase.id, phase.tasks, phase.repetitions], [id, TASKS, 2])
    }
  })

  test('the comparison holds the six arms, and only the two spec arms keep the specs', () => {
    assert.deepEqual(main.arms, phaseOf('spec-backed').arms)
    assert.deepEqual(main.livingSpecsFor, SPEC_ARMS)
    assert.deepEqual([main.focusArm, main.focusAgainst], ['interlock', ['vibe', 'plan-mode', 'openspec']])
    assert.deepEqual([main.control, main.smoke, main.ceilingUsd], [control.id, undefined, 400])
    assert.ok(['leads', 'measure'].includes(main.reviewedProblems), `reviewedProblems is ${main.reviewedProblems}`)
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
})

describe('the plan of the third spec-backed comparison', () => {
  test('it gives the runs of each phase as the driver counts them', () => {
    const rows = tableRows(['phase', 'runs'])
    for (const phase of [control, main]) {
      assert.equal(rows.find(row => row.phase === phase.id)?.runs, String(runsOf(phase).length), phase.id)
    }
  })

  test('it names the one test, its smallest p and what a clean split in three and in two strata gives', () => {
    // Four strata, an arm and a task each: `split` of them clean, the rest tied.
    const pOf = split => stratifiedPermutationTest([0, 1, 2, 3].map(at => [[1, 1], at < split ? [0, 0] : [1, 1]])).p
    const [four, three, two] = [pOf(4).toFixed(4), pOf(3).toFixed(3), pOf(2).toFixed(3)]
    assert.deepEqual([four, three, two], ['0.0015', '0.009', '0.056'])
    const text = plan()
    matchAll(text, [/\bone test\b/i, /two-sided/i, /\bexact\b/i, /8 runs against 8/])
    for (const [strata, p] of [['all four', four], ['three', three], ['two', two]]) {
      assert.match(text, new RegExp(`\\b${strata}\\b[^\\n]*${p.replace('.', '\\.')}\\b`, 'i'), `${strata} strata give ${p}`)
    }
    assert.match(text, /0\.056\b[^\n]*not shown/)
  })

  test('it names the three measures beside the test, in one family', () => {
    matchAll(plan(), [/one Holm family/, /`established` behaviours/, /planted faults/, /reviewed problems per answer[^\n]*check/i])
  })

  test('it fixes the readings, with their numbers, in the order they are tried', () => {
    assert.match(plan(), /tried in this order/)
    assert.match(plan(), /runs that entered the test are read/)
    const rows = plan().split('\n').filter(line => line.startsWith('|'))
    const readings = [
      [/p below 0\.05, kept higher/, /they helped these two workflows/],
      [/p below 0\.05, kept lower/, /cost these workflows something here/],
      [/at most one of the runs that entered left a behaviour unmet/, /seven of a full eight/, /tasks left no room/i],
      [/at least two runs of a side/, /same share/, /specs did not lead these workflows/i],
      [/no difference shown/i, /no proof of equality/]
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

  test('it fixes the five thresholds with their sets, and when one is read', () => {
    matchAll(plan(), [
      /6 of every 10[^\n]*each of the two grids/,
      /half of the planted answers[^\n]*listed answers/i,
      /half of the unmet behaviours[^\n]*griddle-7-2/i,
      /at most two reviewed problems[^\n]*listed answers/i,
      /at least six[^\n]*three quarters[^\n]*griddle-7-2/i,
      /fewer than six[^\n]*not met/i,
      /number of counted problems/,
      /read only when every review of its set is finished and its grid is complete/
    ])
  })

  test('it names the review model', () => {
    matchAll(plan(), [/review model/i, /`claude-fable-5-1`/])
  })

  test('it puts the control of the first comparison first among the paid steps', () => {
    assert.match(plan(), /`spec-backed-control`[^\n]*first paid step|first paid step[^\n]*`spec-backed-control`/i)
  })

  test('it says who knew what', () => {
    matchAll(plan(), [
      /^\| Whoever ranked the candidates \|[^\n]*any result, any hidden test/m,
      /^\| Authors and checkers of tasks, checklists and planted answers \|[^\n]*how any arm did on any task/m,
      /^\| Whoever wrote (?:the|this) plan, the phases and the harness[^|\n]*\| every result of `spec-backed`[^|\n]*\| nothing \|/m
    ])
  })

  test('it names the limits', () => {
    const limits = plan().split(/^## /m).find(section => /limit/i.test(section.split('\n')[0]))
    assert.ok(limits, 'the plan has no section of limits')
    matchAll(limits, [
      /differ in time/i,
      /`openspec\/` folder[^\n]*archived changes/i,
      /built so that the specs could help/i,
      /wrong spec can hardly cost/i,
      /`CLAUDE\.md`/,
      /models of one family/i,
      /found only when both phases are complete/i
    ])
  })

  test('it gives the candidates in the order they are tried', () => {
    const at = ['records a payment', 'contact details', 'confirmed or flagged at once'].map(words => plan().indexOf(words))
    assert.ok(at.every(index => index !== -1), `a candidate is missing: ${at}`)
    assert.deepEqual(at, [...at].sort((a, b) => a - b))
  })

  test('nothing in it is left as a placeholder', () => {
    assert.doesNotMatch(plan(), /@@/)
  })
})

describe('the tasks of the third spec-backed comparison', { skip }, () => {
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
    const rows = tableRows(['task', 'behaviours', 'implied', 'established'])
    for (const id of TASKS) {
      const row = rows.find(candidate => candidate.task === id)
      assert.deepEqual(
        [row?.behaviours, row?.implied, row?.established],
        [sizeOf(id), countOf(id, 'implied'), countOf(id, 'established')].map(String),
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
    assert.match(plan(), /none is marked `contradicts`/i)
  })

  test('the plan gives a row of scores for each candidate tried', () => {
    const rows = tableRows(['candidate', 'without the specs', 'with the specs'])
    const scores = /\d+, \d+ and \d+ of \d+/
    const tried = rows.filter(row => scores.test(row['without the specs']) || scores.test(row['with the specs']))
    assert.ok(tried.length >= TASKS.length, `${tried.length} candidates have scores, and ${TASKS.length} were adopted`)
    for (const row of rows) {
      for (const group of ['without the specs', 'with the specs']) {
        assert.match(row[group], tried.includes(row) ? scores : /not tried/i, `${row.candidate}, ${group}`)
      }
    }
  })

  test('the plan says that no living spec of either start describes its feature', () => {
    assert.match(plan(), /no living spec of either start describes its feature/i)
  })
})

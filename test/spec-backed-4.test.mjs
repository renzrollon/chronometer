// The fourth spec-backed comparison: its two phases and its plan (eval-report "A phase names its plain
// side", "Spec workflows against plain prompting"; task-catalog "The tasks of the fourth spec-backed
// comparison", "The tasks of the third spec-backed comparison"; change decide-on-quality;
// docs/spec-backed-4-plan.md). Two of the four tasks were written for the third comparison, whose phase
// files are removed. What needs a task's folder skips until it is in the catalog. Nothing here reads a
// snapshot, an audit record or a trial answer, which only the authoring machine holds.
//
// The plan was rewritten before either phase had a row. Dropped with the plan of 24 runs, which had one
// test on two tasks: its smallest p, the clean splits of four strata, the figures on 8 runs against 8,
// the two measures beside the test, and the readings of that test.

import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { validateTaskDir } from '../lib/catalog.mjs'
import { controlProblems, interleave, validatePhase } from '../lib/phase.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (...parts) => readFileSync(join(ROOT, ...parts), 'utf8')
const phaseOf = id => JSON.parse(read('phases', `${id}.json`))
const manifestOf = id => JSON.parse(read('tasks', id, 'task.json'))
/** The two tasks written for the third comparison, and the two that an arm has run before. */
const NEWER = ['griddle-10', 'griddle-11']
const TASKS = [...NEWER, 'griddle-7-3', 'griddle-8']
const missing = TASKS.filter(id => !existsSync(join(ROOT, 'tasks', id, 'task.json')))
const skip = missing.length ? `${missing.join(' and ')} ${missing.length === 1 ? 'is' : 'are'} not in the catalog yet` : false
const control = phaseOf('spec-backed-4-control')
const main = phaseOf('spec-backed-4')
const runsOf = phase => interleave(phase)
const SPEC_ARMS = ['openspec', 'interlock']
const PLAIN_ARMS = ['vibe', 'plan-mode']
const ONCE = ['spec-kit', 'superpowers']
/** How many answers each task's room is read from: its trials, or the stored runs of spec-backed. */
const ANSWERS = { 'griddle-10': 12, 'griddle-11': 6, 'griddle-7-3': 7, 'griddle-8': 6 }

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

/** The section of the plan under a `## ` heading, without the heading. */
function sectionOf(heading) {
  const found = plan().split(/^## /m).find(part => part.split('\n')[0] === heading)
  assert.ok(found, `the plan has no section "${heading}"`)
  return found.slice(heading.length)
}

describe('the phases of the fourth spec-backed comparison', () => {
  test('both are valid, run the four tasks twice and plant a fault at every site', () => {
    for (const [phase, id] of [[control, 'spec-backed-4-control'], [main, 'spec-backed-4']]) {
      assert.deepEqual(validatePhase(phase).errors, [], id)
      assert.deepEqual([phase.id, phase.tasks, phase.repetitions, phase.everyFaultSite], [id, TASKS, 2, true])
    }
  })

  test('the comparison holds the six arms, only the two spec arms keep the specs, and no pair of arms is singled out', () => {
    assert.deepEqual(main.arms, phaseOf('spec-backed').arms)
    assert.deepEqual(main.livingSpecsFor, SPEC_ARMS)
    assert.deepEqual([main.focusArm, main.focusAgainst], [undefined, undefined])
    assert.deepEqual([main.control, main.smoke, main.ceilingUsd], [control.id, undefined, 10000])
  })

  test('planted faults decide, vibe and plan-mode are the plain side, and no review of the harness is part of it', () => {
    assert.equal(main.mainMeasure, 'plantedFaults')
    assert.deepEqual(main.plainArms, PLAIN_ARMS)
    assert.equal(control.plainArms, undefined)
    for (const phase of [control, main]) {
      assert.equal(phase.reviewedProblems, undefined, `${phase.id} reviewedProblems`)
      assert.equal(phase.reviewChecklists, undefined, `${phase.id} reviewChecklists`)
    }
  })

  test('the control holds the two spec arms without the specs, and fits the comparison', () => {
    assert.deepEqual(control.arms, SPEC_ARMS)
    assert.deepEqual(control.livingSpecsFor, [])
    assert.deepEqual([control.smoke, control.ceilingUsd], [true, 240])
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

  test('only spec-kit and superpowers run once, so the phases hold 40 runs and 16, and each side of a test has 16', () => {
    assert.deepEqual(main.onceFor, ONCE)
    assert.equal(control.onceFor, undefined)
    assert.equal(runsOf(main).length, 40)
    assert.equal(runsOf(control).length, 16)
    for (const task of TASKS) {
      for (const arm of main.arms) {
        const runs = runsOf(main).filter(run => run.task === task && run.arm === arm).length
        assert.equal(runs, ONCE.includes(arm) ? 1 : 2, `${arm} on ${task}`)
      }
    }
    for (const arms of [PLAIN_ARMS, SPEC_ARMS]) assert.equal(runsOf(main).filter(run => arms.includes(run.arm)).length, 16, arms.join(' and '))
  })

  test('the phases of the third comparison are gone', () => {
    for (const id of ['spec-backed-3-control', 'spec-backed-3']) assert.equal(existsSync(join(ROOT, 'phases', `${id}.json`)), false, id)
  })
})

describe('the plan of the fourth spec-backed comparison', () => {
  test('it gives the arms, the tasks, the runs and the ceiling of each phase as the phase files hold them', () => {
    const rows = tableRows(['phase', 'arms', 'keep the specs', 'tasks', 'repetitions', 'runs', 'ceiling'])
    assert.deepEqual(rows.map(row => row.phase), [control.id, main.id])
    ;[control, main].forEach((phase, index) => {
      const row = rows[index]
      assert.deepEqual([row.arms, row.runs, row.ceiling], [phase.arms.join(', '), String(runsOf(phase).length), `$${phase.ceilingUsd}`], phase.id)
      assert.equal(row['keep the specs'], phase.livingSpecsFor.join(', ') || 'none', phase.id)
      assert.equal(row.tasks, index === 0 ? TASKS.join(', ') : 'the same', phase.id)
      assert.equal(row.repetitions, phase.onceFor ? `${phase.repetitions}; 1 for ${phase.onceFor.join(' and ')}` : String(phase.repetitions), phase.id)
    })
    assert.match(plan(), new RegExp(`${runsOf(control).length + runsOf(main).length} runs on four tasks, about \\$490, one command`))
  })

  test('its two estimates add up to the one it gives for the whole', () => {
    const estimates = tableRows(['phase', 'estimate']).map(row => Number(row.estimate.match(/^about \$(\d+)$/)?.[1]))
    assert.deepEqual(estimates, [158, 332])
    assert.equal(estimates[0] + estimates[1], 490)
    matchAll(sectionOf('What runs'), [/about \$490 at list price/, /The runs take about 26 hours[^\n]*about 7 more/, /They are estimates, not measured/])
  })

  test('it says that no row of either phase existed when it was rewritten', () => {
    assert.match(plan().split('\n')[2], /^Rewritten 2026-12-31\. No row of `spec-backed-4-control` or `spec-backed-4` existed then/)
  })

  test('it says that the control is skipped, what that leaves untested, and that the ceiling is no limit', () => {
    matchAll(plan(), [
      /^\*\*Changed on 2027-01-01[^\n]*the control is skipped for now, and the ceiling of `spec-backed-4` is \$10,000/m,
      /The primary test and the test of the living specs are not made/,
      /`node bin\/compare\.mjs` is not used, because it runs the control first/
    ])
  })

  test('it says that the measures were chosen on results, what was seen, and what a lead would not mean', () => {
    matchAll(plan(), [
      /The measures were chosen after the results of `spec-backed` were seen/,
      /11 points more on `griddle-8`, and 12 points more on `griddle-7-2`/,
      /It is a hint and no result/,
      /A lead is no count of mistakes/
    ])
  })

  test('it names the questions, and says which arms are only described', () => {
    const text = sectionOf('The questions')
    matchAll(text, [
      /^1\. \*\*The main question: does a spec workflow leave better code than plain prompting, when nobody is given the specs\?\*\*[^\n]*from the control[^\n]*16 runs a side/m,
      /^2\. \*\*Do the living specs add anything\?\*\*[^\n]*16 runs a side/m,
      /^3\. \*\*Described only:\*\*[^\n]*`spec-kit` and `superpowers`[^\n]*ranked and never tested/m
    ])
  })

  test('it names four measures and which way each is better, and keeps correctness a gate', () => {
    const rows = tableRows(['measure', 'what it is', 'made by', 'better'])
    assert.deepEqual(rows.map(row => [row.measure, row.better]), [['Test strength', 'Higher'], ['Faults found in review', 'Lower'], ['Erosion', 'Lower'], ['Cloned share', 'Lower']])
    assert.match(sectionOf('The measures'), /\*\*The gate\*\* is correctness[^\n]*never tested/)
  })

  test('it says how a fault is planted, that there is one at every site, and by which rule the limit went', () => {
    matchAll(sectionOf('The measures'), [
      /in the production lines the run added/,
      /There is one at every site/,
      /all the tests in its tree that reach the changed file\*\*, those it wrote and those the start already had/,
      /Tests that are red on the answer's own code judge nothing[^\n]*the score rests on the others\. A run with fewer than half of its faults judged has no score, leaves the test and is named/,
      /past their time limit counts as noticed/,
      /names every run in the tests with faults that could not be judged, or with more than one fault in twenty decided by the time limit/,
      /The first record counts/,
      /written down before it was read: every answer measured at every site has a score, no measurement takes more than 30 minutes, and at most one fault in twenty is decided by the time limit/,
      new RegExp(`read on the ${Object.values(ANSWERS).reduce((sum, count) => sum + count, 0)} answers`)
    ])
    // The phases lift the limit, so the plan has to say that its own rule allows it.
    if (/The rule was @@/.test(plan())) return
    const [, minutes, decided] = sectionOf('The measures').match(/The rule was met\. The longest measurement took (\d+(?:\.\d+)?) minutes, and the time limit decided (none|at most \d+(?:\.\d+)? in 100) of an answer's faults/) ?? assert.fail('the plan does not say that the rule was met')
    assert.ok(Number(minutes) <= 30, minutes)
    assert.ok(decided === 'none' || Number(decided.match(/most ([\d.]+)/)[1]) <= 5, decided)
  })

  test('it fixes one primary and four secondary tests', () => {
    const rows = tableRows(['test', 'question', 'measure', 'passes when'])
    assert.deepEqual(rows.map(row => [row.test, row.question, row.measure]), [
      ['Primary', '1', 'Test strength'],
      ['Secondary', '1', 'Faults found in review'],
      ['Secondary', '1', 'Erosion'],
      ['Secondary', '1', 'Cloned share'],
      ['Secondary', '2', 'Test strength']
    ])
    assert.equal(rows[0]['passes when'], 'p below 0.05')
    assert.match(rows[1]['passes when'], /Holm over the four secondary tests/)
  })

  test('it says how a test deals its labels, which runs enter, what a run that is left out does and that the family keeps four places', () => {
    matchAll(sectionOf('The tests'), [
      /two-sided permutation test, with 100,000 samples and the seed 20261022, the report's default/,
      /question 1 the labels of the two sides are dealt again inside each task\. For question 2 they are dealt again inside each arm and task/,
      /Every scored run, and a capped or stalled run with the result it left/,
      /An answer that misses a behaviour is not dropped/,
      /A planned run without a value leaves that one test and is named with its reason/,
      /When more than two of a side's 16 are left out, that test is not made/,
      /A secondary test that is not made keeps its place in the family\*\*, as if its p were 1, and prints no p/,
      /\*\*Everything else is description\*\*, whatever p-value stands beside it/
    ])
  })

  test('it says how large a difference the design would find, and that the figures are simulated', () => {
    const rows = tableRows(['true difference in test strength', 'primary test', 'living specs, at the hardest step of holm'])
    assert.deepEqual(rows.map(row => Object.values(row)), [['10 points', '99', '97'], ['8 points', '95', '84'], ['5 points', '62', '38'], ['3 points', '29', 'not simulated']])
    matchAll(plan(), [/These figures are simulated, not measured/, /scatter of 0\.06/, /68 times in 100\. That is why no pair is tested/])
  })

  test('it fixes the readings, in the order they are tried', () => {
    const section = sectionOf('How the result is read')
    assert.match(section, /When the two arms of the leading side do not both stand above both arms of the other, the reading says so/)
    assert.match(section, /tried in this order, and the first that fits is the reading/)
    const readings = [
      [/not made/, /No reading\. The runs that were left out are named/],
      [/below 0\.05, spec workflows higher/, /^The spec workflows leave stronger tests than plain prompting on these tasks, with the size and the price ratio$/],
      [/below 0\.05, plain prompting higher/, /^Plain prompting leaves stronger tests than the spec workflows on these tasks, with the size and the price ratio$/],
      [/^p of 0\.05 or more$/, /^No difference in test strength that this design could show[^|]*no proof of equality$/]
    ]
    const rows = tableRows(['outcome', 'reading'])
    assert.equal(rows.length, readings.length)
    readings.forEach(([outcome, reading], index) => {
      assert.match(rows[index].outcome, outcome)
      assert.match(rows[index].reading, reading)
    })
    matchAll(section, [
      /Each secondary test is named as supported or not, after Holm\.\*\* None of them changes the reading of the primary test/,
      /A tie is a possible result, and it is reported as the result\.\*\* No further run follows from it/
    ])
  })

  test('it says that the review comes after the runs, what a finding needs, and how its list is frozen', () => {
    const section = sectionOf('The review, after the runs')
    matchAll(section, [
      /The harness does not make the review/,
      /about 19 million/,
      /Every finding comes with a test that fails on that answer/,
      /A test that the reference answer fails is not thrown out for that alone/,
      /The hashes of both are committed to this repository, and only then is the key opened/,
      /One fault is what one fix ends/,
      /charged with a fault when a fair test of it fails on that answer by an assertion, both times it runs/,
      /whose two runs disagree, or that cannot run on an answer, charges nothing by itself/,
      /A fault counts also when a hidden test found it already/,
      /A finding that no test can show is listed apart and not counted/,
      /fewer than half of all planted bugs in the control answers, the test on faults found in review is not made/,
      /refuses it when a hash does not match/,
      /the report is written twice/,
      /The primary test is the same in both/
    ])
  })

  test('it says what could still force another paid run, and that a wrong hidden test does not', () => {
    matchAll(sectionOf('What could still force another paid run'), [
      /^Only a fault in the 56 runs themselves: a wrong arm, a wrong input, a wrong start of a task, or a failure of the harness/m,
      /made from the stored answers and can be made again without a run/,
      /refuse a sensible answer costs no run[^\n]*not told which arm or phase gave the answer, after both phases are complete/
    ])
  })

  test('it gives the rule for a task, says that it reads no label, where the answers come from, and each task its figures', () => {
    matchAll(sectionOf('The tasks'), [
      /before the first trial answer was measured\. For `griddle-7-3` and `griddle-8` it came after the fact/,
      /at least four of every six have a score/,
      /span at least 0\.10/,
      /at most half of those with a score reach 0\.95/,
      /the rule reads no label/i,
      /these are the scores with a fault at every site/i,
      /the seven stored runs of `spec-backed` on `griddle-7-2`, because its own trial answers were not kept/,
      /the six stored runs of `spec-backed`/,
      /No trial agent was told that its tests would be measured/
    ])
    const rows = tableRows(['task', 'answers', 'with a score', 'lowest', 'highest', 'at 0.95 or more', 'decision'])
    assert.deepEqual(rows.map(row => row.task), TASKS)
    for (const row of rows) {
      // A row that is not filled in yet fails "nothing in it is left as a placeholder" and no other test.
      if (Object.values(row).some(cell => cell.includes('@@'))) continue
      const [answers, scored, lowest, highest, top] = [row.answers, row['with a score'], row.lowest, row.highest, row['at 0.95 or more']].map(Number)
      assert.ok([answers, scored, lowest, highest, top].every(Number.isFinite), `${row.task}: ${JSON.stringify(row)}`)
      assert.equal(answers, ANSWERS[row.task], `${row.task}: the answers`)
      // The rule, applied to the figures the plan gives.
      const room = scored * 6 >= answers * 4 && highest - lowest >= 0.10 - 1e-9 && top * 2 <= scored
      assert.ok(room, `${row.task} has no room by the rule, and both phases run it`)
      assert.match(row.decision, /^kept\b/, `${row.task}: the decision is not what the rule gives`)
    }
  })

  test('it says which tasks an arm has run before', () => {
    matchAll(sectionOf('The tasks'), [
      /No arm has run either of them/,
      /^- \*\*`griddle-7-3`\*\*[^\n]*The arms have run that request before/m,
      /^- \*\*`griddle-8`\*\* ran once per arm in `spec-backed`/m,
      /The last two are not new, and the hint above comes from them/
    ])
  })

  test('it reads the control before the comparison is paid for, by a rule', () => {
    matchAll(plan(), [
      /read before the comparison is paid for/i,
      /at most one of its eight runs of the control does not/,
      /each task has one that does/,
      /this plan is changed before anything else is paid for/,
      /`node bin\/compare\.mjs spec-backed-4`/
    ])
  })

  test('it says who knew what', () => {
    matchAll(plan(), [
      /^\| Authors and checkers of `griddle-10` and `griddle-11` \|[^\n]*how any arm did on any task/m,
      /^\| The trial agents \|[^\n]*that their own tests would be measured/m,
      /^\| The reviewers \|[^\n]*not told the arm, the phase or whether the specs were kept/m,
      /^\| The judge of the review \|/m,
      /^\| Authors of the checklists and their auditor \|[^\n]*by oversight the hint above/m,
      /^\| Whoever chose the measures and wrote this plan, the phases and the harness, and runs the review and holds its key \| every result of `spec-backed`[^|\n]*the pilot of the review \| nothing \|/m
    ])
  })

  test('it names the limits', () => {
    matchAll(sectionOf('Limits'), [
      /chosen after results were seen/i,
      /Four tasks of one target, and one model/,
      /On two of the four tasks the arms had run before/,
      /not its production code/,
      /production lines a run added/,
      /suite is red/,
      /The reviewers and the judge are the model that wrote the answers/,
      /ranked and never tested/,
      /runs made hours apart/,
      /A side is two arms\.[^\n]*22 times in 100 instead of 5/,
      /Both questions use the same 16 runs of the control/,
      /1 April 2027/,
      /`openspec\/` folder[^\n]*archived changes/i,
      /`CLAUDE\.md`/,
      /models of one family/i,
      /a next change made on top of each answer/
    ])
  })

  test('it says that one revision of griddle-10 was not blind', () => {
    assert.match(plan(), /one revision of `griddle-10` was not blind/i)
  })

  test('it fixes the checklist of each task by its hash', () => {
    const rows = tableRows(['task', 'items', 'sha-256 of the checklist'])
    assert.deepEqual(rows.map(row => row.task), TASKS)
    const hashes = rows.map(row => row['sha-256 of the checklist'])
    for (const hash of hashes) assert.match(hash, /^[0-9a-f]{64}$/)
    assert.equal(new Set(hashes).size, TASKS.length)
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
    for (const id of NEWER) {
      assert.ok(sizeOf(id) >= 14 && sizeOf(id) <= 20, `${id} declares ${sizeOf(id)} behaviours`)
      assert.ok(countOf(id, 'implied') >= 4, `${id} implied`)
      assert.ok(countOf(id, 'established') >= 6, `${id} established`)
      assert.ok(new Set(manifestOf(id).specBacked.capabilities).size >= 4, `${id} capabilities`)
    }
  })

  test('The plan states what the manifests hold', () => {
    const rows = tableRows(['task', 'behaviours', 'stated', 'implied', 'established', 'capabilities'])
    assert.deepEqual(rows.map(row => row.task), TASKS)
    for (const id of TASKS) {
      const row = rows.find(candidate => candidate.task === id)
      assert.deepEqual(
        [row?.behaviours, row?.stated, row?.implied, row?.established, row?.capabilities],
        [sizeOf(id), countOf(id, 'stated'), countOf(id, 'implied'), countOf(id, 'established'), new Set(manifestOf(id).specBacked?.capabilities ?? []).size].map(String),
        id
      )
    }
  })

  test("The plan gives the audit's counts of the two newer tasks", () => {
    const rows = tableRows(['task', 'agrees', 'silent'])
    assert.deepEqual(rows.map(row => row.task), NEWER)
    for (const id of NEWER) {
      const row = rows.find(candidate => candidate.task === id)
      assert.match(`${row?.agrees} ${row?.silent}`, /^\d+ \d+$/, id)
      assert.equal(Number(row.agrees) + Number(row.silent), sizeOf(id), `${id}: every behaviour is agrees or silent`)
    }
    matchAll(plan(), [/none is marked `contradicts`/i, /no living spec of either start describes its feature/i])
  })
})

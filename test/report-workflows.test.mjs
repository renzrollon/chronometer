// The section of a phase with a plain side (change decide-on-quality, eval-report: "Spec workflows
// against plain prompting" and the five requirements after it, "Quality comparisons are a family of
// their own"; design D1 to D8, D11).
//
// Two kinds of fixture: the runs that `workflowsComparison` takes, written here with the values a test
// needs, and ledger rows for `renderReport` and `bin/report.mjs`. A run id is `<task>-<arm>-<rep>`, so
// the phase and its control hold the same ids.

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { phaseObjectOf, renderReport } from '../bin/report.mjs'
import { WORKFLOWS_SAMPLES, appendWorkflows, plannedOnly, usableRecords, workflowsComparison } from '../lib/report-workflows.mjs'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..')
const HEADING = '## Spec workflows against plain prompting'
const SPECS_HEADING = '## Living specs: kept against withheld'
const SPEC = ['openspec', 'interlock']
const PLAIN = ['vibe', 'plan-mode']
const ONCE = ['spec-kit', 'superpowers']
const ARMS = [...PLAIN, ...SPEC, ...ONCE]
const TASKS = ['T1', 'T2', 'T3', 'T4']

const close = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-9, `${message ?? 'value'}: ${actual}, expected ${expected}`)
/** What lib/review-faults.mjs says of a list, beside the counts. */
const REVIEW = { sha256: { list: 'f'.repeat(64), key: 'e'.repeat(64) }, planted: { bugs: 8, found: 5 } }
const average = values => values.reduce((sum, value) => sum + value, 0) / values.length

// --- runs, as workflowsComparison takes them -----------------------------------------------------------

/** One run. `strength`, `faults`, `erosion` and `cloned` are values, or the reason why there is none; `record` counts its planted faults. */
function runOf({ task, arm, rep, strength = 0.8, faults = 1, erosion = 0.2, cloned = 0.1, record = null, ...rest }) {
  const value = given => (typeof given === 'number' ? { value: given, reason: null } : { value: null, reason: given })
  return {
    id: `${task}-${arm}-${rep}`,
    task,
    arm,
    rep,
    status: 'ok',
    complete: true,
    values: { testStrength: value(strength), reviewFaults: value(faults), erosion: value(erosion), clonedShare: value(cloned) },
    faults: record,
    cost: 2,
    wallMs: 600_000,
    addedCodeLines: 100,
    outOfScopeLines: 0,
    ...rest
  }
}

/** Every planned run of the given arms. `of(cell)` gives what differs, or null for a run that has no row. */
const cells = (arms, of = () => ({}), { tasks = TASKS, repetitions = 2 } = {}) =>
  tasks.flatMap(task => arms.flatMap(arm => Array.from({ length: ONCE.includes(arm) ? 1 : repetitions }, (_, index) => ({ task, arm, rep: index + 1 }))))
    .flatMap(cell => {
      const extra = of(cell)
      return extra === null ? [] : [runOf({ ...cell, ...extra })]
    })

/** What `specsComparison` gave, as far as the section reads it. */
const specsOf = ({ p = 0.5, difference = 0, tested = true, reason = null, tasks = TASKS } = {}) => ({
  tested,
  reason,
  p,
  difference,
  strata: tasks.flatMap(task => SPEC.map(arm => ({ task, arm, kept: { runs: 2, mean: 0.8 }, withheld: { runs: 2, mean: 0.8 } })))
})

/** The comparison over a control and a phase. `spec`, `plain` and `kept` say what differs for the runs of each side. */
function compare({ spec, plain, kept, once, tasks = TASKS, repetitions = 2, runs, controlRuns, ...rest } = {}) {
  const size = { tasks, repetitions }
  return workflowsComparison({
    runs: runs ?? [...cells(PLAIN, plain, size), ...cells(SPEC, kept, size), ...cells(ONCE, once, size)],
    controlRuns: controlRuns ?? cells(SPEC, spec, size),
    plainArms: PLAIN,
    specArms: SPEC,
    arms: ARMS,
    tasks,
    repetitions,
    onceFor: ONCE,
    phaseId: 'p',
    controlId: 'p-control',
    specs: specsOf({ tasks }),
    review: REVIEW,
    seed: 7,
    ...rest
  })
}

/** The section as `appendWorkflows` writes it, with plain rows in place of a table. */
function textOf(comparison) {
  const lines = []
  const table = (out, caption, label, header, rows) => out.push(`${caption}${label ? ` (${label})` : ''}`, header.join(' | '), ...rows.map(row => row.join(' | ')), '')
  appendWorkflows(lines, 'unequal inputs', comparison, table)
  return lines.join('\n')
}

const secondaryOf = (comparison, key) => comparison.secondary.find(entry => entry.key === key)
const P_VALUE = /\bp = \d/

// --- counts made here, not by the code under test --------------------------------------------------------

/** Every way to take `size` of the values: the mean of those taken minus the mean of the others. */
function differencesOf(first, second) {
  const values = [...first, ...second]
  const out = []
  for (let mask = 0; mask < 2 ** values.length; mask += 1) {
    const taken = values.filter((_, index) => (mask >> index) & 1)
    if (taken.length === first.length) out.push(average(taken) - average(values.filter((_, index) => !((mask >> index) & 1))))
  }
  return out
}

/** The exact two-sided p over strata, by counting the pairs of two halves of the strata. */
function exactP(strata) {
  const sums = parts => parts.reduce((before, [first, second]) => before.flatMap(sum => differencesOf(first, second).map(difference => sum + difference)), [0])
  const observed = Math.abs(strata.reduce((sum, [first, second]) => sum + average(first) - average(second), 0)) - 1e-9
  const half = Math.ceil(strata.length / 2)
  const [left, right] = [sums(strata.slice(0, half)), sums(strata.slice(half)).sort((a, b) => a - b)]
  const below = limit => {
    let [low, high] = [0, right.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if (right[middle] < limit) low = middle + 1
      else high = middle
    }
    return low
  }
  const hits = left.reduce((count, sum) => count + (right.length - below(observed - sum)) + below(-observed - sum + 1e-12), 0)
  return hits / (left.length * right.length)
}

/** Holm by its definition: each p times the tests not yet passed, never below the one before. */
function holmByHand(values) {
  const order = values.map((p, index) => index).sort((a, b) => values[a] - values[b])
  const out = []
  let floor = 0
  order.forEach((index, place) => {
    floor = Math.max(floor, Math.min(1, values[index] * (values.length - place)))
    out[index] = floor
  })
  return out
}

// --- the main question -----------------------------------------------------------------------------------

describe('spec workflows against plain prompting', () => {
  /** Scores that scatter inside a task, the spec side a little higher. */
  const scores = {
    spec: { T1: [0.82, 0.9, 0.78, 0.86], T2: [0.91, 0.84, 0.88, 0.8], T3: [0.7, 0.75, 0.81, 0.77], T4: [0.95, 0.9, 0.85, 0.93] },
    plain: { T1: [0.8, 0.79, 0.84, 0.72], T2: [0.86, 0.75, 0.83, 0.79], T3: [0.74, 0.69, 0.72, 0.78], T4: [0.88, 0.91, 0.82, 0.84] }
  }
  const from = (side, arms) => ({ task, arm, rep }) => ({ strength: scores[side][task][arms.indexOf(arm) * 2 + rep - 1] })
  const scattered = { spec: from('spec', SPEC), plain: from('plain', PLAIN) }

  it('Sixteen runs against sixteen', () => {
    const comparison = compare(scattered)
    const { primary } = comparison
    assert.deepEqual(primary.strata.map(({ task, runs }) => [task, ...runs]), TASKS.map(task => [task, 4, 4]))
    for (const { task, means } of primary.strata) {
      close(means[0], average(scores.spec[task]), `${task} spec side`)
      close(means[1], average(scores.plain[task]), `${task} plain side`)
    }
    close(primary.difference, average(TASKS.map(task => average(scores.spec[task]) - average(scores.plain[task]))), 'every task weighs alike')
    assert.deepEqual([primary.method, primary.arrangements, comparison.samples], ['sampled', 70 ** 4, 100_000])

    const exact = exactP(TASKS.map(task => [scores.spec[task], scores.plain[task]]))
    const error = Math.sqrt((exact * (1 - exact)) / 100_000)
    assert.ok(exact > 0.001 && exact < 0.2, `the exact p ${exact} is one that a sample can miss`)
    assert.ok(Math.abs(primary.p - exact) < 4 * error, `sampled ${primary.p}, counted ${exact}`)

    const text = textOf(comparison)
    const table = text.slice(text.indexOf('Primary test: test strength'), text.indexOf('Spec side minus plain side'))
    assert.deepEqual(table.trim().split('\n').slice(2).map(line => line.split(' | ')[0]), TASKS, 'four rows, one a task')
    assert.match(text, /^Spec side minus plain side, every task weighing alike: \+0\.\d{3}\. Two-sided p = 0\.\d+, from 100,000 samples of 24,010,000 arrangements with seed 7\.$/m)
    assert.match(text, /`openspec` and `interlock` in the control, `p-control`, where they start without the living specs/)
    assert.match(text, /the inputs of this question are equal, although other tables of this report carry the label `unequal inputs`/)
    assert.doesNotMatch(text, /Primary test[^\n]*\(unequal inputs\)/)
  })

  it('A difference between the tasks makes no result', () => {
    const byTask = ({ task }) => ({ strength: task === 'T1' ? 0.9 : 0.6 })
    const { primary } = compare({ spec: byTask, plain: byTask })
    close(primary.difference, 0, 'difference')
    assert.equal(primary.p, 1)
    assert.equal(primary.shown, false)
  })

  it('every task weighs alike, whatever its runs', () => {
    // The spec side is 0.2 higher on T1 and level elsewhere, and T1 has one run fewer a side.
    const lacks = arm => ({ task, arm: here, rep }) => (task === 'T1' && here === arm && rep === 2 ? null : {})
    const { primary } = compare({
      spec: cell => lacks('openspec')(cell) && { strength: cell.task === 'T1' ? 0.9 : 0.7 },
      plain: cell => lacks('vibe')(cell) && { strength: 0.7 }
    })
    assert.deepEqual(primary.strata[0].runs, [3, 3])
    close(primary.difference, 0.05, 'a quarter of the 0.2')
  })

  it('the two arms of a side are pooled, and the order of the rows moves nothing', () => {
    const swapped = compare({ spec: ({ task, arm, rep }) => from('spec', SPEC)({ task, arm: SPEC[1 - SPEC.indexOf(arm)], rep }), plain: scattered.plain })
    close(swapped.primary.difference, compare(scattered).primary.difference, 'which arm of a side has a score does not matter')
    const [runs, controlRuns] = [[...cells(PLAIN, scattered.plain), ...cells(SPEC), ...cells(ONCE)], cells(SPEC, scattered.spec)]
    assert.deepEqual(compare({ runs: runs.toReversed(), controlRuns: controlRuns.toReversed() }), compare({ runs, controlRuns }))
  })

  it('The same seed gives the same p', () => {
    assert.equal(textOf(compare(scattered)), textOf(compare(scattered)))
    assert.notEqual(compare({ ...scattered, seed: 8 }).primary.p, compare(scattered).primary.p, 'the seed drives the sample')
  })

  it('counts every arrangement of a smaller phase', () => {
    const tasks = ['T1', 'T2']
    const { primary } = compare({ ...scattered, tasks })
    assert.deepEqual([primary.method, primary.arrangements], ['exact', 4900])
    close(primary.p, exactP(tasks.map(task => [scores.spec[task], scores.plain[task]])), 'p')
  })
})

// --- which runs enter -------------------------------------------------------------------------------------

describe('which runs enter the tests of the two questions', () => {
  const at = (id, extra) => ({ task, arm, rep }) => (`${task}-${arm}-${rep}` === id ? extra : {})
  const red = "the arm's own suite is not green on its own code"

  it('A run that missed a behaviour', () => {
    const comparison = compare({ spec: at('T1-openspec-1', { complete: false, strength: 0.5 }) })
    assert.deepEqual(comparison.primary.runs, [16, 16])
    assert.deepEqual(comparison.completeOnly.met, [[15, 16], [16, 16]])
    close(comparison.primary.difference, -0.3 / 4 / 4, 'it is in the primary test')
    close(comparison.completeOnly.difference, 0, 'and not in the comparison over complete runs')
    assert.deepEqual(comparison.leftOut, [])
    const text = textOf(comparison)
    assert.match(text, /met every behaviour: 15 of 16 on the spec side, 16 of 16 on the plain side/)
    assert.match(text, /Over the runs that met every one alone, as description, the difference is 0\.000 \(p = 1, which is none of the five tests\)/)
  })

  it('A red suite', () => {
    const comparison = compare({ plain: at('T2-vibe-2', { strength: red }) })
    assert.deepEqual(comparison.primary.runs, [16, 15])
    assert.ok(comparison.primary.p !== null, 'the test is made without it')
    assert.deepEqual(comparison.leftOut, [{ side: 'plain', phase: 'p', reason: red, tests: ['testStrength'], runs: ['T2-vibe-2'] }])
    assert.deepEqual(secondaryOf(comparison, 'erosion').runs, [16, 16], 'it leaves the test of its measure alone')
    assert.ok(textOf(comparison).includes(`test strength | plain side | p | ${red} | T2-vibe-2`))
  })

  it('Three runs of a side are left out', () => {
    const lost = ({ task, arm, rep }) => (arm === 'openspec' && rep === 1 && task !== 'T4' ? { strength: red } : { strength: 0.9 })
    const comparison = compare({ spec: lost })
    assert.deepEqual([comparison.primary.p, comparison.completeOnly.p, comparison.primary.shown], [null, null, false])
    const text = textOf(comparison)
    const primaryPart = text.slice(text.indexOf('Primary test: test strength'), text.indexOf('Secondary tests'))
    assert.doesNotMatch(primaryPart, P_VALUE)
    assert.match(primaryPart, /\*\*Reading:\*\* none, because the primary test is not made: 3 of the 16 planned runs of the spec side and 0 of the 16 of the plain side are left out, and a test allows 2 a side\. The main question stays open\./)
    assert.doesNotMatch(primaryPart, /no difference in test strength|stronger tests/)

    const two = compare({ spec: cell => (cell.task === 'T1' ? { strength: 0.9 } : lost(cell)) })
    assert.ok(two.primary.p !== null, 'two left out are allowed')
  })

  it('A run that was never made', () => {
    const comparison = compare({ spec: at('T3-interlock-2', null) })
    assert.deepEqual(comparison.planned, { spec: 16, plain: 16, kept: 16 })
    assert.deepEqual(comparison.primary.runs, [15, 16])
    assert.deepEqual(comparison.leftOut, [{ side: 'spec', phase: 'p-control', reason: 'it has no row', tests: ['testStrength', 'reviewFaults', 'erosion', 'clonedShare', 'livingSpecs'], runs: ['T3-interlock-2'] }])
  })

  it('a control without a row leaves out every planned run of its side', () => {
    const comparison = compare({ controlRuns: [] })
    assert.equal(comparison.primary.p, null)
    const text = textOf(comparison)
    assert.match(text, /16 of the 16 planned runs of the spec side and 0 of the 16 of the plain side are left out/)
    assert.match(text, /^No task has a value on both sides, so there is no difference to give\. The test is not made\.$/m)
    assert.match(text, /^No task has a run of each of these arms in the test, so no mean is given\.$/m)
  })

  it('a capped or stalled run enters with the result it left, and no other status does', () => {
    const plain = cell => ({
      'T1-vibe-1': { status: 'capped', complete: false },
      'T1-vibe-2': { status: 'stalled', complete: true },
      'T2-vibe-1': { status: 'capped', complete: null },
      'T3-vibe-1': { status: 'harness_failure', complete: null }
    })[`${cell.task}-${cell.arm}-${cell.rep}`] ?? {}
    const comparison = compare({ plain })
    assert.deepEqual(comparison.primary.runs, [16, 14])
    assert.deepEqual(comparison.leftOut.map(({ reason, runs }) => [reason, runs]), [['capped, and it left no result that counts', ['T2-vibe-1']], ['harness_failure', ['T3-vibe-1']]])
  })

  it('the rule holds for the test of the living specs, on either side', () => {
    const lost = ({ rep, task }) => (rep === 1 && task !== 'T4' ? { strength: red } : {})
    const one = arm => cell => (cell.arm === arm ? lost(cell) : {})
    for (const [sides, message] of [
      [{ kept: one('openspec') }, /3 of the 16 planned runs of the side with the specs kept and 0 of the 16 of the side with the specs withheld/],
      [{ spec: one('interlock') }, /0 of the 16 planned runs of the side with the specs kept and 3 of the 16 of the side with the specs withheld/]
    ]) {
      const entry = secondaryOf(compare({ ...sides, specs: specsOf({ p: 0.001, difference: 0.2 }) }), 'livingSpecs')
      assert.deepEqual([entry.p, entry.pAdjusted, entry.supported], [null, null, false])
      assert.match(entry.reason, message)
    }
  })

  it('runs whose arm and task has no run on the other side leave the test of the specs, are named and count', () => {
    const lost = ({ task, arm }) => (task === 'T2' && arm === 'interlock' ? { strength: red } : {})
    const strata = specsOf({ p: 0.03, difference: 0.04 }).strata.map(entry => (entry.task === 'T2' && entry.arm === 'interlock' ? { ...entry, kept: { runs: 2, mean: 0 }, withheld: { runs: 0, mean: null } } : entry))
    const specs = { ...specsOf({ p: 0.03, difference: 0.04 }), strata }
    const comparison = compare({ spec: lost, specs })
    const entry = secondaryOf(comparison, 'livingSpecs')
    assert.deepEqual([entry.runs, entry.p], [[14, 14], 0.03])
    close(entry.means[0], 0.8, 'the two runs are in no mean')
    assert.deepEqual(comparison.leftOut, [
      { side: 'spec', phase: 'p-control', reason: red, tests: ['testStrength', 'livingSpecs'], runs: ['T2-interlock-1', 'T2-interlock-2'] },
      { side: 'kept', phase: 'p', reason: 'its arm and task has no run on the other side', tests: ['livingSpecs'], runs: ['T2-interlock-1', 'T2-interlock-2'] }
    ])
    assert.deepEqual(comparison.primary.runs, [14, 16], 'the main question has other runs in that task')

    const more = secondaryOf(compare({ spec: lost, specs, kept: at('T4-openspec-1', { strength: red }) }), 'livingSpecs')
    assert.equal(more.p, null, 'a third run of the side is one too many')
    assert.match(more.reason, /^3 of the 16 planned runs of the side with the specs kept and 2 of the 16 of the side with the specs withheld are left out/)
  })

  it('a task with no run on one side leaves the main tests in the same way', () => {
    const lost = ({ task }) => (task === 'T1' ? { strength: red } : {})
    const comparison = compare({ tasks: ['T1', 'T2'], repetitions: 1, spec: lost, plain: ({ task }) => ({ strength: task === 'T1' ? 0.1 : 0.8 }) })
    assert.deepEqual(comparison.primary.runs, [2, 2])
    close(comparison.primary.difference, 0, 'difference')
    assert.ok(comparison.leftOut.some(entry => entry.side === 'plain' && entry.reason === 'its task has no run on the other side' && entry.runs.join() === 'T1-vibe-1,T1-plan-mode-1'))
    assert.match(textOf(comparison), /over the 1 of 2 tasks with a value on both sides/)
  })

  it('a scored run without a hidden result is none that missed a behaviour', () => {
    const comparison = compare({ spec: at('T1-openspec-1', { complete: null, strength: 0.5 }), plain: ({ task, arm }) => (task === 'T1' && arm === 'vibe' ? { complete: null } : {}) })
    assert.deepEqual([comparison.primary.runs, comparison.completeOnly.met, comparison.completeOnly.noResult], [[16, 16], [[15, 15], [14, 14]], [1, 2]])
    const text = textOf(comparison)
    assert.match(text, /met every behaviour: 15 of 15 on the spec side, 14 of 14 on the plain side\. A run that missed one is not left out\. Without a hidden result, and so in neither count: one run of the spec side and two runs of the plain side\./)
    assert.match(text, /Over the runs that met every one alone/)
    assert.doesNotMatch(textOf(compare()), /Without a hidden result/)
  })

  it('a row outside the plan enters nothing and is named', () => {
    const extra = [runOf({ task: 'T1', arm: 'vibe', rep: 3, strength: 0 }), runOf({ task: 'T9', arm: 'vibe', rep: 1, strength: 0 }), runOf({ task: 'T1', arm: 'vibe', rep: 1, strength: 0 })]
    const comparison = compare({ runs: [...cells(PLAIN), ...cells(SPEC), ...cells(ONCE), ...extra] })
    assert.deepEqual(comparison.primary.runs, [16, 16])
    close(comparison.primary.difference, 0, 'difference')
    assert.deepEqual(comparison.outside.map(({ phase, runId }) => [phase, runId]), [['p', 'T1-vibe-1'], ['p', 'T1-vibe-3'], ['p', 'T9-vibe-1']])
    assert.match(textOf(comparison), /^Not planned, and so in no figure of this section: `T1-vibe-1` of `p`, `T1-vibe-3` of `p`, `T9-vibe-1` of `p`\.$/m)
    const theirs = compare({ controlRuns: [...cells(SPEC), runOf({ task: 'T1', arm: 'openspec', rep: 3 })] })
    assert.deepEqual(theirs.outside, [{ phase: 'p-control', runId: 'T1-openspec-3' }], 'one of the control as well')
    assert.deepEqual(plannedOnly([{ task: 'T1', arm: 'a', rep: 1 }, { task: 'T1', arm: 'a', rep: 0 }], { tasks: ['T1'], repetitions: 1 }).outside, [{ task: 'T1', arm: 'a', rep: 0 }])
  })
})

// --- the records of planted faults -----------------------------------------------------------------------

describe('the records of planted faults that give a run its test strength', () => {
  const record = extra => ({ status: 'observed', score: 0.8, caught: 40, planted: 50, unjudged: 0, timeouts: 0, max: null, ...extra })

  it('a record that could judge fewer than half of its faults has no score', () => {
    const { few, half, all } = usableRecords({ few: record({ planted: 1, caught: 0, score: 0, unjudged: 50 }), half: record({ planted: 25, unjudged: 25 }), all: record() }, { everyFaultSite: true })
    assert.deepEqual([few.status, few.score, few.reason], ['unobserved', null, 'only 1 of 51 faults could be judged'])
    assert.deepEqual([half, all], [record({ planted: 25, unjudged: 25 }), record()], 'half is enough')
  })

  it('a record measured with another limit has no score where the phase plants a fault at every site', () => {
    const records = { limited: record({ max: 40 }), unsaid: record({ max: undefined }), red: { status: 'unobserved', reason: 'red', max: 40 } }
    const { limited, unsaid, red } = usableRecords(records, { everyFaultSite: true })
    assert.deepEqual([limited.status, limited.reason], ['unobserved', 'measured with at most 40 faults, and this phase plants one at every site'])
    assert.match(unsaid.reason, /does not say that a fault was planted at every site/)
    assert.equal(red.reason, 'red', 'an unobserved record keeps its own reason')
    assert.deepEqual(usableRecords(records).limited, records.limited, 'a phase without the key has no such limit')
    assert.deepEqual(usableRecords(null), {})
  })

  it('names the runs in the tests with faults that were not judged, or decided by the time limit, once', () => {
    const at = (id, extra) => ({ task, arm, rep }) => (`${task}-${arm}-${rep}` === id ? extra : {})
    const comparison = compare({
      spec: at('T1-openspec-1', { record: record({ planted: 90, unjudged: 4 }) }),
      kept: at('T1-openspec-1', { record: record({ planted: 40, timeouts: 3 }) }),
      plain: at('T2-vibe-1', { record: record({ planted: 40, timeouts: 2 }) }),
      once: at('T1-spec-kit-1', { record: record({ unjudged: 9 }) })
    })
    assert.deepEqual(comparison.odd, {
      unjudged: [{ phase: 'p-control', runId: 'T1-openspec-1', counts: [4, 94] }],
      timedOut: [{ phase: 'p', runId: 'T1-openspec-1', counts: [3, 40] }]
    })
    assert.deepEqual(comparison.primary.runs, [16, 16], 'they stay in')
    const text = textOf(comparison)
    assert.match(text, /^Runs in the tests with faults that could not be judged, which their score leaves out: `T1-openspec-1` of `p-control` \(4 of 94\)\.$/m)
    assert.match(text, /^Runs in the tests with more than one fault in twenty decided by the time limit, which counts as noticed: `T1-openspec-1` of `p` \(3 of 40\)\.$/m)
    assert.doesNotMatch(textOf(compare()), /could not be judged|time limit/)
  })
})

// --- the family of four -----------------------------------------------------------------------------------

describe('four secondary tests in one family', () => {
  const tasks = ['T1', 'T2']
  /** Values for the four runs of a side in each task, by measure. */
  const values = {
    faults: { spec: { T1: [0, 0, 1, 1], T2: [0, 1, 0, 1] }, plain: { T1: [2, 2, 3, 1], T2: [1, 2, 3, 2] } },
    erosion: { spec: { T1: [0.3, 0.2, 0.4, 0.35], T2: [0.1, 0.3, 0.2, 0.25] }, plain: { T1: [0.1, 0.2, 0.15, 0.3], T2: [0.05, 0.1, 0.2, 0.15] } },
    cloned: { spec: { T1: [0, 0.1, 0, 0.05], T2: [0, 0, 0, 0.1] }, plain: { T1: [0.1, 0.05, 0.2, 0.1], T2: [0, 0.1, 0.1, 0.05] } }
  }
  const from = (side, arms, keys = Object.keys(values)) => ({ task, arm, rep }) => Object.fromEntries(keys.map(key => [key, values[key][side][task][arms.indexOf(arm) * 2 + rep - 1]]))
  const four = extra => compare({ tasks, spec: from('spec', SPEC), plain: from('plain', PLAIN), specs: specsOf({ p: 0.01, difference: 0.04, tasks }), ...extra })

  it('Four tests, one correction', () => {
    const comparison = four()
    assert.deepEqual(comparison.secondary.map(entry => entry.key), ['reviewFaults', 'erosion', 'clonedShare', 'livingSpecs'])
    const counted = Object.values(values).map(({ spec, plain }) => exactP(tasks.map(task => [spec[task], plain[task]])))
    const raw = [...counted, 0.01]
    comparison.secondary.forEach((entry, index) => close(entry.p, raw[index], `${entry.key} p`))
    const adjusted = holmByHand(raw)
    comparison.secondary.forEach((entry, index) => close(entry.pAdjusted, adjusted[index], `${entry.key} Holm p`))
    assert.ok(Math.min(...adjusted) >= 4 * Math.min(...raw) - 1e-12, 'the smallest is multiplied by four')
    assert.equal(comparison.primary.p, 1, 'the primary p stands apart')
    assert.deepEqual(holmByHand([0.01, 0.02, 0.03, 0.04]).map(p => Number(p.toFixed(9))), [0.04, 0.06, 0.06, 0.06], 'the numbers of the scenario')
  })

  it('names the side that a supported test favours, by which direction is better', () => {
    const text = textOf(four())
    assert.match(text, /^faults found in review, spec side against plain side \| lower \| 8 and 8 \| 0\.500 \| 2\.000 \| -1\.500 \| 0\.\d+ \| 0\.\d+ \| supported: spec side better \| $/m)
    assert.match(text, /^erosion, spec side against plain side \| lower \|[^\n]*\| \+0\.\d+ \| 0\.\d+ \| 0\.\d+ \| not supported \| $/m)
    assert.match(text, /^test strength, living specs kept against withheld \| higher \| 8 and 8 \|[^\n]*\| \+0\.040 \| 0\.01 \| 0\.03 \| supported: better with the specs \| $/m)
    assert.match(text, /`faults\.json` with the SHA-256 `f{64}` and `key\.json` with the SHA-256 `e{64}`\. The reviewers found 5 of 8 planted bugs\./)
    const reverse = four({ specs: specsOf({ p: 0.001, difference: -0.04, tasks }) })
    assert.match(textOf(reverse), /supported: better without them/)
  })

  it('The review is not done yet', () => {
    const counted = four({ review: null })
    const faults = secondaryOf(counted, 'reviewFaults')
    assert.deepEqual([faults.p, faults.pAdjusted, faults.supported], [null, null, false])
    const specs = secondaryOf(counted, 'livingSpecs')
    assert.ok(counted.secondary.every(entry => entry.p === null || entry.p >= 0.01), 'the 0.01 is the smallest')
    close(specs.pAdjusted, 0.04, 'the adjusted p-value of a family of four')
    const text = textOf(counted)
    assert.match(text, /^faults found in review, spec side against plain side \| lower \| 0 and 0 \| – \| – \| – \| – \| – \| not made \| not counted yet: there is no frozen list$/m)
    assert.match(text, /^The first side [^\n]*The faults found in review are not counted yet\.$/m)
    assert.doesNotMatch(text, /The reviewers found/)
    assert.deepEqual(counted.leftOut, [], 'a list that nobody made leaves no run out')
  })

  it('Reviewers who found fewer than half of the planted bugs', () => {
    const counted = four({ review: { ...REVIEW, planted: { bugs: 8, found: 3 } } })
    const faults = secondaryOf(counted, 'reviewFaults')
    assert.deepEqual([faults.p, faults.pAdjusted, faults.reason], [null, null, 'the reviewers found 3 of 8 planted bugs, fewer than half'])
    close(secondaryOf(counted, 'livingSpecs').pAdjusted, 0.04, 'the test keeps its place')
    assert.deepEqual(counted.ranks.measures.map(entry => entry.key), ['testStrength', 'erosion', 'clonedShare'])
    const text = textOf(counted)
    assert.match(text, /The reviewers found 3 of 8 planted bugs\.$/m)
    assert.match(text, /ranked on 3 measures: faults found in review are left out, because the reviewers found fewer than half of the planted bugs\./)

    const half = four({ review: { ...REVIEW, planted: { bugs: 8, found: 4 } } })
    assert.ok(secondaryOf(half, 'reviewFaults').p !== null, 'half is enough')
    assert.equal(half.ranks.measures.length, 4)
  })

  it('a run that the list does not count is left out of that test and named', () => {
    const reason = 'the frozen list holds no count for it'
    const comparison = four({ spec: cell => ({ ...from('spec', SPEC)(cell), ...(cell.task === 'T1' && cell.arm === 'openspec' && cell.rep === 1 ? { faults: reason } : {}) }) })
    assert.deepEqual(secondaryOf(comparison, 'reviewFaults').runs, [7, 8])
    assert.deepEqual(comparison.leftOut, [{ side: 'spec', phase: 'p-control', reason, tests: ['reviewFaults'], runs: ['T1-openspec-1'] }])
  })
})

// --- description --------------------------------------------------------------------------------------------

describe('what the two questions leave to description', () => {
  const cellIn = (comparison, task, key, arm) => comparison.ranks.perTask.find(entry => entry.task === task && entry.key === key).cells.find(cell => cell.arm === arm)
  const byArm = values => ({ arm }) => values[arm] ?? {}

  it('Ties share a rank', () => {
    const cloned = { vibe: { cloned: 0 }, 'plan-mode': { cloned: 0 }, openspec: { cloned: 0.1 }, interlock: { cloned: 0 }, 'spec-kit': { cloned: 0.2 }, superpowers: { cloned: 0.3 } }
    const comparison = compare({ plain: byArm(cloned), kept: byArm(cloned), once: byArm(cloned) })
    assert.deepEqual(ARMS.map(arm => cellIn(comparison, 'T1', 'clonedShare', arm).rank), [2, 2, 4, 2, 5, 6])
    assert.deepEqual(comparison.ranks.arms.map(entry => entry.byMeasure.clonedShare), [2, 2, 4, 2, 5, 6].map(rank => ({ rank, tasks: 4 })))
  })

  it('A lower value is better', () => {
    const comparison = compare({ once: byArm({ 'spec-kit': { erosion: 0.05, strength: 0.7, faults: 3 } }) })
    assert.equal(cellIn(comparison, 'T2', 'erosion', 'spec-kit').rank, 1)
    assert.equal(cellIn(comparison, 'T2', 'erosion', 'vibe').rank, 4)
    assert.equal(cellIn(comparison, 'T2', 'reviewFaults', 'spec-kit').rank, 6)
    assert.equal(cellIn(comparison, 'T2', 'testStrength', 'spec-kit').rank, 6, 'of test strength more is better')
    close(comparison.ranks.arms.find(entry => entry.arm === 'spec-kit').overall, (1 + 6 + 6 + 3.5) / 4, 'the mean over the measures')
  })

  it('A measure that nobody has yet', () => {
    const comparison = compare({ review: null })
    assert.deepEqual(comparison.ranks.measures.map(entry => entry.key), ['testStrength', 'erosion', 'clonedShare'])
    assert.deepEqual(new Set(comparison.ranks.arms.map(entry => entry.measures)), new Set([3]))
    assert.match(textOf(comparison), /The arms are ranked on 3 measures: faults found in review are not counted yet\./)
  })

  it('says over how many tasks a mean rank is taken when an arm has no value in one', () => {
    const comparison = compare({ once: ({ arm, task }) => (arm === 'spec-kit' && task === 'T1' ? { strength: 'planted faults not measured' } : {}) })
    assert.deepEqual(comparison.ranks.arms.find(entry => entry.arm === 'spec-kit').byMeasure.testStrength.tasks, 3)
    assert.match(textOf(comparison), /^spec-kit \| 1 \| 3\.50 \(3 of 4 tasks\) \|/m)
    assert.deepEqual(comparison.leftOut, [], 'an arm outside the tests is left out of none')
  })

  it('gives price, time and size of both sides, and the living specs on the other measures, without a p-value', () => {
    const comparison = compare({
      spec: () => ({ cost: 9, wallMs: 1_800_000, addedCodeLines: 300, outOfScopeLines: 12, erosion: 0.3 }),
      plain: () => ({ cost: 3, wallMs: 600_000, addedCodeLines: 200, outOfScopeLines: 4 }),
      kept: () => ({ erosion: 0.1, cost: 99 })
    })
    close(comparison.priceRatio, 3, 'the kept runs are on neither side')
    assert.deepEqual(comparison.figures.map(({ key, means }) => [key, ...means]), [['cost', 9, 3], ['minutes', 30, 10], ['addedCodeLines', 300, 200], ['outOfScopeLines', 12, 4]])
    close(comparison.specsDescribed.find(entry => entry.key === 'erosion').difference, -0.2, 'kept minus withheld')
    const text = textOf(comparison)
    const described = text.slice(text.indexOf('What follows in this section is description. None of it is tested'))
    assert.match(described, /is 3\.00 times that of a run of the plain side/)
    assert.doesNotMatch(described, /\bp\b\s*[=|]|Holm|supported/)
    for (const caption of ['Living specs kept against withheld on the other measures', 'Price, time and size of a run', 'Mean rank of each arm', 'Mean of each arm in each task']) {
      assert.match(described, new RegExp(`^${caption}[^\\n]*\\(described, not tested\\)`, 'm'))
    }
    assert.match(described, /`spec-kit` and `superpowers` ran each task once: they are ranked and never tested\./)
  })

  it('the living specs on the other measures weigh every arm and task alike', () => {
    // Without the specs openspec has an erosion of 0.6 and interlock of 0; with them openspec lost a run of T1.
    const comparison = compare({
      spec: ({ arm }) => ({ erosion: arm === 'openspec' ? 0.6 : 0 }),
      kept: ({ task, arm, rep }) => (task === 'T1' && arm === 'openspec' && rep === 2 ? null : { erosion: arm === 'openspec' ? 0.6 : 0 })
    })
    const erosion = comparison.specsDescribed.find(entry => entry.key === 'erosion')
    assert.deepEqual(erosion.runs, [15, 16])
    close(erosion.difference, 0, 'pooled over the arms it would be -0.025')
  })

  it('the tasks stand in the order of their numbers, whatever the order of the phase file', () => {
    const scored = { spec: ({ task, rep }) => ({ strength: 0.7 + rep / 10 + Number(task.slice(1)) / 100 }) }
    const tasks = ['T10', 'T2', 'T1', 'T9']
    const comparison = compare({ ...scored, tasks })
    assert.deepEqual(comparison.primary.strata.map(entry => entry.task), ['T1', 'T2', 'T9', 'T10'])
    assert.deepEqual(comparison, compare({ ...scored, tasks: tasks.toSorted() }))
  })

  it('says which arms kept the specs by livingSpecsFor', () => {
    assert.match(textOf(compare({ keptArms: ['openspec', 'interlock', 'spec-kit'] })), /Here `openspec`, `interlock` and `spec-kit` kept the living specs and the other arms started without them\./)
    assert.match(textOf(compare({ keptArms: [] })), /Here every arm started without the living specs\./)
  })

  it('sets the better of two runs of vibe beside the spec side', () => {
    const comparison = compare({
      spec: () => ({ strength: 0.88, cost: 9 }),
      plain: ({ arm, rep }) => (arm === 'vibe' ? { strength: rep === 1 ? 0.7 : 0.9, cost: 3 } : { strength: 1, cost: 5 })
    })
    assert.equal(comparison.betterOfTwo.tasks, 4)
    close(comparison.betterOfTwo.strength[0], 0.9, 'the better run')
    close(comparison.betterOfTwo.strength[1], 0.88, 'the spec side')
    assert.deepEqual(comparison.betterOfTwo.cost, [6, 9])
    assert.match(textOf(comparison), /better of the two runs of `vibe` on a task has a mean test strength of 0\.900, and the spec side has 0\.880\. Two runs of `vibe` cost \$6\.00, and one run of the spec side \$9\.00\./)
    assert.equal(compare({ repetitions: 1 }).betterOfTwo, null)
  })
})

// --- the reading -------------------------------------------------------------------------------------------

describe('the section words its result as the plan fixed it', () => {
  const readingOf = comparison => textOf(comparison).split('\n').find(line => line.startsWith('**Reading:**'))
  const power = /10 points 99 times in 100, 8 points 95 times in 100, 5 points 62 times in 100 and 3 points 29 times in 100/
  /** The spec side `lift` above the plain side, both with the same scatter inside a task. */
  const lifted = lift => ({ spec: ({ rep }) => ({ strength: 0.7 + lift + rep / 10, cost: 9 }), plain: ({ rep }) => ({ strength: 0.7 + rep / 10, cost: 3 }) })

  it('A tie', () => {
    const comparison = compare(lifted(0.01))
    assert.ok(comparison.primary.p > 0.05, `p ${comparison.primary.p}`)
    const reading = readingOf(comparison)
    assert.match(reading, /no difference in test strength that this design could show, and that is no proof that the two are equal/)
    assert.match(reading, power)
    assert.match(reading, /simulated/)
    assert.match(reading, /No secondary test changes this reading\./)
    assert.match(textOf(comparison), /weighing alike: \+0\.010\. Two-sided p = 0\.\d+/)
  })

  it('gives the power figures for sides of sixteen planned runs alone', () => {
    assert.doesNotMatch(readingOf(compare({ ...lifted(0.01), tasks: ['T1', 'T2'] })), /times in 100/)
  })

  it('The plain side is higher', () => {
    const comparison = compare(lifted(-0.1))
    assert.ok(comparison.primary.p < 0.05, `p ${comparison.primary.p}`)
    const reading = readingOf(comparison)
    assert.match(reading, /plain prompting leaves the stronger tests on these tasks/)
    assert.match(reading, /The tests of plain prompting notice 10\.0 points more of the planted faults than those of the spec workflows/)
    assert.match(reading, /costs 3\.00 times as much/)
    assert.doesNotMatch(reading, power)
  })

  it('the spec side is higher', () => {
    const reading = readingOf(compare(lifted(0.1)))
    assert.match(reading, /the spec workflows leave the stronger tests on these tasks/)
    assert.match(reading, /notice 10\.0 points more .* A run of the spec side costs 3\.00 times as much as a run of the plain side\. No secondary test changes this reading\./)
  })

  it('a p-value of exactly 0.05 shows nothing', () => {
    // One run against nineteen: its place among the twenty is the only thing dealt, and it is the farthest out.
    const plainArms = Array.from({ length: 19 }, (_, index) => `plain-${index + 1}`)
    const comparison = compare({
      tasks: ['T1'],
      repetitions: 1,
      specArms: ['openspec'],
      plainArms,
      arms: ['openspec', ...plainArms],
      onceFor: [],
      runs: cells([...plainArms, 'openspec'], undefined, { tasks: ['T1'], repetitions: 1 }),
      controlRuns: [runOf({ task: 'T1', arm: 'openspec', rep: 1, strength: 1 })],
      specs: { tested: true, reason: null, p: 0.0125, difference: 0.1, strata: [{ arm: 'openspec', task: 'T1', kept: { runs: 1, mean: 0.9 }, withheld: { runs: 1, mean: 0.8 } }] }
    })
    assert.equal(comparison.primary.p, 0.05)
    assert.equal(comparison.primary.shown, false)
    assert.match(readingOf(comparison), /no difference in test strength that this design could show/)
    const specs = secondaryOf(comparison, 'livingSpecs')
    assert.deepEqual([specs.pAdjusted, specs.supported], [0.05, false], 'nor does a corrected one')
  })

  describe('the arms of the two sides', () => {
    /** The spec side ahead as a whole, with a level for each arm and the same scatter inside a task. */
    const levels = (values, extra = {}) => {
      const of = ({ arm, rep }) => ({ strength: values[arm] + (rep === 1 ? 0.01 : -0.01), cost: SPEC.includes(arm) ? 9 : 3 })
      return compare({ spec: of, plain: of, ...extra })
    }
    const general = /the spec workflows leave|plain prompting leaves|the stronger tests/

    it('stand beside the reading, over the tasks, with the spec arms from the control', () => {
      const comparison = levels({ openspec: 0.95, interlock: 0.9, vibe: 0.7, 'plan-mode': 0.8 }, { kept: () => ({ strength: 0.1 }) })
      assert.deepEqual(comparison.armMeans.arms.map(entry => [entry.arm, entry.side, entry.runs, Number(entry.mean.toFixed(6))]), [['openspec', 'spec', 8, 0.95], ['interlock', 'spec', 8, 0.9], ['vibe', 'plain', 8, 0.7], ['plan-mode', 'plain', 8, 0.8]])
      const text = textOf(comparison)
      assert.match(text, /^Mean test strength of each arm of the two sides, every task weighing alike \(described, not tested\)$/m)
      assert.match(text, /^interlock \| spec side \| 8 \| 0\.900$/m)
      assert.deepEqual(comparison.lead, { side: 'spec', arms: 2, broken: [] })
      assert.match(readingOf(comparison), /the spec workflows leave the stronger tests on these tasks/)
      assert.doesNotMatch(readingOf(comparison), /is read on/)
      assert.ok(text.indexOf('**Reading:**') < text.indexOf('Mean test strength of each arm') && text.indexOf('Mean test strength of each arm') < text.indexOf('Secondary tests'))
    })

    it('a lead that one arm does not share is no lead of the workflows', () => {
      const comparison = levels({ openspec: 1.1, interlock: 0.8, vibe: 0.85, 'plan-mode': 0.7 })
      assert.equal(comparison.primary.shown, true)
      assert.deepEqual(comparison.lead.broken, [{ arm: 'interlock', notAbove: ['vibe'] }])
      const reading = readingOf(comparison)
      assert.match(reading, /the tests of the spec side, its arms taken together, notice 17\.5 points more of the planted faults than those of the plain side/)
      assert.match(reading, /The lead is not shared by both arms of its side: `interlock` is not above `vibe`\. So this is no lead of spec workflows over plain prompting in general\./)
      assert.match(reading, /costs 3\.00 times as much/)
      assert.doesNotMatch(reading, general)
    })

    it('the same holds for the plain side, and a level arm breaks a lead too', () => {
      const comparison = levels({ openspec: 0.7, interlock: 0.8, vibe: 0.8, 'plan-mode': 1.1 })
      assert.equal(comparison.primary.shown, true)
      assert.deepEqual(comparison.lead, { side: 'plain', arms: 2, broken: [{ arm: 'vibe', notAbove: ['interlock'] }] })
      const reading = readingOf(comparison)
      assert.match(reading, /So this is no lead of plain prompting over spec workflows in general\./)
      assert.doesNotMatch(reading, general)
    })

    it('holds for any number of arms a side', () => {
      const three = ['a', 'b', 'c']
      const values = { a: 1.2, b: 0.8, c: 0.75, vibe: 0.8, 'plan-mode': 0.7 }
      const of = ({ arm, rep }) => ({ strength: values[arm] + rep / 100 })
      const comparison = compare({
        specArms: three,
        arms: [...PLAIN, ...three],
        runs: [...cells(PLAIN, of), ...cells(three, of)],
        controlRuns: cells(three, of),
        specs: { ...specsOf(), strata: TASKS.flatMap(task => three.map(arm => ({ task, arm, kept: { runs: 2, mean: 0.8 }, withheld: { runs: 2, mean: 0.8 } }))) }
      })
      assert.equal(comparison.primary.shown, true)
      assert.match(readingOf(comparison), /The lead is not shared by all three arms of its side: `b` is not above `vibe` and `c` is not above `vibe`\./)
      assert.match(textOf(comparison), /The spec side is three arms and the plain side two arms, and both questions use the same runs of the control\./)
    })

    it('are read over the tasks in which each of them has a run', () => {
      // vibe has no score on T4, the task where every arm is low.
      const of = ({ task, arm, rep }) => ({ strength: (SPEC.includes(arm) ? 0.9 : 0.7) - (task === 'T4' ? 0.5 : 0) + rep / 100 })
      const comparison = compare({ spec: of, plain: cell => (cell.task === 'T4' && cell.arm === 'vibe' ? { strength: 'red' } : of(cell)) })
      assert.equal(comparison.armMeans.tasks, 3)
      assert.deepEqual(comparison.armMeans.arms.map(entry => [entry.runs, Number(entry.mean.toFixed(6))]), [[6, 0.915], [6, 0.915], [6, 0.715], [6, 0.715]])
      assert.match(textOf(comparison), /^These means are over the 3 of 4 tasks in which each of these arms has a run in the test\.$/m)
      assert.match(readingOf(comparison), /leave the stronger tests on these tasks\.[^\n]* That every arm of the side shares the lead is read on 3 of the 4 tasks only/)
    })
  })

  it('names the limits', () => {
    const text = textOf(compare())
    const limits = text.slice(text.indexOf('Limits:'))
    for (const pattern of [/tasks T1, T2, T3 and T4, .* and for no others/, /not its production code/, /the model that wrote the answers/, /`spec-kit` and `superpowers` have one, and are in no test/, /control ran before this phase/, /next change is not measured/, /^- The plan of this phase says after which results its measures and tasks were chosen, which tasks the arms had run before, and names further limits\.$/m, /^- A side is two arms, and both questions use the same runs of the control\.$/m]) assert.match(limits, pattern)
  })
})

// --- the report --------------------------------------------------------------------------------------------

const DIRS = ['openspec/specs']

/** One ledger row, with the fields that the driver writes. */
function row({ phase, task, arm, rep, unmet = [], erosion = 0.2, cloned = 0.1, usd = 2, ...rest }) {
  const met = 12 - unmet.length
  return {
    runId: `${task}-${arm}-${rep}`,
    stamp: phase,
    phase,
    task,
    arm,
    rep,
    status: 'ok',
    reason: null,
    graderRules: 2,
    startedAt: '2027-01-10T12:00:00.000Z',
    wallMs: 600_000,
    outOfScopeLines: 0,
    hidden: { passed: met, total: 12, pass: unmet.length === 0, behaviours: { met, total: 12, kinds: { established: { met: 4, total: 4 } }, unmet } },
    cost: { usd },
    quality: {
      'change-complexity': { status: 'pass', addedCodeLines: 100, erosion, absent: {} },
      'change-duplication': { status: 'pass', share: cloned, absent: {} }
    },
    livingSpecs: { state: phase === 'p' && SPEC.includes(arm) ? 'kept' : 'withheld', dirs: DIRS },
    criteria: { integrity: 'pass', autonomy: 'pass' },
    ...rest
  }
}

const rowsOf = (phase, arms, of = () => ({})) => cells(arms).map(({ task, arm, rep }) => row({ phase, task, arm, rep, ...of({ task, arm, rep }) }))
const strengthOf = (rows, scoreOf) => Object.fromEntries(rows.map(entry => [entry.runId, { status: 'observed', score: scoreOf(entry), caught: 1, planted: 1, max: null }]))

/** A phase file and its control that validate, with the pins of the spec-backed phases. */
const phaseFile = extra => ({
  id: 'p',
  arms: ARMS,
  tasks: TASKS,
  repetitions: 2,
  onceFor: ONCE,
  model: 'claude-opus-5-6',
  effort: 'high',
  cli: '2.1.354',
  permissionMode: 'bypassPermissions',
  authVar: 'CLAUDE_CODE_OAUTH_TOKEN',
  workRoot: '/tmp/chronometer-work',
  conditions: ['git-identity', 'test-workers', 'shell-model'],
  graderRules: 2,
  livingSpecsFor: SPEC,
  control: 'p-control',
  mainMeasure: 'plantedFaults',
  plainArms: PLAIN,
  everyFaultSite: true,
  ceilingUsd: 100,
  stepBudgetUsd: 100,
  stepMaxTurns: 2000,
  stepWallClockMinutes: 240,
  gateRepeatLimit: 3,
  ...extra
})
const controlFile = () => {
  const { onceFor, control, mainMeasure, plainArms, ...rest } = phaseFile()
  return { ...rest, id: 'p-control', smoke: true, arms: SPEC, livingSpecsFor: [] }
}

const mineRows = () => rowsOf('p', ARMS, ({ rep }) => ({ usd: 2 + rep }))
const theirRows = () => rowsOf('p-control', SPEC, ({ rep }) => ({ usd: 8 + rep, erosion: 0.3 }))
const mineScore = ({ arm, rep }) => (PLAIN.includes(arm) ? 0.7 : 0.82) + rep / 50
const theirScore = ({ rep }) => 0.8 + rep / 50

function render({ rows = mineRows(), controlRows = theirRows(), phase = phaseObjectOf(phaseFile()), mutation = strengthOf(rows, mineScore), controlMutation = strengthOf(controlRows, theirScore), ...rest } = {}) {
  return renderReport({ rows, phase, seed: 7, mutation, control: { id: 'p-control', arms: SPEC, rows: controlRows, mutation: controlMutation }, ...rest })
}

/** One section of a report, up to the next one; null when there is none. */
function sectionOf(markdown, heading) {
  const start = markdown.indexOf(`${heading}\n`)
  if (start < 0) return null
  const end = markdown.indexOf('\n## ', start + heading.length)
  return markdown.slice(start, end < 0 ? undefined : end + 1)
}

describe('the report of a phase with a plain side', () => {
  it('holds the section after the headline and before every other comparison', () => {
    const { markdown, data } = render()
    const places = ['## Headline', HEADING, SPECS_HEADING, '## Comparison against vibe'].map(heading => markdown.indexOf(`\n${heading}\n`))
    assert.ok(places.every((place, index) => place > (places[index - 1] ?? 0)), places.join(', '))
    const { primary, priceRatio } = data.workflows
    close(primary.difference, 0.1, 'the runs of the control against the plain arms')
    close(priceRatio, 9.5 / 3.5, 'the price of the control')
    close(secondaryOf(data.workflows, 'erosion').difference, 0.1, 'the erosion of the control')
    assert.equal(data.workflows.samples, WORKFLOWS_SAMPLES)
  })

  it('takes erosion and the cloned share of the control from a regrade when they are given', () => {
    const measures = { 'T1-openspec-1': { 'change-complexity': { source: 'regrade', values: { addedCodeLines: 100, erosion: 0.7 } }, 'change-duplication': { source: 'none', reason: 'no clone detector' } } }
    const controlRows = theirRows()
    const { data } = renderReport({ rows: mineRows(), phase: phaseObjectOf(phaseFile()), seed: 7, control: { id: 'p-control', arms: SPEC, rows: controlRows, mutation: {}, measures } })
    close(secondaryOf(data.workflows, 'erosion').difference, 0.1 + 0.4 / 16, 'the run of the control has it')
    const lost = data.workflows.leftOut.filter(entry => entry.tests.includes('clonedShare'))
    assert.deepEqual(lost.map(({ phase, reason, runs }) => [phase, reason, runs]), [['p-control', 'no clone detector', ['T1-openspec-1']]], 'and the run of the phase with the same id does not')
  })

  it('A phase and its control hold the same run id', () => {
    const counts = { p: { 'T1-openspec-1': 7, 'T1-vibe-1': 3 }, 'p-control': { 'T1-openspec-1': 1 } }
    const all = Object.fromEntries([['p', mineRows()], ['p-control', theirRows()]].map(([id, rows]) => [id, { ...Object.fromEntries(rows.map(entry => [entry.runId, 0])), ...counts[id] }]))
    const { data } = render({ reviewFaults: { ...REVIEW, counts: all } })
    const faults = secondaryOf(data.workflows, 'reviewFaults')
    close(faults.means[0], 1 / 16, 'the control has its own count')
    close(faults.means[1], 3 / 16, 'the plain side')
    close(data.workflows.specsDescribed.find(entry => entry.key === 'reviewFaults').difference, 6 / 16, 'kept 7, withheld 1')
  })

  it('One test of the specs, one p-value', () => {
    const { markdown, data } = render()
    const entry = secondaryOf(data.workflows, 'livingSpecs')
    assert.deepEqual([entry.p, entry.difference], [data.specs.p, data.specs.difference])
    assert.equal(data.specs.samples, WORKFLOWS_SAMPLES)
    const printed = /Two-sided p = ([\d.]+)/.exec(sectionOf(markdown, SPECS_HEADING))[1]
    assert.match(sectionOf(markdown, HEADING), new RegExp(`living specs kept against withheld \\| higher \\| 16 and 16 \\| [\\d.]+ \\| [\\d.]+ \\| \\+0\\.020 \\| ${printed.replace('.', '\\.')} \\|`))
    assert.match(sectionOf(markdown, SPECS_HEADING), /withheld, over 8 strata of an arm and a task: \+0\.020\./)
  })

  it('a test of the specs that is not made has no p-value in either section', () => {
    const rows = mineRows().filter(entry => !(entry.arm === 'openspec' && entry.rep === 2 && entry.task !== 'T4'))
    const { markdown, data } = render({ rows })
    assert.deepEqual([data.specs.p, data.specs.tested, secondaryOf(data.workflows, 'livingSpecs').p], [null, false, null])
    const section = sectionOf(markdown, SPECS_HEADING)
    assert.match(section, /The test is not made: 3 of the 16 planned runs of the side with the specs kept and 0 of the 16 of the side with the specs withheld are left out/)
    assert.doesNotMatch(section, P_VALUE)
    assert.ok(data.workflows.primary.p !== null, 'the main question does not read those runs')
  })

  it('a row outside the plan is in neither test of the living specs', () => {
    const extra = row({ phase: 'p', task: 'T1', arm: 'openspec', rep: 3 })
    const rows = [...mineRows(), extra]
    const { data } = render({ rows })
    assert.deepEqual(data.workflows.outside, [{ phase: 'p', runId: 'T1-openspec-3' }])
    assert.deepEqual(secondaryOf(data.workflows, 'livingSpecs').runs, [16, 16])
    assert.equal(data.specs.p, render().data.specs.p)
  })

  it('an unplanned row of the control is in neither question and is named', () => {
    const controlRows = [...theirRows(), row({ phase: 'p-control', task: 'T1', arm: 'openspec', rep: 3 })]
    const { markdown, data } = render({ controlRows, controlMutation: strengthOf(controlRows, entry => (entry.rep === 3 ? 0 : theirScore(entry))) })
    assert.deepEqual(data.workflows.outside, [{ phase: 'p-control', runId: 'T1-openspec-3' }])
    assert.match(sectionOf(markdown, HEADING), /Not planned, and so in no figure of this section: `T1-openspec-3` of `p-control`\./)
    assert.deepEqual([data.specs, data.workflows.primary], [render().data.specs, render().data.workflows.primary])
  })

  it('the order of the ledger moves neither section', () => {
    // Scores that scatter, so that another order would draw another sample.
    const scatter = ({ runId, phase }) => 0.6 + (createHash('sha256').update(phase + runId).digest()[0] / 255) * 0.4
    const sections = (rows, controlRows) => {
      const { markdown } = render({ rows, controlRows, mutation: strengthOf(rows, scatter), controlMutation: strengthOf(controlRows, scatter) })
      return [sectionOf(markdown, HEADING), sectionOf(markdown, SPECS_HEADING)]
    }
    const shuffled = rows => rows.map(entry => [createHash('sha256').update(`x${entry.runId}`).digest('hex'), entry]).sort(([a], [b]) => (a < b ? -1 : 1)).map(([, entry]) => entry)
    const plain = sections(mineRows(), theirRows())
    assert.deepEqual(sections(shuffled(mineRows()), shuffled(theirRows())), plain)
    assert.deepEqual(sections(mineRows().reverse(), theirRows().reverse()), plain)
    assert.match(plain[1], /from 100,000 samples/)
  })

  it('a run that could judge too few faults, or was measured with a limit, leaves both questions and keeps its raw record elsewhere', () => {
    const [rows, controlRows] = [mineRows(), theirRows()]
    const mutation = strengthOf(rows, mineScore)
    const controlMutation = strengthOf(controlRows, theirScore)
    mutation['T3-interlock-2'] = { ...mutation['T3-interlock-2'], score: 0, caught: 0, planted: 20, unjudged: 30 }
    mutation['T1-vibe-1'] = { ...mutation['T1-vibe-1'], score: 0, caught: 0, planted: 1, unjudged: 50 }
    controlMutation['T2-openspec-1'] = { ...controlMutation['T2-openspec-1'], max: 40 }
    const { markdown, data } = render({ rows, controlRows, mutation, controlMutation })
    assert.deepEqual(data.workflows.primary.runs, [15, 15])
    assert.deepEqual(data.workflows.leftOut, [
      { side: 'spec', phase: 'p-control', reason: 'measured with at most 40 faults, and this phase plants one at every site', tests: ['testStrength', 'livingSpecs'], runs: ['T2-openspec-1'] },
      { side: 'plain', phase: 'p', reason: 'only 1 of 51 faults could be judged', tests: ['testStrength'], runs: ['T1-vibe-1'] },
      { side: 'kept', phase: 'p', reason: 'only 20 of 50 faults could be judged', tests: ['livingSpecs'], runs: ['T3-interlock-2'] }
    ])
    const specs = secondaryOf(data.workflows, 'livingSpecs')
    assert.deepEqual(specs.runs, [15, 15])
    // Six cells give 0.85 minus 0.83. The kept one without its higher run gives 0.84 minus 0.83, and the
    // withheld one without its lower run 0.85 minus 0.84. A score of 0 would pull the mean far below that.
    close(specs.difference, (6 * 0.02 + 0.01 + 0.01) / 8, 'the older comparison reads the same records')
    assert.deepEqual(data.specs.aside.map(entry => [entry.side, entry.runId, entry.reason]), [['kept', 'T3-interlock-2', 'only 20 of 50 faults could be judged'], ['withheld', 'T2-openspec-1', 'measured with at most 40 faults, and this phase plants one at every site']])
    const raw = data.runTables.strength.find(cell => cell.task === 'T1' && cell.arm === 'vibe')
    assert.deepEqual([raw.caught, raw.planted, raw.unobserved], [1, 2, 0], 'the table of the arms\' own tests reads the record as it is')
    const pair = data.quality.described.find(entry => entry.arm === 'openspec' && entry.against === 'vibe' && entry.metric === 'mutationScore')
    assert.equal(pair.droppedPairs, 1, 'a pair of the quality section does not')
    assert.match(sectionOf(markdown, HEADING), /only 1 of 51 faults could be judged/)
  })

  it('a task counted by behaviour in one phase is counted so in both', () => {
    // The plain runs of T1 record no behaviour tally, as rows of an older grader; the control's do.
    const older = entry => (entry.task === 'T1' ? { ...entry, hidden: { passed: 12, total: 12, pass: true } } : entry)
    const { data } = render({ rows: mineRows().map(older) })
    assert.deepEqual([data.workflows.completeOnly.met, data.workflows.completeOnly.noResult], [[[16, 16], [12, 12]], [0, 4]])
  })

  it('says which arms kept the specs from the phase, not from its control', () => {
    const phase = phaseObjectOf(phaseFile({ livingSpecsFor: [...SPEC, 'spec-kit'] }))
    assert.match(sectionOf(render({ phase }).markdown, HEADING), /Here (?=[^.]*`openspec`)(?=[^.]*`interlock`)(?=[^.]*`spec-kit`)[^.]* kept the living specs and the other arms started without them\./)
    assert.doesNotMatch(sectionOf(render().markdown, HEADING), /Here [^.]*`spec-kit`[^.]* kept/)
  })

  it('A phase with a plain side', () => {
    const { markdown, data } = render()
    const section = sectionOf(markdown, '## Quality of the added code')
    assert.deepEqual(data.quality.tests, [])
    assert.equal(new Set(data.quality.described.map(({ arm, against }) => `${arm} ${against}`)).size, 15)
    assert.match(section, /The section "Spec workflows against plain prompting" tests erosion and the cloned share/)
    assert.match(section, /^\*\*Quality differences of every pair of arms \(described, not tested\)\*\*/m)
    assert.match(section, /^\| interlock \| vibe \| erosion \| 4 \| [^|]+ \| \[[^\]]+\] \| 0 \|$/m)
    assert.doesNotMatch(section, /Raw p|Holm|sign-flip/)
  })

  it('labels the tables of the main question by the status of the phase, and the others as unequal too', () => {
    const partial = { completed: 3, planned: 40 }
    const captions = section => section.split('\n').filter(line => /^\*\*[^*]+\*\*( \(|$)/.test(line))
    const status = 'partial: ceiling reached after 3 of 40 runs'
    const of = (phase, start) => captions(sectionOf(render({ phase }).markdown, HEADING)).find(line => line.startsWith(`**${start}`))
    const [whole, cut] = [phaseObjectOf(phaseFile()), phaseObjectOf(phaseFile(), partial)]
    assert.ok(of(whole, 'Primary test').endsWith('notice**'))
    assert.ok(of(cut, 'Primary test').endsWith(`(${status})`))
    assert.ok(of(whole, 'Mean rank of each arm').endsWith(' (unequal inputs)'))
    assert.ok(of(cut, 'Mean rank of each arm').endsWith(` (${status}; unequal inputs)`))
  })
})

describe('phaseObjectOf', () => {
  it('hands on with plainArms alone what the section reads of the plan', () => {
    const object = phaseObjectOf(phaseFile())
    assert.deepEqual([object.plainArms, object.tasks, object.onceFor, object.livingSpecsFor, object.everyFaultSite], [PLAIN, TASKS, ONCE, SPEC, true])
    for (const plainArms of [undefined, [], 'vibe', [7]]) {
      const without = phaseObjectOf(phaseFile({ plainArms }))
      for (const key of ['plainArms', 'tasks', 'onceFor', 'livingSpecsFor', 'everyFaultSite']) assert.ok(!(key in without), `${key} with ${JSON.stringify(plainArms)}`)
    }
  })
})

describe('A phase without the key', () => {
  it('the report of a phase with a control is byte for byte what it was', () => {
    const { markdown, data } = render({ phase: phaseObjectOf(phaseFile({ plainArms: undefined })) })
    assert.equal(createHash('sha256').update(markdown).digest('hex'), WITHOUT_PLAIN_ARMS)
    assert.equal(sectionOf(markdown, HEADING), null)
    assert.ok(!('workflows' in data))
    assert.deepEqual(Object.keys(data.specs), SPECS_KEYS)
  })
})

/** Runs `bin/report.mjs` in a throwaway root. `review` maps a file of the review-faults folder to its text, and `grades(row)` is a run's grades.json. */
function command({ review = null, rows = mineRows(), controlRows = theirRows(), grades = () => null } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'report-workflows-')))
  try {
    for (const name of ['phases', 'results']) mkdirSync(join(dir, name))
    for (const phase of [phaseFile(), controlFile()]) writeFileSync(join(dir, 'phases', `${phase.id}.json`), JSON.stringify(phase))
    const ledger = join(dir, 'results', 'runs.jsonl')
    writeFileSync(ledger, [...rows, ...controlRows].map(entry => JSON.stringify(entry)).join('\n') + '\n')
    for (const [list, scoreOf] of [[rows, mineScore], [controlRows, theirScore]]) {
      for (const entry of list) {
        const run = join(dir, 'runs', entry.stamp, entry.task, entry.arm, String(entry.rep))
        mkdirSync(run, { recursive: true })
        writeFileSync(join(run, 'mutation.json'), JSON.stringify(strengthOf([entry], scoreOf)[entry.runId]))
        const graded = grades(entry)
        if (graded) writeFileSync(join(run, 'grades.json'), JSON.stringify(graded))
      }
    }
    if (review) {
      mkdirSync(join(dir, 'results', 'p', 'review-faults'), { recursive: true })
      for (const [name, text] of Object.entries(review)) writeFileSync(join(dir, 'results', 'p', 'review-faults', name), text)
    }
    const flags = ['--ledger', ledger, '--runs-dir', join(dir, 'runs'), '--labels', join(dir, 'none.jsonl'), '--out', join(dir, 'out'), '--seed', '7', '--stdout']
    return spawnSync(process.execPath, [join(REPO, 'bin', 'report.mjs'), join(dir, 'phases', 'p.json'), ...flags], { encoding: 'utf8', env: { ...process.env, CHRONOMETER_ROOT: dir } })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('bin/report.mjs on a phase with a plain side', () => {
  const hashOf = text => createHash('sha256').update(text).digest('hex')
  /** The folder of a finished review: one fault in each answer of the control and two in each other one, and a planted answer. */
  function reviewOf({ change = text => text, runOfKey = runId => runId } = {}) {
    const all = [...theirRows(), ...mineRows()]
    const list = JSON.stringify({ schema: 'chronometer.review-faults/1', answers: { ...Object.fromEntries(all.map((entry, index) => [`a${index}`, entry.phase === 'p' ? 2 : 1])), planted: 9 }, planted: { bugs: 6, found: 5 } })
    const key = JSON.stringify({ ...Object.fromEntries(all.map(({ phase, runId }, index) => [`a${index}`, { phase, runId: runOfKey(runId, phase) }])), planted: { planted: true } })
    return { 'faults.json': change(list), 'faults.sha256': `${hashOf(list)}  faults.json\n${hashOf(key)}  key.json\n`, 'key.json': key }
  }

  it('Two plain arms', () => {
    const result = command()
    assert.equal(result.status, 0, result.stderr)
    const section = sectionOf(result.stdout, HEADING)
    assert.equal(section, sectionOf(render().markdown, HEADING), 'the command reads the control with its scores and its measures')
    assert.match(section, /not counted yet: there is no frozen list/)
    assert.equal(command().stdout, result.stdout, 'the same rows and seed give the same report')
  })

  it('A control answer with planted bugs', () => {
    const review = reviewOf()
    const result = command({ review })
    assert.equal(result.status, 0, result.stderr)
    const section = sectionOf(result.stdout, HEADING)
    assert.match(section, /^\| faults found in review, spec side against plain side \| lower \| 16 and 16 \| 1\.000 \| 2\.000 \| -1\.000 \|/m)
    for (const name of ['faults.json', 'key.json']) assert.ok(section.includes(`\`${name}\` with the SHA-256 \`${hashOf(review[name])}\``), name)
    assert.match(section, /The reviewers found 5 of 6 planted bugs\./)
    assert.match(section, /No planned run is left out of a test/)
  })

  it('refuses a key that names a run without a row in its phase', () => {
    const result = command({ review: reviewOf({ runOfKey: (runId, phase) => (phase === 'p-control' && runId === 'T1-openspec-1' ? 'T1-vibe-1' : runId) }) })
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /key\.json gives "a\d+" the run "T1-vibe-1" of p-control, which has no row there/)
  })

  it("reads a run's quality measures from its regrade, in the control as in the phase", () => {
    const bare = rows => rows.map(({ quality, ...entry }) => entry)
    const grades = ({ phase }) => ({ criteria: [{ id: 'change-complexity', status: 'pass', addedCodeLines: 100, erosion: phase === 'p' ? 0.2 : 0.5, absent: {} }, { id: 'change-duplication', status: 'pass', share: 0.1, absent: {} }] })
    const result = command({ rows: bare(mineRows()), controlRows: bare(theirRows()), grades })
    assert.equal(result.status, 0, result.stderr)
    assert.match(sectionOf(result.stdout, HEADING), /^\| erosion, spec side against plain side \| lower \| 16 and 16 \| 0\.500 \| 0\.200 \| \+0\.300 \|/m)
  })

  it('A list that was changed after it was frozen', () => {
    const review = reviewOf({ change: text => text.replace('"a0":1', '"a0":0') })
    const result = command({ review })
    assert.notEqual(result.status, 0, 'the report is refused')
    assert.equal(result.stdout, '')
    assert.match(result.stderr, /faults\.json/)
    for (const hash of [hashOf(review['faults.json']), review['faults.sha256'].slice(0, 64)]) assert.ok(result.stderr.includes(hash), hash)
  })
})

/** Taken from the code before `plainArms` existed. */
const WITHOUT_PLAIN_ARMS = '3a6eac376fd23f43d42e803729bcd3ed6e36c9994ed94f75ebcfafb97914d0f0'
const SPECS_KEYS = ['mainMeasure', 'tested', 'reason', 'difference', 'p', 'minP', 'arrangements', 'method', 'seed', 'control', 'arms', 'tasks', 'spans', 'rows', 'strata', 'aside', 'measures', 'allMet', 'unmet']

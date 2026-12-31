// The living specs kept against withheld (change prepare-spec-backed-3, eval-report: "The living specs
// kept against withheld" and the five requirements after it; run-driver: "A phase names the arms that
// run once"; design §1 and §11).
//
// The rows are written here with the fields that the driver writes. The interfaces the change has to add:
//
//   lib/stats.mjs
//     stratifiedPermutationTest(strata, { seed, samples }) -> { tested, reason, meanDiff, p, minP,
//         arrangements, method: 'exact' | 'sampled', seed? }        strata: [[kept values, withheld values]]
//   lib/report-specs.mjs
//     specsComparison({ rows, mutation, control: { id, arms, rows, mutation }, mainMeasure, reviewedProblems,
//                       reviewed: { tasks: { [task]: { complete, reference } }, kept, withheld }, seed })
//       -> { mainMeasure, tested, reason, difference, p, minP, arrangements, method,
//            strata: [{ arm, task, kept: { runs, mean }, withheld: { runs, mean } }],
//            aside: [{ side, runId, status, reason? }],
//            measures: [{ key, runs: [kept, withheld], means: [kept, withheld], difference, p, pAdjusted, reason }],
//            allMet: { kept: [met, of], withheld: [met, of] },
//            unmet: [{ task, id, kept: [unmet, of], withheld: [unmet, of] }] }
//     appendSpecs(lines, label, comparison, table)
//   bin/report.mjs
//     renderReport({ ..., control: { id, arms, rows, mutation } }), read when `phase.control` is set
//
// A run id is `<task>-<arm>-<rep>`, so a phase and its control hold the same ids. Whatever is keyed by
// run id is therefore given per side: `mutation` and `reviewed.kept` for the phase, `control.mutation`
// and `reviewed.withheld` for the control. A difference is kept minus withheld.

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { phaseObjectOf, renderReport } from '../bin/report.mjs'
import * as stats from '../lib/stats.mjs'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..')
const HEADING = '## Living specs: kept against withheld'
const ARMS = ['openspec', 'interlock']
const TASKS = ['T1', 'T2']
const DIRS = ['openspec/specs', 'openspec/changes/archive']

const reportSpecs = () => import('../lib/report-specs.mjs')

// --- rows --------------------------------------------------------------------------------------------

/** One ledger row. `unmet` are the ids of the behaviours it left unmet, out of `total`. */
function row({ phase = 'p', arm, task, rep, total = 4, unmet = [], established = null, status = 'ok', reason = null, result = true, startedAt = '2027-01-10T12:00:00.000Z' }) {
  const met = total - unmet.length
  const kinds = established ? { established: { met: established[0], total: established[1] } } : {}
  return {
    runId: `${task}-${arm}-${rep}`,
    stamp: `${phase}-${task}-${arm}-${rep}`,
    phase,
    task,
    arm,
    rep,
    status,
    reason,
    graderRules: 2,
    startedAt,
    wallMs: 60000,
    hidden: result ? { passed: met, total, pass: unmet.length === 0, behaviours: { met, total, kinds, unmet } } : null,
    cost: { usd: 1 },
    livingSpecs: { state: phase === 'p' && ARMS.includes(arm) ? 'kept' : 'withheld', dirs: DIRS },
    criteria: { integrity: 'pass', autonomy: 'pass' }
  }
}

/** Every cell of the two arms on the two tasks. `of({ arm, task, rep })` gives what differs from a full row. */
function side(phase, of = () => ({}), { reps = [1, 2], arms = ARMS, tasks = TASKS } = {}) {
  return tasks.flatMap(task => arms.flatMap(arm => reps.map(rep => row({ phase, arm, task, rep, ...of({ arm, task, rep }) }))))
}

/** The phase's rows: the runs of the test, and one run of an arm that the control does not hold. */
const keptRows = (of, options) => [...side('p', of, options), row({ arm: 'vibe', task: 'T1', rep: 1, unmet: ['B1', 'B2', 'B3', 'B4'] })]
const withheldRows = (of, options) => side('p-control', of, options)
const control = (rows, mutation = {}) => ({ id: 'p-control', arms: ARMS, rows, mutation })

/** Both sides, ready for `specsComparison`. By default every kept run is full and every withheld run misses B4. */
const input = ({ kept = keptRows(), withheld = withheldRows(() => ({ unmet: ['B4'] })), ...rest } = {}) => ({
  rows: kept,
  mutation: {},
  control: control(withheld),
  reviewedProblems: 'leads',
  seed: 7,
  ...rest
})

const compare = async options => (await reportSpecs()).specsComparison(input(options))

const stratumOf = (comparison, arm, task) => comparison.strata.find(entry => entry.arm === arm && entry.task === task)
const measureOf = (comparison, key) => comparison.measures.find(entry => entry.key === key)

/** The section as `appendSpecs` writes it. */
async function sectionText(options) {
  const { specsComparison, appendSpecs } = await reportSpecs()
  const lines = []
  const table = (out, caption, label, header, rows) => out.push(caption, header.join(' | '), ...rows.map(cells => cells.join(' | ')), '')
  appendSpecs(lines, null, specsComparison(input(options)), table)
  return lines.join('\n')
}

const close = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-9, `${message ?? 'value'}: ${actual}, expected ${expected}`)

const PHASE = { id: 'p', repetitions: 2, control: 'p-control', focusArm: 'interlock' }

const render = ({ rows = keptRows(), withheld = withheldRows(() => ({ unmet: ['B4'] })), phase = PHASE, ...rest } = {}) =>
  renderReport({ rows, phase, seed: 7, control: control(withheld), ...rest })

/** The section of the living specs in a whole report, up to the next section; null when there is none. */
function sectionOf(markdown) {
  const start = markdown.indexOf(`${HEADING}\n`)
  if (start < 0) return null
  const end = markdown.indexOf('\n## ', start + HEADING.length)
  return markdown.slice(start, end < 0 ? undefined : end + 1)
}

// --- the exact test of lib/stats.mjs -----------------------------------------------------------------

describe('stratifiedPermutationTest', () => {
  const clean = [[1, 1], [0, 0]]
  const equal = [[1, 1], [1, 1]]
  const run = (strata, options = { seed: 7 }) => stats.stratifiedPermutationTest(strata, options)

  it('Every arrangement is counted', () => {
    const result = run([clean, clean, clean, clean])
    assert.equal(result.tested, true)
    assert.equal(result.method, 'exact')
    assert.equal(result.arrangements, 1296)
    close(result.p, 2 / 1296, 'p')
    close(result.minP, 2 / 1296, 'smallest p')
    close(result.meanDiff, 1, 'difference')
  })

  it('A clean split in three strata of four', () => {
    close(run([clean, clean, clean, equal]).p, 12 / 1296, 'p')
  })

  it('deals the labels inside a stratum, and counts a tie that differs in the last bit', () => {
    const strata = [[[1, 1], [0.9, 0.9]], [[1, 1], [0.9, 0.9]], [[0.6, 0.6], [0.5, 0.5]], [[0.6, 0.6], [0.5, 0.5]]]
    close(run(strata).p, 2 / 1296, 'p')
  })

  it('counts exactly at 100,000 arrangements and samples above', () => {
    const oneAgainstNine = [[1], [0, 0, 0, 0, 0, 0, 0, 0, 0]]
    const at = run(Array(5).fill(oneAgainstNine))
    assert.equal(at.method, 'exact')
    assert.equal(at.arrangements, 100_000)
    close(at.p, 1 / 100_000, 'p')
    const above = run(Array(4).fill([[1, 1, 1], [0, 0, 0]]))
    assert.equal(above.method, 'sampled')
    assert.equal(above.arrangements, 160_000)
    assert.ok(above.p >= above.minP && above.p < 0.001, `p ${above.p}, smallest ${above.minP}`)
  })

  it('The same seed gives the same p', () => {
    // Two strata that differ a little, so that p is far from 0 and 1 and a second draw would move it.
    const strata = [[[1, 1, 0.5], [0.5, 0.5, 0.5]], [[1, 1, 0.5], [0.5, 0.5, 0.5]], [[1, 0.5, 0.2], [0.8, 0.4, 0.1]], [[0.9, 0.3, 0.2], [0.7, 0.6, 0.1]]]
    const first = run(strata)
    assert.equal(first.method, 'sampled')
    assert.equal(first.seed, 7)
    assert.equal(run(strata).p, first.p)
    assert.notEqual(run(strata, { seed: 8 }).p, first.p, 'the seed drives the sample')
  })

  it('gives the smallest p that strata of unequal sizes can reach', () => {
    const result = run([clean, clean, clean, [[1, 1], [0]]])
    assert.equal(result.arrangements, 648)
    close(result.p, 1 / 648, 'p')
    close(result.minP, 1 / 648, 'smallest p')
  })

  it('leaves a stratum with one side empty out, and tests nothing when no stratum has both', () => {
    const result = run([clean, [[0.5, 0.5], []]])
    assert.equal(result.arrangements, 6)
    close(result.meanDiff, 1, 'difference')
    close(result.p, 2 / 6, 'p')
    const none = run([[[1, 1], []]])
    assert.equal(none.tested, false)
    assert.equal(none.p, null)
    assert.ok(none.reason)
  })
})

// --- the two sides -----------------------------------------------------------------------------------

describe('the living specs kept against withheld', () => {
  it('Eight runs against eight', async () => {
    const comparison = await compare()
    assert.equal(comparison.strata.length, 4)
    for (const arm of ARMS) {
      for (const task of TASKS) {
        const stratum = stratumOf(comparison, arm, task)
        assert.deepEqual([stratum.kept.runs, stratum.withheld.runs], [2, 2], `${arm} ${task}`)
        close(stratum.kept.mean, 1, 'kept')
        close(stratum.withheld.mean, 0.75, 'withheld')
      }
    }
    close(comparison.difference, 0.25, 'difference')
    close(comparison.p, 2 / 1296, 'p')

    const section = sectionOf(render().markdown)
    assert.ok(section, 'the report holds the section')
    const cells = section.split('\n').filter(line => line.startsWith('|') && /\b(openspec|interlock)\b/.test(line) && /\bT[12]\b/.test(line))
    for (const arm of ARMS) for (const task of TASKS) assert.ok(cells.some(line => line.includes(arm) && line.includes(task)), `a row for ${arm} ${task}`)
    assert.doesNotMatch(section, /\bvibe\b/, 'an arm that the control does not hold is in no row')
  })

  it('The labels stay inside an arm and a task', async () => {
    // Out of 10 behaviours: one arm meets 10 with the specs and 9 without, the other 6 and 5.
    const missing = n => Array.from({ length: n }, (_, i) => `B${i + 1}`)
    const kept = keptRows(({ arm }) => ({ total: 10, unmet: missing(arm === 'openspec' ? 0 : 4) }))
    const withheld = withheldRows(({ arm }) => ({ total: 10, unmet: missing(arm === 'openspec' ? 1 : 5) }))
    close((await compare({ kept, withheld })).p, 2 / 1296, 'p')
  })

  it('The section follows the main comparison', () => {
    const { markdown } = render()
    const main = markdown.indexOf('\n## interlock against ')
    const specs = markdown.indexOf(`\n${HEADING}\n`)
    const next = markdown.indexOf('\n## Comparison against vibe')
    assert.ok(main >= 0 && main < specs && specs < next, `order: ${main}, ${specs}, ${next}`)
    const plain = renderReport({ rows: keptRows(), phase: { id: 'p', repetitions: 2, focusArm: 'interlock' }, seed: 7 })
    assert.equal(markdown.replace(sectionOf(markdown), ''), plain.markdown, 'no run of the control is in another table')
  })

  it('The control has no rows yet', async () => {
    const comparison = await compare({ withheld: [] })
    assert.equal(comparison.tested, false)
    assert.equal(comparison.p, null)
    for (const measure of comparison.measures) assert.deepEqual([measure.p, measure.pAdjusted], [null, null], measure.key)
    const section = sectionOf(render({ withheld: [] }).markdown)
    assert.ok(section, 'the section is there without a run of the control')
    assert.match(section, /control[^.]*has no run/i)
    assert.doesNotMatch(section, /\bp\s*(=|:|of|is)\s*<?\s*[01]?\.\d/i)
  })

  it("A control's own report is unchanged", () => {
    const withheld = withheldRows(() => ({ unmet: ['B4'] }))
    assert.ok(sectionOf(render({ withheld }).markdown), 'the comparison holds the section')
    const own = renderReport({ rows: withheld, phase: { id: 'p-control', repetitions: 2, smoke: true }, seed: 7 })
    assert.match(own.markdown, /^Status: smoke\./m)
    assert.equal(sectionOf(own.markdown), null)
  })

  it('A capped run of the control', async () => {
    const withheld = withheldRows(({ arm, task, rep }) => {
      const hit = arm === 'openspec' && task === 'T1' && rep === 2
      return { total: 16, ...(hit ? { status: 'capped', reason: 'cap: budget', unmet: ['B1', 'B2', 'B3', 'B4'] } : {}) }
    })
    const stalled = withheld.map(entry => (entry.runId === 'T2-interlock-1' ? { ...entry, status: 'stalled', reason: 'gate: asked' } : entry))
    const comparison = await compare({ kept: keptRows(() => ({ total: 16 })), withheld: stalled })
    const stratum = stratumOf(comparison, 'openspec', 'T1')
    assert.deepEqual([stratum.kept.runs, stratum.withheld.runs], [2, 2])
    close(stratum.withheld.mean, (1 + 0.75) / 2, 'the capped run enters with 0.75')
    assert.equal(stratumOf(comparison, 'interlock', 'T2').withheld.runs, 2, 'a stalled run enters too')
    assert.deepEqual(comparison.aside, [])
  })

  it('A run that failed in the harness', async () => {
    const broken = {
      'T1-openspec-2': { status: 'harness_failure', reason: 'spawn: no binary' },
      'T1-interlock-2': { status: 'contaminated', reason: 'leakage: hidden test read' },
      'T2-openspec-2': { status: 'capped', reason: 'cap: budget', hidden: null }
    }
    const withheld = withheldRows(() => ({ unmet: ['B4'] })).map(entry => ({ ...entry, ...broken[entry.runId] }))
    const only = await compare({ withheld: withheld.map(entry => (entry.runId === 'T1-openspec-2' ? entry : { ...entry, status: 'ok', reason: null, hidden: withheld[0].hidden })) })
    assert.deepEqual([stratumOf(only, 'openspec', 'T1').kept.runs, stratumOf(only, 'openspec', 'T1').withheld.runs], [2, 1])
    assert.deepEqual(only.aside.map(({ side: from, runId, status }) => [from, runId, status]), [['withheld', 'T1-openspec-2', 'harness_failure']])
    assert.equal(only.arrangements, 648)
    close(only.p, 1 / 648, 'p')
    close(only.minP, 1 / 648, 'the smallest p is that of the runs that entered')

    const comparison = await compare({ withheld })
    assert.deepEqual(comparison.aside.map(entry => entry.runId).sort(), Object.keys(broken).sort(), 'neither a contaminated run nor a capped run without a result enters')
    assert.match(await sectionText({ withheld }), /harness_failure/, 'the run is counted beside the table')
  })
})

// --- the three measures beside the test --------------------------------------------------------------

describe('three secondary measures', () => {
  const second = ({ arm, task }) => arm === 'interlock' && task === 'T2'
  const firstTask = ({ task }) => task === 'T1'

  const kept = () => keptRows(() => ({ established: [2, 2] }))
  const withheld = () => withheldRows(() => ({ unmet: ['B1'], established: [1, 2] }))

  /** A value per run id, as `of` gives it for each cell of the two arms. */
  const perRun = of => Object.fromEntries(side('p', () => ({})).map(entry => [entry.runId, of(entry)]))
  const faults = score => ({ status: 'observed', score, caught: score * 10, planted: 10 })

  /** Planted faults: kept above withheld in three strata, equal in the fourth. Reviewed problems: fewer on T1 only. */
  function all({ reviewedProblems = 'measure', tasks = { T1: { complete: true, reference: true }, T2: { complete: true, reference: true } }, withheldRun = withheld(), withheldProblems } = {}) {
    return {
      rows: kept(),
      mutation: perRun(cell => faults(second(cell) ? 0.7 : 0.9)),
      control: control(withheldRun, perRun(cell => faults(second(cell) ? 0.7 : 0.5))),
      reviewedProblems,
      reviewed: {
        tasks,
        kept: perRun(cell => (firstTask(cell) ? 0 : 1)),
        withheld: withheldProblems ?? perRun(cell => (firstTask(cell) ? 2 : 1))
      },
      seed: 7
    }
  }

  const measured = async options => (await reportSpecs()).specsComparison(all(options))

  it('Three measures, one correction', async () => {
    const comparison = await measured()
    const expected = [
      ['established', 0.5, 2, 6],
      ['mutationScore', 0.3, 12, 24],
      ['reviewedProblems', -1, 72, 72]
    ]
    assert.deepEqual(comparison.measures.map(entry => entry.key).sort(), expected.map(([key]) => key).sort())
    for (const [key, difference, p, adjusted] of expected) {
      const measure = measureOf(comparison, key)
      assert.deepEqual(measure.runs, [8, 8], key)
      close(measure.difference, difference, `${key} difference`)
      close(measure.p, p / 1296, `${key} p`)
      close(measure.pAdjusted, adjusted / 1296, `${key} Holm p`)
    }
    close(comparison.p, 2 / 1296, 'the first test is not adjusted with them')
  })

  it('The count is leads', async () => {
    const comparison = await measured({ reviewedProblems: 'leads' })
    close(measureOf(comparison, 'established').pAdjusted, 4 / 1296, 'a family of two')
    close(measureOf(comparison, 'mutationScore').pAdjusted, 12 / 1296, 'a family of two')
    const reviewed = measureOf(comparison, 'reviewedProblems')
    assert.deepEqual([reviewed.p, reviewed.pAdjusted], [null, null])
    close(reviewed.means[0], 0.5, 'kept')
    close(reviewed.means[1], 1.5, 'withheld')
  })

  it('No run records established behaviours', async () => {
    const plain = all()
    const bare = rows => rows.map(entry => (entry.hidden ? { ...entry, hidden: { ...entry.hidden, behaviours: { ...entry.hidden.behaviours, kinds: {} } } } : entry))
    const { specsComparison } = await reportSpecs()
    const comparison = specsComparison({ ...plain, rows: bare(plain.rows), control: control(bare(plain.control.rows), plain.control.mutation) })
    const established = measureOf(comparison, 'established')
    assert.ok(established.reason)
    assert.deepEqual([established.p, established.pAdjusted], [null, null])
    close(measureOf(comparison, 'mutationScore').pAdjusted, 24 / 1296, 'the family holds the other two')

    const oneSided = specsComparison({ ...plain, control: control(plain.control.rows, perRun(() => ({ status: 'unobserved', reason: 'no suite' }))) })
    const faultsMeasure = measureOf(oneSided, 'mutationScore')
    assert.ok(faultsMeasure.reason, 'a measure that one side lacks is unobserved')
    assert.equal(faultsMeasure.p, null)
    close(measureOf(oneSided, 'established').pAdjusted, 4 / 1296, 'a family of two')
  })

  it('A capped run has no review', async () => {
    const capped = withheld().map(entry => (entry.runId === 'T1-openspec-2' ? { ...entry, status: 'capped', reason: 'cap: budget' } : entry))
    const problems = perRun(cell => (firstTask(cell) ? 2 : 1))
    delete problems['T1-openspec-2']
    const comparison = await measured({ withheldRun: capped, withheldProblems: problems })
    assert.deepEqual(measureOf(comparison, 'established').runs, [8, 8])
    assert.deepEqual(measureOf(comparison, 'reviewedProblems').runs, [8, 7])
  })

  it('A task without a reference answer leaves the family', async () => {
    const good = { complete: true, reference: true }
    for (const [name, tasks] of [
      ['no reference answer', { T1: good, T2: { complete: true, reference: false } }],
      ['an incomplete grid', { T1: good, T2: { complete: false, reference: true } }],
      ['no grid', { T1: good }]
    ]) {
      const comparison = await measured({ tasks })
      const reviewed = measureOf(comparison, 'reviewedProblems')
      assert.ok(reviewed.reason, name)
      assert.deepEqual([reviewed.p, reviewed.pAdjusted], [null, null], name)
      close(measureOf(comparison, 'established').pAdjusted, 4 / 1296, `${name}: a family of two`)
    }
  })
})

// --- planted faults as the main measure --------------------------------------------------------------

describe('planted faults as the main measure', () => {
  const observed = score => ({ status: 'observed', score, caught: score * 10, planted: 10 })
  const scores = (score, extra = {}) => ({ ...Object.fromEntries(side('p').map(entry => [entry.runId, observed(score)])), ...extra })
  /** Every run met every behaviour; with the specs it noticed 0.9 of its planted faults, without them 0.8. */
  const sides = ({ kept = keptRows(() => ({ established: [2, 2] })), withheld = withheldRows(() => ({ established: [2, 2] })), keptFaults = {}, withheldFaults = {}, ...rest } = {}) => ({
    kept,
    mainMeasure: 'plantedFaults',
    mutation: scores(0.9, keptFaults),
    control: control(withheld, scores(0.8, withheldFaults)),
    ...rest
  })

  it('The test is made on planted faults', async () => {
    const comparison = await compare(sides())
    assert.equal(comparison.mainMeasure, 'plantedFaults')
    close(comparison.difference, 0.1, 'difference')
    close(comparison.p, 2 / 1296, 'p')
    for (const arm of ARMS) {
      for (const task of TASKS) {
        const stratum = stratumOf(comparison, arm, task)
        assert.deepEqual([stratum.kept.runs, stratum.withheld.runs], [2, 2], `${arm} ${task}`)
        close(stratum.kept.mean, 0.9, 'kept')
        close(stratum.withheld.mean, 0.8, 'withheld')
      }
    }
    const section = await sectionText(sides())
    assert.match(section, /^Difference in the share of planted faults noticed, kept minus withheld, .*: \+0\.100\. Two-sided p = 0\.001543,/m)
    assert.match(section, /^Share of planted faults noticed, per arm and task$/m)
    assert.doesNotMatch(section, /share of behaviours met/i)
    assert.match(section, /^Runs that met every behaviour: 8 of 8 with the specs, 8 of 8 without\.$/m)
  })

  it('A run whose planted faults were not measured', async () => {
    const grid = { complete: true, reference: true }
    const problems = Object.fromEntries(side('p').map(entry => [entry.runId, 1]))
    const options = sides({ keptFaults: { 'T1-openspec-2': undefined }, reviewedProblems: 'measure', reviewed: { tasks: { T1: grid, T2: grid }, kept: problems, withheld: problems } })
    const comparison = await compare(options)
    const stratum = stratumOf(comparison, 'openspec', 'T1')
    assert.deepEqual([stratum.kept.runs, stratum.withheld.runs], [1, 2])
    assert.deepEqual(comparison.aside.map(({ side: from, runId, status }) => [from, runId, status]), [['kept', 'T1-openspec-2', 'ok']])
    assert.match(comparison.aside[0].reason, /not measured/)
    for (const measure of comparison.measures) assert.deepEqual(measure.runs, [7, 8], `${measure.key}: the run enters no measure`)
    assert.deepEqual(comparison.allMet, { kept: [7, 7], withheld: [8, 8] })
    assert.match(await sectionText(options), /^Not in the test: 1 run .*`T1-openspec-2` \(with the specs, ok: [^)]*not measured\)\.$/m)
  })

  it('A run whose own suite is red', async () => {
    const reason = "the arm's own suite is not green on its own code"
    const options = sides({ withheldFaults: { 'T2-interlock-1': { status: 'unobserved', reason, score: null } } })
    const comparison = await compare(options)
    assert.deepEqual(comparison.aside, [{ side: 'withheld', runId: 'T2-interlock-1', status: 'ok', reason }])
    assert.equal(stratumOf(comparison, 'interlock', 'T2').withheld.runs, 1)
    for (const key of ['behaviours', 'established']) assert.deepEqual(measureOf(comparison, key).runs, [8, 7], key)
    assert.ok((await sectionText(options)).includes(`\`T2-interlock-1\` (without the specs, ok: ${reason})`), 'the run is named with that reason')
  })

  it('a capped run enters with its planted faults only when its row holds the result it left', async () => {
    const cut = (entry, extra) => ({ ...entry, status: 'capped', reason: 'cap: budget', ...extra })
    const withheld = withheldRows().map(entry => (entry.runId === 'T1-openspec-1' ? cut(entry) : entry.runId === 'T1-openspec-2' ? cut(entry, { hidden: null }) : entry))
    const comparison = await compare(sides({ withheld }))
    assert.equal(stratumOf(comparison, 'openspec', 'T1').withheld.runs, 1)
    assert.deepEqual(comparison.aside, [{ side: 'withheld', runId: 'T1-openspec-2', status: 'capped' }])
  })

  it('Behaviours stand beside planted faults', async () => {
    const options = sides({ withheld: withheldRows(() => ({ unmet: ['B4'], established: [1, 2] })) })
    const comparison = await compare(options)
    assert.deepEqual(comparison.measures.map(entry => entry.key), ['behaviours', 'established', 'reviewedProblems'])
    const met = measureOf(comparison, 'behaviours')
    assert.deepEqual(met.runs, [8, 8])
    close(met.difference, 0.25, 'difference')
    close(met.pAdjusted, 4 / 1296, 'a family of two, the count being leads')
    const section = await sectionText(options)
    const secondary = section.slice(section.indexOf('Secondary measures'))
    assert.match(secondary, /^behaviours met \| 8 and 8 \| 1\.000 \| 0\.750 \| \+0\.250 /m)
    assert.match(secondary, /^established behaviours met \|/m)
    assert.match(secondary, /^reviewed problems per answer \|/m)
    assert.doesNotMatch(secondary, /planted faults/)
  })
})

// --- a phase with a plain side (change decide-on-quality, design D3 and D6) ----------------------------

describe('the described mode and the samples', () => {
  const observed = score => ({ status: 'observed', score, caught: score * 10, planted: 10 })
  const scores = of => Object.fromEntries(side('p').map(entry => [entry.runId, observed(of(entry))]))
  /** With the specs a run notices 0.1 more, and one behaviour is met more often. */
  const sides = extra => ({
    kept: keptRows(() => ({ established: [2, 2] })),
    mainMeasure: 'plantedFaults',
    mutation: scores(() => 0.9),
    control: control(withheldRows(() => ({ unmet: ['B4'], established: [1, 2] })), scores(() => 0.8)),
    described: true,
    ...extra
  })

  it('The specs test in a phase with a plain side', async () => {
    const comparison = await compare(sides())
    close(comparison.difference, 0.1, 'difference')
    close(comparison.p, 2 / 1296, 'p')
    assert.deepEqual(comparison.measures.map(({ key, p, pAdjusted }) => [key, p, pAdjusted]), [['behaviours', null, null], ['established', null, null]])
    close(measureOf(comparison, 'established').difference, 0.5, 'established behaviours, described')

    const section = await sectionText(sides())
    assert.match(section, /kept minus withheld, over 4 strata of an arm and a task: \+0\.100\. Two-sided p = 0\.001543, every one of the 1,296 arrangements counted\./)
    assert.match(section, /one of the four secondary tests that the section "Spec workflows against plain prompting" corrects together/)
    assert.equal(section.match(/0\.0015/g).length, 1, 'it holds no other p-value')
    assert.doesNotMatch(section, /Holm|is shown at p|No difference is shown|reviewed problems/)
    assert.match(section, /^Shares of behaviours \(described, not tested\)$/m)
    assert.match(section, /^behaviours met \| 8 and 8 \| 1\.000 \| 0\.750 \| \+0\.250 \| $/m)
  })

  it('a described measure that one side lacks is unobserved, with the reason', async () => {
    const section = await sectionText(sides({ kept: keptRows() }))
    assert.match(section, /^established behaviours met \| 0 and 8 \| – \| 0\.500 \| – \| unobserved: no run with the specs has a value$/m)
  })

  it('samples as often as it is told, and 10,000 times when it is told nothing', async () => {
    const reps = { reps: [1, 2, 3] }
    const runs = { kept: keptRows(({ rep }) => (rep === 1 ? {} : { unmet: ['B1'] }), reps), withheld: withheldRows(({ rep }) => (rep === 2 ? {} : { unmet: ['B1', 'B2'] }), reps) }
    const strata = comparison => comparison.strata.map(() => [[1, 0.75, 0.75], [0.5, 1, 0.5]])
    const often = await compare({ ...runs, samples: 100_000 })
    assert.equal(often.method, 'sampled')
    assert.equal(often.p, stats.stratifiedPermutationTest(strata(often), { seed: 7, samples: 100_000 }).p)
    const byDefault = await compare(runs)
    assert.equal(byDefault.p, stats.stratifiedPermutationTest(strata(byDefault), { seed: 7, samples: 10_000 }).p)
    assert.notEqual(often.p, byDefault.p)
    assert.match(await sectionText({ ...runs, samples: 100_000, described: true }), /from 100,000 samples with seed 7\./)
  })
})

// --- unmet behaviours and what the section says ------------------------------------------------------

describe('unmet behaviours of both sides', () => {
  it('Both sides at the ceiling', async () => {
    const withheld = withheldRows(({ arm, task, rep }) => (arm === 'openspec' && task === 'T2' && rep === 1 ? { unmet: ['B3'] } : {}))
    const comparison = await compare({ withheld })
    assert.deepEqual(comparison.allMet, { kept: [8, 8], withheld: [7, 8] })
    assert.deepEqual(comparison.unmet, [{ task: 'T2', id: 'B3', kept: [0, 4], withheld: [1, 4] }])
    const section = await sectionText({ withheld })
    assert.match(section, /\b8 of 8\b/)
    assert.match(section, /\b7 of 8\b/)
    assert.match(section, /\bB3\b/)
  })

  it('Both sides miss the same behaviour', async () => {
    const miss = ({ arm, task }) => (arm === 'openspec' && task === 'T1' ? { total: 9, unmet: ['B9'] } : { total: 9 })
    const sides = { kept: keptRows(miss), withheld: withheldRows(miss) }
    const comparison = await compare(sides)
    assert.deepEqual(comparison.unmet, [{ task: 'T1', id: 'B9', kept: [2, 4], withheld: [2, 4] }])
    const line = (await sectionText(sides)).split('\n').find(text => /\bB9\b/.test(text))
    assert.equal(line?.match(/\b2 of 4\b/g)?.length, 2, `B9 with 2 of 4 on each side: ${line}`)
  })
})

describe('what the section says', () => {
  it('A tie is reported with its numbers', async () => {
    // Met shares 0.5 everywhere, except one kept run of each arm on T1 that meets all: a difference of 0.125, p 0.5.
    const half = { unmet: ['B3', 'B4'] }
    const sides = {
      kept: keptRows(({ task, rep }) => (task === 'T1' && rep === 1 ? {} : half)),
      withheld: withheldRows(() => half)
    }
    const comparison = await compare(sides)
    close(comparison.p, 0.5, 'p')
    close(comparison.difference, 0.125, 'difference')
    const section = await sectionText(sides)
    assert.match(section, new RegExp(`^${HEADING}$`, 'm'))
    assert.match(section, /0\.125/)
    assert.match(section, /\b0\.50*\b/)
    assert.match(section, /0\.0015/, 'the smallest p the runs could reach')
    assert.match(section, /no difference is shown/i)
    assert.match(section, /no proof/i)
    assert.match(section, /\bT1\b/)
    assert.match(section, /\bT2\b/)
    assert.match(section, /no others?\b/i)
    assert.match(section, /living[- ]spec/i)
    assert.match(section, /`?p-control`?/, 'the runs of the control belong to another phase')

    const shown = await sectionText()
    assert.doesNotMatch(shown, /no difference is shown/i, 'p 0.0015 is a difference that is shown')
    assert.match(shown, /0\.250?\b/, 'the difference is given whatever the p-value')
  })

  it('The two sides ran at different times', async () => {
    const at = day => `2027-01-${day}T12:00:00.000Z`
    const section = await sectionText({
      kept: keptRows(({ rep }) => ({ startedAt: at(rep === 1 ? '11' : '12') })),
      withheld: withheldRows(({ rep }) => ({ unmet: ['B4'], startedAt: at(rep === 1 ? '08' : '09') }))
    })
    for (const day of ['08', '09', '11', '12']) assert.ok(section.includes(`2027-01-${day}`), `the date 2027-01-${day}`)
  })

  it('names the seed when it samples, and is the same for the same seed', async () => {
    const sides = {
      kept: keptRows(({ rep }) => (rep === 1 ? {} : { unmet: ['B1'] }), { reps: [1, 2, 3] }),
      withheld: withheldRows(({ rep }) => (rep === 2 ? {} : { unmet: ['B1'] }), { reps: [1, 2, 3] }),
      seed: 4711
    }
    assert.equal((await compare(sides)).method, 'sampled')
    const section = await sectionText(sides)
    assert.match(section, /seed\D{0,12}4711/i)
    assert.equal(await sectionText(sides), section)
  })
})

// --- bin/report.mjs ----------------------------------------------------------------------------------

/** A phase file that validates, with the pins of the spec-backed phases. */
const phaseFile = extra => ({
  id: 'p',
  arms: ['openspec', 'interlock'],
  tasks: TASKS,
  repetitions: 2,
  model: 'claude-opus-5-6',
  effort: 'high',
  cli: '2.1.354',
  permissionMode: 'bypassPermissions',
  authVar: 'CLAUDE_CODE_OAUTH_TOKEN',
  workRoot: '/tmp/chronometer-work',
  conditions: ['git-identity', 'test-workers', 'shell-model'],
  graderRules: 2,
  livingSpecsFor: ['openspec', 'interlock'],
  ceilingUsd: 100,
  stepBudgetUsd: 100,
  stepMaxTurns: 2000,
  stepWallClockMinutes: 240,
  gateRepeatLimit: 3,
  ...extra
})

const controlFile = extra => phaseFile({ id: 'p-control', smoke: true, livingSpecsFor: [], ...extra })

/** Runs `bin/report.mjs` in a throwaway root that holds the phase files, the ledger and the mutation results. */
function command({ phases, rows, mutation = [], args = [] }) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'report-specs-')))
  try {
    mkdirSync(join(dir, 'phases'))
    mkdirSync(join(dir, 'results'))
    for (const phase of phases) writeFileSync(join(dir, 'phases', `${phase.id}.json`), JSON.stringify(phase))
    const ledger = join(dir, 'results', 'runs.jsonl')
    writeFileSync(ledger, rows.map(entry => JSON.stringify(entry)).join('\n') + '\n')
    for (const [entry, record] of mutation) {
      const run = join(dir, 'runs', entry.stamp, entry.task, entry.arm, String(entry.rep))
      mkdirSync(run, { recursive: true })
      writeFileSync(join(run, 'mutation.json'), JSON.stringify(record))
    }
    const flags = ['--ledger', ledger, '--runs-dir', join(dir, 'runs'), '--labels', join(dir, 'none.jsonl'), '--out', join(dir, 'out'), '--seed', '7', '--stdout']
    return spawnSync(process.execPath, [join(REPO, 'bin', 'report.mjs'), join(dir, 'phases', `${phases[0].id}.json`), ...flags, ...args], { encoding: 'utf8', env: { ...process.env, CHRONOMETER_ROOT: dir } })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('bin/report.mjs on a phase with a control', () => {
  const phase = phaseFile({ control: 'p-control' })

  it("reads the control's rows and their mutation results", () => {
    const rows = side('p')
    const withheld = withheldRows(() => ({ unmet: ['B4'] }))
    const faults = score => ({ status: 'observed', score, caught: score * 10, planted: 10 })
    const of = (list, score) => Object.fromEntries(list.map(entry => [entry.runId, faults(score)]))
    const result = command({
      phases: [phase, controlFile()],
      rows: [...rows, ...withheld],
      mutation: [...rows.map(entry => [entry, faults(0.9)]), ...withheld.map(entry => [entry, faults(0.5)])]
    })
    assert.equal(result.status, 0, result.stderr)
    const inputs = { rows, phase: phaseObjectOf(phase), seed: 7, mutation: of(rows, 0.9) }
    const expected = sectionOf(renderReport({ ...inputs, control: control(withheld, of(withheld, 0.5)) }).markdown)
    assert.ok(expected, 'the report holds the section')
    assert.notEqual(expected, sectionOf(renderReport({ ...inputs, control: control(withheld) }).markdown), 'the faults of the control show in the section')
    assert.equal(sectionOf(result.stdout), expected)
  })

  it('Planted faults decide', () => {
    const rows = side('p')
    const withheld = withheldRows()
    const faults = score => ({ status: 'observed', score, caught: score * 10, planted: 10 })
    const result = command({
      phases: [phaseFile({ control: 'p-control', mainMeasure: 'plantedFaults' }), controlFile()],
      rows: [...rows, ...withheld],
      mutation: [...rows.map(entry => [entry, faults(0.9)]), ...withheld.map(entry => [entry, faults(0.8)])]
    })
    assert.equal(result.status, 0, result.stderr)
    const section = sectionOf(result.stdout)
    assert.match(section, /Difference in the share of planted faults noticed, [^\n]*: \+0\.100\. Two-sided p = 0\.001543,/)
    assert.equal(section.match(/Two-sided p = /g).length, 1, 'one test')
  })

  it('refuses a control that does not fit, and names what differs', () => {
    const result = command({ phases: [phase, controlFile({ tasks: ['T1'] })], rows: [...side('p'), ...withheldRows()] })
    assert.notEqual(result.status, 0, 'the phase is refused')
    assert.match(result.stderr, /control/)
    assert.match(result.stderr, /tasks/)
  })

  it('takes control and reviewedProblems from the phase file', () => {
    const object = phaseObjectOf(phaseFile({ control: 'p-control', reviewedProblems: 'measure' }))
    assert.deepEqual([object.control, object.reviewedProblems], ['p-control', 'measure'])
    const without = phaseObjectOf(phaseFile())
    assert.ok(!('control' in without) && !('reviewedProblems' in without))
  })

  it('takes mainMeasure from the phase file', () => {
    assert.equal(phaseObjectOf(phaseFile({ control: 'p-control', mainMeasure: 'plantedFaults' })).mainMeasure, 'plantedFaults')
    assert.ok(!('mainMeasure' in phaseObjectOf(phase)))
  })
})

describe('the planned runs of a report', () => {
  it('The planned runs of a partial phase', () => {
    const arms = ['vibe', 'plan-mode', 'openspec', 'interlock', 'spec-kit', 'superpowers']
    const rows = arms.slice(0, 5).flatMap(arm => TASKS.map(task => row({ arm, task, rep: 1 })))
    const written = extra => command({ phases: [phaseFile({ arms, ...extra })], rows, args: ['--partial'] })
    const result = written({ onceFor: ['vibe', 'plan-mode', 'spec-kit', 'superpowers'] })
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /^Status: partial: ceiling reached after 10 of 16 runs$/m)
    assert.match(result.stderr, /10 of 16 planned runs/)
    assert.match(written({}).stdout, /after 10 of 24 runs$/m, 'a phase without the key counts as before')
  })
})

// --- guards ------------------------------------------------------------------------------------------

describe('guards: what the change does not move', () => {
  it('withinTaskPermutationTest gives the p it gives today', () => {
    const runs = values => values.flatMap(([task, list]) => list.map(value => ({ task, status: 'ok', value })))
    const mine = runs([['T1', [1, 0.8]], ['T2', [0.9, 0.7]]])
    const theirs = runs([['T1', [0.6, 0.8]], ['T2', [0.5, 0.4]]])
    const result = stats.withinTaskPermutationTest(mine, theirs, run => run.value, { seed: 7 })
    assert.equal(result.p, WITHIN_TASK_P)
    assert.equal(result.samples, 10_000)
  })

  it('the report of a phase without a control is byte for byte what it was', () => {
    const phase = { id: 'p', repetitions: 2, focusArm: 'interlock' }
    const rows = [...keptRows(({ arm, rep }) => (arm === 'openspec' && rep === 2 ? { unmet: ['B2'], established: [1, 2] } : { established: [2, 2] })), row({ arm: 'vibe', task: 'T2', rep: 1, status: 'capped', reason: 'cap: budget', unmet: ['B1'] })]
    const before = renderReport({ rows, phase, seed: 7 })
    assert.equal(createHash('sha256').update(before.markdown).digest('hex'), REPORT_WITHOUT_CONTROL)
    assert.deepEqual(Object.keys(before.data), DATA_KEYS)
    assert.deepEqual(renderReport({ rows, phase, seed: 7, control: control(withheldRows()) }), before, 'rows of a control that the phase does not name are not read')
  })

  it('Behaviours by default', () => {
    // The parts of the section that the key can move all print: a run set aside, planted faults, unmet behaviours.
    const rows = keptRows(({ arm, rep }) => ({ established: arm === 'openspec' && rep === 2 ? [1, 2] : [2, 2] }))
    const withheld = withheldRows(({ arm, task, rep }) => ({ unmet: ['B4'], established: [1, 2], ...(arm === 'interlock' && task === 'T2' && rep === 2 ? { status: 'harness_failure', reason: 'spawn: no binary' } : {}) }))
    const faults = score => Object.fromEntries(side('p').map(entry => [entry.runId, { status: 'observed', score, caught: score * 10, planted: 10 }]))
    const report = extra => render({ rows, withheld, mutation: faults(0.9), control: control(withheld, faults(0.8)), phase: { ...PHASE, ...extra } }).markdown
    assert.match(sectionOf(report()), /planted faults noticed/)
    assert.match(sectionOf(report()), /harness_failure/)
    assert.equal(createHash('sha256').update(report()).digest('hex'), REPORT_WITH_CONTROL)
    assert.equal(report({ mainMeasure: 'behaviours' }), report(), 'the default, written out')
  })
})

/** Taken from the code before `mainMeasure` existed. */
const REPORT_WITH_CONTROL = '7ca526adfd5c2145724c4d933bc1fce7b009532548155c2734be473be02fce29'
/** Taken from the code before this change. */
const WITHIN_TASK_P = 0.11068893110688931
const REPORT_WITHOUT_CONTROL = '57afea14acb63a4b579636d07ff35ea07d75831143048cb4508da743ccda24a6'
const DATA_KEYS = ['phase', 'label', 'trendEligible', 'seed', 'perTask', 'perArm', 'staticDeltas', 'staticByArm', 'pairs', 'comparisons', 'stages', 'behaviours', 'quality', 'runTables', 'focus', 'abandoned', 'judged']

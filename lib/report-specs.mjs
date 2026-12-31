// The section of the living specs kept against withheld (eval-report: The living specs kept against
// withheld, and the requirements after it; design 1, 11). The phase's runs of the control's arms are
// set beside the runs of the same arms in the control, which started without the target's living specs.
// A difference is kept minus withheld. `mainMeasure` names the measure of the one test, `behaviours` or
// `plantedFaults`; the other of the two stands among the secondary measures.
//
//   specsComparison({ rows, mutation, control: { id, arms, rows, mutation }, mainMeasure, reviewedProblems,
//                     reviewed: { tasks: { [task]: { complete, reference } }, kept, withheld }, seed,
//                     samples, described })
//   appendSpecs(lines, label, comparison, table)
//
// `samples` goes to the permutation tests. `described` is the mode of a phase with `plainArms`, whose test
// of the specs is one of the four that lib/report-workflows.mjs corrects together: the section names that
// one, gives no verdict, and describes the two shares of behaviours (decide-on-quality design D6).
//
// Run ids repeat across the two phases, so whatever is keyed by run id is given for each side.

import { isScored } from './ledger.mjs'
import { DEFAULT_SEED, SIGNIFICANCE, holmAdjust, stratifiedPermutationTest } from './stats.mjs'

const HEADING = '## Living specs: kept against withheld'
/** The title of the section that a phase with `plainArms` is decided in (lib/report-workflows.mjs). */
export const WORKFLOWS_SECTION = 'Spec workflows against plain prompting'
const SIDES = Object.freeze(['kept', 'withheld'])
const SIDE_TEXT = Object.freeze({ kept: 'with the specs', withheld: 'without the specs' })

const natural = new Intl.Collator('en', { numeric: true }).compare
const mean = values => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null)
const share = entry => (Number.isFinite(entry?.met) && Number.isFinite(entry?.total) && entry.total > 0 ? entry.met / entry.total : null)

/** The share of behaviours met, or of hidden tests passed for a task that records no behaviour. */
function metShare(row, byBehaviour) {
  if (byBehaviour.has(row.task)) return share(row.hidden?.behaviours)
  return share({ met: row.hidden?.passed, total: row.hidden?.total })
}

/** A scored run, or a capped or stalled one with the result it left. */
export const entersBy = status => isScored(status) || status === 'capped' || status === 'stalled'

/** `main` is the `mainMeasure` under which a measure is the one test, and so not in the secondary family. */
const MEASURES = Object.freeze([
  { key: 'behaviours', main: 'behaviours', label: 'behaviours met', valueOf: run => run.fraction, none: 'no run has a share of behaviours met' },
  { key: 'established', label: 'established behaviours met', valueOf: run => share(run.row.hidden?.behaviours?.kinds?.established), none: 'no run records established behaviours' },
  { key: 'mutationScore', main: 'plantedFaults', label: 'planted faults noticed', valueOf: run => (run.mutation?.status === 'observed' && Number.isFinite(run.mutation.score) ? run.mutation.score : null), none: 'no run has a result for planted faults' },
  { key: 'reviewedProblems', label: 'reviewed problems per answer', valueOf: run => (Number.isFinite(run.problems) ? run.problems : null), none: 'no run has a count of reviewed problems' }
])

/** Why a run has no share of planted faults noticed. */
export const noScoreReason = record => (record ? record.reason ?? 'its result for planted faults holds no score' : 'planted faults not measured')

/** The arm and task strata, each with the runs of both sides. */
function strataOf(runs, arms) {
  const tasks = [...new Set(runs.map(run => run.row.task))].sort(natural)
  return tasks.flatMap(task => arms.map(arm => {
    const here = runs.filter(run => run.row.task === task && run.row.arm === arm)
    return { arm, task, kept: here.filter(run => run.side === 'kept'), withheld: here.filter(run => run.side === 'withheld') }
  })).filter(stratum => stratum.kept.length || stratum.withheld.length)
}

/** One measure over the strata: the test, and each side's mean, over the strata that have both sides. */
function measureOver(strata, valueOf, options) {
  const values = strata.map(stratum => SIDES.map(side => stratum[side].map(valueOf).filter(value => value !== null)))
  const both = values.filter(([kept, withheld]) => kept.length && withheld.length)
  const sideOf = index => (both.length ? both.map(pair => pair[index]) : values.map(pair => pair[index]).filter(list => list.length))
  return {
    test: stratifiedPermutationTest(values, options),
    runs: [0, 1].map(index => sideOf(index).flat().length),
    means: [0, 1].map(index => mean(sideOf(index).map(mean)))
  }
}

/** Why reviewed problems cannot be compared for these tasks, or null. */
function gridProblem(reviewed, tasks) {
  for (const task of tasks) {
    const grid = reviewed?.tasks?.[task]
    if (!grid) return `task ${task} has no grid`
    if (!grid.complete) return `the grid of task ${task} is incomplete`
    if (!grid.reference) return `the grid of task ${task} holds no reference answer`
  }
  return null
}

/** The shares of behaviours of both sides, without a test. */
function describedMeasures(strata, mainMeasure) {
  return MEASURES.filter(measure => measure.main !== mainMeasure && measure.key !== 'reviewedProblems').map(({ key, label, valueOf, none }) => {
    // One sample: the means and their difference are read, and the p-value is not.
    const { test, runs, means } = measureOver(strata, valueOf, { samples: 1 })
    const lacking = SIDES.filter((side, index) => runs[index] === 0)
    const reason = lacking.length === 2 ? none : lacking.length ? `no run ${SIDE_TEXT[lacking[0]]} has a value` : test.reason
    return { key, label, runs, means, difference: test.meanDiff, p: null, pAdjusted: null, reason }
  })
}

function measuresOf(strata, { mainMeasure, reviewedProblems, reviewed, seed, samples }) {
  const tasks = [...new Set(strata.filter(stratum => stratum.kept.length && stratum.withheld.length).map(stratum => stratum.task))]
  const entries = MEASURES.filter(measure => measure.main !== mainMeasure).map(({ key, label, valueOf, none }) => {
    const unobserved = reason => ({ key, label, runs: [0, 0], means: [null, null], difference: null, p: null, pAdjusted: null, reason })
    const noGrid = key === 'reviewedProblems' ? gridProblem(reviewed, tasks) : null
    if (noGrid) return unobserved(noGrid)
    const { test, runs, means } = measureOver(strata, valueOf, { seed, samples })
    const entry = { key, label, runs, means, difference: test.meanDiff, p: test.p, pAdjusted: null, reason: null }
    const lacking = SIDES.filter((side, index) => runs[index] === 0)
    if (lacking.length === 2) return { ...entry, reason: none }
    if (lacking.length === 1) return { ...entry, p: null, difference: null, reason: `no run ${SIDE_TEXT[lacking[0]]} has a value` }
    if (!test.tested) return { ...entry, reason: test.reason }
    if (key === 'reviewedProblems' && reviewedProblems !== 'measure') return { ...entry, p: null, reason: 'information only: the phase holds it as leads' }
    return entry
  })
  const adjusted = holmAdjust(entries.map(entry => entry.p))
  return entries.map((entry, index) => ({ ...entry, pAdjusted: adjusted[index] }))
}

/** The days of the first and last run of a side, or null when it has none. */
function spanOf(rows) {
  const days = rows.map(row => String(row.startedAt ?? '').slice(0, 10)).filter(Boolean).sort()
  return days.length ? [days[0], days.at(-1)] : null
}

function unmetOf(runs) {
  const tasks = [...new Set(runs.map(run => run.row.task))].sort(natural)
  return tasks.flatMap(task => {
    const here = runs.filter(run => run.row.task === task)
    const ids = [...new Set(here.flatMap(run => run.row.hidden?.behaviours?.unmet ?? []))].sort(natural)
    return ids.map(id => {
      const count = side => {
        const list = here.filter(run => run.side === side)
        return [list.filter(run => run.row.hidden?.behaviours?.unmet?.includes(id)).length, list.length]
      }
      return { task, id, kept: count('kept'), withheld: count('withheld') }
    })
  })
}

export function specsComparison({ rows, mutation = {}, control, mainMeasure = 'behaviours', reviewedProblems = 'leads', reviewed = null, seed = DEFAULT_SEED, samples, described = false }) {
  const main = MEASURES.find(measure => measure.main === mainMeasure)
  if (!main) throw new Error(`no main measure ${JSON.stringify(mainMeasure)}`)
  const arms = control.arms
  const sideRows = { kept: rows.filter(row => arms.includes(row.arm)), withheld: (control.rows ?? []).filter(row => arms.includes(row.arm)) }
  const faults = { kept: mutation ?? {}, withheld: control.mutation ?? {} }
  // Once any row of a task records behaviours, the task is counted by behaviour on both sides.
  const byBehaviour = new Set(SIDES.flatMap(side => sideRows[side]).filter(row => share(row.hidden?.behaviours) !== null).map(row => row.task))

  const runs = []
  const aside = []
  for (const side of SIDES) {
    for (const row of sideRows[side]) {
      const run = { side, row, fraction: entersBy(row.status) ? metShare(row, byBehaviour) : null, mutation: faults[side][row.runId] ?? null, problems: reviewed?.[side]?.[row.runId] }
      const value = main.valueOf(run)
      // A capped or stalled run enters with the result it left, whatever the main measure is.
      const enters = isScored(row.status) || run.fraction !== null
      if (enters && value !== null) runs.push({ ...run, value })
      else aside.push({ side, runId: row.runId, status: row.status, ...(enters && mainMeasure === 'plantedFaults' ? { reason: noScoreReason(run.mutation) } : {}) })
    }
  }
  const strata = strataOf(runs, arms)
  const paired = strata.filter(stratum => stratum.kept.length && stratum.withheld.length)
  const test = stratifiedPermutationTest(strata.map(stratum => SIDES.map(side => stratum[side].map(run => run.value))), { seed, samples })
  // Only the runs that entered the test are read; before there is one, every run that could.
  const read = paired.length ? paired.flatMap(stratum => [...stratum.kept, ...stratum.withheld]) : runs
  const allMet = side => {
    const list = read.filter(run => run.side === side && run.fraction !== null)
    return [list.filter(run => run.fraction === 1).length, list.length]
  }
  const sideOf = entry => ({ runs: entry.length, mean: mean(entry.map(run => run.value)) })

  return {
    mainMeasure,
    tested: test.tested,
    reason: test.reason,
    difference: test.meanDiff,
    p: test.p,
    minP: test.minP,
    arrangements: test.arrangements,
    method: test.method,
    seed,
    control: control.id,
    arms,
    tasks: [...new Set(strata.map(stratum => stratum.task))],
    spans: Object.fromEntries(SIDES.map(side => [side, spanOf(sideRows[side])])),
    rows: Object.fromEntries(SIDES.map(side => [side, sideRows[side].length])),
    strata: strata.map(({ arm, task, kept, withheld }) => ({ arm, task, kept: sideOf(kept), withheld: sideOf(withheld) })),
    aside,
    ...(described ? { described: true, samples: test.samples ?? null } : {}),
    measures: described ? describedMeasures(strata, mainMeasure) : measuresOf(strata, { mainMeasure, reviewedProblems, reviewed, seed, samples }),
    allMet: { kept: allMet('kept'), withheld: allMet('withheld') },
    unmet: unmetOf(read)
  }
}

const listed = names => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)
const figure = value => (value === null || value === undefined ? '–' : value.toFixed(3))
const signed = value => (value === null || value === undefined ? '–' : `${value > 0 ? '+' : ''}${value.toFixed(3)}`)
const fmtP = value => (value === null || value === undefined ? '–' : String(Number(value.toPrecision(4))))
const of = ([hits, total]) => `${hits} of ${total}`

/** What the one test takes the share of: behaviours met, or planted faults noticed. */
const mainLabel = ({ mainMeasure }) => MEASURES.find(measure => measure.main === mainMeasure).label

const countedStrata = strata => strata.filter(stratum => stratum.kept.runs && stratum.withheld.runs).length

/** What the test gave where another section corrects and reads it: no verdict, and no other p-value. */
function describedText(comparison) {
  const { difference, p, reason, tested, arrangements, method, seed, samples, strata } = comparison
  const how = method === 'exact'
    ? `every one of the ${arrangements.toLocaleString('en-US')} arrangements counted`
    : `from ${samples?.toLocaleString('en-US')} samples with seed ${seed}`
  const found = `Difference in the share of ${mainLabel(comparison)}, kept minus withheld, over ${countedStrata(strata)} strata of an arm and a task: ${signed(difference)}.`
  const test = tested ? `Two-sided p = ${fmtP(p)}, ${how}.` : `The test is not made: ${reason}.`
  return `${found} ${test} This is one of the four secondary tests that the section "${WORKFLOWS_SECTION}" corrects together. The corrected p-value and the reading are there, and this section gives no verdict.`
}

/** What the test gave, in words that claim no more than it shows. */
function resultText(comparison) {
  const { difference, p, minP, arrangements, method, seed, strata } = comparison
  const counted = countedStrata(strata)
  const how = method === 'exact'
    ? `every one of the ${arrangements.toLocaleString('en-US')} arrangements counted`
    : `sampled from ${arrangements.toLocaleString('en-US')} arrangements with seed ${seed}`
  const verdict = p < SIGNIFICANCE
    ? `The difference is shown at p below ${SIGNIFICANCE}.`
    : 'No difference is shown, and that is no proof of equality.'
  return `Difference in the share of ${mainLabel(comparison)}, kept minus withheld, over ${counted} strata of an arm and a task: ${signed(difference)}. Two-sided p = ${fmtP(p)}, ${how}; the smallest p these runs could reach is ${fmtP(minP)}. ${verdict}`
}

export function appendSpecs(lines, label, comparison, table) {
  if (!comparison) return
  const { arms, tasks, control, spans, rows, strata, aside, measures, allMet, unmet } = comparison
  lines.push(HEADING, '')
  lines.push(`The two sides are the same arms, ${listed(arms.map(arm => `\`${arm}\``))}, with and without the target's living-spec directories: kept in the runs of this phase, withheld in the runs of another phase, \`${control}\`. The labels are dealt again inside each arm and task. A difference that is not shown is no proof that there is none.${tasks.length ? ` This speaks for the task${tasks.length === 1 ? '' : 's'} ${listed(tasks)} and for no others.` : ''}`, '')
  const dates = SIDES.filter(side => spans[side]).map(side => `${SIDE_TEXT[side]} from ${spans[side][0]} to ${spans[side][1]}`)
  if (dates.length) lines.push(`First and last run of each side: ${dates.join('; ')}.`, '')

  if (rows.withheld === 0) lines.push(`The control \`${control}\` has no run, so nothing is tested.`, '')
  else if (rows.kept === 0) lines.push('This phase has no run of these arms, so nothing is tested.', '')
  else if (comparison.described && comparison.difference !== null) lines.push(describedText(comparison), '')
  else if (!comparison.tested) lines.push(`Nothing is tested: ${comparison.reason}.`, '')
  else lines.push(resultText(comparison), '')

  if (strata.length) {
    table(lines, `Share of ${mainLabel(comparison)}, per arm and task`, label, ['Arm', 'Task', 'kept', 'runs kept', 'withheld', 'runs withheld'],
      strata.map(({ arm, task, kept, withheld }) => [arm, task, figure(kept.mean), kept.runs, figure(withheld.mean), withheld.runs]))
  }
  if (aside.length) {
    lines.push(`Not in the test: ${aside.length} run${aside.length === 1 ? '' : 's'} with no result that counts: ${aside.map(entry => `\`${entry.runId}\` (${SIDE_TEXT[entry.side]}, ${entry.status}${entry.reason ? `: ${entry.reason}` : ''})`).join(', ')}.`, '')
  }
  if (rows.kept === 0 || rows.withheld === 0) return

  if (comparison.described) {
    table(lines, 'Shares of behaviours (described, not tested)', label, ['Measure', 'runs', 'kept', 'withheld', 'kept minus withheld', 'note'],
      measures.map(entry => [entry.label, entry.runs.join(' and '), figure(entry.means[0]), figure(entry.means[1]), signed(entry.difference), entry.reason ? `unobserved: ${entry.reason}` : '']))
  } else table(lines, 'Secondary measures, one Holm family apart from the test above', label, ['Measure', 'runs', 'kept', 'withheld', 'kept minus withheld', 'p', 'Holm p', 'note'],
    measures.map(entry => [entry.label, entry.runs.join(' and '), figure(entry.means[0]), figure(entry.means[1]), signed(entry.difference), fmtP(entry.p), fmtP(entry.pAdjusted), entry.reason ? (entry.p === null && entry.means.includes(null) ? `unobserved: ${entry.reason}` : entry.reason) : '']))
  lines.push(`Runs that met every behaviour: ${of(allMet.kept)} with the specs, ${of(allMet.withheld)} without.`, '')
  if (unmet.length) {
    table(lines, 'Behaviours that runs left unmet', label, ['Task', 'Behaviour', 'runs with the specs', 'runs without'],
      unmet.map(entry => [entry.task, entry.id, of(entry.kept), of(entry.withheld)]))
  }
}

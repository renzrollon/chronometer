// The section of a phase with `plainArms` (eval-report: Spec workflows against plain prompting, and the
// requirements after it; decide-on-quality design D1 to D6, D11). Its main question sets every run of the
// control, the spec arms without the target's living specs, against the runs of the plain arms in the
// phase, which start without them too. Its second question is the living specs kept against withheld.
//
//   workflowsComparison({ runs, controlRuns, plainArms, specArms, arms, tasks, repetitions, onceFor, keptArms,
//                         phaseId, controlId, specs, review, seed, samples }) -> data only
//   appendWorkflows(lines, label, comparison, table, equalLabel)
//   plannedOnly(list, { tasks, repetitions })   -> { planned, outside }: rows or runs, one for each planned run
//   usableRecords(records, { everyFaultSite })  -> the records of planted faults, those that give no score unobserved
//
// `runs` and `controlRuns` are `{ id, task, arm, rep, status, complete, values: { testStrength,
// reviewFaults, erosion, clonedShare }, faults, cost, wallMs, addedCodeLines, outOfScopeLines }`, each value
// `{ value, reason }`; `complete` is null when the run has no hidden result, and `faults` is `{ planted,
// unjudged, timeouts }` of its record, or null. `specs` is what `specsComparison` gave for the same runs: the
// test of the living specs is made there and only read here. `review` is `{ sha256, planted }` of
// lib/review-faults.mjs, or null while there is no list. `keptArms` are the arms of the phase that started with
// the living specs. `label` is the label of the report's tables and `equalLabel` that of a table whose sides
// had equal inputs.
//
// The planned runs come from the arms, the tasks and the repetitions, so a run without a row counts as
// left out. Run ids repeat across the two phases, so a run is always found among those of its own phase.

import { isScored } from './ledger.mjs'
import { WORKFLOWS_SECTION, entersBy } from './report-specs.mjs'
import { DEFAULT_SEED, SIGNIFICANCE, STRATIFIED_EXACT_LIMIT, holmAdjust, stratifiedPermutationTest } from './stats.mjs'

/** Samples of every test of such a phase, the one that `specsComparison` makes included. */
export const WORKFLOWS_SAMPLES = 100_000
/** With more planned runs of a side left out than this, a test is not made. */
const MAX_LEFT_OUT = 2
/** A run is named when the time limit decided more of its faults than one in so many. */
const TIMEOUT_SHARE = 20
/** The arm whose better run of two is set beside the spec side. */
const REPEATED_ARM = 'vibe'

const PRIMARY = 'testStrength'
const MEASURES = Object.freeze([
  { key: PRIMARY, label: 'test strength', better: 'higher' },
  { key: 'reviewFaults', label: 'faults found in review', better: 'lower' },
  { key: 'erosion', label: 'erosion', better: 'lower' },
  { key: 'clonedShare', label: 'cloned share of added lines', better: 'lower' }
])
const SPECS_TEST = 'livingSpecs'
const TEST_LABELS = Object.freeze({ ...Object.fromEntries(MEASURES.map(({ key, label }) => [key, label])), [SPECS_TEST]: 'living specs' })

/** What the sides are called, and how a planned run of each is counted in a sentence. */
const SIDE_NAMES = Object.freeze({ spec: 'spec side', plain: 'plain side', kept: 'side with the specs kept', withheld: 'side with the specs withheld' })

const FIGURES = Object.freeze([
  { key: 'cost', label: 'price (USD)', digits: 2, valueOf: run => run.cost },
  { key: 'minutes', label: 'time (minutes)', digits: 1, valueOf: run => (Number.isFinite(run.wallMs) ? run.wallMs / 60_000 : null) },
  { key: 'addedCodeLines', label: 'added code lines', digits: 1, valueOf: run => run.addedCodeLines },
  { key: 'outOfScopeLines', label: 'lines out of scope', digits: 1, valueOf: run => run.outOfScopeLines }
])

/**
 * How often in 100 the primary test shows a true difference of so many points. Simulated before the first
 * run for sixteen runs a side, with a scatter of 0.06 between the runs of one task.
 */
const POWER = Object.freeze({ runs: 16, scatter: 0.06, shown: [[10, 99], [8, 95], [5, 62], [3, 29]] })

const natural = new Intl.Collator('en', { numeric: true }).compare
const mean = values => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null)
const groupBy = (list, keyOf) => list.reduce((groups, entry) => groups.set(keyOf(entry), [...(groups.get(keyOf(entry)) ?? []), entry]), new Map())
/** A tie in the last bit is a tie. */
const above = (a, b) => a - b > 1e-9
const cellOf = ({ task, arm, rep }) => JSON.stringify([task, arm, rep])

/** Tasks, arms and repetitions as the section lists them, so the order of the ledger moves nothing. */
const inPlanOrder = (a, b) => natural(a.task, b.task) || natural(a.arm, b.arm) || natural(String(a.rep), String(b.rep))

/**
 * The rows or runs of one phase that its plan holds, one for each task, arm and repetition, and the others:
 * another task, a repetition above the plan, a second row for one planned run. Both in the order of the plan.
 */
export function plannedOnly(list, { tasks, repetitions }) {
  const cells = new Set()
  const planned = []
  const outside = []
  for (const entry of list) {
    const fits = tasks.includes(entry.task) && Number.isInteger(entry.rep) && entry.rep >= 1 && entry.rep <= repetitions && !cells.has(cellOf(entry))
    if (fits) cells.add(cellOf(entry))
    ;(fits ? planned : outside).push(entry)
  }
  return { planned: planned.sort(inPlanOrder), outside: outside.sort(inPlanOrder) }
}

/** Why a record of planted faults gives no test strength in such a phase, or null. */
function unusable({ status, max, planted, unjudged = 0 }, everyFaultSite) {
  if (status !== 'observed') return null
  if (everyFaultSite && max !== null) return Number.isInteger(max) ? `measured with at most ${max} faults, and this phase plants one at every site` : 'its record does not say that a fault was planted at every site'
  return planted * 2 < planted + unjudged ? `only ${planted} of ${planted + unjudged} faults could be judged` : null
}

/**
 * The records of planted faults, by run id, as both comparisons of a phase with a plain side read them. A
 * record is `unobserved`, with the reason, when it was measured with another limit than the phase has, or
 * when fewer than half of its faults could be judged: tests that are red on the run's own code judge none.
 */
export function usableRecords(records, { everyFaultSite = false } = {}) {
  return Object.fromEntries(Object.entries(records ?? {}).filter(([, record]) => record).map(([id, record]) => {
    const reason = unusable(record, everyFaultSite)
    return [id, reason === null ? record : { ...record, status: 'unobserved', score: null, reason }]
  }))
}

/** Why a planned run does not enter a test on `key`, or null when it does. An unmet behaviour is no reason. */
function leftOutReason(run, key) {
  if (!run) return 'it has no row'
  if (!entersBy(run.status)) return run.status
  if (!isScored(run.status) && run.complete === null) return `${run.status}, and it left no result that counts`
  const { value, reason } = run.values[key]
  return Number.isFinite(value) ? null : reason ?? 'not recorded'
}

/** The strata of two sides on one measure: the values of each side, by task or by arm and task. */
function strataOf([first, second], valueOf, keyOf) {
  const read = side => groupBy(side.flatMap(entry => {
    const value = valueOf(entry)
    return Number.isFinite(value) ? [{ key: keyOf(entry), value }] : []
  }), entry => entry.key)
  const values = [read(first), read(second)]
  const keys = [...new Set([...first, ...second].map(keyOf))]
  return keys.map(key => ({ key, values: values.map(side => (side.get(key) ?? []).map(entry => entry.value)) }))
}

/** Both sides over the strata that have both: every stratum weighs alike, so the difference is that of the means. */
function overStrata(strata) {
  const both = strata.filter(({ values: [first, second] }) => first.length && second.length)
  return {
    runs: [0, 1].map(side => both.reduce((sum, { values }) => sum + values[side].length, 0)),
    means: [0, 1].map(side => mean(both.map(({ values }) => mean(values[side])))),
    difference: mean(both.map(({ values: [first, second] }) => mean(first) - mean(second)))
  }
}

/** Why a test is not made when too many planned runs are left out, or null. */
function tooManyLeftOut(sides, names) {
  const out = sides.map(side => side.filter(entry => entry.reason !== null).length)
  if (out.every(count => count <= MAX_LEFT_OUT)) return null
  return `${out[0]} of the ${sides[0].length} planned runs of the ${names[0]} and ${out[1]} of the ${sides[1].length} of the ${names[1]} are left out, and a test allows ${MAX_LEFT_OUT} a side`
}

/**
 * Every planned run of the two sides of a test, with the reason that keeps it out or null, and why the test
 * is not made when that leaves out too many. A run whose stratum has no run on the other side says nothing
 * about a difference. It is left out and counted as well, unless the reasons of the runs themselves
 * already stop the test.
 */
function admitted(sides, names, key, { stratumOf, stratum }) {
  const own = sides.map(side => side.map(entry => ({ ...entry, reason: leftOutReason(entry.run, key) })))
  const problem = tooManyLeftOut(own, names)
  if (problem) return { sides: own, problem }
  const present = own.map(side => new Set(side.filter(entry => entry.reason === null).map(stratumOf)))
  const paired = own.map((side, index) => side.map(entry => (entry.reason !== null || present[1 - index].has(stratumOf(entry)) ? entry : { ...entry, reason: `its ${stratum} has no run on the other side` })))
  return { sides: paired, problem: tooManyLeftOut(paired, names) }
}
const BY_TASK = Object.freeze({ stratumOf: entry => entry.task, stratum: 'task' })
const BY_ARM_AND_TASK = Object.freeze({ stratumOf: entry => JSON.stringify([entry.arm, entry.task]), stratum: 'arm and task' })
const inTest = side => side.filter(entry => entry.reason === null)

/** Which of two sides the difference favours on a measure: 0 the first, 1 the second, null neither. */
const favoured = (difference, better) => (!difference ? null : (difference > 0) === (better === 'higher') ? 0 : 1)

/** Ranks from 1, the best first; equal values share the mean of their places. */
function ranksOf(values, better) {
  const worse = (a, b) => (better === 'higher' ? above(b, a) : above(a, b))
  return values.map(value => {
    const before = values.filter(other => worse(value, other)).length
    const equal = values.filter(other => !worse(value, other) && !worse(other, value)).length
    return before + (equal + 1) / 2
  })
}

/** The arms of the phase, ranked inside each task on each measure, with the means of their ranks (design D11). */
function ranksOver({ runs, arms, tasks, measures }) {
  const perTask = tasks.flatMap(task => measures.map(({ key, better }) => {
    const cells = arms.map(arm => {
      const values = runs.filter(run => run.task === task && run.arm === arm && leftOutReason(run, key) === null).map(run => run.values[key].value)
      return { arm, runs: values.length, mean: mean(values), rank: null }
    })
    const having = cells.filter(cell => cell.runs)
    ranksOf(having.map(cell => cell.mean), better).forEach((rank, index) => { having[index].rank = rank })
    return { task, key, cells }
  }))
  const byArm = arms.map(arm => {
    const byMeasure = Object.fromEntries(measures.map(({ key }) => {
      const ranks = perTask.filter(entry => entry.key === key).map(entry => entry.cells.find(cell => cell.arm === arm).rank).filter(rank => rank !== null)
      return [key, { rank: mean(ranks), tasks: ranks.length }]
    }))
    const ranked = Object.values(byMeasure).map(entry => entry.rank).filter(rank => rank !== null)
    return { arm, byMeasure, overall: mean(ranked), measures: ranked.length }
  })
  return { perTask, arms: byArm }
}

/** The better of two runs of the repeated arm in each task, beside the spec side, over the tasks that have both. */
function betterOfTwo({ plain, spec, tasks }) {
  const perTask = tasks.flatMap(task => {
    const entered = side => side.filter(({ run }) => run?.task === task && leftOutReason(run, PRIMARY) === null).map(({ run }) => run)
    const pair = entered(plain).filter(run => run.arm === REPEATED_ARM)
    const others = entered(spec)
    if (pair.length !== 2 || !others.length) return []
    return [{
      strength: [Math.max(...pair.map(run => run.values[PRIMARY].value)), mean(others.map(run => run.values[PRIMARY].value))],
      cost: [pair.every(run => Number.isFinite(run.cost)) ? pair[0].cost + pair[1].cost : null, mean(others.map(run => run.cost).filter(Number.isFinite))]
    }]
  })
  if (!perTask.length) return null
  const over = (key, side) => {
    const values = perTask.map(entry => entry[key][side])
    return values.includes(null) ? null : mean(values)
  }
  return { arm: REPEATED_ARM, tasks: perTask.length, strength: [over('strength', 0), over('strength', 1)], cost: [over('cost', 0), over('cost', 1)] }
}

/**
 * The mean test strength of each arm of the two sides, over the tasks in which every one of them has a run
 * in the test, so that no arm is read on easier tasks than another.
 */
function armMeans(sides, armsOfSides, tasks) {
  const valuesOf = (side, arm, task) => sides[side].filter(entry => entry.arm === arm && entry.task === task).map(({ run }) => run.values[PRIMARY].value)
  const arms = armsOfSides.flatMap((names, side) => names.map(arm => ({ side, arm })))
  const shared = tasks.filter(task => arms.every(({ side, arm }) => valuesOf(side, arm, task).length))
  return {
    tasks: shared.length,
    arms: arms.map(({ side, arm }) => {
      const values = shared.map(task => valuesOf(side, arm, task))
      return { side: side === 0 ? 'spec' : 'plain', arm, runs: values.flat().length, mean: mean(values.map(mean)) }
    })
  }
}

/**
 * Whether every arm of the leading side stands above every arm of the other: `broken` holds each one that
 * does not, with the arms it is not above, and is null when no task has a run of every arm.
 */
function leadOf(difference, { arms }) {
  const side = difference > 0 ? 'spec' : 'plain'
  const [leading, others] = [arms.filter(entry => entry.side === side), arms.filter(entry => entry.side !== side)]
  if (arms.some(entry => entry.mean === null)) return { side, arms: leading.length, broken: null }
  const broken = leading.map(entry => ({ arm: entry.arm, notAbove: others.filter(other => !above(entry.mean, other.mean)).map(other => other.arm) }))
  return { side, arms: leading.length, broken: broken.filter(entry => entry.notAbove.length) }
}

/** The runs in the tests whose record of planted faults is odd and yet stays, each once. */
function oddRecords(entries) {
  const runs = [...new Map(entries.map(entry => [JSON.stringify([entry.phase, entry.id]), entry])).values()].filter(({ run }) => run.faults)
  const named = (list, countsOf) => list.map(({ phase, id, run }) => ({ phase, runId: id, counts: countsOf(run.faults) }))
  return {
    unjudged: named(runs.filter(({ run }) => run.faults.unjudged > 0), faults => [faults.unjudged, faults.planted + faults.unjudged]),
    timedOut: named(runs.filter(({ run }) => run.faults.timeouts * TIMEOUT_SHARE > run.faults.planted), faults => [faults.timeouts, faults.planted])
  }
}

/** The planned runs that the tests leave out, those with the same side, reason and tests on one line. */
function leftOutOf(tests) {
  const each = new Map()
  for (const { key, sides } of tests) {
    for (const { side, phase, id, reason } of sides.flat().filter(entry => entry.reason !== null)) {
      const name = JSON.stringify([side, id, reason])
      if (!each.has(name)) each.set(name, { side, phase, reason, id, tests: [] })
      each.get(name).tests.push(key)
    }
  }
  const bySide = [...each.values()].sort((a, b) => LEFT_OUT_ORDER.indexOf(a.side) - LEFT_OUT_ORDER.indexOf(b.side))
  return [...groupBy(bySide, ({ side, reason, tests: keys }) => JSON.stringify([side, reason, keys])).values()]
    .map(list => ({ side: list[0].side, phase: list[0].phase, reason: list[0].reason, tests: list[0].tests, runs: list.map(entry => entry.id) }))
}
const LEFT_OUT_ORDER = Object.freeze(['spec', 'plain', 'kept'])

export function workflowsComparison({ runs, controlRuns, plainArms, specArms, arms, tasks, repetitions, onceFor = [], keptArms = specArms, phaseId, controlId, specs, review = null, seed = DEFAULT_SEED, samples = WORKFLOWS_SAMPLES }) {
  const ordered = [...tasks].sort(natural)
  const mine = plannedOnly(runs, { tasks, repetitions })
  const theirs = plannedOnly(controlRuns, { tasks, repetitions })
  /** Every planned run of a side in the order of the plan, so the order of the rows moves no sample. */
  const plannedOf = (side, phase, list, names) => {
    const found = new Map(list.map(run => [cellOf(run), run]))
    return ordered.flatMap(task => names.flatMap(arm => Array.from({ length: repetitions }, (_, index) => {
      const cell = { task, arm, rep: index + 1 }
      const run = found.get(cellOf(cell)) ?? null
      return { side, phase, id: run?.id ?? `${task}-${arm}-${cell.rep}`, ...cell, run }
    })))
  }
  const spec = plannedOf('spec', controlId, theirs.planned, specArms)
  const plain = plannedOf('plain', phaseId, mine.planned, plainArms)
  const kept = plannedOf('kept', phaseId, mine.planned, specArms)
  // Reviewers who missed most of the bugs planted for them say little about the faults that are there.
  const missedMost = review !== null && review.planted.found * 2 < review.planted.bugs
  const valueOn = key => ({ run }) => (leftOutReason(run, key) === null ? run.values[key].value : null)

  /** One measure of the main question: the labels are dealt again inside a task, whatever the arm. */
  const mainTest = ({ key, label, better }) => {
    const base = { key, label, better, p: null }
    if (key === 'reviewFaults' && review === null) return { ...base, sides: [], runs: [0, 0], means: [null, null], difference: null, reason: 'not counted yet: there is no frozen list' }
    const { sides, problem } = admitted([spec, plain], [SIDE_NAMES.spec, SIDE_NAMES.plain], key, BY_TASK)
    const strata = strataOf(sides.map(inTest), valueOn(key), BY_TASK.stratumOf)
    const { means, difference } = overStrata(strata)
    const entry = { ...base, sides, runs: sides.map(side => inTest(side).length), means, difference }
    if (problem) return { ...entry, reason: problem }
    if (key === 'reviewFaults' && missedMost) return { ...entry, reason: `the reviewers found ${review.planted.found} of ${review.planted.bugs} planted bugs, fewer than half` }
    const { p, reason, method, arrangements } = stratifiedPermutationTest(strata.map(({ values }) => values), { seed, samples })
    return { ...entry, p, reason, method, arrangements }
  }

  /** The test of the living specs as `specsComparison` made it, unless too many runs are left out of it. */
  const specsTest = () => {
    const { sides, problem } = admitted([kept, spec], [SIDE_NAMES.kept, SIDE_NAMES.withheld], PRIMARY, BY_ARM_AND_TASK)
    const both = specs.strata.filter(stratum => stratum.kept.runs && stratum.withheld.runs)
    return {
      key: SPECS_TEST,
      label: MEASURES[0].label,
      better: MEASURES[0].better,
      sides,
      runs: sides.map(side => inTest(side).length),
      means: ['kept', 'withheld'].map(side => mean(both.map(stratum => stratum[side].mean))),
      difference: specs.difference,
      p: problem ? null : specs.p,
      reason: problem ?? (specs.tested ? null : specs.reason)
    }
  }

  const [first, ...others] = MEASURES
  const { sides, ...primary } = mainTest(first)
  const inPrimary = sides.map(inTest)
  const shown = primary.p !== null && primary.p < SIGNIFICANCE
  const perTask = strataOf([spec, plain], valueOn(PRIMARY), BY_TASK.stratumOf)
  const complete = inPrimary.map(side => side.filter(({ run }) => run.complete === true))
  const completeStrata = strataOf(complete, valueOn(PRIMARY), BY_TASK.stratumOf)
  const completeOnly = {
    met: complete.map((list, side) => [list.length, inPrimary[side].filter(({ run }) => run.complete !== null).length]),
    noResult: inPrimary.map(side => side.filter(({ run }) => run.complete === null).length),
    difference: overStrata(completeStrata).difference,
    p: primary.p === null ? null : stratifiedPermutationTest(completeStrata.map(({ values }) => values), { seed, samples }).p
  }
  const means = armMeans(inPrimary, [specArms, plainArms], ordered)

  const family = [...others.map(mainTest), specsTest()]
  // A test that is not made keeps its place, so the family is one of four before the review and after it.
  const adjusted = holmAdjust(family.map(entry => entry.p ?? 1))
  const secondary = family.map(({ sides: _sides, ...entry }, index) => ({ ...entry, pAdjusted: entry.p === null ? null : adjusted[index], supported: entry.p !== null && adjusted[index] < SIGNIFICANCE }))

  const figures = FIGURES.map(({ key, label, digits, valueOf }) => ({ key, label, digits, ...overStrata(strataOf([spec, plain], ({ run }) => (run && entersBy(run.status) ? valueOf(run) : null), BY_TASK.stratumOf)) }))
  const [specPrice, plainPrice] = figures[0].means
  const ranked = MEASURES.filter(({ key }) => key !== 'reviewFaults' || (review !== null && !missedMost))
  return {
    phase: phaseId,
    control: controlId,
    specArms,
    plainArms,
    keptArms: arms.filter(arm => keptArms.includes(arm)),
    onceFor: arms.filter(arm => onceFor.includes(arm)),
    tasks: ordered,
    repetitions,
    planned: { spec: spec.length, plain: plain.length, kept: kept.length },
    seed,
    samples,
    review: review === null ? null : { sha256: review.sha256, planted: review.planted, missedMost },
    primary: { ...primary, strata: perTask.map(({ key: task, values }) => ({ task, runs: values.map(list => list.length), means: values.map(mean) })), shown },
    odd: oddRecords([...inPrimary, ...family.at(-1).sides.map(inTest)].flat()),
    armMeans: means,
    lead: shown ? leadOf(primary.difference, means) : null,
    completeOnly,
    secondary,
    leftOut: leftOutOf([{ key: PRIMARY, sides }, ...family]),
    outside: [[phaseId, mine.outside], [controlId, theirs.outside]].flatMap(([phase, list]) => list.map(run => ({ phase, runId: run.id }))),
    specsDescribed: others.map(({ key, label, better }) => ({ key, label, better, ...overStrata(strataOf([kept, spec], valueOn(key), BY_ARM_AND_TASK.stratumOf)) })),
    figures,
    priceRatio: Number.isFinite(specPrice) && plainPrice > 0 ? specPrice / plainPrice : null,
    ranks: { measures: ranked, ...ranksOver({ runs: mine.planned, arms, tasks: ordered, measures: ranked }) },
    betterOfTwo: plainArms.includes(REPEATED_ARM) && repetitions === 2 ? betterOfTwo({ plain, spec, tasks: ordered }) : null
  }
}

// --- the text ------------------------------------------------------------------------------------------

const listed = names => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)
const code = names => listed(names.map(name => `\`${name}\``))
const figure = (value, digits = 3) => (Number.isFinite(value) ? value.toFixed(digits) : '–')
function signed(value) {
  if (!Number.isFinite(value)) return '–'
  const text = value.toFixed(3)
  return Number(text) === 0 ? '0.000' : `${value > 0 ? '+' : ''}${text}`
}
const fmtP = value => (value === null ? '–' : String(Number(value.toPrecision(4))))
const whole = value => value.toLocaleString('en-US')
const of = ([hits, total]) => `${hits} of ${total}`
const usd = value => (Number.isFinite(value) ? `$${value.toFixed(2)}` : 'an unobserved price')
const NUMBERS = Object.freeze(['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'])
const counted = (count, noun) => `${NUMBERS[count] ?? count} ${noun}${count === 1 ? '' : 's'}`
const runOfPhase = ({ phase, runId }) => `\`${runId}\` of \`${phase}\``
const points = difference => `${(100 * Math.abs(difference)).toFixed(1)} points`

const howText = ({ method, arrangements }, { samples, seed }) => (method === 'exact'
  ? `every one of the ${whole(arrangements)} arrangements counted`
  : `from ${whole(samples)} samples of ${whole(arrangements)} arrangements with seed ${seed}`)

/** What the arms of a side are called when all of them share a lead. */
const WAYS = Object.freeze({
  spec: { side: SIDE_NAMES.spec, arms: 'the spec workflows', kind: 'spec workflows', verb: 'leave' },
  plain: { side: SIDE_NAMES.plain, arms: 'plain prompting', kind: 'plain prompting', verb: 'leaves' }
})

/** What a lead says: that of a way of working when all its arms share it, else that of the pooled runs alone. */
function leadText({ primary, lead, armMeans: means, tasks }) {
  const [ahead, behind] = lead.side === 'spec' ? [WAYS.spec, WAYS.plain] : [WAYS.plain, WAYS.spec]
  const size = `${points(primary.difference)} more of the planted faults`
  // Whether the arms share the lead is read where every arm has a run, which may be fewer tasks.
  const over = means.tasks < tasks.length ? ` That every arm of the side shares the lead is read on ${means.tasks} of the ${tasks.length} tasks only, those in which each arm has a run in the test.` : ''
  if (lead.broken?.length === 0) return `${ahead.arms} ${ahead.verb} the stronger tests on these tasks. The tests of ${ahead.arms} notice ${size} than those of ${behind.arms}.${over}`
  const pooled = `the tests of the ${ahead.side}, its arms taken together, notice ${size} than those of the ${behind.side} on these tasks.`
  const general = `So this is no lead of ${ahead.kind} over ${behind.kind} in general.`
  if (lead.broken === null) return `${pooled} Whether each arm of that side leads cannot be told, because no task has a run of every arm in the test. ${general}`
  const which = listed(lead.broken.map(({ arm, notAbove }) => `\`${arm}\` is not above ${code(notAbove)}`))
  const all = lead.arms === 1 ? 'does not hold against each arm of the other side' : `is not shared by ${lead.arms === 2 ? 'both' : `all ${NUMBERS[lead.arms] ?? lead.arms}`} arms of its side`
  return `${pooled} The lead ${all}: ${which}. ${general}`
}

/** How the primary test is read, in the words fixed before the first run. */
function readingText(comparison) {
  const { primary, priceRatio, planned } = comparison
  if (primary.p === null) return `**Reading:** none, because the primary test is not made: ${primary.reason}. The main question stays open.`
  const close = 'No secondary test changes this reading.'
  const price = priceRatio === null ? 'The ratio of the two prices is unobserved.' : `A run of the spec side costs ${priceRatio.toFixed(2)} times as much as a run of the plain side.`
  if (primary.shown) return `**Reading:** ${leadText(comparison)} ${price} ${close}`
  const power = planned.spec === POWER.runs && planned.plain === POWER.runs
    ? ` With ${POWER.runs} runs a side it would show a true difference of ${listed(POWER.shown.map(([size, times]) => `${size} points ${times} times in 100`))}. These figures are simulated, for a scatter of ${POWER.scatter} between the runs of one task.`
    : ''
  return `**Reading:** no difference in test strength that this design could show, and that is no proof that the two are equal.${power} ${close}`
}

function primaryText(comparison) {
  const { primary, tasks } = comparison
  const both = primary.strata.filter(({ runs }) => runs.every(count => count > 0)).length
  if (both === 0) return 'No task has a value on both sides, so there is no difference to give. The test is not made.'
  return `Spec side minus plain side, every task weighing alike${both < tasks.length ? `, over the ${both} of ${tasks.length} tasks with a value on both sides` : ''}: ${signed(primary.difference)}. ${primary.p === null ? 'The test is not made.' : `Two-sided p = ${fmtP(primary.p)}, ${howText(primary, comparison)}.`}`
}

/** How many runs of the primary test met every behaviour, and the comparison over those alone. */
function completeText({ completeOnly: { met, noResult, difference, p } }) {
  const without = [SIDE_NAMES.spec, SIDE_NAMES.plain].flatMap((side, index) => (noResult[index] ? [`${counted(noResult[index], 'run')} of the ${side}`] : []))
  const none = without.length ? ` Without a hidden result, and so in neither count: ${listed(without)}.` : ''
  const all = met.every(([hits, total]) => hits === total) && !without.length
  const alone = all || difference === null
    ? ''
    : ` Over the runs that met every one alone, as description, the difference is ${signed(difference)}${p === null ? '' : ` (p = ${fmtP(p)}, which is none of the five tests)`}.`
  return `Runs in this comparison that met every behaviour: ${of(met[0])} on the spec side, ${of(met[1])} on the plain side. A run that missed one is not left out.${none}${alone}`
}

/** The runs in the tests whose record is odd and stays: one line for each kind, or none. */
function oddLines({ odd: { unjudged, timedOut } }) {
  const each = list => list.map(entry => `${runOfPhase(entry)} (${of(entry.counts)})`).join(', ')
  return [
    ...(unjudged.length ? [`Runs in the tests with faults that could not be judged, which their score leaves out: ${each(unjudged)}.`] : []),
    ...(timedOut.length ? [`Runs in the tests with more than one fault in twenty decided by the time limit, which counts as noticed: ${each(timedOut)}.`] : [])
  ]
}

function reviewText({ review }) {
  if (review === null) return 'The faults found in review are not counted yet.'
  const { sha256, planted } = review
  return `The faults found in review are read from a frozen list: \`faults.json\` with the SHA-256 \`${sha256.list}\` and \`key.json\` with the SHA-256 \`${sha256.key}\`. The reviewers found ${planted.found} of ${planted.bugs} planted bugs.`
}

/** What a secondary test shows after the correction, with the side it favours. */
function verdictOf({ key, p, supported, difference, better }) {
  if (p === null) return 'not made'
  if (!supported) return 'not supported'
  const sides = key === SPECS_TEST ? ['better with the specs', 'better without them'] : ['spec side better', 'plain side better']
  return `supported: ${sides[favoured(difference, better)]}`
}

function appendRanks(lines, label, { ranks, tasks, onceFor, keptArms, repetitions, review }, table) {
  const { measures, perTask, arms } = ranks
  const missing = MEASURES.filter(({ key }) => !measures.some(measure => measure.key === key))
  const uncounted = missing.length ? ` The arms are ranked on ${measures.length} measures: ${listed(missing.map(({ label: name }) => name))} are ${review === null ? 'not counted yet' : 'left out, because the reviewers found fewer than half of the planted bugs'}.` : ''
  const once = onceFor.length ? ` ${code(onceFor)} ran each task once: ${onceFor.length === 1 ? 'it is' : 'they are'} ranked and never tested.` : ''
  lines.push(`Every arm of this phase is ranked inside each task on each measure, 1 for the best, and arms that tie share the mean of their places. Here ${keptArms.length ? `${code(keptArms)} kept the living specs and the other arms started without them` : 'every arm started without the living specs'}.${uncounted}${once}`, '')
  /** A mean rank, and over how many it is taken when that is not all of them. */
  const rankCell = (rank, over, all, what) => (rank === null ? '–' : `${rank.toFixed(2)}${over < all ? ` (${over} of ${all} ${what})` : ''}`)
  const sorted = [...arms].sort((a, b) => (a.overall ?? Number.MAX_VALUE) - (b.overall ?? Number.MAX_VALUE))
  table(lines, 'Mean rank of each arm (described, not tested)', label, ['Arm', 'runs a task', ...measures.map(measure => measure.label), 'all measures'],
    sorted.map(entry => [entry.arm, onceFor.includes(entry.arm) ? 1 : repetitions, ...measures.map(({ key }) => rankCell(entry.byMeasure[key].rank, entry.byMeasure[key].tasks, tasks.length, 'tasks')), rankCell(entry.overall, entry.measures, measures.length, 'measures')]))
  table(lines, 'Mean of each arm in each task, with its rank (described, not tested)', label, ['Task', 'Measure', 'better', ...arms.map(entry => entry.arm)],
    perTask.map(({ task, key, cells }) => {
      const measure = MEASURES.find(entry => entry.key === key)
      return [task, measure.label, measure.better, ...cells.map(cell => (cell.rank === null ? '–' : `${cell.mean.toFixed(3)} (${cell.rank})`))]
    }))
}

function limitsOf({ tasks, onceFor, repetitions, specArms, plainArms }) {
  const one = onceFor.length === 1
  const sides = specArms.length === plainArms.length ? `A side is ${counted(specArms.length, 'arm')}` : `The spec side is ${counted(specArms.length, 'arm')} and the plain side ${counted(plainArms.length, 'arm')}`
  return [
    `The result speaks for ${tasks.length === 1 ? 'the task' : 'the tasks'} ${listed(tasks)}, for the target ${tasks.length === 1 ? 'it comes' : 'they come'} from and for the model of this phase, and for no others.`,
    'The plan of this phase says after which results its measures and tasks were chosen, which tasks the arms had run before, and names further limits.',
    `${sides}, and both questions use the same runs of the control.`,
    'Test strength measures the tests that an answer brings, not its production code. The three secondary tests of the main question cover that code, and each of their measures may be flat on a task.',
    'The reviewers of the answers and their judge are the model that wrote the answers. A fault counts only when a test shows it.',
    `Each arm in the tests has ${repetitions === 1 ? 'one run' : `${repetitions} runs`} of a task.${onceFor.length ? ` ${code(onceFor)} ${one ? 'has' : 'have'} one, and ${one ? 'is' : 'are'} in no test.` : ''}`,
    'The control ran before this phase, so both questions compare runs that were made at different times. The section of the living specs has the dates.',
    'How well each answer takes a next change is not measured.'
  ]
}

export function appendWorkflows(lines, label, comparison, table, equalLabel = null) {
  if (!comparison) return
  const { specArms, plainArms, control, primary, armMeans: means, secondary, leftOut, outside, specsDescribed, figures, priceRatio, betterOfTwo: two, planned, tasks, samples, seed } = comparison
  lines.push(`## ${WORKFLOWS_SECTION}`, '')
  lines.push(`The main question is whether a spec workflow leaves better code than plain prompting when nobody is given the target's living specs. The spec side is every run of ${code(specArms)} in the control, \`${control}\`, where they start without the living specs. The plain side is every run of ${code(plainArms)} in this phase, where they start without them too. So the inputs of this question are equal, although other tables of this report carry the label \`unequal inputs\`. The second question is whether the living specs add anything: ${code(specArms)} with the specs kept, in this phase, against the same arms in the control.`, '')
  lines.push(`Five tests answer them: one primary test, and four secondary ones that are corrected together. The labels of the two sides are dealt again inside each task, and for the living specs inside each arm and task, so a difference between two tasks cannot make a result. A test counts every arrangement when there are at most ${whole(STRATIFIED_EXACT_LIMIT)}, and otherwise takes ${whole(samples)} samples with seed ${seed}.`, '')

  table(lines, `Primary test: test strength, the share of planted faults that a run's own tests notice`, equalLabel, ['Task', 'spec side', 'runs', 'plain side', 'runs', 'difference'],
    primary.strata.map(({ task, runs, means }) => [task, figure(means[0]), runs[0], figure(means[1]), runs[1], signed(means.includes(null) ? null : means[0] - means[1])]))
  for (const paragraph of [...oddLines(comparison), primaryText(comparison), readingText(comparison)]) lines.push(paragraph, '')
  table(lines, 'Mean test strength of each arm of the two sides, every task weighing alike (described, not tested)', equalLabel, ['Arm', 'Side', 'runs', 'test strength'],
    means.arms.map(entry => [entry.arm, SIDE_NAMES[entry.side], entry.runs, figure(entry.mean)]))
  if (means.tasks === 0) lines.push('No task has a run of each of these arms in the test, so no mean is given.', '')
  else if (means.tasks < tasks.length) lines.push(`These means are over the ${means.tasks} of ${tasks.length} tasks in which each of these arms has a run in the test.`, '')
  lines.push(completeText(comparison), '')

  table(lines, 'Secondary tests, one Holm family of four', equalLabel, ['Test', 'better', 'runs', 'first side', 'second side', 'difference', 'p', 'Holm p', `at ${SIGNIFICANCE}`, 'note'],
    secondary.map(entry => [`${entry.label}, ${entry.key === SPECS_TEST ? 'living specs kept against withheld' : 'spec side against plain side'}`, entry.better, entry.runs.join(' and '), figure(entry.means[0]), figure(entry.means[1]), signed(entry.difference), fmtP(entry.p), fmtP(entry.pAdjusted), verdictOf(entry), entry.reason ?? '']))
  lines.push(`The first side is the one that a test names first, and a difference is the first side minus the second. Every task weighs alike, and in the last test every arm and task. A test that is not made keeps its place in the family as if its p-value were 1. ${reviewText(comparison)}`, '')

  if (leftOut.length) {
    table(lines, 'Planned runs left out of a test', equalLabel, ['Left out of', 'Side', 'Phase', 'Reason', 'Runs'],
      leftOut.map(entry => [entry.tests.map(key => TEST_LABELS[key]).join(', '), SIDE_NAMES[entry.side], entry.phase, entry.reason, entry.runs.join(', ')]))
  } else lines.push(`No planned run is left out of a test: ${planned.spec} on the spec side, ${planned.plain} on the plain side and ${planned.kept} with the specs kept.`, '')
  if (outside.length) lines.push(`Not planned, and so in no figure of this section: ${outside.map(runOfPhase).join(', ')}.`, '')

  lines.push('What follows in this section is description. None of it is tested, and it gives no verdict.', '')
  table(lines, 'Living specs kept against withheld on the other measures (described, not tested)', label, ['Measure', 'better', 'runs', 'kept', 'withheld', 'kept minus withheld'],
    specsDescribed.map(entry => [entry.label, entry.better, entry.runs.join(' and '), figure(entry.means[0]), figure(entry.means[1]), signed(entry.difference)]))
  table(lines, 'Price, time and size of a run, mean over the tasks (described, not tested)', equalLabel, ['Figure', 'runs', 'spec side', 'plain side'],
    figures.map(entry => [entry.label, entry.runs.join(' and '), figure(entry.means[0], entry.digits), figure(entry.means[1], entry.digits)]))
  if (priceRatio !== null) lines.push(`The price of a run of the spec side is ${priceRatio.toFixed(2)} times that of a run of the plain side.`, '')
  if (two) {
    const over = two.tasks < tasks.length ? `, over the ${two.tasks} of ${tasks.length} tasks where both runs have a value` : ''
    lines.push(`The better of the two runs of \`${two.arm}\` on a task has a mean test strength of ${figure(two.strength[0])}, and the spec side has ${figure(two.strength[1])}${over}. Two runs of \`${two.arm}\` cost ${usd(two.cost[0])}, and one run of the spec side ${usd(two.cost[1])}. The better run is picked by the measure itself, which flatters it.`, '')
  }
  appendRanks(lines, label, comparison, table)

  lines.push('Limits:', ...limitsOf(comparison).map(limit => `- ${limit}`), '')
}

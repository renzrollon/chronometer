// Statistics for the report (spec: eval-report; design D16, D25, D32).
//
//   mulberry32(seed)                       -> () => float in [0, 1)
//   bootstrapCI(values, { seed, resamples = 10000, level = 0.95, statistic = 'mean' })
//                                          -> { estimate, lo, hi, n, resamples, level, seed, statistic }
//   median(values)                         -> number | null
//   passAt1(runs)                          -> { value, n, unobserved }
//   passPowK(runs, k)                      -> { k, value, tasksCounted, tasksLeftOut }
//   pairedTaskMeans(armRuns, baseRuns, valueOf)
//                                          -> { tasks, taskMeans, perTask, pairs, droppedPairs }
//   signFlipTest(taskMeans, { seed, exactLimit = 20, samples = 10000 })
//                                          -> { tested, n, method, p, minP, underpowered, mean, seed?, samples? }
//                                             or { tested: false, n, reason }
//   stratifiedPermutationTest(strata, { seed, samples = 10000 })   strata: [[mine, theirs]] of numbers
//                                          -> { tested, reason, meanDiff, p, minP, arrangements, method, seed?, samples? }
//   holmAdjust(pValues)                    -> adjusted p-values in the input order
//
// Only scored runs enter any figure here. Which statuses are scored comes from RUN_STATUS in
// lib/ledger.mjs (isScored); nothing in this file restates the status vocabulary.

import { isScored } from './ledger.mjs'

/** The fixed default seed for the report flag. bin/report.mjs prints whichever seed it used. */
export const DEFAULT_SEED = 20261022

export const BOOTSTRAP_RESAMPLES = 10000
export const BOOTSTRAP_LEVEL = 0.95
export const SIGN_FLIP_EXACT_LIMIT = 20
export const SIGN_FLIP_SAMPLES = 10000
export const MIN_TASKS = 3
export const NOT_TESTED_REASON = 'not tested: fewer than 3 tasks'
/** A test whose smallest attainable p is at least this is labelled underpowered (D32). */
export const SIGNIFICANCE = 0.05

function assertSeed(seed) {
  if (!Number.isSafeInteger(seed)) throw new Error(`a seed must be a safe integer, got ${JSON.stringify(seed)}`)
}

function assertFiniteNumbers(values, what) {
  if (!Array.isArray(values)) throw new Error(`${what} must be an array of numbers`)
  values.forEach((value, index) => {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(`${what}[${index}] is not a finite number: ${JSON.stringify(value)}`)
    }
  })
}

/**
 * The canonical mulberry32 generator. The state is kept as an int32, which gives the same stream
 * as the textbook version (every operation there coerces to int32) without its float state
 * drifting past 2^53 on long runs.
 */
export function mulberry32(seed) {
  assertSeed(seed)
  let a = seed | 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function sum(values) {
  let total = 0
  for (const value of values) total += value
  return total
}

function mean(values) {
  return sum(values) / values.length
}

/** The middle value, or the mean of the two middle values. Null for an empty list. */
export function median(values) {
  assertFiniteNumbers(values, 'median values')
  if (values.length === 0) return null
  const sorted = [...values].sort((x, y) => x - y)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

const STATISTICS = { mean, median: values => median(values) }

// Linear interpolation between order statistics (Hyndman and Fan type 7).
function quantile(sorted, q) {
  const h = (sorted.length - 1) * q
  const low = Math.floor(h)
  const high = Math.ceil(h)
  if (low === high) return sorted[low]
  return sorted[low] + (h - low) * (sorted[high] - sorted[low])
}

/**
 * Percentile bootstrap interval of the mean (or the median), from a seeded generator so the same
 * values and seed always give the same interval. An empty sample has no estimate and no interval.
 */
export function bootstrapCI(values, { seed = DEFAULT_SEED, resamples = BOOTSTRAP_RESAMPLES, level = BOOTSTRAP_LEVEL, statistic = 'mean' } = {}) {
  assertFiniteNumbers(values, 'bootstrap values')
  assertSeed(seed)
  if (!Number.isInteger(resamples) || resamples < 1) throw new Error(`resamples must be a positive integer, got ${resamples}`)
  if (!(level > 0 && level < 1)) throw new Error(`level must be between 0 and 1, got ${level}`)
  const stat = STATISTICS[statistic]
  if (!stat) throw new Error(`unknown bootstrap statistic ${JSON.stringify(statistic)}; use ${Object.keys(STATISTICS).join(' or ')}`)
  const n = values.length
  const echo = { n, resamples, level, seed, statistic }
  if (n === 0) return { estimate: null, lo: null, hi: null, ...echo }

  const random = mulberry32(seed)
  const draws = new Float64Array(resamples)
  const sample = new Array(n)
  for (let r = 0; r < resamples; r += 1) {
    for (let i = 0; i < n; i += 1) sample[i] = values[Math.floor(random() * n)]
    draws[r] = stat(sample)
  }
  draws.sort()
  const tail = (1 - level) / 2
  return { estimate: stat(values), lo: quantile(draws, tail), hi: quantile(draws, 1 - tail), ...echo }
}

/**
 * pass@1: the mean of scored runs' all-or-nothing hidden results. A scored run whose hidden result
 * is not a boolean (an unobserved grade) is counted apart, never as a failure. Null when no
 * scored run has a result, never zero.
 */
export function passAt1(runs) {
  const scored = runs.filter(run => isScored(run.status))
  const observed = scored.filter(run => typeof run.pass === 'boolean')
  const passed = observed.filter(run => run.pass).length
  return {
    value: observed.length ? passed / observed.length : null,
    n: observed.length,
    unobserved: scored.length - observed.length
  }
}

function choose(n, k) {
  let result = 1
  for (let i = 1; i <= k; i += 1) result = (result * (n - k + i)) / i
  return result
}

/**
 * pass^k, once per arm: over the tasks with at least k scored runs, the fraction in which all k
 * passed every hidden test. A task with exactly k scored runs contributes 1 or 0; one with more
 * contributes C(passes, k) / C(runs, k), the chance that k of its runs drawn without replacement
 * all pass. Tasks with fewer than k scored runs are left out and counted.
 */
export function passPowK(runs, k) {
  if (!Number.isInteger(k) || k < 1) throw new Error(`k must be a positive integer, got ${k}`)
  const byTask = new Map()
  for (const run of runs) {
    if (!byTask.has(run.task)) byTask.set(run.task, [])
    if (isScored(run.status) && typeof run.pass === 'boolean') byTask.get(run.task).push(run.pass)
  }
  let counted = 0
  let leftOut = 0
  let total = 0
  for (const results of byTask.values()) {
    if (results.length < k) {
      leftOut += 1
      continue
    }
    counted += 1
    total += choose(results.filter(Boolean).length, k) / choose(results.length, k)
  }
  return { k, value: counted ? total / counted : null, tasksCounted: counted, tasksLeftOut: leftOut }
}

const naturalOrder = new Intl.Collator('en', { numeric: true }).compare

/**
 * Pair an arm's runs with the baseline arm's by task and repetition, both sides scored, and
 * average each task's paired differences (arm minus baseline). `valueOf(run)` returns the metric
 * or null when it is unobserved; a pair with null on either side is dropped and counted. Tasks are
 * returned in natural order, so the result does not depend on the ledger's row order.
 */
export function pairedTaskMeans(armRuns, baseRuns, valueOf) {
  const key = run => `${run.task}\u0000${run.rep}`
  const base = new Map()
  for (const run of baseRuns) if (isScored(run.status)) base.set(key(run), run)
  const diffs = new Map()
  let pairs = 0
  let droppedPairs = 0
  for (const run of armRuns) {
    if (!isScored(run.status)) continue
    const other = base.get(key(run))
    if (!other) continue
    const mine = valueOf(run)
    const theirs = valueOf(other)
    if (!Number.isFinite(mine) || !Number.isFinite(theirs)) {
      droppedPairs += 1
      continue
    }
    pairs += 1
    if (!diffs.has(run.task)) diffs.set(run.task, [])
    diffs.get(run.task).push(mine - theirs)
  }
  const perTask = [...diffs.keys()]
    .sort(naturalOrder)
    .map(task => ({ task, pairs: diffs.get(task).length, mean: mean(diffs.get(task)) }))
  return { tasks: perTask.length, taskMeans: perTask.map(entry => entry.mean), perTask, pairs, droppedPairs }
}

/**
 * Whether two arms differ on these very tasks by more than the luck of the run. Inside each task the
 * runs of both arms are pooled and their arm labels are dealt again, as often as `samples` says; the
 * statistic is the mean over tasks of the difference of the two means, two-sided. It needs repetitions:
 * with one run a side a task can only change its sign, which is what `signFlipTest` counts.
 *
 * It says nothing about other tasks. The sign-flip test over task means does, and needs many tasks.
 */
export function withinTaskPermutationTest(armRuns, baseRuns, valueOf, { seed = DEFAULT_SEED, samples = 10_000 } = {}) {
  const byTask = new Map()
  for (const [side, runs] of [[0, armRuns], [1, baseRuns]]) {
    for (const run of runs) {
      const value = isScored(run.status) ? valueOf(run) : null
      if (!Number.isFinite(value)) continue
      if (!byTask.has(run.task)) byTask.set(run.task, [[], []])
      byTask.get(run.task)[side].push(value)
    }
  }
  const strata = [...byTask.keys()].sort(naturalOrder).map(task => byTask.get(task)).filter(([mine, theirs]) => mine.length && theirs.length)
  const count = side => strata.reduce((sum, stratum) => sum + stratum[side].length, 0)
  const result = { tasks: strata.length, runs: [count(0), count(1)], meanDiff: null, p: null, tested: false, reason: null }
  if (strata.length === 0) return { ...result, reason: 'no task has a value on both sides' }
  const statistic = parts => mean(parts.map(([mine, theirs]) => mean(mine) - mean(theirs)))
  result.meanDiff = statistic(strata)
  if (!strata.some(([mine, theirs]) => mine.length > 1 && theirs.length > 1)) return { ...result, reason: 'no task has two runs on each side' }
  const next = mulberry32(seed)
  const pooled = strata.map(([mine, theirs]) => ({ size: mine.length, values: [...mine, ...theirs] }))
  const reach = Math.abs(result.meanDiff) - 1e-9
  let hits = 0
  for (let i = 0; i < samples; i += 1) {
    const dealt = pooled.map(({ size, values }) => {
      // The first `size` places of a Fisher-Yates shuffle.
      for (let k = 0; k < size; k += 1) {
        const j = k + Math.floor(next() * (values.length - k))
        ;[values[k], values[j]] = [values[j], values[k]]
      }
      return [values.slice(0, size), values.slice(size)]
    })
    if (Math.abs(statistic(dealt)) >= reach) hits += 1
  }
  return { ...result, tested: true, p: (hits + 1) / (samples + 1), samples }
}

/** Up to this many arrangements `stratifiedPermutationTest` counts every one. */
export const STRATIFIED_EXACT_LIMIT = 100_000

/** Every difference of the two means that dealing the labels again gives, one for each way to deal them. */
function dealtDifferences(mine, theirs) {
  const values = [...mine, ...theirs]
  const total = sum(values)
  const out = []
  const pick = (from, left, taken) => {
    if (left === 0) return out.push(taken / mine.length - (total - taken) / theirs.length)
    for (let i = from; i <= values.length - left; i += 1) pick(i + 1, left - 1, taken + values[i])
  }
  pick(0, mine.length, 0)
  return out
}

/**
 * A two-sided permutation test over strata the caller names. The labels are dealt again inside each
 * stratum, and the statistic is the mean over strata of the difference of the two means. With at most
 * `STRATIFIED_EXACT_LIMIT` arrangements every one is counted; above that they are sampled from a seeded
 * generator. A stratum with a side empty says nothing and is left out. `minP` follows from the sizes:
 * when every stratum is balanced each arrangement has its mirror, so the smallest p is that of two.
 */
export function stratifiedPermutationTest(strata, { seed = DEFAULT_SEED, samples = 10_000 } = {}) {
  strata.forEach(([mine, theirs], index) => {
    assertFiniteNumbers(mine, `stratum ${index} first side`)
    assertFiniteNumbers(theirs, `stratum ${index} second side`)
  })
  const used = strata.filter(([mine, theirs]) => mine.length && theirs.length)
  if (used.length === 0) return { tested: false, reason: 'no stratum has a value on both sides', meanDiff: null, p: null, minP: null, arrangements: null, method: null }
  const meanDiff = mean(used.map(([mine, theirs]) => mean(mine) - mean(theirs)))
  const arrangements = used.reduce((product, [mine, theirs]) => product * Math.round(choose(mine.length + theirs.length, mine.length)), 1)
  const minP = Math.min(1, (used.every(([mine, theirs]) => mine.length === theirs.length) ? 2 : 1) / arrangements)
  const common = { tested: true, reason: null, meanDiff, minP, arrangements }
  // A sum within this of the observed one is as extreme, so the last bit never turns a tie into a miss.
  const reach = Math.abs(meanDiff) * used.length - 1e-9

  if (arrangements <= STRATIFIED_EXACT_LIMIT) {
    let sums = [0]
    for (const [mine, theirs] of used) {
      const differences = dealtDifferences(mine, theirs)
      sums = sums.flatMap(before => differences.map(difference => before + difference))
    }
    return { ...common, method: 'exact', p: sums.filter(value => Math.abs(value) >= reach).length / sums.length }
  }

  const next = mulberry32(seed)
  const pooled = used.map(([mine, theirs]) => ({ size: mine.length, values: [...mine, ...theirs] }))
  let hits = 0
  for (let i = 0; i < samples; i += 1) {
    let total = 0
    for (const { size, values } of pooled) {
      // The first `size` places of a Fisher-Yates shuffle.
      for (let k = 0; k < size; k += 1) {
        const j = k + Math.floor(next() * (values.length - k))
        ;[values[k], values[j]] = [values[j], values[k]]
      }
      total += mean(values.slice(0, size)) - mean(values.slice(size))
    }
    if (Math.abs(total) >= reach) hits += 1
  }
  return { ...common, method: 'sampled', p: (hits + 1) / (samples + 1), seed, samples }
}

// Assignments whose |sum| is within this of the observed one count as at least as extreme, so a
// rounding difference in the last bit never turns a tie into a miss.
function tolerance(values) {
  let scale = 0
  for (const value of values) scale += Math.abs(value)
  return scale * 1e-9
}

// The first value's sign is held fixed: the null distribution is symmetric, so each assignment
// and its mirror have the same |sum|, and half the enumeration gives the same p.
function exactSignFlip(values, threshold) {
  const n = values.length
  const half = 2 ** (n - 1)
  let extreme = 0
  for (let mask = 0; mask < half; mask += 1) {
    let total = values[0]
    for (let i = 1; i < n; i += 1) total += (mask >> (i - 1)) & 1 ? -values[i] : values[i]
    if (Math.abs(total) >= threshold) extreme += 1
  }
  return extreme / half
}

// (count + 1) / (samples + 1): the observed assignment is one of the possible draws, so a Monte
// Carlo p is never zero.
function monteCarloSignFlip(values, threshold, seed, samples) {
  const random = mulberry32(seed)
  let extreme = 0
  for (let s = 0; s < samples; s += 1) {
    let total = 0
    for (const value of values) total += random() < 0.5 ? -value : value
    if (Math.abs(total) >= threshold) extreme += 1
  }
  return (extreme + 1) / (samples + 1)
}

/**
 * Two-sided paired sign-flip test on per-task mean differences, flipping each task as one unit.
 * Exact enumeration up to `exactLimit` tasks, seeded Monte Carlo above it. Every result carries
 * its minimum attainable p, 2 / 2^n, and is labelled underpowered when that floor is at least
 * 0.05. Under three tasks the comparison is not tested.
 */
export function signFlipTest(taskMeans, { seed = DEFAULT_SEED, exactLimit = SIGN_FLIP_EXACT_LIMIT, samples = SIGN_FLIP_SAMPLES } = {}) {
  assertFiniteNumbers(taskMeans, 'task means')
  const n = taskMeans.length
  if (n < MIN_TASKS) return { tested: false, n, reason: NOT_TESTED_REASON }
  if (!Number.isInteger(exactLimit) || exactLimit < 1) throw new Error(`exactLimit must be a positive integer, got ${exactLimit}`)
  if (exactLimit > 30) throw new Error(`exactLimit ${exactLimit} is too large to enumerate; use at most 30`)
  if (!Number.isInteger(samples) || samples < 1) throw new Error(`samples must be a positive integer, got ${samples}`)

  let observed = taskMeans[0]
  for (let i = 1; i < n; i += 1) observed += taskMeans[i]
  const threshold = Math.abs(observed) - tolerance(taskMeans)
  const minP = Math.min(1, 2 / 2 ** n)
  const common = { tested: true, n, minP, underpowered: minP >= SIGNIFICANCE, mean: observed / n }
  if (n <= exactLimit) return { ...common, method: 'exact', p: exactSignFlip(taskMeans, threshold) }
  assertSeed(seed)
  return { ...common, method: 'monte-carlo', p: monteCarloSignFlip(taskMeans, threshold, seed, samples), seed, samples }
}

/**
 * Holm step-down adjustment, returned in the input order. A null entry (a comparison that was not
 * tested) stays null and is not part of the family.
 */
export function holmAdjust(pValues) {
  if (!Array.isArray(pValues)) throw new Error('holmAdjust takes an array of p-values')
  const family = []
  pValues.forEach((p, index) => {
    if (p === null) return
    if (typeof p !== 'number' || !(p >= 0 && p <= 1)) throw new Error(`p-value ${index} is not in [0, 1]: ${JSON.stringify(p)}`)
    family.push({ p, index })
  })
  family.sort((x, y) => x.p - y.p || x.index - y.index)
  const adjusted = pValues.map(p => (p === null ? null : undefined))
  let running = 0
  family.forEach(({ p, index }, rank) => {
    running = Math.max(running, Math.min(1, (family.length - rank) * p))
    adjusted[index] = running
  })
  return adjusted
}

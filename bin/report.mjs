#!/usr/bin/env node
// The report (spec: eval-report; design D16, D20, D25, D32).
//
//   node bin/report.mjs <phase-id | phases/<id>.json> [--seed N] [--partial] [--ledger FILE]
//                       [--runs-dir DIR] [--labels FILE] [--out DIR] [--stdout]
//
//   renderReport({ rows, phase, seed, judged }) -> { markdown, svg: { [task]: string }, data }
//
// `rows` are ledger rows of one phase (results/runs.jsonl). `phase` is `{ id, repetitions?,
// partial?: { completed, planned }, smoke? }`: `phase-0` is a smoke run, and `partial` is set when
// the phase hit its ceiling. `judged` is optional:
//
//   { absolute: { [runId]: { scores, verdict } },           bin/judge.mjs judge.json, status ok
//     pairs: [ { dimension, task, rep, runs: [x, y], winner } ],   winner A is the run listed first
//     labels?: [...], calibration?: calibrate() result,     labels default to none
//     excluded?: [ { id, reason } ], cost?: { usd, unobservedCalls } }
//
// Ledger row fields read: runId, task, arm, rep, status, reason, hidden { passed, total, pass },
// cost { usd } | { unobserved }, wallMs, tokens { input, output, cacheRead, cacheCreation5m,
// cacheCreation1h }, gateHits, repeats, outOfScopeLines, artifactBytes, toolCalls { tool: n },
// subagents, permissionDenials, criteria { id: 'pass' | 'fail' | 'unobserved' | 'n/a' }, static
// [ { tool, version, base, head, delta } ]. A field that is absent is unobserved: it is left out of
// the medians, never read as zero.
//
// Only `ok` runs are scored (RUN_STATUS via lib/ledger.mjs). Capped, stalled, harness-failure and
// contaminated runs are counted on every row; a capped or stalled run's hidden pass fraction is
// shown beside the counts and is never a trial. The output is a pure function of the rows and the
// seed: given the same ledger and seed it is byte-identical.
//
// Importing this module runs nothing.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { ARM_NAMES } from '../lib/catalog.mjs'
import { calibrate, CALIBRATED, readLabels } from '../lib/judge-prep.mjs'
import { isScored, readRows } from '../lib/ledger.mjs'
import { DEFAULT_SEED, bootstrapCI, holmAdjust, median, passAt1, passPowK, pairedTaskMeans, signFlipTest } from '../lib/stats.mjs'
import { scatterSvg } from '../lib/svg.mjs'
import { DIMENSIONS } from '../judge/rubric.mjs'
import { judgeCostOf, readJudgeFile, runDirOf, runIdOf } from './judge.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

export const BASELINE_ARM = 'vibe'
export const STATUSES = Object.freeze(['capped', 'stalled', 'harness_failure', 'contaminated'])
export const TOKEN_CLASSES = Object.freeze([
  ['input', 'input'],
  ['output', 'output'],
  ['cacheRead', 'cache read'],
  ['cacheCreation5m', 'cache create 5m'],
  ['cacheCreation1h', 'cache create 1h']
])
export const CONFOUNDS = Object.freeze([
  'The kettle snapshot keeps the living `openspec/specs/`, which favours arms built on OpenSpec.',
  "The `interlock` arm measures Interlock's secondary `claude -p` host (`interlock-run --host claude`), not `/interlock:ship`."
])
const NOT_PER_RUN_CRITERIA = new Set(['autonomy', 'workflow-complete'])

// --- small helpers --------------------------------------------------------------

const naturalOrder = new Intl.Collator('en', { numeric: true }).compare
const finite = value => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const mean = values => (values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null)

function fmt(value, digits = 2) {
  const v = finite(value)
  return v === null ? '–' : v.toFixed(digits)
}

function fmtSigned(value, digits = 3) {
  const v = finite(value)
  if (v === null) return '–'
  const text = v.toFixed(digits)
  return v > 0 ? `+${text}` : text
}

/** A p-value to four significant figures, with no trailing zeros: 0.125, 0.25, 0.0039. */
function fmtP(p) {
  const v = finite(p)
  return v === null ? '–' : String(Number(v.toPrecision(4)))
}

const fmtInterval = (lo, hi, digits = 2) => (finite(lo) === null ? '' : ` [${fmt(lo, digits)}, ${fmt(hi, digits)}]`)

/** A value with its interval: `5.00 [4.00, 6.00]`, or `–` when there is nothing to show. */
function fmtCI(stat, digits = 2) {
  const v = finite(stat?.median ?? stat?.value ?? stat?.estimate)
  return v === null ? '–' : `${fmt(v, digits)}${fmtInterval(stat.lo, stat.hi, digits)}`
}

const cell = text => String(text ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')

function orderArms(arms) {
  const present = new Set(arms)
  const known = ARM_NAMES.filter(name => present.has(name))
  const rest = [...present].filter(name => !ARM_NAMES.includes(name)).sort(naturalOrder)
  return [...known, ...rest]
}

function ratio(hits, n) {
  return n > 0 ? hits / n : null
}

function medianCI(values, seed) {
  const clean = values.filter(v => finite(v) !== null)
  if (clean.length === 0) return { median: null, lo: null, hi: null, n: 0 }
  const ci = bootstrapCI(clean, { seed, statistic: 'median' })
  return { median: ci.estimate, lo: ci.lo, hi: ci.hi, n: clean.length }
}

// --- rows to runs ---------------------------------------------------------------

function toRun(row) {
  const hidden = row.hidden && typeof row.hidden === 'object' ? row.hidden : null
  const total = finite(hidden?.total)
  const passed = finite(hidden?.passed)
  const fraction = total !== null && total > 0 && passed !== null ? passed / total : null
  return {
    id: runIdOf(row),
    task: row.task,
    arm: row.arm,
    rep: row.rep,
    status: row.status,
    reason: row.reason ?? null,
    pass: typeof hidden?.pass === 'boolean' ? hidden.pass : null,
    fraction,
    fractionText: fraction === null ? 'unobserved' : `${passed}/${total}`,
    cost: finite(row.cost?.usd),
    wallMs: finite(row.wallMs),
    tokens: row.tokens && typeof row.tokens === 'object' ? row.tokens : {},
    gateHits: finite(row.gateHits),
    repeats: finite(row.repeats),
    outOfScopeLines: finite(row.outOfScopeLines),
    artifactBytes: finite(row.artifactBytes),
    toolCalls: row.toolCalls && typeof row.toolCalls === 'object' ? row.toolCalls : null,
    subagents: finite(row.subagents),
    permissionDenials: finite(row.permissionDenials),
    criteria: row.criteria && typeof row.criteria === 'object' ? row.criteria : {},
    static: Array.isArray(row.static) ? row.static : []
  }
}

/** The fraction of runs whose criterion passed, among those where it passed or failed. */
function passRate(runs, id) {
  const seen = runs.map(run => run.criteria[id]).filter(status => status === 'pass' || status === 'fail')
  return ratio(seen.filter(status => status === 'pass').length, seen.length)
}

// --- per-task and per-arm figures -----------------------------------------------

function taskArmStats(runs, seed, criteriaIds) {
  const scored = runs.filter(run => isScored(run.status))
  const count = status => runs.filter(run => run.status === status).length
  const p1 = passAt1(scored)
  const p1Values = scored.filter(run => typeof run.pass === 'boolean').map(run => (run.pass ? 1 : 0))
  const p1ci = p1Values.length ? bootstrapCI(p1Values, { seed }) : null
  const med = pick => medianCI(scored.map(pick), seed)
  const medianOnly = pick => median(scored.map(pick).filter(v => finite(v) !== null))
  const tokens = {}
  for (const [key] of TOKEN_CLASSES) tokens[key] = med(run => finite(run.tokens[key]))
  const passRates = {}
  for (const id of criteriaIds) passRates[id] = passRate(scored, id)
  return {
    n: runs.length,
    scored: scored.length,
    capped: count('capped'),
    stalled: count('stalled'),
    harness_failure: count('harness_failure'),
    contaminated: count('contaminated'),
    excluded: count('harness_failure') + count('contaminated'),
    passAt1: { value: p1.value, lo: p1ci?.lo ?? null, hi: p1ci?.hi ?? null, n: p1.n },
    cappedHidden: runs.filter(run => run.status === 'capped').map(run => run.fractionText),
    stalledHidden: runs.filter(run => run.status === 'stalled').map(run => run.fractionText),
    cost: med(run => run.cost),
    wall: med(run => (run.wallMs === null ? null : run.wallMs / 1000)),
    tokens,
    gateHits: medianOnly(run => run.gateHits),
    repeats: medianOnly(run => run.repeats),
    outOfScopeLines: medianOnly(run => run.outOfScopeLines),
    artifactBytes: medianOnly(run => run.artifactBytes),
    passRates
  }
}

function criteriaIdsOf(runs) {
  const ids = new Set()
  for (const run of runs) for (const id of Object.keys(run.criteria)) if (!NOT_PER_RUN_CRITERIA.has(id)) ids.add(id)
  const all = [...ids]
  const head = ['integrity', 'pass-to-pass'].filter(id => ids.has(id))
  return [...head, ...all.filter(id => !head.includes(id)).sort(naturalOrder)]
}

function armStats(runs, repetitions) {
  const scored = runs.filter(run => isScored(run.status))
  const k = repetitions ?? Math.max(1, ...runs.map(run => Number(run.rep) || 0))
  const powK = passPowK(runs, k)
  const tools = new Set()
  for (const run of scored) for (const name of Object.keys(run.toolCalls ?? {})) tools.add(name)
  const toolMedians = {}
  for (const name of [...tools].sort(naturalOrder)) {
    toolMedians[name] = median(scored.filter(run => run.toolCalls).map(run => finite(run.toolCalls[name]) ?? 0))
  }
  const observed = runs.map(run => run.permissionDenials).filter(v => v !== null)
  return {
    n: runs.length,
    scored: scored.length,
    tasks: new Set(runs.map(run => run.task)).size,
    k,
    passPowK: powK,
    toolCallMedians: toolMedians,
    subagentsMedian: median(scored.map(run => run.subagents).filter(v => v !== null)),
    permissionDenials: observed.length ? observed.reduce((sum, v) => sum + v, 0) : null,
    autonomyFailures: runs.filter(run => run.criteria.autonomy === 'fail').length,
    workflowComplete: passRate(scored, 'workflow-complete')
  }
}

function staticTable(runs, seed, byArm) {
  const groups = new Map()
  for (const run of runs) {
    if (!isScored(run.status)) continue
    for (const entry of run.static) {
      const delta = finite(entry?.delta)
      if (delta === null || typeof entry.tool !== 'string') continue
      const version = typeof entry.version === 'string' ? entry.version : 'unobserved'
      const key = JSON.stringify(byArm ? [entry.tool, version, run.arm] : [entry.tool, version])
      if (!groups.has(key)) groups.set(key, { tool: entry.tool, version, ...(byArm ? { arm: run.arm } : {}), deltas: [], base: [], head: [] })
      const group = groups.get(key)
      group.deltas.push(delta)
      if (finite(entry.base) !== null) group.base.push(entry.base)
      if (finite(entry.head) !== null) group.head.push(entry.head)
    }
  }
  return [...groups.values()]
    .sort((x, y) => naturalOrder(x.tool, y.tool) || naturalOrder(x.version, y.version) || naturalOrder(x.arm ?? '', y.arm ?? ''))
    .map(group => {
      const ci = medianCI(group.deltas, seed)
      return {
        tool: group.tool,
        version: group.version,
        ...(byArm ? { arm: group.arm } : {}),
        n: group.deltas.length,
        medianDelta: ci.median,
        lo: ci.lo,
        hi: ci.hi,
        meanBase: mean(group.base),
        meanHead: mean(group.head)
      }
    })
}

// --- comparison against vibe ----------------------------------------------------

const METRICS = [
  { key: 'hidden', label: 'hidden pass fraction', valueOf: run => run.fraction, digits: 3 },
  { key: 'cost', label: 'cost (USD)', valueOf: run => run.cost, digits: 3 }
]

function compareToBaseline(runs, arms, seed) {
  const base = runs.filter(run => run.arm === BASELINE_ARM)
  const entries = []
  for (const arm of arms.filter(name => name !== BASELINE_ARM)) {
    const mine = runs.filter(run => run.arm === arm)
    for (const metric of METRICS) {
      const paired = pairedTaskMeans(mine, base, metric.valueOf)
      const test = signFlipTest(paired.taskMeans, { seed })
      const entry = { arm, metric: metric.key, tasks: paired.tasks, pairs: paired.pairs, droppedPairs: paired.droppedPairs, tested: test.tested }
      if (test.tested) {
        const ci = bootstrapCI(paired.taskMeans, { seed })
        Object.assign(entry, {
          meanDiff: test.mean,
          lo: ci.lo,
          hi: ci.hi,
          p: test.p,
          minP: test.minP,
          underpowered: test.underpowered,
          method: test.method,
          ...(test.method === 'monte-carlo' ? { samples: test.samples } : {}),
          reason: null
        })
      } else {
        Object.assign(entry, { meanDiff: mean(paired.taskMeans), lo: null, hi: null, p: null, minP: null, underpowered: false, method: null, reason: test.reason })
      }
      entries.push(entry)
    }
  }
  const adjusted = holmAdjust(entries.map(entry => (entry.tested ? entry.p : null)))
  entries.forEach((entry, index) => {
    entry.pAdjusted = adjusted[index]
  })
  return entries
}

// --- judged columns -------------------------------------------------------------

function judgedScoreOf(judged, id) {
  const entry = judged?.absolute?.[id]
  if (!entry || entry.status === 'unobserved' || !entry.scores) return null
  const values = DIMENSIONS.map(dimension => finite(entry.scores[dimension]))
  return values.every(v => v !== null) ? mean(values) : null
}

function buildJudged(judged, runs, arms) {
  if (!judged) return null
  const absolute = Object.entries(judged.absolute ?? {})
    .filter(([, entry]) => entry && entry.scores && entry.status !== 'unobserved')
    .map(([runId, entry]) => ({ runId, scores: entry.scores, verdict: entry.verdict }))
  const pairs = (judged.pairs ?? []).filter(pair => pair && pair.winner && pair.status !== 'unobserved')
  const calibration = judged.calibration ?? calibrate({ labels: judged.labels ?? [], pairs, absolute })
  const byId = new Map(runs.map(run => [run.id, run]))
  const scoredAbsolute = absolute.filter(entry => byId.has(entry.runId) && isScored(byId.get(entry.runId).status))

  const columns = []
  for (const dimension of DIMENSIONS) {
    columns.push({ key: `${dimension} score`, kind: 'score', dimension, status: calibration.score[dimension].status })
    columns.push({ key: `${dimension} vs ${BASELINE_ARM}`, kind: 'pairwise', dimension, status: calibration.pairwise[dimension].status })
  }
  columns.push({ key: 'merge rate', kind: 'verdict', status: calibration.verdict.status })

  const perArm = arms.map(arm => {
    const mine = scoredAbsolute.filter(entry => byId.get(entry.runId).arm === arm)
    const scores = {}
    for (const dimension of DIMENSIONS) scores[dimension] = mean(mine.map(entry => finite(entry.scores[dimension])).filter(v => v !== null))
    const verdicts = { merge: 0, 'merge-after-changes': 0, reject: 0 }
    for (const entry of mine) if (Object.hasOwn(verdicts, entry.verdict)) verdicts[entry.verdict] += 1
    const versus = {}
    for (const dimension of DIMENSIONS) {
      const tally = { win: 0, tie: 0, loss: 0 }
      for (const pair of pairs.filter(p => p.dimension === dimension)) {
        const [x, y] = pair.runs.map(id => byId.get(id))
        if (!x || !y || !isScored(x.status) || !isScored(y.status)) continue
        const mineIsX = x.arm === arm && y.arm === BASELINE_ARM
        const mineIsY = y.arm === arm && x.arm === BASELINE_ARM
        if (arm === BASELINE_ARM || !(mineIsX || mineIsY)) continue
        if (pair.winner === 'tie') tally.tie += 1
        else if ((pair.winner === 'A') === mineIsX) tally.win += 1
        else tally.loss += 1
      }
      versus[dimension] = tally
    }
    return { arm, judged: mine.length, scores, verdicts, versus, mergeRate: ratio(verdicts.merge, mine.length) }
  })
  const excluded = {}
  for (const entry of judged.excluded ?? []) excluded[entry.reason] = (excluded[entry.reason] ?? 0) + 1
  return { calibration, columns, headlineColumns: columns.filter(column => column.status === CALIBRATED), perArm, excluded, cost: judged.cost ?? null, scoredAbsolute: scoredAbsolute.length }
}

function judgedCell(column, row) {
  if (column.kind === 'score') return fmt(row.scores[column.dimension], 2)
  if (column.kind === 'verdict') return row.judged ? fmt(row.mergeRate, 2) : '–'
  const tally = row.versus[column.dimension]
  return row.arm === BASELINE_ARM ? '–' : `${tally.win}-${tally.tie}-${tally.loss}`
}

// --- plots ----------------------------------------------------------------------

function plotFor(task, runs, judgedData, judged) {
  const omitted = new Map()
  const omit = reason => omitted.set(reason, (omitted.get(reason) ?? 0) + 1)
  for (const run of runs) if (!isScored(run.status)) omit(run.status)
  const scored = runs.filter(run => isScored(run.status))
  const useJudged = scored.some(run => judgedScoreOf(judged, run.id) !== null)
  const points = []
  for (const run of scored) {
    const y = useJudged ? judgedScoreOf(judged, run.id) : run.fraction
    if (run.cost === null) omit('cost unobserved')
    else if (y === null) omit(useJudged ? 'no judged score' : 'hidden result unobserved')
    else points.push({ x: run.cost, y, arm: run.arm, label: run.id })
  }
  const calibrated = judgedData && judgedData.columns.filter(c => c.kind === 'score').every(c => c.status === CALIBRATED)
  const title = useJudged
    ? `${task}: judged score vs list-price cost${calibrated ? '' : ' (judge not calibrated)'}`
    : `${task}: hidden pass fraction vs list-price cost (no judge data)`
  return scatterSvg({
    title,
    xLabel: 'list-price cost (USD)',
    yLabel: useJudged ? 'judged score' : 'hidden pass fraction',
    yDomain: useJudged ? [0, 10] : [0, 1],
    points,
    omitted: [...omitted.entries()].sort(([a], [b]) => naturalOrder(a, b)).map(([reason, count]) => ({ reason, count }))
  })
}

// --- markdown -------------------------------------------------------------------

function phaseLabel(phase, smoke) {
  if (smoke) return 'smoke'
  if (phase?.partial) return `partial: ceiling reached after ${phase.partial.completed} of ${phase.partial.planned} runs`
  return null
}

function table(lines, caption, label, header, rows) {
  lines.push(`**${caption}**${label ? ` (${label})` : ''}`, '')
  lines.push(`| ${header.map(cell).join(' | ')} |`)
  const numeric = header.map((_, i) => rows.length > 0 && rows.every(row => /^([+\-–]?\d|–$)/.test(String(row[i] ?? ''))))
  lines.push(`| ${numeric.map(right => (right ? '---:' : '---')).join(' | ')} |`)
  for (const row of rows) lines.push(`| ${row.map(cell).join(' | ')} |`)
  lines.push('')
}

function comparisonCell(entry) {
  if (!entry) return '–'
  if (!entry.tested) return entry.reason
  const metric = METRICS.find(m => m.key === entry.metric)
  const note = entry.underpowered ? ', underpowered' : ''
  return `${fmtSigned(entry.meanDiff, metric.digits)} (Holm p ${fmtP(entry.pAdjusted)}${note})`
}

/** Design decision 12: the column is one number over arms that are judged by different rules. Fixed text, so the report stays byte-identical. */
const WORKFLOW_COMPLETE_NOTE =
  'workflow-complete depends on the arm\'s recipe: an arm that names a task list is judged on every task in it being checked, and any other arm on its evidence files existing.'

function renderMarkdown({ phase, seed, smoke, label, runs, arms, perTask, perArm, statics, staticsByArm, comparisons, judgedData, criteriaIds }) {
  const lines = []
  const phaseId = phase?.id ?? 'unknown'
  lines.push(`# Workflow eval report: ${phaseId}`, '')
  if (smoke) lines.push('Status: smoke. One run per cell, so no headline table and no significance tests.')
  else if (label) lines.push(`Status: ${label}`)
  else lines.push('Status: complete')
  if (label && !smoke) lines.push('', 'A partial phase is excluded from any cross-phase trend.')
  if (smoke) lines.push('', 'A smoke phase is excluded from any cross-phase trend.')
  lines.push('', `Seed: ${seed} (bootstrap intervals use 10,000 resamples from a mulberry32 stream seeded with it)`, '')
  lines.push('Known confounds:')
  for (const confound of CONFOUNDS) lines.push(`- ${confound}`)
  lines.push('', 'Only `ok` runs are scored. Capped, stalled, harness_failure and contaminated runs are counted on every row; a capped or stalled run\'s hidden pass fraction is shown beside the counts and is never a trial.', '')

  if (smoke) {
    lines.push('## Runs', '')
    table(
      lines,
      'Per-run rows',
      label,
      ['Run', 'Task', 'Arm', 'Rep', 'Status', 'Reason', 'Hidden', 'Cost (USD)', 'Wall (s)'],
      runs.map(run => [run.id, run.task, run.arm, run.rep, run.status, run.reason ?? '', run.fractionText, fmt(run.cost, 3), fmt(run.wallMs === null ? null : run.wallMs / 1000, 1)])
    )
    appendStatic(lines, label, statics, staticsByArm)
    return lines.join('\n') + '\n'
  }

  // Headline
  lines.push('## Headline', '')
  const judgedHeadline = judgedData ? judgedData.headlineColumns : []
  const headerCells = ['Arm', 'N', 'scored', 'pass@1', 'Median cost (USD)', 'Δ hidden vs vibe', 'Δ cost vs vibe', ...judgedHeadline.map(column => column.key)]
  const headlineRows = arms.map(arm => {
    const mine = runs.filter(run => run.arm === arm)
    const scored = mine.filter(run => isScored(run.status))
    const p1 = passAt1(scored)
    const costs = medianCI(scored.map(run => run.cost), seed)
    const judgedRow = judgedData?.perArm.find(row => row.arm === arm)
    return [
      arm,
      mine.length,
      scored.length,
      fmt(p1.value, 2),
      fmt(costs.median, 3),
      arm === BASELINE_ARM ? '–' : comparisonCell(comparisons.find(c => c.arm === arm && c.metric === 'hidden')),
      arm === BASELINE_ARM ? '–' : comparisonCell(comparisons.find(c => c.arm === arm && c.metric === 'cost')),
      ...judgedHeadline.map(column => (judgedRow ? judgedCell(column, judgedRow) : '–'))
    ]
  })
  table(lines, 'Arms against vibe', label, headerCells, headlineRows)
  if (judgedData) {
    const dropped = judgedData.columns.filter(column => column.status !== CALIBRATED).map(column => column.key)
    lines.push(
      dropped.length
        ? `Judged columns left out of the headline as uncalibrated: ${dropped.join(', ')}.`
        : 'Every judged column is calibrated.',
      ''
    )
  }

  // Comparison against vibe
  lines.push('## Comparison against vibe', '')
  const tested = comparisons.filter(c => c.tested)
  lines.push(
    `Per-task sign-flip test: each task's paired differences (arm minus vibe, same task and repetition, both scored) are averaged, then the task means are sign-flipped as whole units, two-sided. Exact enumeration up to 20 tasks, 10,000 seeded Monte Carlo flips above. Holm adjustment over the ${tested.length} comparison${tested.length === 1 ? '' : 's'} tested (every arm and metric). Seed ${seed}. Minimum attainable p is 2/2^n for n tasks; a comparison whose minimum is at least 0.05 is underpowered and should be read as an effect size with its interval.`,
    ''
  )
  table(
    lines,
    'Sign-flip comparisons',
    label,
    ['Arm', 'Metric', 'Tasks', 'Mean diff', '95% interval', 'Raw p', 'Holm p', 'Min p', 'Method', 'Dropped pairs', 'Note'],
    comparisons.map(entry => {
      const metric = METRICS.find(m => m.key === entry.metric)
      return [
        entry.arm,
        metric.label,
        entry.tasks,
        entry.tested || entry.tasks > 0 ? fmtSigned(entry.meanDiff, metric.digits) : '–',
        entry.tested ? `[${fmt(entry.lo, metric.digits)}, ${fmt(entry.hi, metric.digits)}]` : '–',
        fmtP(entry.p),
        fmtP(entry.pAdjusted),
        fmtP(entry.minP),
        entry.method ? (entry.method === 'monte-carlo' ? `monte carlo (${entry.samples} flips, seed ${seed})` : 'exact') : '–',
        entry.droppedPairs,
        entry.tested ? (entry.underpowered ? `underpowered (min p ${fmtP(entry.minP)})` : '') : entry.reason
      ]
    })
  )
  const dropped = comparisons.filter(c => c.droppedPairs > 0)
  lines.push(
    dropped.length
      ? `Pairs dropped for an unobserved value: ${dropped.map(c => `${c.arm} ${c.metric} ${c.droppedPairs}`).join(', ')}.`
      : 'No pair was dropped for an unobserved value.',
    ''
  )

  // Per-task
  lines.push('## Per-task', '')
  const ids = criteriaIds
  table(
    lines,
    'Outcomes',
    label,
    ['Task', 'Arm', 'N', 'scored', 'capped', 'stalled', 'harness_failure', 'contaminated', 'capped hidden', 'stalled hidden', 'pass@1', ...ids.map(id => `${id} pass`), 'workflow-complete pass'],
    perTask.map(r => [
      r.task,
      r.arm,
      r.n,
      r.scored,
      r.capped,
      r.stalled,
      r.harness_failure,
      r.contaminated,
      r.cappedHidden.join(', ') || '–',
      r.stalledHidden.join(', ') || '–',
      r.passAt1.value === null ? '–' : `${fmt(r.passAt1.value, 2)}${fmtInterval(r.passAt1.lo, r.passAt1.hi)} n=${r.passAt1.n}`,
      ...ids.map(id => fmt(r.passRates[id], 2)),
      fmt(r.passRates['workflow-complete'], 2)
    ])
  )
  table(
    lines,
    'Cost, time and process (medians; 95% bootstrap intervals)',
    label,
    ['Task', 'Arm', 'scored', 'cost USD', 'wall s', 'gate hits', 'repeats', 'out-of-scope lines', 'artifact bytes'],
    perTask.map(r => [r.task, r.arm, r.scored, fmtCI(r.cost, 3), fmtCI(r.wall, 1), fmt(r.gateHits, 1), fmt(r.repeats, 1), fmt(r.outOfScopeLines, 1), fmt(r.artifactBytes, 0)])
  )
  table(
    lines,
    'Tokens by class (medians; 95% bootstrap intervals; classes are never added together)',
    label,
    ['Task', 'Arm', 'scored', ...TOKEN_CLASSES.map(([, name]) => name)],
    perTask.map(r => [r.task, r.arm, r.scored, ...TOKEN_CLASSES.map(([key]) => fmtCI(r.tokens[key], 0))])
  )

  // Per-arm
  lines.push('## Per-arm', '')
  table(
    lines,
    'Consistency and process',
    label,
    ['Arm', 'N', 'scored', 'tasks', 'pass^k', 'tool calls (median per run)', 'subagents (median)', 'permission denials (all runs)', 'autonomy failures (all runs)', 'workflow-complete rate'],
    perArm.map(r => [
      r.arm,
      r.n,
      r.scored,
      r.tasks,
      r.passPowK.value === null
        ? `k=${r.k}: no task has ${r.k} scored runs (${r.passPowK.tasksLeftOut} left out)`
        : `k=${r.k}: ${fmt(r.passPowK.value, 2)} over ${r.passPowK.tasksCounted} task${r.passPowK.tasksCounted === 1 ? '' : 's'}${r.passPowK.tasksLeftOut ? ` (${r.passPowK.tasksLeftOut} left out)` : ''}`,
      Object.entries(r.toolCallMedians)
        .map(([name, value]) => `${name} ${fmt(value, 1)}`)
        .join(', ') || '–',
      fmt(r.subagentsMedian, 1),
      r.permissionDenials === null ? '–' : r.permissionDenials,
      r.autonomyFailures,
      fmt(r.workflowComplete, 2)
    ])
  )

  lines.push(WORKFLOW_COMPLETE_NOTE, '')

  appendStatic(lines, label, statics, staticsByArm)
  if (judgedData) appendJudged(lines, label, judgedData)
  return lines.join('\n') + '\n'
}

function appendStatic(lines, label, statics, staticsByArm) {
  lines.push('## Static deltas by tool version', '', 'Deltas recorded under different versions of one tool are never pooled.', '')
  table(
    lines,
    'Static deltas (scored runs; head minus base)',
    label,
    ['Tool', 'Version', 'n', 'median delta', 'mean base', 'mean head'],
    statics.map(r => [r.tool, r.version, r.n, `${fmt(r.medianDelta, 2)}${fmtInterval(r.lo, r.hi)}`, fmt(r.meanBase, 2), fmt(r.meanHead, 2)])
  )
  if (staticsByArm.length) {
    table(
      lines,
      'Static deltas by arm',
      label,
      ['Tool', 'Version', 'Arm', 'n', 'median delta'],
      staticsByArm.map(r => [r.tool, r.version, r.arm, r.n, `${fmt(r.medianDelta, 2)}${fmtInterval(r.lo, r.hi)}`])
    )
  }
}

function appendJudged(lines, label, judgedData) {
  lines.push('## Judged', '')
  lines.push('Judge scores are blind and stripped (see bin/judge.mjs). A column is calibrated only with human labels and agreement of at least 0.8; otherwise it is `uncalibrated` and stays out of the headline table. Judge cost is the judge\'s own envelope cost and is never added to an arm\'s cost.', '')
  if (judgedData.cost) {
    lines.push(`Judge cost: $${fmt(judgedData.cost.usd, 4)}${judgedData.cost.unobservedCalls ? ` (${judgedData.cost.unobservedCalls} calls had no envelope cost)` : ''}.`, '')
  }
  const left = Object.entries(judgedData.excluded)
  lines.push(left.length ? `Runs left out of judging: ${left.map(([reason, count]) => `${reason} ${count}`).join(', ')}.` : 'No run was left out of judging.', '')
  const dims = DIMENSIONS
  table(
    lines,
    'Mean absolute score per arm (0-10; scored runs only)',
    label,
    ['Arm', 'judged', ...dims.map(d => `${d} (${judgedData.calibration.score[d].status})`), 'merge', 'merge-after-changes', 'reject'],
    judgedData.perArm.map(r => [r.arm, r.judged, ...dims.map(d => fmt(r.scores[d], 2)), r.verdicts.merge, r.verdicts['merge-after-changes'], r.verdicts.reject])
  )
  table(
    lines,
    'Pairwise record against vibe (wins-ties-losses; both presentation orders)',
    label,
    ['Arm', ...dims.map(d => `${d} (${judgedData.calibration.pairwise[d].status})`)],
    judgedData.perArm.filter(r => r.arm !== BASELINE_ARM).map(r => [r.arm, ...dims.map(d => `${r.versus[d].win}-${r.versus[d].tie}-${r.versus[d].loss}`)])
  )
  const c = judgedData.calibration
  table(
    lines,
    'Calibration against human labels',
    label,
    ['Column', 'n', 'agreement', 'kappa', 'status'],
    [
      ...dims.map(d => [`${d} winner`, c.pairwise[d].n, fmt(c.pairwise[d].agreement, 2), '–', c.pairwise[d].status]),
      ...dims.map(d => [`${d} score (within one)`, c.score[d].n, fmt(c.score[d].withinOne, 2), fmt(c.score[d].kappa, 2), c.score[d].status]),
      ['merge verdict', c.verdict.n, fmt(c.verdict.agreement, 2), '–', c.verdict.status]
    ]
  )
}

// --- the report -----------------------------------------------------------------

/**
 * @param {{ rows: object[], phase?: object, seed?: number, judged?: object }} o
 * @returns {{ markdown: string, svg: Record<string, string>, data: object }}
 */
export function renderReport({ rows, phase = {}, seed = DEFAULT_SEED, judged = null }) {
  const smoke = phase?.id === 'phase-0' || phase?.smoke === true
  const label = phaseLabel(phase, smoke)
  const runs = rows.map(toRun)
  const arms = orderArms(runs.map(run => run.arm))
  const tasks = [...new Set(runs.map(run => run.task))].sort(naturalOrder)
  const criteriaIds = criteriaIdsOf(runs)

  const perTask = []
  for (const task of tasks) {
    for (const arm of arms) {
      const cellRuns = runs.filter(run => run.task === task && run.arm === arm)
      if (cellRuns.length) perTask.push({ task, arm, ...taskArmStats(cellRuns, seed, [...criteriaIds, 'workflow-complete']) })
    }
  }
  const repetitions = Number.isInteger(phase?.repetitions) && phase.repetitions > 0 ? phase.repetitions : null
  const perArm = arms.map(arm => ({ arm, ...armStats(runs.filter(run => run.arm === arm), repetitions) }))
  const statics = staticTable(runs, seed, false)
  const staticsByArm = staticTable(runs, seed, true)
  const comparisons = smoke ? [] : compareToBaseline(runs, arms, seed)
  const judgedData = smoke ? null : buildJudged(judged, runs, arms)

  const svg = {}
  for (const task of tasks) svg[task] = plotFor(task, runs.filter(run => run.task === task), judgedData, judged)

  const markdown = renderMarkdown({ phase, seed, smoke, label, runs, arms, perTask, perArm, statics, staticsByArm, comparisons, judgedData, criteriaIds })
  const data = {
    phase: phase?.id ?? null,
    label: smoke ? 'smoke' : phase?.partial ? 'partial' : 'complete',
    trendEligible: !smoke && !phase?.partial,
    seed,
    perTask,
    perArm,
    staticDeltas: statics,
    staticByArm: staticsByArm,
    comparisons,
    judged: judgedData
  }
  return { markdown, svg, data }
}

// --- command line ---------------------------------------------------------------

function parseArgs(argv) {
  const options = { partial: false, stdout: false }
  const positional = []
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    const value = () => {
      i += 1
      if (i >= argv.length) throw new Error(`${arg} needs a value`)
      return argv[i]
    }
    if (arg === '--partial') options.partial = true
    else if (arg === '--stdout') options.stdout = true
    else if (arg === '--seed') options.seed = value()
    else if (arg === '--ledger') options.ledger = value()
    else if (arg === '--runs-dir') options.runsDir = value()
    else if (arg === '--labels') options.labels = value()
    else if (arg === '--out') options.out = value()
    else if (arg.startsWith('--')) throw new Error(`unknown option ${arg}`)
    else positional.push(arg)
  }
  return { options, positional }
}

function loadPhase(arg) {
  const file = arg.endsWith('.json') ? resolve(arg) : join(ROOT, 'phases', `${arg}.json`)
  if (!existsSync(file)) throw new Error(`no phase file at ${file}`)
  const phase = JSON.parse(readFileSync(file, 'utf8'))
  if (typeof phase.id !== 'string') throw new Error(`${file} has no phase id`)
  return phase
}

/** The phase object `renderReport` reads: a phase file's `smoke` counts only when it is exactly `true`. */
export function phaseObjectOf(phaseConfig, partial = null) {
  return {
    id: phaseConfig.id,
    repetitions: phaseConfig.repetitions,
    ...(partial ? { partial } : {}),
    ...(phaseConfig.smoke === true ? { smoke: true } : {})
  }
}

function writeAtomic(file, text) {
  mkdirSync(dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  writeFileSync(temp, text)
  renameSync(temp, file)
}

/** The judged input from every stored judge.json of the phase's rows, or null when there is none. */
export function loadJudged(rows, { runsDir, labelsFile }) {
  const absolute = {}
  const pairs = []
  const seen = new Set()
  const excluded = []
  const files = []
  for (const row of rows) {
    const dir = runDirOf(row, runsDir)
    const file = dir ? readJudgeFile(dir) : null
    if (!file) continue
    files.push(file)
    if (file.excluded) excluded.push({ id: file.runId, reason: file.excluded.reason })
    if (file.absolute?.status === 'ok') absolute[file.runId] = { scores: file.absolute.scores, verdict: file.absolute.verdict }
    for (const pair of file.pairs ?? []) {
      const key = JSON.stringify([pair.runs, pair.dimension])
      if (seen.has(key) || pair.status !== 'ok') continue
      seen.add(key)
      pairs.push({ dimension: pair.dimension, task: pair.task, rep: pair.rep, runs: pair.runs, winner: pair.winner })
    }
  }
  if (files.length === 0) return null
  const labels = labelsFile ? readLabels(labelsFile) : []
  const absoluteList = Object.entries(absolute).map(([runId, entry]) => ({ runId, ...entry }))
  return {
    absolute,
    pairs,
    excluded,
    labels,
    calibration: calibrate({ labels, pairs, absolute: absoluteList }),
    cost: judgeCostOf(files)
  }
}

export async function main(argv) {
  const { options, positional } = parseArgs(argv)
  if (positional.length !== 1) {
    console.error('usage: node bin/report.mjs <phase-id|phase.json> [--seed N] [--partial] [--stdout]')
    return 2
  }
  const phaseConfig = loadPhase(positional[0])
  const seed = options.seed === undefined ? DEFAULT_SEED : Number(options.seed)
  if (!Number.isSafeInteger(seed)) throw new Error(`--seed must be an integer, got ${options.seed}`)
  const ledger = resolve(options.ledger ?? join(ROOT, 'results', 'runs.jsonl'))
  const runsDir = resolve(options.runsDir ?? join(ROOT, 'runs'))
  const out = resolve(options.out ?? join(ROOT, 'results', phaseConfig.id))
  const labelsFile = resolve(options.labels ?? join(ROOT, 'judge', 'calibration', 'labels.jsonl'))

  const rows = readRows(ledger).filter(row => row.phase === phaseConfig.id)
  if (rows.length === 0) {
    console.error(`${ledger} holds no rows for ${phaseConfig.id}`)
    return 1
  }
  const planned = phaseConfig.tasks.length * phaseConfig.arms.length * phaseConfig.repetitions
  const markerFile = join(dirname(ledger), `${phaseConfig.id}.partial.json`)
  let partial = null
  if (options.partial) partial = { completed: rows.length, planned }
  else if (existsSync(markerFile)) {
    const marker = JSON.parse(readFileSync(markerFile, 'utf8'))
    partial = { completed: marker.completed ?? rows.length, planned: marker.planned ?? planned }
  }
  const phase = phaseObjectOf(phaseConfig, partial)

  const { markdown, svg } = renderReport({ rows, phase, seed, judged: loadJudged(rows, { runsDir, labelsFile }) })
  writeAtomic(join(out, 'report.md'), markdown)
  for (const [task, text] of Object.entries(svg)) writeAtomic(join(out, 'svg', `${task}.svg`), text)
  if (options.stdout) process.stdout.write(markdown)
  console.error(
    `${phaseConfig.id}: ${rows.length} of ${planned} planned runs have a row; report ${join(out, 'report.md')}, ${Object.keys(svg).length} plots, seed ${seed}`
  )
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    code => {
      process.exitCode = code
    },
    error => {
      console.error(error.message)
      process.exitCode = 1
    }
  )
}

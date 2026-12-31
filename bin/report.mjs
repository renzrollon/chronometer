#!/usr/bin/env node
// The report (spec: eval-report; design D16, D20, D25, D32).
//
//   node bin/report.mjs <phase-id | phases/<id>.json> [--seed N] [--partial] [--ledger FILE]
//                       [--runs-dir DIR] [--labels FILE] [--out DIR] [--stdout]
//
//   renderReport({ rows, phase, seed, judged, measures, control, grids, reviewFaults }) -> { markdown, svg: { [task]: string }, data }
//
// `rows` are ledger rows of one phase (results/runs.jsonl). `phase` is `{ id, repetitions?,
// partial?: { completed, planned }, focusArm?, focusAgainst?, control?, mainMeasure?, reviewedProblems?, smoke? }`: `phase-0` is a smoke run, and
// `partial` is set when the phase hit its ceiling. `focusArm` is the arm the phase asks about: the first
// comparison is that arm against every other one, or against the arms that `focusAgainst` lists. A phase
// with `plainArms` also holds its `tasks`, and its `onceFor`, `livingSpecsFor` and `everyFaultSite` when set.
// `judged` is optional:
//
//   { absolute: { [runId]: { scores, verdict } },           bin/judge.mjs judge.json, status ok
//     pairs: [ { dimension, task, rep, runs: [x, y], winner } ],   winner A is the run listed first
//     labels?: [...], calibration?: calibrate() result,     labels default to none
//     excluded?: [ { id, reason } ], cost?: { usd, unobservedCalls },
//     schema?: the one schema the files in use have, otherSchema?: [run ids left out for another],
//     answers?: { [runId]: [ { reasons: [stored reason], unmet: [claim] | null } ] } }   one entry per
//                                                           answered call, the run's own share of it
//   A pair may hold `ordersAgree`, true when its two orders named the same winner.
//
// `control` is `{ id, arms, rows, mutation }`, read only when `phase.control` is set, and `grids` are the
// phase's stored grids of runs, one a task. Each adds a section, and a key of `data`, only when it is
// given; a smoke report has neither.
//
// In a phase with `plainArms` a third section comes before every other comparison: the control's runs
// against those arms (lib/report-workflows.mjs). For it `control` also holds `measures`, the quality
// measures of its runs, and `reviewFaults` is what lib/review-faults.mjs read from
// `results/<phase id>/review-faults/` beside the ledger, or null. The quality section then tests nothing.
// These three read the records of planted faults through `usableRecords`, which takes the score of a record
// that was measured with another limit or could judge fewer than half of its faults; the table of the
// arms' own tests keeps the records as they are.
//
// `measures` is `{ [runId]: qualityMeasuresOf() result }`, the quality measures of each run from its row
// or, where the row holds none, from a regrade (loadMeasures). Without it they come from the rows alone.
//
// Ledger row fields read: runId, task, arm, rep, status, reason, hidden { passed, total, pass },
// cost { usd } | { unobserved }, wallMs, tokens { input, output, cacheRead, cacheCreation5m,
// cacheCreation1h }, gateHits, repeats, outOfScopeLines, scopeClasses { specEdits, versionBumps,
// otherEdits: { files, added, removed } }, artifactBytes, toolCalls { tool: n },
// subagents, permissionDenials, criteria { id: 'pass' | 'fail' | 'unobserved' | 'n/a' }, static
// [ { tool, version, base, head, delta } ], quality { change-complexity, change-duplication }. A field that is absent is unobserved: it is left out of
// the medians, never read as zero.
//
// Only `ok` runs are scored (RUN_STATUS via lib/ledger.mjs). Capped, stalled, harness-failure and
// contaminated runs are counted on every row, and a capped or stalled run's hidden pass fraction is
// shown beside the counts. In a phase graded by rules 1 it is never a trial. In a phase graded by rules 2
// it is no trial of a pass rate or a per-arm figure, but a comparison of two arms pairs the run with the
// result it left behind (`comparable`), and the test-strength table counts it. The output is a pure
// function of the rows and the seed: given the same ledger and seed it is byte-identical.
//
// Importing this module runs nothing.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { ARM_NAMES } from '../lib/catalog.mjs'
import { MEASUREMENT_IDS, qualityMeasuresOf, rowLacksQuality } from '../lib/change-quality.mjs'
import { calibrate, CALIBRATED, readLabels } from '../lib/judge-prep.mjs'
import { JUDGE_SCHEMA, JUDGE_SCHEMA_1, readJudgeFile } from '../lib/judge-file.mjs'
import { gridFileProblem, readGridFile } from '../lib/grid-file.mjs'
import { isScored, readRows } from '../lib/ledger.mjs'
import { abandonedRuns } from '../lib/abandoned.mjs'
import { SUBAGENTS_BASIS } from '../lib/stream.mjs'
import { controlProblems, interleave, normalizePhase } from '../lib/phase.mjs'
import { appendReviewed, reviewedForSpecs, reviewedSection } from '../lib/report-review.mjs'
import { appendFocus, appendRunTables, focusComparison, modelStats, PAIRING_NOTE, strengthStats, unfinishedStats } from '../lib/report-runs.mjs'
import { WORKFLOWS_SECTION, appendSpecs, noScoreReason, specsComparison } from '../lib/report-specs.mjs'
import { WORKFLOWS_SAMPLES, appendWorkflows, plannedOnly, usableRecords, workflowsComparison } from '../lib/report-workflows.mjs'
import { readReviewFaults } from '../lib/review-faults.mjs'
import { DEFAULT_SEED, bootstrapCI, holmAdjust, median, passAt1, passPowK, pairedTaskMeans, signFlipTest } from '../lib/stats.mjs'
import { scatterSvg } from '../lib/svg.mjs'
import { DIMENSIONS } from '../judge/rubric.mjs'
import { groupGap, judgeCostOf, runDirOf, runIdOf } from './judge.mjs'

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
  "The `interlock` arm measures Interlock's secondary `claude -p` host (`interlock-run --host claude`), not `/interlock:ship`.",
  "The griddle snapshots keep the repository's living `openspec/specs/` and its own instruction file, which was written for spec-first work and names commands of the `interlock` and `openspec` arms. A session note tells every arm that its workflow section does not apply."
])
/** The third confound of a phase in which a row records living specs `withheld` (design D19 of withhold-living-specs). */
const WITHHELD_CONFOUND =
  "The griddle snapshots keep the repository's own instruction file, which was written for spec-first work and names commands of the `interlock` and `openspec` arms. A session note tells every arm that its workflow section does not apply, and a second note tells an arm that started without the living specs that they are not in its copy. One test of the repository compares its code with a file of the living specs and is skipped when that file is absent, so it can fail only for an arm that has the file."
/** The classes a run's out-of-scope lines are split into (design D26), and their column names. */
export const SCOPE_CLASSES = Object.freeze([
  ['specEdits', 'spec edit lines'],
  ['versionBumps', 'version bump lines'],
  ['otherEdits', 'other edit lines']
])
/** Criteria without a pass-rate column: two have their own place, and a measurement has no pass rate. */
const NO_PASS_COLUMN = new Set(['autonomy', 'workflow-complete', ...MEASUREMENT_IDS])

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

/**
 * Every pair of arms, each in its one order (design D30): `vibe` is always second, and any other two
 * stand in the report's arm order. `arms` is already in that order.
 */
export function pairsOf(arms) {
  const others = arms.filter(name => name !== BASELINE_ARM)
  const hasBaseline = arms.includes(BASELINE_ARM)
  return others.flatMap((arm, index) => [...(hasBaseline ? [BASELINE_ARM] : []), ...others.slice(index + 1)].map(against => ({ arm, against })))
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

/** A class's out-of-scope lines, added plus removed, or null when the row does not record the split. */
function scopeLines(entry) {
  const added = finite(entry?.added)
  const removed = finite(entry?.removed)
  return added === null || removed === null ? null : added + removed
}

/** The behaviour tally a ledger row records under `hidden.behaviours`, or null when it holds none. */
function behavioursOf(value) {
  if (!value || typeof value !== 'object') return null
  const met = finite(value.met)
  const total = finite(value.total)
  if (met === null || total === null || total <= 0) return null
  const kinds = {}
  for (const [kind, entry] of Object.entries(value.kinds && typeof value.kinds === 'object' ? value.kinds : {})) {
    const kindMet = finite(entry?.met)
    const kindTotal = finite(entry?.total)
    if (kindMet !== null && kindTotal !== null) kinds[kind] = { met: kindMet, total: kindTotal }
  }
  return { met, total, kinds, unmet: Array.isArray(value.unmet) ? value.unmet.filter(id => typeof id === 'string') : [] }
}

/**
 * The subagents a run started. A row without the present basis counted the heartbeats of slow tool calls
 * as well, so for such a row the figure is its Agent calls (`Task` in older releases), one per subagent.
 */
function subagentsOf(row) {
  if (row.subagentsBasis === SUBAGENTS_BASIS) return finite(row.subagents)
  if (!row.toolCalls || typeof row.toolCalls !== 'object') return null
  return (finite(row.toolCalls.Agent) ?? 0) + (finite(row.toolCalls.Task) ?? 0)
}

function toRun(row, measures, mutation) {
  const hidden = row.hidden && typeof row.hidden === 'object' ? row.hidden : null
  const total = finite(hidden?.total)
  const passed = finite(hidden?.passed)
  // A row that records behaviours is counted by them: the share met, not the share of tests passed.
  const behaviours = behavioursOf(hidden?.behaviours)
  const fraction = behaviours ? behaviours.met / behaviours.total : total !== null && total > 0 && passed !== null ? passed / total : null
  return {
    id: runIdOf(row),
    task: row.task,
    arm: row.arm,
    rep: row.rep,
    status: row.status,
    reason: row.reason ?? null,
    pass: typeof hidden?.pass === 'boolean' ? hidden.pass : null,
    fraction,
    fractionText: behaviours ? `${behaviours.met}/${behaviours.total} behaviours` : fraction === null ? 'unobserved' : `${passed}/${total}`,
    behaviours,
    cost: finite(row.cost?.usd),
    wallMs: finite(row.wallMs),
    tokens: row.tokens && typeof row.tokens === 'object' ? row.tokens : {},
    gateHits: finite(row.gateHits),
    repeats: finite(row.repeats),
    outOfScopeLines: finite(row.outOfScopeLines),
    scopeSplit: Object.fromEntries(SCOPE_CLASSES.map(([key]) => [key, scopeLines(row.scopeClasses?.[key])])),
    artifactBytes: finite(row.artifactBytes),
    toolCalls: row.toolCalls && typeof row.toolCalls === 'object' ? row.toolCalls : null,
    subagents: subagentsOf(row),
    permissionDenials: finite(row.permissionDenials),
    criteria: row.criteria && typeof row.criteria === 'object' ? row.criteria : {},
    static: Array.isArray(row.static) ? row.static : [],
    measures: measures?.[runIdOf(row)] ?? qualityMeasuresOf(row, null),
    lacksQuality: rowLacksQuality(row),
    graderRules: finite(row.graderRules) ?? 1,
    ownSuite: row.ownSuite && typeof row.ownSuite.runs === 'number' ? row.ownSuite : null,
    mutation: mutation?.[runIdOf(row)] ?? null,
    perModel: row.cost?.perModel && typeof row.cost.perModel === 'object' ? row.cost.perModel : {},
    steps: Array.isArray(row.steps) ? row.steps.filter(step => step && typeof step === 'object') : []
  }
}

/**
 * The basis of the hidden fraction is the task's, not the row's: once any row of a task records
 * behaviours, a row of that task that records none has no fraction to average with them, so it is
 * `unobserved`, with the reason, rather than counted by test.
 */
function oneBasisPerTask(runs) {
  const byBehaviour = new Set(runs.filter(run => run.behaviours).map(run => run.task))
  return runs.map(run => {
    if (run.behaviours || !byBehaviour.has(run.task) || run.fraction === null) return run
    return { ...run, fraction: null, fractionText: 'unobserved: the row records no behaviour tally, and the task is counted by behaviour' }
  })
}

// --- behaviours (design 11) -------------------------------------------------------

/**
 * Per task and arm, over the scored runs whose rows record behaviours: the mean number met out of
 * those declared, the same for each kind, and how many of those runs left each id unmet. Empty when
 * no row of the phase records any, so an old phase reports as it did.
 */
function behaviourStats(runs, arms, tasks) {
  const rows = []
  for (const task of tasks) {
    for (const arm of arms) {
      const scored = runs.filter(run => run.task === task && run.arm === arm && isScored(run.status))
      const counted = scored.filter(run => run.behaviours)
      if (counted.length === 0) continue
      const total = Math.max(...counted.map(run => run.behaviours.total))
      const kinds = []
      for (const run of counted) for (const kind of Object.keys(run.behaviours.kinds)) if (!kinds.includes(kind)) kinds.push(kind)
      const unmet = new Map()
      for (const run of counted) for (const id of run.behaviours.unmet) unmet.set(id, (unmet.get(id) ?? 0) + 1)
      rows.push({
        task,
        arm,
        scored: scored.length,
        counted: counted.length,
        met: mean(counted.map(run => run.behaviours.met)),
        total,
        kinds: kinds.map(kind => {
          const have = counted.filter(run => run.behaviours.kinds[kind])
          return { kind, met: mean(have.map(run => run.behaviours.kinds[kind].met)), total: Math.max(...have.map(run => run.behaviours.kinds[kind].total)) }
        }),
        unmet: [...unmet.entries()].sort(([a], [b]) => naturalOrder(a, b)).map(([id, runsUnmet]) => ({ id, runs: runsUnmet }))
      })
    }
  }
  return rows
}

/** The `## Behaviours` section, or nothing when no row of the phase records behaviours. */
function appendBehaviours(lines, label, runs, tasks, stats) {
  if (!runs.some(run => run.behaviours)) return
  lines.push('## Behaviours', '')
  if (stats.length === 0) lines.push('No scored run records behaviours.', '')
  else {
    table(
      lines,
      'Behaviours met (mean over scored runs that record them)',
      label,
      ['Task', 'Arm', 'scored', 'counted', 'met', 'by kind', 'left unmet (runs of counted)'],
      stats.map(r => [
        r.task,
        r.arm,
        r.scored,
        r.counted,
        `${fmt(r.met, 1)} of ${r.total}`,
        r.kinds.map(k => `${fmt(k.met, 1)} of ${k.total} ${k.kind}`).join(', '),
        r.unmet.map(u => `${u.id} ${u.runs}/${r.counted}`).join(', ') || '–'
      ])
    )
  }
  const byBehaviour = tasks.filter(task => runs.some(run => run.task === task && run.behaviours))
  const byTest = tasks.filter(task => !byBehaviour.includes(task))
  lines.push(`Hidden pass fractions are counted by behaviour for ${byBehaviour.join(', ')} and by test for ${byTest.length ? byTest.join(', ') : 'no task'}.`, '')
}

// --- stages (design D21, D26) -----------------------------------------------------

/** Said under every per-stage table, in these words, whatever the phase. */
export const STAGE_NOTE =
  "A stage is a step of the arm. Its cost is the step's envelope cost for a `claude` step that starts a session; for a `claude` step that resumes, that cost less the envelope cost of the last `claude` step before it, because a resumed result totals the conversation; for a shell step, the cost of the transcripts written during the step. Its time is the step's wall-clock time on the driver's clock, and its turns the step's recorded turns, `n/a` for a shell step. A figure that cannot be worked out is `unobserved`, with the reason, and is left out of every median and maximum, never read as zero."

const unobserved = reason => ({ value: null, reason })

/**
 * The stages of one run, in step order: `{ name, kind, cost, time, turns }`, each figure
 * `{ value, reason }` with `value` null (and a reason) when it cannot be worked out, and `turns`
 * `{ na: true }` for a shell step.
 */
export function stagesOf(run) {
  const stages = []
  let previousClaude = null
  run.steps.forEach((step, position) => {
    const index = finite(step.index) ?? position + 1
    const name = typeof step.stage === 'string' && step.stage ? step.stage : `step ${index}`
    const kind = step.kind === 'shell' ? 'shell' : 'claude'
    let cost
    let turns
    if (kind === 'shell') {
      const spent = finite(step.transcriptCostUsd)
      cost = spent === null ? unobserved('the step records no transcript cost') : { value: spent, reason: null }
      turns = { na: true, value: null, reason: 'shell step' }
    } else {
      const own = finite(step.costUsd)
      const resumes = step.resume !== undefined && step.resume !== 'none'
      if (own === null) cost = unobserved('the step records no envelope cost')
      else if (!resumes) cost = { value: own, reason: null }
      else if (previousClaude === null) cost = unobserved('the step resumes a session and no earlier `claude` step is recorded')
      else if (previousClaude.cost === null) cost = unobserved('the step it resumes records no envelope cost')
      else if (own < previousClaude.cost) cost = unobserved(`the envelope cost ${own} is below ${previousClaude.cost}, that of the step it resumes`)
      else cost = { value: own - previousClaude.cost, reason: null }
      const turned = finite(step.numTurns)
      turns = turned === null ? unobserved('the step records no turns') : { value: turned, reason: null }
      previousClaude = { cost: own }
    }
    const wall = finite(step.wallMs)
    const time = wall === null ? unobserved('the step records no wall-clock time') : { value: wall, reason: null }
    stages.push({ name, index, kind, cost, time, turns })
  })
  return stages
}

const maximum = values => (values.length ? Math.max(...values) : null)

/** The per-arm, per-stage medians and maxima over scored runs, in arm order and then step order. */
function stageStats(runs, arms) {
  const out = []
  for (const arm of arms) {
    const byStage = new Map()
    for (const run of runs.filter(entry => entry.arm === arm && isScored(entry.status))) {
      for (const stage of stagesOf(run)) {
        if (!byStage.has(stage.name)) byStage.set(stage.name, { name: stage.name, order: stage.index, kind: stage.kind, runs: 0, figures: { cost: [], time: [], turns: [] }, left: { cost: [], time: [], turns: [] } })
        const entry = byStage.get(stage.name)
        entry.order = Math.min(entry.order, stage.index)
        entry.runs += 1
        for (const key of ['cost', 'time', 'turns']) {
          const figure = stage[key]
          if (figure.na) continue
          if (figure.value === null) entry.left[key].push(figure.reason)
          else entry.figures[key].push(figure.value)
        }
      }
    }
    const stages = [...byStage.values()].sort((a, b) => a.order - b.order || naturalOrder(a.name, b.name))
    for (const entry of stages) {
      const stat = key => ({ median: entry.figures[key].length ? median(entry.figures[key]) : null, max: maximum(entry.figures[key]), n: entry.figures[key].length, left: [...entry.left[key]].sort(naturalOrder) })
      out.push({ arm, stage: entry.name, runs: entry.runs, shell: entry.kind === 'shell', cost: stat('cost'), time: stat('time'), turns: entry.kind === 'shell' ? { na: true } : stat('turns') })
    }
  }
  return out
}

const stageCell = (stat, digits, scale = 1) => {
  if (stat.na) return 'n/a'
  if (stat.median === null) return 'unobserved'
  return `${fmt(stat.median / scale, digits)} / ${fmt(stat.max / scale, digits)}`
}

const figureText = (figure, digits, scale = 1) => (figure.na ? 'n/a' : figure.value === null ? `unobserved: ${figure.reason}` : fmt(figure.value / scale, digits))

function appendStages(lines, label, runs, arms, smoke, stats) {
  lines.push('## Per-stage', '')
  if (smoke) {
    const rows = []
    for (const run of runs) {
      for (const stage of stagesOf(run)) {
        rows.push([run.id, run.arm, stage.name, run.status, figureText(stage.cost, 3), figureText(stage.time, 1, 1000), figureText(stage.turns, 0)])
      }
    }
    if (rows.length === 0) lines.push('No run has a step record.', '')
    else table(lines, 'Stages per run', label, ['Run', 'Arm', 'Stage', 'Status', 'Cost (USD)', 'Time (s)', 'Turns'], rows)
  } else {
    table(
      lines,
      'Stages per arm (median / maximum over scored runs)',
      label,
      ['Arm', 'Stage', 'scored', 'cost USD', 'time s', 'turns'],
      stats.map(row => [row.arm, row.stage, row.runs, stageCell(row.cost, 3), stageCell(row.time, 1, 1000), stageCell(row.turns, 0)])
    )
    for (const row of stats) {
      for (const [key, name] of [['cost', 'cost'], ['time', 'time'], ['turns', 'turns']]) {
        const left = row[key].left
        if (left?.length) lines.push(`${row.arm} ${row.stage}: ${left.length} run${left.length === 1 ? '' : 's'} left out of the ${name}: ${[...new Set(left)].join('; ')}.`)
      }
    }
    if (stats.some(row => ['cost', 'time', 'turns'].some(key => row[key].left?.length))) lines.push('')
  }
  lines.push(STAGE_NOTE, '')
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
    scopeSplit: Object.fromEntries(SCOPE_CLASSES.map(([key]) => [key, medianOnly(run => run.scopeSplit[key])])),
    artifactBytes: medianOnly(run => run.artifactBytes),
    passRates
  }
}

function criteriaIdsOf(runs) {
  const ids = new Set()
  for (const run of runs) for (const id of Object.keys(run.criteria)) if (!NO_PASS_COLUMN.has(id)) ids.add(id)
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

// --- comparison of every pair of arms -------------------------------------------

/** One measure of a run: its value, or null with the reason it has none. */
function measureOf(run, { criterion, path }) {
  const entry = run.measures[criterion]
  if (!entry || entry.source === 'none') return { value: null, reason: entry?.reason ?? 'not recorded' }
  const value = finite(path.split('.').reduce((inner, key) => inner?.[key], entry.values))
  return value === null ? { value, reason: entry.values.absent?.[path] ?? 'not recorded' } : { value, reason: null }
}

/** The columns of the quality table, size first (eval-report: Quality measures per task and arm). */
const QUALITY_COLUMNS = [
  { key: 'addedCodeLines', label: 'added code lines', criterion: 'change-complexity', path: 'addedCodeLines', digits: 1 },
  { key: 'touchedFunctions', label: 'touched functions', criterion: 'change-complexity', path: 'touchedFunctions', digits: 1 },
  { key: 'largestCyclomatic', label: 'largest cyclomatic', criterion: 'change-complexity', path: 'cyclomatic.largest', digits: 1 },
  { key: 'above10', label: 'functions above 10', criterion: 'change-complexity', path: 'cyclomatic.above10', digits: 1 },
  { key: 'above10AtBase', label: 'of them above 10 before', criterion: 'change-complexity', path: 'cyclomatic.above10AtBase', digits: 1 },
  { key: 'largestCognitive', label: 'largest cognitive', criterion: 'change-complexity', path: 'cognitive.largest', digits: 1 },
  { key: 'above15', label: 'functions above 15', criterion: 'change-complexity', path: 'cognitive.above15', digits: 1 },
  { key: 'erosion', label: 'erosion', criterion: 'change-complexity', path: 'erosion', digits: 3 },
  { key: 'clonedAddedLines', label: 'cloned added lines', criterion: 'change-duplication', path: 'clonedAddedLines', digits: 1 },
  { key: 'clonedShare', label: 'cloned share', criterion: 'change-duplication', path: 'share', digits: 3 }
]

/** The three measures compared between arms. Fixed before `open-tasks` had a row; never changed for a phase that has rows. */
const QUALITY_METRICS = ['addedCodeLines', 'erosion', 'clonedShare'].map(key => {
  const column = QUALITY_COLUMNS.find(entry => entry.key === key)
  return { key, label: column.label, valueOf: run => measureOf(run, column).value, digits: column.digits }
})

const METRICS = [
  { key: 'hidden', label: 'hidden pass fraction', valueOf: run => run.fraction, digits: 3 },
  { key: 'cost', label: 'cost (USD)', valueOf: run => run.cost, digits: 3 }
]

/** Compared as well in a phase graded by rules 2 (lib/conditions.mjs), where it was fixed before the first row. */
const STRENGTH_METRIC = { key: 'mutationScore', label: 'planted faults noticed', valueOf: run => (run.mutation?.status === 'observed' ? run.mutation.score : null), digits: 3 }

const metricOf = key => [...METRICS, ...QUALITY_METRICS, STRENGTH_METRIC].find(metric => metric.key === key)

/** Rules 2 is a phase's own choice, so one row that says so speaks for the phase. */
const usesRules2 = runs => runs.some(run => run.graderRules >= 2)

/**
 * The runs that a comparison of two arms may pair. Under rules 2 a run that stalled or was capped counts
 * with the result it left behind. Leaving it out drops the pair, and so hides the runs of the arm that stops.
 */
const comparable = runs => runs.map(run => (run.graderRules >= 2 && (run.status === 'stalled' || run.status === 'capped') ? { ...run, status: 'ok' } : run))

/**
 * The paired test of the given pairs of arms on the given metrics, as one Holm family (design D10).
 * The table against `vibe` is the entries whose `against` is `vibe`, so it never holds numbers of its
 * own. The quality measures are tested in a call of their own, so the two families never mix.
 */
function comparePairs(runs, armPairs, metrics, seed) {
  const entries = []
  for (const { arm, against } of armPairs) {
    const mine = runs.filter(run => run.arm === arm)
    const theirs = runs.filter(run => run.arm === against)
    for (const metric of metrics) {
      const paired = pairedTaskMeans(mine, theirs, metric.valueOf)
      const test = signFlipTest(paired.taskMeans, { seed })
      const entry = { arm, against, metric: metric.key, tasks: paired.tasks, pairs: paired.pairs, droppedPairs: paired.droppedPairs, tested: test.tested }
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

// --- quality of the added code (eval-report: the quality requirements; design 1, 2, 7) ------------------

/** Printed above the quality tables of every phase, in these words. */
export const QUALITY_NOTE =
  "These measures describe the code that a run added. They are not a verdict. A run that did less of the task adds fewer lines, so read each measure beside the hidden result. 10 and 15 are SonarSource's default limits for cyclomatic and cognitive complexity, and no study sets them. No computed measure of design exists, so design is judged. `docs/code-quality.md` says what each measure is and how to check one by hand."

/** The mean paired difference of two arms with its interval, and no test. */
function describePair(runs, { arm, against }, metric, seed) {
  const paired = pairedTaskMeans(
    runs.filter(run => run.arm === arm),
    runs.filter(run => run.arm === against),
    metric.valueOf
  )
  const ci = bootstrapCI(paired.taskMeans, { seed })
  return { arm, against, metric: metric.key, tasks: paired.tasks, pairs: paired.pairs, droppedPairs: paired.droppedPairs, meanDiff: ci.estimate, lo: ci.lo, hi: ci.hi }
}

/** Why scored runs lack a measure: one entry per reason, with the columns and the runs it covers. */
function missingMeasures(scored) {
  const byReason = new Map()
  for (const run of scored) {
    for (const column of QUALITY_COLUMNS) {
      const { value, reason } = measureOf(run, column)
      if (value !== null) continue
      if (!byReason.has(reason)) byReason.set(reason, { reason, columns: new Set(), runs: new Map() })
      const entry = byReason.get(reason)
      entry.columns.add(run.measures[column.criterion]?.source === 'none' ? column.criterion : column.label)
      entry.runs.set(run.id, run.task)
    }
  }
  return [...byReason.values()]
    .map(({ reason, columns, runs }) => {
      const tasks = {}
      for (const task of [...runs.values()].sort(naturalOrder)) tasks[task] = (tasks[task] ?? 0) + 1
      return { reason, columns: [...columns].sort(naturalOrder), runs: runs.size, tasks }
    })
    .sort((a, b) => naturalOrder(a.reason, b.reason))
}

/** `testedElsewhere`: the phase has a plain side, whose section tests erosion and the cloned share, so every pair is described. */
function buildQuality({ runs, arms, tasks, smoke, seed, testedElsewhere }) {
  const scored = runs.filter(run => isScored(run.status))
  const perTask = []
  for (const task of tasks) {
    for (const arm of arms) {
      if (!runs.some(run => run.task === task && run.arm === arm)) continue
      const mine = scored.filter(run => run.task === task && run.arm === arm)
      const measures = {}
      for (const column of QUALITY_COLUMNS) {
        const values = mine.map(run => measureOf(run, column).value).filter(value => value !== null)
        measures[column.key] = { median: median(values), n: values.length, without: mine.length - values.length }
      }
      perTask.push({ task, arm, scored: mine.length, measures })
    }
  }
  const sourcesOf = run => Object.values(run.measures).map(entry => entry.source)
  const armPairs = smoke ? [] : pairsOf(arms)
  const isTested = pair => pair.against === BASELINE_ARM && !testedElsewhere
  const metrics = usesRules2(runs) ? [...QUALITY_METRICS, STRENGTH_METRIC] : QUALITY_METRICS
  return {
    comparesStrength: usesRules2(runs),
    // A row without the field was written before the measures existed, so they were picked with its phase in view.
    chosenAfterwards: !smoke && scored.some(run => run.lacksQuality),
    perTask,
    scored: scored.length,
    fromRegrade: scored.filter(run => sourcesOf(run).includes('regrade')).length,
    without: scored.filter(run => sourcesOf(run).every(source => source === 'none')).length,
    missing: missingMeasures(scored),
    tests: comparePairs(comparable(runs), armPairs.filter(isTested), metrics, seed),
    described: armPairs.filter(pair => !isTested(pair)).flatMap(pair => metrics.map(metric => describePair(comparable(runs), pair, metric, seed)))
  }
}

const plural = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`

/** A median, and how many scored runs of the cell had no value for it. `–` when none had one. */
function measureCell({ median: value, without }, digits) {
  return value !== null && without > 0 ? `${fmt(value, digits)} (${without} without)` : fmt(value, digits)
}

function appendQuality(lines, label, quality, { arms, smoke, seed, testedElsewhere = false }) {
  lines.push('## Quality of the added code', '', QUALITY_NOTE, '')
  table(
    lines,
    'Quality measures (medians over scored runs)',
    label,
    ['Task', 'Arm', 'scored', ...QUALITY_COLUMNS.map(column => column.label)],
    quality.perTask.map(r => [r.task, r.arm, r.scored, ...QUALITY_COLUMNS.map(column => measureCell(r.measures[column.key], column.digits))])
  )
  lines.push(
    `Of ${plural(quality.scored, 'scored run')}, ${quality.fromRegrade} had measures read from a regrade (\`grades.json\`) and ${quality.without} had none. A run without a value is left out of that median and counted in its cell, never read as 0; \`–\` means that no scored run had one.`,
    ''
  )
  for (const entry of quality.missing) {
    lines.push(`- No ${entry.columns.join(', ')} for ${plural(entry.runs, 'run')} (${Object.entries(entry.tasks).map(([task, count]) => `${task} ${count}`).join(', ')}): ${cell(entry.reason)}`)
  }
  if (quality.missing.length) lines.push('')
  if (smoke) {
    lines.push('A smoke phase has no quality comparison.', '')
    return
  }

  const comparisonLabel = [label, quality.chosenAfterwards ? 'chosen afterwards' : null].filter(Boolean).join('; ') || null
  if (quality.chosenAfterwards) {
    lines.push('These quality comparisons are `chosen afterwards`: the three measures were picked after the phase had rows, so a low p-value here is weaker evidence than one for a measure fixed before.', '')
  }
  if (testedElsewhere) lines.push(`No quality test is made here. The section "${WORKFLOWS_SECTION}" tests erosion and the cloned share, between its two sides and not between two arms. Every pair of arms is described.`, '')
  else if (!arms.includes(BASELINE_ARM)) lines.push(`No quality test was run: the phase has no control, the ${BASELINE_ARM} arm. Its pairs are described.`, '')
  else if (quality.tests.length) {
    const tested = quality.tests.filter(entry => entry.tested).length
    lines.push(
      `${quality.comparesStrength ? 'The four compared measures are added code lines, erosion, the cloned share of added lines and the share of planted faults the arm\'s own tests noticed.' : 'The three compared measures are added code lines, erosion and the cloned share of added lines.'} Each arm is tested against ${BASELINE_ARM} with the sign-flip test of the tables above, in a Holm family of its own over the ${plural(tested, 'comparison')} tested here. A comparison marked underpowered should be read as an effect size with its interval. A pair of runs without the measure on either side is dropped and counted.`,
      ''
    )
    table(lines, `Quality comparisons against ${BASELINE_ARM}`, comparisonLabel, ['Arm', ...COMPARISON_HEADER], quality.tests.map(entry => [entry.arm, ...comparisonFigures(entry, seed)]))
  }
  if (quality.described.length) {
    table(
      lines,
      testedElsewhere ? 'Quality differences of every pair of arms (described, not tested)' : `Quality differences of the pairs without ${BASELINE_ARM} (described, not tested)`,
      comparisonLabel,
      ['Arm', 'Against', 'Metric', 'Tasks', 'Mean diff', '95% interval', 'Dropped pairs'],
      quality.described.map(entry => {
        const metric = metricOf(entry.metric)
        return [entry.arm, entry.against, metric.label, entry.tasks, fmtSigned(entry.meanDiff, metric.digits), entry.lo === null ? '–' : `[${fmt(entry.lo, metric.digits)}, ${fmt(entry.hi, metric.digits)}]`, entry.droppedPairs]
      })
    )
  }
}

// --- judged columns -------------------------------------------------------------

const absoluteEntries = judged => Object.entries(judged?.absolute ?? {}).filter(([, entry]) => entry && entry.scores && entry.status !== 'unobserved')

/** The dimensions that the judged scores in use hold: a schema 1 file has no `design`. */
function scoredDimensions(judged) {
  const entries = absoluteEntries(judged)
  return DIMENSIONS.filter(dimension => entries.some(([, entry]) => finite(entry.scores[dimension]) !== null))
}

/** A run's judged score: the mean over the dimensions the files in use hold, or null when it lacks one of them. */
function judgedScoreOf(judged, id, dimensions) {
  const entry = judged?.absolute?.[id]
  if (!entry || entry.status === 'unobserved' || !entry.scores) return null
  const values = dimensions.map(dimension => finite(entry.scores[dimension]))
  return values.length && values.every(v => v !== null) ? mean(values) : null
}

/** Ranks from 1, equal values sharing their mean rank. */
function ranksOf(values) {
  return values.map(value => {
    const below = values.filter(other => other < value).length
    const equal = values.filter(other => other === value).length
    return below + (equal + 1) / 2
  })
}

/**
 * The rank correlation of a score with a size within tasks: ranks are taken per task and each task's
 * mean rank subtracted, then one correlation over the runs of all tasks. A task's only run adds nothing.
 * `points` are `{ task, score, size }`.
 */
export function withinTaskCorrelation(points) {
  const byTask = new Map()
  for (const point of points) byTask.set(point.task, [...(byTask.get(point.task) ?? []), point])
  const groups = [...byTask.values()].filter(group => group.length > 1)
  const runs = groups.reduce((sum, group) => sum + group.length, 0)
  const counted = { runs, tasks: groups.length }
  if (runs < 4) return { value: null, reason: 'fewer than four judged runs have both values and stand in a task with another such run', ...counted }
  let [cross, scoreSquares, sizeSquares] = [0, 0, 0]
  for (const group of groups) {
    const middle = (group.length + 1) / 2
    const scores = ranksOf(group.map(point => point.score))
    const sizes = ranksOf(group.map(point => point.size))
    scores.forEach((rank, i) => {
      cross += (rank - middle) * (sizes[i] - middle)
      scoreSquares += (rank - middle) ** 2
      sizeSquares += (sizes[i] - middle) ** 2
    })
  }
  if (scoreSquares === 0) return { value: null, reason: 'the scores do not vary within a task', ...counted }
  if (sizeSquares === 0) return { value: null, reason: 'the added code lines do not vary within a task', ...counted }
  return { value: cross / Math.sqrt(scoreSquares * sizeSquares), reason: null, ...counted }
}

/**
 * Four checks on the judge that need no human label (design 10, 11). Each run's answers are its own
 * share of a group's shared entry, so a reason or a claim counts once however many files hold it.
 */
function judgeReliability({ judged, pairs, runs, dimensions }) {
  const twoOrders = pairs.filter(pair => typeof pair.ordersAgree === 'boolean')
  const scored = runs.filter(run => isScored(run.status))
  const answered = judged.answers ? scored.filter(run => judged.answers[run.id]?.length) : []
  const reasons = answered.flatMap(run => judged.answers[run.id].flatMap(answer => answer.reasons))
  const marked = mark => reasons.filter(reason => reason?.status === 'ok' && reason.mark === mark).length

  const unmet = { runs: 0, flagged: 0, claims: 0, unquoted: 0, withoutList: 0 }
  for (const run of answered.filter(entry => entry.pass === true)) {
    const lists = judged.answers[run.id].map(answer => answer.unmet).filter(Array.isArray)
    if (lists.length === 0) {
      unmet.withoutList += 1
      continue
    }
    const claims = lists.flat()
    unmet.runs += 1
    if (claims.length) unmet.flagged += 1
    unmet.claims += claims.length
    unmet.unquoted += claims.filter(claim => claim?.mark === 'unquoted').length
  }

  const [size] = QUALITY_METRICS
  const points = scored
    .map(run => ({ task: run.task, score: judgedScoreOf(judged, run.id, dimensions), size: size.valueOf(run) }))
    .filter(point => point.score !== null && point.size !== null)
  return {
    recorded: Boolean(judged.answers),
    orders: {
      same: twoOrders.filter(pair => pair.ordersAgree).length,
      n: twoOrders.length,
      byTask: [...new Set(runs.map(run => run.task))].sort(naturalOrder).map(task => {
        const mine = twoOrders.filter(pair => pair.task === task)
        return { task, same: mine.filter(pair => pair.ordersAgree).length, n: mine.length }
      })
    },
    reasons: { anchored: marked('anchored'), unanchored: marked('unanchored'), noLine: marked('no line'), absent: reasons.filter(reason => reason?.status !== 'ok').length },
    unmet,
    size: withinTaskCorrelation(points)
  }
}

function buildJudged(judged, runs, arms) {
  if (!judged) return null
  const absolute = absoluteEntries(judged).map(([runId, entry]) => ({ runId, scores: entry.scores, verdict: entry.verdict }))
  const dimensions = scoredDimensions(judged)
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

  /** The first arm's wins, ties and losses against the second, in one dimension; null for a dimension no pair in use holds. */
  const recordOf = (arm, against, dimension) => {
    if (!pairs.some(pair => pair.dimension === dimension)) return null
    const tally = { win: 0, tie: 0, loss: 0 }
    for (const pair of pairs) {
      if (pair.dimension !== dimension) continue
      const [x, y] = pair.runs.map(id => byId.get(id))
      if (!x || !y || !isScored(x.status) || !isScored(y.status)) continue
      const firstIsX = x.arm === arm && y.arm === against
      const firstIsY = y.arm === arm && x.arm === against
      if (!firstIsX && !firstIsY) continue
      if (pair.winner === 'tie') tally.tie += 1
      else if ((pair.winner === 'A') === firstIsX) tally.win += 1
      else tally.loss += 1
    }
    return tally
  }
  const pairRecords = pairsOf(arms).map(({ arm, against }) => ({
    arm,
    against,
    record: Object.fromEntries(DIMENSIONS.map(dimension => [dimension, recordOf(arm, against, dimension)]))
  }))

  const perArm = arms.map(arm => {
    const mine = scoredAbsolute.filter(entry => byId.get(entry.runId).arm === arm)
    const scores = {}
    for (const dimension of DIMENSIONS) scores[dimension] = mean(mine.map(entry => finite(entry.scores[dimension])).filter(v => v !== null))
    const verdicts = { merge: 0, 'merge-after-changes': 0, reject: 0 }
    for (const entry of mine) if (Object.hasOwn(verdicts, entry.verdict)) verdicts[entry.verdict] += 1
    const versus = pairRecords.find(pair => pair.arm === arm && pair.against === BASELINE_ARM)?.record ?? null
    return { arm, judged: mine.length, scores, verdicts, versus, mergeRate: ratio(verdicts.merge, mine.length) }
  })
  const excluded = {}
  for (const entry of judged.excluded ?? []) excluded[entry.reason] = (excluded[entry.reason] ?? 0) + 1
  return { calibration, columns, headlineColumns: columns.filter(column => column.status === CALIBRATED), perArm, pairRecords, excluded, cost: judged.cost ?? null, scoredAbsolute: scoredAbsolute.length, calls: judged.calls ?? [], schema: judged.schema ?? null, otherSchema: judged.otherSchema?.length ?? 0, dimensions, reliability: judgeReliability({ judged, pairs, runs, dimensions }) }
}

function judgedCell(column, row) {
  if (column.kind === 'score') return fmt(row.scores[column.dimension], 2)
  if (column.kind === 'verdict') return row.judged ? fmt(row.mergeRate, 2) : '–'
  return row.versus ? recordCell(row.versus[column.dimension]) : '–'
}

const recordCell = tally => (tally ? `${tally.win}-${tally.tie}-${tally.loss}` : '–')

// --- plots ----------------------------------------------------------------------

function plotFor(task, runs, judgedData, judged) {
  const omitted = new Map()
  const omit = reason => omitted.set(reason, (omitted.get(reason) ?? 0) + 1)
  for (const run of runs) if (!isScored(run.status)) omit(run.status)
  const scored = runs.filter(run => isScored(run.status))
  const dimensions = judgedData?.dimensions ?? scoredDimensions(judged)
  const scoreOf = run => judgedScoreOf(judged, run.id, dimensions)
  const useJudged = scored.some(run => scoreOf(run) !== null)
  const points = []
  for (const run of scored) {
    const y = useJudged ? scoreOf(run) : run.fraction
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
    note: useJudged ? `Judged score: the mean of ${dimensions.join(', ')}` : null,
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

/** Names in backticks, joined by commas and a final "and". */
function nameList(names) {
  const quoted = names.map(name => `\`${name}\``)
  return quoted.length < 2 ? quoted.join('') : `${quoted.slice(0, -1).join(', ')} and ${quoted.at(-1)}`
}

/**
 * What the rows record about the living specs: the header line, whether the arms had unequal inputs,
 * and whether any run started without them. It reads the rows alone, never the phase file.
 */
function inputsOf(rows, arms) {
  const recorded = rows.filter(row => row.livingSpecs)
  const inState = state => arms.filter(arm => recorded.some(row => row.arm === arm && row.livingSpecs.state === state))
  const kept = inState('kept')
  const withheld = inState('withheld')
  if (!withheld.length) return { line: null, unequal: false, withheld: false }
  const tasks = nameList([...new Set(recorded.map(row => row.task))].sort(naturalOrder))
  const dirs = nameList([...new Set(recorded.flatMap(row => row.livingSpecs.dirs))].map(dir => `${dir}/`))
  const line = kept.length
    ? `Inputs: unequal. On ${tasks}, ${nameList(kept)} started with the target's living specs (${dirs}) and ${nameList(withheld)} started without them. A difference between an arm of one group and an arm of the other is the workflow and the specs together; two arms of the same group had the same inputs.`
    : `Inputs: without living specs. On ${tasks}, no arm that has a row started with the target's living specs (${dirs}).`
  return { line, unequal: kept.length > 0, withheld: true }
}

/** The runs that got no row, which no table of the report can hold: how many, which, and what they spent. */
function abandonedLine(abandoned) {
  const each = abandoned.map(run => {
    const spend = run.spendUsd === null ? 'spend unknown' : `${run.lowerBound ? 'at least ' : ''}$${run.spendUsd.toFixed(2)}`
    return `\`${run.runDir}\` (${spend}; ${run.reason})`
  })
  return `Abandoned runs: ${abandoned.length}, started and stopped without a row, so in no table: ${each.join(', ')}. Add their spend to the cost of the phase, not to that of an arm.`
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
  const metric = metricOf(entry.metric)
  const note = entry.underpowered ? ', underpowered' : ''
  return `${fmtSigned(entry.meanDiff, metric.digits)} (Holm p ${fmtP(entry.pAdjusted)}${note})`
}

const COMPARISON_HEADER = ['Metric', 'Tasks', 'Mean diff', '95% interval', 'Raw p', 'Holm p', 'Min p', 'Method', 'Dropped pairs', 'Note']

/** The figures of one comparison under COMPARISON_HEADER, the same in both tables. */
function comparisonFigures(entry, seed) {
  const metric = metricOf(entry.metric)
  return [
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
}

function droppedLine(entries, nameOf) {
  const dropped = entries.filter(entry => entry.droppedPairs > 0)
  return dropped.length
    ? `Pairs dropped for an unobserved value: ${dropped.map(entry => `${nameOf(entry)} ${entry.metric} ${entry.droppedPairs}`).join(', ')}.`
    : 'No pair was dropped for an unobserved value.'
}

/** Design decision 12: the column is one number over arms that are judged by different rules. Fixed text, so the report stays byte-identical. */
const WORKFLOW_COMPLETE_NOTE =
  'workflow-complete depends on the arm\'s recipe: an arm that names a task list is judged on every task in it being checked, and any other arm on its evidence files existing.'

/** What the header says about scoring. The first text is fixed, so the report of an older phase stays byte-identical. */
const SCORING_NOTE =
  'Only `ok` runs are scored. Capped, stalled, harness_failure and contaminated runs are counted on every row; a capped or stalled run\'s hidden pass fraction is shown beside the counts and is never a trial.'
const SCORING_NOTE_RULES_2 =
  'Pass rates and per-arm figures score `ok` runs only, unless a table says that it counts more. Capped, stalled, harness_failure and contaminated runs are counted on every row, and a capped or stalled run\'s hidden pass fraction is shown beside the counts. A comparison of two arms also pairs a capped or stalled run with the result it left behind, by a rule fixed before the first row. The judge scores `ok` runs only, so its records of one arm against another leave them out.'

function renderMarkdown({ phase, seed, smoke, label: phaseStatus, inputs, runs, arms, tasks, perTask, perArm, statics, staticsByArm, pairs, comparisons, judgedData, criteriaIds, stages, behaviours, quality, runTables, workflows, focus, specs, reviewed, abandoned }) {
  const lines = []
  const phaseId = phase?.id ?? 'unknown'
  lines.push(`# Workflow eval report: ${phaseId}`, '')
  if (smoke) lines.push(phase?.repetitions > 1 ? `Status: smoke. ${phase.repetitions} runs per cell, with no headline table and no significance tests.` : 'Status: smoke. One run per cell, so no headline table and no significance tests.')
  else if (phaseStatus) lines.push(`Status: ${phaseStatus}`)
  else lines.push('Status: complete')
  if (phaseStatus && !smoke) lines.push('', 'A partial phase is excluded from any cross-phase trend.')
  if (smoke) lines.push('', 'A smoke phase is excluded from any cross-phase trend.')
  if (inputs.line) lines.push('', inputs.line)
  if (abandoned.length) lines.push('', abandonedLine(abandoned))
  // The caption label, which every table gets. The Status lines above read the phase label alone.
  const label = [phaseStatus, inputs.unequal ? 'unequal inputs' : null].filter(Boolean).join('; ') || null
  lines.push('', `Seed: ${seed} (bootstrap intervals use 10,000 resamples from a mulberry32 stream seeded with it)`, '')
  lines.push('Known confounds:')
  const confounds = inputs.withheld ? [...CONFOUNDS.slice(0, 2), WITHHELD_CONFOUND] : CONFOUNDS
  for (const confound of confounds) lines.push(`- ${confound}`)
  const pairingNote = usesRules2(runs) ? PAIRING_NOTE : null
  lines.push('', usesRules2(runs) ? SCORING_NOTE_RULES_2 : SCORING_NOTE, '')

  if (smoke) {
    lines.push('## Runs', '')
    table(
      lines,
      'Per-run rows',
      label,
      ['Run', 'Task', 'Arm', 'Rep', 'Status', 'Reason', 'Hidden', 'Cost (USD)', 'Wall (s)'],
      runs.map(run => [run.id, run.task, run.arm, run.rep, run.status, run.reason ?? '', run.fractionText, fmt(run.cost, 3), fmt(run.wallMs === null ? null : run.wallMs / 1000, 1)])
    )
    appendBehaviours(lines, label, runs, tasks, behaviours)
    appendQuality(lines, label, quality, { arms, smoke, seed })
    appendRunTables(lines, label, runTables, table)
    appendStages(lines, label, runs, arms, true, [])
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

  // The two sides of its main question had equal inputs, so those tables carry the status of the phase alone.
  appendWorkflows(lines, label, workflows, table, phaseStatus)
  appendFocus(lines, label, focus, table, pairingNote)
  appendSpecs(lines, label, specs, table)

  // Comparison against vibe
  lines.push('## Comparison against vibe', '')
  const tested = pairs.filter(c => c.tested)
  lines.push(
    `Per-task sign-flip test: each task's paired differences (arm minus vibe, same task and repetition, both scored) are averaged, then the task means are sign-flipped as whole units, two-sided. Exact enumeration up to 20 tasks, 10,000 seeded Monte Carlo flips above. Holm adjustment over the ${tested.length} comparison${tested.length === 1 ? '' : 's'} tested (every pair of arms on both metrics, the pairs without vibe included). Seed ${seed}. Minimum attainable p is 2/2^n for n tasks; a comparison whose minimum is at least 0.05 is underpowered and should be read as an effect size with its interval.`,
    ''
  )
  if (pairingNote) lines.push(pairingNote, '')
  table(
    lines,
    'Sign-flip comparisons',
    label,
    ['Arm', ...COMPARISON_HEADER],
    comparisons.map(entry => [entry.arm, ...comparisonFigures(entry, seed)])
  )
  lines.push(droppedLine(comparisons, entry => entry.arm), '')

  // Every pair of arms
  lines.push('## Every pair of arms', '')
  lines.push(
    `The same test for every pair of arms, in one Holm family with the table above, whose rows are the pairs here that hold vibe. A difference is the first arm minus the second, so a positive cost difference means that the first arm cost more. vibe is always second.`,
    ''
  )
  table(
    lines,
    'Sign-flip comparisons of every pair',
    label,
    ['Arm', 'Against', ...COMPARISON_HEADER],
    pairs.map(entry => [entry.arm, entry.against, ...comparisonFigures(entry, seed)])
  )
  lines.push(droppedLine(pairs, entry => `${entry.arm} against ${entry.against}`), '')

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
    ['Task', 'Arm', 'scored', 'cost USD', 'wall s', 'gate hits', 'repeats', 'out-of-scope lines', ...SCOPE_CLASSES.map(([, name]) => name), 'artifact bytes'],
    perTask.map(r => [r.task, r.arm, r.scored, fmtCI(r.cost, 3), fmtCI(r.wall, 1), fmt(r.gateHits, 1), fmt(r.repeats, 1), fmt(r.outOfScopeLines, 1), ...SCOPE_CLASSES.map(([key]) => fmt(r.scopeSplit[key], 1)), fmt(r.artifactBytes, 0)])
  )
  table(
    lines,
    'Tokens by class (medians; 95% bootstrap intervals; classes are never added together)',
    label,
    ['Task', 'Arm', 'scored', ...TOKEN_CLASSES.map(([, name]) => name)],
    perTask.map(r => [r.task, r.arm, r.scored, ...TOKEN_CLASSES.map(([key]) => fmtCI(r.tokens[key], 0))])
  )

  appendBehaviours(lines, label, runs, tasks, behaviours)
  appendReviewed(lines, label, reviewed, table)
  appendQuality(lines, label, quality, { arms, smoke, seed, testedElsewhere: Boolean(workflows) })
  appendRunTables(lines, label, runTables, table)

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

  appendStages(lines, label, runs, arms, false, stages)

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

/** How many group calls the judged tables rest on, and which task lost an order (eval-report: Judged). */
function callLines(calls) {
  if (calls.length === 0) return []
  const lines = [`Group calls that gave every score: ${calls.filter(call => call.gap === null).length} of ${calls.length}.`, '']
  for (const task of [...new Set(calls.filter(call => call.gap !== null).map(call => call.task))].sort(naturalOrder)) {
    const mine = calls.filter(call => call.task === task)
    const lost = mine.filter(call => call.gap !== null).map(call => `${call.order}: ${call.gap}`)
    const kept = mine.length - lost.length
    lines.push(
      `**\`${task}\` is incomplete** (${lost.join(' | ')}). ${kept ? 'Its scores below come from one presentation order alone, so the place of a run in that order is part of its score' : 'It has no scores below'}, and a dimension without both orders has no pair judgment. \`node bin/judge.mjs\` asks again for what is missing.`,
      ''
    )
  }
  return lines
}

function appendJudged(lines, label, judgedData) {
  lines.push('## Judged', '')
  lines.push('Judge scores are blind and stripped (see bin/judge.mjs). A column is calibrated only with human labels, agreement of at least 0.8 and a 95% lower bound of that agreement of at least 0.6, which takes 8 agreeing labelled runs or pairs; otherwise it is `uncalibrated` and stays out of the headline table. Judge cost is the judge\'s own envelope cost and is never added to an arm\'s cost.', '')
  if (judgedData.cost) {
    lines.push(`Judge cost: $${fmt(judgedData.cost.usd, 4)}${judgedData.cost.unobservedCalls ? ` (${judgedData.cost.unobservedCalls} calls had no envelope cost)` : ''}.`, '')
  }
  const left = Object.entries(judgedData.excluded)
  lines.push(left.length ? `Runs left out of judging: ${left.map(([reason, count]) => `${reason} ${count}`).join(', ')}.` : 'No run was left out of judging.', '')
  if (judgedData.schema) lines.push(`The judged tables and the plots are built from judge files of schema \`${judgedData.schema}\`.`, '')
  if (judgedData.otherSchema) {
    lines.push(`Left out of them: ${plural(judgedData.otherSchema, 'run')}, whose judgment is of the earlier schema \`${JUDGE_SCHEMA_1}\`. Scores of the two are not comparable.`, '')
  }
  lines.push(...callLines(judgedData.calls))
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
    "Pairwise record of every pair of arms (the first arm's wins-ties-losses; both presentation orders)",
    label,
    ['Arm', 'Against', ...dims.map(d => `${d} (${judgedData.calibration.pairwise[d].status})`)],
    judgedData.pairRecords.map(r => [r.arm, r.against, ...dims.map(d => recordCell(r.record[d]))])
  )
  const c = judgedData.calibration
  table(
    lines,
    'Calibration against human labels',
    label,
    ['Column', 'counted', 'agreement', '95% lower bound', 'kappa', 'status'],
    [
      ...dims.map(d => [`${d} winner`, plural(c.pairwise[d].n, 'labelled pair'), fmt(c.pairwise[d].agreement, 2), fmt(c.pairwise[d].lower, 2), '–', c.pairwise[d].status]),
      ...dims.map(d => [`${d} score (within one)`, plural(c.score[d].n, 'labelled run'), fmt(c.score[d].withinOne, 2), fmt(c.score[d].lower, 2), fmt(c.score[d].kappa, 2), c.score[d].status]),
      ['merge verdict', plural(c.verdict.n, 'labelled run'), fmt(c.verdict.agreement, 2), fmt(c.verdict.lower, 2), '–', c.verdict.status]
    ]
  )
  appendReliability(lines, label, judgedData.reliability)
}

const NOT_RECORDED = 'reasons and unmet lists are not recorded in these files'

/** The four checks on the judge, each with the count it rests on (eval-report: Judge reliability figures). */
function appendReliability(lines, label, { recorded, orders, reasons, unmet, size }) {
  const cited = reasons.anchored + reasons.unanchored
  const uncited = `${plural(reasons.noLine, 'more reason')} ${reasons.noLine === 1 ? 'cites' : 'cite'} no line${reasons.absent ? `, and ${reasons.absent} ${reasons.absent === 1 ? 'is' : 'are'} absent` : ''}`
  lines.push('## How far the judge can be trusted', '', 'Four checks on the judge that need no human label. None is a result about an arm.', '')
  table(
    lines,
    'Checks on the judge',
    label,
    ['Check', 'Figure', 'Rests on'],
    [
      ['Its two orders named the same winner', fmt(ratio(orders.same, orders.n), 2), `${plural(orders.n, 'judgment')} of a pair, one per pair and dimension${orders.byTask.length > 1 ? ` (${orders.byTask.map(entry => `${entry.task}: ${entry.n ? `${entry.same} of ${entry.n}` : 'none'}`).join('; ')})` : ''}`],
      recorded
        ? ['Its reasons that cite a line point at a real one (`anchored`)', fmt(ratio(reasons.anchored, cited), 2), `${plural(cited, 'reason')} that ${cited === 1 ? 'cites' : 'cite'} a line; ${uncited}`]
        : ['Its reasons that cite a line point at a real one (`anchored`)', '–', NOT_RECORDED],
      recorded
        ? [
            'It claimed an unmet requirement, although hidden tests found the run complete',
            `${unmet.flagged} of ${plural(unmet.runs, 'run')}`,
            `${unmet.unquoted} of ${plural(unmet.claims, 'claim')} \`unquoted\`: the quote is not in the task${unmet.withoutList ? `; ${plural(unmet.withoutList, 'more run')} had no list to read` : ''}`
          ]
        : ['It claimed an unmet requirement, although hidden tests found the run complete', '–', NOT_RECORDED],
      [
        'Its scores follow the added code lines (rank correlation within tasks, -1 to 1)',
        size.value === null ? `not computed: ${size.reason}` : fmt(size.value, 2),
        `${plural(size.runs, 'run')} in ${plural(size.tasks, 'task')}`
      ]
    ]
  )
}

// --- the report -----------------------------------------------------------------

/** One run as lib/report-workflows.mjs reads it. `counts` are the phase's counts of faults found in review. */
function workflowRun(run, counts) {
  const [size, erosion, clonedShare] = QUALITY_METRICS.map(({ key }) => measureOf(run, QUALITY_COLUMNS.find(column => column.key === key)))
  const strength = STRENGTH_METRIC.valueOf(run) ?? null
  const faults = counts && Object.hasOwn(counts, run.id) ? counts[run.id] : null
  return {
    id: run.id,
    task: run.task,
    arm: run.arm,
    rep: run.rep,
    status: run.status,
    complete: run.fraction === null ? null : run.fraction === 1,
    values: {
      testStrength: { value: strength, reason: strength === null ? noScoreReason(run.mutation) : null },
      reviewFaults: { value: faults, reason: faults === null ? 'the frozen list holds no count for it' : null },
      erosion,
      clonedShare
    },
    faults: run.mutation,
    cost: run.cost,
    wallMs: run.wallMs,
    addedCodeLines: size.value,
    outOfScopeLines: run.outOfScopeLines
  }
}

/**
 * The section of a phase with a plain side, with the specs comparison it takes one test from
 * (decide-on-quality design D1, D6). `runs`, `specsInput` and `control` hold the usable records alone.
 */
function workflowsOf({ phase, runs, arms, control, reviewFaults, specsInput, seed }) {
  const plan = { tasks: phase.tasks, repetitions: phase.repetitions }
  // In the order of the plan, so that the order of the ledger moves no sample of either comparison.
  const specs = specsComparison({ ...specsInput, rows: plannedOnly(specsInput.rows, plan).planned, control: { ...control, rows: plannedOnly(control.rows, plan).planned }, samples: WORKFLOWS_SAMPLES, described: true })
  // One basis for a task over both phases, as the specs comparison has it.
  const all = oneBasisPerTask([...runs, ...control.rows.map(row => toRun(row, control.measures, control.mutation))])
  const shaped = (list, phaseId) => list.map(run => workflowRun(run, reviewFaults?.counts[phaseId]))
  const workflows = workflowsComparison({
    runs: shaped(all.slice(0, runs.length), phase.id),
    controlRuns: shaped(all.slice(runs.length), control.id),
    plainArms: orderArms(phase.plainArms),
    specArms: control.arms,
    // An arm of either side without a row yet still has its planned runs, so it keeps its place in the ranks.
    arms: orderArms([...arms, ...phase.plainArms, ...control.arms]),
    ...plan,
    onceFor: phase.onceFor,
    // Without the key every arm keeps them (lib/living-specs.mjs).
    keptArms: phase.livingSpecsFor ?? arms,
    phaseId: phase.id,
    controlId: control.id,
    specs,
    review: reviewFaults,
    seed
  })
  // That section says when too many runs are left out of the test, so the older one prints no p either.
  const { p, reason } = workflows.secondary.at(-1)
  return { workflows, specs: p === null ? { ...specs, tested: false, p, reason } : specs }
}

/**
 * @param {{ rows: object[], phase?: object, seed?: number, judged?: object, measures?: object, control?: object, grids?: object[], reviewFaults?: object }} o
 * @returns {{ markdown: string, svg: Record<string, string>, data: object }}
 */
export function renderReport({ rows, phase = {}, seed = DEFAULT_SEED, judged = null, measures = null, mutation = null, abandoned = [], control = null, grids = [], reviewFaults = null }) {
  const smoke = phase?.id === 'phase-0' || phase?.smoke === true
  const label = phaseLabel(phase, smoke)
  const runs = oneBasisPerTask(rows.map(row => toRun(row, measures, mutation)))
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
  const pairs = smoke ? [] : comparePairs(comparable(runs), pairsOf(arms), METRICS, seed)
  const comparisons = pairs.filter(entry => entry.against === BASELINE_ARM)
  const judgedData = smoke ? null : buildJudged(judged, runs, arms)
  const stages = smoke ? [] : stageStats(runs, arms)
  const behaviours = behaviourStats(runs, arms, tasks)
  const controlled = !smoke && phase?.control && control ? control : null
  const hasPlainSide = Boolean(controlled && phase.plainArms)
  const usable = records => usableRecords(records, { everyFaultSite: phase.everyFaultSite })
  const strengthRuns = hasPlainSide ? oneBasisPerTask(rows.map(row => toRun(row, measures, usable(mutation)))) : runs
  const quality = buildQuality({ runs: strengthRuns, arms, tasks, smoke, seed, testedElsewhere: hasPlainSide })
  const focus = smoke ? null : focusComparison(comparable(runs), { focusArm: phase?.focusArm, focusAgainst: phase?.focusAgainst, arms, metrics: [METRICS[0], STRENGTH_METRIC], seed })
  const runTables = { unfinished: smoke ? null : unfinishedStats(runs, arms), strength: strengthStats(comparable(runs), arms, tasks), models: modelStats(runs, arms) }
  const specsInput = controlled && { rows, mutation: mutation ?? {}, control: controlled, mainMeasure: phase.mainMeasure, reviewedProblems: phase.reviewedProblems, reviewed: reviewedForSpecs(grids, { phaseId: phase.id, controlId: controlled.id }), seed }
  const { workflows, specs } = hasPlainSide
    ? workflowsOf({ phase, runs: strengthRuns, arms, control: { ...controlled, mutation: usable(controlled.mutation) }, reviewFaults, specsInput: { ...specsInput, mutation: usable(mutation) }, seed })
    : { workflows: null, specs: controlled ? specsComparison(specsInput) : null }
  const reviewed = smoke ? null : reviewedSection({ phase, rows, arms, controlArms: controlled?.arms, grids, pairsOf })

  const svg = {}
  for (const task of tasks) svg[task] = plotFor(task, runs.filter(run => run.task === task), judgedData, judged)

  const markdown = renderMarkdown({ phase, seed, smoke, label, inputs: inputsOf(rows, arms), runs, arms, tasks, perTask, perArm, statics, staticsByArm, pairs, comparisons, judgedData, criteriaIds, stages, behaviours, quality, runTables, workflows, focus, specs, reviewed, abandoned })
  const data = {
    phase: phase?.id ?? null,
    label: smoke ? 'smoke' : phase?.partial ? 'partial' : 'complete',
    trendEligible: !smoke && !phase?.partial,
    seed,
    perTask,
    perArm,
    staticDeltas: statics,
    staticByArm: staticsByArm,
    pairs,
    comparisons,
    stages,
    ...(behaviours.length ? { behaviours } : {}),
    quality,
    runTables,
    focus,
    ...(workflows ? { workflows } : {}),
    ...(specs ? { specs } : {}),
    ...(reviewed ? { reviewed } : {}),
    abandoned,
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

const phaseFileOf = arg => (arg.endsWith('.json') ? resolve(arg) : join(ROOT, 'phases', `${arg}.json`))

function loadPhase(arg) {
  const file = phaseFileOf(arg)
  if (!existsSync(file)) throw new Error(`no phase file at ${file}`)
  const phase = JSON.parse(readFileSync(file, 'utf8'))
  if (typeof phase.id !== 'string') throw new Error(`${file} has no phase id`)
  return phase
}

/**
 * The control of a phase that names one, from the file beside the phase file, else from `phases/`, as
 * the driver reads it. One that is missing or does not fit refuses the phase.
 */
function loadControl(phaseConfig, phaseFile) {
  if (phaseConfig.control === undefined) return null
  const name = `control ${JSON.stringify(phaseConfig.control)}`
  const beside = join(dirname(phaseFile), `${phaseConfig.control}.json`)
  const file = existsSync(beside) ? beside : join(ROOT, 'phases', `${phaseConfig.control}.json`)
  let control
  try {
    control = normalizePhase(JSON.parse(readFileSync(file, 'utf8')))
  } catch (error) {
    throw new Error(`phase ${phaseConfig.id} is refused: ${name}: cannot read ${file}: ${error.message}`)
  }
  const problems = controlProblems(normalizePhase(phaseConfig), control)
  if (problems.length) throw new Error(`phase ${phaseConfig.id} is refused:\n  - ${problems.join('\n  - ')}`)
  return control
}

/** The stored grids of runs of the phase, one a task that has one. A file that cannot be used is refused. */
function loadGrids(phaseConfig, resultsDir) {
  return phaseConfig.tasks.flatMap(task => {
    const file = join(resultsDir, phaseConfig.id, 'grid', `${task}.json`)
    const problem = gridFileProblem(file)
    if (problem) throw new Error(`${file}: ${problem}`)
    const grid = readGridFile(file)
    return grid ? [{ ...grid, task }] : []
  })
}

/**
 * The phase object `renderReport` reads: a phase file's `smoke` counts only when it is exactly `true`,
 * and its `focusAgainst` only when it is a list of names. What says which runs are planned, which arms keep
 * the living specs and at how many sites a fault is planted goes on only with `plainArms`, whose section reads it.
 */
export function phaseObjectOf(phaseConfig, partial = null) {
  const { focusAgainst, plainArms, onceFor, livingSpecsFor } = phaseConfig
  const isList = names => Array.isArray(names) && names.length > 0 && names.every(name => typeof name === 'string' && name !== '')
  return {
    id: phaseConfig.id,
    repetitions: phaseConfig.repetitions,
    ...(partial ? { partial } : {}),
    ...(typeof phaseConfig.focusArm === 'string' ? { focusArm: phaseConfig.focusArm } : {}),
    ...(isList(focusAgainst) ? { focusAgainst } : {}),
    ...(typeof phaseConfig.control === 'string' ? { control: phaseConfig.control } : {}),
    ...(typeof phaseConfig.mainMeasure === 'string' ? { mainMeasure: phaseConfig.mainMeasure } : {}),
    ...(typeof phaseConfig.reviewedProblems === 'string' ? { reviewedProblems: phaseConfig.reviewedProblems } : {}),
    ...(isList(plainArms)
      ? {
          plainArms,
          tasks: phaseConfig.tasks,
          ...(isList(onceFor) ? { onceFor } : {}),
          ...(Array.isArray(livingSpecsFor) ? { livingSpecsFor } : {}),
          ...(phaseConfig.everyFaultSite === true ? { everyFaultSite: true } : {})
        }
      : {}),
    ...(phaseConfig.smoke === true ? { smoke: true } : {})
  }
}

function writeAtomic(file, text) {
  mkdirSync(dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  writeFileSync(temp, text)
  renameSync(temp, file)
}

/** Each run's quality measures: from its row, or from its grades.json where the row holds no values. */
export function loadMeasures(rows, { runsDir }) {
  return Object.fromEntries(rows.map(row => [runIdOf(row), qualityMeasuresOf(row, runDirOf(row, runsDir))]))
}

/** Each run's mutation.json (bin/mutation.mjs), for the runs that have one. */
export function loadMutation(rows, { runsDir }) {
  return Object.fromEntries(
    rows.flatMap(row => {
      const dir = runDirOf(row, runsDir)
      const file = dir ? join(dir, 'mutation.json') : null
      return file && existsSync(file) ? [[runIdOf(row), JSON.parse(readFileSync(file, 'utf8'))]] : []
    })
  )
}

/**
 * One run's own share of each answer its judge file holds: by its label in a group's entry, which
 * stands in the file of every run of the group, or its absolute call when it was judged alone.
 */
function ownAnswers(file) {
  const answers = []
  for (const entry of file.groups ?? []) {
    const label = entry?.status === 'ok' ? entry.labels?.[entry.runs?.indexOf(file.runId)] : undefined
    if (label === undefined) continue
    answers.push({ reasons: Object.values(entry.reasons ?? {}).map(byLabel => byLabel?.[label]), unmet: entry.unmet?.[label] ?? null })
  }
  const { absolute } = file
  if (absolute?.status === 'ok' && absolute.reasons) answers.push({ reasons: Object.values(absolute.reasons), unmet: absolute.unmet ?? null })
  return answers
}

/**
 * The judged input from the stored judge.json of the phase's rows, or null when there is none. The
 * files of one schema are used, schema 2 when a run has one; a run with a file of the other is
 * listed in `otherSchema` and nothing is read from it.
 */
export function loadJudged(rows, { runsDir, labelsFile }) {
  const found = rows
    .map(row => {
      const dir = runDirOf(row, runsDir)
      return dir ? readJudgeFile(dir) : null
    })
    .filter(Boolean)
  if (found.length === 0) return null
  const schema = found.some(file => file.schema === JUDGE_SCHEMA) ? JUDGE_SCHEMA : JUDGE_SCHEMA_1
  const files = found.filter(file => file.schema === schema)

  const absolute = {}
  const pairs = []
  const seen = new Set()
  const excluded = []
  const answers = {}
  const calls = new Map()
  for (const file of files) {
    // A schema 1 file was asked about other dimensions, so what it lacks cannot be told from these.
    for (const group of schema === JUDGE_SCHEMA ? file.groups ?? [] : []) {
      const key = JSON.stringify([file.task, group.order, group.nonce])
      if (!calls.has(key)) calls.set(key, { task: file.task, order: group.order, gap: groupGap(group, DIMENSIONS) })
    }
    if (file.excluded) excluded.push({ id: file.runId, reason: file.excluded.reason })
    if (file.absolute?.status === 'ok') absolute[file.runId] = { scores: file.absolute.scores, verdict: file.absolute.verdict }
    answers[file.runId] = ownAnswers(file)
    for (const pair of file.pairs ?? []) {
      const key = JSON.stringify([pair.runs, pair.dimension])
      if (seen.has(key) || pair.status !== 'ok') continue
      seen.add(key)
      const { forward, reverse } = pair.orders ?? {}
      const bothAnswered = forward?.status === 'ok' && reverse?.status === 'ok'
      pairs.push({ dimension: pair.dimension, task: pair.task, rep: pair.rep, runs: pair.runs, winner: pair.winner, ...(bothAnswered ? { ordersAgree: forward.winner === reverse.winner } : {}) })
    }
  }
  const labels = labelsFile ? readLabels(labelsFile) : []
  const absoluteList = Object.entries(absolute).map(([runId, entry]) => ({ runId, ...entry }))
  return {
    schema,
    otherSchema: found.filter(file => file.schema !== schema).map(file => file.runId),
    absolute,
    pairs,
    excluded,
    labels,
    calibration: calibrate({ labels, pairs, absolute: absoluteList }),
    cost: judgeCostOf(files),
    calls: [...calls.values()],
    ...(schema === JUDGE_SCHEMA ? { answers } : {})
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
  const controlConfig = loadControl(phaseConfig, phaseFileOf(positional[0]))

  const allRows = readRows(ledger)
  const rows = allRows.filter(row => row.phase === phaseConfig.id)
  if (rows.length === 0) {
    console.error(`${ledger} holds no rows for ${phaseConfig.id}`)
    return 1
  }
  const planned = interleave(phaseConfig).length
  const markerFile = join(dirname(ledger), `${phaseConfig.id}.partial.json`)
  let partial = null
  if (options.partial) partial = { completed: rows.length, planned }
  else if (existsSync(markerFile)) {
    const marker = JSON.parse(readFileSync(markerFile, 'utf8'))
    partial = { completed: marker.completed ?? rows.length, planned: marker.planned ?? planned }
  }
  const phase = phaseObjectOf(phaseConfig, partial)

  const abandoned = abandonedRuns({ runsDir, rows: allRows, phaseId: phaseConfig.id })
  const controlRows = controlConfig ? allRows.filter(row => row.phase === controlConfig.id) : []
  const control = controlConfig ? { id: controlConfig.id, arms: controlConfig.arms, rows: controlRows, mutation: loadMutation(controlRows, { runsDir }), ...(phase.plainArms ? { measures: loadMeasures(controlRows, { runsDir }) } : {}) } : null
  const grids = loadGrids(phaseConfig, dirname(ledger))
  const reviewFaults = phase.plainArms && controlConfig ? readReviewFaults(join(dirname(ledger), phaseConfig.id, 'review-faults'), { [phaseConfig.id]: rows.map(runIdOf), [controlConfig.id]: controlRows.map(runIdOf) }) : null
  const { markdown, svg } = renderReport({ rows, phase, seed, abandoned, control, grids, reviewFaults, judged: loadJudged(rows, { runsDir, labelsFile }), measures: loadMeasures(rows, { runsDir }), mutation: loadMutation(rows, { runsDir }) })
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

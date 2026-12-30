#!/usr/bin/env node
// A plain-text, per-run reading of one phase (spec: results-summary; design D11).
//
//   node bin/summary.mjs <phase id | phase.json>
//
// For each ledger row of the phase, in ledger order, it prints:
//
//   <run id>: <status> (<reason>)
//     outcome: hidden tests 9/9; <criterion>=<status> ...
//     process: $4.12, 18 min, steps plan -> bypassPermissions, gate resumes 0, permission denials 0
//     quality: added code lines N, touched functions N, largest cyclomatic N, largest cognitive N, erosion X, cloned share X
//                                                              | not measured (<reason>)
//     judge: <dimension> <score>, ...; verdict <verdict>      | score unobserved (<reason>) | not judged (<status>)
//     reason <dimension> <order>: <text> (<file:line> | unanchored | no line given)   schema 2 files, this run's own label
//     unmet (information only) <order>: "<quote>" - <why> [unquoted]                  schema 2 files
//     friction <kind>: <detail>                                one line per event
//     review pass <n>: items <count per verdict>; problems <count per status>; cost    per pass of review.json
//     problem pass <n> <id>: <status>, <item | basis kind>: <claim> (<place>)          shown, read-only, undecided, refuted
//
// A run directory with no review.json gets no review line.
//
// `not judged` means the run directory holds no judge.json. A judge.json that exists but cannot be
// used (unreadable, not JSON, a schema other than 1 or 2) prints `score unobserved (judge.json unreadable: ...)`.
//
// The ledger and the run directories come from the harness root (this repository, or
// CHRONOMETER_ROOT), never the current directory. A phase given as a path is the one exception: it
// is read where the path points, a relative path against the current directory, and only its id is
// used. Nothing is written. Every formatter is total over absent fields: a missing value prints
// `unobserved` with the row's own reason when it has one, and the word `null` or `undefined` never
// reaches the output.
//
// Importing this module runs nothing.

import { readFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { harnessRoot } from '../lib/grade-run.mjs'
import { readRows } from '../lib/ledger.mjs'
import { qualityMeasuresOf, rowLacksQuality, statusWord } from '../lib/change-quality.mjs'
import { JUDGE_SCHEMA, judgeFileProblem, readJudgeFile } from '../lib/judge-file.mjs'
import { REVIEW_STATUSES, readReviewFile, reviewFileProblem } from '../lib/review-file.mjs'
import { runDirOf, runIdOf } from './judge.mjs'

const USAGE = 'usage: node bin/summary.mjs <phase id | phase.json>'

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const isText = value => typeof value === 'string' && value.trim() !== ''
const isCount = value => typeof value === 'number' && Number.isFinite(value)

/** `unobserved (reason)` when the reason is text, else bare `unobserved`. */
const unobserved = reason => (isText(reason) ? `unobserved (${reason.trim()})` : 'unobserved')

/** A value printed as itself when it is text or a finite number, else `unobserved`. */
const shown = value => (isText(value) || isCount(value) ? String(value).trim() : 'unobserved')

/** The first line of the run: id, status and reason. */
export function formatRunLine(row) {
  const id = isObject(row) ? runIdOf(row) : 'unknown run'
  const status = isText(row?.status) ? row.status : 'unobserved'
  return `${id}: ${status}${isText(row?.reason) ? ` (${row.reason.trim()})` : ''}`
}

/** Hidden tests passed of total, then each criterion id with its status. */
export function formatOutcomeLine(row) {
  const hidden = row?.hidden
  const tests =
    isObject(hidden) && isCount(hidden.passed) && isCount(hidden.total)
      ? `${hidden.passed}/${hidden.total}`
      : unobserved(isObject(hidden) ? hidden.reason : null)
  const criteria = isObject(row?.criteria) ? Object.entries(row.criteria) : []
  const listed = criteria.length > 0 ? criteria.map(([id, status]) => `${id}=${isText(status) ? statusWord(id, status.trim()) : 'unobserved'}`).join(' ') : 'criteria unobserved'
  return `  outcome: hidden tests ${tests}; ${listed}`
}

/** List-price cost, wall-clock minutes, permission modes in order, gate resumes and denials. */
export function formatProcessLine(row) {
  const cost = isObject(row?.cost) && isCount(row.cost.usd) ? `$${row.cost.usd.toFixed(2)}` : `cost ${unobserved(row?.cost?.reason)}`
  const wall = isCount(row?.wallMs) ? `${Math.round(row.wallMs / 60000)} min` : `wall ${unobserved(row?.wall?.reason)}`
  let steps
  if (Array.isArray(row?.steps)) {
    const modes = row.steps.map(step => step?.permissionMode).filter(isText)
    steps = modes.length > 0 ? modes.join(' -> ') : row.steps.length === 0 ? 'none' : unobserved('no step records a permission mode')
  } else {
    steps = unobserved('the row records no steps')
  }
  const resumes = isCount(row?.gateHits) ? row.gateHits : 'unobserved'
  const denials = isCount(row?.permissionDenials) ? row.permissionDenials : 'unobserved'
  return `  process: ${cost}, ${wall}, steps ${steps}, gate resumes ${resumes}, permission denials ${denials}`
}

const numberText = value => (isCount(value) ? String(Math.round(value * 1e4) / 1e4) : null)

/** One measure as `<name> <value>`, or `<name> unobserved (<reason>)` when the value is absent. */
function measureText(name, value, reason) {
  const text = numberText(value)
  return text === null ? `${name} ${unobserved(reason)}` : `${name} ${text}`
}

/** The quality line: the measures of 2.1 from the row or a regrade, or `not measured` with why. */
export function formatQualityLine(row, runDir) {
  const found = qualityMeasuresOf(row, isText(runDir) ? runDir : '')
  const complexity = found['change-complexity']
  const duplication = found['change-duplication']
  if (complexity?.source === 'none' && duplication?.source === 'none') {
    const reason = rowLacksQuality(row)
      ? `the row was graded before the measures existed, and no regrade stands beside it (${shown(complexity.reason)})`
      : shown(complexity.reason)
    return `  quality: not measured (${reason})`
  }
  const parts = []
  if (complexity?.source !== 'none' && isObject(complexity?.values)) {
    const v = complexity.values
    const absent = isObject(v.absent) ? v.absent : {}
    parts.push(
      measureText('added code lines', v.addedCodeLines, 'not recorded'),
      measureText('touched functions', v.touchedFunctions, 'not recorded'),
      measureText('largest cyclomatic', v.cyclomatic?.largest, absent['cyclomatic.largest'] ?? 'not recorded'),
      measureText('largest cognitive', v.cognitive?.largest, absent['cognitive.largest'] ?? 'not recorded'),
      measureText('erosion', v.erosion, absent.erosion ?? 'not recorded')
    )
  } else {
    parts.push(`complexity measures ${unobserved(complexity?.reason)}`)
  }
  if (duplication?.source !== 'none' && isObject(duplication?.values)) {
    const v = duplication.values
    parts.push(measureText('cloned share', v.share, isObject(v.absent) ? (v.absent.share ?? 'not recorded') : 'not recorded'))
  } else {
    parts.push(`cloned share ${unobserved(duplication?.reason)}`)
  }
  return `  quality: ${parts.join(', ')}`
}

/** Where a stored reason points: file:line, `(removed)` for a line the run took out, or the word for no place. */
function placeText(reason) {
  if (reason.mark === 'anchored' && isObject(reason.place) && isText(reason.place.path) && isCount(reason.place.line)) {
    return `${reason.place.path}:${reason.place.line}${reason.place.side === 'base' ? ' (removed)' : ''}`
  }
  return reason.mark === 'no line' ? 'no line given' : 'unanchored'
}

function reasonLine(dimension, reason) {
  const order = isText(reason.order) ? reason.order : 'unobserved order'
  if (reason.status !== 'ok') return `  reason ${dimension} ${order}: none given (${isText(reason.reason) ? reason.reason.trim() : 'no reason recorded'})`
  return `  reason ${dimension} ${order}: ${shown(reason.text)} (${placeText(reason)})`
}

function unmetLines(order, list) {
  if (!Array.isArray(list)) return []
  return list
    .filter(isObject)
    .map(claim => `  unmet requirement (information only, not part of the grade) ${order}: "${shown(claim.quote)}" - ${shown(claim.why)}${claim.mark === 'unquoted' ? ' [unquoted]' : ''}`)
}

/**
 * The reason and unmet lines of a schema 2 file for one run: every group entry holds all of its
 * runs' reasons, so the run's own label picks its share; a run judged alone has its own in `absolute`.
 */
export function formatReasonLines(judge, runId) {
  if (!isObject(judge) || judge.schema !== JUDGE_SCHEMA) return []
  const lines = []
  for (const entry of Array.isArray(judge.groups) ? judge.groups : []) {
    if (!isObject(entry) || entry.status !== 'ok' || !Array.isArray(entry.runs) || !Array.isArray(entry.labels)) continue
    const label = entry.labels[entry.runs.indexOf(runId)]
    if (!isText(label)) continue
    if (isObject(entry.reasons)) {
      for (const [dimension, byLabel] of Object.entries(entry.reasons)) {
        if (isObject(byLabel) && isObject(byLabel[label])) lines.push(reasonLine(dimension, { order: entry.order, ...byLabel[label] }))
      }
    }
    lines.push(...unmetLines(shown(entry.order), entry.unmet?.[label]))
  }
  const absolute = judge.absolute
  if (isObject(absolute) && absolute.status === 'ok') {
    if (isObject(absolute.reasons)) {
      for (const [dimension, reason] of Object.entries(absolute.reasons)) if (isObject(reason)) lines.push(reasonLine(dimension, { order: 'absolute', ...reason }))
    }
    lines.push(...unmetLines('absolute', absolute.unmet))
  }
  return lines
}

/**
 * The judge's scores and verdict, its unobserved answer, or `not judged` with the row's status.
 * `problem` is why a judge file that exists could not be used; it reads unobserved, never not judged.
 */
export function formatJudgeLine(row, judge, problem = null) {
  if (isText(problem)) return `  judge: score ${unobserved(problem)}`
  if (!isObject(judge)) return `  judge: not judged (${isText(row?.status) ? row.status : 'status unobserved'})`
  if (isObject(judge.excluded)) return `  judge: score ${unobserved(`excluded: ${shown(judge.excluded.reason)}`)}`
  const absolute = judge.absolute
  if (isObject(absolute) && absolute.status === 'ok' && isObject(absolute.scores)) {
    const scores = Object.entries(absolute.scores).map(([dimension, score]) => `${dimension} ${shown(score)}`)
    return `  judge: ${scores.length > 0 ? scores.join(', ') : 'no dimensions scored'}; verdict ${shown(absolute.verdict)}`
  }
  return `  judge: score ${unobserved(isObject(absolute) ? absolute.reason : 'the judge file holds no absolute judgment')}`
}

/** One line per friction event; an unobserved read is one line saying so; none read prints nothing. */
export function formatFrictionLines(judge) {
  const friction = judge?.friction
  if (!isObject(friction)) return []
  if (friction.status === 'ok' && Array.isArray(friction.events)) {
    return friction.events.map(event => `  friction ${shown(event?.kind)}: ${shown(event?.detail)}`)
  }
  return [`  friction ${unobserved(friction.reason)}`]
}

/** An error message on one line, cut to a length a summary line can carry. */
const short = message => {
  const line = String(message).replace(/\s+/g, ' ').trim()
  return line.length > 100 ? `${line.slice(0, 99)}…` : line
}

/**
 * The judge file of a run directory, telling absent from unusable: `{ judge }` when it can be used
 * (schema 1 or 2), `{ absent: true }` when there is none (the run was not judged), or `{ problem }`
 * with a short reason when it exists but cannot be read, is not JSON, or is on another schema, or
 * when the row names no run directory to look in.
 */
export function readJudge(dir) {
  if (!isText(dir)) return { problem: 'the row names no run directory, so its judge.json could not be looked for' }
  const problem = judgeFileProblem(dir)
  if (problem) return { problem }
  const judge = readJudgeFile(dir)
  return judge ? { judge } : { absent: true }
}

/** Stored text on one line, its words untouched. */
const oneLine = value => (isText(value) ? value.replace(/\s*[\r\n]+\s*/g, ' ').trim() : 'unobserved')

/** `path:line`, or the path alone when no line is stored. */
function reviewPlace(place) {
  if (!isObject(place) || !isText(place.path)) return 'place unobserved'
  return isCount(place.line) ? `${place.path}:${place.line}` : place.path
}

function problemLine(pass, problem) {
  const source = isText(problem.item) ? problem.item : shown(problem.basis?.kind)
  const line = `  problem pass ${pass} ${shown(problem.id)}: ${problem.status}, ${source}: ${oneLine(problem.claim)} (${reviewPlace(problem.place)})`
  if (problem.status === 'undecided') return `${line} - ${oneLine(problem.reason)}`
  if (problem.status === 'refuted') return `${line} - second reader: ${oneLine(problem.reason)} (${reviewPlace(problem.refutation)})`
  return line
}

/** The cost of a pass's calls; `unobserved` when any call made has none, never a part of the sum. */
function reviewCost(calls) {
  const made = calls.filter(isObject)
  if (!made.every(call => isCount(call.costUsd))) return 'unobserved'
  return `$${made.reduce((sum, call) => sum + call.costUsd, 0).toFixed(2)}`
}

function passLines(pass, record) {
  const review = record?.calls?.review
  if (review?.status !== 'ok') return [`  review unobserved (pass ${pass}): ${oneLine(review?.reason)}`]
  const second = record.calls.secondReader
  const items = Array.isArray(record.items) ? record.items.filter(isObject) : []
  const problems = Array.isArray(record.problems) ? record.problems.filter(isObject) : []
  const verdicts = ['met', 'unmet', 'unclear'].map(word => `${items.filter(item => item.verdict === word).length} ${word}`)
  const statuses = REVIEW_STATUSES.map(status => `${problems.filter(problem => problem.status === status).length} ${status}`)
  const lines = [`  review pass ${pass}: items ${verdicts.join(', ')}; problems ${statuses.join(', ')}; cost ${reviewCost([review, second])}`]
  if (isObject(second) && second.status !== 'ok') lines.push(`  second reader unobserved (pass ${pass}): ${oneLine(second.reason)}`)
  // A dropped or not-shown problem is counted above and not printed.
  const printed = problems.filter(problem => ['shown', 'read-only', 'undecided', 'refuted'].includes(problem.status))
  return [...lines, ...printed.map(problem => problemLine(pass, problem))]
}

/** The lines of a run directory's review.json, pass by pass; none when the run was never reviewed. */
export function formatReviewLines(dir) {
  if (!isText(dir)) return []
  const problem = reviewFileProblem(dir)
  if (problem) return [`  review ${unobserved(short(problem))}`]
  const passes = readReviewFile(dir)?.passes ?? {}
  return Object.keys(passes)
    .sort((a, b) => Number(a) - Number(b))
    .flatMap(pass => passLines(pass, passes[pass]))
}

/** All lines of one run. The row's run directory is read against the harness root. */
export function summarizeRun(row, { root, runsDir = join(root, 'runs') }) {
  let read = { problem: 'the ledger row is not an object' }
  let dir = null
  if (isObject(row)) {
    const absolute = isText(row.runDir) && !isAbsolute(row.runDir) ? { ...row, runDir: join(root, row.runDir) } : row
    dir = runDirOf(absolute, runsDir)
    read = readJudge(dir)
  }
  const judge = read.judge ?? null
  const runId = isObject(row) ? runIdOf(row) : ''
  return [
    formatRunLine(row),
    formatOutcomeLine(row),
    formatProcessLine(row),
    formatQualityLine(isObject(row) ? row : {}, dir),
    formatJudgeLine(row, judge, read.problem ?? null),
    ...formatReasonLines(judge, runId),
    ...formatFrictionLines(judge),
    ...formatReviewLines(dir)
  ]
}

function phaseIdOf(arg) {
  if (!arg.endsWith('.json')) return arg
  const parsed = JSON.parse(readFileSync(arg, 'utf8'))
  if (!isText(parsed?.id)) throw new Error(`${arg} has no phase id`)
  return parsed.id
}

/** Run the command line. Returns the exit code; never calls process.exit. */
export function main(argv, { env = process.env, log = console.log, warn = console.error } = {}) {
  if (argv.length !== 1 || argv[0].startsWith('-')) {
    warn(USAGE)
    return 2
  }
  const root = harnessRoot(env)
  const ledger = join(root, 'results', 'runs.jsonl')
  try {
    const id = phaseIdOf(argv[0])
    const rows = readRows(ledger).filter(row => isObject(row) && row.phase === id)
    if (rows.length === 0) {
      warn(`${ledger} has no row for ${id}`)
      return 1
    }
    for (const row of rows) for (const line of summarizeRun(row, { root })) log(line)
    return 0
  } catch (error) {
    warn(error.message)
    return 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2))
}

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
//     judge: <dimension> <score>, ...; verdict <verdict>      | score unobserved (<reason>) | not judged (<status>)
//     friction <kind>: <detail>                                one line per event
//
// The ledger and the run directories come from the harness root (this repository, or
// CHRONOMETER_ROOT), never the current directory. Nothing is written. Every formatter is total over
// absent fields: a missing value prints `unobserved` with the row's own reason when it has one, and
// the word `null` or `undefined` never reaches the output.
//
// Importing this module runs nothing.

import { readFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { harnessRoot } from '../lib/grade-run.mjs'
import { readRows } from '../lib/ledger.mjs'
import { readJudgeFile, runDirOf, runIdOf } from './judge.mjs'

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
  const listed = criteria.length > 0 ? criteria.map(([id, status]) => `${id}=${shown(status)}`).join(' ') : 'criteria unobserved'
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

/** The judge's scores and verdict, its unobserved answer, or `not judged` with the row's status. */
export function formatJudgeLine(row, judge) {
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

/** All lines of one run. The row's run directory is read against the harness root. */
export function summarizeRun(row, { root, runsDir = join(root, 'runs') }) {
  let judge = null
  if (isObject(row)) {
    const absolute = isText(row.runDir) && !isAbsolute(row.runDir) ? { ...row, runDir: join(root, row.runDir) } : row
    judge = readJudgeFile(runDirOf(absolute, runsDir))
  }
  return [formatRunLine(row), formatOutcomeLine(row), formatProcessLine(row), formatJudgeLine(row, judge), ...formatFrictionLines(judge)]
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

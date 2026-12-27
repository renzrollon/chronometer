// The run ledger and the one run-status vocabulary (specs: run-driver "Run outcomes",
// "Run ledger"; design "Run driver" and the shared-values table).
//
// RUN_STATUS is the single definition of the five statuses, each status's closed list of reason
// prefixes, whether it is scored, and the precedence that decides between statuses. bin/run.mjs,
// lib/judge-prep.mjs, lib/stats.mjs and bin/report.mjs read it; none of them restates it.
//
// The ledger is append-only: one JSON object per line, never rewritten. A cell with a row is
// done, whatever the row's status, so a resumed phase never loops on a cell that already failed.
// A run cut short by the driver's own exit has no row and runs again in a new run directory.

import { appendFileSync, existsSync, mkdirSync, openSync, readSync, closeSync, readFileSync, statSync } from 'node:fs'
import { dirname } from 'node:path'

function freezeDeep(value) {
  if (value && typeof value === 'object') {
    for (const inner of Object.values(value)) freezeDeep(inner)
    Object.freeze(value)
  }
  return value
}

export const RUN_STATUS = freezeDeep({
  statuses: {
    ok: { prefixes: [], scored: true },
    capped: { prefixes: ['cap'], scored: false },
    stalled: { prefixes: ['gate', 'repeat', 'discover', 'shell'], scored: false },
    harness_failure: { prefixes: ['spawn', 'setup', 'subtype', 'pin', 'fired', 'permission'], scored: false },
    contaminated: { prefixes: ['leakage'], scored: false }
  },
  // When more than one status applies, the first of these wins.
  precedence: ['contaminated', 'harness_failure', 'capped', 'stalled', 'ok']
})

/** The text before the first colon, or null when there is no reason or no colon. */
export function reasonPrefix(reason) {
  if (typeof reason !== 'string') return null
  const colon = reason.indexOf(':')
  if (colon <= 0) return null
  return reason.slice(0, colon).trim()
}

/** True when the status is known and its runs are scored (only `ok`). */
export function isScored(status) {
  return Object.hasOwn(RUN_STATUS.statuses, status) && RUN_STATUS.statuses[status].scored === true
}

/**
 * Throws unless the status is known and the reason fits it: `ok` carries no reason; every other
 * status carries a reason whose prefix is in that status's closed list.
 */
export function assertOutcome({ status, reason } = {}) {
  if (typeof status !== 'string' || !Object.hasOwn(RUN_STATUS.statuses, status)) {
    throw new Error(`unknown run status ${JSON.stringify(status)}; the statuses are ${Object.keys(RUN_STATUS.statuses).join(', ')}`)
  }
  const { prefixes } = RUN_STATUS.statuses[status]
  if (status === 'ok') {
    if (reason !== null && reason !== undefined && reason !== '') {
      throw new Error(`an ok run carries no reason, got ${JSON.stringify(reason)}`)
    }
    return
  }
  const prefix = reasonPrefix(reason)
  if (prefix === null || !prefixes.includes(prefix)) {
    throw new Error(
      `status ${status} needs a reason starting with one of ${prefixes.map(p => `"${p}:"`).join(', ')}; got ${JSON.stringify(reason ?? null)}`
    )
  }
}

/**
 * Collapse every outcome that applies to a run into the one the run takes: the first status in
 * RUN_STATUS.precedence, with the reason of the first outcome of that status. No outcomes, or only
 * `ok` ones, resolve to `ok`.
 *
 * @param {Array<{status: string, reason?: string|null}>} outcomes
 */
export function resolveStatus(outcomes = []) {
  for (const outcome of outcomes) assertOutcome(outcome)
  for (const status of RUN_STATUS.precedence) {
    const hit = outcomes.find(outcome => outcome.status === status)
    if (hit) return { status, reason: status === 'ok' ? null : hit.reason }
  }
  return { status: 'ok', reason: null }
}

/** A cell is one run of the matrix inside a phase: task, arm and 1-based repetition. */
export function cellKey(cell) {
  return `${cell.task}/${cell.arm}/${cell.rep}`
}

function assertRowShape(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('a ledger row must be an object')
  for (const key of ['phase', 'task', 'arm']) {
    if (typeof row[key] !== 'string' || !row[key]) throw new Error(`a ledger row needs a non-empty string ${key}`)
  }
  if (!Number.isInteger(row.rep) || row.rep < 1) throw new Error('a ledger row needs rep as an integer of at least 1')
  assertOutcome(row)
}

function endsWithNewline(file) {
  const size = statSync(file).size
  if (size === 0) return true
  const fd = openSync(file, 'r')
  try {
    const byte = Buffer.alloc(1)
    readSync(fd, byte, 0, 1, size - 1)
    return byte[0] === 0x0a
  } finally {
    closeSync(fd)
  }
}

/**
 * Append one row. Validates first and writes nothing on refusal. Earlier rows are never touched;
 * a file whose last line is torn (no trailing newline) is refused rather than glued onto.
 */
export function appendRow(file, row) {
  assertRowShape(row)
  const line = JSON.stringify(row)
  if (line.includes('\n')) throw new Error('a ledger row must serialise to one line')
  mkdirSync(dirname(file), { recursive: true })
  if (existsSync(file) && !endsWithNewline(file)) {
    throw new Error(`${file} ends in a partial line; repair it by hand before appending (the ledger is never rewritten by the driver)`)
  }
  appendFileSync(file, line + '\n')
}

/** Every row, oldest first. A missing ledger is no rows; an unparsable line is an error naming it. */
export function readRows(file) {
  if (!existsSync(file)) return []
  const rows = []
  const lines = readFileSync(file, 'utf8').split('\n')
  lines.forEach((text, index) => {
    if (!text.trim()) return
    try {
      rows.push(JSON.parse(text))
    } catch (error) {
      throw new Error(`${file}:${index + 1} is not valid JSON (${error.message})`)
    }
  })
  return rows
}

/** The cells with no row in this phase, in their given order. A row of another phase never counts. */
export function pendingCells(cells, rows, phaseId) {
  const done = new Set(rows.filter(row => row.phase === phaseId).map(cellKey))
  return cells.filter(cell => !done.has(cellKey(cell)))
}

/**
 * Recipe freeze: refuse a new row for an arm whose recipe hash differs from the hash on that
 * phase's earlier rows. A new phase id, or an arm with no rows yet, is unaffected.
 */
export function assertRecipeFrozen({ rows, phase, arm, hash }) {
  const earlier = rows.filter(row => row.phase === phase && row.arm === arm && typeof row.recipeHash === 'string')
  const drifted = earlier.find(row => row.recipeHash !== hash)
  if (drifted) {
    throw new Error(
      `the recipe for arm ${arm} changed inside phase ${phase}: earlier rows carry ${drifted.recipeHash}, it now hashes to ${hash}. ` +
        `A recipe is frozen once a phase has rows for it; start a new phase id to run the edited recipe.`
    )
  }
}

/** JSON with every object's keys sorted, so that two equal values give one string. */
function canonicalJson(value) {
  return JSON.stringify(value, (key, item) =>
    item !== null && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.keys(item).sort().map(name => [name, item[name]]))
      : item
  )
}

/**
 * Living-spec freeze: refuse a phase whose earlier rows for this arm and task record another
 * `livingSpecs` value. A row without the field counts as null (spec: run-driver "Living specs are
 * frozen once a phase has rows").
 */
export function assertLivingSpecsFrozen({ rows, phase, arm, task, livingSpecs }) {
  const now = canonicalJson(livingSpecs ?? null)
  const drifted = rows.find(row => row.phase === phase && row.arm === arm && row.task === task && canonicalJson(row.livingSpecs ?? null) !== now)
  if (drifted) {
    throw new Error(
      `the living specs of arm ${arm} on task ${task} changed inside phase ${phase}: earlier rows record ` +
        `${canonicalJson(drifted.livingSpecs ?? null)}, this run would record ${now}. ` +
        `They are frozen once a phase has rows; start a new phase id to run the changed setting.`
    )
  }
}

/**
 * The phase's spend so far, for the ceiling: the sum of `ceilingSpendUsd` over its rows. That
 * field is the run's transcript recompute with unpriced models charged at the highest rates
 * (spec: run-driver "Phase ceiling"); a row without a number counts as zero.
 */
export function phaseSpend(rows, phaseId) {
  return rows
    .filter(row => row.phase === phaseId)
    .reduce((sum, row) => sum + (typeof row.ceilingSpendUsd === 'number' && Number.isFinite(row.ceilingSpendUsd) ? row.ceilingSpendUsd : 0), 0)
}

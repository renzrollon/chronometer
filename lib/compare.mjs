// The pure parts of bin/compare.mjs (spec: comparison-run): which commands a comparison is made of, what
// the operator is asked about, and the rule that reads the control before the comparison is paid for.
//
//   stepsOf({ phase, control, phaseRef, controlRef })  the seven children after the readiness check
//   setupStepOf(phaseRef), probeStepOf(id, phaseRef)   the children that prepare a runner
//   planText({ phase, control, probes })               the runs, the ceilings and the caps
//   gateOf({ control, rows }), gateText({ control, gate })
//   missingRuns({ phase, rows })                       how many planned runs of a phase have no row
//   unscoredText({ phases, rows })                     the runs whose row is not scored, each named
//
// A step is `{ name, script, args }`; `stepsOf` adds `part`, 'control' or 'comparison'. `phaseRef` and
// `controlRef` are what a command line must be given to reach the phase file (lib/phase.mjs phaseRefOf).

import { STATUS } from './criterion.mjs'
import { cellKey, isScored } from './ledger.mjs'
import { interleave } from './phase.mjs'
import { BUILTIN_SKILLS } from './probe-ids.mjs'

/** The exit codes of the command; 75 is the driver's own and is passed on. */
export const EXIT = Object.freeze({ DONE: 0, STEP: 1, REFUSED: 2, GATE: 3 })

/** How many of an arm's planned runs of the control may fail to pass. */
export const MAX_NOT_PASSED = 1

const CHAIN_CAPS = Object.freeze({ usd: 10, turns: 200, minutes: 45 })
const BUILTIN_SKILLS_CAPS = Object.freeze({ usd: 1, turns: 2 })

/** The caps a probe is started under, or null for one that takes a single short call and gets no flag. */
export function probeCapsOf(id) {
  if (id === BUILTIN_SKILLS) return BUILTIN_SKILLS_CAPS
  return id.endsWith('-chain') ? CHAIN_CAPS : null
}

export function probeStepOf(id, phaseRef) {
  const caps = probeCapsOf(id)
  const flags = caps ? ['--max-budget-usd', String(caps.usd), '--max-turns', String(caps.turns), ...(caps.minutes ? ['--timeout-minutes', String(caps.minutes)] : [])] : []
  return { name: `the probe ${id}`, script: 'bin/probe.mjs', args: [id, '--phase', phaseRef, ...flags] }
}

export function setupStepOf(phaseRef) {
  return { name: 'the setup', script: 'bin/setup.mjs', args: [phaseRef] }
}

/** The children of a comparison on a ready runner, in order: the control's, then the comparison's. */
export function stepsOf({ phase, control, phaseRef, controlRef }) {
  const step = (part, script, what) => {
    const [config, ref] = part === 'control' ? [control, controlRef] : [phase, phaseRef]
    return { part, name: `${what} of the ${part} ${config.id}`, script, args: [ref] }
  }
  return [
    step('control', 'bin/run.mjs', 'the runs'),
    step('control', 'bin/mutation.mjs', 'the planted faults'),
    step('control', 'bin/report.mjs', 'the report'),
    step('comparison', 'bin/run.mjs', 'the runs'),
    step('comparison', 'bin/mutation.mjs', 'the planted faults'),
    step('comparison', 'bin/report.mjs', 'the report'),
    step('comparison', 'bin/summary.mjs', 'the summary')
  ]
}

/** A cap bounds one step of a probe, not the probe: bin/probe.mjs gives the flags to each call. */
function capsText(caps) {
  if (!caps) return 'one short call, no cap'
  return `each step under $${caps.usd}, ${caps.turns} turns${caps.minutes ? `, ${caps.minutes} minutes` : ''}`
}

/** What the operator says yes to. `probes`: the ids that have no passing verdict now. */
export function planText({ phase, control, probes }) {
  const line = (what, config) => `  ${what} ${config.id}: ${interleave(config).length} runs, ceiling $${config.ceilingUsd}`
  return [
    `The plan of ${phase.id}:`,
    line('control', control),
    line('comparison', phase),
    ...(probes.length > 0
      ? ['  probes without a passing verdict, run first. No ceiling covers a probe, and a chain has several steps:', ...probes.map(id => `    ${id}: ${capsText(probeCapsOf(id))}`)]
      : ['  probes: none, each has a passing verdict']),
    '  A run that already has a row is not made or paid for again.'
  ].join('\n')
}

/**
 * The rule of "The control is read before the comparison is paid for". A run passes when it is scored
 * and completed its workflow. An arm passes when at most MAX_NOT_PASSED of its planned runs does not
 * pass and each task has a run of it that does. A planned run without a row does not pass, and one is
 * enough to stop the comparison, whatever the arms say.
 *
 * @param {{ control: object, rows: object[] }} o `rows`: the whole ledger, or the control's rows
 * @returns {{ ok: boolean, planned: number, missing: number, arms: Array<{ arm: string, ok: boolean, couldPass: boolean,
 *   planned: number, notPassed: Array<{ run: string, row: object|null }>, tasksWithout: string[] }> }}
 */
export function gateOf({ control, rows }) {
  const byCell = new Map(rows.filter(row => row.phase === control.id).map(row => [cellKey(row), row]))
  const runs = interleave(control).map(cell => {
    const row = byCell.get(cellKey(cell)) ?? null
    return { ...cell, row, passed: row !== null && isScored(row.status) && row.criteria?.['workflow-complete'] === STATUS.PASS }
  })
  const arms = control.arms.map(arm => {
    const own = runs.filter(run => run.arm === arm)
    const notPassed = own.filter(run => !run.passed).map(run => ({ run: run.row?.runId ?? cellKey(run), row: run.row }))
    const tasksWithout = control.tasks.filter(task => !own.some(run => run.task === task && run.passed))
    // Whether the arm would pass if every run that has no row yet passed: a control that only stopped early can still be finished.
    const couldPass = notPassed.filter(entry => entry.row !== null).length <= MAX_NOT_PASSED && control.tasks.every(task => own.some(run => run.task === task && (run.passed || run.row === null)))
    return { arm, ok: notPassed.length <= MAX_NOT_PASSED && tasksWithout.length === 0, couldPass, planned: own.length, notPassed, tasksWithout }
  })
  const missing = runs.filter(run => run.row === null).length
  return { ok: missing === 0 && arms.every(arm => arm.ok), planned: runs.length, missing, arms }
}

/** How many planned runs of a phase have no row: a driver that reached its ceiling exits 0 all the same. */
export function missingRuns({ phase, rows }) {
  const have = new Set(rows.filter(row => row.phase === phase.id).map(cellKey))
  return interleave(phase).filter(cell => !have.has(cellKey(cell))).length
}

/**
 * What the operator reads before exit code 0, which says only that every run has a row: each planned run of
 * `phases` whose row is not scored, with its phase, run id, status and reason, or that there is none.
 */
export function unscoredText({ phases, rows }) {
  const planned = phases.flatMap(config => interleave(config).map(cell => rows.find(row => row.phase === config.id && cellKey(row) === cellKey(cell))))
  const unscored = planned.filter(row => row && !isScored(row.status))
  const what = `the ${planned.length} runs of ${phases.map(config => config.id).join(' and ')}`
  if (unscored.length === 0) return `All of ${what} are scored.`
  return [
    `${unscored.length} of ${what} ${unscored.length === 1 ? 'is' : 'are'} not scored:`,
    ...unscored.map(row => `  ${row.phase} ${notPassedText({ run: row.runId, row })}`)
  ].join('\n')
}

function notPassedText({ run, row }) {
  if (!row) return `${run}: no row`
  const why = isScored(row.status) ? `workflow-complete ${row.criteria?.['workflow-complete'] ?? 'unobserved'}` : (row.reason ?? 'no reason recorded')
  return `${run}: ${row.status} (${why})`
}

/** The gate in words: every arm, each run of it that did not pass, and what follows. */
export function gateText({ control, gate }) {
  const lines = [`The control ${control.id}, read before the comparison is paid for:`]
  for (const { arm, ok, planned, notPassed, tasksWithout } of gate.arms) {
    lines.push(`  ${arm}: ${ok ? 'passes' : 'DOES NOT PASS'}, ${planned - notPassed.length} of ${planned} runs completed their workflow${tasksWithout.length ? `, none on ${tasksWithout.join(', ')}` : ''}`)
    lines.push(...notPassed.map(entry => `    did not pass: ${notPassedText(entry)}`))
  }
  if (gate.missing > 0) lines.push(`  ${gate.missing} of the ${gate.planned} planned runs of the control ${gate.missing === 1 ? 'is' : 'are'} missing: the control ended before every run had a row`)
  if (gate.ok) return lines.join('\n')
  // Runs that are only missing are made by the next start; a workflow that does not pass is a matter for the plan.
  lines.push(
    gate.arms.every(arm => arm.couldPass)
      ? 'No run of the comparison was started. The control is not complete: when what stopped it is put right, the same command makes the missing runs and reads the control again.'
      : 'No run of the comparison was started. The plan has to be changed before more is paid for.'
  )
  return lines.join('\n')
}

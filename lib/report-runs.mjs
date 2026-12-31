// The tables of the report that read whole runs rather than one criterion (spec: eval-report "What the
// headline leaves out"). Each appears only when some row has what it needs, so the report of an older
// phase stays as it was.
//
//   Runs that did not end ok   the hidden result of capped and stalled runs beside the scored ones, for
//                              a phase graded by rules 2 (lib/conditions.mjs)
//   Strength of the arms' own tests   planted faults noticed (bin/mutation.mjs) and red runs of the suite,
//                              over the runs that a comparison of two arms may pair
//   The arm the phase asks about   against each other arm, on these tasks (`focusArm` of the phase), or
//                              against the arms that the phase lists (`focusAgainst`)
//   Cost by model   for a phase in which an arm ran on more than one model

import { isScored } from './ledger.mjs'
import { holmAdjust, median, withinTaskPermutationTest } from './stats.mjs'

/** Printed above the comparisons of a phase graded by rules 2, where `comparable` of bin/report.mjs pairs more than `ok` runs. */
export const PAIRING_NOTE =
  'In this phase a run that stalled or was capped is paired with the result it left behind, by a rule fixed before the first row. Leaving it out would hide the runs of the arm that stops.'

/** Names joined by commas and a final "and". */
const listed = names => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)

/**
 * The comparison a phase was made for (`focusArm`): that arm against every other one, on each of
 * `metrics`, as one Holm family that holds nothing else. `focusAgainst` puts the arms it lists in the
 * place of every other one, so that a phase of many arms can keep the family small. The result then
 * also has those arms (`against`) and the other arms with rows (`leftOut`), for the text to name. A
 * listed arm without rows keeps its place in the table, as a comparison without runs.
 */
export function focusComparison(runs, { focusArm, focusAgainst = null, arms, metrics, seed }) {
  if (!focusArm || !arms.includes(focusArm)) return null
  const mine = runs.filter(run => run.arm === focusArm)
  const others = arms.filter(arm => arm !== focusArm)
  const entries = metrics.flatMap(metric => (focusAgainst ?? others).map(against => ({ against, metric: metric.key, label: metric.label, ...withinTaskPermutationTest(mine, runs.filter(run => run.arm === against), metric.valueOf, { seed }) })))
  const adjusted = holmAdjust(entries.map(entry => entry.p))
  return {
    focusArm,
    ...(focusAgainst ? { against: focusAgainst, leftOut: others.filter(arm => !focusAgainst.includes(arm)) } : {}),
    entries: entries.map((entry, i) => ({ ...entry, pAdjusted: adjusted[i] }))
  }
}

/** Which arms the family leaves out, as a sentence that follows another one, or '' when it leaves none out. */
function leftOutText(names = []) {
  if (names.length === 0) return ''
  const one = names.length === 1
  return ` The ${one ? 'arm' : 'arms'} ${listed(names.map(name => `\`${name}\``))} ${one ? 'is' : 'are'} not in this family, but every other table still holds ${one ? 'it' : 'them'}.`
}

/**
 * The section of that comparison. Its heading and its text name the arms when the phase lists them.
 * `note` is what the phase says about the runs it pairs, or null when it pairs `ok` runs only.
 */
export function appendFocus(lines, label, focus, table, note = null) {
  if (!focus) return
  const tested = focus.entries.filter(entry => entry.tested).length
  const signed = value => (value === null ? '–' : `${value >= 0 ? '+' : ''}${value.toFixed(3)}`)
  const p = value => (value === null || value === undefined ? '–' : value < 0.001 ? '<0.001' : value.toFixed(3))
  lines.push(`## ${focus.focusArm} against ${focus.against ? listed(focus.against) : 'each other arm'}`, '', `The comparison this phase was made for, fixed in its file. Inside each task the runs of both arms are dealt again 10,000 times, so p says whether the difference on these tasks is more than run-to-run luck. It does not speak for other tasks; the sign-flip tests below do. Holm over the ${tested} comparison${tested === 1 ? '' : 's'} of this table.${leftOutText(focus.leftOut)}`, '')
  if (note) lines.push(note, '')
  table(lines, `${focus.focusArm} minus the other arm`, label, ['Measure', 'Against', 'tasks', 'runs', 'mean difference', 'p', 'Holm p', 'note'], focus.entries.map(entry => [entry.label, entry.against, entry.tasks, entry.runs.join(' and '), signed(entry.meanDiff), p(entry.p), p(entry.pAdjusted), entry.reason ?? '']))
}

const share = (hits, n) => (n === 0 ? '–' : `${hits} of ${n}`)
const percent = value => (value === null ? '–' : `${(100 * value).toFixed(0)}%`)

/** Per arm: runs that pass every hidden test, among the scored ones and with the capped and stalled ones added. */
export function unfinishedStats(runs, arms) {
  const unfinished = runs.filter(run => run.graderRules >= 2 && (run.status === 'stalled' || run.status === 'capped') && run.pass !== null)
  if (unfinished.length === 0) return null
  return arms.map(arm => {
    const mine = runs.filter(run => run.arm === arm && run.pass !== null)
    const scored = mine.filter(run => run.status === 'ok')
    const added = mine.filter(run => unfinished.includes(run))
    const passing = list => list.filter(run => run.pass).length
    return { arm, scored: { pass: passing(scored), n: scored.length }, all: { pass: passing(scored) + passing(added), n: scored.length + added.length }, added: added.length }
  })
}

/**
 * Per task and arm: faults noticed over faults planted, and how often the suite was red on its own code.
 * It counts scored runs, so give it the runs as a comparison sees them (`comparable` of bin/report.mjs).
 */
export function strengthStats(runs, arms, tasks) {
  const cells = []
  for (const task of tasks) {
    for (const arm of arms) {
      const mine = runs.filter(run => run.task === task && run.arm === arm && isScored(run.status))
      const mutated = mine.map(run => run.mutation).filter(Boolean)
      const observed = mutated.filter(record => record.status === 'observed')
      const suites = mine.map(run => run.ownSuite).filter(Boolean)
      if (mutated.length === 0 && suites.length === 0) continue
      const sum = (list, key) => list.reduce((total, entry) => total + entry[key], 0)
      cells.push({
        task,
        arm,
        runs: mine.length,
        caught: sum(observed, 'caught'),
        planted: sum(observed, 'planted'),
        score: median(observed.map(record => record.score)),
        unobserved: mutated.length - observed.length,
        // Null is the limit "every site"; a record without the field says nothing about its limit.
        limits: [...new Set(observed.map(record => record.max).filter(max => max === null || Number.isInteger(max)))],
        suiteRuns: sum(suites, 'runs'),
        redRuns: sum(suites, 'redRuns')
      })
    }
  }
  return cells.length ? cells : null
}

/** Per arm: the share of its cost that each model took, or null when no arm used two or the phase is older than rules 2. */
export function modelStats(runs, arms) {
  if (!runs.some(run => run.graderRules >= 2)) return null
  const rows = arms.map(arm => {
    const usd = {}
    for (const run of runs.filter(entry => entry.arm === arm)) {
      for (const [model, entry] of Object.entries(run.perModel ?? {})) if (typeof entry?.usd === 'number') usd[model] = (usd[model] ?? 0) + entry.usd
    }
    const total = Object.values(usd).reduce((sum, value) => sum + value, 0)
    return { arm, total, models: Object.entries(usd).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([model, value]) => ({ model, usd: value, share: total ? value / total : null })) }
  })
  return rows.some(row => row.models.length > 1) ? rows : null
}

/** What to say when the counted scores were taken with different limits, or null when they were not. "Every site" is one, and the last named. */
function limitsNote(strength) {
  const counted = [...new Set(strength.flatMap(cell => cell.limits))]
  const limits = [...counted.filter(max => max !== null).sort((a, b) => a - b), ...(counted.includes(null) ? ['every site'] : [])]
  if (limits.length < 2) return null
  return `The runs in this table were not all measured with the same limit on the faults planted per run. The limits are ${listed(limits)}. Do not compare scores taken with different limits: \`node bin/mutation.mjs <phase> --force\` measures every run again with one limit.`
}

/** `table` is the report's own table writer: `(lines, caption, label, header, rows)`. */
export function appendRunTables(lines, label, { unfinished, strength, models }, table) {
  if (unfinished) {
    lines.push('## Runs that did not end ok', '', 'The pass rates in this report\'s other tables count `ok` runs only, while its comparisons of two arms also pair a capped or stalled run with the result it left behind. A run that stopped after its work was done can still pass the hidden tests, so this table shows both counts. Neither replaces the other: which one is the headline is fixed before a phase runs.', '')
    table(lines, 'Runs that pass every hidden test', label, ['Arm', 'scored runs', 'with the capped and stalled runs', 'runs added'], unfinished.map(row => [row.arm, share(row.scored.pass, row.scored.n), share(row.all.pass, row.all.n), row.added]))
  }
  if (strength) {
    lines.push('## Strength of the arms\' own tests', '', 'Small faults are planted in the production lines each arm added, one at a time, and the arm\'s own tests run on each (`node bin/mutation.mjs`). Some faults change nothing a test could see, so read a score against the other arms on the same task, never alone. Red runs count how often the arm\'s own suite failed on the arm\'s own code. The table counts the runs that a comparison of two arms may pair: `ok` runs and, in a phase graded by rules 2, capped and stalled runs too. A harness_failure or contaminated run is never counted.', '')
    const note = limitsNote(strength)
    if (note) lines.push(note, '')
    table(lines, 'Planted faults noticed and red suite runs', label, ['Task', 'Arm', 'runs', 'faults noticed', 'score (median)', 'without a score', 'red suite runs'], strength.map(cell => [cell.task, cell.arm, cell.runs, share(cell.caught, cell.planted), percent(cell.score), cell.unobserved, share(cell.redRuns, cell.suiteRuns)]))
  }
  if (models) {
    lines.push('## Cost by model', '', 'An arm may route part of its work to another model than the phase\'s. This is the share of its list-price cost each model took, over all of its runs, however they ended.', '')
    table(lines, 'Cost by model', label, ['Arm', 'cost USD', 'models'], models.map(row => [row.arm, row.total.toFixed(2), row.models.map(entry => `${entry.model} ${percent(entry.share)}`).join(', ') || '–']))
  }
}

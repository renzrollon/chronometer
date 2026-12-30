// The section of reviewed problems (eval-report: Reviewed problems in the report, and the four
// requirements after it; design 11). It reads pass 1 of the phase's grids of runs, as stored, beside the
// phase's ledger rows. It prints ids and numbers and no claim, and it tests nothing.
//
//   reviewedSection({ phase, rows, arms, controlArms, grids, pairsOf }) -> section, or null without a grid
//   appendReviewed(lines, label, section, table)
//   reviewedForSpecs(grids, { phaseId, controlId }) -> what `specsComparison` reads as `reviewed`, or null
//
// A grid holds `answers: [{ id, role, phase, arm, deciding }]`, `leftOut: [{ id, phase, reason,
// models? }]`, `floors` and `passes`. A run id repeats between a phase and its control, so an answer is
// matched by its phase and its run id.

const HEADING = '## Reviewed problems'
const UNOBSERVED = 'unobserved'
const NOT_REVIEWED = 'not reviewed'
const KINDS = Object.freeze(['stated', 'implied', 'established'])
const BASES = Object.freeze(['request', 'code'])

const natural = new Intl.Collator('en', { numeric: true }).compare
const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
const numberOr = (value, other = UNOBSERVED) => (Number.isFinite(value) ? value : other)

/** The run an answer of a grid is: its `runId`, or its id without the phase that keeps ids apart. */
function runIdOfAnswer(answer) {
  if (answer.runId) return answer.runId
  const prefix = `${answer.phase}/`
  return answer.id.startsWith(prefix) ? answer.id.slice(prefix.length) : answer.id
}

/** The run columns of a grid that belong to `phaseId`, by run id. */
function runsOf(grid, phaseId) {
  const columns = (grid.answers ?? []).filter(answer => answer.role === 'run' && answer.phase === phaseId && !answer.noRow && !answer.aside)
  return new Map(columns.map(answer => [runIdOfAnswer(answer), answer]))
}

const reviewedOf = figure => figure?.reviewedProblems ?? figure?.reviewed

export function reviewedForSpecs(grids, { phaseId, controlId }) {
  if (!grids?.length) return null
  const side = id => Object.fromEntries(grids.flatMap(grid =>
    [...runsOf(grid, id)].map(([runId, answer]) => [runId, reviewedOf(grid.passes?.[1]?.answers?.[answer.id])])))
  const tasks = Object.fromEntries(grids.map(grid => [grid.task, {
    complete: grid.passes?.[1]?.complete === true,
    reference: (grid.answers ?? []).some(answer => answer.role === 'reference')
  }]))
  return { tasks, kept: side(phaseId), withheld: side(controlId) }
}

/** A row's unmet behaviours by kind, from the ledger: it needs no review. */
function unmetByKind(row) {
  const behaviours = row.hidden?.behaviours
  if (!behaviours) return null
  const kinds = Object.entries(behaviours.kinds ?? {})
    .filter(([, entry]) => Number.isFinite(entry?.met) && Number.isFinite(entry?.total))
  if (!kinds.length) return { behaviour: behaviours.unmet?.length ?? behaviours.total - behaviours.met }
  const rank = kind => (KINDS.includes(kind) ? KINDS.indexOf(kind) : KINDS.length)
  return Object.fromEntries(kinds.sort(([a], [b]) => rank(a) - rank(b)).map(([kind, entry]) => [kind, entry.total - entry.met]))
}

function runEntry(row, answer, pass) {
  const entry = { runId: row.runId, arm: row.arm, status: row.status, unmet: unmetByKind(row) }
  if (!answer) return { ...entry, reviewed: false, classes: null, problems: null, count: null, readOnly: null }
  const figure = pass?.answers?.[answer.id]
  const classes = figure?.classes
  return {
    ...entry,
    reviewed: true,
    classes: classes && typeof classes === 'object' ? Object.fromEntries(BASES.map(name => [name, classes[name] ?? 0])) : UNOBSERVED,
    problems: numberOr(reviewedOf(figure)),
    count: numberOr(figure?.count),
    readOnly: figure?.readOnly ?? []
  }
}

/** Why pass 1 of a grid is incomplete, in numbers, or null when it is complete. */
function incompleteOf(pass) {
  if (pass?.complete === true) return null
  if (!pass) return 'it holds no pass 1'
  return `cells not run: ${pass.notRun ?? 0}; waiting for ${plural(pass.waits?.runs ?? 0, 'run')} and ${plural(pass.waits?.reviews ?? 0, 'review')}`
}

function floorsOf(grid, incomplete) {
  const read = floor => {
    if (incomplete) return { value: UNOBSERVED, pairs: 0, reason: 'pass 1 of the grid is incomplete' }
    return floor ?? { value: UNOBSERVED, pairs: 0, reason: 'the grid holds none' }
  }
  return { first: read(grid.floors?.first), second: read(grid.floors?.second) }
}

/** The difference of every pair of arms with a mean, marked against the larger observed floor. */
function gapsOf(means, floors, pairsOf) {
  const byArm = new Map(means.filter(entry => Number.isFinite(entry.mean)).map(entry => [entry.arm, entry.mean]))
  const observed = [floors.first.value, floors.second.value].filter(Number.isFinite)
  return pairsOf([...byArm.keys()]).map(({ arm, against }) => {
    const difference = byArm.get(arm) - byArm.get(against)
    const mark = !observed.length ? 'no floor' : Math.abs(difference) <= Math.max(...observed) + 1e-9 ? 'within the floors' : null
    return { arm, against, difference, mark }
  })
}

function taskSection({ task, grid, phase, rows, arms, controlArms, pairsOf }) {
  if (!grid) return { task, grid: false }
  const pass = grid.passes?.[1]
  const incomplete = incompleteOf(pass)
  const columns = runsOf(grid, phase.id)
  const leftOut = (grid.leftOut ?? []).filter(entry => entry.phase === phase.id)
  const otherModel = new Map(leftOut.filter(entry => entry.models?.length).map(entry => [runIdOfAnswer(entry), entry.models]))

  // Without the control's arms at hand, the grid's own columns say which arms decide.
  const decidingArms = controlArms ?? (phase.control ? [...columns.values()].filter(answer => answer.deciding).map(answer => answer.arm) : arms)
  const runs = []
  const apart = []
  const mine = rows.filter(row => row.task === task)
  const ordered = mine.sort((a, b) => arms.indexOf(a.arm) - arms.indexOf(b.arm) || natural(a.runId, b.runId))
  for (const row of ordered) {
    if (otherModel.has(row.runId)) continue
    const answer = columns.get(row.runId)
    if (answer ? answer.deciding : decidingArms.includes(row.arm)) runs.push(runEntry(row, answer, pass))
    else if (answer) apart.push(runEntry(row, answer, pass))
  }

  const means = arms.flatMap(arm => {
    const reviewed = runs.filter(run => run.arm === arm && run.reviewed)
    if (!reviewed.length) return []
    const values = reviewed.map(run => run.problems).filter(Number.isFinite)
    if (incomplete || !values.length) return [{ arm, runs: reviewed.length, mean: UNOBSERVED }]
    return [{ arm, runs: values.length, mean: mean(values) }]
  })
  const floors = floorsOf(grid, incomplete)
  return {
    task,
    grid: true,
    incomplete,
    runs,
    arms: means,
    probes: { accepted: numberOr(pass?.tallies?.accepted), admitted: incomplete ? UNOBSERVED : numberOr(pass?.tallies?.admitted) },
    floors,
    gaps: gapsOf(means, floors, pairsOf),
    apart,
    leftOut: [...otherModel].map(([runId, models]) => ({ runId, models }))
  }
}

/** `arms` are the phase's arms in the report's order; `controlArms` is null when they are not known. */
export function reviewedSection({ phase, rows, arms, controlArms = null, grids, pairsOf }) {
  if (!grids?.length) return null
  const byTask = new Map(grids.map(grid => [grid.task, grid]))
  const tasks = [...new Set([...rows.map(row => row.task), ...byTask.keys()])].sort(natural)
  return {
    pass: 1,
    leads: phase.reviewedProblems !== 'measure',
    tasks: tasks.map(task => taskSection({ task, grid: byTask.get(task), phase, rows, arms, controlArms, pairsOf }))
  }
}

const listOf = (counts, names) => names.filter(name => counts[name] > 0).map(name => `${counts[name]} ${name}`).join(', ') || 'none'

const RUN_HEADER = ['Arm', 'Run', 'Status', 'unmet behaviours', 'reviewed problems by class', 'reviewed problems', 'count', 'read-only']

function runCells(run) {
  const unmet = run.unmet ? listOf(run.unmet, Object.keys(run.unmet)) : '–'
  if (!run.reviewed) return [run.arm, run.runId, run.status, unmet, NOT_REVIEWED, NOT_REVIEWED, NOT_REVIEWED, '–']
  const classes = run.classes === UNOBSERVED ? UNOBSERVED : listOf(run.classes, BASES)
  return [run.arm, run.runId, run.status, unmet, classes, run.problems, run.count, run.readOnly.join(', ') || 'none']
}

const floorLine = (what, floor) => (Number.isFinite(floor.value)
  ? `Floor from ${what}: ${floor.value.toFixed(2)} reviewed problems, over ${plural(floor.pairs, 'pair')}.`
  : `Floor from ${what}: ${UNOBSERVED} (${floor.reason}).`)

const signed = value => `${value > 0 ? '+' : ''}${value.toFixed(2)}`

function appendTask(lines, label, entry, table) {
  const { task } = entry
  if (!entry.grid) {
    lines.push(`Task ${task} has no grid, so none of its runs is shown here.`, '')
    return
  }
  if (entry.incomplete) lines.push(`The grid of task ${task} is incomplete: ${entry.incomplete}. Its reviewed problems, counts and admitted probes are ${UNOBSERVED} for that reason.`, '')
  if (entry.runs.length) table(lines, `Task ${task}, per deciding run`, label, RUN_HEADER, entry.runs.map(runCells))
  if (entry.arms.length) {
    table(lines, `Task ${task}, mean reviewed problems per arm over its reviewed deciding runs`, label, ['Arm', 'mean', 'over'],
      entry.arms.map(({ arm, runs, mean: value }) => [arm, Number.isFinite(value) ? value.toFixed(2) : value, plural(runs, 'run')]))
  }
  lines.push(floorLine('the same answer in two passes', entry.floors.first), floorLine('two deciding runs of one arm', entry.floors.second), '')
  lines.push(`Probes: ${entry.probes.accepted} accepted, ${entry.probes.admitted} admitted.`, '')
  if (entry.gaps.length) {
    table(lines, `Task ${task}, gaps between arms: mean reviewed problems of the first minus the second`, label, ['Arm', 'Against', 'difference', 'mark'],
      entry.gaps.map(gap => [gap.arm, gap.against, signed(gap.difference), gap.mark ?? '–']))
  }
  if (entry.apart.length) {
    lines.push('These runs do not decide: each was marked against the probes of the deciding runs only, and enters no mean, floor, gap or test.', '')
    table(lines, `Task ${task}, runs that do not decide`, label, RUN_HEADER, entry.apart.map(runCells))
  }
  for (const { runId, models } of entry.leftOut) lines.push(`Left out of the grid of task ${task} because another model reviewed it: \`${runId}\` (${models.join(', ')}).`, '')
}

export function appendReviewed(lines, label, section, table) {
  if (!section) return
  lines.push(HEADING, '')
  lines.push(`From pass ${section.pass} of each task's grid. A reviewed problem is a broken rule that the hidden tests did not already count, and an answer's count is its reviewed problems and its unmet behaviours.${section.leads ? ' The count is information only: it is in no test of this report.' : ''}`, '')
  for (const entry of section.tasks) appendTask(lines, label, entry, table)
}

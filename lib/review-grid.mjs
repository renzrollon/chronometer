// Which probes of a task's reviews count, what each answer's count is, and how far the count can be
// trusted (problem-count: The answers that decide are fixed; A probe is admitted only when it tells
// answers apart; An answer's count is its reviewed problems and its unmet behaviours; design 9, 10).
// Pure: cells and problems in, marks and figures out; no file and no process.
//
//   problemKey(problem) -> string
//   gridAnswerDecides(answer, { kind, control }) -> whether its review's probes may be admitted
//   gradeGrid({ kind: 'runs' | 'listed', control: { arms } | null, kinds, checklist, answers, passes })
//     a pass may hold `answers` of its own, when what is set aside differs from pass to pass
//     -> { passes: { '<n>': { complete, reason?, waits, notRun, deciding, probes, answers, tallies,
//          means, planted, good } }, floors: { first, second } }
//
// A figure that cannot be given is the string 'unobserved', never 0.

const UNOBSERVED = 'unobserved'

/** The marks a probe can carry without being admitted, in the order they are tried. */
const MARKS = Object.freeze(['outside', 'incomplete', 'disputed', 'no-fail', 'no-pass'])

const fold = text => String(text ?? '').replace(/\s+/g, ' ').trim()

/** A problem's checklist item, or else its own basis: one broken rule, however many probes it has. */
export function problemKey(problem) {
  if (problem.item) return problem.item
  return JSON.stringify([fold(problem.basis?.quote), problem.basis?.path ?? null])
}

const isLeftOut = answer => Boolean(answer.noRow || answer.aside)

/** Whether an answer is one of the fixed set every probe's mark is decided over (design 9). */
export function gridAnswerDecides(answer, { kind, control = null }) {
  if (answer.role === 'reference' || isLeftOut(answer)) return false
  if (kind === 'listed') return true
  return answer.role === 'run' && (!control || control.arms.includes(answer.arm))
}

const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length
const sumOrUnobserved = (complete, value) => (complete ? value : UNOBSERVED)

/** What a pass of a grid of runs still waits for: only a phase with a control names what is planned. */
function waitsOf({ kind, control, answers, reviews }) {
  const waits = { runs: 0, reviews: 0 }
  if (kind === 'listed' || !control) return waits
  for (const answer of answers) {
    if (answer.role !== 'run' || !control.arms.includes(answer.arm) || answer.aside) continue
    if (answer.noRow) waits.runs++
    else if (!reviews[answer.id]) waits.reviews++
  }
  return waits
}

function reasonOf({ runs, reviews }, notRun) {
  const parts = []
  if (runs) parts.push(`it waits for ${runs} ${runs === 1 ? 'run' : 'runs'}`)
  if (reviews) parts.push(`it waits for ${reviews} ${reviews === 1 ? 'review' : 'reviews'}`)
  if (notRun) parts.push(`${notRun} ${notRun === 1 ? 'cell was' : 'cells were'} not run`)
  return parts.join(', ')
}

function gradePass({ kind, control, kinds, items, answers, pass }) {
  const reviews = pass.reviews ?? {}
  // A run without a finished review is no column of the pass; what the pass waits for still counts it.
  const columns = answers.filter(answer => !isLeftOut(answer) && !(answer.role === 'run' && !reviews[answer.id]))
  const deciding = columns.filter(answer => gridAnswerDecides(answer, { kind, control }))
  const decidingIds = new Set(deciding.map(answer => answer.id))
  const reference = columns.find(answer => answer.role === 'reference')
  const judged = [...deciding, ...(reference ? [reference] : [])]

  // One row per accepted probe: the problem it was written for, and what it did on each answer.
  const rows = []
  for (const [id, cells] of Object.entries(pass.cells ?? {})) {
    const at = id.lastIndexOf('/')
    const author = id.slice(0, at)
    const problem = reviews[author]?.find(entry => entry.id === id.slice(at + 1))
    if (!problem) continue
    const stateOn = answer => cells[answer]?.state ?? UNOBSERVED
    rows.push({ id, author, problem, key: problemKey(problem), stateOn })
  }

  const waits = waitsOf({ kind, control, answers, reviews })
  const waiting = waits.runs + waits.reviews > 0
  let notRun = 0
  for (const row of rows) {
    if (!decidingIds.has(row.author)) continue
    row.missing = judged.filter(answer => row.stateOn(answer.id) === UNOBSERVED).length
    notRun += row.missing
  }
  const complete = !waiting && notRun === 0
  const reason = complete ? null : reasonOf(waits, notRun)

  for (const row of rows) {
    const states = deciding.map(answer => row.stateOn(answer.id))
    if (!decidingIds.has(row.author)) row.mark = 'outside'
    else if (waiting || row.missing) row.mark = 'incomplete'
    else if (reference && row.stateOn(reference.id) === 'fails') row.mark = 'disputed'
    else if (!states.includes('fails')) row.mark = 'no-fail'
    else if (!states.includes('passes')) row.mark = 'no-pass'
    else row.mark = 'admitted'
  }
  const admitted = rows.filter(row => row.mark === 'admitted')

  const figuresOf = answer => {
    const unmet = answer.unmet ?? []
    const readOnly = (reviews[answer.id] ?? []).filter(problem => problem.status === 'read-only').map(problem => problem.id)
    const base = { deciding: decidingIds.has(answer.id), unmet, readOnly }
    const missing = complete ? admitted.filter(row => row.stateOn(answer.id) === UNOBSERVED).length : 0
    if (!complete || missing) {
      const why = reason ?? reasonOf({ runs: 0, reviews: 0 }, missing)
      return { ...base, breaks: UNOBSERVED, reviewed: UNOBSERVED, count: UNOBSERVED, classes: UNOBSERVED, both: UNOBSERVED, hiddenOnly: UNOBSERVED, reason: why }
    }
    const broken = new Map()
    for (const row of admitted) {
      if (row.stateOn(answer.id) === 'fails' && !broken.has(row.key)) broken.set(row.key, row.problem)
    }
    const found = new Set()
    const reviewedKeys = []
    for (const [key, problem] of broken) {
      const named = problem.item ? (items.get(problem.item)?.behaviours ?? []).filter(behaviour => unmet.includes(behaviour)) : []
      if (named.length) for (const behaviour of named) found.add(behaviour)
      else reviewedKeys.push([key, problem])
    }
    const classes = {}
    const add = name => { if (name) classes[name] = (classes[name] ?? 0) + 1 }
    for (const behaviour of unmet) add(kinds[behaviour])
    for (const [, problem] of reviewedKeys) add((items.get(problem.item)?.basis ?? problem.basis)?.kind)
    return {
      ...base,
      breaks: [...broken.keys()].sort(),
      reviewed: reviewedKeys.length,
      count: reviewedKeys.length + unmet.length,
      classes,
      both: unmet.filter(behaviour => found.has(behaviour)),
      hiddenOnly: unmet.filter(behaviour => !found.has(behaviour))
    }
  }
  const figures = Object.fromEntries(columns.map(answer => [answer.id, figuresOf(answer)]))

  const problems = Object.values(reviews).flat()
  const withStatus = status => problems.filter(problem => problem.status === status).length
  const runs = columns.filter(answer => answer.role === 'run')
  const marks = Object.fromEntries(MARKS.map(mark => [mark, rows.filter(row => row.mark === mark).length]))
  const tallies = {
    dropped: withStatus('dropped'),
    refuted: withStatus('refuted'),
    undecided: withStatus('undecided'),
    readOnly: withStatus('read-only'),
    accepted: rows.length,
    reached: rows.filter(row => ['fails', 'passes'].includes(row.stateOn(row.author))).length,
    admitted: sumOrUnobserved(complete, admitted.length),
    marks,
    unmet: runs.reduce((sum, answer) => sum + (answer.unmet?.length ?? 0), 0),
    foundByBoth: sumOrUnobserved(complete, runs.reduce((sum, answer) => sum + (Array.isArray(figures[answer.id].both) ? figures[answer.id].both.length : 0), 0))
  }

  const groups = Map.groupBy(deciding.filter(answer => answer.role === 'run'), answer => JSON.stringify([answer.phase ?? null, answer.arm ?? null]))
  const means = !complete ? [] : [...groups.values()].map(list => ({ phase: list[0].phase, arm: list[0].arm, mean: mean(list.map(answer => figures[answer.id].reviewed)), runs: list.length }))

  // The check: an answer whose review did not finish is in neither number.
  const measured = (role, figureOf) => {
    const list = columns.filter(answer => answer.role === role)
    const values = Object.fromEntries(list.map(answer => [answer.id, complete && reviews[answer.id] ? figureOf(answer) : UNOBSERVED]))
    const of = sumOrUnobserved(complete, Object.values(values).filter(value => value !== UNOBSERVED).length)
    return { of, values }
  }
  const planted = measured('planted', answer => admitted.some(row => row.author === answer.id && row.stateOn(answer.id) === 'fails' && row.stateOn(answer.parent) === 'passes'))
  const good = measured('good', answer => figures[answer.id].reviewed)

  return {
    complete,
    ...(reason ? { reason } : {}),
    waits,
    notRun,
    deciding: deciding.map(answer => answer.id),
    probes: Object.fromEntries(rows.map(row => [row.id, { mark: row.mark, key: row.key }])),
    answers: figures,
    tallies,
    means,
    planted: { found: sumOrUnobserved(complete, Object.values(planted.values).filter(value => value === true).length), of: planted.of, answers: planted.values },
    good: { of: good.of, answers: good.values }
  }
}

const noFloor = reason => ({ value: UNOBSERVED, pairs: 0, reason })
const floorOf = (differences, reason) => (differences.length ? { value: mean(differences), pairs: differences.length } : noFloor(reason))

/** The same answer in two passes, each admitted and counted by itself. */
function firstFloor(graded, passes) {
  const twice = 'no answer was reviewed twice'
  if (!graded[1] || !graded[2]) return noFloor(twice)
  const open = [1, 2].find(n => !graded[n].complete)
  if (open) return noFloor(`pass ${open} is incomplete: ${graded[open].reason}`)
  const [one, two] = [passes[1].model, passes[2].model]
  if (one && two && one !== two) return noFloor(`it would measure two models, ${one} and ${two}`)
  const differences = Object.keys(graded[1].answers)
    .filter(id => passes[1].reviews?.[id] && passes[2].reviews?.[id])
    .map(id => [graded[1].answers[id].reviewed, graded[2].answers[id]?.reviewed])
    .filter(pair => pair.every(Number.isFinite))
    .map(([a, b]) => Math.abs(a - b))
  return floorOf(differences, twice)
}

/** Two deciding runs of one arm in one phase, in pass 1. */
function secondFloor(first, answers) {
  if (!first) return noFloor('there is no pass 1')
  if (!first.complete) return noFloor(`pass 1 is incomplete: ${first.reason}`)
  const runs = answers.filter(answer => answer.role === 'run' && first.answers[answer.id]?.deciding)
  const groups = Map.groupBy(runs, answer => JSON.stringify([answer.phase ?? null, answer.arm ?? null]))
  const differences = []
  for (const list of groups.values()) {
    if (list.length < 2) continue
    const values = list.map(answer => first.answers[answer.id].reviewed)
    const pairs = values.flatMap((a, i) => values.slice(i + 1).map(b => Math.abs(a - b)))
    differences.push(mean(pairs))
  }
  return floorOf(differences, 'no arm has two deciding runs of one phase')
}

export function gradeGrid({ kind, control = null, kinds = {}, checklist = [], answers, passes }) {
  const items = new Map(checklist.map(item => [item.id, item]))
  const graded = Object.fromEntries(Object.entries(passes).map(([n, pass]) => [n, gradePass({ kind, control, kinds, items, answers: pass.answers ?? answers, pass })]))
  return { passes: graded, floors: { first: firstFloor(graded, passes), second: secondFloor(graded[1], answers) } }
}

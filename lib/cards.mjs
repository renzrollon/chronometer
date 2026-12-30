// The cards of a blind reading (problem-count: Cards for a blind reading; A reader's marks are scored
// by half; design 10). Pure: problems and marks in, cards and figures out; no file and no process.
//
//   problemsOfGrid(grid, reviewOf) -> [{ task, answer, arm, problem, status, mark, counted, entry }]
//     reviewOf(answer) is the record of that answer's review in pass 1, or undefined
//   chooseCards(pool, { count, seed }) -> the drawn entries, in the order of the cards
//   scoreMarks(cards, marks) -> { counted: { real, notReal, unsure }, notCounted: { ... } }

import { mulberry32 } from './stats.mjs'

export const DEFAULT_CARDS = 16
export const MARK_VALUES = Object.freeze(['real', 'not-real', 'unsure'])

/** A mark that a reader has not given. */
export const isBlankMark = value => value === undefined || value === null || value === ''

/**
 * The problems of one grid that have a probe. One is counted when the answer whose review wrote it
 * fails its admitted probe.
 */
export function problemsOfGrid(grid, reviewOf) {
  const pass = grid.passes['1']
  const answers = new Map(grid.answers.map(answer => [answer.id, answer]))
  const problems = []
  for (const [id, { mark }] of Object.entries(pass.probes ?? {})) {
    const at = id.lastIndexOf('/')
    const answer = answers.get(id.slice(0, at))
    if (!answer) continue
    const entry = reviewOf(answer)?.problems?.find(problem => problem.id === id.slice(at + 1))
    if (typeof entry?.probe?.text !== 'string') continue
    problems.push({
      task: grid.task,
      answer: answer.id,
      arm: answer.arm ?? null,
      problem: entry.id,
      status: entry.status,
      mark,
      counted: mark === 'admitted' && pass.cells?.[id]?.[answer.id]?.state === 'fails',
      entry
    })
  }
  return problems
}

function shuffled(list, random) {
  const out = [...list]
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

const orderKey = problem => JSON.stringify([problem.task, problem.answer, problem.problem])

/** Half counted and half not, as far as the pool goes: a short half is not filled from the other. */
export function chooseCards(pool, { count = DEFAULT_CARDS, seed }) {
  const random = mulberry32(seed)
  // The order the files were read in must not change what a seed draws.
  const sorted = [...pool].sort((a, b) => (orderKey(a) < orderKey(b) ? -1 : 1))
  const half = Math.ceil(count / 2)
  const counted = shuffled(sorted.filter(problem => problem.counted), random).slice(0, half)
  const others = shuffled(sorted.filter(problem => !problem.counted), random).slice(0, count - half)
  return shuffled([...counted, ...others], random)
}

export function scoreMarks(cards, marks) {
  const none = () => ({ real: 0, notReal: 0, unsure: 0 })
  const score = { counted: none(), notCounted: none() }
  for (const { card, counted } of cards) {
    const mark = marks[card]
    score[counted ? 'counted' : 'notCounted'][mark === 'real' ? 'real' : mark === 'not-real' ? 'notReal' : 'unsure'] += 1
  }
  return score
}

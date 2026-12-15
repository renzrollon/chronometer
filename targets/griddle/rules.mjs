// Griddle's own facts about its tasks (task-catalog "Name-only contracts"; design D18).
//
//   validateTask({ id, manifest, text, target }) -> string[]
//     the checks on one parsed task.json that only griddle's tasks answer to. `text` holds the
//     `brief`, `contract` and `allowed` file bodies, each undefined when the file is missing.
//     Every message begins `<id>: `.
//
//   JUDGE_FACTS = { description, sections }
//     what the model judge needs of griddle (spec: judged-grading "Target-aware judging"; design D20,
//     D29). `sections` are the two sections of its instruction file that state rules for code and
//     name no arm: the hard boundaries and the design system. Its sections on the workflow, testing
//     and commits each name an arm's tool, so none of them is quoted. `heading` is a RegExp over the
//     heading text; the file's title line names the app and is never read.
//
// A contract names what the hidden tests import, call or read, and nothing else. The rule cannot
// prove that a line states no behaviour, but a sentence that does will not fit in twelve words
// beside its code span. Every line is blank, a heading, or a list item with a code span and at
// most twelve words outside code spans. The generic checks live in lib/catalog.mjs.

export const MAX_WORDS_OUTSIDE_CODE = 12

/** What the judge needs of griddle: its description, and the two sections of its instruction file that it quotes. */
export const JUDGE_FACTS = Object.freeze({
  description: 'a TypeScript web application with a Vitest suite',
  sections: Object.freeze([
    Object.freeze({ name: 'Hard boundaries', heading: /^Hard boundaries$/i }),
    Object.freeze({ name: 'Design system', heading: /^Design system\b/i })
  ])
})

const HEADING = /^#{1,6}\s/
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/
const CODE_SPAN = /`[^`\n]+`/g

/** Why a contract line is not a name-only line, or null when it is one. */
function lineProblem(line) {
  if (line.trim() === '' || HEADING.test(line)) return null
  const item = LIST_ITEM.exec(line)
  if (!item) return 'is not blank, a heading or a list item'
  const body = item[1]
  if (!CODE_SPAN.test(body)) return 'is a list item with no code span'
  CODE_SPAN.lastIndex = 0
  const words = body.replace(CODE_SPAN, ' ').split(/\s+/).filter((token) => /[\p{L}\p{N}]/u.test(token))
  if (words.length > MAX_WORDS_OUTSIDE_CODE) {
    return `has ${words.length} words outside code spans, more than ${MAX_WORDS_OUTSIDE_CODE}`
  }
  return null
}

export function validateTask({ id, text = {} }) {
  const errors = []
  if (typeof text.contract !== 'string') return errors
  const lines = text.contract.split('\n')
  lines.forEach((line, index) => {
    const problem = lineProblem(line)
    if (problem) errors.push(`${id}: contract.md line ${index + 1} ${problem}: ${JSON.stringify(line.trim().slice(0, 120))}`)
  })
  return errors
}

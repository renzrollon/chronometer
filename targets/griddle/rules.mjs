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
// The rule itself, `nameOnlyProblems`, lives in lib/catalog.mjs so that every open task answers to
// it too. A contract names what the hidden tests import, call or read, and nothing else. The rule cannot
// prove that a line states no behaviour, but a sentence that does will not fit in twelve words
// beside its code span. Every line is blank, a heading, or a list item with a code span and at
// most twelve words outside code spans. The generic checks live in lib/catalog.mjs.

import { nameOnlyProblems } from '../../lib/catalog.mjs'

/** What the judge needs of griddle: its description, and the two sections of its instruction file that it quotes. */
export const JUDGE_FACTS = Object.freeze({
  description: 'a TypeScript web application with a Vitest suite',
  sections: Object.freeze([
    Object.freeze({ name: 'Hard boundaries', heading: /^Hard boundaries$/i }),
    Object.freeze({ name: 'Design system', heading: /^Design system\b/i })
  ])
})

export function validateTask({ id, manifest = {}, text = {} }) {
  // An open task's note answers to the same rule in lib/catalog.mjs, which reports it once.
  if (manifest?.style === 'open' || typeof text.contract !== 'string') return []
  return nameOnlyProblems(text.contract).map(problem => `${id}: ${problem}`)
}

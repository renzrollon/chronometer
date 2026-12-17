// Behaviours: the one definition of the tag a hidden test carries and of the count over them.
// Spec: outcome-grading (Behaviours met); task-catalog (Behaviours are declared; Replaced baseline
// files carry no behaviour id). Design: decision 4, D4, D15. Pure: no file, no process.
//
//   behaviourOf(title, ancestors)           -> 'B3' | null
//     the id a test's own title starts with, in the form `B<number>: `. A title holding a second tag
//     has none, and so has every test under a describe title that holds one: the spec puts the id on
//     the test and refuses it on a describe.
//   tallyBehaviours({ declared, tests, exempt }) -> { met, total, kinds, unmet, untested, undeclared, untagged, notRun }
//     `declared` is { B1: 'stated', ... }; `tests` is the runner adapter's `leaves`,
//     [{ name, title, ancestors, passed, ran }]: `title` is the test's own title (`name` when it is
//     absent), `ancestors` its describe titles, `ran` false for a test that was skipped or marked
//     todo. `exempt` is the files (relative to the project directory, as a runner names them) whose
//     tests carry no id: a test named `<file> > ...`, or a file that failed to load and is named
//     `<file>`, is left out of every count. A behaviour is met when at least one test carries its id
//     and every such test ran and passed; a test that did not run is counted in `notRun`.

const TAG = /(?<![^\s])B(\d+): /g
const HAS_TAG = /(?<![^\s])B\d+: /

/** The behaviour id a test's own title starts with, or null when it carries none or several, or a describe title above it carries one. */
export function behaviourOf(title, ancestors = []) {
  if ((Array.isArray(ancestors) ? ancestors : []).some(text => HAS_TAG.test(String(text)))) return null
  const found = [...String(title ?? '').matchAll(TAG)]
  return found.length === 1 && found[0].index === 0 ? `B${found[0][1]}` : null
}

const byNumber = (a, b) => Number(a.slice(1)) - Number(b.slice(1))

/** Whether a test belongs to one of the exempt files, by vitest's `<file> > ` prefix. */
function isExempt(name, exempt) {
  return exempt.some(file => name === file || name.startsWith(`${file} > `))
}

/**
 * Count the declared behaviours met by a run's hidden tests.
 *
 * @param {{ declared: Record<string, string>, tests: {name: string, title?: string, ancestors?: string[], passed: boolean, ran?: boolean}[], exempt?: string[] }} o
 */
export function tallyBehaviours({ declared, tests, exempt = [] }) {
  const ids = Object.keys(declared ?? {}).sort(byNumber)
  const states = new Map() // id -> { seen, failed }
  const undeclared = new Set()
  let untagged = 0
  let notRun = 0
  for (const test of tests ?? []) {
    const name = String(test.name ?? '')
    if (isExempt(name, exempt)) continue
    const ran = test.ran !== false
    if (!ran) notRun += 1
    const id = behaviourOf(test.title ?? name, test.ancestors)
    if (id === null) {
      untagged += 1
      continue
    }
    if (!Object.hasOwn(declared, id)) {
      undeclared.add(id)
      continue
    }
    const state = states.get(id) ?? { seen: 0, failed: 0 }
    state.seen += 1
    if (!ran || !test.passed) state.failed += 1
    states.set(id, state)
  }

  const kinds = {}
  const unmet = []
  const untested = []
  for (const id of ids) {
    const kind = declared[id]
    kinds[kind] ??= { met: 0, total: 0 }
    kinds[kind].total += 1
    const state = states.get(id)
    if (!state) {
      untested.push(id)
      unmet.push(id)
    } else if (state.failed > 0) unmet.push(id)
    else kinds[kind].met += 1
  }
  return {
    met: ids.length - unmet.length,
    total: ids.length,
    kinds,
    unmet,
    untested,
    undeclared: [...undeclared].sort(byNumber),
    untagged,
    notRun
  }
}

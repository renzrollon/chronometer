// Behaviours: the one definition of the tag a hidden test carries and of the count over them.
// Spec: outcome-grading (Behaviours met); task-catalog (Behaviours are declared; Replaced baseline
// files carry no behaviour id). Design: decision 4, D4, D15. Pure: no file, no process.
//
//   behaviourOf(name)                       -> 'B3' | null
//     the id in a test name of the form `B<number>: `, at the start or after a space (vitest joins
//     describe titles and the file in front of a title). A name holding two or more tags has none.
//   tallyBehaviours({ declared, tests, exempt }) -> { met, total, kinds, unmet, untested, undeclared, untagged }
//     `declared` is { B1: 'stated', ... }; `tests` is [{ name, passed }]; `exempt` is the files
//     (relative to the project directory, as a runner names them) whose tests carry no id: a test
//     named `<file> > ...`, or a file that failed to load and is named `<file>`, is left out of
//     every count. A behaviour is met when at least one test carries its id and every such test passes.

const TAG = /(?<![^\s])B(\d+): /g

/** The behaviour id a test name carries, or null when it carries none or several. */
export function behaviourOf(name) {
  const found = [...String(name ?? '').matchAll(TAG)]
  return found.length === 1 ? `B${found[0][1]}` : null
}

const byNumber = (a, b) => Number(a.slice(1)) - Number(b.slice(1))

/** Whether a test belongs to one of the exempt files, by vitest's `<file> > ` prefix. */
function isExempt(name, exempt) {
  return exempt.some(file => name === file || name.startsWith(`${file} > `))
}

/**
 * Count the declared behaviours met by a run's hidden tests.
 *
 * @param {{ declared: Record<string, string>, tests: {name: string, passed: boolean}[], exempt?: string[] }} o
 */
export function tallyBehaviours({ declared, tests, exempt = [] }) {
  const ids = Object.keys(declared ?? {}).sort(byNumber)
  const states = new Map() // id -> { seen, failed }
  const undeclared = new Set()
  let untagged = 0
  for (const test of tests ?? []) {
    if (isExempt(String(test.name ?? ''), exempt)) continue
    const id = behaviourOf(test.name)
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
    if (!test.passed) state.failed += 1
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
    untagged
  }
}

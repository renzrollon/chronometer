// Kettle's own facts about its tasks: the slice table, the source commit prefix, the T9 snapshot
// rule, the T10 union, the route tasks and "the contract names an oracle module".
// Spec: task-catalog (Slice composition, Allowed paths). Design: decision 1, "Rules modules".
//
//   TASK_SLICES, TASK_IDS, ROUTE_TASKS, TASK_SOURCE_COMMIT   the constants, moved from lib/catalog.mjs
//   validateTask({ id, manifest, text, target }) -> string[]
//     the checks on one parsed task.json that only kettle's tasks answer to; an open task
//     (`style: open`) needs only the baseline or a base. `text` holds the
//     `brief`, `contract` and `allowed` file bodies, each undefined when the file is missing.
//     Every message begins `<id>: `.
//   validateTasks({ tasks, target })           -> string[]
//     the checks across kettle's tasks: all ten exist, no oracle path in two of T1 to T9, and the
//     T10 oracle is the union of T1 to T9. `tasks` is [{ id, manifest }], kettle's tasks only.
//   buildSnapshot({ id, repo, outDir, baselineDir?, root? }) -> Promise<{ outDir, ... }>
//     builds the named snapshot, `baseline` or `wiring`, with kettle's own builders.
//
//   JUDGE_FACTS = { description, sections }
//     what the model judge needs of kettle (spec: judged-grading "Target-aware judging"; design D20):
//     one line that says what the code is, and the sections of the snapshot's `CLAUDE.md` that state
//     rules for code. `sections` is `[{ name, heading }]`, `heading` a RegExp over the heading text.
//
// The generic checks (ids, snapshot xor base, brief line, test and source paths, required globs)
// live in lib/catalog.mjs and read the target's declaration. A task of another target never
// reaches this module.

import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { existsSync, readFileSync } from 'node:fs'

import { matchGlob, matchesAny, parseGlobList } from '../../lib/globs.mjs'

/** The commit the oracle and hidden tests come from. A kettle task's `commit` starts with it. */
export const TASK_SOURCE_COMMIT = '4a65c70'

/** The task-catalog spec's slice table. T10 is every `src/` path and every hidden test. */
export const TASK_SLICES = {
  T1: { globs: ['src/sold-out/**', 'src/routes/sold-out.mjs'], hidden: ['sold-out'] },
  T2: { globs: ['src/counters.mjs', 'src/tickets/**', 'src/routes/tickets.mjs'], hidden: ['tickets'] },
  T3: { globs: ['src/idempotency/**'], hidden: ['idempotency'] },
  T4: { globs: ['src/board/**', 'src/routes/board.mjs'], hidden: ['board'] },
  T5: { globs: ['src/inventory.mjs', 'src/stock/**', 'src/routes/inventory.mjs'], hidden: ['inventory'] },
  T6: { globs: ['src/reports/**', 'src/routes/reports.mjs'], hidden: ['reports'] },
  T7: { globs: ['src/webhooks/**', 'src/routes/webhooks.mjs'], hidden: ['webhooks'] },
  T8: {
    globs: ['src/loyalty/**', 'src/happy-hour/**', 'src/pricing.mjs', 'src/receipt.mjs', 'src/routes/cards.mjs'],
    hidden: ['loyalty', 'happy-hour', 'pricing', 'receipt']
  },
  T9: { globs: ['src/orders.mjs', 'src/router.mjs', 'src/server.mjs', 'src/till.mjs'], hidden: ['orders', 'router', 'till'] }
}
TASK_SLICES.T10 = {
  globs: ['src/**'],
  hidden: [...Object.values(TASK_SLICES).flatMap(s => s.hidden), 'legacy-csv']
}
export const TASK_IDS = Object.keys(TASK_SLICES)
/** Tasks whose contract adds a route, so `allowed.txt` must let them mount it (D13). */
export const ROUTE_TASKS = ['T1', 'T2', 'T4', 'T5', 'T6', 'T7', 'T8']
/** Tasks whose contract wires a new server entry, so `allowed.txt` must let them edit `src/server.mjs`. */
export const SERVER_TASKS = ['T5', 'T8']

/** What the judge needs of kettle: its description, and the one section of its instruction file that it quotes. */
export const JUDGE_FACTS = Object.freeze({
  description: 'a small Node.js service',
  sections: Object.freeze([Object.freeze({ name: 'Conventions', heading: /^Conventions$/i })])
})

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const sameSet = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort())

/** The kettle-only checks on one task. Returns every problem found. */
export function validateTask({ id, manifest, text = {} }) {
  const errors = []
  const add = message => errors.push(`${id}: ${message}`)
  if (isObject(manifest) && manifest.style === 'open') {
    // An open task is cut from the baseline or from a starting commit: no slice table, no source commit prefix.
    if (manifest.snapshot !== 'baseline' && manifest.base === undefined) add('an open task starts from the snapshot "baseline" or from a "base" commit')
    return errors
  }
  const slice = TASK_SLICES[id]
  if (!slice) {
    add(`not one of ${TASK_IDS.join(', ')}`)
    return errors
  }
  if (!isObject(manifest)) return errors

  const wantSnapshot = id === 'T9' ? 'wiring' : 'baseline'
  if (manifest.snapshot !== wantSnapshot) add(`snapshot must be "${wantSnapshot}"`)
  if (!String(manifest.commit ?? '').startsWith(TASK_SOURCE_COMMIT)) add(`commit must be ${TASK_SOURCE_COMMIT}`)

  const hidden = Array.isArray(manifest.hidden) ? manifest.hidden : []
  const oracle = Array.isArray(manifest.oracle) ? manifest.oracle : []
  const want = slice.hidden.map(name => `test/${name}.test.mjs`)
  if (!sameSet(hidden, want)) add(`hidden must be exactly ${[...want].sort().join(', ')}`)
  for (const path of oracle) if (!matchesAny(slice.globs, path)) add(`oracle path ${path} is outside the task slice`)
  if (id !== 'T10') {
    for (const glob of slice.globs) if (!oracle.some(path => matchGlob(glob, path))) add(`oracle holds nothing under ${glob}`)
  }

  if (text.allowed !== undefined) {
    const allowed = parseGlobList(text.allowed)
    for (const glob of [...slice.globs, ...(ROUTE_TASKS.includes(id) ? ['src/router.mjs'] : []), ...(SERVER_TASKS.includes(id) ? ['src/server.mjs'] : [])]) {
      if (!allowed.includes(glob)) add(`allowed.txt is missing ${glob}`)
    }
  }

  if (text.contract !== undefined && !oracle.some(path => text.contract.includes(path))) {
    add('contract.md names none of the oracle modules')
  }
  return errors
}

/** The kettle-only checks across tasks. `tasks` is every kettle task of the catalog. */
export function validateTasks({ tasks: all = [] } = {}) {
  const errors = []
  const tasks = all.filter(task => TASK_IDS.includes(task.id)) // an open task, or a refused id, is no part of T1 to T10
  const byId = new Map(tasks.map(task => [task.id, task.manifest]))
  for (const id of TASK_IDS) if (!byId.has(id)) errors.push(`${id}: a kettle task is missing; kettle's catalog is ${TASK_IDS.join(', ')}`)

  const oracleOf = id => (Array.isArray(byId.get(id)?.oracle) ? byId.get(id).oracle : [])
  const owner = new Map()
  for (const id of TASK_IDS.filter(t => t !== 'T10')) {
    for (const path of oracleOf(id)) {
      if (owner.has(path)) errors.push(`${path} is in the oracle of both ${owner.get(path)} and ${id}`)
      else owner.set(path, id)
    }
  }
  if (TASK_IDS.every(id => byId.has(id) && isObject(byId.get(id)))) {
    const union = [...owner.keys()].sort()
    if (JSON.stringify(union) !== JSON.stringify([...oracleOf('T10')].sort())) errors.push('T10 oracle is not the union of T1-T9 oracles')
  }
  return errors
}

const HERE = dirname(fileURLToPath(import.meta.url))
const CODE_ROOT = resolve(HERE, '..', '..')

/** The T1-T8 oracle files and their hashes, read from the harness root's manifests, with T9's feature commit. */
function wiringInputs(root) {
  const read = task => JSON.parse(readFileSync(join(root, 'tasks', task, 'task.json'), 'utf8'))
  const oraclePaths = []
  const sha256 = {}
  for (const task of TASK_IDS.slice(0, 8)) {
    const manifest = read(task)
    for (const path of manifest.oracle) {
      oraclePaths.push(path)
      sha256[path] = manifest.sha256[path]
    }
  }
  return { oraclePaths, sha256, featureCommit: read('T9').commit }
}

/**
 * Build one of kettle's two named snapshots into `outDir`. The wiring snapshot starts from the
 * baseline in `baselineDir` (default: `baseline` beside `outDir`), which is built first when it
 * is absent. The builders are loaded here, not at import, so reading the rules costs nothing.
 */
export async function buildSnapshot({ id, repo, outDir, baselineDir, root = CODE_ROOT }) {
  const { buildBaselineSnapshot, buildWiringSnapshot } = await import('./snapshot.mjs')
  if (id === 'baseline') return buildBaselineSnapshot({ kettleRepo: repo, outDir })
  if (id === 'wiring') {
    const baseline = baselineDir ?? join(dirname(resolve(outDir)), 'baseline')
    if (!existsSync(baseline)) await buildBaselineSnapshot({ kettleRepo: repo, outDir: baseline })
    return buildWiringSnapshot({ kettleRepo: repo, baselineDir: baseline, outDir, ...wiringInputs(root) })
  }
  throw new Error(`kettle defines the snapshots baseline and wiring, not "${id}"`)
}

// Withholding a target's living specs from some arms of a phase (specs: run-driver, run-isolation,
// eval-targets). Design of change withhold-living-specs: decisions 2, 3, 5 and 7.
//
// The one place that decides whether a run keeps or lacks the living specs; every other part reads
// the answer. Two names, two shapes: `livingSpecDirs` is a target's declaration, a list of
// directories, and `livingSpecs` is the record of one run, `{ state, dirs }` or null.
//
//   livingSpecsOf({ phase, target, arm, snapshotDir }) -> { state: 'kept' | 'withheld', dirs } | null
//   withheldDirs(livingSpecs)                          -> the directories to remove, or []
//   livingSpecsForProblems(phase)                      -> messages for a bad `livingSpecsFor`
//   unsafeDirectory(path)                              -> why a directory entry is unusable, or null

import { lstatSync } from 'node:fs'
import { join } from 'node:path'

const STATES = ['kept', 'withheld']
const WILDCARD = /[*?[\]{}]/

/**
 * Why `path` cannot be used as a living-spec directory, or null when it can. A usable entry is a
 * plain path below the checkout root, written with `/`, so that removing it touches nothing else.
 * The reason reads after the entry: `entry "../x" holds a ".." segment`.
 */
export function unsafeDirectory(path) {
  if (typeof path !== 'string' || path.trim() === '') return 'is not a non-empty string'
  if (path.startsWith('/') || path.startsWith('\\') || /^[A-Za-z]:/.test(path)) return 'is absolute'
  if (path.includes('\\')) return 'holds a backslash; separate its segments with "/"'
  const segments = path.split('/')
  if (segments.includes('..')) return 'holds a ".." segment'
  if (segments.every(segment => segment === '' || segment === '.')) return 'is the checkout root'
  if (segments.includes('') || segments.includes('.')) return 'is not a plain path; it has an empty or "." segment'
  if (WILDCARD.test(path)) return 'holds a wildcard'
  return null
}

/**
 * True when the snapshot holds `dir` as a real directory, false when it holds nothing there. A file
 * or a symbolic link, at the path itself or on the way to it, is refused: removing through a link
 * would reach another tree (D25).
 */
function holdsDirectory(snapshotDir, dir) {
  let path = snapshotDir
  const segments = dir.split('/')
  for (const [index, segment] of segments.entries()) {
    path = join(path, segment)
    let stats
    try {
      stats = lstatSync(path)
    } catch (error) {
      if (error.code === 'ENOENT') return false
      throw error
    }
    if (!stats.isDirectory()) {
      const found = stats.isSymbolicLink() ? 'a symbolic link' : 'a file'
      throw new Error(
        `living-spec directory "${dir}": ${segments.slice(0, index + 1).join('/')} is ${found} in ${snapshotDir}, not a directory`
      )
    }
  }
  return true
}

/**
 * The record of one run: null when the phase has no `livingSpecsFor`, the target declares no
 * `livingSpecDirs`, or the snapshot holds none of them. Otherwise the declared directories the
 * snapshot holds, in the target's order, `kept` for an arm on the list and `withheld` for another.
 */
export function livingSpecsOf({ phase, target, arm, snapshotDir }) {
  if (phase.livingSpecsFor === undefined || target.livingSpecDirs === undefined) return null
  const dirs = target.livingSpecDirs.filter(dir => holdsDirectory(snapshotDir, dir))
  if (dirs.length === 0) return null
  return { state: phase.livingSpecsFor.includes(arm) ? 'kept' : 'withheld', dirs }
}

/**
 * The directories a run with this record starts without. Null, or no record at all, is a run from
 * the whole snapshot. A record comes back from a stored file, so anything else than a known state
 * with a non-empty list of strings is refused. Each entry is checked where it is removed.
 */
export function withheldDirs(livingSpecs) {
  if (livingSpecs === null || livingSpecs === undefined) return []
  const { state, dirs } = livingSpecs
  if (!STATES.includes(state) || !Array.isArray(dirs) || dirs.length === 0 || !dirs.every(dir => typeof dir === 'string')) {
    throw new Error(
      `livingSpecs ${JSON.stringify(livingSpecs)} is not null or { state: ${STATES.join(' | ')}, dirs: [directory, ...] }`
    )
  }
  return state === 'withheld' ? [...dirs] : []
}

/** What is wrong with a phase's `livingSpecsFor`, as messages that name the key. Empty without it. */
export function livingSpecsForProblems(phase) {
  const list = phase.livingSpecsFor
  if (list === undefined) return []
  const problems = []
  if (!Array.isArray(list)) {
    problems.push(`livingSpecsFor must be a list of the phase's arms; got ${JSON.stringify(list)}`)
  } else {
    const arms = Array.isArray(phase.arms) ? phase.arms : []
    const unknown = list.filter(name => !arms.includes(name))
    if (unknown.length) {
      problems.push(`livingSpecsFor names ${unknown.map(name => JSON.stringify(name)).join(', ')}, which the phase does not run`)
    }
    if (new Set(list).size !== list.length) problems.push('livingSpecsFor must not repeat a name')
  }
  // Under version 1 an edit of the living specs fails scope, and only an arm that has them can make one (D8).
  if (phase.graderRules !== 2) {
    problems.push(`livingSpecsFor needs graderRules 2; got ${JSON.stringify(phase.graderRules ?? null)}`)
  }
  return problems
}

// Copied from interlock v1.7.0 (eff18b6) evals/ship/run.mjs assertScratchRootOutsideRepo
// Copied from interlock v1.7.0 (eff18b6) evals/ship/run.mjs realish
//
// Generalised (task 2.2): the original refused one root, the repository under test. This
// repository has several places an arm must never be able to reach or write into, so the check
// takes a LIST, `realish` keeps the not-yet-created tail of a path instead of dropping it, and
// `protectedRoots()` below is the single definition of that list. It is read by
// lib/workdir.mjs (work root, before and after creation), lib/leakage.mjs (contamination) and
// bin/probe.mjs (scratch roots).

import { existsSync, lstatSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'

import { CODE_ROOT, loadTargets, repoPath } from './targets.mjs'

/**
 * Resolve a path to its real form where it exists, and to its nearest existing
 * ancestor's real form where it does not, so a root that has yet to be created
 * is still judged by where it would land.
 */
export function realish(path) {
  let current = resolve(path)
  const seen = new Set()
  const missing = []
  while (!existsSync(current) && !seen.has(current)) {
    seen.add(current)
    const parent = dirname(current)
    if (parent === current) return current
    missing.unshift(current.slice(parent.length + 1))
    current = parent
  }
  const real = existsSync(current) ? realpathSync(current) : current
  return missing.length ? join(real, ...missing) : real
}

/** True when `path` is `root` or lies inside it. A sibling that merely shares a prefix is not inside. */
export function isInside(path, root) {
  return path === root || path.startsWith(root.endsWith(sep) ? root : root + sep)
}

/**
 * Where `path`, relative to `tree`, really is once every link on the way is followed. Throws when a
 * link leaves the tree or leads nowhere, so a caller never deletes, writes or runs anything through
 * a link that a run put in its tree. The part that does not exist yet is kept as written.
 *
 * @param {string} tree an existing directory
 * @param {string} path a relative path with no `..`
 * @returns {string}
 */
export function resolveInTree(tree, path) {
  const root = realpathSync(tree)
  let current = root
  for (const part of path.split('/').filter(name => name !== '' && name !== '.')) {
    current = join(current, part)
    if (!lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) continue
    const link = current
    try {
      current = realpathSync(link)
    } catch (error) {
      throw new Error(`refusing to use ${path}: ${link} is a link that does not resolve (${error.code ?? error.message})`)
    }
    if (!isInside(current, root)) throw new Error(`refusing to use ${path}: ${link} is a link to ${current}, outside ${root}`)
  }
  return current
}

/**
 * The protected roots: every declared target's checkout (whichever target a run uses, D20), this
 * repository, and the two places inside it that hold other runs' answers, `.cache/` (materialized
 * hidden tests and oracles) and `runs/`. `.cache` and `runs` lie inside the repository, so they add
 * nothing to a containment check; they are listed so a report or a leakage audit can name which
 * one was hit.
 *
 * The declared targets are those of the harness root in use (`repoRoot`): the shipped ones, plus any
 * the root declares itself.
 *
 * @param {{ repoRoot: string, env?: Record<string, string|undefined>, home?: string }} o
 */
export function protectedRoots({ repoRoot, env = process.env, home = homedir() }) {
  const repo = realish(repoRoot)
  const checkouts = Object.values(loadTargets(repoRoot)).map(target => realish(repoPath(target, env, home)))
  return [...checkouts, repo, join(repo, '.cache'), join(repo, 'runs')]
}

/**
 * Refuse a root that is, or resolves (symlinks followed) to, a protected root or a path inside one.
 * Returns the resolved root on success; throws with the reason otherwise. Stated, never silent:
 * a run that polluted the corpora would be worse than one that never happened.
 *
 * @param {string} root
 * @param {string[]} roots
 * @returns {string}
 */
export function assertScratchRootOutside(root, roots) {
  if (typeof root !== 'string' || !root.trim()) {
    throw new Error('a scratch root is required')
  }
  if (!Array.isArray(roots) || roots.length === 0) {
    throw new Error('the list of protected roots is empty; refusing to judge a scratch root against nothing')
  }
  const resolved = realish(root)
  for (const protectedRoot of roots) {
    const protectedReal = realish(protectedRoot)
    if (isInside(resolved, protectedReal)) {
      throw new Error(
        `refusing to use ${resolved} as a scratch root: it resolves inside ${protectedReal}, a protected root. ` +
          `Every artefact a run produces (work files, commits, transcripts) would land where a run's ` +
          `record is indistinguishable from the answer key's. Pass a root under the system temporary ` +
          `directory instead.`
      )
    }
  }
  return resolved
}

// Moved from bin/run.mjs (task 1.6); CODE_ROOT is the path `REPO_ROOT` of lib/grade-run.mjs names.

/**
 * Every root a run must stay out of: every declared target's checkout, the harness root (with its
 * .cache/ and runs/) and, when it differs, this repository. lib/scratch.mjs `protectedRoots` is the single
 * definition; it is asked once per repository.
 */
export function runProtectedRoots({ root, env = process.env }) {
  const roots = protectedRoots({ repoRoot: root, env })
  if (resolve(root) !== CODE_ROOT) roots.push(...protectedRoots({ repoRoot: CODE_ROOT, env }))
  return [...new Set(roots)]
}

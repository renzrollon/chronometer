// Helpers shared by the graders: the run-code gate (design D29), argv quoting, the target's project
// directory and frozen files, and the git diff read. Nothing here grades anything.
//
// Every diff-based grader takes `base` (meta.json `gradingBase`) from its caller and never derives
// it. Every grader that executes run code asks `executionGate` first, so a regrade off the runner
// cannot run an arm's code by forgetting a check.

import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs'
import { dirname, join, posix } from 'node:path'

import { parseUnifiedDiff } from '../lib/diff.mjs'
import { resolveInTree } from '../lib/scratch.mjs'

/** The reason recorded by a grader that would execute run code where that is not allowed. */
export const EXECUTES_REASON = 'executes run code: not a disposable runner'

/**
 * Design D29. Hidden fail-to-pass, pass-to-pass, own-suite and `knip` execute code from the run, so
 * they run only where CHRONOMETER_DISPOSABLE_RUNNER=1. A synthetic oracle run is exempt: its tree
 * holds only hash-verified kettle files. `parentEnv` is read at call time, never at import.
 *
 * @returns {{ allowed: boolean, reason: string|null }}
 */
export function executionGate({ oracle = false, parentEnv = process.env } = {}) {
  if (oracle === true) return { allowed: true, reason: null }
  if (parentEnv.CHRONOMETER_DISPOSABLE_RUNNER === '1') return { allowed: true, reason: null }
  return { allowed: false, reason: EXECUTES_REASON }
}

/** One POSIX-shell word for `value`, so an argv array can be handed to `shell()` as a string. */
export function quoteArg(value) {
  const text = String(value)
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(text)) return text
  return `'${text.replace(/'/g, `'\\''`)}'`
}

export function argvCommand(argv) {
  return argv.map(quoteArg).join(' ')
}

/** Refuse a relative path that would leave the checkout it is joined to. */
export function assertRelativeInside(path) {
  const text = String(path)
  const parts = text.split(/[\\/]/)
  if (!text || text.startsWith('/') || /^[A-Za-z]:/.test(text) || parts.includes('..')) {
    throw new Error(`not a path inside the checkout: ${text}`)
  }
  return text
}

/** The directory a target's tests run in: `<checkout>/<projectDir>`. Throws when a link takes it out of the checkout. */
export function projectDirIn(dir, target) {
  if (target.projectDir === '.') return dir
  resolveInTree(dir, target.projectDir)
  return join(dir, target.projectDir)
}

/** A checkout-relative path, made relative to the target's project directory (the runner's working directory). */
export function relativeToProject(target, path) {
  return posix.relative(target.projectDir, path)
}

/**
 * Overwrite every file the target declares frozen with its snapshot content, so an arm that edited
 * a runner config or the lockfile cannot hide a failing test (design D17). A frozen path the
 * snapshot does not hold is left alone. Returns the paths restored.
 */
export function restoreFrozen({ dir, snapshotDir, target }) {
  const restored = []
  for (const path of target.frozen) {
    const source = join(snapshotDir, assertRelativeInside(path))
    if (!existsSync(source) || !statSync(source).isFile()) continue
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    copyFileSync(source, join(dir, path))
    restored.push(path)
  }
  return restored
}

/** The environment git runs under when a grader reads a rebuilt checkout. */
function gitEnv() {
  return {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0'
  }
}

/**
 * The unified diff of `base` against HEAD in a checkout, as text: `git diff base HEAD`, no renames
 * (a rename is a delete plus an add, so a moved baseline test file reads as a lost one), zero
 * context. With `ignoreSpace`, white space is ignored (`--ignore-all-space`): a file that changed in
 * white space only is then left out, which is what the per-change measures read to match a function
 * to its base version (measure-code-quality design 3). Throws git's own words when the diff cannot
 * be read.
 */
export function readDiffText(dir, base, head = 'HEAD', { ignoreSpace = false } = {}) {
  try {
    return execFileSync(
      'git',
      ['-c', 'core.quotepath=off', 'diff', '--no-color', '--no-ext-diff', '--no-renames', '-U0', ...(ignoreSpace ? ['--ignore-all-space'] : []), base, head, '--'],
      { cwd: dir, encoding: 'utf8', env: gitEnv(), stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024 }
    )
  } catch (error) {
    const detail = (error.stderr && String(error.stderr).trim()) || error.message
    throw new Error(`git could not diff ${base} against ${head}: ${detail}`)
  }
}

/** The parsed unified diff of `base` against HEAD (`readDiffText`); the option is `ignoreSpace`, off by default. */
export function readDiff(dir, base, head = 'HEAD', options) {
  return parseUnifiedDiff(readDiffText(dir, base, head, options))
}

/** Any path the integrity grader treats as test code: under a test directory, or a test file. */
export function isTestPath(path) {
  return /(^|\/)(?:test|tests|__tests__)\//.test(path) || /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(path)
}

/** First lines of a long list, for a detail string: bounded like every text set here. */
export function brief(items, limit = 5) {
  const list = [...items]
  const shown = list.slice(0, limit).join(', ')
  return list.length > limit ? `${shown}, and ${list.length - limit} more` : shown
}

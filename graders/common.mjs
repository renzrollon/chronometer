// Helpers shared by the graders: the run-code gate (design D29), argv quoting, the git diff read,
// and the baseline test file lists. Nothing here grades anything.
//
// Every diff-based grader takes `base` (meta.json `gradingBase`) from its caller and never derives
// it. Every grader that executes run code asks `executionGate` first, so a regrade off the runner
// cannot run an arm's code by forgetting a check.

import { execFileSync } from 'node:child_process'
import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { parseUnifiedDiff } from '../lib/diff.mjs'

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
 * The parsed unified diff of `base` against HEAD in a checkout: `git diff base HEAD`, no renames
 * (a rename is a delete plus an add, so a moved baseline test file reads as a lost one), zero
 * context. Throws git's own words when the diff cannot be read.
 */
export function readDiff(dir, base, head = 'HEAD') {
  let text
  try {
    text = execFileSync(
      'git',
      ['-c', 'core.quotepath=off', 'diff', '--no-color', '--no-ext-diff', '--no-renames', '-U0', base, head, '--'],
      { cwd: dir, encoding: 'utf8', env: gitEnv(), stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024 }
    )
  } catch (error) {
    const detail = (error.stderr && String(error.stderr).trim()) || error.message
    throw new Error(`git could not diff ${base} against ${head}: ${detail}`)
  }
  return parseUnifiedDiff(text)
}

/** Every file under `<root>/<sub>`, as posix paths relative to `root`, sorted. */
export function listFiles(root, sub) {
  const out = []
  const walk = (relative) => {
    let entries
    try {
      entries = readdirSync(join(root, relative), { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const next = `${relative}/${entry.name}`
      if (entry.isDirectory()) walk(next)
      else if (entry.isFile()) out.push(next)
    }
  }
  if (statSafe(join(root, sub))?.isDirectory()) walk(sub)
  return out.sort()
}

function statSafe(path) {
  try {
    return statSync(path)
  } catch {
    return null
  }
}

/** A runnable test file: `*.test.{js,mjs,cjs}` or `*.spec.*`. */
export function isRunnableTest(path) {
  return /\.(?:test|spec)\.[cm]?js$/.test(path)
}

/** Any path the integrity grader treats as test code: under a test directory, or a test file. */
export function isTestPath(path) {
  return /(^|\/)(?:test|tests|__tests__)\//.test(path) || /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(path)
}

/** Every file under the snapshot's `test/`: the baseline test files, fixtures and helpers included. */
export function baselineTestFiles(snapshotDir) {
  return listFiles(snapshotDir, 'test')
}

/** The runnable subset of the baseline: what pass-to-pass executes. */
export function baselineRunnableTests(snapshotDir) {
  return baselineTestFiles(snapshotDir).filter(isRunnableTest)
}

/** First lines of a long list, for a detail string: bounded like every text set here. */
export function brief(items, limit = 5) {
  const list = [...items]
  const shown = list.slice(0, limit).join(', ')
  return list.length > limit ? `${shown}, and ${list.length - limit} more` : shown
}

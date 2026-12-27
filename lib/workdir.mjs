// Fresh work and config directories, the `baseline` commit, run.bundle and rebuildRun
// (specs: run-isolation "Fresh repository per run", run-driver "End-of-run capture";
// design "Snapshot construction" and D26).
//
// This module is the single definition of how a baseline is built and how a stored run is
// rebuilt. bin/run.mjs, lib/grade-run.mjs and the oracle grade all call it, so a rebuilt
// `baseline` SHA can be compared with the recorded one and refused when it differs.
//
// Every git command here runs with global and system configuration disabled and a fixed
// identity, so the same snapshot always gives the same `baseline` SHA, whatever the operator's
// own git config says (commit.gpgsign, a different identity, a different default branch).
//
// Everything is synchronous: a run builds its directories before any step starts.

import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { unsafeDirectory, withheldDirs } from './living-specs.mjs'
import { assertScratchRootOutside, realish } from './scratch.mjs'

export const BASELINE_SUBJECT = 'baseline'
export const BASELINE_DATE = '2000-01-01T00:00:00+0000'
const IDENTITY = Object.freeze({ name: 'chronometer', email: 'eval@chronometer.invalid' })

/**
 * The environment every driver git command runs under. Nothing is inherited except PATH, HOME and
 * the temporary directory, so a GIT_DIR, GIT_WORK_TREE or GIT_CONFIG_* in the parent cannot leak.
 * `deterministic` also fixes the author and committer dates, which only the baseline needs.
 */
export function gitEnv({ deterministic = false } = {}) {
  const env = {
    PATH: process.env.PATH ?? '',
    HOME: process.env.HOME ?? '',
    LANG: 'C',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_SYSTEM: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: IDENTITY.name,
    GIT_AUTHOR_EMAIL: IDENTITY.email,
    GIT_COMMITTER_NAME: IDENTITY.name,
    GIT_COMMITTER_EMAIL: IDENTITY.email
  }
  if (process.env.TMPDIR) env.TMPDIR = process.env.TMPDIR
  if (deterministic) {
    env.GIT_AUTHOR_DATE = BASELINE_DATE
    env.GIT_COMMITTER_DATE = BASELINE_DATE
  }
  return env
}

// maintenance.auto=false and gc.auto=0: `git commit` and `git fetch` otherwise start a detached
// `git maintenance run --auto` that repacks the repository and writes .git/info/refs after the
// command has returned, so the run repository would keep changing under the next step, and a
// cleanup racing it fails with ENOTEMPTY.
const HARD_CONFIG = [
  '-c', 'commit.gpgsign=false',
  '-c', 'tag.gpgsign=false',
  '-c', 'core.autocrlf=false',
  '-c', 'init.defaultBranch=main',
  '-c', 'maintenance.auto=false',
  '-c', 'gc.auto=0'
]

/**
 * Run git in `cwd` under the hermetic environment and return trimmed stdout. Throws on non-zero.
 * `timeoutMs`, when given, kills git with SIGKILL after that long and throws, so a stuck lock cannot
 * hold the caller.
 */
export function git(cwd, args, { deterministic = false, input, trim = true, timeoutMs } = {}) {
  let output
  try {
    output = execFileSync('git', [...HARD_CONFIG, ...args], {
      cwd,
      env: gitEnv({ deterministic }),
      encoding: 'utf8',
      input,
      maxBuffer: 256 * 1024 * 1024,
      stdio: ['pipe', 'pipe', 'pipe'],
      ...(timeoutMs ? { timeout: timeoutMs, killSignal: 'SIGKILL' } : {})
    })
  } catch (error) {
    if (timeoutMs && error.signal === 'SIGKILL') throw new Error(`git ${args.join(' ')} did not finish within ${timeoutMs} ms in ${cwd}`)
    const detail = (error.stderr || error.stdout || error.message || '').toString().trim()
    throw new Error(`git ${args.join(' ')} failed in ${cwd}: ${detail}`)
  }
  return trim ? output.trim() : output
}

function assertEmptyOrMissing(dir) {
  if (existsSync(dir)) {
    if (!statSync(dir).isDirectory()) throw new Error(`${dir} exists and is not a directory`)
    if (readdirSync(dir).length) throw new Error(`${dir} is not empty; a run's work directory is always new`)
  } else {
    mkdirSync(dir, { recursive: true })
  }
}

/**
 * Unpack a snapshot into `workDir`, `git init`, and make the one commit named `baseline`. The
 * result is a plain repository: `.git` is a directory, there is no remote and no shared object
 * store. `workDir` must be empty or absent.
 *
 * `withhold` lists directories (a run's living specs, lib/living-specs.mjs) that are removed from
 * the copy before `git init`, so no commit or object of the repository holds them. The snapshot is
 * not touched. Each entry is checked here, where the removal is, before anything is copied.
 *
 * @returns {{ sha: string, baseline: string, dir: string }}
 */
export function initBaseline({ snapshotDir, workDir, withhold = [] }) {
  for (const entry of withhold) {
    const reason = unsafeDirectory(entry)
    if (reason !== null) throw new Error(`withheld directory ${JSON.stringify(entry)} ${reason}`)
  }
  if (!existsSync(snapshotDir) || !statSync(snapshotDir).isDirectory()) {
    throw new Error(`snapshot directory ${snapshotDir} does not exist`)
  }
  assertEmptyOrMissing(workDir)
  cpSync(snapshotDir, workDir, { recursive: true, verbatimSymlinks: true })
  for (const entry of withhold) removeWithheld(workDir, entry)
  git(workDir, ['init', '--quiet', '--template='], { deterministic: true })
  git(workDir, ['add', '-A', '-f'], { deterministic: true })
  git(workDir, ['commit', '--quiet', '--allow-empty', '--no-verify', '--no-gpg-sign', '-m', BASELINE_SUBJECT], { deterministic: true })
  const remotes = git(workDir, ['remote'])
  if (remotes) throw new Error(`the baseline repository in ${workDir} has remotes (${remotes}); a run must have none`)
  const sha = git(workDir, ['rev-parse', 'HEAD'])
  return { sha, baseline: sha, dir: workDir }
}

/**
 * Remove one withheld directory from the copy. The entry is plain, but a symbolic link on the way to
 * it would lead the removal into another tree, so one is refused (D25).
 */
function removeWithheld(workDir, entry) {
  const segments = entry.split('/')
  let path = workDir
  for (const segment of segments.slice(0, -1)) {
    path = join(path, segment)
    if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error(`withheld directory ${JSON.stringify(entry)} passes through the symbolic link ${path}`)
    }
  }
  rmSync(join(workDir, entry), { recursive: true, force: true })
}

/** `initBaseline` under the name and shape the grading side uses: `{ dir, baseline }`. */
export function createWorkdir({ snapshotDir, dir, withhold }) {
  const { sha } = initBaseline({ snapshotDir, workDir: dir, withhold })
  return { dir, baseline: sha }
}

/**
 * Check out the arm's work branch before its setup runs (arm.json `branch`). The name is checked
 * with git itself, so a name git would reject never reaches `checkout`.
 */
export function checkoutWorkBranch({ dir, branch }) {
  git(dir, ['check-ref-format', '--branch', branch])
  git(dir, ['checkout', '--quiet', '-b', branch])
  return branch
}

/**
 * A new, empty work directory under `base`, refused when `base` resolves, symlinks followed, to a
 * protected root or inside one. The check runs before anything is created and again on the
 * directory that was created, so a base that is swapped for a symlink cannot land a run inside a
 * protected root.
 *
 * @returns {string} the real path of the new directory
 */
export function createWorkDir({ base, protectedRoots }) {
  assertScratchRootOutside(base, protectedRoots)
  mkdirSync(base, { recursive: true })
  const created = mkdtempSync(join(realish(base), 'work-'))
  const real = realpathSync(created)
  try {
    assertScratchRootOutside(real, protectedRoots)
  } catch (error) {
    rmSync(created, { recursive: true, force: true })
    throw error
  }
  return real
}

/** A fresh, empty CLAUDE_CONFIG_DIR under the system temporary directory (or `base`). */
export function createConfigDir({ base = tmpdir() } = {}) {
  mkdirSync(base, { recursive: true })
  return realpathSync(mkdtempSync(join(realpathSync(base), 'chrono-cfg-')))
}

const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

/**
 * Create `runs/<stamp>/<task>/<arm>/<rep>`. A directory is never reused: an existing one throws,
 * so a resumed driver, which has a new stamp, never writes into an interrupted attempt's directory.
 */
export function allocateRunDir({ runsDir, stamp, task, arm, rep }) {
  for (const [name, value] of [['stamp', stamp], ['task', task], ['arm', arm], ['rep', String(rep)]]) {
    if (!SEGMENT.test(value) || value.includes('..')) throw new Error(`${name} ${JSON.stringify(value)} is not usable as a directory name`)
  }
  const dir = join(runsDir, stamp, task, arm, String(rep))
  mkdirSync(join(dir, '..'), { recursive: true })
  try {
    mkdirSync(dir)
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error(`run directory ${dir} already exists; a run directory is never reused`)
    throw error
  }
  return dir
}

/**
 * Write `run.bundle`: every ref, with the `baseline` commit as its only prerequisite, so only
 * post-baseline objects are stored. When nothing exists beyond the baseline there is nothing to
 * bundle (git refuses an empty bundle) and the file is written empty; rebuildRun reads that as
 * "no new objects".
 */
export function writeBundle({ dir, baseline, out }) {
  mkdirSync(join(out, '..'), { recursive: true })
  const extra = git(dir, ['rev-list', '--count', '--all', `^${baseline}`])
  if (Number(extra) === 0) {
    writeFileSync(out, '')
    return { empty: true }
  }
  git(dir, ['bundle', 'create', out, '--all', `^${baseline}`])
  return { empty: false }
}

/**
 * Rebuild a stored run into `dest`:
 *  1. rebuild the `baseline` commit from the snapshot, less the directories meta.json's
 *     `livingSpecs` records as withheld, and refuse, naming both SHAs, if it differs
 *     from the one in meta.json;
 *  2. fetch run.bundle into it, restoring every ref;
 *  3. check out the recorded HEAD.
 * A refusal removes `dest`, so nothing graded ever sits on the wrong base.
 *
 * @returns {{ dir: string, baseline: string, head: string }}
 */
export function rebuildRun({ snapshotDir, runDir, dest }) {
  const metaPath = join(runDir, 'meta.json')
  if (!existsSync(metaPath)) throw new Error(`${metaPath} is missing; the run cannot be rebuilt`)
  const meta = JSON.parse(readFileSync(metaPath, 'utf8'))
  for (const key of ['baseline', 'head']) {
    if (typeof meta[key] !== 'string' || !/^[0-9a-f]{40}$/.test(meta[key])) {
      throw new Error(`${metaPath} has no usable ${key} SHA`)
    }
  }
  // A malformed record throws here, before anything is created.
  const { baseline } = createWorkdir({ snapshotDir, dir: dest, withhold: withheldDirs(meta.livingSpecs) })
  try {
    if (baseline !== meta.baseline) {
      throw new Error(
        `baseline mismatch: ${metaPath} records ${meta.baseline} but the snapshot ${snapshotDir} rebuilds to ${baseline}; refusing to grade against the wrong base`
      )
    }
    const bundle = join(runDir, 'run.bundle')
    if (!existsSync(bundle)) throw new Error(`${bundle} is missing; the run cannot be rebuilt`)
    if (statSync(bundle).size > 0) {
      // Detach first so the branch the bundle updates is not the checked-out one.
      git(dest, ['checkout', '--quiet', '--detach', baseline])
      const heads = git(dest, ['bundle', 'list-heads', bundle]).split('\n')
      const refspecs = ['+refs/*:refs/*']
      if (heads.some(line => line.endsWith(' HEAD'))) refspecs.push('+HEAD:refs/chronometer/head')
      git(dest, ['fetch', '--quiet', '--no-tags', bundle, ...refspecs])
    }
    git(dest, ['checkout', '--quiet', '--force', '--detach', meta.head])
    const head = git(dest, ['rev-parse', 'HEAD'])
    if (head !== meta.head) throw new Error(`rebuilt HEAD ${head} differs from the recorded ${meta.head}`)
    return { dir: dest, baseline, head }
  } catch (error) {
    rmSync(dest, { recursive: true, force: true })
    throw error
  }
}

// Moved unchanged from bin/run.mjs (task 1.6) so bin/probe.mjs shares them without importing the driver.

/** `git status` and HEAD together: the gate rule's "tree and HEAD unchanged". */
export function treeState(dir) {
  return `${git(dir, ['rev-parse', 'HEAD'])}\n${git(dir, ['status', '--porcelain=v1', '--untracked-files=all'], { trim: false })}`
}

/** The pathspec of a whole work tree minus its target's dependency directory; empty for a target with no install. */
export function withoutDeps(target) {
  return target.install ? ['--', '.', `:(exclude,literal)${target.install.dir}`] : []
}

/**
 * Commit the whole work tree as the driver, never the dependency copy, whatever the arm did to the
 * ignore files or left staged (spec: run-isolation "The driver never commits the dependency copy").
 *
 * `git add -A` with the exclude pathspec is not used: git exits 1 ("paths are ignored") when an
 * excluded path is also ignored, which is the normal case here. So the tracked changes and the
 * untracked files are staged in two steps, the second from a list git itself makes.
 */
export function commitTree({ dir, target, subject }) {
  if (target.install) {
    const spec = withoutDeps(target)
    // Whatever the arm staged under the dependency directory goes back to what HEAD holds.
    git(dir, ['reset', '--quiet', '--', `:(literal)${target.install.dir}`])
    git(dir, ['add', '-u', ...spec])
    const untracked = git(dir, ['ls-files', '--others', '--exclude-standard', '-z', ...spec], { trim: false })
    if (untracked !== '') git(dir, ['--literal-pathspecs', 'add', '--pathspec-from-file=-', '--pathspec-file-nul'], { input: untracked })
  } else {
    git(dir, ['add', '-A'])
  }
  git(dir, ['commit', '--quiet', '--allow-empty', '--no-verify', '--no-gpg-sign', '-m', subject])
}

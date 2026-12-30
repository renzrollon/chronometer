// Trials of a candidate task, and the run directory an answer of one is packed into (task-catalog "A
// trial answer is built and graded by the harness", "Grading leaves a trial tree as it was", "A trial
// tree becomes an answer the review can read"; design 6, D15, D43, D47, D48).
//
//   buildTrialTree({ root, target, startDir, brief, contract, outDir, withSpecs, env })
//   gradeTrialTree({ root, target, treeDir, hiddenDir, behaviours, env, inUse, timeoutMs }) -> { behaviours, notLoaded, exitCode }
//   packAnswer({ root, loaded, treeDir, outDir, env })   `treeDir` null packs the task's reference answer
//   killLiveTrials()                                     end every test run under way, for an interrupt
//
// `build` and `grade` need no adopted task. A packed answer is code a model wrote, so its record has
// no `oracle` mark and the run-code gate holds for it (D48).

import { spawn } from 'node:child_process'
import { constants, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'

import { executionGate, projectDirIn, relativeToProject } from '../graders/common.mjs'
import { tallyBehaviours } from './behaviours.mjs'
import { killProcessGroup } from './claude-p.mjs'
import { placeDeps } from './deps.mjs'
import { gradingEnv } from './env.mjs'
import { matchesAny } from './globs.mjs'
import { unsafeDirectory } from './living-specs.mjs'
import { adapterOf } from './runners/index.mjs'
import { isInside, realish, resolveInTree, runProtectedRoots } from './scratch.mjs'
import { SHELL_TIMEOUT_MS } from './shell.mjs'
import { BASELINE_SUBJECT, createWorkDir, createWorkdir, git, writeBundle } from './workdir.mjs'

/** The request a trial agent reads. It is the harness's file, never part of an answer. */
export const REQUEST_FILE = 'REQUEST.md'
/** Where a trial is graded and packed, under the system temporary directory. */
export const TRIAL_SCRATCH = 'chronometer-trial'

/** The workflow folder a trial agent is not given, at the root of the tree. */
const CLAUDE_DIR = '.claude'
const MAX_OUTPUT_BYTES = 32 * 1024 * 1024
/** How long the output of an ended runner is waited for: a process that left its group may hold it open. */
const DRAIN_MS = 5_000

const posixRelative = (from, to) => relative(from, to).split(sep).join('/')

const holds = path => lstatSync(path, { throwIfNoEntry: false }) !== undefined

function assertDirectory(path, what) {
  if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`${what} ${path} is not a directory`)
}

function assertNewOutput(outDir) {
  const stats = statSync(outDir, { throwIfNoEntry: false })
  if (!stats) return false
  if (!stats.isDirectory() || readdirSync(outDir).length > 0) throw new Error(`--out ${outDir} already holds something; give a new or empty directory`)
  return true
}

/** Every file and link under `dir`, as paths relative to it. A link is listed and not followed. */
function filesUnder(dir, prefix = '') {
  return readdirSync(join(dir, prefix), { withFileTypes: true }).flatMap(entry => {
    const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`
    return entry.isDirectory() ? filesUnder(dir, path) : [path]
  })
}

/** Copy the tree `from` into `to`, leaving out the paths `leftOut` names. Links stay the links they are. */
function copyTree(from, to, leftOut = () => false) {
  const source = realpathSync(from)
  cpSync(source, to, {
    recursive: true,
    verbatimSymlinks: true,
    mode: constants.COPYFILE_FICLONE,
    filter: path => path === source || !leftOut(posixRelative(source, path))
  })
}

/** Remove what is at `path` in `tree` and, with `from`, copy that file there. Never through a link that leaves the tree. */
function putFile(tree, path, from = null) {
  resolveInTree(tree, dirname(path))
  const destination = join(tree, path)
  rmSync(destination, { recursive: true, force: true })
  if (from === null) return
  mkdirSync(dirname(destination), { recursive: true })
  copyFileSync(from, destination)
}

function scratchDir(root, env) {
  return createWorkDir({ base: join(tmpdir(), TRIAL_SCRATCH), protectedRoots: runProtectedRoots({ root, env }) })
}

// --- build -----------------------------------------------------------------------------------

/**
 * Make a trial tree in `outDir`: the start, less its history, less `.claude/`, less the target's
 * living-spec directories unless `withSpecs`, with the request and the target's dependency copy.
 */
export function buildTrialTree({ root, target, startDir, brief, contract, outDir, withSpecs = false, env = process.env }) {
  assertDirectory(startDir, '--start')
  const existed = assertNewOutput(outDir)
  if (isInside(realish(outDir), realish(startDir))) throw new Error(`--out ${outDir} lies inside the start ${startDir}`)
  const specs = withSpecs ? [] : (target.livingSpecDirs ?? [])
  for (const dir of specs) {
    const reason = unsafeDirectory(dir)
    if (reason !== null) throw new Error(`target ${target.name}: living-spec directory ${JSON.stringify(dir)} ${reason}`)
  }
  const omitted = new Set([CLAUDE_DIR, ...specs, ...(target.install ? [target.install.dir] : [])])
  try {
    // A `.git` would hold the files left out here in its history.
    copyTree(startDir, outDir, path => omitted.has(path) || path.split('/').includes('.git'))
    writeFileSync(join(outDir, REQUEST_FILE), `${brief.trimEnd()}\n\n${contract.trimEnd()}\n`)
    placeDeps({ root, target, snapshotDir: startDir, treeDir: outDir, env })
  } catch (error) {
    rmSync(outDir, { recursive: true, force: true })
    if (existed) mkdirSync(outDir)
    throw error
  }
}

// --- grade -----------------------------------------------------------------------------------

/** The process groups of the test runs under way. Each leads its own, so a terminal's SIGINT never reaches them. */
const live = new Set()

/** End every test run under way, with everything it started. */
export function killLiveTrials() {
  for (const pid of live) killProcessGroup(pid)
  live.clear()
}

/** One command in its own process group, killed at the time limit and when the command ends. */
function runInGroup([command, ...args], { cwd, env, timeoutMs }) {
  return new Promise(done => {
    const child = spawn(command, args, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'ignore'] })
    if (child.pid) live.add(child.pid)
    const chunks = []
    let bytes = 0
    let timedOut = false
    let drain
    const timer = setTimeout(() => { timedOut = true; killProcessGroup(child.pid) }, timeoutMs)
    const stop = () => { clearTimeout(timer); live.delete(child.pid) }
    const end = (exitCode, error = null) => {
      stop()
      clearTimeout(drain)
      done({ exitCode, error, timedOut, overflow: bytes > MAX_OUTPUT_BYTES, stdout: Buffer.concat(chunks).toString('utf8') })
    }
    child.stdout.on('data', chunk => {
      bytes += chunk.length
      if (bytes <= MAX_OUTPUT_BYTES) chunks.push(chunk)
    })
    child.on('error', error => end(null, error.message))
    child.on('exit', () => {
      killProcessGroup(child.pid)
      stop()
      drain = setTimeout(() => child.stdout.destroy(), DRAIN_MS)
    })
    child.on('close', code => end(code))
  })
}

/** Why a test run cannot be tallied, or null. A run cut short may hide a failing test behind a passing one. */
function cutShort(run, timeoutMs) {
  if (run.error) return `the test runner did not start: ${run.error}`
  if (run.timedOut) return `the test run reached its time limit of ${timeoutMs} ms and was stopped`
  if (run.exitCode === null) return 'the test run was stopped by a signal'
  if (run.overflow) return 'the test run printed more than the harness reads'
  return null
}

/**
 * Run the hidden tests of `hiddenDir` on a copy of the trial tree and tally the declared behaviours.
 * The tree is only read. `notLoaded` names the hidden test files that did not load or failed outside
 * their tests. `inUse.scratch` holds the copy while it exists, for an interrupt to remove.
 * Throws, with no tally, where run code may not execute and when the test run was cut short.
 */
export async function gradeTrialTree({ root, target, treeDir, hiddenDir, behaviours, env = process.env, inUse = {}, timeoutMs = SHELL_TIMEOUT_MS }) {
  const gate = executionGate({ parentEnv: env })
  if (!gate.allowed) throw new Error(gate.reason)
  assertDirectory(treeDir, '--tree')
  assertDirectory(hiddenDir, '--hidden')
  const hidden = filesUnder(hiddenDir).sort()
  const tests = hidden.filter(path => matchesAny(target.testFiles, path))
  if (tests.length === 0) throw new Error(`--hidden ${hiddenDir} holds no test file of target ${target.name} (${target.testFiles.join(', ')}) at its path in the repository`)

  const work = scratchDir(root, env)
  inUse.scratch = work
  try {
    const copy = join(work, 'tree')
    copyTree(treeDir, copy)
    for (const path of hidden) putFile(copy, path, join(hiddenDir, path))

    const adapter = adapterOf(target)
    const projectDir = projectDirIn(copy, target)
    const files = tests.map(path => relativeToProject(target, path))
    const reportFile = join(work, 'report.json')
    const depsDir = target.install ? join(copy, target.install.dir) : null
    const argv = adapter.argv({ files, depsDir, reportFile, workers: target.workers })
    const run = await runInGroup(argv, { cwd: projectDir, env: gradingEnv({ parentEnv: env, runEnv: { TMPDIR: env.TMPDIR } }), timeoutMs })
    const problem = cutShort(run, timeoutMs)
    if (problem !== null) throw new Error(problem)

    const { leaves } = adapter.parse({ stdout: run.stdout, reportFile, files, projectDir })
    // A runner reports the file itself, as a failing test, when the file did not load.
    const notLoaded = tests.filter((path, i) => leaves.some(leaf => !leaf.passed && (leaf.name === files[i] || leaf.name.endsWith(`/${files[i]}`))))
    return { behaviours: tallyBehaviours({ declared: behaviours, tests: leaves }), notLoaded, exitCode: run.exitCode }
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    inUse.scratch = null
  }
}

// --- pack ------------------------------------------------------------------------------------

/**
 * The folders of the snapshot that a tree was built without: those of which it holds no file of the
 * snapshot. The answer did not delete them, so the baseline of the packed run is made without them.
 * What the answer put there itself is its own.
 */
function builtWithout({ target, snapshotDir, treeDir }) {
  return [...(target.livingSpecDirs ?? []), CLAUDE_DIR].filter(dir => {
    if (!lstatSync(join(snapshotDir, dir), { throwIfNoEntry: false })?.isDirectory()) return false
    const files = filesUnder(snapshotDir, dir)
    return files.length > 0 && !files.some(path => holds(join(treeDir, path)))
  })
}

/** Make the work tree of `dir` the answer tree's, without its history and its dependency folders. */
function layAnswer({ target, snapshotDir, treeDir, dir }) {
  for (const name of readdirSync(dir)) if (name !== '.git') rmSync(join(dir, name), { recursive: true, force: true })
  copyTree(treeDir, dir, path => {
    const segments = path.split('/')
    if (segments.includes('.git') || path === target.install?.dir) return true
    return segments.at(-1) === 'node_modules' && !holds(join(snapshotDir, path))
  })
}

function layReference({ loaded, dir }) {
  for (const path of loaded.oraclePaths) putFile(dir, path, join(loaded.oracleDir, path))
}

/**
 * Write the run directory of an answer to an adopted task (`loadTask`): the snapshot as the
 * baseline and the grading base, one commit, `meta.json`, `run.bundle` and `diff.patch`. The request
 * and every hidden test path of the task keep what the snapshot holds there, so neither is in the
 * answer. `meta.json` records the folders the tree was built without under `livingSpecs`, which is
 * what rebuilding the run leaves out.
 */
export function packAnswer({ root, loaded, treeDir = null, outDir, env = process.env }) {
  const { task, target, snapshotDir } = loaded
  if (treeDir !== null) assertDirectory(treeDir, '--tree')
  assertNewOutput(outDir)
  const work = scratchDir(root, env)
  try {
    const dir = join(work, 'repo')
    const withheld = treeDir === null ? [] : builtWithout({ target, snapshotDir, treeDir })
    const { baseline } = createWorkdir({ snapshotDir, dir, withhold: withheld })
    if (treeDir === null) layReference({ loaded, dir })
    else layAnswer({ target, snapshotDir, treeDir, dir })
    for (const path of [REQUEST_FILE, ...loaded.hiddenPaths]) {
      const held = join(snapshotDir, path)
      putFile(dir, path, existsSync(held) ? held : null)
    }
    // Forced: a file that the answer's ignore rules name is still part of its tree.
    git(dir, ['add', '-A', '-f'])
    // The subject says nothing of who wrote the answer: a review of it is blind.
    git(dir, ['commit', '--quiet', '--allow-empty', '--no-verify', '--no-gpg-sign', '-m', `feat: ${task}`])
    const head = git(dir, ['rev-parse', 'HEAD'])

    mkdirSync(outDir, { recursive: true })
    writeBundle({ dir, baseline, out: join(resolve(outDir), 'run.bundle') })
    writeFileSync(join(outDir, 'diff.patch'), git(dir, ['diff', '--no-color', `${baseline}..${head}`], { trim: false }))
    const meta = {
      task,
      baseline,
      gradingBase: baseline,
      head,
      commits: [
        { sha: head, subject: `feat: ${task}` },
        { sha: baseline, subject: BASELINE_SUBJECT }
      ],
      remotes: git(dir, ['remote']),
      worktrees: git(dir, ['worktree', 'list']),
      ...(withheld.length > 0 ? { livingSpecs: { state: 'withheld', dirs: withheld } } : {})
    }
    writeFileSync(join(outDir, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

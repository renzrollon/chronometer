// The probes of a review: which of them may run, how each runs on a stored answer, and what its
// result says (answer-review "A probe is one new test file that the runner picks up" to "An
// assertion is told by the kind of error"; design 7).
//
//   probeProblem({ path, text, target, snapshotDir, answerDir, contract, entry }) -> why not, or null
//   runProbes({ root, runDir, snapshotDir, target, probes, scratchDir, timeoutMs, env })
//     an async iterable of { id, ran, status, reason }, one for each of `probes` ({ id, path, text }), in
//     their order. `ran` is false for a probe that was never started, so that a later call may run it. It
//     runs what it is given: the caller has asked `probeProblem` first.
//   killLiveProbes()                              kill every probe under way, for an interrupt
//
// The policy reads text. It keeps a probe from leaning on one answer's layout by mistake; it is not a
// sandbox. The run-code gate and the token-free environment are what protect the machine.

import { spawn } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { isBuiltin } from 'node:module'
import { basename, dirname, join, posix } from 'node:path'

import { killProcessGroup } from './claude-p.mjs'
import { placeDeps } from './deps.mjs'
import { gradingEnv } from './env.mjs'
import { matchesAny } from './globs.mjs'
import { checkContract, entryImportProblems, isEntryPath, namesPath, readImports, readSpecifiers, resolveModule } from './hidden-imports.mjs'
import { SCRUB_TOKEN } from './judge-prep.mjs'
import { adapterOf } from './runners/index.mjs'
import { resolveInTree, runProtectedRoots } from './scratch.mjs'
import { createWorkDir, rebuildRun } from './workdir.mjs'
import { assertRelativeInside, executionGate, projectDirIn, relativeToProject, restoreFrozen } from '../graders/common.mjs'

export const DEFAULT_PROBE_TIMEOUT_MS = 5 * 60_000
export const NOT_ON_RUNNER = 'the probe was not run: this is not a disposable runner'

// --- the policy ------------------------------------------------------------------------------

const DEPENDENCY_KEYS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']

/** Ways to load a module that the reading of specifiers does not follow. */
const OTHER_LOADERS = [
  ['createRequire', /\bcreateRequire\b/],
  ['import.meta.glob', /\bimport\s*\.\s*meta\s*\.\s*glob/],
  ['import.meta.resolve', /\bimport\s*\.\s*meta\s*\.\s*resolve\b/]
]

/** Whether `path` is anything in `tree`: a file, a folder or a link, also one that leads nowhere. */
function holds(tree, path) {
  try {
    return lstatSync(join(tree, path), { throwIfNoEntry: false }) !== undefined
  } catch {
    return false
  }
}

const isFileIn = (tree, path) => {
  try {
    return statSync(join(tree, path), { throwIfNoEntry: false })?.isFile() === true
  } catch {
    return false
  }
}

/** The packages the snapshot's package.json of the target's project lists. */
function listedPackages(snapshotDir, target) {
  let manifest
  try {
    manifest = JSON.parse(readFileSync(join(snapshotDir, target.projectDir, 'package.json'), 'utf8'))
  } catch {
    return new Set()
  }
  return new Set(DEPENDENCY_KEYS.flatMap(key => Object.keys(manifest?.[key] ?? {})))
}

/** Whether a specifier that is not relative is a listed package or a path inside one. */
function isListed(specifier, packages) {
  // A `..` behind a package's name, written as such or encoded, climbs out of the dependency folder.
  if (/[\\%]/.test(specifier)) return false
  const parts = specifier.split('/')
  if (parts.some(part => part === '' || part === '.' || part === '..')) return false
  return packages.has(parts.slice(0, specifier.startsWith('@') ? 2 : 1).join('/'))
}

function pathProblem({ path, target, snapshotDir, answerDir }) {
  if (typeof path !== 'string' || path === '') return 'the probe has no path'
  if (path.startsWith('/') || path.includes('\\') || posix.normalize(path) !== path || path.split('/').includes('..')) return `${path} is not a plain path inside the repository`
  if (!matchesAny(target.testPaths, path)) return `${path} is not under the target's test paths`
  if (!matchesAny(target.testFiles, path)) return `no test file pattern of the target matches ${path}`
  if (!posix.basename(path).startsWith('probe-')) return `the name of ${path} does not begin with probe-`
  if (holds(answerDir, path)) return `${path} is already in the answer`
  if (holds(snapshotDir, path)) return `${path} is already in the snapshot`
  return null
}

/** Why the modules `text` loads are not all among those the task started with, or null. */
function loadProblem({ path, text, target, snapshotDir, contract, entry }) {
  for (const [name, pattern] of OTHER_LOADERS) {
    if (pattern.test(text)) return `the probe uses ${name}; a module is named by a string literal in an import, require or mock`
  }
  // The shared patterns read `import {a}` and not `import{a}`.
  const source = text.replace(/\b(import|export)(?=[{*])/g, '$1 ')
  const { specifiers, nonLiteral } = readSpecifiers(source)
  if (nonLiteral > 0) return 'a path the probe loads is not a string literal'
  const held = file => file !== '..' && !file.startsWith('../') && isFileIn(snapshotDir, file)
  const packages = listedPackages(snapshotDir, target)
  for (const specifier of specifiers) {
    if (!specifier.startsWith('./') && !specifier.startsWith('../')) {
      if (isBuiltin(specifier) || isListed(specifier, packages)) continue
      return `the probe loads ${specifier}, which is no Node built-in and no package the snapshot's package.json lists`
    }
    const module = resolveModule({ from: path, specifier, held })
    if (module.held || isEntryPath(entry, module.path)) continue
    // A helper under the test paths is one answer's own, whatever the contract says of it.
    const named = contract !== '' && !matchesAny(target.testPaths, module.path) && module.path !== '..' && !module.path.startsWith('../') && namesPath(contract, module.path)
    if (!named) return `the probe loads ${specifier} (${module.path}), which the task did not start with`
  }
  const imports = readImports(source)
    .map(item => ({ ...item, file: path }))
    .filter(item => !isEntryPath(entry, resolveModule({ from: path, specifier: item.specifier, held }).path))
  const [problem] = [
    ...checkContract({
      task: 'probe',
      contract,
      imports,
      held,
      readHeld: file => {
        try {
          return readFileSync(join(snapshotDir, file), 'utf8')
        } catch {
          return null
        }
      },
      inSource: file => matchesAny(target.sourcePaths, file),
      inTests: file => matchesAny(target.testPaths, file),
      open: contract === '',
      entry
    }),
    ...entryImportProblems({ task: 'probe', file: path, text: source, entry, held })
  ]
  return problem ?? null
}

/**
 * Why a probe may not run, or null. `answerDir` is a checkout of the answer; `contract` is the text of
 * the task's contract, '' for an open task; `entry` is the task's list of entry files.
 */
export function probeProblem({ path, text, target, snapshotDir, answerDir, contract = '', entry = [] }) {
  const misplaced = pathProblem({ path, target, snapshotDir, answerDir })
  if (misplaced !== null) return misplaced
  if (typeof text !== 'string') return 'the probe has no text'
  if (text.includes(SCRUB_TOKEN)) return `the probe holds a replaced name (${SCRUB_TOKEN})`
  return loadProblem({ path, text, target, snapshotDir, contract, entry })
}

// --- runs ------------------------------------------------------------------------------------

const MAX_OUTPUT_BYTES = 32 * 1024 * 1024
/** How long the output of an ended runner is waited for: a process that left its group may hold it open. */
const DRAIN_MS = 5_000
const MAX_TIMER_MS = 2 ** 31 - 1

/** The process groups of the probes under way. Each leads its own, so a terminal's SIGINT never reaches them. */
const live = new Set()

/** Kill every probe under way, with everything it started. */
export function killLiveProbes() {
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
    const timer = setTimeout(() => { timedOut = true; killProcessGroup(child.pid) }, Math.min(timeoutMs, MAX_TIMER_MS))
    const stop = () => { clearTimeout(timer); live.delete(child.pid) }
    const end = (exitCode, signal, error = null) => {
      stop()
      clearTimeout(drain)
      done({ exitCode, signal, error, timedOut, overflow: bytes > MAX_OUTPUT_BYTES, stdout: Buffer.concat(chunks).toString('utf8') })
    }
    child.stdout.on('data', chunk => {
      bytes += chunk.length
      if (bytes <= MAX_OUTPUT_BYTES) chunks.push(chunk)
    })
    child.on('error', error => end(null, null, error.message))
    child.on('exit', () => {
      killProcessGroup(child.pid)
      stop()
      drain = setTimeout(() => child.stdout.destroy(), DRAIN_MS)
    })
    child.on('close', (code, signal) => end(code, signal))
  })
}

const undecided = reason => ({ status: 'undecided', reason })
const notRun = reason => ({ ran: false, ...undecided(reason) })

/** What a run of one probe file says, read from the runner's record alone. */
function resultOf({ run, adapter, file, projectDir, reportFile, timeoutMs }) {
  if (run.error) return notRun(`the runner did not start: ${run.error}`)
  if (run.timedOut) return undecided(`the probe reached its time limit of ${timeoutMs} ms and was stopped`)
  if (run.exitCode === null) return undecided(`the probe run was stopped by ${run.signal}`)
  if (run.overflow) return undecided('the probe printed more than the harness reads')

  const read = { stdout: run.stdout, reportFile, files: [file], projectDir }
  const { tests, skipped, todo } = adapter.parse(read)
  const failures = adapter.failures(read)
  // A runner reports the file itself when it did not load or failed outside its tests, and, passing,
  // when no test of it was reported.
  const isFile = name => name === file || name.endsWith(`/${file}`)
  const other = failures.find(failure => !failure.assertion)
  if (other) return undecided(isFile(other.name) ? `the runner exited with ${run.exitCode}: ${other.reason}` : other.reason)
  if (failures.length > 0) return { status: 'shown', reason: failures[0].reason }
  if (skipped + todo > 0) return undecided('a test of the probe was skipped or marked todo, so it did not run')
  if (tests.length === 0 || tests.some(test => isFile(test.name)) || adapter.counts(run.stdout, { exitCode: run.exitCode })?.total === 0) {
    return undecided(`the probe reported no test of its own (the runner exited with ${run.exitCode})`)
  }
  if (run.exitCode !== 0 || tests.some(test => !test.passed)) return undecided(`the runner exited with ${run.exitCode} although no test reported why`)
  return { status: 'not-shown', reason: 'every test of the probe passed' }
}

/** Put the dependency folder in a new copy: the one carried from the copy before, or a new one. */
function bringDeps({ root, target, snapshotDir, copy, carried, env }) {
  if (!existsSync(carried)) {
    placeDeps({ root, target, snapshotDir, treeDir: copy, env })
    return
  }
  const parent = resolveInTree(copy, dirname(target.install.dir))
  mkdirSync(parent, { recursive: true })
  const destination = join(parent, basename(target.install.dir))
  rmSync(destination, { recursive: true, force: true })
  renameSync(carried, destination)
}

/** Move the dependency folder out of a copy that is about to be deleted; a probe that replaced it loses it. */
function keepDeps({ target, copy, carried }) {
  try {
    const folder = join(resolveInTree(copy, dirname(target.install.dir)), basename(target.install.dir))
    if (lstatSync(folder).isDirectory()) renameSync(folder, carried)
  } catch {
    // the next copy gets a new one
  }
}

async function runOne({ root, runDir, snapshotDir, target, probe, work, timeoutMs, env }) {
  const copy = join(work, 'copy')
  const carried = join(work, 'deps')
  const reportFile = join(work, 'report.json')
  rmSync(reportFile, { force: true })
  rebuildRun({ snapshotDir, runDir, dest: copy })

  // Nothing is written through a link that the answer left in its tree.
  for (const path of target.frozen) resolveInTree(copy, path)
  restoreFrozen({ dir: copy, snapshotDir, target })
  assertRelativeInside(probe.path)
  const folder = resolveInTree(copy, posix.dirname(probe.path))
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, posix.basename(probe.path)), probe.text, { flag: 'wx' })

  if (target.install) bringDeps({ root, target, snapshotDir, copy, carried, env })
  const adapter = adapterOf(target)
  const projectDir = projectDirIn(copy, target)
  const file = relativeToProject(target, probe.path)
  const depsDir = target.install ? join(copy, target.install.dir) : null
  const argv = adapter.argv({ files: [file], depsDir, reportFile, workers: target.workers })
  const runEnv = env.TMPDIR ? { TMPDIR: env.TMPDIR } : {}
  const run = await runInGroup(argv, { cwd: projectDir, env: gradingEnv({ parentEnv: env, runEnv }), timeoutMs })
  const result = resultOf({ run, adapter, file, projectDir, reportFile, timeoutMs })
  // A stopped probe may have left the folder half written.
  if (target.install && !run.timedOut && run.exitCode !== null) keepDeps({ target, copy, carried })
  return result
}

/**
 * Run each probe by itself on one stored answer, giving each result as it comes. The copies lie under
 * `scratchDir`, which is refused inside a protected root. `env` is the environment of this call: the
 * gate is read from it, and a probe gets no authentication variable of it.
 *
 * @param {{ root: string, runDir: string, snapshotDir: string, target: object, probes: { id: string, path: string, text: string }[], scratchDir: string, timeoutMs?: number, env?: object }} o
 */
export async function* runProbes({ root, runDir, snapshotDir, target, probes, scratchDir, timeoutMs = DEFAULT_PROBE_TIMEOUT_MS, env = process.env }) {
  if (!executionGate({ parentEnv: env }).allowed) {
    for (const { id } of probes) yield { id, ...notRun(NOT_ON_RUNNER) }
    return
  }
  if (probes.length === 0) return
  const work = createWorkDir({ base: scratchDir, protectedRoots: runProtectedRoots({ root, env }) })
  try {
    for (const probe of probes) {
      let result
      try {
        result = await runOne({ root, runDir, snapshotDir, target, probe, work, timeoutMs, env })
      } catch (error) {
        result = notRun(`the probe could not be run: ${error.message}`)
      } finally {
        rmSync(join(work, 'copy'), { recursive: true, force: true, maxRetries: 3 })
      }
      yield { id: probe.id, ran: true, ...result }
    }
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 3 })
  }
}

// The steps of the guided setup that belong to a target and its tasks: what state a task is in, the
// clone of a missing checkout, the commands that prepare a task, and its oracle grade. `spawn`
// (spawnSync's shape), the doctor's target check and the oracle cache reader of `bin/tasks.mjs` are
// parameters: `bin/setup.mjs` passes them in, so nothing here imports from `bin/`.
// Spec: guided-setup "Setup acts on failing rows and unprepared tasks", "Commands run in the login
// environment", "A target clone is complete before it is put in place", "Tasks in scope are
// prepared", "Every task in scope is graded before the report".
// Design: D14 (what a command receives), D15 (the clone), D23 (when a task is prepared).
//
//   harnessVariables({ env, targets })                        what harness commands get beside the login environment
//   readTaskStates({ root, env, home, entries, oracle })      -> [{ task, target, findings, ... }], read-only
//   cloneTarget({ target, manifests, source, dest, ... })     clone beside `dest`, check, rename
//   fetchIntoCheckout({ target, manifests, source, dest, ... }) fetch refs into an incomplete checkout, check
//   prepareTasks({ target, manifests, ... })                  run what is still needed, in the order of D23
//   gradeTask({ task, spawn, env })                           -> { task, ok, command, output }
//
// `entries` is `[{ target, manifests }]` with the target's declaration. `oracle` is
// `{ oracleCached, oracleCacheFile, alternateIdentity }` of `bin/tasks.mjs`.

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'

import { loadTask } from './grade-run.mjs'
import { StepError, newFolder, runCommand, runStep } from './setup-steps.mjs'
import { snapshotHash } from './snapshot.mjs'
import { targetReadiness } from './target-readiness.mjs'
import { CODE_ROOT, repoPath, snapshotOf } from './targets.mjs'

const MINUTE = 60_000
/** A harness command has its own limits inside (lib/shell.mjs); this one only bounds a hang. */
export const TARGET_TIMEOUTS = Object.freeze({ clone: 30 * MINUTE, harness: 60 * MINUTE })

/** The findings that leave a task unprepared. The Node findings are the `tool.node` row's. */
const BLOCKING = Object.freeze(['snapshot-missing', 'snapshot-unresolved', 'deps-missing', 'unobserved'])

const messageOf = error => String(error?.message ?? error).trim()

/**
 * `CHRONOMETER_ROOT` and the checkout variable of every declared target, as the environment the
 * setup was started in holds them. A relative path is made absolute, because harness commands are
 * started in the code repository.
 */
export function harnessVariables({ env, targets }) {
  const names = ['CHRONOMETER_ROOT', ...Object.values(targets).map(target => target.repo.env)]
  const held = names.filter(name => typeof env[name] === 'string' && env[name] !== '')
  return Object.fromEntries(held.map(name => [name, isAbsolute(env[name]) ? env[name] : resolve(env[name])]))
}

// --- the state of a task (read-only) ------------------------------------------------------------

/** True when the task's hidden and oracle files are in the cache and match their hashes. */
function filesReady({ root, task }) {
  try {
    loadTask({ root, task, needSnapshot: false })
    return true
  } catch {
    return false
  }
}

function passCached({ root, target, manifest, oracle }) {
  const { dir } = snapshotOf({ root, target, manifest })
  if (!existsSync(dir)) return false
  let alternate = null
  if (typeof manifest.alternate === 'string') {
    const other = JSON.parse(readFileSync(join(root, 'tasks', manifest.alternate, 'task.json'), 'utf8'))
    alternate = oracle.alternateIdentity({ ...other, task: other.task ?? manifest.alternate })
  }
  return oracle.oracleCached({ manifest, snapshotHash: snapshotHash(dir), cacheFile: oracle.oracleCacheFile(root, target), alternate })
}

/** One task's state. A read that throws is a finding of kind `unobserved` with the reason, so the task is never called prepared. */
function readTaskState({ root, env, home, target, manifest, oracle }) {
  const task = manifest.task
  let findings = []
  let cached = false
  try {
    const repo = repoPath(target, env, home)
    findings = targetReadiness({ root, target, manifests: [manifest], env: { ...env, [target.repo.env]: repo } }).run
    cached = passCached({ root, target, manifest, oracle })
  } catch (error) {
    findings = [...findings, { kind: 'unobserved', task, target: target.name, message: `task ${task}: its state could not be read: ${messageOf(error)}`, fix: null, argv: null }]
  }
  // An open task is graded with its second answer too, so that task's files belong to this one.
  const unmaterialized = [task, ...(typeof manifest.alternate === 'string' ? [manifest.alternate] : [])].filter(id => !filesReady({ root, task: id }))
  const materialized = unmaterialized.length === 0
  return { task, target: target.name, findings, materialized, unmaterialized, oracleCached: cached, prepared: materialized && cached && !findings.some(finding => BLOCKING.includes(finding.kind)) }
}

/** The state of every task in scope, in the order of `entries`. It writes nothing. */
export function readTaskStates({ entries, ...context }) {
  return entries.flatMap(({ target, manifests }) => manifests.map(manifest => readTaskState({ ...context, target, manifest })))
}

// --- the clone (design D15) ---------------------------------------------------------------------

/**
 * Clone `source` into a new folder beside `dest`, with the credential helper off and the whole
 * history, and rename it to `dest` only when the doctor's own check of the target passes against it.
 * Otherwise the folder is removed and the error names what is missing and how to make a full bundle.
 *
 * @param {{ target: object, manifests: object[], source: string, dest: string, root: string, home: string,
 *   checkEnv: object, env: object, spawn: Function, targetCheck: Function }} o
 *   `checkEnv`: what readiness is read in; `env`: what `git` receives.
 */
export function cloneTarget({ target, manifests, source, dest, root, home, checkEnv, env, spawn, targetCheck }) {
  const exists = () => new StepError(`${dest} exists; an existing checkout is never written to`)
  if (existsSync(dest)) throw exists()
  mkdirSync(dirname(dest), { recursive: true })
  const folder = newFolder(join(dirname(dest), `.${basename(dest)}.clone-`))
  try {
    const args = ['-c', 'credential.helper=', 'clone', '--', source, folder]
    runStep({ spawn, program: 'git', args, env, cwd: dirname(dest), timeoutMs: TARGET_TIMEOUTS.clone })
    const row = targetCheck({ target, manifests, env: { ...checkEnv, [target.repo.env]: folder }, home, root })
    if (row.status !== 'pass') {
      throw new StepError(
        `${source} does not hold everything the tasks need: ${String(row.detail).replaceAll(folder, 'the clone')}. The clone was removed. On the machine that has the repository, make a bundle of every branch and tag (git bundle create <file> --all) and give that file`,
        { command: `git ${args.join(' ')}` }
      )
    }
    if (existsSync(dest)) throw exists()
    renameSync(folder, dest)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

/**
 * Fetch the tags and branches of `source` into an existing checkout that lacks a commit the tasks
 * need. Only refs are written: tags as they are (a tag that differs is refused, never moved), and
 * branches under refs/remotes/chronometer/. Its own branches, index and working tree are left alone.
 * The step passes only when the doctor's own check of the target passes afterwards.
 *
 * @param {{ target: object, manifests: object[], source: string, dest: string, root: string, home: string,
 *   checkEnv: object, env: object, spawn: Function, targetCheck: Function }} o
 */
export function fetchIntoCheckout({ target, manifests, source, dest, root, home, checkEnv, env, spawn, targetCheck }) {
  if (!existsSync(dest)) throw new StepError(`${dest} does not exist, so there is nothing to fetch into`)
  const args = ['-C', dest, '-c', 'credential.helper=', 'fetch', '--quiet', '--no-tags', '--', source, 'refs/tags/*:refs/tags/*', '+refs/heads/*:refs/remotes/chronometer/*']
  runStep({ spawn, program: 'git', args, env, cwd: dest, timeoutMs: TARGET_TIMEOUTS.clone })
  const row = targetCheck({ target, manifests, env: { ...checkEnv, [target.repo.env]: dest }, home, root })
  if (row.status !== 'pass') {
    throw new StepError(`after the fetch from ${source}, ${dest} still lacks what the tasks need: ${row.detail}. Make a new bundle of every branch and tag (git bundle create <file> --all) and give that file`, { command: `git ${args.join(' ')}` })
  }
}

// --- preparing tasks (design D23) ---------------------------------------------------------------

const findingOf = (state, kind) => state.findings.find(finding => finding.kind === kind)

/** A declared snapshot that is not built: its target's own builder. A starting commit has none. */
function snapshotArgv(state) {
  const argv = findingOf(state, 'snapshot-missing')?.argv
  return argv?.[0]?.startsWith('targets/') ? argv : null
}

/** The commands a task may need, in order: each is the argument list for its state, or null. */
const TASK_COMMANDS = Object.freeze([
  {
    kind: 'install',
    argvOf: (state, target) => {
      if (!target.install) return null
      const missing = findingOf(state, 'deps-missing')
      if (missing) return [...missing.argv, '--online']
      return findingOf(state, 'unobserved') ? ['bin/targets.mjs', 'install', target.name, '--task', state.task, '--online'] : null
    }
  },
  { kind: 'materialize', argvOf: state => (state.oracleCached && state.unmaterialized.length > 0 ? ['bin/tasks.mjs', 'materialize', state.unmaterialized[0]] : null) },
  { kind: 'oracle', argvOf: state => (state.oracleCached ? null : ['bin/tasks.mjs', 'oracle', state.task]) }
])

const harnessCommand = argv => ['node', ...argv].join(' ')

/** Run one harness command in the code repository, as the `node` on the login PATH. */
function runHarness({ argv, spawn, env }) {
  return runStep({ spawn, program: 'node', args: argv, env, cwd: CODE_ROOT, timeoutMs: TARGET_TIMEOUTS.harness })
}

/**
 * Prepare a target's tasks: the declared snapshots that are not built, in the order the declaration
 * lists them, then for each task the install, the materialize and the oracle check, each only where
 * it is still needed. The state is read again after each command, and what the command was for must
 * be gone, else the step fails. `onCommand` is told each command before it starts.
 *
 * @param {{ target: object, manifests: object[], root: string, home: string, checkEnv: object, oracle: object,
 *   env: object, spawn: Function, onCommand?: Function }} o
 *   `checkEnv`: what the state is read in; `env`: what the commands receive.
 * @returns {string[]} the commands that ran
 */
export function prepareTasks({ target, manifests, root, home, checkEnv, oracle, env, spawn, onCommand = () => {} }) {
  const ran = []
  const read = manifest => readTaskState({ root, env: checkEnv, home, target, manifest, oracle })
  const run = (argv, manifest, argvOf) => {
    const command = harnessCommand(argv)
    onCommand(command)
    const done = runHarness({ argv, spawn, env })
    ran.push(command)
    const state = read(manifest)
    const again = argvOf(state)
    if (again && harnessCommand(again) === command) {
      const left = state.findings.filter(finding => BLOCKING.includes(finding.kind)).map(finding => finding.message)
      throw new StepError(`the command exited 0, and what it was run for is still missing for ${manifest.task}${left.length > 0 ? `: ${left.join('; ')}` : ''}`, { command, output: done.output })
    }
    return again
  }

  const declared = Object.keys(target.snapshots ?? {})
  const bySnapshot = manifests.filter(manifest => typeof manifest.snapshot === 'string').sort((a, b) => declared.indexOf(a.snapshot) - declared.indexOf(b.snapshot))
  for (const manifest of bySnapshot) {
    const argv = snapshotArgv(read(manifest))
    if (argv) run(argv, manifest, snapshotArgv)
  }
  for (const manifest of manifests) {
    for (const { argvOf } of TASK_COMMANDS) {
      const next = state => argvOf(state, target)
      let argv = next(read(manifest))
      // Materializing repeats for a second answer: another command, so it ends.
      while (argv) argv = run(argv, manifest, next)
    }
  }
  return ran
}

/** The oracle grade of one prepared task. A grade that fails is a result, not an error: the others still run. */
export function gradeTask({ task, spawn, env }) {
  const argv = ['bin/grade.mjs', 'oracle', task]
  const done = runCommand({ spawn, program: 'node', args: argv, env, cwd: CODE_ROOT, timeoutMs: TARGET_TIMEOUTS.harness })
  return { task, ok: done.reason === null, reason: done.reason, command: harnessCommand(argv), output: done.output }
}

#!/usr/bin/env node
// The run driver (specs: run-driver, run-isolation, arm-recipes, process-capture; design "Run
// driver", D4, D8, D15, D19, D26, D27).
//
//   node bin/run.mjs <phase.json | phase id>
//
// Before the first spawn the driver checks every precondition, in the order design "Run driver"
// fixes, and refuses (exit 1, no ledger row) at the first one that fails:
//   1. the phase: schema and caps (D8), every named arm and task, the control it names, and a work
//      root outside the protected roots;
//   2. `claude` on the child PATH, with `--version` equal to the phase's CLI pin;
//   3. the authentication variable;
//   4. the bypass guard (D4);
//   5. the probe verdicts, for phase-0, and probes/builtin-skills.json recorded on the CLI pin;
//   6. every task's target readiness (a built snapshot, a Node at the target's floor, a dependency
//      entry: lib/target-readiness.mjs, run findings only, so no checkout is needed), then its
//      oracle check and oracle grade;
//   7. the recipe freeze, then the living specs: each arm's state for each task (lib/living-specs.mjs),
//      refused when the phase cannot withhold as written or an earlier row records another value;
//   8. the ledger resume: every cell that already has a row is skipped, whatever its status.
//
// It then runs the pending cells one at a time (concurrency 1). One run:
//   - a new work directory under the phase's workRoot, unpacked from the task's snapshot and
//     committed as `baseline` (lib/workdir.mjs), and a new CLAUDE_CONFIG_DIR under the system
//     temporary directory;
//   - when the task's target declares an install, a dependency copy in the work directory
//     (lib/deps.mjs), placed after the `baseline` commit. No commit the driver makes holds it;
//   - the arm's work branch, then its setup.sh (any clone goes to <work directory>.arm, passed as
//     CHRONOMETER_ARM_DIR; the task id is passed as CHRONOMETER_TASK; the target's name, runner and
//     project directory as CHRONOMETER_TARGET, _RUNNER and _PROJECT_DIR), then CLAUDE.append.md
//     appended to CLAUDE.md and committed as
//     `scaffold: <arm>`: that commit is the grading base;
//   - the steps. A `claude` step spawns through lib/claude-p.mjs with the step's permission mode
//     and the step caps; a `shell` step gets the same clean environment and config directory and a
//     transcript-cost watchdog. Templates are substituted and discovery tokens resolved before the
//     step that uses them. A successful `claude` step is continued by the repeat rule or the gate
//     rule (lib/gate.mjs, D15);
//   - one status and a closed-list reason (RUN_STATUS in lib/ledger.mjs) on every exit path.
//
// CHRONOMETER_ROOT names the harness root holding arms/, tasks/, phases/, probes/, .cache/, runs/
// and results/ (default: this repository), as for bin/grade.mjs.
//
// An interrupt (SIGINT, SIGTERM, or SIGHUP when the terminal goes away) kills the running step's process group, removes the run's work,
// clone and config directories, and exits without a ledger row, so a resume reruns that cell in a
// new run directory. A step that hits a usage or rate limit (a Pro or Max subscription's window,
// or a 429) stops the phase the same way, with exit code 75: a `claude` step by its result, a
// `shell` step that exits non-zero by the CLI's own limit message ending one of the transcripts it
// wrote (the interlock arm's `interlock-run` drives `claude` itself).
//
// Phase keys. The canonical names are the ones lib/phase.mjs validates and the shipped phases
// use (authVar, stepMaxTurns, stepWallClockMinutes). test/driver-e2e.test.mjs was written with
// authVariable, stepTurns and stepMinutes; those are read as aliases of the canonical names, and
// a file that sets both names of one key to different values is refused.
//
// Importing this module runs nothing.

import { execFileSync, spawn } from 'node:child_process'
import { appendFileSync, closeSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { abandonedRuns, abandonedSpend, writeAbandoned, writeStarted } from '../lib/abandoned.mjs'
import { BUILT_IN_TOKENS, discoverToken, recipeHash, substitute, templateTokens, validateArm } from '../lib/catalog.mjs'
import { apiStop, classifyShellStep, classifyStep, killChildGroups, killProcessGroup, runClaudeStep, runShellStep, stepPermissionMode, trackGroup, transcriptApiStop } from '../lib/claude-p.mjs'
import { applyRepositoryConditions, conditionEnv, conditionFields, graderRulesOf } from '../lib/conditions.mjs'
import { placeDeps } from '../lib/deps.mjs'
import { cleanChildEnv, gradingEnv } from '../lib/env.mjs'
import { decideContinuation, evaluatePredicate } from '../lib/gate.mjs'
import { checkFired, readTaskLists, workflowComplete } from '../lib/fired.mjs'
import { gradeOracle, gradeStoredRun, harnessRoot, loadTask } from '../lib/grade-run.mjs'
import { appendRow, assertLivingSpecsFrozen, assertRecipeFrozen, pendingCells, phaseSpend, readRows, resolveStatus } from '../lib/ledger.mjs'
import { auditAutonomy, auditLeakage } from '../lib/leakage.mjs'
import { livingSpecsOf, withheldDirs } from '../lib/living-specs.mjs'
import { assertAuth, assertBypassGuard, assertClaudeCli, assertValidPhase, controlProblems, executeMatrix, interleave, normalizePhase, PHASE_KEY_ALIASES, phasePathOf, phaseRefOf } from '../lib/phase.mjs'
import { MODEL_PRICES } from '../lib/prices.mjs'
import { assertScratchRootOutside, realish, runProtectedRoots } from '../lib/scratch.mjs'
import { writeScaffold } from '../lib/scaffold.mjs'
import { snapshotHash } from '../lib/snapshot.mjs'
import { envelopeFigure, parseStream, SUBAGENTS_BASIS, tallyStream } from '../lib/stream.mjs'
import { targetReadiness } from '../lib/target-readiness.mjs'
import { loadTargets, targetOf, targetVariables } from '../lib/targets.mjs'
import { reconcileCost, recomputeTranscripts } from '../lib/transcript.mjs'
import { allocateRunDir, checkoutWorkBranch, createConfigDir, createWorkDir, commitTree, git, initBaseline, treeState, withoutDeps, writeBundle } from '../lib/workdir.mjs'
import { checkBuiltinSkills, probeGate } from './probe.mjs'
import { alternateIdentity, oracleCacheFile, oracleCheck, runOracleSuite, runSecondAnswer } from './tasks.mjs'

// Moved to lib/ so the chain probe shares them; re-exported so importers of this file change nothing.
export { normalizePhase, PHASE_KEY_ALIASES, phasePathOf, runProtectedRoots }

/** How often a shell step's transcript cost is recomputed against the step budget (spec: at least every 15 s). */
export const SHELL_WATCHDOG_MS = 5_000

/**
 * Run variables every child gets besides CLAUDE_CONFIG_DIR. Superpowers' telemetry opt-out is
 * set for every arm (arms/superpowers/NOTES.md), so no arm's environment differs from another's.
 */
const RUN_VARIABLES = Object.freeze({ SUPERPOWERS_DISABLE_TELEMETRY: '1' })

/** A refusal: the message is printed as is and the driver exits 1 before any spawn. */
export class Refusal extends Error {
  constructor(step, message) {
    super(`refused at precondition ${step}: ${message}`)
    this.name = 'Refusal'
    this.step = step
  }
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)

function readPhaseFile(path) {
  if (!existsSync(path)) throw new Error(`${path} does not exist`)
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    throw new Error(`${path} does not parse (${error.message})`)
  }
}

// --- 1. the phase -----------------------------------------------------------------------------

function loadArm(root, name) {
  const dir = join(root, 'arms', name)
  const problems = []
  for (const file of ['arm.json', 'setup.sh', 'CLAUDE.append.md']) {
    if (!existsSync(join(dir, file))) problems.push(`arms/${name}/${file} is missing`)
  }
  if (problems.length) return { problems }
  let arm
  try {
    arm = JSON.parse(readFileSync(join(dir, 'arm.json'), 'utf8'))
  } catch (error) {
    return { problems: [`arms/${name}/arm.json does not parse (${error.message})`] }
  }
  return { dir, arm, problems: validateArm(arm, { name }) }
}

function checkPhase({ root, phasePath, env }) {
  let phase
  try {
    phase = normalizePhase(readPhaseFile(phasePath))
  } catch (error) {
    throw new Refusal(1, error.message)
  }
  try {
    assertValidPhase(phase)
  } catch (error) {
    throw new Refusal(1, error.message)
  }
  const problems = phase.control === undefined ? [] : checkControl({ root, phase, phasePath })
  const arms = {}
  for (const name of phase.arms) {
    const loaded = loadArm(root, name)
    problems.push(...loaded.problems)
    if (!loaded.problems.length) arms[name] = { dir: loaded.dir, arm: loaded.arm }
  }
  for (const task of phase.tasks) {
    // contract.md is read into {brief} by every run (executeRun), so a task without it is not runnable.
    for (const file of ['task.json', 'brief.md', 'contract.md']) {
      if (!existsSync(join(root, 'tasks', task, file))) problems.push(`tasks/${task}/${file} is missing; ${task} is not a defined task`)
    }
  }
  try {
    assertScratchRootOutside(phase.workRoot, runProtectedRoots({ root, env }))
  } catch (error) {
    problems.push(`workRoot: ${error.message}`)
  }
  if (problems.length) throw new Refusal(1, `phase ${phase.id}:\n  - ${problems.join('\n  - ')}`)
  return { phase, arms }
}

/** The control's file stands beside the phase file, or in `phases/` of the root (run-driver; design 2). */
function checkControl({ root, phase, phasePath }) {
  const beside = join(dirname(resolve(phasePath)), `${phase.control}.json`)
  const file = existsSync(beside) ? beside : join(root, 'phases', `${phase.control}.json`)
  let control
  try {
    control = normalizePhase(readPhaseFile(file))
  } catch (error) {
    return [`control ${JSON.stringify(phase.control)}: ${error.message}`]
  }
  return controlProblems(phase, control)
}

// --- 5. probes ----------------------------------------------------------------------------------

async function checkProbes({ root, phase, phasePath, arms, log }) {
  const probesDir = join(root, 'probes')
  let verdicts
  try {
    // Each arm's declared probes gate the phase on the arm's recipe as it is now; the freeze check
    // (step 7) hashes the same files later.
    const gated = []
    for (const name of phase.arms) {
      gated.push({ name, probes: arms[name].arm.probes ?? [], recipe: await recipeHash(arms[name].dir) })
    }
    ;({ verdicts } = probeGate({ probesDir, phase: phase.id, config: phase, phaseRef: phaseRefOf({ root, path: phasePath, phase }), arms: gated }))
  } catch (error) {
    throw new Refusal(5, error.message)
  }
  for (const [id, verdict] of Object.entries(verdicts)) log(`probe ${id}: ${verdict.answer}`)
  try {
    return checkBuiltinSkills({ file: join(probesDir, 'builtin-skills.json'), cli: phase.cli }).skills
  } catch (error) {
    throw new Refusal(5, error.message)
  }
}

// --- 6. target readiness, oracle check and oracle grade -----------------------------------------

/**
 * What each listed task's target still needs, as a map of task to problem lines. Only run findings
 * refuse a phase (design D23): a missing checkout is the doctor's business, because a phase runs
 * from the cache alone. A task whose manifest cannot be read, or names no declared target, is left
 * to `loadTask`, which says so in its own words.
 */
function readinessProblems({ root, phase, env }) {
  const targets = loadTargets(root)
  const byTarget = new Map()
  for (const task of phase.tasks) {
    try {
      const manifest = { ...JSON.parse(readFileSync(join(root, 'tasks', task, 'task.json'), 'utf8')), task }
      const target = targetOf(manifest, targets)
      byTarget.set(target, [...(byTarget.get(target) ?? []), manifest])
    } catch {
      // loadTask reports it
    }
  }
  const problems = new Map()
  for (const [target, manifests] of byTarget) {
    for (const finding of targetReadiness({ root, target, manifests, env }).run) {
      // A finding about the target itself (its Node) holds for every listed task of that target.
      for (const task of finding.task === null ? manifests.map(m => m.task) : [finding.task]) {
        const what = finding.message.replace(/^(?:task|target) \S+: /, '')
        problems.set(task, [...(problems.get(task) ?? []), `${task} (target ${target.name}): ${what}; fix: ${finding.fix}`])
      }
    }
  }
  return problems
}

/**
 * The manifest in the list form bin/tasks.mjs keys its cache on. A list-form task.json is passed
 * through unchanged, so a pass `node bin/tasks.mjs oracle` recorded is reused here; a map-form
 * one is rewritten into that form.
 */
function listFormManifest(loaded) {
  const { manifest } = loaded
  if (Array.isArray(manifest.hidden) && Array.isArray(manifest.oracle)) return { task: loaded.task, ...manifest }
  const sha256 = {}
  for (const key of ['hidden', 'oracle']) {
    for (const [path, hash] of Object.entries(isObject(manifest[key]) ? manifest[key] : {})) sha256[path] = hash
  }
  return {
    task: loaded.task,
    snapshot: loaded.snapshotId,
    commit: manifest.commit ?? manifest.sourceCommit ?? null,
    hidden: loaded.hiddenPaths,
    oracle: loaded.oraclePaths,
    sha256
  }
}

/** runOracleSuite reads hidden and oracle files from one directory; merge a split layout into one. */
function withMaterializedDir(loaded, scratchBase, fn) {
  if (loaded.hiddenDir === loaded.oracleDir) return fn(loaded.hiddenDir)
  mkdirSync(scratchBase, { recursive: true })
  const merged = mkdtempSync(join(realish(scratchBase), 'chrono-materialized-'))
  try {
    for (const [from, paths] of [[loaded.oracleDir, loaded.oraclePaths], [loaded.hiddenDir, loaded.hiddenPaths]]) {
      for (const path of paths) {
        mkdirSync(dirname(join(merged, path)), { recursive: true })
        cpSync(join(from, path), join(merged, path))
      }
    }
    return fn(merged)
  } finally {
    rmSync(merged, { recursive: true, force: true })
  }
}

export async function checkOracles({ root, phase, env, log }) {
  const tasks = {}
  const problems = []
  // Driver scratch goes under the work root, which precondition 1 checked is outside every
  // protected root.
  const scratchBase = phase.workRoot
  let notReady
  try {
    notReady = readinessProblems({ root, phase, env })
  } catch (error) {
    throw new Refusal(6, error.message)
  }
  for (const task of phase.tasks) {
    if (notReady.has(task)) {
      problems.push(...notReady.get(task))
      continue
    }
    let loaded
    try {
      loaded = loadTask({ root, task })
    } catch (error) {
      problems.push(`${task}: ${error.message}`)
      continue
    }
    const manifest = listFormManifest(loaded)
    // An open task may name a second answer; its files come from the cache, as the task's own do.
    let second = null
    if (typeof loaded.manifest.alternate === 'string') {
      try {
        second = loadTask({ root, task: loaded.manifest.alternate, needSnapshot: false })
      } catch (error) {
        const hint = `node bin/tasks.mjs materialize ${loaded.manifest.alternate}`
        problems.push(`${task}: the second answer ${loaded.manifest.alternate} is not usable: ${error.message}${error.message.includes(hint) ? '' : `; run: ${hint}`}`)
        continue
      }
    }
    const check = await oracleCheck({
      manifest,
      snapshotHash: snapshotHash(loaded.snapshotDir),
      cacheFile: oracleCacheFile(root, loaded.target),
      alternate: second ? alternateIdentity(listFormManifest(second)) : null,
      run: async () => {
        const first = withMaterializedDir(loaded, scratchBase, materializedDir =>
          runOracleSuite({ manifest, target: loaded.target, snapshotDir: loaded.snapshotDir, materializedDir, parentEnv: env, scratchBase, repoRoot: root })
        )
        if (!first.passed || !second) return first
        return runSecondAnswer({
          manifest,
          target: loaded.target,
          snapshotDir: loaded.snapshotDir,
          hiddenDir: loaded.hiddenDir,
          alternate: { task: second.task, dir: second.oracleDir, oracle: second.oraclePaths },
          parentEnv: env,
          scratchBase,
          repoRoot: root
        })
      }
    })
    log(check.message)
    if (!check.passed) {
      // runOracleSuite's output leads with the failing test names and the command, then the
      // tails of stdout and stderr, each already cut to its last 2000 characters.
      problems.push(`${task}: the oracle check failed:\n${String(check.output ?? '').trimEnd()}`)
      continue
    }
    let grade
    try {
      grade = gradeOracle({ root, task, workRoot: phase.workRoot, loaded, parentEnv: env })
    } catch (error) {
      problems.push(`${task}: the oracle grade could not run: ${error.message}`)
      continue
    }
    if (!grade.ok) {
      problems.push(`${task}: the oracle grade fails ${grade.failing.map(f => `${f.id} (${f.status}: ${f.detail})`).join('; ')}`)
      continue
    }
    log(`${task}: oracle grade passes`)
    tasks[task] = loaded
  }
  if (problems.length) throw new Refusal(6, `unsatisfiable tasks:\n  - ${problems.join('\n  - ')}`)
  return tasks
}

// --- 7. recipe freeze -------------------------------------------------------------------------------

async function checkRecipes({ phase, arms, rows }) {
  const problems = []
  for (const name of phase.arms) {
    const hash = await recipeHash(arms[name].dir)
    arms[name].hash = hash
    try {
      assertRecipeFrozen({ rows, phase: phase.id, arm: name, hash })
    } catch (error) {
      problems.push(error.message)
    }
  }
  if (problems.length) throw new Refusal(7, problems.join('\n'))
}

// --- 7. living specs --------------------------------------------------------------------------------

/**
 * The record of every arm and task of the phase, `{ [arm]: { [task]: livingSpecs } }`. Refuses a
 * declared path that is no directory (D25), a phase with `livingSpecsFor` in which no task has a
 * living-spec directory (D16), and a value an earlier row of the same arm and task does not record.
 */
export function checkLivingSpecs({ phase, tasks, rows }) {
  const answer = Object.fromEntries(phase.arms.map(arm => [arm, {}]))
  const refuse = problems => {
    if (problems.length) throw new Refusal(7, problems.map(problem => `livingSpecsFor: ${problem}`).join('\n'))
  }
  const unusable = []
  for (const task of phase.tasks) {
    const { target, snapshotDir } = tasks[task]
    try {
      for (const arm of phase.arms) answer[arm][task] = livingSpecsOf({ phase, target, arm, snapshotDir })
    } catch (error) {
      unusable.push(`${task}: ${error.message}`)
    }
  }
  refuse(unusable)
  if (phase.livingSpecsFor !== undefined && phase.arms.every(arm => phase.tasks.every(task => answer[arm][task] === null))) {
    refuse(['no task of the phase has a living-spec directory'])
  }
  const drifted = []
  for (const arm of phase.arms) {
    for (const task of phase.tasks) {
      try {
        assertLivingSpecsFrozen({ rows, phase: phase.id, arm, task, livingSpecs: answer[arm][task] })
      } catch (error) {
        drifted.push(error.message)
      }
    }
  }
  refuse(drifted)
  return answer
}

// --- all preconditions ---------------------------------------------------------------------------------

/**
 * Every precondition, in order. Returns the run context; throws a Refusal naming the precondition
 * that failed. Nothing here spawns `claude -p` or writes a ledger row.
 */
export async function preflight({ root = harnessRoot(), phasePath, env = process.env, log = console.log }) {
  // 1. Phase schema, caps, arms, tasks, the control and the work root.
  const { phase, arms } = checkPhase({ root, phasePath, env })

  // 2. claude on the child PATH (the clean child env carries the parent's PATH) at the pinned version.
  let cli
  try {
    cli = assertClaudeCli({ pathEnv: env.PATH, pin: phase.cli, env: { HOME: env.HOME ?? '' } })
  } catch (error) {
    throw new Refusal(2, error.message)
  }
  log(`claude ${cli.version} at ${cli.path}`)

  // 3. The one authentication variable.
  try {
    assertAuth(phase, env)
  } catch (error) {
    throw new Refusal(3, error.message)
  }

  // 4. The bypass guard.
  try {
    assertBypassGuard(phase, env)
  } catch (error) {
    throw new Refusal(4, error.message)
  }

  // 5. Probe verdicts (phase-0) and the built-in skill baseline on the CLI pin (every phase).
  const builtinSkills = await checkProbes({ root, phase, phasePath, arms, log })

  // 6. Target readiness, oracle check and oracle grade per task.
  const tasks = await checkOracles({ root, phase, env, log })

  // 7. Recipe freeze, then the living specs, against this phase's earlier rows.
  const ledgerFile = join(root, 'results', 'runs.jsonl')
  let rows
  try {
    rows = readRows(ledgerFile)
  } catch (error) {
    throw new Refusal(7, error.message)
  }
  await checkRecipes({ phase, arms, rows })
  const livingSpecs = checkLivingSpecs({ phase, tasks, rows })

  // 8. Resume: the cells with no row in this phase, in interleaved order.
  const cells = interleave({ tasks: phase.tasks, arms: phase.arms, repetitions: phase.repetitions, onceFor: phase.onceFor })
  const pending = pendingCells(cells, rows, phase.id)
  // A run that got no row spent its money all the same, so the ceiling counts it.
  const abandoned = abandonedRuns({ runsDir: join(root, 'runs'), rows, phaseId: phase.id })
  const spentUsd = phaseSpend(rows, phase.id) + abandonedSpend(abandoned)
  log(
    `phase ${phase.id}: ${cells.length - pending.length} of ${cells.length} cells already have a row; ${pending.length} to run` +
      (pending.length ? `, starting at ${pending[0].task}/${pending[0].arm}/${pending[0].rep}` : '') +
      `; $${spentUsd.toFixed(2)} of the $${phase.ceilingUsd} ceiling spent` +
      (abandoned.length ? `, ${abandoned.length} abandoned ${abandoned.length === 1 ? 'run' : 'runs'} without a row included` : '')
  )

  return { root, env, phase, arms, tasks, livingSpecs, builtinSkills, claudePath: cli.path, cliVersion: cli.version, ledgerFile, rows, cells, pending, spentUsd }
}

// --- interrupts -------------------------------------------------------------------------------------

/** The run in progress, and its directories, which are removed if the driver is interrupted. */
const live = { dirs: [], run: null }

/**
 * Record the run in progress as abandoned (lib/abandoned.mjs), with what it spent. Called before its
 * config directory goes, because the transcripts are in it. It never throws: a stop must still stop.
 */
function recordAbandoned(reason) {
  const { run } = live
  live.run = null
  if (!run) return
  try {
    let spendUsd = null
    let spendReason = 'the run had no config directory, or it was gone: the run was still being prepared or already being graded'
    try {
      if (run.cfgDir && existsSync(run.cfgDir)) spendUsd = ceilingCost(run.cfgDir)
    } catch (error) {
      spendReason = `the transcripts could not be read: ${error.message}`
    }
    writeAbandoned(run.runDir, { reason, spendUsd, spendReason })
  } catch {
    // The run directory cannot be written. started.json still names the run.
  }
}

/**
 * The exit code when a usage or rate limit, a server error of the API or no connection to it stops the
 * phase (EX_TEMPFAIL): waiting is the cure, then the same command.
 */
export const USAGE_LIMIT_EXIT = 75

/**
 * Thrown when a run ended on something that says nothing about its arm and would end the next runs the
 * same way: an arm's setup.sh that failed before any step (`failed setup`), or an API error, a usage
 * limit first of all (lib/claude-p.mjs `apiStop` for a `claude` step, `transcriptApiStop` for a `shell`
 * step; `kind` is theirs). `main` stops the phase on it the way an interrupt does: no ledger row, so the
 * cell reruns on resume.
 */
export class PhaseStop extends Error {
  constructor(kind, where, text) {
    super(`${kind} at ${where}: ${String(text ?? '').slice(0, 200)}`)
    this.name = 'PhaseStop'
    this.kind = kind
  }
}

/**
 * How many runs in a row may end as `harness_failure` before the driver stops. A failure that no known
 * API error explains (a blocked network, a proxy that resets every connection) would otherwise give every
 * open cell a row, and a row is permanent.
 */
export const HARNESS_FAILURES_IN_A_ROW = 2

/** Thrown after the row of the last of them, while cells are still open. `main` exits 1 on it. */
class RepeatedFailureStop extends Error {}

/** What the operator is told after an PhaseStop, and the exit code. Waiting does not cure a refused token. */
function afterPhaseStop({ kind, phase }) {
  const noRow = 'stopping: the run in progress gets no ledger row; '
  if (kind === 'refused token') {
    return { code: 1, advice: `${noRow}the API refused the token in ${phase.authVar}, and waiting does not cure that: set a new token and start the same command again` }
  }
  if (kind === 'failed setup') {
    return { code: USAGE_LIMIT_EXIT, advice: `${noRow}no step had started, so nothing was spent. A setup fetches from the network, so a lost connection is the usual cause: start the same command again. When the same setup fails again, read its setup.log` }
  }
  return { code: USAGE_LIMIT_EXIT, advice: `${noRow}start the same command again once ${kind === 'usage limit' ? 'the limit resets' : 'the API answers again'}` }
}

/** How long a signal that arrived while a run was graded is waited for before its row is written. */
const SIGNAL_GRACE_MS = 50

/** What stops the driver, with its exit code: an interrupt, a termination, and a terminal that went away. */
const STOP_SIGNALS = Object.freeze({ SIGINT: 130, SIGTERM: 143, SIGHUP: 129 })

function installInterruptHandlers(log) {
  let stopping = false
  const stop = (signal, code) => {
    // The terminal and a parent may each send the signal. A handler taken off after its first call
    // would let the second one end the process before the step's group is killed, and the step
    // would go on spending.
    if (stopping) return
    stopping = true
    killChildGroups()
    try {
      log(`${signal}: stopping; the run in progress gets no ledger row and is rerun on resume`)
    } catch {
      // the terminal is gone
    }
    recordAbandoned(`interrupted by ${signal}`)
    for (const dir of live.dirs) {
      try {
        // A killed step may still be on its way out of the directory, hence the retries.
        rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
      } catch {
        // bin/clean.mjs removes what is left; the exit code still says that the run was interrupted
      }
    }
    process.exit(code)
  }
  for (const [signal, code] of Object.entries(STOP_SIGNALS)) process.on(signal, () => stop(signal, code))
}

// --- one run: workdir, setup, scaffold ---------------------------------------------------------------

/** `runs/<stamp>`: one per driver start, so a resumed driver never writes into an interrupted run's directory. */
export function runStamp(date = new Date()) {
  return date.toISOString().replace(/[:.]/g, '-')
}

const PLAIN_WORD = /^[A-Za-z0-9._/@%+=:,-]+$/
/** A substituted value for a shell command, quoted unless it is a plain word. */
export function shellWord(value) {
  const text = String(value)
  return PLAIN_WORD.test(text) ? text : `'${text.replace(/'/g, `'\\''`)}'`
}

/** The clone subdirectory the arm puts first on PATH (arm.json `load.pathPrepend`), or null. */
function pathPrependOf(load) {
  if (!load) return null
  if (typeof load.pathPrepend === 'string') return load.pathPrepend
  return load.method === 'path-prepend' ? 'bin' : null
}

/** `--plugin-dir <clone>[/<subpath>]` for a plugin-dir arm; nothing otherwise. */
function loadFlags(load, cloneDir) {
  if (load?.method !== 'plugin-dir') return []
  return ['--plugin-dir', load.subpath ? join(cloneDir, load.subpath) : cloneDir]
}

/**
 * The clean child environment of one kind of step (lib/env.mjs), with what the phase's conditions add
 * (lib/conditions.mjs) and the arm's clone bin/ first on PATH when it declares one.
 */
function runChildEnv({ ctx, run, kind }) {
  const added = conditionEnv({ phase: ctx.phase, target: run.loaded.target, kind })
  const env = cleanChildEnv({ parentEnv: ctx.env, authVar: ctx.phase.authVar, runEnv: { CLAUDE_CONFIG_DIR: run.cfgDir, ...RUN_VARIABLES, ...added } })
  const prepend = pathPrependOf(run.arm.load)
  if (prepend) env.PATH = `${join(run.cloneDir, prepend)}${delimiter}${env.PATH ?? ''}`
  return env
}

/** Wait for a detached child, killing its process group at `wallClockMs`. Resolves; never rejects. */
function waitInGroup({ file, args, cwd, env, logFile, wallClockMs }) {
  return new Promise(resolveRun => {
    const fd = openSync(logFile, 'a')
    let child
    try {
      child = spawn(file, args, { cwd, env, detached: true, stdio: ['ignore', fd, fd] })
    } catch (error) {
      closeSync(fd)
      resolveRun({ exitCode: null, signal: null, timedOut: false, error: error.message })
      return
    }
    const forgetGroup = trackGroup(child)
    let timedOut = false
    let settled = false
    const timer = setTimeout(() => {
      timedOut = true
      killProcessGroup(child.pid)
    }, wallClockMs)
    const done = (exitCode, signal, error = null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      closeSync(fd)
      // Nothing the script started in the background outlives it.
      if (child.pid) killProcessGroup(child.pid)
      forgetGroup()
      resolveRun({ exitCode, signal, timedOut, error })
    }
    child.on('error', error => done(null, null, error.message))
    child.on('exit', (code, signal) => done(code, signal))
  })
}

/** Every path under `root` (directories included), relative, `/`-separated; `.git` and `node_modules` are not entered. */
function listPaths(root) {
  const out = []
  const visit = rel => {
    let entries
    try {
      entries = readdirSync(join(root, rel), { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.name === '.git' || entry.name === 'node_modules') continue
      const path = rel ? `${rel}/${entry.name}` : entry.name
      out.push(path)
      if (entry.isDirectory()) visit(path)
    }
  }
  visit('')
  return out
}

/** A run's transcript cost with unpriced models at the table's highest rates (D27), or 0 when none is recorded yet. */
function ceilingCost(cfgDir) {
  return recomputeTranscripts(cfgDir, { prices: MODEL_PRICES }).ceilingUsd ?? 0
}

/**
 * Build the run's directories, place the dependency copy, run setup.sh and commit the scaffold.
 * Returns false when the run ends here (`setup:`), with the outcome recorded on `run`. A setup.sh that fails
 * throws PhaseStop: the phase stops and the run gets no row.
 */
async function prepareRun({ ctx, run }) {
  const { phase } = ctx
  const fail = reason => {
    run.outcomes.push({ status: 'harness_failure', reason })
    return false
  }
  try {
    run.cfgDir = createConfigDir({ base: tmpdir() })
    run.vars.cfg = run.cfgDir
    live.dirs.push(run.cfgDir)
    run.workDir = createWorkDir({ base: phase.workRoot, protectedRoots: ctx.protectedRoots })
    run.cloneDir = `${run.workDir}.arm`
    live.dirs.push(run.workDir, run.cloneDir)
    run.baseline = initBaseline({ snapshotDir: run.loaded.snapshotDir, workDir: run.workDir, withhold: withheldDirs(run.livingSpecs) }).sha
    applyRepositoryConditions({ phase, workDir: run.workDir })
    if (run.arm.branch) run.branch = checkoutWorkBranch({ dir: run.workDir, branch: substitute(run.arm.branch, run.vars) })
  } catch (error) {
    return fail(`setup: the work directory could not be built: ${error.message}`)
  }

  const logFile = join(run.runDir, 'setup.log')
  const { target } = run.loaded
  try {
    placeDeps({
      root: ctx.root,
      target,
      snapshotDir: run.loaded.snapshotDir,
      treeDir: run.workDir,
      command: `node bin/targets.mjs install ${target.name} --task ${run.cell.task}`,
      env: ctx.env
    })
  } catch (error) {
    // The reason is fixed by the spec; what went wrong is in setup.log and on the row.
    writeFileSync(logFile, `${error.message}\n`)
    run.setup = { exitCode: null, signal: null, timedOut: false, error: error.message, log: 'setup.log' }
    return fail('setup: dependency copy failed')
  }

  const setup = await waitInGroup({
    file: '/bin/sh',
    args: [join(run.armDir, 'setup.sh')],
    cwd: run.workDir,
    // The arm's own scaffold needs no token: the clean environment minus the auth variable.
    env: gradingEnv({
      parentEnv: ctx.env,
      authVars: [phase.authVar],
      runEnv: {
        CLAUDE_CONFIG_DIR: run.cfgDir,
        CHRONOMETER_ARM_DIR: run.cloneDir,
        CHRONOMETER_TASK: run.cell.task,
        ...targetVariables(target),
        ...RUN_VARIABLES
      }
    }),
    logFile,
    wallClockMs: phase.stepWallClockMinutes * 60_000
  })
  run.setup = { exitCode: setup.exitCode, signal: setup.signal, timedOut: setup.timedOut, error: setup.error, log: 'setup.log' }
  const failed = setup.error
    ? `setup.sh could not start: ${setup.error}`
    : setup.timedOut
      ? `setup.sh still running at the ${phase.stepWallClockMinutes} minute wall-clock limit, killed`
      : setup.exitCode !== 0
        ? `setup.sh exited ${setup.exitCode ?? setup.signal}`
        : null
  // No step has run, so nothing was spent, and a row would be permanent. Most setups clone from GitHub.
  if (failed) throw new PhaseStop('failed setup', `${run.cell.task}/${run.armName}/${run.cell.rep}`, `${failed}; its output is in ${logFile}`)

  try {
    const scaffold = writeScaffold({ workDir: run.workDir, armDir: run.armDir, armName: run.armName, target, withheld: run.livingSpecs?.state === 'withheld' })
    run.gradingBase = scaffold.gradingBase
    run.baseTree = scaffold.baseTree
  } catch (error) {
    return fail(`setup: the scaffold commit failed: ${error.message}`)
  }
  return true
}

// --- one run: steps ------------------------------------------------------------------------------------

/**
 * Resolve the declared tokens a step uses (its prompt or command, and its repeatUntil) into
 * `run.vars`. Returns null, or the `discover:` stall reason with the matched paths.
 */
async function resolveTokens({ run, step }) {
  const texts = [step.kind === 'shell' ? step.command : step.prompt, step.repeatUntil?.continuePrompt, step.repeatUntil?.glob, step.repeatUntil?.tasksChecked]
  const wanted = new Set(texts.flatMap(text => templateTokens(text)).filter(token => !BUILT_IN_TOKENS.includes(token)))
  for (const name of wanted) {
    const spec = run.arm.discover?.[name]
    if (!spec) return `discover: {${name}} is not declared in arm.json discover`
    const found = await discoverToken({ name, spec, workDir: run.workDir, cfgDir: run.cfgDir, baseTree: run.baseTree })
    if (!found.ok) return found.matches.length ? `${found.reason}: ${found.matches.join(', ')}` : found.reason
    run.vars[name] = found.value
  }
  return null
}

/**
 * Whether a repeatUntil predicate holds now. A `{cfg}/` glob is matched in the config directory. A
 * `tasksChecked` glob reads the task lists it matches; in the work tree it skips the files the
 * scaffold commit holds, as `workflow-complete` does.
 */
function predicateMet({ run, repeatUntil, resultText }) {
  const rooted = template => {
    const glob = substitute(template.replace(/^\{cfg\}\//, '\0cfg/'), run.vars)
    const inCfg = glob.startsWith('\0cfg/')
    return { inCfg, root: inCfg ? run.cfgDir : run.workDir, pattern: inCfg ? glob.slice('\0cfg/'.length) : glob }
  }
  const predicate = { ...repeatUntil }
  const inputs = { resultText }
  if (typeof repeatUntil.glob === 'string') {
    const { root, pattern } = rooted(repeatUntil.glob)
    predicate.glob = pattern
    inputs.paths = listPaths(root)
  }
  if (typeof repeatUntil.tasksChecked === 'string') {
    const { inCfg, root, pattern } = rooted(repeatUntil.tasksChecked)
    const paths = listPaths(root).filter(path => inCfg || !run.baseTree?.has(path))
    inputs.taskLists = readTaskLists({ root, pattern, paths })
  }
  return evaluatePredicate(predicate, inputs)
}

/** One `claude -p` invocation of a step, its stream appended to the step's stream.jsonl. */
async function invokeClaude({ ctx, run, step, stepDir, turn, prompt, sessionId, continueSession }) {
  const turnDir = join(stepDir, `.turn-${turn}`)
  const assertPins = !run.pinsChecked
  const outcome = await runClaudeStep({
    claudePath: ctx.claudePath,
    cwd: run.workDir,
    env: run.childEnv,
    phase: ctx.phase,
    step: { ...step, flags: [...loadFlags(run.arm.load, run.cloneDir), ...(Array.isArray(step.flags) ? step.flags : [])] },
    prompt,
    stepDir: turnDir,
    sessionId,
    continueSession,
    assertPins
  })
  const streamFile = join(turnDir, 'stream.jsonl')
  const text = existsSync(streamFile) ? readFileSync(streamFile, 'utf8') : ''
  appendFileSync(join(stepDir, 'stream.jsonl'), text)
  rmSync(turnDir, { recursive: true, force: true })
  if (assertPins && outcome.init) run.pinsChecked = true
  return { outcome, events: parseStream(text) }
}

/** The per-invocation record of a claude step (steps/<i>/turns.json). */
function turnRecord({ turn, rule, outcome }) {
  const result = outcome.result
  const finite = value => (typeof value === 'number' && Number.isFinite(value) ? value : null)
  return {
    turn,
    rule,
    sessionId: outcome.sessionId,
    subtype: result?.subtype ?? 'none',
    exitCode: outcome.exitCode,
    signal: outcome.signal ?? null,
    timedOut: outcome.timedOut === true,
    costUsd: finite(result?.total_cost_usd),
    numTurns: finite(result?.num_turns),
    durationMs: finite(result?.duration_ms),
    durationApiMs: finite(result?.duration_api_ms),
    permissionDenials: Array.isArray(result?.permission_denials) ? result.permission_denials.length : null,
    stderrTail: outcome.exitCode === 0 ? null : outcome.stderrTail || null
  }
}

/**
 * Run one `claude` step with its continuation. Returns the outcomes it adds; any outcome other
 * than ok ends the run's steps.
 */
async function runClaudeStepWithRules({ ctx, run, step, n, stepDir, prompt }) {
  const outcomes = []
  const turns = []
  const before = treeState(run.workDir)
  let sessionId = null
  let continueSession = false
  if (step.resume === 'last') {
    sessionId = run.lastSessionId
    continueSession = sessionId === null
  } else if (step.resume === 'continue') {
    continueSession = true
  }
  let repeatsDone = 0
  let gatesDone = 0
  let rule = null
  let last = null
  let nextPrompt = prompt
  const events = []

  for (let turn = 0; ; turn += 1) {
    const { outcome, events: turnEvents } = await invokeClaude({ ctx, run, step, stepDir, turn, prompt: nextPrompt, sessionId, continueSession })
    events.push(...turnEvents)
    last = outcome
    turns.push({ ...turnRecord({ turn, rule, outcome }), prompt: rule ? nextPrompt : '(the step prompt)' })
    run.envelopeSteps.push({ kind: 'claude', resume: turn === 0 ? step.resume ?? 'none' : 'last', costUsd: turns.at(-1).costUsd })
    if (outcome.sessionId) {
      sessionId = outcome.sessionId
      continueSession = false
      run.lastSessionId = outcome.sessionId
    }

    const stopKind = apiStop(outcome.result)
    if (stopKind) throw new PhaseStop(stopKind, `${run.cell.task}/${run.armName}/${run.cell.rep} step ${n}`, outcome.result.result)
    const classified = classifyStep({ outcome, stepNumber: n })
    if (classified.status !== 'ok') outcomes.push(classified)
    if (outcome.pins && !outcome.pins.ok && outcome.init) outcomes.push({ status: outcome.pins.status, reason: outcome.pins.reason })
    if (outcomes.length) break

    const resultText = typeof outcome.result.result === 'string' ? outcome.result.result : ''
    const decision = decideContinuation({
      stepIndex: n,
      step,
      resultText,
      treeChanged: treeState(run.workDir) !== before,
      predicateMet: step.repeatUntil ? predicateMet({ run, repeatUntil: step.repeatUntil, resultText }) : undefined,
      repeatsDone,
      gatesDone,
      gateLimit: ctx.phase.gateRepeatLimit
    })
    if (decision.action === 'next') break
    if (decision.action === 'stalled') {
      outcomes.push({ status: 'stalled', reason: decision.reason })
      if (decision.reason.startsWith('gate:')) run.lastQuestion = { step: n, text: resultText }
      break
    }
    rule = decision.rule
    if (rule === 'gate') {
      gatesDone += 1
      run.gateQuestions.push({ step: n, text: resultText })
    } else {
      repeatsDone += 1
    }
    run.resumes.push({ step: n, rule, question: rule === 'gate' ? resultText : undefined })
    nextPrompt = decision.prompt
  }

  if (last?.result) writeFileSync(join(stepDir, 'result.json'), JSON.stringify(last.result, null, 2) + '\n')
  writeFileSync(join(stepDir, 'turns.json'), JSON.stringify(turns, null, 2) + '\n')
  if (n === run.firstClaudeStep) run.firstStepEvents = events
  run.steps.push({
    index: n,
    kind: 'claude',
    resume: step.resume ?? 'none',
    permissionMode: stepPermissionMode({ phase: ctx.phase, step }),
    subtype: last?.result?.subtype ?? 'none',
    exitCode: last?.exitCode ?? null,
    sessionId: last?.sessionId ?? null,
    invocations: turns.length,
    gateHits: gatesDone,
    repeats: repeatsDone,
    costUsd: turns.at(-1)?.costUsd ?? null,
    numTurns: turns.reduce((sum, t) => (t.numTurns === null || sum === null ? null : sum + t.numTurns), 0),
    durationMs: turns.reduce((sum, t) => (t.durationMs === null || sum === null ? null : sum + t.durationMs), 0),
    permissionDenials: turns.reduce((sum, t) => sum + (t.permissionDenials ?? 0), 0),
    outcome: outcomes[0] ?? { status: 'ok', reason: null }
  })
  return outcomes
}

/**
 * Run one `shell` step under the run's environment and the transcript watchdog. A non-zero exit
 * whose transcripts end with the CLI's message for a usage limit, a refused token, a server error or no
 * connection throws PhaseStop, as in a `claude` step; any other non-zero exit stalls the run.
 */
async function runShellStepCapped({ ctx, run, n, stepDir, command }) {
  const { phase } = ctx
  // Whole seconds, so a filesystem that keeps coarse modification times still counts a transcript
  // written in the step's first second.
  const startedMs = Math.floor(Date.now() / 1000) * 1000
  const spentBefore = ceilingCost(run.cfgDir)
  let spentUsd = 0
  const outcome = await runShellStep({
    command,
    cwd: run.workDir,
    env: run.shellEnv,
    wallClockMs: phase.stepWallClockMinutes * 60_000,
    tickMs: SHELL_WATCHDOG_MS,
    stepDir,
    budgetExceeded: async () => {
      spentUsd = ceilingCost(run.cfgDir) - spentBefore
      return spentUsd >= phase.stepBudgetUsd
    }
  })
  spentUsd = ceilingCost(run.cfgDir) - spentBefore
  const classified = classifyShellStep({ outcome, stepNumber: n })
  const stop = classified.status === 'stalled' ? transcriptApiStop({ cfgDir: run.cfgDir, sinceMs: startedMs }) : null
  writeFileSync(join(stepDir, 'stderr.log'), outcome.stderrTail ?? '')
  writeFileSync(
    join(stepDir, 'shell.json'),
    JSON.stringify(
      {
        command,
        exitCode: outcome.exitCode,
        signal: outcome.signal ?? null,
        timedOut: outcome.timedOut,
        overBudget: outcome.overBudget,
        spawnError: outcome.spawnError,
        transcriptCostUsd: spentUsd,
        apiStop: stop ? { kind: stop.kind, file: relative(run.cfgDir, stop.file), text: stop.text.slice(0, 500) } : null
      },
      null,
      2
    ) + '\n'
  )
  if (stop) throw new PhaseStop(stop.kind, `${run.cell.task}/${run.armName}/${run.cell.rep} step ${n}`, stop.text)
  run.steps.push({
    index: n,
    kind: 'shell',
    permissionMode: phase.permissionMode,
    subtype: 'none',
    exitCode: outcome.exitCode,
    signal: outcome.signal ?? null,
    invocations: 1,
    transcriptCostUsd: spentUsd,
    turns: { status: 'n/a', reason: 'shell step: the turn cap does not apply' },
    envelope: { status: 'unobserved', reason: 'shell step: no single result envelope' },
    outcome: classified
  })
  return classified.status === 'ok' ? [] : [classified]
}

/**
 * Run one step and stamp its record (design D26): `wallMs` from the step's first spawn to its last
 * exit, by the driver's own clock, and `stage` when the arm names one. A step that threw leaves no
 * record, so nothing is stamped.
 */
async function timedStep({ run, step, n, call }) {
  const startedMs = Date.now()
  const outcomes = await call()
  const record = run.steps.find(entry => entry.index === n)
  if (record) {
    if (typeof step.stage === 'string') record.stage = step.stage
    record.wallMs = Date.now() - startedMs
  }
  return outcomes
}

/** Every step in order, stopping at the first that ends the run. Returns nothing; outcomes go on `run`. */
async function runSteps({ ctx, run }) {
  run.childEnv = runChildEnv({ ctx, run, kind: 'claude' })
  run.shellEnv = runChildEnv({ ctx, run, kind: 'shell' })
  run.stepsStartedMs = Date.now()
  // The step whose system/init the fired check reads (0 when the arm has no claude step).
  run.firstClaudeStep = run.arm.steps.findIndex(step => step.kind === 'claude') + 1
  for (const [i, step] of run.arm.steps.entries()) {
    const n = i + 1
    const stepDir = join(run.runDir, 'steps', String(n))
    mkdirSync(stepDir, { recursive: true })
    let outcomes
    try {
      const stall = await resolveTokens({ run, step })
      if (stall) {
        run.outcomes.push({ status: 'stalled', reason: stall })
        return
      }
      if (step.kind === 'shell') {
        const command = String(step.command).replace(/(?<!\$)\{([A-Za-z][A-Za-z0-9]*)\}/g, (_, key) => {
          if (!Object.hasOwn(run.vars, key)) throw new Error(`template token {${key}} has no value`)
          return shellWord(run.vars[key])
        })
        outcomes = await timedStep({ run, step, n, call: () => runShellStepCapped({ ctx, run, n, stepDir, command }) })
      } else {
        const prompt = substitute(step.prompt, run.vars)
        outcomes = await timedStep({ run, step, n, call: () => runClaudeStepWithRules({ ctx, run, step, n, stepDir, prompt }) })
      }
    } catch (error) {
      if (error instanceof PhaseStop) throw error
      run.outcomes.push({ status: 'harness_failure', reason: `spawn: the driver could not run step ${n}: ${error.message}` })
      return
    }
    if (outcomes.length) {
      run.outcomes.push(...outcomes)
      return
    }
  }
}

/** Run one cell up to the end of its steps. Every exit path leaves a closed-list outcome on `run`. */
async function executeRun({ ctx, cell, stamp }) {
  const { root } = ctx
  const armEntry = ctx.arms[cell.arm]
  const loaded = ctx.tasks[cell.task]
  const run = {
    cell,
    stamp,
    armName: cell.arm,
    arm: armEntry.arm,
    armDir: armEntry.dir,
    recipeHash: armEntry.hash,
    // Set here, so a run that ends anywhere in its setup still records it (D23).
    livingSpecs: ctx.livingSpecs[cell.arm][cell.task],
    loaded,
    startedAt: new Date().toISOString(),
    startedMs: Date.now(),
    runDir: allocateRunDir({ runsDir: join(root, 'runs'), stamp, task: cell.task, arm: cell.arm, rep: cell.rep }),
    outcomes: [],
    steps: [],
    resumes: [],
    gateQuestions: [],
    lastQuestion: null,
    envelopeSteps: [],
    lastSessionId: null,
    pinsChecked: false,
    firstStepEvents: null,
    vars: null
  }
  live.run = run
  writeStarted(run.runDir, { phase: ctx.phase.id, task: cell.task, arm: cell.arm, rep: cell.rep, startedAt: run.startedAt })
  // `{brief}` is the owner's brief followed by the contract. The hidden tests import the module paths
  // and export names the contract fixes, so an arm that never saw it would fail them on naming alone.
  const taskText = file => readFileSync(join(root, 'tasks', cell.task, file), 'utf8').trim()
  run.vars = { brief: `${taskText('brief.md')}\n\n${taskText('contract.md')}`, task: cell.task, cfg: null }
  if (await prepareRun({ ctx, run })) await runSteps({ ctx, run })
  run.endedMs = Date.now()
  run.stepStatus = resolveStatus(run.outcomes)
  return run
}

// --- the matrix ---------------------------------------------------------------------------------------

/** Run one cell to its ledger row. Returns the run's spend for the phase ceiling. */
async function runCell({ ctx, cell, stamp, log }) {
  const run = await executeRun({ ctx, cell, stamp })
  return finishRun({ ctx, run, log })
}

// --- end of run: capture --------------------------------------------------------------------------------

export const END_OF_RUN_SUBJECT = 'eval: end of run'

const nonEmptyLines = text => String(text ?? '').split('\n').map(line => line.trim()).filter(Boolean)

/** Every commit of every ref, newest first, as `{ sha, subject }`. */
function commitList(dir) {
  return nonEmptyLines(git(dir, ['log', '--all', '--topo-order', '--format=%H%x09%s'])).map(line => {
    const [sha, ...subject] = line.split('\t')
    return { sha, subject: subject.join('\t') }
  })
}

/** The worktree paths `git worktree list --porcelain` reports, the work directory first. */
function worktreePaths(dir) {
  return nonEmptyLines(git(dir, ['worktree', 'list', '--porcelain'])).filter(line => line.startsWith('worktree ')).map(line => line.slice('worktree '.length))
}

/**
 * The end-of-run capture (spec: run-driver "End-of-run capture"), in order: the `eval: end of run`
 * commit of a dirty tree, diff.patch, run.bundle, meta.json, the workflow evidence and the
 * transcripts. The cleanup that follows is the caller's. A step that fails is recorded on
 * `capture.problems`; the later steps still run where they can.
 */
function captureRun({ ctx, run }) {
  const capture = { problems: [], endOfRunCommit: false, armCommits: null, meta: null, evidence: null }
  const attempt = (what, fn) => {
    try {
      return fn()
    } catch (error) {
      capture.problems.push(`${what}: ${error.message}`)
      return undefined
    }
  }
  const dir = run.workDir
  const { target } = run.loaded

  // 1. A dirty tree is committed by the driver, which records that the arm left it uncommitted.
  //    The dependency copy never counts as dirt and never enters the commit.
  attempt('end-of-run commit', () => {
    capture.armCommits = Number(git(dir, ['rev-list', '--count', `${run.gradingBase}..HEAD`]))
    if (git(dir, ['status', '--porcelain=v1', '--untracked-files=all', ...withoutDeps(target)]) !== '') {
      commitTree({ dir, target, subject: END_OF_RUN_SUBJECT })
      capture.endOfRunCommit = true
    }
  })
  const head = attempt('HEAD', () => git(dir, ['rev-parse', 'HEAD']))

  // 2. The graded diff.
  attempt('diff.patch', () => writeFileSync(join(run.runDir, 'diff.patch'), git(dir, ['diff', '--no-color', `${run.gradingBase}..HEAD`], { trim: false })))

  // 3. Every ref, with the baseline commit as the only prerequisite.
  const bundled = attempt('run.bundle', () => writeBundle({ dir, baseline: run.baseline, out: join(run.runDir, 'run.bundle') }))

  // 4. meta.json, the single record of the grading base (design "Shared values").
  if (head && bundled) {
    attempt('meta.json', () => {
      const meta = {
        phase: ctx.phase.id,
        task: run.cell.task,
        arm: run.armName,
        rep: run.cell.rep,
        baseline: run.baseline,
        gradingBase: run.gradingBase,
        head,
        branch: git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']),
        commits: commitList(dir),
        remotes: nonEmptyLines(git(dir, ['remote'])),
        worktrees: worktreePaths(dir),
        endOfRunCommit: capture.endOfRunCommit,
        armCommits: capture.armCommits,
        // The arm's `commits` declaration as it was when this run was made (design D9), so a later
        // recipe edit never changes how the run grades. `null`: the recipe did not say.
        askedToCommit: typeof run.arm.commits === 'boolean' ? run.arm.commits : null,
        // Which version of the graders' rules the run is graded by (lib/conditions.mjs), so a regrade never changes it.
        graderRules: graderRulesOf(ctx.phase),
        // The directories this run started without, which a rebuild of its baseline removes again.
        livingSpecs: run.livingSpecs
      }
      writeFileSync(join(run.runDir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n')
      capture.meta = meta
    })
  } else {
    capture.problems.push('meta.json: not written, because HEAD or run.bundle is missing; the run cannot be rebuilt or graded')
  }

  // 5. The arm's workflow evidence, before anything is deleted.
  attempt('workflow evidence', () => {
    const evidence = (run.arm.evidence ?? []).map(glob => glob.replaceAll('{task}', run.cell.task))
    const taskList = typeof run.arm.taskList === 'string' ? run.arm.taskList.replaceAll('{task}', run.cell.task) : undefined
    capture.evidence = workflowComplete({ evidence, taskList, workDir: dir, cfgDir: run.cfgDir, baseTree: run.baseTree })
    writeFileSync(join(run.runDir, 'evidence.json'), JSON.stringify(capture.evidence, null, 2) + '\n')
  })

  // 6. Every transcript out of the config directory, and the recompute while it still exists.
  attempt('transcripts', () => {
    const from = join(run.cfgDir, 'projects')
    const to = join(run.runDir, 'transcripts')
    mkdirSync(to, { recursive: true })
    if (existsSync(from)) cpSync(from, to, { recursive: true, filter: src => statSync(src).isDirectory() || src.endsWith('.jsonl') })
  })
  capture.recompute = attempt('transcript recompute', () => recomputeTranscripts(run.cfgDir, { prices: MODEL_PRICES })) ?? null

  // 7. steps/<i>/stream.jsonl and result.json were written as each step ran.
  return capture
}

/** Delete the work directory, the arm's clone and the config directory. */
function cleanupRun(run) {
  for (const dir of [run.workDir, run.cloneDir, run.cfgDir].filter(Boolean)) rmSync(dir, { recursive: true, force: true })
  live.dirs = []
}

// --- after the run: audits, grading, the row -------------------------------------------------------------

function jsonlFiles(dir) {
  const out = []
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...jsonlFiles(path))
    else if (entry.name.endsWith('.jsonl')) out.push(path)
  }
  return out
}

/** Every step's stream events, and every transcript's, from the run directory. */
function runEvents(runDir) {
  const read = files => files.flatMap(file => parseStream(readFileSync(file, 'utf8')))
  const streams = read(jsonlFiles(join(runDir, 'steps')))
  const transcripts = read(jsonlFiles(join(runDir, 'transcripts')))
  return { streams, transcripts }
}

const TOKEN_KEYS = ['input', 'output', 'cacheRead', 'cacheCreation5m', 'cacheCreation1h']

/** The run's scored cost and tokens from the transcript recompute (D27), each with its reason. */
function costFigures({ recompute }) {
  if (!recompute || recompute.scoredUsd === undefined) {
    const reason = 'the transcript recompute could not run'
    return { cost: { usd: null, status: 'unobserved', reason, perModel: {} }, tokens: { status: 'unobserved', reason } }
  }
  const tokens = Object.fromEntries(TOKEN_KEYS.map(key => [key, 0]))
  for (const entry of Object.values(recompute.perModel)) for (const key of TOKEN_KEYS) tokens[key] += entry.tokens[key]
  const perModel = Object.fromEntries(
    Object.entries(recompute.perModel).map(([model, entry]) => [model, { usd: entry.usd, status: entry.status, ...(entry.reason ? { reason: entry.reason } : {}) }])
  )
  if (recompute.messages === 0) {
    return { cost: { usd: null, status: 'unobserved', reason: recompute.reason, perModel }, tokens: { status: 'unobserved', reason: recompute.reason } }
  }
  const tokenFigure = { ...tokens, status: 'observed', reason: `transcript recompute over ${recompute.files} file(s), ${recompute.messages} message(s), deduplicated by message.id` }
  if (recompute.unobserved.length) {
    const names = recompute.unobserved.map(u => `${u.model} (${u.reason})`).join('; ')
    return { cost: { usd: null, status: 'unobserved', reason: `not every model could be priced: ${names}`, pricedUsd: recompute.scoredUsd, perModel }, tokens: tokenFigure }
  }
  return { cost: { usd: recompute.scoredUsd, status: 'observed', reason: `list price (${MODEL_PRICES.id}) of the transcript recompute`, perModel }, tokens: tokenFigure }
}

/** Models the run used: the transcript recompute's, and each step's result-envelope modelUsage. */
function modelUsageOf({ recompute, runDir, steps }) {
  const usage = {}
  for (const [model, entry] of Object.entries(recompute?.perModel ?? {})) usage[model] = { transcriptTokens: entry.tokens }
  for (const step of steps) {
    if (step.kind !== 'claude') continue
    const file = join(runDir, 'steps', String(step.index), 'result.json')
    if (!existsSync(file)) continue
    const result = JSON.parse(readFileSync(file, 'utf8'))
    for (const [model, entry] of Object.entries(result.modelUsage ?? {})) usage[model] = { ...(usage[model] ?? {}), envelope: entry }
  }
  return Object.keys(usage).length ? { modelUsage: usage, reason: null } : { modelUsage: null, reason: 'no transcript or result envelope named a model' }
}

const QUALITY_CRITERIA = ['change-complexity', 'change-duplication']

/**
 * The `quality` field of a row: one entry for each per-change criterion, its values when the grader
 * took them, else `{ status: 'unobserved', reason }`. A run no grader ran for gets both entries
 * unobserved with the reason of `grading`, so a row without the field means one written before it.
 */
function qualityField(byId, grading) {
  const notGraded = grading?.reason ?? 'no grader ran for this run'
  return Object.fromEntries(
    QUALITY_CRITERIA.map(id => {
      const found = byId[id]
      if (found && found.status !== 'unobserved') {
        const { id: _id, detail: _detail, ...values } = found
        return [id, values]
      }
      const reason = found ? found.detail || `${id} was unobserved` : grading?.status === 'graded' ? `the grader recorded no ${id}` : notGraded
      return [id, { status: 'unobserved', reason }]
    })
  )
}

/** The end of a run's last message kept on its row: what an owner would read last, cut from the front. */
export const LAST_MESSAGE_CHARS = 8_000

/**
 * What the run said last: the reply of its last step, or what a `shell` step printed. `finalResult`
 * keeps the last `claude` step's reply, which for an arm that ends in a `shell` step was written
 * before any code. Null when no step ran or the file is gone.
 */
export function lastMessageOf({ runDir, steps }) {
  const step = steps.at(-1)
  if (!step) return null
  const file = join(runDir, 'steps', String(step.index), step.kind === 'shell' ? 'stream.jsonl' : 'result.json')
  if (!existsSync(file)) return null
  const raw = readFileSync(file, 'utf8')
  const text = step.kind === 'shell' ? raw : JSON.parse(raw).result
  if (typeof text !== 'string' || text.trim() === '') return null
  return { step: step.index, kind: step.kind, text: text.slice(-LAST_MESSAGE_CHARS), cut: text.length > LAST_MESSAGE_CHARS }
}

/** The ledger's per-run grade fields, read from the graders' criteria; `grading` says why none ran. */
export function gradeFields(criteria, grading = null) {
  const byId = Object.fromEntries(criteria.map(c => [c.id, c]))
  const hiddenCriterion = byId['hidden-fail-to-pass']
  const hidden =
    hiddenCriterion && typeof hiddenCriterion.total === 'number'
      ? {
          passed: hiddenCriterion.passed,
          total: hiddenCriterion.total,
          pass: hiddenCriterion.status === 'pass',
          status: hiddenCriterion.status,
          reason: hiddenCriterion.detail,
          // only a task that declares behaviours has them, so every other row is as it was
          ...(hiddenCriterion.behaviours ? { behaviours: hiddenCriterion.behaviours } : {})
        }
      : { status: hiddenCriterion?.status ?? 'unobserved', reason: hiddenCriterion?.detail ?? 'the hidden grader recorded nothing' }
  const scope = byId.scope
  const outOfScopeLines = typeof scope?.outOfScopeAdded === 'number' ? scope.outOfScopeAdded + scope.outOfScopeRemoved : null
  const artifactBytes = typeof byId.artifacts?.bytes === 'number' ? byId.artifacts.bytes : null
  const statics = ['duplication', 'unused-exports', 'complexity']
    .map(id => byId[id])
    .filter(c => c && c.status === 'pass' && typeof c.delta === 'number')
    .map(c => ({ id: c.id, tool: c.tool, version: c.version, base: c.base, head: c.head, delta: c.delta }))
  const scopeClasses = scope?.scopeClasses ?? null
  const own = byId['own-suite']
  // Only a run graded by rules 2 ran its suite more than once, so every other row is as it was.
  const ownSuite = typeof own?.runs === 'number' ? { ownSuite: { runs: own.runs, redRuns: own.redRuns, failingTests: own.failingTests } } : {}
  return { hidden, ...ownSuite, outOfScopeLines, ...(scopeClasses ? { scopeClasses } : {}), artifactBytes, static: statics, quality: qualityField(byId, grading) }
}

/**
 * Everything after the steps (task 3.5): the capture and cleanup, then the fired check, leakage
 * and autonomy, grading, the ledger row. Returns the run's spend for the ceiling check.
 */
async function finishRun({ ctx, run, log }) {
  const { phase, root } = ctx
  const cellName = `${run.cell.task}/${run.armName}/${run.cell.rep}`
  let capture = null
  try {
    if (run.workDir && run.gradingBase) capture = captureRun({ ctx, run })
  } finally {
    cleanupRun(run)
  }

  // Proof the arm fired, from the first claude step's system/init and its first assistant turns.
  let fired = { status: 'n/a', reason: 'no claude step ran' }
  if (run.firstStepEvents) {
    try {
      fired = checkFired({ events: run.firstStepEvents, arm: run.arm, builtinSkills: ctx.builtinSkills })
    } catch (error) {
      fired = { status: 'harness_failure', reason: `fired: the check could not run: ${error.message}` }
    }
  }

  // Leakage and autonomy over every tool call of every stream and transcript.
  const { streams, transcripts } = runEvents(run.runDir)
  const events = [...streams, ...transcripts]
  let leakage
  try {
    leakage = auditLeakage({
      events,
      protectedRoots: ctx.protectedRoots,
      workDir: run.workDir ?? run.runDir,
      cloneDir: run.cloneDir,
      cfgDir: run.cfgDir,
      commits: capture?.meta ? capture.meta.commits.map(c => c.sha) : undefined
    })
  } catch (error) {
    leakage = { status: 'contaminated', reason: `leakage: the audit could not run, so the run is not vouched for: ${error.message}`, calls: [], outside_reads: [] }
  }
  const autonomy = capture?.meta
    ? auditAutonomy({ meta: capture.meta, events, workDir: run.workDir })
    : { id: 'autonomy', status: 'unobserved', met: false, detail: 'meta.json was not written' }
  writeFileSync(join(run.runDir, 'audit.json'), JSON.stringify({ fired, leakage, autonomy }, null, 2) + '\n')

  const outcomes = [...run.outcomes]
  if (fired.status === 'harness_failure') outcomes.push({ status: fired.status, reason: fired.reason })
  if (leakage.status === 'contaminated') outcomes.push({ status: leakage.status, reason: leakage.reason })
  const { status, reason } = resolveStatus(outcomes)

  // Grading: every run with a stored capture is graded, a capped or stalled one included.
  let criteria = []
  let grading
  if (capture?.meta) {
    try {
      const graded = gradeStoredRun({ root, runDir: run.runDir, task: run.cell.task, workRoot: phase.workRoot, loaded: run.loaded, parentEnv: ctx.env })
      criteria = graded.criteria
      grading = { status: 'graded', reason: null, tally: graded.tally }
    } catch (error) {
      grading = { status: 'unobserved', reason: `the run could not be graded: ${error.message}` }
    }
  } else {
    grading = { status: 'unobserved', reason: run.gradingBase ? 'the capture did not write meta.json' : 'the run ended before its scaffold commit, so it has no grading base' }
  }

  // Cost: the transcript recompute is scored; the envelope figure is the cross-check (D27).
  const recompute = capture?.recompute ?? null
  const { cost, tokens } = costFigures({ recompute })
  const envelope = envelopeFigure(run.envelopeSteps)
  const costGap = reconcileCost({ recomputeUsd: cost.usd, envelopeUsd: envelope.usd })
  let ceilingSpendUsd = recompute?.ceilingUsd ?? null
  let ceilingSpendReason = 'transcript recompute, unpriced models at the price table’s highest rates'
  if (ceilingSpendUsd === null) {
    ceilingSpendUsd = envelope.usd ?? 0
    ceilingSpendReason = envelope.usd === null ? 'no transcript and no envelope cost was recorded' : 'no transcripts were found, so the envelope figure stands in'
  }
  const { modelUsage, reason: modelUsageReason } = modelUsageOf({ recompute, runDir: run.runDir, steps: run.steps })
  const tally = tallyStream(streams)
  const lastClaude = [...run.steps].reverse().find(step => step.kind === 'claude')
  const lastResultFile = lastClaude ? join(run.runDir, 'steps', String(lastClaude.index), 'result.json') : null
  const finalResult = lastResultFile && existsSync(lastResultFile) ? JSON.parse(readFileSync(lastResultFile, 'utf8')).result ?? null : null

  const criteriaMap = Object.fromEntries(criteria.map(c => [c.id, c.status]))
  if (capture?.evidence) criteriaMap['workflow-complete'] = capture.evidence.status
  criteriaMap.autonomy = autonomy.status
  const stepsRan = run.steps.length > 0

  const row = {
    schema: 'chronometer.run/1',
    phase: phase.id,
    task: run.cell.task,
    arm: run.armName,
    rep: run.cell.rep,
    runId: `${run.cell.task}-${run.armName}-${run.cell.rep}`,
    stamp: run.stamp,
    runDir: relative(root, run.runDir),
    status,
    reason,
    recipeHash: run.recipeHash,
    model: phase.model,
    effort: phase.effort ?? null,
    cli: phase.cli,
    permissionMode: phase.permissionMode,
    ...conditionFields({ phase, target: run.loaded.target }),
    graderRules: graderRulesOf(phase),
    livingSpecs: run.livingSpecs,
    baseline: run.baseline ?? null,
    gradingBase: run.gradingBase ?? null,
    head: capture?.meta?.head ?? null,
    branch: capture?.meta?.branch ?? null,
    startedAt: run.startedAt,
    wallMs: stepsRan ? run.endedMs - run.stepsStartedMs : null,
    wall: stepsRan
      ? { status: 'observed', reason: 'driver clock from the first step spawn to the end of the last step' }
      : { status: 'unobserved', reason: 'no step ran' },
    setup: run.setup ?? null,
    steps: run.steps,
    gateHits: run.resumes.filter(r => r.rule === 'gate').length,
    repeats: run.resumes.filter(r => r.rule === 'repeat').length,
    gateQuestions: run.gateQuestions,
    lastQuestion: run.lastQuestion,
    finalResult,
    lastMessage: lastMessageOf({ runDir: run.runDir, steps: run.steps }),
    cost,
    tokens,
    envelope,
    costGap,
    ceilingSpendUsd,
    ceilingSpendReason,
    modelUsage,
    modelUsageReason,
    toolCalls: tally.tools,
    subagents: tally.subagents,
    subagentsBasis: SUBAGENTS_BASIS,
    permissionDenials: run.steps.reduce((sum, step) => sum + (step.permissionDenials ?? 0), 0),
    permissionDeniedEvents: tally.permissionDenied,
    apiRetries: tally.apiRetry,
    fired,
    leakage: { status: leakage.status, reason: leakage.reason, calls: leakage.calls, gitCheck: leakage.gitCheck ?? null },
    outside_reads: leakage.outside_reads,
    endOfRunCommit: capture?.endOfRunCommit ?? null,
    armCommits: capture?.armCommits ?? null,
    capture: capture ? { problems: capture.problems } : { problems: ['nothing was captured: the run ended before its scaffold commit'] },
    grading,
    criteria: criteriaMap,
    ...gradeFields(criteria, grading)
  }
  // Grading runs its commands in this process's own group, so a signal of the terminal ends them and
  // they read as failed, and its handler cannot run while grading holds the thread. It runs here: a
  // run that was interrupted while it was graded gets no row, and is made again.
  await new Promise(resume => setTimeout(resume, SIGNAL_GRACE_MS))
  appendRow(ctx.ledgerFile, row)
  live.run = null
  log(`${cellName}: ${status}${reason ? ` (${reason})` : ''}; ${cost.usd === null ? 'cost unobserved' : `$${cost.usd.toFixed(2)}`}`)
  return { spendUsd: ceilingSpendUsd, status, reason }
}

/** results/<phase>.partial.json when the ceiling stopped the phase; removed once every cell has a row. */
function recordPartial({ ctx, matrix }) {
  const file = join(dirname(ctx.ledgerFile), `${ctx.phase.id}.partial.json`)
  const completed = readRows(ctx.ledgerFile).filter(row => row.phase === ctx.phase.id).length
  if (matrix.partial) {
    const marker = { phase: ctx.phase.id, completed, planned: ctx.cells.length, spentUsd: matrix.spentUsd, ceilingUsd: ctx.phase.ceilingUsd, at: new Date().toISOString() }
    writeFileSync(file, JSON.stringify(marker, null, 2) + '\n')
  } else if (completed >= ctx.cells.length) {
    rmSync(file, { force: true })
  }
}

/** Run the command line. Returns the exit code; never calls process.exit. */
export async function main(argv, { env = process.env, log = console.log } = {}) {
  const root = harnessRoot(env)
  let context
  try {
    context = await preflight({ root, phasePath: phasePathOf(root, argv[0]), env, log })
  } catch (error) {
    log(error.message)
    return 1
  }
  const { phase } = context
  if (context.pending.length === 0) {
    log(`phase ${phase.id}: every cell has a row; nothing to run`)
    return 0
  }
  installInterruptHandlers(log)
  const ctx = { ...context, protectedRoots: runProtectedRoots({ root, env }) }
  const stamp = runStamp()
  let matrix
  let open = context.pending.length
  let failedInARow = 0
  try {
    matrix = await executeMatrix({
      cells: context.pending,
      ceilingUsd: phase.ceilingUsd,
      spentUsd: context.spentUsd,
      runCell: async cell => {
        const outcome = await runCell({ ctx, cell, stamp, log })
        open -= 1
        failedInARow = outcome.status === 'harness_failure' ? failedInARow + 1 : 0
        if (failedInARow >= HARNESS_FAILURES_IN_A_ROW && open > 0) throw new RepeatedFailureStop(outcome.reason)
        return outcome
      }
    })
  } catch (error) {
    if (error instanceof RepeatedFailureStop) {
      log(`stopping: the last ${HARNESS_FAILURES_IN_A_ROW} runs ended as harness_failure, the last one with "${error.message}". Both have a row and are not made again. ${open} cell${open === 1 ? ' is' : 's are'} still open: find out what failed, put it right and start the same command again`)
      return 1
    }
    if (!(error instanceof PhaseStop)) throw error
    const { code, advice } = afterPhaseStop({ kind: error.kind, phase })
    log(error.message)
    log(advice)
    killChildGroups()
    recordAbandoned(error.message)
    for (const dir of live.dirs) rmSync(dir, { recursive: true, force: true })
    live.dirs = []
    return code
  }
  recordPartial({ ctx, matrix })
  log(`phase ${phase.id}: ${matrix.header}; $${matrix.spentUsd.toFixed(2)} of the $${phase.ceilingUsd} ceiling spent`)
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    code => {
      process.exitCode = code
    },
    error => {
      console.error(error.stack ?? error.message)
      process.exitCode = 1
    }
  )
}

#!/usr/bin/env node
// Run a whole comparison and its control on a disposable runner (spec: comparison-run).
//
//   node bin/compare.mjs <phase id | phase.json> [--yes] [--dry-run]
//
// The phase must name a `control`. The order:
//   1. print the runs and the ceiling of both phases and the caps of the probes, and ask for a yes;
//   2. the doctor's readiness check of the phase with its network rows, made in this process. When a row
//      other than the two of the probes fails, bin/setup.mjs runs once and the check is made again. When
//      only rows of the probes fail, the probes without a passing verdict run, each under its cap, and
//      the check is made again;
//   3. the control: bin/run.mjs, bin/mutation.mjs, bin/report.mjs;
//   4. the gate, which reads the control's rows (lib/compare.mjs gateOf);
//   5. the comparison: bin/run.mjs, bin/mutation.mjs, bin/report.mjs, bin/summary.mjs.
//
// Each step is the command an operator would type, run as a child with this terminal and this
// environment. The first one that fails ends the command. Run again, it makes the same steps: the driver
// skips every cell that has a row, bin/mutation.mjs every run that has a record, and the reports are
// written again. It never calls a model itself, writes no ledger row and keeps no state file. --dry-run
// prints the commands and starts nothing.
//
// An interrupt, a termination or a terminal that goes away (SIGINT, SIGTERM, SIGHUP) is passed on to the
// child, and nothing further is started. A terminal sends its signal to the child as well; the driver,
// the probes and the planted faults take it twice, and each of them ends the step it started with that
// step's whole process group, so nothing is left spending.
//
// It refuses to start while another harness command of this user is running, a second start of itself
// among them: two drivers would pay for the same runs. It refuses a phase whose tasks have no folder,
// and a CHRONOMETER_ROOT that is not this repository, because bin/report.mjs reads this repository
// whatever that variable says.
//
// Exit codes: 0 done; 1 a step failed, the runner is not ready or the comparison ended with runs
// missing; 2 a phase it refuses, a usage error or
// no `yes`; 3 the control does not let the comparison start; 75 there is no connection, or the driver met a
// usage limit, a server error of the API, no connection to it or a setup that failed before any step. After an interrupt it is the child's own. 0 says that every run
// has a row, not that every run is scored: the runs that are not are named before it.
//
// Importing this module runs nothing.

import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { constants } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { recipeHash } from '../lib/catalog.mjs'
import { EXIT, gateOf, gateText, missingRuns, planText, probeStepOf, setupStepOf, stepsOf, unscoredText } from '../lib/compare.mjs'
import { STATUS } from '../lib/criterion.mjs'
import { harnessRoot, REPO_ROOT } from '../lib/grade-run.mjs'
import { readRows } from '../lib/ledger.mjs'
import { assertValidPhase, controlProblems, interleave, normalizePhase, phasePathOf, phaseRefOf } from '../lib/phase.mjs'
import { BUILTIN_SKILLS } from '../lib/probe-ids.mjs'
import { createPrompter } from '../lib/prompt.mjs'
import { realish } from '../lib/scratch.mjs'
import { otherCommands } from './clean.mjs'
import { collect, countRows, formatRow, loadCatalog } from './doctor.mjs'
import { checkBuiltinSkills, probeGate } from './probe.mjs'
import { shellWord, USAGE_LIMIT_EXIT } from './run.mjs'

const USAGE = 'usage: node bin/compare.mjs <phase id | phase.json> [--yes] [--dry-run]'

const PROBES_ROW = 'phase.probes'
const BUILTIN_SKILLS_ROW = 'phase.builtin-skills'
const PROBE_ROWS = Object.freeze([PROBES_ROW, BUILTIN_SKILLS_ROW])

function parseArgs(argv) {
  const options = { phase: null, yes: false, dryRun: false, help: false }
  for (const arg of argv) {
    if (arg === '--yes') options.yes = true
    else if (arg === '--dry-run') options.dryRun = true
    else if (arg === '--help' || arg === '-h') options.help = true
    else if (arg.startsWith('-')) throw new Error(`unknown option ${arg}`)
    else if (options.phase === null) options.phase = arg
    else throw new Error(`only one phase may be given (got ${options.phase} and ${arg})`)
  }
  if (options.phase === null && !options.help) throw new Error('a phase is needed')
  return options
}

function readPhase(path) {
  try {
    return normalizePhase(JSON.parse(readFileSync(path, 'utf8')))
  } catch (error) {
    throw new Error(`cannot use the phase file ${path}: ${error.message}`)
  }
}

/** The phase and its control, both valid, the control's file found where the driver and the report find it. */
function loadComparison({ root, arg }) {
  const path = phasePathOf(root, arg)
  const phase = readPhase(path)
  if (phase.control === undefined) throw new Error(`phase ${phase.id} names no control; this command runs a phase that names one with the key "control"`)
  assertValidPhase(phase)
  const beside = join(dirname(path), `${phase.control}.json`)
  const controlPath = existsSync(beside) ? beside : join(root, 'phases', `${phase.control}.json`)
  const control = readPhase(controlPath)
  assertValidPhase(control)
  const problems = controlProblems(phase, control)
  if (problems.length > 0) throw new Error(`phase ${phase.id} is refused:\n  - ${problems.join('\n  - ')}`)
  // The doctor only notes a task that is not in the catalog, and the driver refuses it after the probes are paid for.
  const absent = phase.tasks.filter(task => !existsSync(join(root, 'tasks', task, 'task.json')))
  if (absent.length > 0) throw new Error(`phase ${phase.id} is refused: ${absent.map(task => `tasks/${task}/`).join(' and ')} ${absent.length === 1 ? 'is' : 'are'} not in the catalog of ${root}`)
  return { phase, control, phaseRef: phaseRefOf({ root, path, phase }), controlRef: phaseRefOf({ root, path: controlPath, phase: control }) }
}

/**
 * The probes the phase's arms declare that the driver's gate refuses, each once. The gate names every
 * refusal in one text, so it is asked about one arm and one probe at a time.
 */
async function refusedProbes({ root, phase, phaseRef }) {
  const { arms } = loadCatalog(root)
  const refused = new Set()
  for (const name of phase.arms) {
    const declared = arms[name]?.arm?.probes
    if (!Array.isArray(declared) || declared.length === 0) continue
    let recipe
    try {
      recipe = await recipeHash(join(root, 'arms', name))
    } catch {
      // as in the doctor: the gate then refuses a verdict that records a recipe
    }
    for (const id of declared) {
      try {
        probeGate({ probesDir: join(root, 'probes'), phase: phase.id, config: phase, phaseRef, arms: [{ name, probes: [id], recipe }] })
      } catch {
        refused.add(id)
      }
    }
  }
  return [...refused]
}

function builtinSkillsRefused({ root, phase }) {
  try {
    checkBuiltinSkills({ file: join(root, 'probes', `${BUILTIN_SKILLS}.json`), cli: phase.cli })
    return false
  } catch {
    return true
  }
}

const readReadiness = ({ phaseRef, env }) => collect({ phaseArg: phaseRef, network: true, env })

async function askAtTerminal(question) {
  const prompter = createPrompter({ input: process.stdin, output: process.stdout })
  try {
    return await prompter.ask(question)
  } finally {
    prompter.close()
  }
}

/** What ends the command. Each is passed on to the child, which stops what it started. */
const STOP_SIGNALS = Object.freeze(['SIGINT', 'SIGTERM', 'SIGHUP'])

/**
 * Start one child with this process's terminal and wait for it. `signal` is the interrupt that arrived
 * meanwhile, or null; after one, `code` is never 0, because the comparison is then not done.
 *
 * @returns {Promise<{ code: number, signal: string|null }>}
 */
export function startStep(argv, { env, spawn: spawnChild = spawn, signals = process }) {
  return new Promise((resolveStep, reject) => {
    const child = spawnChild(process.execPath, argv, { stdio: 'inherit', env })
    let interrupt = null
    const handlers = Object.fromEntries(
      STOP_SIGNALS.map(name => [
        name,
        () => {
          // Always passed on: a signal sent to this process alone must stop the child too. At a
          // terminal the child then gets it twice, which the driver, the probes and the planted
          // faults allow for.
          interrupt ??= name
          child.kill(name)
        }
      ])
    )
    for (const [name, handler] of Object.entries(handlers)) signals.on(name, handler)
    const settle = finish => {
      for (const [name, handler] of Object.entries(handlers)) signals.removeListener(name, handler)
      finish()
    }
    const codeOf = signal => 128 + (constants.signals[signal] ?? 0)
    child.on('error', error => settle(() => reject(error)))
    child.on('exit', (code, signal) => settle(() => resolveStep({ code: code === null ? codeOf(signal) : code === 0 && interrupt ? codeOf(interrupt) : code, signal: interrupt })))
  })
}

const commandOf = step => ['node', step.script, ...step.args].map(shellWord).join(' ')

/**
 * Run the command line. Resolves to the exit code; never calls process.exit.
 * Every effect is injectable for tests: `spawnStep(argv, { env })` as `startStep`, `readiness({ phaseRef,
 * env })` as the doctor's `collect`, `ask(question)` and `isTTY`.
 */
export async function main(argv, { env = process.env, log = console.log, warn = console.error, spawnStep = startStep, readiness = readReadiness, ask = askAtTerminal, isTTY = process.stdin.isTTY === true, reportRoot = REPO_ROOT, running = otherCommands } = {}) {
  let options
  try {
    options = parseArgs(argv)
  } catch (error) {
    warn(`${error.message}\n${USAGE}`)
    return EXIT.REFUSED
  }
  if (options.help) {
    log(USAGE)
    return EXIT.DONE
  }
  const root = harnessRoot(env)
  if (realish(root) !== realish(reportRoot)) {
    warn(`CHRONOMETER_ROOT names ${root}, and bin/report.mjs reads ${reportRoot} whatever it says: the runs would be paid for and their report would fail. Unset CHRONOMETER_ROOT, or start this command from the checkout it names. Nothing was started.`)
    return EXIT.REFUSED
  }
  let comparison
  try {
    comparison = loadComparison({ root, arg: options.phase })
  } catch (error) {
    warn(error.message)
    return EXIT.REFUSED
  }
  const { phase, control, phaseRef } = comparison
  const steps = stepsOf(comparison)
  const again = `node bin/compare.mjs ${shellWord(options.phase)}`
  // The built-in skills come first: a chain probe does not start without them.
  const probesNow = [...(builtinSkillsRefused({ root, phase }) ? [BUILTIN_SKILLS] : []), ...(await refusedProbes({ root, phase, phaseRef }))]
  log(planText({ phase, control, probes: probesNow }))

  if (options.dryRun) {
    const listed = part => steps.filter(step => step.part === part).map(step => `  ${commandOf(step)}`)
    log(
      [
        '',
        'The commands, in order. Nothing is started now.',
        `  (the readiness check of ${phase.id} with its network rows, made in this process)`,
        `  ${commandOf(setupStepOf(phaseRef))}   (only when a row other than the probes' fails)`,
        ...probesNow.map(id => `  ${commandOf(probeStepOf(id, phaseRef))}`),
        ...listed('control'),
        '  (the control is read; the comparison starts only when every arm of it passes)',
        ...listed('comparison')
      ].join('\n')
    )
    return EXIT.DONE
  }

  if (!options.yes) {
    if (!isTTY) {
      warn('There is no terminal to ask at. Pass --yes to agree to this plan. Nothing was started.')
      return EXIT.REFUSED
    }
    if ((await ask('Type yes to spend this:')).trim() !== 'yes') {
      warn('The answer was not "yes". Nothing was started.')
      return EXIT.REFUSED
    }
  }

  // Two drivers at once would pick the same runs and pay for both. This process and the ones it was
  // started from are not in the list: a shell or caffeinate holds this command's own line.
  const others = running()
  if (others === null) warn('Whether another harness command is running could not be told: the processes cannot be listed. Start this command once only.')
  else if (others.length > 0) {
    warn(`Another harness command is running: ${others[0].command} (${others[0].args}). Wait for it to end, then run the same command again: ${again}. Nothing was started.`)
    return EXIT.REFUSED
  }

  /** Run one child. Null when it did its work, else the exit code this command ends with. */
  const run = async step => {
    log(`\n> ${commandOf(step)}`)
    const { code, signal } = await spawnStep([join(REPO_ROOT, step.script), ...step.args], { env })
    if (signal) {
      warn(`${signal} during ${step.name}. Nothing further was started. To go on, run the same command again: ${again}`)
      return code
    }
    if (code === 0) return null
    warn(`${step.name} failed: ${commandOf(step)} exited ${code}. Nothing further was started.`)
    if (step.script === 'bin/run.mjs' && code === USAGE_LIMIT_EXIT) {
      warn(`This is a usage limit, a server error of the API, no connection to it, or an arm's setup that failed before it spent anything: the driver says which above. When it has passed, run the same command again: ${again}`)
      return USAGE_LIMIT_EXIT
    }
    warn(`When what it says is put right, run the same command again: ${again}`)
    return EXIT.STEP
  }
  const runAll = async list => {
    for (const step of list) {
      const stopped = await run(step)
      if (stopped !== null) return stopped
    }
    return null
  }

  /** The readiness check, printed as the doctor prints it. Returns the rows that fail. */
  const failingRows = async () => {
    log('')
    const { header, notes, rows } = await readiness({ phaseRef, env })
    for (const line of header) log(line)
    for (const note of notes) warn(note)
    log('')
    for (const entry of rows) log(formatRow(entry))
    const counts = countRows(rows)
    log('')
    log(`pass ${counts[STATUS.PASS]}, fail ${counts[STATUS.FAIL]}, unobserved ${counts[STATUS.UNOBSERVED]}, n/a ${counts[STATUS.NOT_APPLICABLE]}`)
    return rows.filter(entry => entry.status === STATUS.FAIL)
  }
  const notOfProbes = rows => rows.filter(entry => !PROBE_ROWS.includes(entry.id))
  const notReady = rows => {
    warn(`This runner is not ready for ${phase.id}, and no run was started. Failing rows:`)
    for (const entry of rows) warn(`  - ${entry.id}${entry.fix ? `: ${entry.fix}` : ''}`)
    warn(
      notOfProbes(rows).length > 0
        ? `Open a new login window, so that the login profile is in effect, set what the rows name, and run the same command again: ${again}`
        : `Read the verdict that the row names first: the same command runs that probe again: ${again}`
    )
    return EXIT.STEP
  }

  const ledgerRows = () => readRows(join(root, 'results', 'runs.jsonl'))
  // A control that can no longer pass is not paid for to its end: a run that has a row is never made again.
  const before = gateOf({ control, rows: ledgerRows() })
  if (before.arms.some(arm => !arm.couldPass)) {
    warn(`\n${gateText({ control, gate: before })}`)
    return EXIT.GATE
  }

  let failing = await failingRows()
  const noNetwork = notOfProbes(failing).length > 0 && notOfProbes(failing).every(entry => entry.id.startsWith('net.'))
  if (noNetwork) {
    // The setup cannot mend a connection. The code is that of a wait, so a loop that waits goes on.
    warn(`There is no connection to what the runs need, and nothing was started: ${notOfProbes(failing).map(entry => entry.id).join(', ')}. When it is back, run the same command again: ${again}. When it never was there, open it first.`)
    return USAGE_LIMIT_EXIT
  }
  if (notOfProbes(failing).length > 0) {
    const stopped = await run(setupStepOf(phaseRef))
    if (stopped !== null) return stopped
    failing = await failingRows()
    if (notOfProbes(failing).length > 0) return notReady(failing)
  }
  if (failing.length > 0) {
    const fails = id => failing.some(entry => entry.id === id)
    const probes = [...(fails(BUILTIN_SKILLS_ROW) ? [BUILTIN_SKILLS] : []), ...(fails(PROBES_ROW) ? await refusedProbes({ root, phase, phaseRef }) : [])]
    for (const id of probes) {
      const stopped = await run(probeStepOf(id, phaseRef))
      if (stopped !== null) return stopped
      // A probe exits 0 when it could be observed, also with the answer no. The readiness check cannot
      // pass then, so the probes after it are not paid for.
      const still = id === BUILTIN_SKILLS ? builtinSkillsRefused({ root, phase }) : (await refusedProbes({ root, phase, phaseRef })).includes(id)
      if (still) {
        warn(`The probe ${id} ran and its verdict does not pass. No further probe and no run was started. Read the verdict under probes/, put right what it names, and run the same command again: ${again}`)
        return EXIT.STEP
      }
    }
    failing = await failingRows()
    if (failing.length > 0) return notReady(failing)
  }

  const controlStopped = await runAll(steps.filter(step => step.part === 'control'))
  if (controlStopped !== null) return controlStopped

  const gate = gateOf({ control, rows: ledgerRows() })
  const said = `\n${gateText({ control, gate })}`
  if (!gate.ok) {
    warn(said)
    return EXIT.GATE
  }
  log(said)

  const comparisonStopped = await runAll(steps.filter(step => step.part === 'comparison'))
  if (comparisonStopped !== null) return comparisonStopped
  // The driver exits 0 at its ceiling too, and a comparison with runs missing is not done.
  const rows = ledgerRows()
  const missing = missingRuns({ phase, rows })
  if (missing > 0) {
    warn(`\n${missing} of the ${interleave(phase).length} planned runs of ${phase.id} ${missing === 1 ? 'has' : 'have'} no row: the comparison ended before every run was made. Its report is written and says that it is partial.`)
    return EXIT.STEP
  }
  log(`\n${unscoredText({ phases: [control, phase], rows })}`)
  return EXIT.DONE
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

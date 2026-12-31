#!/usr/bin/env node
// Say how much an arm's own tests would notice (spec: outcome-grading "Mutation score"). No model call.
//
//   node bin/mutation.mjs <phase id | phase.json | run-dir> [--max N, at most 40] [--force] [--work-root DIR]
//
// For each stored run it rebuilds the tree the arm left, plants small faults one at a time in the
// production lines the arm added, runs the arm's own tests on each and writes `<run-dir>/mutation.json`:
// how many faults they noticed, and the ones they missed. bin/report.mjs prints the figures. A run that
// has the file is left alone unless --force is given. The same code always gets the same faults. An
// interrupt ends the tests under way, removes the scratch trees and leaves the run without the file.
//
// A run gets at most 40 faults, or fewer with --max. In a phase that holds `"everyFaultSite": true` it
// gets one at every site, by the phase's name and by the run's directory alike, and --max is refused.
// There a run that was measured with a limit is measured again without --force.
//
// It executes code from the run, so it works only where CHRONOMETER_DISPOSABLE_RUNNER=1 (design D29).

import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { executionGate, readDiffText } from '../graders/common.mjs'
import { placeDeps } from '../lib/deps.mjs'
import { harnessRoot, loadTask, runDirOfRow, taskOfRunDir } from '../lib/grade-run.mjs'
import { readRows } from '../lib/ledger.mjs'
import { DEFAULT_MAX_FAULTS, killLiveCommands, measureRun } from '../lib/mutation-run.mjs'
import { protectedRoots } from '../lib/scratch.mjs'
import { createWorkDir, rebuildRun } from '../lib/workdir.mjs'

const USAGE = `usage: node bin/mutation.mjs <phase id | phase.json | run-dir> [--max N, at most ${DEFAULT_MAX_FAULTS}] [--force] [--work-root DIR]\n--max is refused for a phase that holds "everyFaultSite": true, and for a run of one`

/** Faults that run at once: a suite with its own workers gets the machine to itself. */
const treesFor = target => (target.install ? 1 : 4)

function parseArgs(argv) {
  const options = { max: null, force: false, workRoot: null }
  const positional = []
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--force') options.force = true
    else if (arg === '--max' || arg === '--work-root') {
      if (i + 1 >= argv.length) throw new Error(`${arg} needs a value`)
      options[arg === '--max' ? 'max' : 'workRoot'] = argv[(i += 1)]
    } else if (arg.startsWith('--')) throw new Error(`unknown option ${arg}`)
    else positional.push(arg)
  }
  if (options.max !== null) {
    options.max = Number(options.max)
    if (!Number.isInteger(options.max) || options.max < 1 || options.max > DEFAULT_MAX_FAULTS) {
      throw new Error(`--max must be a whole number from 1 to ${DEFAULT_MAX_FAULTS}, the most faults a run may get`)
    }
  }
  if (positional.length !== 1) throw new Error(USAGE)
  return { options, name: positional[0] }
}

const isRunDir = dir => existsSync(join(dir, 'meta.json'))

/** The file of a phase given by its id or by its path. */
const phaseFileOf = (root, name) => (name.endsWith('.json') ? resolve(name) : join(root, 'phases', `${name}.json`))

/**
 * Whether the phase asks for a fault at every site: the phase given, or the one that the `meta.json` of
 * the run directory given names. Without such a file the usual limit stands, and `missing` is the file
 * that a run directory led to in vain.
 */
function readLimit({ root, name }) {
  const dir = resolve(name)
  const ofRun = isRunDir(dir)
  let path = phaseFileOf(root, name)
  if (ofRun) {
    const { phase } = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'))
    if (typeof phase !== 'string') return { everySite: false, missing: null }
    path = join(root, 'phases', `${phase}.json`)
  }
  if (!existsSync(path)) return { everySite: false, missing: ofRun ? path : null }
  return { everySite: JSON.parse(readFileSync(path, 'utf8')).everyFaultSite === true, missing: null }
}

/** Why a stored record is no measurement at every site, or null when it is one. */
function limitedBy(file) {
  let max
  try {
    ;({ max } = JSON.parse(readFileSync(file, 'utf8')))
  } catch (error) {
    return `its record could not be read (${error.message})`
  }
  if (max === null) return null
  return max === undefined ? 'its record names no limit' : `its limit was ${max}`
}

/** The stored runs a name stands for: one run directory, or every row of a phase that has one. */
function runsOf({ root, name, log }) {
  const dir = resolve(name)
  if (isRunDir(dir)) {
    const task = taskOfRunDir(dir)
    if (!task) throw new Error(`cannot tell which task ${dir} belongs to`)
    return [{ dir, task, cell: name }]
  }
  const path = phaseFileOf(root, name)
  if (!existsSync(path)) throw new Error(`${path} does not exist, and ${dir} holds no meta.json`)
  const { id } = JSON.parse(readFileSync(path, 'utf8'))
  const rows = readRows(join(root, 'results', 'runs.jsonl')).filter(row => row.phase === id)
  if (rows.length === 0) throw new Error(`the ledger holds no row for phase ${id}`)
  const runsDir = join(root, 'runs')
  const listStamps = () => (existsSync(runsDir) ? readdirSync(runsDir).sort() : [])
  return rows.flatMap(row => {
    const cell = `${row.task}/${row.arm}/${row.rep}`
    const stored = runDirOfRow({ root, row, listStamps })
    if (stored && existsSync(join(stored, 'meta.json'))) return [{ dir: stored, task: row.task, cell }]
    log(`${cell}: no stored run (${row.status}: ${row.reason ?? 'no reason'})`)
    return []
  })
}

/**
 * For the length of `main`: SIGINT, SIGTERM and SIGHUP end every test command under way, which no signal of the
 * terminal reaches, remove the scratch directory in use and exit. Returns what takes the handlers off.
 */
function installInterruptHandlers({ inUse, log }) {
  const stop = (signal, code) => () => {
    log(`${signal}: stopping; the run under way gets no mutation.json`)
    killLiveCommands()
    try {
      // A killed test may still be on its way out of the directory, hence the retries.
      if (inUse.scratch) rmSync(inUse.scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    } catch (error) {
      log(`${inUse.scratch} could not be removed: ${error.message}`)
    }
    process.exit(code)
  }
  const handlers = { SIGINT: stop('SIGINT', 130), SIGTERM: stop('SIGTERM', 143), SIGHUP: stop('SIGHUP', 129) }
  for (const [signal, handler] of Object.entries(handlers)) process.on(signal, handler)
  return () => { for (const [signal, handler] of Object.entries(handlers)) process.removeListener(signal, handler) }
}

async function measureOne({ root, run, loaded, max, options, env, inUse }) {
  const { target, snapshotDir } = loaded
  const scratch = createWorkDir({ base: options.workRoot ?? join(tmpdir(), 'chronometer-mutation'), protectedRoots: protectedRoots({ repoRoot: root, env }) })
  inUse.scratch = scratch
  try {
    const trees = Array.from({ length: treesFor(target) }, (_, i) => rebuildRun({ snapshotDir, runDir: run.dir, dest: join(scratch, `tree-${i + 1}`) }).dir)
    for (const treeDir of trees) placeDeps({ root, target, snapshotDir, treeDir, command: `node bin/targets.mjs install ${target.name} --task ${run.task}`, env })
    const base = JSON.parse(readFileSync(join(run.dir, 'meta.json'), 'utf8')).gradingBase
    return await measureRun({ trees, base, target, diffText: readDiffText(trees[0], base), max, parentEnv: env })
  } finally {
    rmSync(scratch, { recursive: true, force: true })
    inUse.scratch = null
  }
}

/** Run the command line. Returns the exit code; only an interrupt calls process.exit. */
export async function main(argv, { env = process.env, log = console.log } = {}) {
  let options
  let name
  try {
    ;({ options, name } = parseArgs(argv))
  } catch (error) {
    log(error.message)
    return 2
  }
  const root = harnessRoot(env)
  let everySite
  let missing
  try {
    ;({ everySite, missing } = readLimit({ root, name }))
  } catch (error) {
    log(`cannot tell how many faults ${name} asks for: ${error.message}`)
    return 1
  }
  if (everySite && options.max !== null) {
    log(`--max is refused for ${name}: its phase holds "everyFaultSite": true, and scores taken with different limits cannot be compared`)
    return 2
  }
  const max = everySite ? null : options.max ?? DEFAULT_MAX_FAULTS
  const gate = executionGate({ parentEnv: env })
  if (!gate.allowed) {
    log(gate.reason)
    return 1
  }
  if (missing) log(`${name}: ${missing} is not there, so the usual limit of ${DEFAULT_MAX_FAULTS} faults is used`)
  const loadedByTask = new Map()
  let failed = 0
  const inUse = { scratch: null }
  const removeInterruptHandlers = installInterruptHandlers({ inUse, log })
  try {
    for (const run of runsOf({ root, name, log })) {
      const file = join(run.dir, 'mutation.json')
      if (existsSync(file) && !options.force) {
        const limited = everySite ? limitedBy(file) : null
        if (limited === null) {
          log(`${run.cell}: already measured`)
          continue
        }
        log(`${run.cell}: measured again: ${limited}, and the phase plants a fault at every site`)
      }
      try {
        if (!loadedByTask.has(run.task)) loadedByTask.set(run.task, loadTask({ root, task: run.task }))
        const record = await measureOne({ root, run, loaded: loadedByTask.get(run.task), max, options, env, inUse })
        writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`)
        log(`${run.cell}: ${record.status === 'observed' ? `${record.caught} of ${record.planted} planted faults noticed` : `unobserved: ${record.reason}`}`)
      } catch (error) {
        failed += 1
        log(`${run.cell}: NOT MEASURED: ${error.message}`)
      }
    }
  } catch (error) {
    log(error.message)
    return 1
  } finally {
    removeInterruptHandlers()
  }
  return failed ? 1 : 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code }, error => { console.error(error.stack ?? error.message); process.exitCode = 1 })
}

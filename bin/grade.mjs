#!/usr/bin/env node
// Grade stored runs, or the synthetic oracle run of a task (specs: outcome-grading, run-driver
// "Regrade needs no model call", task-catalog "Oracle grade"; design "Grading").
//
//   node bin/grade.mjs run <run-dir> [--task T1] [--work-root DIR]   grade one stored run
//   node bin/grade.mjs phase <phase id | phase.json> [--work-root DIR] regrade every stored run of a phase
//   node bin/grade.mjs oracle <task|all> [--work-root DIR]            build and grade the oracle run(s); `all` is every directory under tasks/
//
// Nothing here spawns `claude`: the graders rerun from each run's bundle, meta.json and run
// directory. Code from the run executes only where CHRONOMETER_DISPOSABLE_RUNNER=1 (D29); elsewhere
// those graders record `unobserved` with the reason and the diff-only graders still run.
//
// CHRONOMETER_ROOT names the harness root holding tasks/, phases/, runs/, results/ and .cache/
// (default: this repository). The exit code is non-zero when any run could not be graded or any
// oracle grade failed.

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { listTaskIds } from '../lib/catalog.mjs'
import { statusWord } from '../lib/change-quality.mjs'
import { gradeOracle, gradeStoredRun, harnessRoot, loadTask, runDirOfRow, taskOfRunDir } from '../lib/grade-run.mjs'
import { readRows } from '../lib/ledger.mjs'

const USAGE = [
  'usage: node bin/grade.mjs run <run-dir> [--task T1] [--work-root DIR]',
  '       node bin/grade.mjs phase <phase id | phase.json> [--work-root DIR]',
  '       node bin/grade.mjs oracle <task|all> [--work-root DIR]'
].join('\n')

/** `--name value` options out of an argument list; returns the options and the positionals. */
function parseArgs(argv) {
  const options = {}
  const positional = []
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--task' || arg === '--work-root') {
      if (i + 1 >= argv.length) throw new Error(`${arg} needs a value`)
      options[arg.slice(2)] = argv[(i += 1)]
    } else if (arg.startsWith('--')) {
      throw new Error(`unknown option ${arg}`)
    } else {
      positional.push(arg)
    }
  }
  return { options, positional }
}

const defaultWorkRoot = () => join(tmpdir(), 'chronometer-grade')

function summarize(criteria) {
  return criteria.map((c) => `${c.id}=${statusWord(c.id, c.status)}`).join(' ')
}

/** The behaviours line of a graded task that declares them: met out of declared, and the unmet ids; null otherwise. */
function behavioursLine(criteria) {
  const tally = criteria.find((c) => c.id === 'hidden-fail-to-pass')?.behaviours
  if (!tally) return null
  const kinds = Object.entries(tally.kinds ?? {}).map(([kind, k]) => `${kind} ${k.met}/${k.total}`).join(', ')
  const unmet = tally.unmet.length > 0 ? `unmet ${tally.unmet.join(' ')}` : 'none unmet'
  return `behaviours met ${tally.met}/${tally.total}${kinds ? ` (${kinds})` : ''}; ${unmet}`
}

function gradeOne({ root, runDir, task, workRoot, loadedByTask, log }) {
  if (!loadedByTask.has(task)) loadedByTask.set(task, loadTask({ root, task }))
  const result = gradeStoredRun({ root, runDir, task, workRoot, loaded: loadedByTask.get(task) })
  log(`${runDir}: ${summarize(result.criteria)}`)
  const behaviours = behavioursLine(result.criteria)
  if (behaviours) log(`  ${behaviours}`)
  return result
}

function commandRun({ root, args, env, log }) {
  const { options, positional } = parseArgs(args)
  if (positional.length !== 1) throw new Error(USAGE)
  const runDir = resolve(positional[0])
  const task = options.task ?? taskOfRunDir(runDir)
  if (!task) throw new Error(`cannot tell which task ${runDir} belongs to; pass --task`)
  const workRoot = options['work-root'] ?? env.CHRONOMETER_WORK_ROOT ?? defaultWorkRoot()
  gradeOne({ root, runDir, task, workRoot, loadedByTask: new Map(), log })
  return 0
}

/** The phase file for an id (`<root>/phases/<id>.json`) or an explicit path. */
function readPhase(root, arg) {
  const path = arg.endsWith('.json') ? resolve(arg) : join(root, 'phases', `${arg}.json`)
  if (!existsSync(path)) throw new Error(`${path} does not exist`)
  return JSON.parse(readFileSync(path, 'utf8'))
}

function commandPhase({ root, args, env, log }) {
  const { options, positional } = parseArgs(args)
  if (positional.length !== 1) throw new Error(USAGE)
  const phase = readPhase(root, positional[0])
  const workRoot = options['work-root'] ?? phase.workRoot ?? env.CHRONOMETER_WORK_ROOT ?? defaultWorkRoot()
  const rows = readRows(join(root, 'results', 'runs.jsonl')).filter((row) => row.phase === phase.id)
  if (rows.length === 0) throw new Error(`the ledger holds no row for phase ${phase.id}`)

  const runsDir = join(root, 'runs')
  const listStamps = () => (existsSync(runsDir) ? readdirSync(runsDir).sort() : [])
  const loadedByTask = new Map()
  let graded = 0
  let skipped = 0
  let failed = 0
  for (const row of rows) {
    const runDir = runDirOfRow({ root, row, listStamps })
    const cell = `${row.task}/${row.arm}/${row.rep}`
    if (!runDir || !existsSync(join(runDir, 'meta.json'))) {
      skipped += 1
      log(`${cell}: no stored run to grade (${row.status}: ${row.reason ?? 'no reason'})`)
      continue
    }
    try {
      gradeOne({ root, runDir, task: row.task, workRoot, loadedByTask, log })
      graded += 1
    } catch (error) {
      failed += 1
      log(`${cell}: NOT GRADED: ${error.message}`)
    }
  }
  log(`phase ${phase.id}: ${graded} graded, ${skipped} without a stored run, ${failed} refused`)
  return failed > 0 ? 1 : 0
}

function commandOracle({ root, args, env, log }) {
  const { options, positional } = parseArgs(args)
  if (positional.length !== 1) throw new Error(USAGE)
  const tasks = positional[0] === 'all' ? listTaskIds(root) : [positional[0]]
  const workRoot = options['work-root'] ?? env.CHRONOMETER_WORK_ROOT ?? defaultWorkRoot()
  let bad = 0
  for (const task of tasks) {
    let outcome
    try {
      outcome = gradeOracle({ root, task, workRoot })
    } catch (error) {
      bad += 1
      log(`${task}: oracle grade could not run: ${error.message}`)
      continue
    }
    if (outcome.ok) {
      log(`${task}: oracle grade passes (${summarize(outcome.criteria.filter((c) => c.status !== 'unobserved'))})`)
      const behaviours = behavioursLine(outcome.criteria)
      if (behaviours) log(`  ${behaviours}`)
    } else {
      bad += 1
      log(`${task}: oracle grade FAILS`)
      for (const f of outcome.failing) log(`  ${f.id} ${f.status}: ${f.detail}`)
    }
  }
  return bad > 0 ? 1 : 0
}

const COMMANDS = { run: commandRun, phase: commandPhase, oracle: commandOracle }

/** Run the command line. Returns the exit code; never calls process.exit. */
export function main(argv, { env = process.env, log = console.log } = {}) {
  const [command, ...args] = argv
  const handler = COMMANDS[command]
  if (!handler) {
    log(USAGE)
    return 2
  }
  try {
    return handler({ root: harnessRoot(env), args, env, log })
  } catch (error) {
    log(error.message)
    return error.message === USAGE ? 2 : 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2))
}

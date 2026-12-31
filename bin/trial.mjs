#!/usr/bin/env node
// Try a candidate task before it is adopted, and pack an answer of an adopted one for the review and
// the grid (task-catalog "A trial answer is built and graded by the harness", "Grading leaves a trial
// tree as it was", "A trial tree becomes an answer the review can read"; design 6). No model call and
// no ledger row.
//
//   node bin/trial.mjs build --target <t> --start <dir> --brief <file> --contract <file> --out <dir> [--with-specs]
//   node bin/trial.mjs grade --target <t> --tree <dir> --hidden <dir> --behaviours <file>
//   node bin/trial.mjs pack  --task <id> (--tree <dir> | --reference) --out <dir>
//
// `grade` executes code of the tree, so it works only where CHRONOMETER_DISPOSABLE_RUNNER=1 (D43). It
// runs in a copy and writes `<tree>.grade.json` beside the tree. An interrupt ends the test run,
// removes the copy and writes no result.

import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { executionGate } from '../graders/common.mjs'
import { harnessRoot, loadTask } from '../lib/grade-run.mjs'
import { loadTargets } from '../lib/targets.mjs'
import { buildTrialTree, gradeTrialTree, killLiveTrials, packAnswer } from '../lib/trial.mjs'

const USAGE = `usage: node bin/trial.mjs build --target <t> --start <dir> --brief <file> --contract <file> --out <dir> [--with-specs]
       node bin/trial.mjs grade --target <t> --tree <dir> --hidden <dir> --behaviours <file>
       node bin/trial.mjs pack  --task <id> (--tree <dir> | --reference) --out <dir>`

/** The options of each command: those that take a value, all required but the ones of `oneOf`, and the switches. */
const COMMANDS = {
  build: { values: ['target', 'start', 'brief', 'contract', 'out'], flags: ['with-specs'] },
  grade: { values: ['target', 'tree', 'hidden', 'behaviours'], flags: [] },
  pack: { values: ['task', 'tree', 'out'], flags: ['reference'], oneOf: ['tree', 'reference'] }
}

function parseArgs([command, ...rest]) {
  if (!Object.hasOwn(COMMANDS, command ?? '')) throw new Error(USAGE)
  const { values, flags, oneOf = [] } = COMMANDS[command]
  const options = {}
  for (let i = 0; i < rest.length; i += 1) {
    const name = rest[i].startsWith('--') ? rest[i].slice(2) : null
    if (name === null || (!values.includes(name) && !flags.includes(name))) throw new Error(`${command} takes no ${rest[i]}\n${USAGE}`)
    if (Object.hasOwn(options, name)) throw new Error(`--${name} is given twice`)
    if (flags.includes(name)) options[name] = true
    else {
      if (i + 1 >= rest.length || rest[i + 1].startsWith('--')) throw new Error(`--${name} needs a value`)
      options[name] = rest[(i += 1)]
    }
  }
  const missing = values.filter(name => !oneOf.includes(name) && options[name] === undefined)
  if (missing.length > 0) throw new Error(`${command} needs ${missing.map(name => `--${name}`).join(', ')}\n${USAGE}`)
  if (oneOf.length > 0 && oneOf.filter(name => options[name] !== undefined).length !== 1) {
    throw new Error(`${command} needs exactly one of ${oneOf.map(name => `--${name}`).join(' and ')}`)
  }
  return { command, options }
}

/** The text of a file the command was given. */
function readGiven(path, option) {
  try {
    return readFileSync(path, 'utf8')
  } catch (error) {
    throw new Error(`${option} ${path} cannot be read (${error.code ?? error.message})`)
  }
}

function targetNamed(root, name) {
  const targets = loadTargets(root)
  if (!Object.hasOwn(targets, name)) throw new Error(`no target ${name}; the targets are ${Object.keys(targets).join(', ')}`)
  return targets[name]
}

/** The `behaviours` object of a JSON file, so that a draft's task.json serves. */
function behavioursIn(path) {
  const text = readGiven(path, '--behaviours')
  let declared
  try {
    declared = JSON.parse(text)?.behaviours
  } catch (error) {
    throw new Error(`--behaviours ${path} does not parse (${error.message})`)
  }
  const entries = declared && typeof declared === 'object' && !Array.isArray(declared) ? Object.entries(declared) : []
  if (entries.length === 0 || !entries.every(([id, kind]) => /^B\d+$/.test(id) && typeof kind === 'string')) {
    throw new Error(`--behaviours ${path} needs a \`behaviours\` object such as { "B1": "stated" }`)
  }
  return declared
}

/**
 * For the length of a grading: SIGINT and SIGTERM end the test run, which no signal of the terminal
 * reaches, remove the copy and exit. Returns what takes the handlers off.
 */
function installInterruptHandlers({ inUse, log }) {
  const stop = (signal, code) => () => {
    log(`${signal}: stopping; the tree gets no result`)
    killLiveTrials()
    try {
      // A killed test may still be on its way out of the directory, hence the retries.
      if (inUse.scratch) rmSync(inUse.scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    } catch (error) {
      log(`${inUse.scratch} could not be removed: ${error.message}`)
    }
    process.exit(code)
  }
  const handlers = { SIGINT: stop('SIGINT', 130), SIGTERM: stop('SIGTERM', 143) }
  for (const [signal, handler] of Object.entries(handlers)) process.on(signal, handler)
  return () => { for (const [signal, handler] of Object.entries(handlers)) process.removeListener(signal, handler) }
}

async function grade({ root, options, env, log }) {
  // Asked before anything is read, so that off the runner nothing of the tree is touched.
  const gate = executionGate({ parentEnv: env })
  if (!gate.allowed) throw new Error(gate.reason)
  const target = targetNamed(root, options.target)
  const behaviours = behavioursIn(options.behaviours)
  const tree = resolve(options.tree)
  const file = join(dirname(tree), `${basename(tree)}.grade.json`)
  const inUse = { scratch: null }
  const removeInterruptHandlers = installInterruptHandlers({ inUse, log })
  try {
    // A result of an earlier grading must not be read as the result of this one.
    rmSync(file, { force: true })
    const result = await gradeTrialTree({ root, target, treeDir: tree, hiddenDir: resolve(options.hidden), behaviours, env, inUse })
    writeFileSync(file, `${JSON.stringify({ tree, target: target.name, ...result }, null, 2)}\n`)
    const { met, total, unmet } = result.behaviours
    log(`${met} of ${total} behaviours met${unmet.length > 0 ? `; unmet: ${unmet.join(', ')}` : ''}`)
    for (const path of result.notLoaded) log(`${path} did not load, or failed outside its tests`)
    log(`result: ${file}`)
    return result.notLoaded.length > 0 ? 1 : 0
  } finally {
    removeInterruptHandlers()
  }
}

function build({ root, options, env, log }) {
  const outDir = resolve(options.out)
  buildTrialTree({
    root,
    target: targetNamed(root, options.target),
    startDir: resolve(options.start),
    brief: readGiven(options.brief, '--brief'),
    contract: readGiven(options.contract, '--contract'),
    outDir,
    withSpecs: options['with-specs'] === true,
    env
  })
  log(`trial tree ${options['with-specs'] ? 'with' : 'without'} the living specs: ${outDir}`)
  return 0
}

function pack({ root, options, env, log }) {
  const outDir = resolve(options.out)
  const loaded = loadTask({ root, task: options.task })
  packAnswer({ root, loaded, treeDir: options.tree === undefined ? null : resolve(options.tree), outDir, env })
  log(`packed ${options.tree === undefined ? 'the reference answer' : options.tree} of ${options.task}: ${outDir}`)
  return 0
}

/** Run the command line. Returns the exit code; only an interrupt calls process.exit. */
export async function main(argv, { env = process.env, log = console.log } = {}) {
  if (argv.includes('--help') || argv.includes('-h')) {
    log(USAGE)
    return 0
  }
  let command
  let options
  try {
    ;({ command, options } = parseArgs(argv))
  } catch (error) {
    log(error.message)
    return 2
  }
  try {
    const run = { build, grade, pack }[command]
    return await run({ root: harnessRoot(env), options, env, log })
  } catch (error) {
    log(error.message)
    return 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code }, error => { console.error(error.stack ?? error.message); process.exitCode = 1 })
}

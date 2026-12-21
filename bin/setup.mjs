#!/usr/bin/env node
// Prepare a disposable account for one phase, short of the token and the probes (spec: guided-setup;
// design section 3, D2, D5, D6, D17, D22, D23, D25). `setup.sh` installs the pinned Node and starts
// this file; a person with a Node of their own can start it directly.
//
//   node bin/setup.mjs [phase] [--dry-run] [--yes] [--source <target>=<path>]... [--help]
//
// The order: check the command line, read the login environment, read readiness and the state of
// each task in it, stop on a failing account row, ask for the declaration, ask for the source of a
// missing target, print the plan, ask for a yes, carry out the steps, grade every prepared task, read
// readiness again with the egress checks on, and print the rows and three lists.
//
// What decides the work is the doctor's own `collect`, called in this process, and the state of each
// task; the versions come from its `needs`. The steps live in lib/setup-steps.mjs and
// lib/setup-targets.mjs. Nothing here reads the token, calls a model, calls sudo or deletes a
// credential.
//
// Exit codes: 0 when no row is `fail` or `unobserved` other than the rows left for the run, every task
// of the phase is prepared and every oracle grade passed (and for a dry run whose plan was printed);
// 2 on a command line it cannot use, before anything is asked or changed; 1 otherwise.
//
// `main` takes the environment, the two printers, the streams, `spawn` (spawnSync's shape) and
// `fetch` as parameters, and `exists` for a machine with another login shell. Importing runs nothing.

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { homedir, machine, type } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { STATUS } from '../lib/criterion.mjs'
import { harnessRoot, REPO_ROOT } from '../lib/grade-run.mjs'
import { DISPOSABLE_RUNNER_VAR } from '../lib/phase.mjs'
import { NoTerminalError, createPrompter } from '../lib/prompt.mjs'
import { classOf, onlyCommitsMissing, parseSource, parseSourceArg, planSetup, platformOf, sourcesProfile } from '../lib/setup-plan.mjs'
import { StepError, childEnv, installNode, installNpmTools, installUv, readLoginEnv, runCommand, textOf, writeProfile } from '../lib/setup-steps.mjs'
import { cloneTarget, fetchIntoCheckout, gradeTask, harnessVariables, prepareTasks, readTaskStates } from '../lib/setup-targets.mjs'
import { TARGETS_REPO, bundleIn, fetchTargetsRepo, targetsRepoDir, targetsRepoStep } from '../lib/targets-repo.mjs'
import { declaredNames, readTargetDeclarations } from '../lib/targets.mjs'
import { NPM_PACKAGES } from '../lib/tool-packages.mjs'
import { collect, countRows, formatRow, targetCheck } from './doctor.mjs'
import { normalizePhase, phasePathOf } from './run.mjs'
import { alternateIdentity, oracleCacheFile, oracleCached } from './tasks.mjs'

const DEFAULT_PHASE = 'plan-mode-smoke'
const WORD = 'disposable'
const VERSION_TIMEOUT_MS = 30_000

const USAGE = `usage: node bin/setup.mjs [phase] [--dry-run] [--yes] [--source <target>=<path>]... [--help]

Prepares this account for one phase (default: ${DEFAULT_PHASE}): the login profile, the tools at
their pins, the targets' checkouts and the tasks' builds.

  [phase]                     a phase id or a phase file
  --dry-run                   print the plan; ask nothing and change nothing
  --yes                       answer the plan with a yes
  --source <target>=<path>    where a target's source is: a bundle file or a folder, never a URL
  --help                      print this text

A target with no checkout, or one that lacks a commit, is read from <target>.bundle in the private
targets repository (${TARGETS_REPO.dirVar}, default ~/${TARGETS_REPO.defaultDir.join('/')}). With
${TARGETS_REPO.tokenVar} set to a read-only token, that repository is cloned or updated first;
the token is passed to that one git call and never stored.

It asks: that you type "${WORD}", the source of a target with no checkout, and a yes to its plan.
It never: creates an account, calls sudo, asks for or stores the Claude token, calls a model, or deletes a credential.`

class UsageError extends Error {}

function parseArgs(argv) {
  const options = { phase: null, dryRun: false, yes: false, help: false, sources: [] }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--dry-run') options.dryRun = true
    else if (arg === '--yes') options.yes = true
    else if (arg === '--help' || arg === '-h') options.help = true
    else if (arg === '--source') {
      if (i + 1 >= argv.length) throw new UsageError('--source needs <target>=<path>')
      options.sources.push(argv[(i += 1)])
    } else if (arg.startsWith('--source=')) options.sources.push(arg.slice('--source='.length))
    else if (arg.startsWith('-')) throw new UsageError(`unknown option ${arg}`)
    else if (options.phase === null) options.phase = arg
    else throw new UsageError(`only one phase may be given (got ${options.phase} and ${arg})`)
  }
  return options
}

/** The `--source` values as `{ <target>: <path> }`, each for a declared target with a path that exists. */
function parseSources(values, { targets, home }) {
  const sources = {}
  for (const value of values) {
    const given = parseSourceArg(value)
    if (!given) throw new UsageError(`--source ${value} is not <target>=<path>`)
    if (!Object.hasOwn(targets, given.target)) throw new UsageError(`--source ${value}: ${given.target} is not a declared target (${declaredNames(targets)})`)
    if (Object.hasOwn(sources, given.target)) throw new UsageError(`--source names ${given.target} twice`)
    const parsed = parseSource(given.value, { home, cwd: process.cwd(), exists: existsSync })
    if (!parsed.ok) throw new UsageError(`--source ${value}: ${parsed.reason}`)
    sources[given.target] = parsed.path
  }
  return sources
}

/** The phase's authentication variable, so that it is kept out of every command. A phase that cannot be read is `collect`'s to refuse. */
function authVarsOf(root, phase) {
  try {
    const { authVar } = normalizePhase(JSON.parse(readFileSync(phasePathOf(root, phase), 'utf8')))
    return typeof authVar === 'string' && authVar !== '' ? [authVar] : []
  } catch {
    return []
  }
}

/** The bootstrap's Node version has one home, the line in setup.sh (design D12). */
function bootstrapVersion() {
  const found = /^NODE_VERSION="(\d+\.\d+\.\d+)"$/m.exec(readFileSync(join(REPO_ROOT, 'setup.sh'), 'utf8'))
  if (!found) throw new Error('setup.sh holds no NODE_VERSION line')
  return found[1]
}

/** The Node folders under ~/opt: whether `node` holds the bootstrap's version, and the newer `node<major>` ones. */
function nodeFolders({ home, spawn, env }) {
  const version = bootstrapVersion()
  const versionIn = folder => {
    const done = runCommand({ spawn, program: join(home, 'opt', folder, 'bin', 'node'), args: ['--version'], env, cwd: home, timeoutMs: VERSION_TIMEOUT_MS })
    return done.reason ? null : done.stdout.trim().replace(/^v/, '')
  }
  let names = []
  try {
    names = readdirSync(join(home, 'opt'))
  } catch {
    // no ~/opt yet
  }
  const own = Number(version.split('.')[0])
  const newer = names
    .map(name => /^node(\d+)$/.exec(name))
    .filter(found => found && Number(found[1]) > own)
    .map(found => ({ major: Number(found[1]), version: versionIn(found[0]) ?? 'no Node that runs' }))
  return { version, installed: names.includes('node') && versionIn('node') === version, newer }
}

/**
 * The task states as the plan needs them. The oracle check and the materialize command both read the
 * checkout, so a task that still needs one of them waits for its checkout as an unbuilt snapshot does.
 */
function waitingForCheckout(states, needs) {
  const incomplete = new Set(needs.targets.filter(entry => (entry.checkout ?? []).length > 0).map(entry => entry.target))
  return states.map(state =>
    !incomplete.has(state.target) || (state.materialized && state.oracleCached) || state.findings.some(finding => finding.kind === 'snapshot-missing')
      ? state
      : { ...state, findings: [...state.findings, { kind: 'snapshot-missing', task: state.task, target: state.target, message: `task ${state.task}: its files are read from the checkout`, fix: null, argv: null }] }
  )
}

/** The doctor's notes, without those on a snapshot: the plan and the task states already say what becomes of it. */
function notesOf({ notes, needs }) {
  const findings = needs.targets.flatMap(entry => entry.run ?? [])
  return notes.filter(note => !findings.some(finding => note.includes(finding.message)))
}

// --- printing -----------------------------------------------------------------------------------

const indent = (text, by = '    ') => String(text).split('\n').map(line => `${by}${line}`).join('\n')

/** The plan as lines: the stopping rows first, then the steps with those behind them, then the two lists. */
function planLines(plan) {
  const lines = []
  for (const row of plan.stop) lines.push(`STOPS THE SETUP: ${row.id}: ${row.detail}`, `    fix: ${row.fix}`)
  if (plan.stop.length > 0) lines.push('')
  lines.push(plan.steps.length === 0 ? 'Steps: none is needed' : 'Steps:')
  // Two tasks on one snapshot name the same command; it runs once, so it is listed once.
  const seen = new Set()
  const fresh = step => {
    if (step.argv && seen.has(step.command)) return false
    seen.add(step.command)
    return true
  }
  plan.steps.filter(fresh).forEach((step, index) => {
    lines.push(`  ${index + 1}. ${step.label}`, `       ${step.command}`)
    const behind = (step.children ?? []).filter(fresh)
    if (behind.length > 0) lines.push('     and after it:', ...behind.map(child => `       - ${child.label} (${child.command})`))
  })
  if (plan.grades.length > 0) lines.push(`Checks: the oracle grade of ${plan.grades.join(', ')}`)
  for (const item of plan.unprepared) lines.push(`Not prepared: ${item.task} (${item.reason})`)
  if (plan.forPerson.length > 0) {
    lines.push('', 'For you to do:')
    for (const item of plan.forPerson) lines.push(...personLines(item))
  }
  if (plan.forRun.length > 0) lines.push('', `Left for the run: ${plan.forRun.map(item => item.id).join(', ')}`)
  return lines
}

function personLines({ id, why = null, detail, fix }) {
  return [`  - ${id}: ${why ?? detail ?? 'no reason recorded'}`, ...(why && detail ? [indent(detail, '      ')] : []), ...(fix ? [`      fix: ${fix}`] : [])]
}

/** A failed step: what it was, its command and, last, the end of its output. */
function failureText(label, error) {
  const lines = ['', `FAILED: ${label}`, `    ${error.message}`]
  if (error.command) lines.push(`    command: ${error.command}`)
  lines.push('    No later step was started. Fix this, then run the setup again: it does only what is still needed.')
  if (error.output) lines.push('    the end of its output:', error.output)
  return lines.join('\n')
}

// --- the command --------------------------------------------------------------------------------

/**
 * Run the command line. Resolves to the exit code; never calls process.exit.
 *
 * @param {string[]} argv
 * @param {{ env?: object, log?: Function, warn?: Function, input?: object, output?: object, spawn?: Function, fetch?: Function, exists?: Function }} [io]
 */
export async function main(
  argv,
  { env = process.env, log = console.log, warn = console.error, input = process.stdin, output = process.stdout, spawn = spawnSync, fetch = globalThis.fetch, exists = existsSync } = {}
) {
  // 1. The command line.
  const home = env.HOME || homedir()
  const root = harnessRoot(env)
  const { targets } = readTargetDeclarations(root)
  let options
  let sources
  try {
    options = parseArgs(argv)
    if (options.help) {
      log(USAGE)
      return 0
    }
    sources = parseSources(options.sources, { targets, home })
  } catch (error) {
    if (!(error instanceof UsageError)) throw error
    warn(`${error.message}\n${USAGE}`)
    return 2
  }
  const phase = options.phase ?? DEFAULT_PHASE
  // The targets token is kept out of every command but the one git call that uses it.
  const authVars = [...authVarsOf(root, phase), TARGETS_REPO.tokenVar]
  const targetsToken = typeof env[TARGETS_REPO.tokenVar] === 'string' && env[TARGETS_REPO.tokenVar].trim() !== '' ? env[TARGETS_REPO.tokenVar].trim() : null
  const passed = harnessVariables({ env, targets })

  /** The login environment, what readiness is read in, and what the two kinds of command receive. */
  const readEnvironment = () => {
    const { env: login, problem } = readLoginEnv({ env, home, spawn, exists, authVars })
    delete login.CHRONOMETER_ROOT
    return { login, problem, check: { ...login, ...passed }, plain: childEnv({ login, authVars }), harness: childEnv({ login, authVars, runEnv: passed }) }
  }
  const oracle = { oracleCached, oracleCacheFile, alternateIdentity }
  /** Readiness and the task states, in one environment. */
  const read = async (environment, { network = false } = {}) => {
    const { rows, needs, notes } = await collect({ phaseArg: phase, network, env: environment.check, exists, fetch, loginSpawn: spawn, nodePath: environment.login.PATH })
    const entries = needs.targets.map(entry => ({ target: targets[entry.target], manifests: entry.manifests }))
    const withVariables = { ...needs, targets: needs.targets.map(entry => ({ ...entry, variable: targets[entry.target].repo.env })) }
    return { rows, notes, needs: withVariables, entries, states: readTaskStates({ root, env: environment.check, home, entries, oracle }) }
  }

  // 2. The login environment, readiness and the task states.
  let environment = readEnvironment()
  let first
  try {
    first = await read(environment)
  } catch (error) {
    // The doctor refuses a phase that does not resolve with its own UsageError, which it does not export.
    if (error?.constructor?.name !== 'UsageError') throw error
    warn(`${error.message}\n${USAGE}`)
    return 2
  }
  log(`Setup of this account for the phase ${phase}${options.phase === null ? ' (the default: no phase was given)' : ''}`)
  if (environment.problem) {
    warn(`${environment.problem}. The setup works in that environment, so fix the login profile, then run it again. Nothing was changed.`)
    return 1
  }
  for (const note of notesOf(first)) warn(note)

  // 3. The plan. A source that will not be used is said once, in one line.
  const { needs } = first
  const awaitsSource = entry => !entry.fromVariable && (entry.checkout ?? []).some(finding => finding.kind === 'checkout-missing')
  const takesSource = entry => awaitsSource(entry) || (!entry.fromVariable && onlyCommitsMissing(entry))
  for (const name of Object.keys(sources)) {
    const entry = needs.targets.find(item => item.target === name)
    if (entry && takesSource(entry)) continue
    const why = !entry ? `no task of ${phase} uses ${name}` : entry.fromVariable ? `${entry.variable} decides where ${name} is read from` : `the checkout ${entry.repo} exists and holds what the tasks need`
    log(`--source ${name} is not used: ${why}`)
    delete sources[name]
  }
  // A target that still has no source is read from the private targets repository: brought by the token, or there already.
  const targetsDir = targetsRepoDir({ env, home })
  const wanting = needs.targets.filter(entry => takesSource(entry) && !Object.hasOwn(sources, entry.target))
  const targetsRepo = wanting.length > 0 ? targetsRepoStep({ dir: targetsDir, token: targetsToken, exists }) : null
  for (const entry of wanting) {
    const bundle = bundleIn(targetsDir, entry.target)
    if (targetsRepo || exists(bundle)) sources[entry.target] = bundle
  }
  const sourceHint = `set ${TARGETS_REPO.tokenVar} to a read-only token of the targets repository (docs/operator-guide.md, section 1) and run the setup again`
  const { file: profileFile, sourceFrom } = needs.profile
  // A block that bash never reaches is as good as none, so the profile step stays open for it.
  const unreached = sourceFrom !== null && !sourcesProfile(textOf(join(home, sourceFrom)))
  const makePlan = () =>
    planSetup({
      rows: first.rows,
      needs,
      taskStates: waitingForCheckout(first.states, needs),
      sources,
      startingEnv: env,
      bootstrapNode: nodeFolders({ home, spawn, env: environment.plain }),
      packages: NPM_PACKAGES,
      profileText: profileFile === null || unreached ? null : textOf(join(home, profileFile)),
      targetsRepo,
      sourceHint
    })
  let plan = makePlan()
  if (options.dryRun) {
    log(['', 'Dry run: this is the plan, and nothing is changed.', '', ...planLines(plan)].join('\n'))
    return 0
  }

  // 4. A failing account row ends it here.
  if (plan.stop.length > 0) {
    const ids = plan.stop.map(item => item.id)
    log(['', ...first.rows.filter(row => ids.includes(row.id)).map(formatRow)].join('\n'))
    warn('The setup stops here. It changed nothing and deleted nothing.')
    return 1
  }

  const prompter = createPrompter({ input, output })
  try {
    // 5. The declaration, then the source of each target with no checkout.
    if (env[DISPOSABLE_RUNNER_VAR] !== '1' && environment.login[DISPOSABLE_RUNNER_VAR] !== '1') {
      log(`\nArms run here with no permission prompt: anything in this account (${home}) can be read, changed or deleted.\nGo on only in an account you can throw away.`)
      let declared = false
      try {
        declared = await prompter.acknowledge(`Type ${WORD} to say that this account can be thrown away:`, WORD)
      } catch (error) {
        if (!(error instanceof NoTerminalError)) throw error
        warn(`The declaration that this account can be thrown away needs a person at a terminal, and no flag stands in for it. Nothing was changed.`)
        return 1
      }
      if (!declared) {
        warn(`The answer was not "${WORD}". Nothing was changed.`)
        return 1
      }
    }
    for (const entry of needs.targets.filter(awaitsSource)) {
      if (Object.hasOwn(sources, entry.target)) continue
      const path = await askSource({ prompter, entry, home, warn })
      if (path !== null) sources[entry.target] = path
    }
    plan = makePlan()

    // 6. The plan, and a yes to it.
    log(['', `The plan for ${phase}:`, '', ...planLines(plan), ''].join('\n'))
    if (plan.steps.length > 0 && !options.yes) {
      let agreed = false
      try {
        agreed = await prompter.confirm('Carry out this plan? [y/N]')
      } catch (error) {
        if (!(error instanceof NoTerminalError)) throw error
        warn('The plan needs a yes, and there is no terminal to ask at. Pass --yes to give it. Nothing was changed.')
        return 1
      }
      if (!agreed) {
        warn('No yes was given. Nothing was changed.')
        return 1
      }
    }
  } finally {
    prompter.close()
  }

  // 7. The steps. The first failure ends the run.
  const done = []
  const platform = platformOf({ system: type(), machine: machine() })
  const perform = async (label, command, step) => {
    log(`\n> ${label}${command ? `\n    ${command}` : ''}`)
    try {
      await step()
      done.push(label)
      return true
    } catch (error) {
      warn(failureText(label, error instanceof StepError ? error : new StepError(error?.message ?? String(error), { command })))
      return false
    }
  }
  const declarationOf = name => first.entries.find(entry => entry.target.name === name)
  const STEPS = {
    profile: step => {
      writeProfile({ home, file: step.file, sourceFrom: step.sourceFrom, block: step.block })
      environment = readEnvironment()
      if (environment.problem) throw new StepError(environment.problem)
      if (environment.login[DISPOSABLE_RUNNER_VAR] !== '1') throw new StepError(`the block is in ~/${step.file}, and the login shell does not show it: that shell reads another file, or a later line undoes it`)
    },
    node: step => installNode({ version: step.version, home, platform, fetch, spawn, env: environment.plain }),
    npm: step => installNpmTools({ packages: step.packages, home, spawn, env: environment.plain }),
    uv: step => installUv({ version: step.version, home, platform, fetch, spawn, env: environment.plain }),
    clone: step => cloneTarget({ ...declarationOf(step.target), source: step.source, dest: step.dest, root, home, checkEnv: environment.check, env: environment.plain, spawn, targetCheck }),
    fetch: step => fetchIntoCheckout({ ...declarationOf(step.target), source: step.source, dest: step.dest, root, home, checkEnv: environment.check, env: environment.plain, spawn, targetCheck }),
    targets: step => fetchTargetsRepo({ step, token: targetsToken, env: environment.plain, spawn })
  }
  for (const step of plan.steps) {
    if (!STEPS[step.kind]) continue // a task step: worked out again below, from the state the steps before it left
    if (!(await perform(step.label, step.command, () => STEPS[step.kind](step)))) return 1
  }
  if (plan.steps.length > 0) {
    const skipped = new Set(plan.unprepared.map(item => item.task))
    const states = readTaskStates({ root, env: environment.check, home, entries: first.entries, oracle })
    const waiting = new Set(states.filter(state => !state.prepared && !skipped.has(state.task)).map(state => state.task))
    for (const { target, manifests } of first.entries) {
      const wanted = manifests.filter(manifest => waiting.has(manifest.task))
      if (wanted.length === 0) continue
      const label = `prepare ${wanted.map(manifest => manifest.task).join(', ')} of ${target.name}`
      const step = () => prepareTasks({ target, manifests: wanted, root, home, checkEnv: environment.check, oracle, env: environment.harness, spawn, onCommand: command => log(`    ${command}`) })
      if (!(await perform(label, null, step))) return 1
    }
  }

  // 8. The oracle grade of every prepared task, whether this run prepared it or an earlier one did.
  const states = readTaskStates({ root, env: environment.check, home, entries: first.entries, oracle })
  const failedGrades = []
  for (const { task } of states.filter(state => state.prepared)) {
    const grade = gradeTask({ task, spawn, env: environment.harness })
    log(`\n> ${grade.command}\n${indent(grade.output || grade.reason || '(no output)')}`)
    if (!grade.ok) failedGrades.push(grade)
  }

  // 9 and 10. Readiness once more, with the egress checks, then the rows and the three lists.
  const last = await read(environment, { network: true })
  for (const note of notesOf(last)) warn(note)
  const counts = countRows(last.rows)
  log(['', ...last.rows.map(formatRow), '', `pass ${counts.pass}, fail ${counts.fail}, unobserved ${counts.unobserved}, n/a ${counts['n/a']}`].join('\n'))

  const bad = last.rows.filter(row => row.status === STATUS.FAIL || row.status === STATUS.UNOBSERVED)
  const forRun = bad.filter(row => classOf(row.id) === 'run')
  const forPerson = bad
    .filter(row => classOf(row.id) !== 'run')
    .map(row => {
      const planned = plan.forPerson.find(item => item.id === row.id)
      return { id: row.id, detail: row.detail, why: planned?.why ?? null, fix: planned?.fix ?? row.fix }
    })
  const reasonOf = Object.fromEntries(plan.unprepared.map(item => [item.task, item.reason]))
  for (const state of states.filter(item => !item.prepared)) {
    forPerson.push({ id: `task ${state.task}`, detail: `not prepared, so not graded: ${reasonOf[state.task] ?? (state.findings.map(finding => finding.message).join('; ') || 'its files or its oracle pass are missing')}`, fix: null })
  }
  for (const grade of failedGrades) {
    forPerson.push({ id: `task ${grade.task}`, detail: `its oracle grade did not pass (${grade.reason}); the driver refuses the phase until it does:\n${grade.output}`.replaceAll('\n', '\n      '), fix: `${grade.command} shows it again` })
  }
  const ready = forPerson.length === 0
  const closing = [
    '',
    'What the setup did:',
    ...(done.length > 0 ? done.map(label => `  - ${label}`) : ['  - no step: none was needed']),
    ...(states.some(state => state.prepared) ? [`  - graded the oracle of ${states.filter(state => state.prepared).map(state => state.task).join(', ')}`] : []),
    '',
    'For you to do:',
    ...(ready ? ['  - nothing'] : forPerson.flatMap(personLines)),
    '',
    'Left for the run:',
    ...(forRun.length > 0 ? forRun.flatMap(row => [`  - ${row.id}${row.fix ? `: ${row.fix}` : ''}`]) : ['  - nothing']),
    '',
    ready ? `This account is ready for ${phase}, short of what is left for the run.` : `This account is not ready for ${phase}: see "For you to do".`
  ]
  const held = needs.targets.map(entry => entry.variable).filter(name => Object.hasOwn(passed, name))
  if (held.length > 0) closing.push(`${held.join(' and ')} ${held.length === 1 ? 'is' : 'are'} set in this window only: set ${held.length === 1 ? 'it' : 'them'} again in each new window.`)
  if (profileFile !== null) closing.push(`Before the next command, open a new login window, or run this in the window you have: . ~/${profileFile}`)
  log(closing.join('\n'))
  return ready ? 0 : 1
}

/** Ask for a target's source until the answer is a path that exists, or empty. Null when it is skipped or nobody can answer. */
async function askSource({ prompter, entry, home, warn }) {
  for (;;) {
    let answer
    try {
      answer = await prompter.ask(`The checkout of ${entry.target} is missing. Its source, a bundle file or a folder (Enter to skip ${entry.target}):`)
    } catch (error) {
      if (error instanceof NoTerminalError) return null
      throw error
    }
    const parsed = parseSource(answer, { home, cwd: process.cwd(), exists: existsSync })
    if (parsed.ok) return parsed.path
    if (parsed.skip) return null
    warn(parsed.reason)
  }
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

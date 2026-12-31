// Phase configuration and the driver's refusals (specs: run-driver, run-isolation).
//
// Everything here runs before the first `claude` spawn. `preflightPhase` applies the checks in
// the order design "Run driver" fixes: schema and caps, the claude binary and its version, the
// auth variable, the bypass guard. Each refuses by throwing; none writes a ledger row.

import { accessSync, constants, statSync } from 'node:fs'
import { delimiter, join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { isDeepStrictEqual } from 'node:util'
import { conditionProblems, graderRulesProblems } from './conditions.mjs'
import { cleanChildEnv } from './env.mjs'
import { livingSpecsForProblems } from './living-specs.mjs'

export const ONLY_PERMISSION_MODE = 'bypassPermissions'
export const DISPOSABLE_RUNNER_VAR = 'CHRONOMETER_DISPOSABLE_RUNNER'

/** Money, turn and wall-clock caps. Each ships null and must be a positive number to run. */
export const CAP_FIELDS = Object.freeze(['ceilingUsd', 'stepBudgetUsd', 'stepMaxTurns', 'stepWallClockMinutes'])

/**
 * The levels `claude --effort` accepts. A phase may pin one; with none, Claude Code sends the
 * model's own default (medium on Opus 5.5 and 5.6), which no run records.
 */
export const EFFORT_LEVELS = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max'])

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

const isPositiveNumber = value => typeof value === 'number' && Number.isFinite(value) && value > 0
const isNonEmptyString = value => typeof value === 'string' && value.trim() !== ''

function nameList(phase, key, errors) {
  const list = phase[key]
  if (!Array.isArray(list) || list.length === 0) {
    errors.push(`${key} must be a non-empty array of names`)
    return
  }
  if (!list.every(isNonEmptyString)) errors.push(`${key} must hold only non-empty strings`)
  else if (new Set(list).size !== list.length) errors.push(`${key} must not repeat a name`)
}

/** The arms the main comparison is made against (`focusAgainst`): a list of the phase's other arms. */
function focusAgainstProblems(phase, errors) {
  if (phase.focusAgainst === undefined) return
  if (phase.focusArm === undefined) {
    errors.push('focusAgainst needs a focusArm: it lists the arms that arm is compared with')
    return
  }
  nameList(phase, 'focusAgainst', errors)
  if (!Array.isArray(phase.focusAgainst)) return
  for (const name of new Set(phase.focusAgainst.filter(isNonEmptyString))) {
    if (name === phase.focusArm) errors.push(`focusAgainst names ${JSON.stringify(name)}, which is the focusArm; list only the arms it is compared with`)
    else if (Array.isArray(phase.arms) && !phase.arms.includes(name)) errors.push(`focusAgainst names ${JSON.stringify(name)}, which is not one of the phase's arms`)
  }
}

/** The values of `reviewedProblems`; without the key it is `leads` (eval-report; design 2). */
export const REVIEWED_PROBLEMS = Object.freeze(['measure', 'leads'])

/** The values of `mainMeasure`; without the key it is `behaviours` (eval-report: A phase names its main measure). */
export const MAIN_MEASURES = Object.freeze(['behaviours', 'plantedFaults'])

const SHA256 = /^[0-9a-f]{64}$/i

/** `onceFor`: the arms that run each task once, whatever `repetitions` says. */
function onceForProblems(phase, errors) {
  if (phase.onceFor === undefined) return
  const before = errors.length
  nameList(phase, 'onceFor', errors)
  if (errors.length > before || !Array.isArray(phase.arms)) return
  const unknown = phase.onceFor.filter(name => !phase.arms.includes(name))
  if (unknown.length) errors.push(`onceFor names ${unknown.map(name => JSON.stringify(name)).join(', ')}, which the phase does not run`)
  else if (phase.arms.every(name => phase.onceFor.includes(name))) errors.push('onceFor names every arm of the phase; set repetitions to 1 instead')
}

/**
 * `plainArms`: the arms that work from a plain prompt, which the report sets against the control's
 * (eval-report: A phase names its plain side). The control starts without the living specs, so an arm
 * that keeps them is no fair other side, and one that runs once would make the side smaller than planned.
 */
function plainArmsProblems(phase, errors) {
  const { plainArms, control, mainMeasure } = phase
  if (plainArms === undefined) return
  if (control === undefined) errors.push('plainArms needs a control: the report sets its arms against those of that phase')
  if (mainMeasure !== 'plantedFaults') errors.push(`plainArms needs "mainMeasure": "plantedFaults", the measure its test is made on; got ${JSON.stringify(mainMeasure ?? null)}`)
  if (phase.smoke === true) errors.push('plainArms is refused in a phase with "smoke": true: a smoke report holds no section that sets the two sides against each other')
  if (phase.livingSpecsFor === undefined) errors.push('plainArms needs livingSpecsFor: without it every arm keeps the living specs, and the plain side starts without them')
  const before = errors.length
  nameList(phase, 'plainArms', errors)
  if (errors.length > before) return
  const refuse = (names, why) => { if (names.length) errors.push(`plainArms names ${names.map(name => JSON.stringify(name)).join(', ')}, ${why}`) }
  const listedIn = key => plainArms.filter(name => Array.isArray(phase[key]) && phase[key].includes(name))
  if (Array.isArray(phase.arms)) refuse(plainArms.filter(name => !phase.arms.includes(name)), 'which the phase does not run')
  refuse(listedIn('livingSpecsFor'), 'which livingSpecsFor lists too; the plain side starts without the living specs')
  refuse(listedIn('onceFor'), 'which onceFor lists too; an arm of the plain side runs as often as repetitions says')
}

/** The other keys of the report and the review: `reviewedProblems`, `reviewChecklists`, `control`, `mainMeasure`. */
function reviewKeyProblems(phase, errors) {
  const { reviewedProblems, reviewChecklists, control, mainMeasure } = phase
  if (reviewedProblems !== undefined && !REVIEWED_PROBLEMS.includes(reviewedProblems)) {
    errors.push(`reviewedProblems must be ${REVIEWED_PROBLEMS.join(' or ')} when set; got ${JSON.stringify(reviewedProblems)}`)
  }
  if (control !== undefined && !(typeof control === 'string' && ID.test(control))) {
    errors.push(`control must be the id of a phase; got ${JSON.stringify(control)}`)
  }
  if (mainMeasure !== undefined && !MAIN_MEASURES.includes(mainMeasure)) {
    errors.push(`mainMeasure must be ${MAIN_MEASURES.join(' or ')} when set; got ${JSON.stringify(mainMeasure)}`)
  }
  if (mainMeasure !== undefined && control === undefined) {
    errors.push('mainMeasure needs a control: it names the measure of the one test against that phase')
  }
  if (reviewChecklists === undefined) return
  if (!reviewChecklists || typeof reviewChecklists !== 'object' || Array.isArray(reviewChecklists)) {
    errors.push(`reviewChecklists must be an object from a task to the SHA-256 of its checklist; got ${JSON.stringify(reviewChecklists)}`)
    return
  }
  for (const [task, hash] of Object.entries(reviewChecklists)) {
    if (!(Array.isArray(phase.tasks) && phase.tasks.includes(task))) errors.push(`reviewChecklists names ${JSON.stringify(task)}, which is not one of the phase's tasks`)
    else if (!(typeof hash === 'string' && SHA256.test(hash))) errors.push(`reviewChecklists.${task} must be a SHA-256, 64 hexadecimal characters; got ${JSON.stringify(hash)}`)
  }
}

/** What a phase and its control must hold alike, beside the arms and the living specs. */
const CONTROL_EQUALS = Object.freeze(['tasks', 'repetitions', 'model', 'effort', 'cli', 'permissionMode', 'conditions', 'graderRules', 'stepBudgetUsd', 'stepMaxTurns', 'stepWallClockMinutes', 'reviewChecklists', 'everyFaultSite'])

/**
 * What keeps `controlPhase` from being the control of `phase`: the same arms or some of them, without
 * the living specs, and otherwise alike (eval-report: A phase names its control). One message for each
 * difference, each naming `control`; none when it fits.
 */
export function controlProblems(phase, controlPhase) {
  const problems = []
  const add = message => problems.push(`control ${JSON.stringify(phase.control ?? controlPhase.id)}: ${message}`)
  const names = list => list.map(name => JSON.stringify(name)).join(', ')
  const arms = Array.isArray(controlPhase.arms) ? controlPhase.arms : []
  if (phase.control !== undefined && controlPhase.id !== phase.control) add(`its file holds the id ${JSON.stringify(controlPhase.id ?? null)}`)
  if (arms.length === 0) add('it holds no arms')
  const foreign = arms.filter(name => !phase.arms.includes(name))
  if (foreign.length) add(`its arms hold ${names(foreign)}, which this phase does not run`)
  const once = arms.filter(name => phase.onceFor?.includes(name) || controlPhase.onceFor?.includes(name))
  if (once.length) add(`onceFor names ${names(once)}; an arm of a control runs as often as repetitions says, in both phases`)
  const kept = controlPhase.livingSpecsFor === undefined ? arms : arms.filter(name => controlPhase.livingSpecsFor.includes(name))
  if (kept.length) add(`livingSpecsFor keeps the living specs for ${names(kept)}; a control keeps them for no arm`)
  const without = phase.livingSpecsFor === undefined ? [] : arms.filter(name => phase.arms.includes(name) && !phase.livingSpecsFor.includes(name))
  if (without.length) add(`this phase's livingSpecsFor leaves out ${names(without)}; it keeps them for every arm of its control`)
  // The order of the conditions says nothing.
  const read = (from, key) => (key === 'conditions' && Array.isArray(from[key]) ? [...from[key]].sort() : from[key])
  for (const key of CONTROL_EQUALS) {
    if (!isDeepStrictEqual(read(phase, key), read(controlPhase, key))) add(`${key} is ${JSON.stringify(controlPhase[key] ?? null)} there and ${JSON.stringify(phase[key] ?? null)} here`)
  }
  return problems
}

/**
 * Validate a phase config. Never throws; returns every problem so the operator sees them all at
 * once. A cap that is null, zero, negative or not a number gets exactly one error naming it.
 *
 * @returns {{ errors: string[] }}
 */
export function validatePhase(phase) {
  const errors = []
  if (!phase || typeof phase !== 'object' || Array.isArray(phase)) {
    return { errors: ['a phase config must be a JSON object'] }
  }
  if (!isNonEmptyString(phase.id) || !ID.test(phase.id)) errors.push('id must be a name made of letters, digits, dot, dash and underscore')
  nameList(phase, 'arms', errors)
  nameList(phase, 'tasks', errors)
  if (!Number.isInteger(phase.repetitions) || phase.repetitions < 1) errors.push('repetitions must be an integer of at least 1')
  if (!isNonEmptyString(phase.model)) errors.push('model must name the pinned session model')
  if (!isNonEmptyString(phase.cli)) errors.push('cli must name the pinned Claude Code version')
  if (phase.effort !== undefined && !EFFORT_LEVELS.includes(phase.effort)) {
    errors.push(`effort must be one of ${EFFORT_LEVELS.join(', ')} when set; got ${JSON.stringify(phase.effort)}`)
  }
  if (phase.permissionMode !== ONLY_PERMISSION_MODE) {
    errors.push(
      `permissionMode must be "${ONLY_PERMISSION_MODE}", the only accepted mode; got ${JSON.stringify(phase.permissionMode ?? null)}`
    )
  }
  if (!isNonEmptyString(phase.authVar)) errors.push('authVar must name the one authentication variable')
  if (!isNonEmptyString(phase.workRoot)) errors.push('workRoot must name the directory runs are built under')
  for (const cap of CAP_FIELDS) {
    if (!isPositiveNumber(phase[cap])) {
      errors.push(`${cap} is ${JSON.stringify(phase[cap] ?? null)}; set it to a positive number before running this phase`)
    } else if (cap === 'stepMaxTurns' && !Number.isInteger(phase[cap])) {
      errors.push(`${cap} is ${phase[cap]}; the turn cap must be a whole number`)
    }
  }
  if (!Number.isInteger(phase.gateRepeatLimit) || phase.gateRepeatLimit < 0) {
    errors.push('gateRepeatLimit must be an integer of at least 0')
  }
  errors.push(...conditionProblems(phase.conditions), ...graderRulesProblems(phase.graderRules), ...livingSpecsForProblems(phase))
  // The arm the phase asks about: the report compares it with every other arm, or with those that
  // focusAgainst lists, in a family fixed here.
  if (phase.focusArm !== undefined && !(Array.isArray(phase.arms) && phase.arms.includes(phase.focusArm))) {
    errors.push(`focusArm must be one of the phase's arms; got ${JSON.stringify(phase.focusArm)}`)
  }
  focusAgainstProblems(phase, errors)
  onceForProblems(phase, errors)
  reviewKeyProblems(phase, errors)
  plainArmsProblems(phase, errors)
  // It lifts the limit on the planted faults and sets no other one: a number would be a second --max.
  if (phase.everyFaultSite !== undefined && phase.everyFaultSite !== true) {
    errors.push(`everyFaultSite must be true when set; got ${JSON.stringify(phase.everyFaultSite)}`)
  }
  return { errors }
}

/** Throws one error listing every problem `validatePhase` finds. */
export function assertValidPhase(phase) {
  const { errors } = validatePhase(phase)
  if (errors.length) {
    const error = new Error(`phase ${phase?.id ?? '(unnamed)'} is refused:\n  - ${errors.join('\n  - ')}`)
    error.problems = errors
    throw error
  }
}

/**
 * Bypass guard (design D4). The phase mode must be bypassPermissions, and that mode runs only on
 * a machine that declared itself disposable with CHRONOMETER_DISPOSABLE_RUNNER=1.
 */
export function assertBypassGuard(phase, env = process.env) {
  if (phase?.permissionMode !== ONLY_PERMISSION_MODE) {
    throw new Error(
      `phase permissionMode must be "${ONLY_PERMISSION_MODE}", the only accepted mode; got ${JSON.stringify(phase?.permissionMode ?? null)}`
    )
  }
  if (env[DISPOSABLE_RUNNER_VAR] !== '1') {
    throw new Error(
      `${ONLY_PERMISSION_MODE} is refused: ${DISPOSABLE_RUNNER_VAR} is not 1. Setting it to 1 declares this machine disposable, ` +
        `with network egress limited to the API, because arms run package scripts and shell commands with no permission prompts. ` +
        `Run the phase on a disposable runner and export ${DISPOSABLE_RUNNER_VAR}=1 there.`
    )
  }
}

/** The authentication variable the phase names must be set and non-empty. Names it when not. */
export function assertAuth(phase, env = process.env) {
  // cleanChildEnv owns the rule and the wording; it throws naming the variable.
  cleanChildEnv({ parentEnv: env, authVar: phase.authVar, runEnv: {} })
}

function findOnPath(name, pathEnv) {
  for (const dir of String(pathEnv ?? '').split(delimiter)) {
    if (!dir) continue
    const candidate = join(dir, name)
    try {
      if (!statSync(candidate).isFile()) continue
      accessSync(candidate, constants.X_OK)
      return candidate
    } catch {
      // not here
    }
  }
  return null
}

/**
 * `claude` must be on the child PATH and report the pinned version. Names the PATH searched when
 * it is missing, and both versions when they differ.
 *
 * @returns {{ path: string, version: string }}
 */
export function assertClaudeCli({ pathEnv, pin, env = {} }) {
  const path = findOnPath('claude', pathEnv)
  if (!path) throw new Error(`no claude executable on the child PATH; searched: ${pathEnv || '(empty PATH)'}`)
  let output
  try {
    output = execFileSync(path, ['--version'], {
      encoding: 'utf8',
      env: { ...env, PATH: pathEnv, DISABLE_UPDATES: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 30_000
    })
  } catch (error) {
    throw new Error(`${path} --version failed: ${(error.stderr || error.message || '').toString().trim()}`)
  }
  const found = /\b(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)\b/.exec(output)
  if (!found) throw new Error(`${path} --version printed no version: ${output.trim().slice(0, 200)}`)
  if (found[1] !== pin) {
    throw new Error(`claude at ${path} is version ${found[1]} but the phase pins ${pin}`)
  }
  return { path, version: found[1] }
}

/**
 * Every precondition that needs no run state, in the order design fixes: caps and schema, the
 * claude binary against the pin, the auth variable, the bypass guard. The child PATH is the
 * PATH the child environment will carry.
 *
 * @returns {{ claudePath: string, version: string }}
 */
export function preflightPhase({ phase, env = process.env }) {
  assertValidPhase(phase)
  const found = assertClaudeCli({ pathEnv: env.PATH, pin: phase.cli, env: { HOME: env.HOME ?? '' } })
  assertAuth(phase, env)
  assertBypassGuard(phase, env)
  return { claudePath: found.path, version: found.version }
}

/**
 * Task by task; inside a task, one pass over every arm per repetition round, and round r starts
 * at arm index r mod the arm count. Repetitions are numbered from 1. An arm of `onceFor` runs in
 * the first round only; the order of the others is what it would be with it.
 *
 * @returns {Array<{ task: string, arm: string, rep: number }>}
 */
export function interleave({ tasks, arms, repetitions, onceFor = [] }) {
  const cells = []
  for (const task of tasks) {
    for (let round = 0; round < repetitions; round += 1) {
      for (let offset = 0; offset < arms.length; offset += 1) {
        const arm = arms[(round + offset) % arms.length]
        if (round === 0 || !onceFor.includes(arm)) cells.push({ task, arm, rep: round + 1 })
      }
    }
  }
  return cells
}

/**
 * Run the cells one at a time. Before each run the spend so far is compared with the ceiling; once
 * it has been reached no further run starts and the phase is `partial`. `runCell` returns
 * `{ spendUsd }`, the run's transcript recompute with unpriced models at the highest rates.
 *
 * @returns {Promise<{ ran: number, total: number, partial: boolean, spentUsd: number, header: string }>}
 */
export async function executeMatrix({ cells, ceilingUsd, spentUsd = 0, runCell }) {
  if (!isPositiveNumber(ceilingUsd)) throw new Error('ceilingUsd must be a positive number')
  let spent = spentUsd
  let ran = 0
  let partial = false
  for (const cell of cells) {
    if (spent >= ceilingUsd) {
      partial = true
      break
    }
    const outcome = await runCell(cell)
    ran += 1
    const spend = outcome?.spendUsd
    if (typeof spend === 'number' && Number.isFinite(spend)) spent += spend
  }
  const total = cells.length
  const header = partial ? `partial: ceiling reached after ${ran} of ${total} runs` : `complete: ${ran} of ${total} runs`
  return { ran, total, partial, spentUsd: spent, header }
}

// Moved unchanged from bin/run.mjs (task 1.6); bin/run.mjs re-exports them.

/** Alias → canonical phase key (see the header). */
export const PHASE_KEY_ALIASES = Object.freeze({
  authVariable: 'authVar',
  stepTurns: 'stepMaxTurns',
  stepMinutes: 'stepWallClockMinutes'
})

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)

/**
 * The phase with its canonical keys. An alias is copied to its canonical key when that key is
 * absent; both present with different values is refused, because which one the operator meant
 * cannot be told.
 */
export function normalizePhase(raw) {
  if (!isObject(raw)) throw new Error('a phase config must be a JSON object')
  const phase = { ...raw }
  for (const [alias, canonical] of Object.entries(PHASE_KEY_ALIASES)) {
    if (!Object.hasOwn(raw, alias)) continue
    if (Object.hasOwn(raw, canonical) && raw[canonical] !== raw[alias]) {
      throw new Error(`the phase sets both ${canonical} (${JSON.stringify(raw[canonical])}) and its alias ${alias} (${JSON.stringify(raw[alias])}); keep ${canonical}`)
    }
    phase[canonical] = raw[alias]
    delete phase[alias]
  }
  return phase
}

/** The phase file for an explicit path or an id (`<root>/phases/<id>.json`). */
export function phasePathOf(root, arg) {
  if (typeof arg !== 'string' || !arg) throw new Error('usage: node bin/run.mjs <phase.json | phase id>')
  return arg.endsWith('.json') ? resolve(arg) : join(root, 'phases', `${arg}.json`)
}

/**
 * What `--phase` takes to name a phase file: its id when `path` is `<root>/phases/<id>.json` and
 * the file's name is its id, otherwise the path itself.
 */
export function phaseRefOf({ root, path, phase }) {
  const full = resolve(path)
  if (phase && typeof phase.id === 'string' && phase.id !== '' && full === join(resolve(root), 'phases', `${phase.id}.json`)) return phase.id
  return path
}

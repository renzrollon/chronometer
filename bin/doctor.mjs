#!/usr/bin/env node
// Readiness report for a disposable runner (spec: runner-lifecycle "Readiness report without a model
// call", "Row shape and exit code", "Secrets are never printed", "Tools resolve where the runs
// resolve them", "Tool requirements", "Account checks", "No stored forge credentials",
// "Environment checks", "Target checkout holds the pinned refs", "Dependency cache row", "Dependency
// keys are read without writing", "Work root is usable", "Phase-specific checks", "Egress checks are
// opt-in"; design D9, D10, D18, D19, D24).
//
//   node bin/doctor.mjs [--network] [phase id | phase.json]
//
// One row per runner requirement, every row reported in one pass. Rows are `criterion()` records
// (lib/criterion.mjs) with two added fields, `requirement` (the requirement in words) and `fix`
// (set on a `fail` row). Each row has a pure, exported builder that takes injected observations;
// `main` gathers the observations, prints a header, the rows and a count per status.
//
// What it runs: `claude --version` (the only claude invocation), `<tool> --version` for the other
// tools, `/usr/bin/env` through the login shell, read-only git commands against each target's checkout
// and the harness, and with --network one HEAD request per host. What it writes: one `doctor-*`
// directory under each existing work root, removed before the row is built. It prints variable
// names, never their values.
//
// A gather step that throws (a spawn ENOENT, a timeout, an unreadable file, no login shell) becomes
// that row's `unobserved`, with the error as its reason; the other rows still run. A thrown
// assertClaudeCli, assertAuth or assertBypassGuard is a check result: its message is the `fail`
// reason. Exit 1 when any row is `fail`, 0 otherwise; 2 on a command line it cannot use, before
// any row. CHRONOMETER_ROOT names the harness root (default: this repository).
//
// The row list is a function of the declared targets (lib/targets.mjs): `target.<name>` for each
// target and `deps.<name>` for each one with an install, in name order, where `target.kettle` used to
// stand. `REQUIREMENTS` and `ROW_IDS` are that list for the shipped declarations. Both rows are filled
// from `targetReadiness` (lib/target-readiness.mjs); nothing is installed and no snapshot is built.
//
// Importing this module runs nothing but reading the shipped declarations.

import { spawnSync, execFileSync } from 'node:child_process'
import { accessSync, constants, existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, delimiter, dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { LINT_PACKAGES, STATIC_TOOLS, lintPackageProblems, lintPackageVersions } from '../graders/static.mjs'
import { STATUS, criterion } from '../lib/criterion.mjs'
import { recipeHash } from '../lib/catalog.mjs'
import { installCommand } from '../lib/deps.mjs'
import { gradingEnv, loginShellArgv } from '../lib/env.mjs'
import { harnessRoot, REPO_ROOT } from '../lib/grade-run.mjs'
import { assertAuth, assertBypassGuard, assertClaudeCli, DISPOSABLE_RUNNER_VAR, ONLY_PERMISSION_MODE, phaseRefOf, validatePhase } from '../lib/phase.mjs'
import { assertScratchRootOutside, realish } from '../lib/scratch.mjs'
import { resolveCommit } from '../lib/target-git.mjs'
import { targetReadiness } from '../lib/target-readiness.mjs'
import { readTargetDeclarations, repoPath } from '../lib/targets.mjs'
import { TARGETS_REPO } from '../lib/targets-repo.mjs'
import { NPM_PACKAGES } from '../lib/tool-packages.mjs'
import { checkBuiltinSkills, probeGate } from './probe.mjs'
import { normalizePhase, phasePathOf, runProtectedRoots } from './run.mjs'

const USAGE = 'usage: node bin/doctor.mjs [--network] [phase id | phase.json]'

const LOOKUP_TIMEOUT_MS = 30_000
const FETCH_TIMEOUT_MS = 10_000
const NO_PHASE = 'no phase given'
const NO_NETWORK = '--network not passed'

/** Folders beside $HOME that are shared by design, not another user's home. */
const SHARED_HOMES = new Set(['Shared', 'Guest'])
/** ~/.ssh entries that hold no private key. */
const isPublicSshEntry = name => name.endsWith('.pub') || name.startsWith('known_hosts') || name === 'config' || name === 'authorized_keys'
/**
 * Files under $HOME that hold a git-host credential, looked at with lstat only and never read:
 * git's credential-store files (the legacy path and its XDG default), the netrc git's HTTPS
 * transport reads on its own, and the GitHub CLI's hosts file.
 */
export const FORGE_CREDENTIAL_FILES = Object.freeze(['.git-credentials', join('.config', 'git', 'credentials'), '.netrc', join('.config', 'gh', 'hosts.yml')])
/** Variables the GitHub CLI and GitHub tooling read a token from. */
// The targets token reads the hidden answers, so a login profile must not hold it either.
export const FORGE_TOKEN_NAMES = Object.freeze(['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN', TARGETS_REPO.tokenVar])

export const API_URL = 'https://api.anthropic.com'
export const PYPI_URLS = Object.freeze(['https://pypi.org', 'https://files.pythonhosted.org'])

/** The declarations in name order. */
const inNameOrder = targets => Object.values(targets).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))

/** The checkout variables of the declared targets, in target name order. */
export const checkoutVarsOf = targets => inNameOrder(targets).map(target => target.repo.env)

/** What the login-clean row requires, naming the declared checkout variables. */
export function loginRequirement(checkoutVars) {
  const checkout = checkoutVars.length > 0 ? ` or target checkout (${checkoutVars.join(', ')})` : ''
  return `the login profile adds no authentication, git-host token, ANTHROPIC_*, CLAUDE_*${checkout} variable`
}

/** What the target row requires, built from the declaration. */
export function targetRequirement(target) {
  const pinned = Object.entries(target.snapshots ?? {}).filter(([, snapshot]) => snapshot.ref && snapshot.commit).map(([, snapshot]) => `${snapshot.ref} at ${snapshot.commit}`)
  return `the ${target.name} checkout holds ${[...new Set(pinned)].map(pin => `${pin} and `).join('')}every starting commit of the tasks in scope`
}

/** What the dependency row requires, built from the declaration. */
export function depsRequirement(target) {
  return `a dependency cache entry (${installCommand(target)}) exists for the snapshot of every ${target.name} task in scope`
}

/** The row ids of the declared targets, `target.<name>` then `deps.<name>` when it has an install, in name order. */
export function targetRowIds(targets) {
  return inNameOrder(targets).flatMap(target => [`target.${target.name}`, ...(target.install ? [`deps.${target.name}`] : [])])
}

/** Every row id, in print order, with the requirement it checks, for the targets in `targets`. */
export function requirementsFor(targets) {
  const rows = {
    'account.not-root': 'the doctor runs as a non-root user (Claude Code refuses bypassPermissions as root)',
    'account.other-homes': "no other user's home folder beside this account's can be listed",
    'account.forge-credentials': 'this account stores no credential for a git host',
    'env.disposable-marker': `${DISPOSABLE_RUNNER_VAR}=1 declares this machine disposable`,
    'env.auth': "the phase's authentication variable is set and non-empty",
    'env.updates-off': 'DISABLE_UPDATES=1, so the CLI cannot update itself mid-phase',
    'env.login-clean': loginRequirement(checkoutVarsOf(targets)),
    'tool.node': 'node meets the highest Node floor among the harness (package.json engines.node) and the targets in scope, in both environments',
    'tool.git': `git ${GIT_FLOOR} or later is on PATH in both environments`,
    'tool.claude': 'claude equals the phase CLI pin in both environments',
    'tool.uv': 'uv equals the pin an in-scope arm declares (else is present) in both environments',
    'tool.openspec': 'openspec equals the pin an in-scope arm declares (else is present) in both environments',
    'tool.jscpd': 'jscpd on the doctor PATH equals the grader pin',
    'tool.knip': 'knip on the doctor PATH equals the grader pin',
    'tool.eslint': 'eslint on the doctor PATH equals the grader pin',
    'tool.eslint-packages': 'eslint-plugin-sonarjs, @typescript-eslint/parser and the typescript each of the two loads, found from the eslint on the doctor PATH, equal their grader pins'
  }
  for (const target of inNameOrder(targets)) {
    rows[`target.${target.name}`] = targetRequirement(target)
    if (target.install) rows[`deps.${target.name}`] = depsRequirement(target)
  }
  Object.assign(rows, {
    'work-root': 'the work root lies outside every protected root and this user can create a directory in it',
    'phase.config': "the phase's schema is valid and every cap is a positive number",
    'phase.probes': 'every probe the phase gates on has a passing verdict: the phase-0 probes for phase-0, and each probe an arm in the phase declares',
    'phase.builtin-skills': 'probes/builtin-skills.json was recorded on the phase CLI pin',
    'net.api': 'the Anthropic API is reachable over HTTPS',
    'net.github': 'the hosts the arms clone their source from are reachable over HTTPS',
    'net.pypi': 'pypi.org and files.pythonhosted.org are reachable over HTTPS for the arms that use uv'
  })
  return rows
}

/** The shipped declarations (the code repository's `targets/`); a root's own declarations add rows in `collect`. */
const SHIPPED_TARGETS = readTargetDeclarations().targets

/**
 * The oldest git the harness works with. The setup hands the targets token to git through
 * GIT_CONFIG_COUNT and GIT_CONFIG_KEY_n/VALUE_n (lib/targets-repo.mjs tokenEnv), which git reads
 * only from 2.31.0: an older git drops the header without a word and the clone stops at a username
 * prompt. Seen on a runner whose login PATH reached a Homebrew git 2.25.1 first (2026-12-21).
 */
export const GIT_FLOOR = '2.31.0'

/** Every row id, in print order, with the requirement it checks, for the shipped targets. */
export const REQUIREMENTS = Object.freeze(requirementsFor(SHIPPED_TARGETS))

export const ROW_IDS = Object.freeze(Object.keys(REQUIREMENTS))

/** One row: `criterion()` plus the requirement in words and, on a `fail`, how to fix it. */
export function row(id, status, detail, fix = null, extra = {}) {
  return criterion(id, { status, detail, requirement: REQUIREMENTS[id] ?? null, fix: status === STATUS.FAIL ? fix : null, ...extra })
}

const unobserved = (id, reason, extra) => row(id, STATUS.UNOBSERVED, reason, null, extra)
const list = names => names.join(', ')
const messageOf = error => String(error?.message ?? error).trim()

/** The worst status of a row's parts: any fail fails, else any unobserved is unobserved, else pass. */
function combine(statuses) {
  if (statuses.includes(STATUS.FAIL)) return STATUS.FAIL
  if (statuses.includes(STATUS.UNOBSERVED)) return STATUS.UNOBSERVED
  return STATUS.PASS
}

// --- versions -----------------------------------------------------------------------------------

const VERSION = /(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/

/** The first x.y.z version in a tool's output, or null. */
export function versionIn(text) {
  return VERSION.exec(String(text ?? ''))?.[1] ?? null
}

const numbers = text => {
  const found = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(String(text ?? ''))
  return found ? [Number(found[1]), Number(found[2]), Number(found[3] ?? 0)] : null
}

/** The x.y floor of an `engines.node` range of the form `>=x.y[.z]`, or null. */
export function nodeFloorOf(range) {
  const found = /^\s*>=\s*v?(\d+(?:\.\d+){0,2})\s*$/.exec(String(range ?? ''))
  return found ? found[1] : null
}

/** True when `version` is at least `floor` (both dotted numbers). */
export function meetsFloor(version, floor) {
  const have = numbers(version)
  const want = numbers(floor)
  if (!have || !want) return false
  for (let i = 0; i < 3; i += 1) if (have[i] !== want[i]) return have[i] > want[i]
  return true
}

// --- account rows -------------------------------------------------------------------------------

/** @param {{ euid: number|null|undefined }} o */
export function notRootRow({ euid }) {
  const id = 'account.not-root'
  if (typeof euid !== 'number') return unobserved(id, 'this platform reports no effective uid')
  if (euid === 0) {
    return row(id, STATUS.FAIL, 'running as root (effective uid 0); Claude Code refuses bypassPermissions as root', 'run the harness from a dedicated standard (non-admin) user, never with sudo')
  }
  return row(id, STATUS.PASS, `effective uid ${euid}`)
}

/**
 * @param {{ homesDir: string, entries: Array<{ name: string, readable: boolean|null, error?: string }> }} o
 *   `readable` is true when the folder could be listed, false on EACCES or EPERM, null when the
 *   attempt failed some other way.
 */
export function otherHomesRow({ homesDir, entries }) {
  const id = 'account.other-homes'
  const readable = entries.filter(entry => entry.readable === true).map(entry => join(homesDir, entry.name))
  const unknown = entries.filter(entry => entry.readable === null).map(entry => `${join(homesDir, entry.name)} (${entry.error ?? 'unknown error'})`)
  if (readable.length > 0) {
    return row(
      id,
      STATUS.FAIL,
      `another user's home folder can be listed: ${list(readable)}; an arm under bypassPermissions could read it`,
      `remove group and other access (chmod 700) from ${list(readable)}, or use a machine where this is the only user with files`
    )
  }
  if (unknown.length > 0) return unobserved(id, `could not tell whether these can be listed: ${list(unknown)}`)
  return row(id, STATUS.PASS, entries.length === 0 ? `no other home folder under ${homesDir}` : `${entries.length} other home folder(s) under ${homesDir}, none listable`)
}

/**
 * @param {{ found: string[], unread: string[] }} o paths shown relative to home (`~/...`); never read
 */
export function forgeCredentialsRow({ found, unread = [] }) {
  const id = 'account.forge-credentials'
  const notChecked = 'not checked: the macOS keychain and any other credential-helper store the doctor cannot read'
  if (found.length > 0) {
    const steps = []
    if (found.some(path => path.endsWith('hosts.yml'))) steps.push('log out of the GitHub CLI (`gh auth logout`) before running a phase')
    const files = found.filter(path => !path.endsWith('hosts.yml') && !path.startsWith('~/.ssh/'))
    if (files.length > 0) steps.push(`delete ${list(files)}`)
    if (found.some(path => path.startsWith('~/.ssh/'))) steps.push('move private keys out of ~/.ssh on this account')
    steps.push('then rerun node bin/doctor.mjs')
    return row(id, STATUS.FAIL, `stored git-host credentials found (contents not read): ${list(found)}; an arm under bypassPermissions could fetch the answer commit with them; ${notChecked}`, steps.join('; '))
  }
  if (unread.length > 0) return unobserved(id, `could not list ${list(unread)}; ${notChecked}`)
  return row(id, STATUS.PASS, `no ~/.git-credentials, ~/.config/git/credentials or ~/.netrc, no GitHub CLI hosts file, no private key in ~/.ssh; ${notChecked}`)
}

// --- environment rows ---------------------------------------------------------------------------

/** @param {{ env: Record<string, string|undefined>, phase?: object|null }} o */
export function disposableMarkerRow({ env, phase = null }) {
  const id = 'env.disposable-marker'
  try {
    assertBypassGuard(phase ?? { permissionMode: ONLY_PERMISSION_MODE }, env)
  } catch (error) {
    const prefix = env[DISPOSABLE_RUNNER_VAR] !== '1' ? 'the driver would refuse every phase: ' : ''
    return row(id, STATUS.FAIL, `${prefix}${messageOf(error)}`, `on a disposable runner only, export ${DISPOSABLE_RUNNER_VAR}=1 (it may go in the login profile)`)
  }
  return row(id, STATUS.PASS, `${DISPOSABLE_RUNNER_VAR} is 1${phase ? ` and the phase mode is ${ONLY_PERMISSION_MODE}` : ''}`)
}

/** @param {{ env: Record<string, string|undefined>, authVars: string[] }} o */
export function authRow({ env, authVars }) {
  const id = 'env.auth'
  if (authVars.length === 0) return unobserved(id, 'no phase in scope names an authentication variable (see phase.config)')
  const problems = []
  for (const authVar of authVars) {
    try {
      assertAuth({ authVar }, env)
    } catch (error) {
      problems.push(messageOf(error))
    }
  }
  if (problems.length > 0) {
    return row(id, STATUS.FAIL, problems.join('; '), `run \`claude setup-token\` on your own machine, then export ${list(authVars)} in this session only, never in a login profile`)
  }
  return row(id, STATUS.PASS, `${list(authVars)} set (value not shown)`)
}

/** @param {{ value: string|undefined }} o */
export function updatesOffRow({ value }) {
  const id = 'env.updates-off'
  if (value === '1') return row(id, STATUS.PASS, 'DISABLE_UPDATES is 1')
  return row(id, STATUS.FAIL, `DISABLE_UPDATES is ${value === undefined ? 'unset' : 'not 1'}; expected 1`, 'export DISABLE_UPDATES=1 in the login profile')
}

/**
 * True for a name the login profile must not add: an auth variable, a git-host token, ANTHROPIC_*,
 * CLAUDE_* or the checkout variable of a declared target (`checkoutVars`).
 */
export function isForbiddenLoginName(name, authVars = [], checkoutVars = []) {
  return authVars.includes(name) || FORGE_TOKEN_NAMES.includes(name) || name.startsWith('ANTHROPIC_') || name.startsWith('CLAUDE_') || checkoutVars.includes(name)
}

/** Variable names in `env` output, values dropped on the spot. */
export function namesInEnvOutput(text) {
  const names = new Set()
  for (const line of String(text ?? '').split('\n')) {
    const found = /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(line)
    if (found) names.add(found[1])
  }
  return [...names]
}

/**
 * @param {{ passed: string[], printed: string[]|null, unobservedReason?: string, authVars: string[], checkoutVars?: string[], profile: string }} o
 *   `passed`: names in the environment handed to the login shell; `printed`: names it printed;
 *   `checkoutVars`: the `repo.env` of every declared target.
 */
export function loginCleanRow({ passed, printed, unobservedReason = null, authVars, checkoutVars = [], profile }) {
  const id = 'env.login-clean'
  const extra = { requirement: loginRequirement(checkoutVars) }
  if (printed === null) return unobserved(id, unobservedReason ?? 'the login shell printed no environment', extra)
  const given = new Set(passed)
  const added = printed.filter(name => !given.has(name) && isForbiddenLoginName(name, authVars, checkoutVars)).sort()
  if (added.length > 0) {
    const forge = added.filter(name => FORGE_TOKEN_NAMES.includes(name))
    return row(
      id,
      STATUS.FAIL,
      `the login profile adds ${list(added)} (values not shown); every claude child starts in that login shell, so these reach every arm`,
      `remove the export of ${list(added)} from ${profile} (and any file it sources); export the token${checkoutVars.length > 0 ? `, and ${checkoutVars.join(' or ')} when needed,` : ''} per session only${
        forge.length > 0 ? `; never set ${list(forge)} on the runner at all: an arm could fetch the answer commit with it` : ''
      }`,
      extra
    )
  }
  return row(id, STATUS.PASS, `the login shell adds none of ${list([...authVars, ...FORGE_TOKEN_NAMES, 'ANTHROPIC_*', 'CLAUDE_*', ...checkoutVars])}`, null, extra)
}

// --- tool rows ----------------------------------------------------------------------------------
//
// A part is one environment's observation of one tool:
//   { path, version, printed }   found, and `--version` printed `printed` (version null if none)
//   { path, error }              found, and `--version` failed
//   { missing: true }            not on that PATH
//   { failed: message }          a reused check refused (assertClaudeCli)
//   { unobserved: reason }       the lookup could not run

/** A requirement: `{ kind: 'equal', pin }`, `{ kind: 'floor', floor }` or `{ kind: 'present' }`. */
function judgePart(part, need) {
  if (!part) return { status: STATUS.UNOBSERVED, text: 'unobserved (not looked up)' }
  if (part.unobserved) return { status: STATUS.UNOBSERVED, text: `unobserved (${part.unobserved})` }
  if (part.failed) return { status: STATUS.FAIL, text: part.failed }
  if (part.missing) return { status: STATUS.FAIL, text: 'not found' }
  if (part.error) return { status: STATUS.FAIL, text: `${part.path} --version failed (${part.error})` }
  const where = `${part.path} ${part.version ?? `(printed no version: ${String(part.printed ?? '').slice(0, 80)})`}`
  if (need.kind === 'present') return { status: STATUS.PASS, text: where }
  if (!part.version) return { status: STATUS.FAIL, text: where }
  if (need.kind === 'equal') return { status: part.version === need.pin ? STATUS.PASS : STATUS.FAIL, text: where }
  return { status: meetsFloor(part.version, need.floor) ? STATUS.PASS : STATUS.FAIL, text: where }
}

const describeNeed = need => (need.kind === 'equal' ? `pin ${need.pin}` : need.kind === 'floor' ? `floor >=${need.floor}` : 'present')

/**
 * A tool checked in the doctor's own PATH and the login shell.
 *
 * @param {{ id: string, parent: object, login: object, need: object, loginRequired?: boolean, fix: string, extraDetail?: string }} o
 */
export function toolRow({ id, parent, login, need, loginRequired = true, fix, extraDetail = '' }) {
  const p = judgePart(parent, need)
  const l = judgePart(login, need)
  const status = combine(loginRequired ? [p.status, l.status] : [p.status])
  const loginText = loginRequired ? `login shell: ${l.text}` : `login shell (reported, not required): ${l.text}`
  const detail = `doctor PATH: ${p.text}; ${loginText}; requires ${describeNeed(need)}${extraDetail ? `; ${extraDetail}` : ''}`
  return row(id, status, detail, fix)
}

/**
 * The highest of several Node floors, and who sets it.
 *
 * @param {Array<{ who: string, floor: string }>} floors
 * @returns {{ floor: string, setBy: string[] }|null} null when no floor reads as a version
 */
export function highestFloor(floors) {
  let best = null
  for (const entry of floors) {
    if (!numbers(entry.floor)) continue
    if (best === null || (meetsFloor(entry.floor, best.floor) && !meetsFloor(best.floor, entry.floor))) best = { floor: entry.floor, setBy: [entry.who] }
    else if (meetsFloor(entry.floor, best.floor) && meetsFloor(best.floor, entry.floor)) best.setBy.push(entry.who)
  }
  return best
}

/**
 * @param {{ parent: object, login: object, floor: string|null, floorError?: string, setBy?: string[], floors?: Array<{ who: string, floor: string }> }} o
 *   `floor` is the highest floor, `setBy` who sets it and `floors` every floor considered.
 */
export function nodeRow({ parent, login, floor, floorError = null, setBy = [], floors = [] }) {
  const id = 'tool.node'
  if (!floor) return unobserved(id, floorError ?? 'package.json engines.node holds no ">=x.y" floor')
  const others = floors.length > 1 ? ` (${list(floors.map(entry => `${entry.who} >=${entry.floor}`))})` : ''
  const extraDetail = setBy.length > 0 ? `floor set by ${list(setBy)}${others}` : ''
  const targetsSet = setBy.filter(who => who.startsWith('target '))
  const needed = targetsSet.length > 0 ? `; ${list(targetsSet)} need${targetsSet.length === 1 ? 's' : ''} it` : ''
  return toolRow({
    id,
    parent,
    login,
    need: { kind: 'floor', floor },
    fix: `install Node ${floor} or later (setup.sh installs 22.20.0)${needed} and put it first on PATH in the login profile`,
    extraDetail
  })
}

/** @param {{ parent: object, login: object }} o */
export function gitRow({ parent, login }) {
  return toolRow({
    id: 'tool.git',
    parent,
    login,
    need: { kind: 'floor', floor: GIT_FLOOR },
    fix: `install git ${GIT_FLOOR} or later and put it first on PATH in the login profile (macOS: xcode-select --install gives /usr/bin/git; an older Homebrew git in /usr/local/bin shadows it: brew upgrade git or brew unlink git. Linux: apt-get or dnf install git)`
  })
}

/** @param {{ parent?: object, login?: object, pins: string[] }} o pins: the distinct CLI pins in scope */
export function claudeRow({ parent, login, pins }) {
  const id = 'tool.claude'
  if (pins.length === 0) return unobserved(id, 'no phase in scope names a CLI pin (see phase.config)')
  if (pins.length > 1) return unobserved(id, `the phases in scope pin different CLI versions (${list(pins)}); pass a phase to check one`)
  const pin = pins[0]
  return toolRow({
    id,
    parent,
    login,
    need: { kind: 'equal', pin },
    fix: `npm install -g ${NPM_PACKAGES.claude}@${pin}, and make the login profile put that claude first on PATH`
  })
}

/**
 * uv or openspec: `n/a` unless an in-scope arm needs it.
 *
 * @param {{ tool: 'uv'|'openspec', needing: string[], wouldNeed: string[], pins: Record<string, string>, unreadArms?: string[], parent?: object, login?: object }} o
 *   `needing`: in-scope arms that need the tool; `wouldNeed`: every catalog arm that does; `pins`:
 *   arm name to the version it pins, for the needing arms that declare one.
 */
export function armToolRow({ tool, needing, wouldNeed, pins, unreadArms = [], parent, login }) {
  const id = `tool.${tool}`
  if (needing.length === 0) {
    if (unreadArms.length > 0) return unobserved(id, `could not read ${list(unreadArms.map(arm => `arms/${arm}`))}, so whether an arm in scope needs ${tool} is unknown`)
    return row(id, STATUS.NOT_APPLICABLE, `no arm in scope needs ${tool}; ${wouldNeed.length > 0 ? `${list(wouldNeed)} would` : 'no arm needs it'}`)
  }
  const declared = [...new Set(Object.values(pins))]
  if (declared.length > 1) {
    return row(
      id,
      STATUS.FAIL,
      `the arms in scope pin different ${tool} versions (${list(Object.entries(pins).map(([arm, pin]) => `${arm} ${pin}`))})`,
      'make the arms pin one version; one binary serves every arm on the runner'
    )
  }
  const need = declared.length === 1 ? { kind: 'equal', pin: declared[0] } : { kind: 'present' }
  const pin = need.kind === 'equal' ? need.pin : null
  // uv: no inlined `curl | sh`. The installer script edits the login profile unless told not to, and a
  // pipe skips the checksum: the setup script unpacks the release archive after checking its .sha256.
  const install =
    tool === 'uv'
      ? `install uv${pin ? ` ${pin}` : ''} with \`sh setup.sh <phase>\` (it checks the release archive against its .sha256 before it unpacks it into ~/.local/bin)`
      : `npm install -g ${NPM_PACKAGES.openspec}${pin ? `@${pin}` : ''}`
  return toolRow({ id, parent, login, need, fix: `${install}, first on PATH in the login profile`, extraDetail: `needed by ${list(needing)}` })
}

/** jscpd, knip or eslint: the doctor's own PATH must hold the grader pin; the login shell is only reported. */
export function staticToolRow({ tool, pin, parent, login }) {
  return toolRow({ id: `tool.${tool}`, parent, login, need: { kind: 'equal', pin }, loginRequired: false, fix: `npm install -g ${NPM_PACKAGES[tool]}@${pin}` })
}

/**
 * `tool.eslint-packages`: the lint packages that the eslint config loads, found from the eslint on the
 * doctor's own PATH as the graders find them (`lintPackageVersions`), each at its grader pin.
 *
 * @param {{ eslint: object, pins: Record<string, unknown>, find?: (eslintPath: string) => object }} o
 *   `eslint`: the doctor-PATH lookup of `eslint` (`{ missing }`, `{ unobserved }` or `{ path, ... }`);
 *   `pins`: the grader pin file; `find` is injectable for tests.
 */
export function lintPackagesRow({ eslint, pins, find = lintPackageVersions }) {
  const id = 'tool.eslint-packages'
  if (eslint?.missing) return unobserved(id, 'eslint is not on the doctor PATH, so there is no eslint to look for the lint packages from (the tool.eslint row says how to install it)')
  if (eslint?.unobserved) return unobserved(id, `eslint could not be looked up, so there is no eslint to look from: ${eslint.unobserved}`)
  const unpinned = LINT_PACKAGES.filter(name => typeof pins[name] !== 'string')
  if (unpinned.length > 0) return unobserved(id, `graders/static-tools.json pins no version for ${list(unpinned)}`)
  const found = find(eslint.path)
  const problems = lintPackageProblems(found, pins)
  const from = `found from ${eslint.path}`
  if (problems.length === 0) {
    const named = `eslint-plugin-sonarjs ${found['eslint-plugin-sonarjs']}, @typescript-eslint/parser ${found['@typescript-eslint/parser']}, typescript ${found.typescript.parser} (as the parser loads it) and ${found.typescript.plugin} (as the plugin loads it)`
    return row(id, STATUS.PASS, `${named}, each at its pin; ${from}`)
  }
  const fix = `npm install -g ${LINT_PACKAGES.map(name => `${NPM_PACKAGES[name]}@${pins[name]}`).join(' ')}`
  return row(id, STATUS.FAIL, `${problems.join('; ')}; ${from}`, fix)
}

// --- target, work root and phase rows -----------------------------------------------------------

const short = rev => (/^[0-9a-f]{40}$/.test(rev) ? rev.slice(0, 7) : rev)

/** An `unobserved` finding with the command that builds what it is missing. */
const describeUndecided = finding => `${finding.message}; run ${finding.fix}`

/** A readiness finding as a clause of a row: its own message without the target prefix or the checkout path. */
const clauseOf = (finding, repo) => finding.message.replace(/^target [^:]*: /, '').replace(` in the checkout ${repo}`, '')

/**
 * `target.<name>`: the checkout exists and every ref and commit the declaration and the in-scope
 * tasks name resolves. The findings are `targetReadiness(...).checkout`.
 *
 * @param {{ target: object, repo: string, usedBy?: string[], unreadTasks?: string[], findings?: object[],
 *   pins?: Array<{ ref: string, commit: string, resolved: string|null }>,
 *   taskCommits?: Array<{ commit: string, resolved: boolean }> }} o
 *   `usedBy`: the in-scope tasks of this target; `unreadTasks`: in-scope tasks whose target is unknown;
 *   `pins`: each declared ref with the commit it must resolve to and the commit it resolved to;
 *   `taskCommits`: each task source commit and whether it resolved.
 */
export function targetRow({ target, repo, usedBy = [], unreadTasks = [], findings = [], pins = [], taskCommits = [] }) {
  const id = `target.${target.name}`
  const extra = { requirement: targetRequirement(target) }
  if (usedBy.length === 0) {
    if (unreadTasks.length > 0) return unobserved(id, `could not read ${list(unreadTasks.map(task => `tasks/${task}/task.json`))}, so whether a task in scope uses ${target.name} is unknown`, extra)
    return row(id, STATUS.NOT_APPLICABLE, `no task in scope uses ${target.name}`, null, extra)
  }
  const cloneFix = `clone ${target.name} with every branch and tag (no --single-branch, no --depth) to ${repo}, or fetch them there (git fetch --all --tags); export ${target.repo.env} per session only when it lives elsewhere`
  if (findings.some(finding => finding.kind === 'checkout-missing')) return row(id, STATUS.FAIL, `the ${target.name} checkout ${repo} does not exist`, cloneFix, extra)
  const problems = findings.filter(finding => finding.kind === 'commit-unresolved').map(finding => clauseOf(finding, repo))
  for (const pin of pins) {
    if (pin.resolved && !pin.resolved.startsWith(pin.commit)) problems.push(`${pin.ref} resolves to ${pin.resolved.slice(0, 12)}, but the harness pins ${pin.commit}`)
  }
  for (const entry of taskCommits) {
    if (!entry.resolved) problems.push(`the task source commit ${short(entry.commit)} is missing`)
  }
  if (problems.length > 0) return row(id, STATUS.FAIL, `${repo}: ${problems.join('; ')}`, cloneFix, extra)
  const held = [...pins.map(pin => `${pin.ref} is ${pin.commit}`), ...(taskCommits.length > 0 ? [`${list(taskCommits.map(entry => short(entry.commit)))} resolve${taskCommits.length === 1 ? 's' : ''}`] : [])]
  return row(id, STATUS.PASS, `${repo}: ${held.length > 0 ? list(held) : 'every ref and commit the tasks in scope name resolves'}`, null, extra)
}

/**
 * `deps.<name>`: a dependency cache entry exists for every in-scope task's snapshot. The findings are
 * the run findings of `targetReadiness`; the snapshot findings are not this row's.
 *
 * @param {{ target: object, usedBy?: string[], unreadTasks?: string[], findings?: object[] }} o
 */
export function depsRow({ target, usedBy = [], unreadTasks = [], findings = [] }) {
  const id = `deps.${target.name}`
  const extra = { requirement: depsRequirement(target) }
  if (usedBy.length === 0) {
    if (unreadTasks.length > 0) return unobserved(id, `could not read ${list(unreadTasks.map(task => `tasks/${task}/task.json`))}, so whether a task in scope uses ${target.name} is unknown`, extra)
    return row(id, STATUS.NOT_APPLICABLE, `no task in scope uses ${target.name}`, null, extra)
  }
  const missing = findings.filter(finding => finding.kind === 'deps-missing')
  const undecided = findings.filter(finding => finding.kind === 'unobserved')
  if (missing.length > 0) {
    const also = undecided.length > 0 ? `; also unobserved: ${undecided.map(describeUndecided).join('; ')}` : ''
    return row(id, STATUS.FAIL, `${missing.map(finding => finding.message).join('; ')}${also}`, [...new Set(missing.map(finding => finding.fix))].join('; '), extra)
  }
  if (undecided.length > 0) return unobserved(id, undecided.map(describeUndecided).join('; '), extra)
  return row(id, STATUS.PASS, `a dependency entry exists for ${list(usedBy)}`, null, extra)
}

/**
 * @param {{ workRoot: string, refused?: string|null, exists: boolean, isDirectory?: boolean,
 *   probe?: { ok: true }|{ ok: false, code?: string, message: string, ownerUid?: number|null, ownerName?: string|null, selfUid?: number|null },
 *   ancestor?: { path: string, writable: boolean, message?: string } }} o
 */
export function workRootRow({ workRoot, refused = null, exists, isDirectory = true, probe, ancestor }) {
  const id = 'work-root'
  const extra = { workRoot }
  if (refused) return row(id, STATUS.FAIL, refused, 'set the phase workRoot to a path under the system temporary directory, outside kettle and the harness', extra)
  if (exists) {
    if (!isDirectory) return row(id, STATUS.FAIL, `${workRoot} exists and is not a directory`, `remove ${workRoot} or choose another workRoot`, extra)
    if (probe?.ok) return row(id, STATUS.PASS, `${workRoot}: created and removed a doctor-* directory`, null, extra)
    if (probe && (probe.code === 'EACCES' || probe.code === 'EPERM')) {
      const owner = probe.ownerUid === null || probe.ownerUid === undefined ? 'an unknown owner' : `uid ${probe.ownerUid}${probe.ownerName ? ` (${probe.ownerName})` : ''}`
      return row(
        id,
        STATUS.FAIL,
        `${workRoot} is owned by ${owner}, and this user${probe.selfUid === null || probe.selfUid === undefined ? '' : ` (uid ${probe.selfUid})`} cannot create a directory in it: ${probe.message}`,
        `remove ${workRoot} from the account that owns it (node bin/clean.mjs there), or set another workRoot`,
        extra
      )
    }
    return row(id, STATUS.FAIL, `${workRoot}: could not create and remove a directory in it: ${probe?.message ?? 'not attempted'}`, `make ${workRoot} writable by this user, or set another workRoot`, extra)
  }
  if (!ancestor) return unobserved(id, `${workRoot} does not exist and no existing ancestor was found`, extra)
  if (ancestor.writable) return row(id, STATUS.PASS, `${workRoot} does not exist; its nearest existing ancestor ${ancestor.path} is writable, so the driver can create it; nothing was created`, null, extra)
  return row(id, STATUS.FAIL, `${workRoot} does not exist, and its nearest existing ancestor ${ancestor.path} is not writable${ancestor.message ? ` (${ancestor.message})` : ''}`, `create ${workRoot} for this user, or set another workRoot`, extra)
}

/** @param {{ given: boolean, phase?: object }} o */
export function phaseConfigRow({ given, phase }) {
  const id = 'phase.config'
  if (!given) return unobserved(id, NO_PHASE)
  const { errors } = validatePhase(phase)
  if (errors.length > 0) return row(id, STATUS.FAIL, `phase ${phase?.id ?? '(unnamed)'}: ${errors.join('; ')}`, 'edit the phase file until every listed problem is gone; caps ship null and must be set before a phase runs')
  return row(id, STATUS.PASS, `phase ${phase.id}: schema valid, every cap positive`)
}

/** @param {{ given: boolean, result?: { verdicts: Record<string, object> }|{ refused: string } }} o probeGate's result, or its refusal, which names every probe that is not passing */
export function probesRow({ given, result }) {
  const id = 'phase.probes'
  if (!given) return unobserved(id, NO_PHASE)
  if (result.refused) return row(id, STATUS.FAIL, result.refused, 'run every command the row names (a declared probe is node bin/probe.mjs <id> --phase <phase>) until each verdict passes')
  const ids = Object.keys(result.verdicts)
  if (ids.length === 0) return row(id, STATUS.NOT_APPLICABLE, 'no probe gates this phase')
  return row(id, STATUS.PASS, `${ids.length} verdict(s): ${list(ids)}`)
}

/** @param {{ given: boolean, result?: { cli: string, skills: string[] }|{ refused: string } }} o checkBuiltinSkills' result or its refusal */
export function builtinSkillsRow({ given, result }) {
  const id = 'phase.builtin-skills'
  if (!given) return unobserved(id, NO_PHASE)
  if (result.refused) return row(id, STATUS.FAIL, result.refused, 'run node bin/probe.mjs builtin-skills on the pinned CLI')
  return row(id, STATUS.PASS, `${result.skills.length} built-in skill(s) recorded on CLI ${result.cli}`)
}

/**
 * @param {{ id: string, network: boolean, needing: string[], wouldNeed: string[], urls: string[],
 *   results?: Array<{ url: string, ok: boolean, status?: number, error?: string }>, unreadArms?: string[] }} o
 */
export function netRow({ id, network, needing, wouldNeed, urls, results = [], unreadArms = [] }) {
  if (!network) return unobserved(id, NO_NETWORK)
  if (needing.length === 0) {
    if (unreadArms.length > 0) return unobserved(id, `could not read ${list(unreadArms.map(arm => `arms/${arm}`))}, so whether an arm in scope needs this host is unknown`)
    return row(id, STATUS.NOT_APPLICABLE, `no arm in scope needs ${list(urls.length ? urls : ['this host'])}; ${wouldNeed.length > 0 ? `${list(wouldNeed)} would` : 'no arm does'}`)
  }
  const failed = results.filter(result => !result.ok)
  const seen = results.filter(result => result.ok).map(result => `${result.url} (HTTP ${result.status})`)
  const missing = urls.filter(url => !results.some(result => result.url === url))
  if (failed.length > 0) {
    return row(id, STATUS.FAIL, `unreachable: ${list(failed.map(result => `${result.url} (${result.error})`))}; needed by ${list(needing)}`, `open HTTPS egress from this account to ${list(failed.map(result => result.url))}; the child environment drops proxy variables, so egress must be direct`)
  }
  if (missing.length > 0) return unobserved(id, `not checked: ${list(missing)}`)
  return row(id, STATUS.PASS, `reachable: ${list(seen)}; needed by ${list(needing)}`)
}

/** Status counts, every status named even at zero. */
export function countRows(rows) {
  const counts = { [STATUS.PASS]: 0, [STATUS.FAIL]: 0, [STATUS.UNOBSERVED]: 0, [STATUS.NOT_APPLICABLE]: 0 }
  for (const entry of rows) counts[entry.status] = (counts[entry.status] ?? 0) + 1
  return counts
}

/** D19: 1 when any row fails, else 0. */
export function exitCodeOf(rows) {
  return rows.some(entry => entry.status === STATUS.FAIL) ? 1 : 0
}

/** One row in print form. A detail of several lines (the probe gate names one probe per line) stays indented under its row. */
export function formatRow(entry) {
  const lines = [`[${entry.status}] ${entry.id} — ${entry.requirement ?? ''}`.trimEnd(), ...String(entry.detail ?? 'no reason recorded').split('\n').map(line => `    ${line}`)]
  if (entry.status === STATUS.FAIL && entry.fix) lines.push(`    fix: ${entry.fix}`)
  return lines.join('\n')
}

// --- gathering: everything below touches the machine -------------------------------------------

/** The PATH search assertClaudeCli makes (lib/phase.mjs findOnPath is not exported). */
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

/** One tool on the doctor's own PATH. */
export function lookParent(tool, { env, runEnv }) {
  const path = findOnPath(tool, env.PATH)
  if (!path) return { missing: true }
  try {
    const out = execFileSync(path, ['--version'], { encoding: 'utf8', env: runEnv, cwd: tmpdir(), stdio: ['ignore', 'pipe', 'pipe'], timeout: LOOKUP_TIMEOUT_MS })
    return { path, version: versionIn(out), printed: out.trim().split('\n')[0] ?? '' }
  } catch (error) {
    const said = String(error.stdout ?? '') + String(error.stderr ?? '')
    return { path, error: error.code === 'ETIMEDOUT' ? `timed out after ${LOOKUP_TIMEOUT_MS / 1000} s` : (said.trim() || messageOf(error)).slice(0, 200) }
  }
}

/** The reason no login-shell lookup can run, or null when one can. */
function loginShellMissing(exists) {
  return exists('/bin/zsh') || exists('/bin/bash') ? null : 'neither /bin/zsh nor /bin/bash exists, so the login shell claude children start in cannot be run'
}

/**
 * Login-shell output with secret-shaped text removed, for a row: the value of anything shaped like
 * an assignment (`NAME=value`, `+export NAME=value` from xtrace, `'NAME=a b'`, `NAME="a b"`) becomes
 * `NAME=…`, and any `sk-ant-` token becomes `sk-ant-…`. A profile under `set -x` that exports a
 * secret would otherwise print its value into the report.
 */
export function redactShellText(text) {
  return String(text ?? '')
    .replace(/sk-ant-[A-Za-z0-9_-]*/g, 'sk-ant-…')
    .replace(/(['"])([A-Za-z_][A-Za-z0-9_]*)=[^'"\n]*\1/g, '$1$2=…$1')
    .replace(/\b([A-Za-z_][A-Za-z0-9_]*)=(?!…)("[^"\n]*"?|'[^'\n]*'?|\S*)/g, '$1=…')
}

const TIMED_OUT = `timed out after ${LOOKUP_TIMEOUT_MS / 1000} s`

/**
 * One doctor pass shares one gate, `{ timedOut: string|null }`, across its login-shell lookups.
 * After the first timeout a hanging login profile would make every later lookup wait out the same
 * timeout, so the rest are not started.
 */
function skippedAfterTimeout(gate) {
  return gate?.timedOut ? `not started: ${gate.timedOut} ${TIMED_OUT} earlier in this pass (the login profile may hang), so no later login-shell lookup was started` : null
}

function noteTimeout(gate, what) {
  if (gate && !gate.timedOut) gate.timedOut = what
}

/**
 * One tool in the login shell, looked up from the grading environment (no authentication variable).
 * The inner script exits 1 when `command -v` finds nothing (dash's own status is 127), so exit 1
 * with empty stderr is the only not-found shape; any other early exit is `unobserved`.
 *
 * @param {{ loginEnv: object, exists: Function, spawn?: Function, gate?: { timedOut: string|null }|null }} o
 */
export function lookLogin(tool, { loginEnv, exists, spawn = spawnSync, gate = null }) {
  const missingShell = loginShellMissing(exists)
  if (missingShell) return { unobserved: missingShell }
  const skipped = skippedAfterTimeout(gate)
  if (skipped) return { unobserved: skipped }
  const [file, ...args] = loginShellArgv('/bin/sh', ['-c', 'command -v "$1" || exit 1; "$1" --version', 'sh', tool], { exists })
  const run = spawn(file, args, { env: loginEnv, cwd: tmpdir(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: LOOKUP_TIMEOUT_MS })
  if (run.error) {
    if (run.error.code === 'ETIMEDOUT') {
      noteTimeout(gate, `the login-shell lookup of ${tool}`)
      return { unobserved: `login-shell lookup of ${tool} failed: ${TIMED_OUT}` }
    }
    return { unobserved: `login-shell lookup of ${tool} failed: ${messageOf(run.error)}` }
  }
  if (run.signal) return { unobserved: `login-shell lookup of ${tool} was killed by ${run.signal}` }
  const lines = String(run.stdout ?? '').split('\n').map(line => line.trim())
  const at = lines.findIndex(line => line.startsWith('/') && basename(line) === tool)
  if (at === -1) {
    if (run.status === 0) return { unobserved: `the login shell printed no path for ${tool}` }
    const stderr = String(run.stderr ?? '').trim()
    if (run.status === 1 && stderr === '') return { missing: true }
    return { unobserved: `the login shell exited ${run.status} before printing a path for ${tool}${stderr ? `: ${redactShellText(stderr).slice(0, 200)}` : ''}` }
  }
  const path = lines[at]
  const said = `${lines.slice(at + 1).join('\n')}\n${run.stderr ?? ''}`
  if (run.status !== 0) return { path, error: `exit ${run.status}${said.trim() ? `: ${redactShellText(said.trim()).slice(0, 200)}` : ''}` }
  return { path, version: versionIn(said), printed: lines.slice(at + 1).find(Boolean) ?? '' }
}

/** The login shell the harness would use and the profile file the operator guide writes. */
export function loginProfileOf({ exists, home }) {
  if (exists('/bin/zsh')) return { shell: '/bin/zsh -l', profile: '~/.zprofile' }
  if (exists('/bin/bash')) {
    const bashProfile = home ? exists(join(home, '.bash_profile')) : false
    return { shell: '/bin/bash -l', profile: bashProfile ? '~/.profile (bash -l reads ~/.bash_profile first here, so it must source ~/.profile)' : '~/.profile' }
  }
  return { shell: '/bin/sh (no login shell: neither /bin/zsh nor /bin/bash exists)', profile: 'none' }
}

/**
 * The login shell and profile file as facts (design D13), home-relative: `file` is the file the
 * harness's login shell reads and the setup writes; `sourceFrom` is the first of `.bash_profile` and
 * `.bash_login` that exists when bash is the login shell, since bash reads that one instead of `.profile`.
 */
export function profileNeed({ exists, home }) {
  if (exists('/bin/zsh')) return { shell: 'zsh', file: '.zprofile', sourceFrom: null }
  if (exists('/bin/bash')) {
    const sourceFrom = home ? ['.bash_profile', '.bash_login'].find(name => exists(join(home, name))) ?? null : null
    return { shell: 'bash', file: '.profile', sourceFrom }
  }
  return { shell: null, file: null, sourceFrom: null }
}

/** Whether the checkout path of `target` came from its variable, not its default. */
const fromVariable = (target, env) => typeof env[target.repo.env] === 'string' && env[target.repo.env] !== ''

const readJson = path => JSON.parse(readFileSync(path, 'utf8'))

class UsageError extends Error {}

/** Every arm under `<root>/arms` with its arm.json and setup.sh text; unreadable ones in `unread`. */
export function loadCatalog(root) {
  const arms = {}
  const unread = []
  let names = []
  try {
    names = readdirSync(join(root, 'arms'), { withFileTypes: true }).filter(entry => entry.isDirectory() && !entry.name.startsWith('_')).map(entry => entry.name).sort()
  } catch {
    return { arms, unread }
  }
  for (const name of names) {
    try {
      const arm = readJson(join(root, 'arms', name, 'arm.json'))
      let setup = ''
      try {
        setup = readFileSync(join(root, 'arms', name, 'setup.sh'), 'utf8')
      } catch {
        // an arm with no setup.sh needs no tool through it
      }
      arms[name] = { arm, setup }
    } catch {
      unread.push(name)
    }
  }
  return { arms, unread }
}

/** Whether an arm needs a tool: it pins it, or its setup.sh looks it up with `command -v`. */
export function armNeedsTool({ arm, setup }, tool) {
  return Object.hasOwn(arm?.pins ?? {}, tool) || new RegExp(`command -v ${tool}\\b`).test(setup ?? '')
}

/** The hosts an arm reaches during setup, beyond the API. */
export function armHosts({ arm, setup }) {
  const hosts = { github: [], pypi: false }
  const url = arm?.source?.url
  if (typeof url === 'string') {
    try {
      hosts.github.push(`https://${new URL(url).host}`)
    } catch {
      // validateArm reports a bad URL
    }
  }
  if (armNeedsTool({ arm, setup }, 'uv')) hosts.pypi = true
  return hosts
}

/** The phase or phases in scope. Throws UsageError when a given phase cannot be used. */
function loadScope({ root, phaseArg }) {
  const notes = []
  const phases = []
  if (phaseArg !== null) {
    const path = phasePathOf(root, phaseArg)
    if (!existsSync(path)) throw new UsageError(`cannot use phase ${phaseArg}: ${path} does not exist`)
    try {
      phases.push(normalizePhase(readJson(path)))
    } catch (error) {
      throw new UsageError(`cannot use phase ${phaseArg}: ${path}: ${messageOf(error)}`)
    }
  } else {
    let files = []
    try {
      files = readdirSync(join(root, 'phases')).filter(name => name.endsWith('.json')).sort()
    } catch (error) {
      notes.push(`unobserved: ${join(root, 'phases')} could not be read (${messageOf(error)}), so no phase is in scope`)
    }
    for (const file of files) {
      try {
        phases.push(normalizePhase(readJson(join(root, 'phases', file))))
      } catch (error) {
        notes.push(`unobserved: phases/${file} was skipped (${messageOf(error)})`)
      }
    }
  }
  const strings = key => [...new Set(phases.map(phase => phase?.[key]).filter(value => typeof value === 'string' && value.trim() !== ''))]
  const arms = [...new Set(phases.flatMap(phase => (Array.isArray(phase?.arms) ? phase.arms.filter(name => typeof name === 'string') : [])))]
  const workRoots = []
  const seen = new Set()
  for (const workRoot of strings('workRoot')) {
    const key = realish(workRoot)
    if (!seen.has(key)) {
      seen.add(key)
      workRoots.push(workRoot)
    }
  }
  const taskIds = [...new Set(phases.flatMap(phase => (Array.isArray(phase?.tasks) ? phase.tasks.filter(task => typeof task === 'string' && task !== '') : [])))]
  return { given: phaseArg !== null, phase: phaseArg !== null ? phases[0] : null, phases, arms, taskIds, clis: strings('cli'), authVars: strings('authVar'), workRoots, notes }
}

function observeOtherHomes(home) {
  const homesDir = dirname(resolve(home))
  const own = basename(resolve(home))
  const entries = []
  for (const name of readdirSync(homesDir).sort()) {
    if (name === own || name.startsWith('.') || SHARED_HOMES.has(name)) continue
    const path = join(homesDir, name)
    try {
      if (!statSync(path).isDirectory()) continue
    } catch (error) {
      entries.push({ name, readable: error.code === 'EACCES' || error.code === 'EPERM' ? false : null, error: error.code ?? messageOf(error) })
      continue
    }
    try {
      readdirSync(path)
      entries.push({ name, readable: true })
    } catch (error) {
      if (error.code === 'ENOTDIR' || error.code === 'ENOENT') continue
      entries.push({ name, readable: error.code === 'EACCES' || error.code === 'EPERM' ? false : null, error: error.code ?? messageOf(error) })
    }
  }
  return { homesDir, entries }
}

function observeForgeCredentials(home) {
  const found = []
  const unread = []
  for (const rel of FORGE_CREDENTIAL_FILES) {
    try {
      lstatSync(join(home, rel))
      found.push(`~/${rel}`)
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') unread.push(`~/${rel} (${error.code ?? messageOf(error)})`)
    }
  }
  try {
    for (const entry of readdirSync(join(home, '.ssh'), { withFileTypes: true })) {
      if (!(entry.isFile() || entry.isSymbolicLink()) || isPublicSshEntry(entry.name)) continue
      found.push(`~/.ssh/${entry.name}`)
    }
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') unread.push(`~/.ssh (${error.code ?? messageOf(error)})`)
  }
  return { found, unread }
}

function observeLoginEnv({ loginEnv, exists, spawn = spawnSync, gate = null }) {
  const missingShell = loginShellMissing(exists)
  if (missingShell) return { printed: null, unobservedReason: missingShell }
  const skipped = skippedAfterTimeout(gate)
  if (skipped) return { printed: null, unobservedReason: skipped }
  const [file, ...args] = loginShellArgv('/usr/bin/env', [], { exists })
  const run = spawn(file, args, { env: loginEnv, cwd: tmpdir(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: LOOKUP_TIMEOUT_MS })
  if (run.error?.code === 'ETIMEDOUT') {
    noteTimeout(gate, 'the login shell running /usr/bin/env')
    return { printed: null, unobservedReason: `the login shell running /usr/bin/env ${TIMED_OUT}` }
  }
  if (run.error) return { printed: null, unobservedReason: `the login shell could not run /usr/bin/env: ${messageOf(run.error)}` }
  if (run.status !== 0) return { printed: null, unobservedReason: `the login shell running /usr/bin/env exited ${run.status ?? run.signal}` }
  return { printed: namesInEnvOutput(run.stdout) }
}

function ownerNameOf(uid) {
  const run = spawnSync('id', ['-nu', String(uid)], { encoding: 'utf8', timeout: 5_000 })
  return run.status === 0 ? run.stdout.trim() || null : null
}

function observeWorkRoot(workRoot, { root, env }) {
  try {
    assertScratchRootOutside(workRoot, runProtectedRoots({ root, env }))
  } catch (error) {
    return { workRoot, refused: messageOf(error), exists: false }
  }
  let stat = null
  try {
    stat = statSync(workRoot)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  if (stat) {
    if (!stat.isDirectory()) return { workRoot, exists: true, isDirectory: false }
    let dir = null
    try {
      dir = mkdtempSync(join(workRoot, 'doctor-'))
    } catch (error) {
      return {
        workRoot,
        exists: true,
        probe: { ok: false, code: error.code, message: messageOf(error), ownerUid: stat.uid, ownerName: ownerNameOf(stat.uid), selfUid: process.getuid?.() ?? null }
      }
    }
    try {
      rmdirSync(dir)
    } catch (error) {
      return { workRoot, exists: true, probe: { ok: false, code: error.code, message: `created ${dir} but could not remove it: ${messageOf(error)}` } }
    }
    return { workRoot, exists: true, probe: { ok: true } }
  }
  let ancestor = dirname(resolve(workRoot))
  while (!existsSync(ancestor) && dirname(ancestor) !== ancestor) ancestor = dirname(ancestor)
  try {
    accessSync(ancestor, constants.W_OK)
    return { workRoot, exists: false, ancestor: { path: ancestor, writable: true } }
  } catch (error) {
    return { workRoot, exists: false, ancestor: { path: ancestor, writable: false, message: error.code ?? messageOf(error) } }
  }
}

/** One HEAD request per URL, all at once; results in `urls` order. */
function reach(urls, fetchImpl) {
  return Promise.all(
    urls.map(async url => {
      try {
        const response = await fetchImpl(url, { method: 'HEAD', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
        return { url, ok: true, status: response.status }
      } catch (error) {
        return { url, ok: false, error: `${error?.cause?.code ?? error?.name ?? 'error'}: ${messageOf(error?.cause ?? error)}`.slice(0, 200) }
      }
    })
  )
}

function gitText(root, args) {
  const run = spawnSync('git', ['--no-optional-locks', '-C', root, ...args], { encoding: 'utf8', timeout: LOOKUP_TIMEOUT_MS, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } })
  if (run.error || run.status !== 0) throw new Error((run.stderr || run.error?.message || `git exited ${run.status}`).trim())
  return run.stdout
}

/** Header facts: information, not rows (D17). */
function headerLines({ root, repos, profile, scope }) {
  const lines = []
  try {
    lines.push(`harness: ${root} at ${gitText(root, ['rev-parse', '--short', 'HEAD']).trim()}`)
  } catch (error) {
    lines.push(`harness: ${root} at unobserved HEAD (${messageOf(error).split('\n')[0]})`)
  }
  try {
    const dirty = gitText(root, ['status', '--porcelain']).split('\n').filter(line => line.trim() !== '').length
    lines.push(`uncommitted paths: ${dirty}${dirty > 0 ? ' (run phases from a committed state; rows do not record the harness commit)' : ''}`)
  } catch (error) {
    lines.push(`uncommitted paths: unobserved (${messageOf(error).split('\n')[0]})`)
  }
  for (const [name, repo] of repos) lines.push(`${name} checkout: ${repo}`)
  lines.push(`login shell: ${profile.shell}; profile it reads: ${profile.profile}`)
  lines.push(
    scope.given
      ? `scope: phase ${scope.phase?.id ?? '(unnamed)'}; arms ${list(scope.arms) || 'none'}`
      : `scope: every shipped phase (${list(scope.phases.map(phase => phase?.id ?? '(unnamed)')) || 'none'}); arms ${list(scope.arms) || 'none'}`
  )
  return lines
}

/**
 * The manifests of the tasks in scope, from `<root>/tasks/<id>/task.json`. A task whose manifest
 * cannot be read, or names no declared target, is in `unread` with the reason.
 */
function readManifests({ root, taskIds, targets }) {
  const manifests = []
  const unread = []
  for (const id of taskIds) {
    try {
      const manifest = readJson(join(root, 'tasks', id, 'task.json'))
      const name = manifest?.target
      if (typeof name !== 'string' || name === '') unread.push({ id, reason: `tasks/${id}/task.json names no target` })
      else if (!Object.hasOwn(targets, name)) unread.push({ id, reason: `tasks/${id}/task.json names the target "${name}", which is not declared` })
      else manifests.push({ ...manifest, task: manifest.task ?? id })
    } catch (error) {
      unread.push({ id, reason: `tasks/${id}/task.json could not be read (${messageOf(error)})` })
    }
  }
  return { manifests, unread }
}

/**
 * What one target's rows need, from read-only reads: `targetReadiness`, then each declared ref and
 * each task source commit resolved with `git rev-parse`. Nothing is installed or built.
 */
function observeTarget({ root, target, manifests, env, home }) {
  const repo = repoPath(target, env, home)
  const readiness = targetReadiness({ root, target, manifests, env: { ...env, [target.repo.env]: repo } })
  const pins = []
  const taskCommits = []
  if (!readiness.checkout.some(finding => finding.kind === 'checkout-missing')) {
    for (const ref of [...new Set(manifests.map(manifest => manifest.snapshot).filter(id => typeof id === 'string'))]) {
      const declared = target.snapshots?.[ref]
      if (declared?.ref && declared?.commit) pins.push({ ref: declared.ref, commit: declared.commit, resolved: resolveCommit(repo, declared.ref) })
    }
    for (const commit of [...new Set(manifests.map(manifest => manifest.commit).filter(value => typeof value === 'string' && value !== ''))]) {
      taskCommits.push({ commit, resolved: resolveCommit(repo, commit) !== null })
    }
  }
  return { repo, findings: readiness.checkout, run: readiness.run, pins, taskCommits }
}

/**
 * The `target.<name>` row and what it was built from: `observed` is `observeTarget`'s result (null
 * when no task in scope uses the target, or when the read threw, in which case `failure` says why).
 */
function inspectTarget({ root, target, manifests, unreadTasks = [], env, home }) {
  const id = `target.${target.name}`
  const extra = { requirement: targetRequirement(target) }
  const usedBy = manifests.filter(manifest => manifest.target === target.name)
  const repo = repoPath(target, env, home)
  let observed = null
  if (usedBy.length > 0) {
    try {
      observed = observeTarget({ root, target, manifests: usedBy, env, home })
    } catch (error) {
      const failure = messageOf(error)
      return { usedBy, repo, observed: null, failure, row: unobserved(id, `the check could not run: ${failure}`, extra) }
    }
  }
  let built
  try {
    built = targetRow({ target, repo: observed?.repo ?? repo, usedBy: usedBy.map(manifest => manifest.task), unreadTasks, findings: observed?.findings ?? [], pins: observed?.pins ?? [], taskCommits: observed?.taskCommits ?? [] })
  } catch (error) {
    built = unobserved(id, `the check could not run: ${messageOf(error)}`, extra)
  }
  return { usedBy, repo, observed, failure: null, row: built }
}

/**
 * The check behind a `target.<name>` row (design D13): the row for one target, from the manifests in
 * scope and an environment. Read-only, like the doctor.
 *
 * @param {{ target: object, manifests: object[], env?: object, home?: string, root?: string, unreadTasks?: string[] }} o
 *   `manifests`: every manifest in scope (the target's own are picked out); `unreadTasks`: ids of in-scope tasks whose target is unknown.
 */
export function targetCheck({ target, manifests, env = process.env, home = env.HOME || homedir(), root = harnessRoot(env), unreadTasks = [] }) {
  return inspectTarget({ root, target, manifests, unreadTasks, env, home }).row
}

/** Run `fn`; a throw becomes an `unobserved` row of `id` with the error as its reason. */
async function guarded(id, fn, extra) {
  try {
    return await fn()
  } catch (error) {
    return unobserved(id, `the check could not run: ${messageOf(error)}`, extra)
  }
}

/**
 * Gather every observation and build every row. Returns `{ header, notes, rows, needs }`: `needs`
 * holds the facts the rows were built from (design D13). `nodePath`, when given, makes the
 * doctor-side part of `tool.node` the `node` first on that PATH, looked up as the other tools are,
 * in place of the running process; the doctor command leaves it off.
 * Throws UsageError when the phase cannot be used.
 */
export async function collect({ phaseArg = null, network = false, env = process.env, exists = existsSync, fetch: fetchImpl = globalThis.fetch, geteuid = process.geteuid, loginSpawn = spawnSync, nodePath = null } = {}) {
  const root = harnessRoot(env)
  const scope = loadScope({ root, phaseArg })
  const home = env.HOME || homedir()
  const { targets, problems: targetProblems } = readTargetDeclarations(root)
  const declared = inNameOrder(targets)
  const requirements = requirementsFor(targets)
  const checkoutVars = checkoutVarsOf(targets)
  const { manifests, unread: unreadTasks } = readManifests({ root, taskIds: scope.taskIds, targets })
  const profile = loginProfileOf({ exists, home })
  const catalog = loadCatalog(root)
  const inScope = scope.arms.filter(name => catalog.arms[name])
  const unreadArms = scope.arms.filter(name => !catalog.arms[name])
  const runEnv = gradingEnv({ parentEnv: env, authVars: scope.authVars })
  const loginEnv = runEnv
  const parentOf = tool => {
    try {
      return lookParent(tool, { env, runEnv })
    } catch (error) {
      return { unobserved: messageOf(error) }
    }
  }
  const gate = { timedOut: null }
  const loginOf = tool => {
    try {
      return lookLogin(tool, { loginEnv, exists, spawn: loginSpawn, gate })
    } catch (error) {
      return { unobserved: messageOf(error) }
    }
  }

  const rows = []
  rows.push(await guarded('account.not-root', () => notRootRow({ euid: typeof geteuid === 'function' ? geteuid() : null })))
  rows.push(await guarded('account.other-homes', () => otherHomesRow(observeOtherHomes(home))))
  rows.push(await guarded('account.forge-credentials', () => forgeCredentialsRow(observeForgeCredentials(home))))
  rows.push(await guarded('env.disposable-marker', () => disposableMarkerRow({ env, phase: scope.phase })))
  rows.push(await guarded('env.auth', () => authRow({ env, authVars: scope.authVars })))
  rows.push(await guarded('env.updates-off', () => updatesOffRow({ value: env.DISABLE_UPDATES })))
  rows.push(
    await guarded('env.login-clean', () =>
      loginCleanRow({ passed: Object.keys(loginEnv), ...observeLoginEnv({ loginEnv, exists, spawn: loginSpawn, gate }), authVars: scope.authVars, checkoutVars, profile: profile.profile })
    )
  )

  let nodeNeed = { floor: null, setBy: [] }
  rows.push(
    await guarded('tool.node', () => {
      let harnessFloor = null
      let floorError = null
      try {
        const range = readJson(join(REPO_ROOT, 'package.json')).engines?.node
        harnessFloor = nodeFloorOf(range)
        if (!harnessFloor) floorError = `package.json engines.node is ${JSON.stringify(range ?? null)}, not a ">=x.y" floor`
      } catch (error) {
        floorError = `package.json could not be read: ${messageOf(error)}`
      }
      let parent = { path: process.execPath, version: versionIn(process.version), printed: process.version }
      if (typeof nodePath === 'string') {
        try {
          parent = lookParent('node', { env: { ...env, PATH: nodePath }, runEnv })
        } catch (error) {
          parent = { unobserved: messageOf(error) }
        }
      }
      if (!harnessFloor) return nodeRow({ parent, login: loginOf('node'), floor: null, floorError })
      const floors = [{ who: 'the harness', floor: harnessFloor }, ...declared.filter(target => manifests.some(manifest => manifest.target === target.name)).map(target => ({ who: `target ${target.name}`, floor: target.node }))]
      const highest = highestFloor(floors)
      nodeNeed = { floor: highest.floor, setBy: highest.setBy }
      return nodeRow({ parent, login: loginOf('node'), floor: highest.floor, setBy: highest.setBy, floors })
    })
  )
  rows.push(await guarded('tool.git', () => gitRow({ parent: parentOf('git'), login: loginOf('git') })))
  rows.push(
    await guarded('tool.claude', () => {
      if (scope.clis.length !== 1) return claudeRow({ pins: scope.clis })
      let parent
      try {
        const found = assertClaudeCli({ pathEnv: env.PATH, pin: scope.clis[0], env: { HOME: home } })
        parent = { path: found.path, version: found.version, printed: found.version }
      } catch (error) {
        parent = { failed: messageOf(error) }
      }
      return claudeRow({ parent, login: loginOf('claude'), pins: scope.clis })
    })
  )
  const toolNeeds = { claude: { needed: true, pin: scope.clis.length === 1 ? scope.clis[0] : null } }
  for (const tool of ['uv', 'openspec']) {
    const needingNow = inScope.filter(name => armNeedsTool(catalog.arms[name], tool))
    const declaredPins = [...new Set(needingNow.map(name => catalog.arms[name].arm?.pins?.[tool]).filter(Boolean))]
    toolNeeds[tool] = { needed: needingNow.length > 0, pin: declaredPins.length === 1 ? declaredPins[0] : null }
    rows.push(
      await guarded(`tool.${tool}`, () => {
        const needing = needingNow
        const wouldNeed = Object.keys(catalog.arms).filter(name => armNeedsTool(catalog.arms[name], tool))
        const pins = Object.fromEntries(needing.filter(name => catalog.arms[name].arm?.pins?.[tool]).map(name => [name, catalog.arms[name].arm.pins[tool]]))
        if (needing.length === 0) return armToolRow({ tool, needing, wouldNeed, pins, unreadArms })
        return armToolRow({ tool, needing, wouldNeed, pins, unreadArms, parent: parentOf(tool), login: loginOf(tool) })
      })
    )
  }
  let eslintParent = { unobserved: 'the eslint lookup did not run' }
  for (const tool of ['jscpd', 'knip', 'eslint']) {
    toolNeeds[tool] = { needed: true, pin: typeof STATIC_TOOLS[tool] === 'string' ? STATIC_TOOLS[tool] : null }
    rows.push(
      await guarded(`tool.${tool}`, () => {
        const pin = STATIC_TOOLS[tool]
        if (typeof pin !== 'string') return unobserved(`tool.${tool}`, `graders/static-tools.json pins no ${tool} version`)
        const parent = parentOf(tool)
        if (tool === 'eslint') eslintParent = parent
        return staticToolRow({ tool, pin, parent, login: loginOf(tool) })
      })
    )
  }
  // The lint packages, from the eslint just looked up. They are needed exactly when eslint is, so the two
  // cannot part: today that is for every phase, because the doctor does not read which tools a target
  // lists, and both targets list eslint. The pins go to the setup in `needs`, so that it holds none of its own.
  toolNeeds['eslint-packages'] = { needed: toolNeeds.eslint.needed, pins: Object.fromEntries(LINT_PACKAGES.map(name => [name, typeof STATIC_TOOLS[name] === 'string' ? STATIC_TOOLS[name] : null])) }
  rows.push(await guarded('tool.eslint-packages', () => lintPackagesRow({ eslint: eslintParent, pins: STATIC_TOOLS })))

  const repos = []
  const notes = [...scope.notes]
  for (const problem of targetProblems) notes.push(`unobserved: a target declaration was skipped (${problem})`)
  const needTargets = []
  for (const target of declared) {
    const unreadIds = unreadTasks.map(entry => entry.id)
    const checked = inspectTarget({ root, target, manifests, unreadTasks: unreadIds, env, home })
    const { usedBy, observed, failure } = checked
    repos.push([target.name, checked.repo])
    if (observed) {
      for (const finding of observed.run) {
        if (finding.kind === 'snapshot-missing' || finding.kind === 'snapshot-unresolved') notes.push(`unobserved: ${finding.message}; run ${finding.fix}`)
      }
    }
    if (usedBy.length > 0) {
      // The task source commits that do not resolve, and whether a declared ref is on another commit: the setup fetches the first, never the second.
      const commitsMissing = (observed?.taskCommits ?? []).filter(entry => !entry.resolved).map(entry => entry.commit)
      const pinsMoved = (observed?.pins ?? []).some(pin => pin.resolved && !pin.resolved.startsWith(pin.commit))
      needTargets.push({ target: target.name, manifests: usedBy, repo: checked.repo, fromVariable: fromVariable(target, env), checkout: observed?.findings ?? null, run: observed?.run ?? null, commitsMissing, pinsMoved })
    }
    rows.push(checked.row)
    if (failure !== null) {
      if (target.install) rows.push(unobserved(`deps.${target.name}`, `the check could not run: ${failure}`, { requirement: requirements[`deps.${target.name}`] }))
      continue
    }
    if (target.install) {
      rows.push(
        await guarded(`deps.${target.name}`, () => depsRow({ target, usedBy: usedBy.map(manifest => manifest.task), unreadTasks: unreadIds, findings: observed?.run ?? [] }), { requirement: requirements[`deps.${target.name}`] })
      )
    }
  }
  if (scope.workRoots.length === 0) rows.push(unobserved('work-root', 'no phase in scope names a workRoot (see phase.config)'))
  for (const workRoot of scope.workRoots) {
    rows.push(await guarded('work-root', () => workRootRow(observeWorkRoot(workRoot, { root, env })), { workRoot }))
  }

  const probesDir = join(root, 'probes')
  rows.push(await guarded('phase.config', () => phaseConfigRow({ given: scope.given, phase: scope.phase })))
  rows.push(
    await guarded('phase.probes', async () => {
      if (!scope.given) return probesRow({ given: false })
      let result
      try {
        const phaseRef = phaseRefOf({ root, path: phasePathOf(root, phaseArg), phase: scope.phase })
        const arms = []
        for (const name of Array.isArray(scope.phase.arms) ? scope.phase.arms : []) {
          const declared = catalog.arms[name]?.arm?.probes
          if (!Array.isArray(declared) || declared.length === 0) continue
          let recipe
          try {
            recipe = await recipeHash(join(root, 'arms', name))
          } catch {
            // an unreadable recipe leaves the hash unknown; the gate then refuses a verdict that records one
          }
          arms.push({ name, probes: declared, recipe })
        }
        result = probeGate({ probesDir, phase: scope.phase.id, config: scope.phase, phaseRef, arms })
      } catch (error) {
        result = { refused: messageOf(error) }
      }
      return probesRow({ given: true, result })
    })
  )
  rows.push(
    await guarded('phase.builtin-skills', () => {
      if (!scope.given) return builtinSkillsRow({ given: false })
      if (typeof scope.phase.cli !== 'string') return unobserved('phase.builtin-skills', 'the phase names no CLI pin (see phase.config)')
      let result
      try {
        result = checkBuiltinSkills({ file: join(probesDir, 'builtin-skills.json'), cli: scope.phase.cli })
      } catch (error) {
        result = { refused: messageOf(error) }
      }
      return builtinSkillsRow({ given: true, result })
    })
  )

  const hostsOf = name => armHosts(catalog.arms[name])
  const allArms = Object.keys(catalog.arms)
  const githubNeeding = inScope.filter(name => hostsOf(name).github.length > 0)
  const githubUrls = [...new Set(githubNeeding.flatMap(name => hostsOf(name).github))]
  const pypiNeeding = inScope.filter(name => hostsOf(name).pypi)
  const nets = [
    { id: 'net.api', needing: inScope, wouldNeed: allArms, urls: [API_URL], unread: unreadArms },
    { id: 'net.github', needing: githubNeeding, wouldNeed: allArms.filter(name => hostsOf(name).github.length > 0), urls: githubUrls, unread: unreadArms },
    { id: 'net.pypi', needing: pypiNeeding, wouldNeed: allArms.filter(name => hostsOf(name).pypi), urls: [...PYPI_URLS], unread: unreadArms }
  ]
  // Every host at once; Promise.all keeps the rows in `nets` order.
  rows.push(
    ...(await Promise.all(
      nets.map(net =>
        guarded(net.id, async () => {
          const base = { id: net.id, network, needing: net.needing, wouldNeed: net.wouldNeed, urls: net.urls, unreadArms: net.unread }
          if (!network || net.needing.length === 0) return netRow(base)
          return netRow({ ...base, results: await reach(net.urls, fetchImpl) })
        })
      )
    ))
  )

  for (const entry of unreadTasks) notes.push(`unobserved: ${entry.reason}, so the targets it would use are not checked for it`)
  if (unreadArms.length > 0) notes.push(`unobserved: in-scope arms with no readable arms/<name>/arm.json: ${list(unreadArms)}`)
  const needs = {
    phase: scope.given ? (scope.phase?.id ?? null) : null,
    profile: profileNeed({ exists, home }),
    node: nodeNeed,
    tools: Object.fromEntries(['claude', 'openspec', 'uv', 'jscpd', 'knip', 'eslint', 'eslint-packages'].map(tool => [tool, toolNeeds[tool]])),
    targets: needTargets
  }
  return { header: headerLines({ root, repos, profile, scope }), notes, rows, needs }
}

function parseArgs(argv) {
  const options = { network: false, phase: null, help: false }
  for (const arg of argv) {
    if (arg === '--network') options.network = true
    else if (arg === '--help' || arg === '-h') options.help = true
    else if (arg.startsWith('-')) throw new UsageError(`unknown option ${arg}`)
    else if (options.phase === null) options.phase = arg
    else throw new UsageError(`only one phase may be given (got ${options.phase} and ${arg})`)
  }
  return options
}

/**
 * Run the command line. Resolves to the exit code; never calls process.exit.
 * `exists`, `fetch`, `geteuid` and `loginSpawn` (the spawn behind every login-shell lookup) are
 * injectable for tests.
 */
export async function main(argv, { env = process.env, log = console.log, warn = console.error, exists = existsSync, fetch: fetchImpl = globalThis.fetch, geteuid = process.geteuid, loginSpawn = spawnSync } = {}) {
  let options
  try {
    options = parseArgs(argv)
  } catch (error) {
    warn(`${error.message}\n${USAGE}`)
    return 2
  }
  if (options.help) {
    log(USAGE)
    return 0
  }
  let result
  try {
    result = await collect({ phaseArg: options.phase, network: options.network, env, exists, fetch: fetchImpl, geteuid, loginSpawn })
  } catch (error) {
    if (error instanceof UsageError) {
      warn(`${error.message}\n${USAGE}`)
      return 2
    }
    throw error
  }
  for (const line of result.header) log(line)
  for (const note of result.notes) warn(note)
  log('')
  for (const entry of result.rows) log(formatRow(entry))
  const counts = countRows(result.rows)
  log('')
  log(`pass ${counts[STATUS.PASS]}, fail ${counts[STATUS.FAIL]}, unobserved ${counts[STATUS.UNOBSERVED]}, n/a ${counts[STATUS.NOT_APPLICABLE]}`)
  return exitCodeOf(result.rows)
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

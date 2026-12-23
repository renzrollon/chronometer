// The target registry: the one place a target's declaration is read, validated and resolved.
// Spec: eval-targets. Design: decisions 1, 2 and 3.
//
//   loadTargets(root)                         -> { [name]: declaration }, validated; throws on a bad one
//   readTargetDeclarations(root)              -> { targets, problems }, for a caller that reports
//   validateTarget(declaration, { dir })      -> string[] of problems, each naming the target and field
//   validateTargetSet(targets)                -> string[] of problems that span declarations
//   targetOf(manifest, targets)               -> the declaration a task names, or a refusal that lists the rest
//   repoPath(target, env, home)               -> the checkout: the declared variable, else the declared default
//   cacheDir(root, target)                    -> <root>/.cache/<name>
//   snapshotId({ commit, strip })             -> <12 hex of commit>-<8 hex of the strip-union hash>
//   snapshotOf({ root, target, manifest })    -> { id, dir } of a task's snapshot
//   runnerOf(target)                          -> the runner name ('node-test' | 'vitest')
//   targetVariables(target)                   -> the three CHRONOMETER_TARGET* variables an arm's setup.sh receives
//   testFilesIn / testPathsIn({ target, snapshotDir }) -> sorted posix paths in a snapshot
//
// Declarations are data: `targets/<name>/target.json`. They are read from the code repository first
// and, when the harness root in use is another directory, from `<root>/targets/` too, where a
// declaration adds a target or replaces the shipped one of the same name (D22). A target's rules
// module is never read here; it loads from the code repository only.

import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { matchesAny } from './globs.mjs'
import { unsafeDirectory } from './living-specs.mjs'

/** The code repository this module lives in; its `targets/` holds the shipped declarations. */
export const CODE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

export const RUNNERS = Object.freeze(['node-test', 'vitest'])
export const STATIC_TOOLS = Object.freeze(['eslint', 'jscpd', 'knip'])

/** Task ids that name a directory under a target's cache, so no task may use them (design decision 3). */
export const RESERVED_TASK_IDS = Object.freeze(['snapshots', 'deps'])

const LIST_FIELDS = ['testFiles', 'testPaths', 'sourcePaths', 'frozen', 'strip', 'requiredAllowed']
const REQUIRED_FIELDS = [
  'name', 'repo', 'projectDir', 'node', 'runner', 'install', ...LIST_FIELDS, 'staticTools', 'briefLine', 'checkCommit'
]
const PATH_FIELDS = ['testFiles', 'testPaths', 'sourcePaths', 'frozen', 'requiredAllowed']
const NAME_PATTERN = /^[a-z0-9][a-z0-9._-]*$/
const SNAPSHOT_ID_PATTERN = /^[A-Za-z0-9._-]+$/

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const isText = value => typeof value === 'string' && value.trim() !== ''

/** True when a declaration path is absolute or has a `..` segment: it would leave the checkout. */
function leavesCheckout(path) {
  const parts = path.split(/[\\/]/)
  return path.startsWith('/') || path.startsWith('\\') || /^[A-Za-z]:/.test(path) || parts.includes('..')
}

/** A declared path's segments up to the first wildcard one, joined; "." and empty segments dropped. */
function leadingPath(path) {
  const segments = path.split('/').filter(segment => segment !== '' && segment !== '.')
  const wildcard = segments.findIndex(segment => /[*?[\]{}]/.test(segment))
  return (wildcard === -1 ? segments : segments.slice(0, wildcard)).join('/')
}

/** True when `path` is `dir` or lies inside it. */
const liesIn = (path, dir) => path === dir || path.startsWith(`${dir}/`)

/**
 * The rules for `livingSpecDirs`. Graders read declared paths straight from the shared snapshot, so
 * none of them may lie in a directory that a run can start without (design section 5). The check is
 * about declared paths, not about what a target's own tests open.
 */
function checkLivingSpecDirs(declaration, add) {
  const list = declaration.livingSpecDirs
  if (list === undefined) return
  const field = 'livingSpecDirs'
  if (!Array.isArray(list)) return add(field, 'must be a list of directories')
  const dirs = []
  for (const entry of list) {
    const reason = unsafeDirectory(entry)
    if (reason === null) dirs.push(entry)
    else add(field, `entry ${JSON.stringify(entry)} ${reason}`)
  }
  const strings = value => (Array.isArray(value) ? value.filter(isText) : [])
  const declared = PATH_FIELDS.flatMap(name => strings(declaration[name]).map(path => [name, path]))
  declared.push(...strings(declaration.install?.inputs).map(path => ['install.inputs', path]))
  for (const [index, dir] of dirs.entries()) {
    const outer = dirs.find((other, at) => at !== index && liesIn(dir, other))
    if (outer !== undefined) add(field, `entry "${dir}" lies inside the entry "${outer}"`)
    for (const [name, path] of declared) {
      const leading = leadingPath(path)
      if (leading !== '' && (liesIn(leading, dir) || liesIn(dir, leading))) {
        add(field, `entry "${dir}" could hold or lie inside the ${name} entry "${path}"`)
      }
    }
    // One direction only: a project at the checkout root holds every directory.
    for (const [name, path] of [['projectDir', declaration.projectDir], ['install.dir', declaration.install?.dir]]) {
      if (isText(path) && liesIn(leadingPath(path), dir)) add(field, `entry "${dir}" is or holds the ${name} "${path}"`)
    }
  }
  if (dirs.length === 0) return
  for (const [name, path] of declared) {
    if (leadingPath(path) === '') add(field, `cannot be checked against the ${name} entry "${path}", which begins with a wildcard`)
  }
}

/**
 * The problems with one declaration, as messages that name the target and the field. `dir` is the
 * directory the declaration was read from, so a name that differs from it is refused.
 *
 * @param {unknown} declaration
 * @param {{ dir?: string }} [options]
 * @returns {string[]}
 */
export function validateTarget(declaration, { dir } = {}) {
  if (!isObject(declaration)) return [`target ${dir ?? '(unnamed)'}: the declaration is not a JSON object`]
  const label = isText(declaration.name) ? declaration.name : dir ?? '(unnamed)'
  const problems = []
  const add = (field, message) => problems.push(`target ${label}: ${field} ${message}`)

  for (const field of REQUIRED_FIELDS) {
    if (declaration[field] === undefined) add(field, 'is missing')
  }

  if (declaration.name !== undefined) {
    if (!isText(declaration.name) || !NAME_PATTERN.test(declaration.name)) add('name', `"${declaration.name}" is not a usable target name (lower case letters, digits, . _ -)`)
    else if (dir !== undefined && declaration.name !== dir) add('name', `is "${declaration.name}" but the directory is targets/${dir}`)
  }

  if (declaration.repo !== undefined) {
    if (!isObject(declaration.repo)) add('repo', 'must be an object with env and default')
    else {
      if (declaration.repo.env === undefined) add('repo.env', 'is missing')
      else if (typeof declaration.repo.env !== 'string' || !/^[A-Z_][A-Z0-9_]*$/.test(declaration.repo.env)) add('repo.env', `"${declaration.repo.env}" is not an environment variable name`)
      if (declaration.repo.default === undefined) add('repo.default', 'is missing')
      else if (!isText(declaration.repo.default)) add('repo.default', 'must be a path')
    }
  }

  if (declaration.projectDir !== undefined) {
    if (!isText(declaration.projectDir)) add('projectDir', 'must be a path inside the checkout ("." for its root)')
    else if (leavesCheckout(declaration.projectDir)) add('projectDir', `"${declaration.projectDir}" leaves the checkout`)
  }

  if (declaration.node !== undefined && !(typeof declaration.node === 'string' && /^\d+(?:\.\d+){0,2}$/.test(declaration.node))) {
    add('node', `"${declaration.node}" is not a version like 20.0.0`)
  }

  if (declaration.runner !== undefined && !RUNNERS.includes(declaration.runner)) {
    add('runner', `"${declaration.runner}" is not one of ${RUNNERS.join(', ')}`)
  }

  if (declaration.workers !== undefined && !(Number.isInteger(declaration.workers) && declaration.workers > 0)) {
    add('workers', `${JSON.stringify(declaration.workers)} is not a positive whole number of test workers`)
  }

  // The cap the arms get under the `test-workers` condition (lib/conditions.mjs); `workers` is the graders'.
  if (declaration.armWorkers !== undefined && !(Number.isInteger(declaration.armWorkers) && declaration.armWorkers > 0)) {
    add('armWorkers', `${JSON.stringify(declaration.armWorkers)} is not a positive whole number of test workers`)
  }

  if (declaration.briefLine !== undefined && !isText(declaration.briefLine)) add('briefLine', 'must be the shared brief line, a non-empty string')

  if (declaration.checkCommit !== undefined && !(typeof declaration.checkCommit === 'string' && /^[0-9a-f]{40}$/.test(declaration.checkCommit))) {
    add('checkCommit', `"${declaration.checkCommit}" is not a 40 digit commit id`)
  }

  for (const field of LIST_FIELDS) {
    const list = declaration[field]
    if (list === undefined) continue
    if (!Array.isArray(list)) {
      add(field, 'must be a list')
      continue
    }
    for (const entry of list) {
      if (!isText(entry)) add(field, `entry ${JSON.stringify(entry)} must be a non-empty string`)
      else if (leavesCheckout(entry)) add(field, `entry "${entry}" is absolute or leaves the checkout`)
      else if (field === 'frozen' && /[*?[\]{}]/.test(entry)) add(field, `entry "${entry}" has a wildcard; a frozen entry is an exact path`)
    }
  }

  if (declaration.staticTools !== undefined) {
    if (!Array.isArray(declaration.staticTools)) add('staticTools', 'must be a list')
    else {
      for (const tool of declaration.staticTools) {
        if (!STATIC_TOOLS.includes(tool)) add('staticTools', `entry ${JSON.stringify(tool)} is not one of ${STATIC_TOOLS.join(', ')}`)
      }
    }
  }

  if (declaration.install !== undefined && declaration.install !== null) {
    const install = declaration.install
    if (!isObject(install)) add('install', 'must be an object, or null for a target with no install')
    else {
      if (!Array.isArray(install.argv) || install.argv.length === 0 || !install.argv.every(isText)) add('install.argv', 'must be a non-empty list of strings')
      if (!Array.isArray(install.inputs) || install.inputs.length === 0 || !install.inputs.every(isText)) add('install.inputs', 'must be a non-empty list of paths')
      else {
        for (const input of install.inputs) {
          if (leavesCheckout(input)) add('install.inputs', `entry "${input}" is absolute or leaves the checkout`)
          else if (Array.isArray(declaration.strip)) {
            const glob = declaration.strip.find(candidate => isText(candidate) && matchesAny([candidate], input))
            if (glob !== undefined) add('install.inputs', `file "${input}" matches the strip glob "${glob}"; an install input cannot be stripped`)
          }
        }
      }
      if (!isText(install.dir)) add('install.dir', 'must be the dependency directory, a path')
      else if (leavesCheckout(install.dir)) add('install.dir', `"${install.dir}" leaves the checkout`)
      if (install.offlineEnv !== undefined && !(isObject(install.offlineEnv) && Object.values(install.offlineEnv).every(value => typeof value === 'string'))) {
        add('install.offlineEnv', 'must be an object of string values')
      }
    }
  }

  if (declaration.snapshots !== undefined) {
    if (!isObject(declaration.snapshots)) add('snapshots', 'must be an object of named snapshots')
    else {
      for (const [id, snapshot] of Object.entries(declaration.snapshots)) {
        if (!SNAPSHOT_ID_PATTERN.test(id)) add('snapshots', `id "${id}" is not a usable snapshot id`)
        else if (!isObject(snapshot)) add('snapshots', `entry "${id}" must be an object`)
        else {
          for (const key of ['ref', 'commit']) {
            if (snapshot[key] !== undefined && !isText(snapshot[key])) add('snapshots', `entry "${id}" has a ${key} that is not a string`)
          }
        }
      }
    }
  }

  checkLivingSpecDirs(declaration, add)

  return problems
}

/** Problems that span declarations: two targets must not share a checkout variable. */
export function validateTargetSet(targets) {
  const problems = []
  const byEnv = new Map()
  for (const target of Object.values(targets)) {
    const env = target?.repo?.env
    if (typeof env !== 'string') continue
    const first = byEnv.get(env)
    if (first === undefined) byEnv.set(env, target.name)
    else problems.push(`targets ${first} and ${target.name}: repo.env "${env}" names the same checkout variable`)
  }
  return problems
}

/** `{ dir, declaration }` for each target.json one level under `targetsDir`, in directory order; unparseable ones carry `error`. */
function readDirectory(targetsDir) {
  let names
  try {
    names = readdirSync(targetsDir).sort()
  } catch {
    return []
  }
  const found = []
  for (const dir of names) {
    const file = join(targetsDir, dir, 'target.json')
    if (!existsSync(file)) continue
    try {
      found.push({ dir, declaration: JSON.parse(readFileSync(file, 'utf8')), noteFile: join(targetsDir, dir, 'CLAUDE.append.md'), withheldFile: join(targetsDir, dir, 'CLAUDE.withheld.md') })
    } catch (error) {
      found.push({ dir, error: `target ${dir}: targets/${dir}/target.json does not parse (${error.message})` })
    }
  }
  return found
}

/**
 * Read every declaration in scope and report the problems instead of throwing. The code
 * repository's `targets/` is read first; when `root` is another directory its `targets/` is read
 * after, and a declaration there with the same directory name replaces the shipped one.
 *
 * @param {string} [root] the harness root in use
 * @returns {{ targets: Record<string, any>, problems: string[] }}
 */
export function readTargetDeclarations(root = CODE_ROOT) {
  const sources = [join(CODE_ROOT, 'targets')]
  if (resolve(root) !== CODE_ROOT) sources.push(join(resolve(root), 'targets'))
  const byDir = new Map()
  for (const source of sources) {
    for (const entry of readDirectory(source)) byDir.set(entry.dir, entry)
  }
  const problems = []
  const targets = {}
  for (const dir of [...byDir.keys()].sort()) {
    const { declaration, error, noteFile, withheldFile } = byDir.get(dir)
    if (error) {
      problems.push(error)
      continue
    }
    const found = validateTarget(declaration, { dir })
    // The second note is for a copy without the living specs, so a target with none cannot have it.
    const withheldNote = existsSync(withheldFile)
    if (withheldNote && found.length === 0 && !declaration.livingSpecDirs?.length) {
      found.push(`target ${dir}: targets/${dir}/CLAUDE.withheld.md is there, but the target declares no livingSpecDirs`)
    }
    problems.push(...found)
    if (found.length === 0) {
      // The session note sits beside the declaration it came from (eval-targets "A target's
      // session note"). A target without the file carries no `sessionNote` key at all.
      if (existsSync(noteFile)) declaration.sessionNote = readFileSync(noteFile, 'utf8')
      if (withheldNote) declaration.withheldNote = readFileSync(withheldFile, 'utf8')
      targets[declaration.name] = declaration
    }
  }
  problems.push(...validateTargetSet(targets))
  return { targets, problems }
}

/** The declared targets for a harness root, keyed by name. Throws, naming every problem, when one is invalid. */
export function loadTargets(root = CODE_ROOT) {
  const { targets, problems } = readTargetDeclarations(root)
  if (problems.length > 0) throw new Error(`invalid target declaration${problems.length === 1 ? '' : 's'}:\n  ${problems.join('\n  ')}`)
  return targets
}

/** The declared target names, sorted, as one phrase for an error message. */
export function declaredNames(targets) {
  return Object.keys(targets).sort().join(', ') || '(none)'
}

/** The declaration a task manifest names. A missing or undeclared target is refused with the declared list. */
export function targetOf(manifest, targets) {
  const name = manifest?.target
  if (typeof name !== 'string' || name === '') {
    throw new Error(`the task names no target; "target" is required. Declared targets: ${declaredNames(targets)}`)
  }
  if (!Object.hasOwn(targets, name)) {
    throw new Error(`the task names the target "${name}", which is not declared. Declared targets: ${declaredNames(targets)}`)
  }
  return targets[name]
}

/** The checkout: the declared variable when it is set, else the declared default. A leading `~/` is the home directory. */
export function repoPath(target, env = process.env, home = homedir()) {
  const fromEnv = env[target.repo.env]
  if (typeof fromEnv === 'string' && fromEnv !== '') return fromEnv
  const fallback = target.repo.default
  if (fallback === '~') return home
  if (fallback.startsWith('~/')) return join(home, fallback.slice(2))
  return fallback
}

/** Everything derived from a target lives here. */
export function cacheDir(root, target) {
  return join(root, '.cache', target.name)
}

const sha256 = text => createHash('sha256').update(text).digest('hex')

/**
 * The snapshot id of a starting commit: 12 hex digits of the commit, a dash, and 8 of the SHA-256
 * of the sorted, de-duplicated strip globs. `strip` is the union of the target's and the task's, so
 * a glob added to either gives another snapshot.
 *
 * @param {{ commit: string, strip?: string[] }} o
 */
export function snapshotId({ commit, strip = [] }) {
  if (!/^[0-9a-f]{40}$/.test(String(commit))) throw new Error(`a snapshot id needs a 40 digit commit, got "${commit}"`)
  const union = [...new Set(strip)].sort()
  return `${commit.slice(0, 12)}-${sha256(union.join('\n')).slice(0, 8)}`
}

/**
 * Where a task's snapshot lives. A task names one of `snapshot` (an id) or `base` (a commit, with
 * optional `strip` globs). Whether a named id is one the target defines is for catalog validation.
 *
 * @returns {{ id: string, dir: string }}
 */
export function snapshotOf({ root, target, manifest }) {
  const hasSnapshot = manifest?.snapshot !== undefined
  const hasBase = manifest?.base !== undefined
  if (hasSnapshot === hasBase) {
    throw new Error(`task ${manifest?.task ?? manifest?.id ?? '(unnamed)'} must name exactly one of "snapshot" and "base"`)
  }
  let id
  if (hasSnapshot) {
    id = manifest.snapshot
    if (typeof id !== 'string' || !SNAPSHOT_ID_PATTERN.test(id)) throw new Error(`task ${manifest.task ?? manifest.id ?? '(unnamed)'} names no usable snapshot`)
  } else {
    id = snapshotId({ commit: manifest.base, strip: [...target.strip, ...(manifest.strip ?? [])] })
  }
  return { id, dir: join(cacheDir(root, target), 'snapshots', id) }
}

/**
 * The environment an arm's `setup.sh` receives about the task's target (arm-recipes "Setup receives
 * the task's target", design D16): the name, the test runner and the project directory.
 */
export function targetVariables(target) {
  return {
    CHRONOMETER_TARGET: target.name,
    CHRONOMETER_TARGET_RUNNER: runnerOf(target),
    CHRONOMETER_TARGET_PROJECT_DIR: target.projectDir ?? '.'
  }
}

/** The runner name a target's tests run under. The adapters themselves arrive with lib/runners/. */
export function runnerOf(target) {
  if (!RUNNERS.includes(target?.runner)) {
    throw new Error(`target ${target?.name ?? '(unnamed)'}: runner "${target?.runner}" is not one of ${RUNNERS.join(', ')}`)
  }
  return target.runner
}

/** Every file under `dir`, as posix paths relative to it, sorted. `.git` and `node_modules` are not entered. */
function walk(dir) {
  const out = []
  const visit = relative => {
    let entries
    try {
      entries = readdirSync(join(dir, relative), { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const next = relative === '' ? entry.name : `${relative}/${entry.name}`
      if (entry.isDirectory()) {
        if (entry.name !== '.git' && entry.name !== 'node_modules') visit(next)
      } else if (entry.isFile()) out.push(next)
    }
  }
  if (statSync(dir, { throwIfNoEntry: false })?.isDirectory()) visit('')
  return out.sort()
}

/** The runnable test files a snapshot holds: its files that match the target's `testFiles`. */
export function testFilesIn({ target, snapshotDir }) {
  return walk(snapshotDir).filter(path => matchesAny(target.testFiles, path))
}

/** Every test path a snapshot holds, fixtures and helpers included: its files that match the target's `testPaths`. */
export function testPathsIn({ target, snapshotDir }) {
  return walk(snapshotDir).filter(path => matchesAny(target.testPaths, path))
}

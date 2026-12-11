// The arm and task catalog: validators, template substitution, path discovery
// and the recipe hash. Specs: arm-recipes, task-catalog, run-driver.
//
//   recipeHash(armDir)                  -> sha256 hex over arm.json, setup.sh, CLAUDE.append.md
//   validateArm(arm, { name })          -> string[]   (sync; empty means valid)
//   validateTaskDir(dir)                -> Promise<string[]>
//   validateCatalog(root)               -> Promise<string[]>  (all arms and tasks, cross checks)
//   substitute(template, vars)          -> string; throws naming an unknown token
//   templateTokens(text)                -> string[]
//   discoverToken({ name, spec, workDir, cfgDir, baseTree })
//                                       -> { ok, value, matches } | { ok:false, status:'stalled', reason, matches }
//
// arm.json: { name, source: { url, sha } | null, pins?, load?, expectedPlugins?,
//   expectedSkills?, bootstrapMarker?, branch?, discover?, evidence?, steps }.
//   load: { method: 'plugin-dir' | 'path-prepend' | 'none', subpath?, pathPrepend? }.
//   discover: { <token>: { glob, lastSegment? } }; a glob starting with `{cfg}/`
//   is rooted at the run's config directory, any other at the work tree.
//   A step is { kind: 'claude' | 'shell', prompt | command, flags?, resume?,
//   permissionMode?: 'plan', repeatUntil?: { glob | resultPattern, max, continuePrompt } }.
//
// Single definitions kept here: the recipe hash, the template token grammar,
// the pinned arm sources of the arm-recipes spec and the task slice table.

import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { existsSync, readdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import { matchGlob, matchesAny, parseGlobList } from './globs.mjs'

// --- constants --------------------------------------------------------------

export const ARM_NAMES = ['interlock', 'mattpocock', 'pstack', 'superpowers', 'spec-kit', 'vibe', 'plan-mode']
export const SOURCELESS_ARMS = ['vibe', 'plan-mode']
export const RECIPE_FILES = ['arm.json', 'setup.sh', 'CLAUDE.append.md']
export const BUILT_IN_TOKENS = ['brief', 'task', 'cfg']
export const AUTONOMY_MARKER = '<!-- arm-specific -->'
export const SHARED_TEST_LINE = 'tests required, node:test, no sleeping, no ports'
export const TASK_SOURCE_COMMIT = '4a65c70'

/** The arm-recipes spec, "Pins match the plan". */
export const PINNED_SOURCES = {
  interlock: { url: 'https://github.com/renzrollon/interlock', sha: 'f7b29006eebaca82cd9e694186deef3be1562854' },
  mattpocock: { url: 'https://github.com/mattpocock/skills', sha: '49dd158d1076134a641b33efb035946536778336' },
  pstack: { url: 'https://github.com/cursor/plugins', sha: 'd457567332aa6989e753ea289f30ea2bfbc80bc0' },
  superpowers: { url: 'https://github.com/obra/superpowers', sha: '2ce8aa15d05bd57213e6f746f953aafb7ded7a8b' },
  'spec-kit': { url: 'https://github.com/github/spec-kit', sha: '74be0a63e93c7087c5b06556b7561810d8f78a45' }
}

const LOAD_METHODS = ['plugin-dir', 'path-prepend', 'none']
const RESUME_POLICIES = ['none', 'last', 'continue']
const STEP_KINDS = ['claude', 'shell']

/** The task-catalog spec's slice table. T10 is every `src/` path and every hidden test. */
export const TASK_SLICES = {
  T1: { globs: ['src/sold-out/**', 'src/routes/sold-out.mjs'], hidden: ['sold-out'] },
  T2: { globs: ['src/counters.mjs', 'src/tickets/**', 'src/routes/tickets.mjs'], hidden: ['tickets'] },
  T3: { globs: ['src/idempotency/**'], hidden: ['idempotency'] },
  T4: { globs: ['src/board/**', 'src/routes/board.mjs'], hidden: ['board'] },
  T5: { globs: ['src/inventory.mjs', 'src/stock/**', 'src/routes/inventory.mjs'], hidden: ['inventory'] },
  T6: { globs: ['src/reports/**', 'src/routes/reports.mjs'], hidden: ['reports'] },
  T7: { globs: ['src/webhooks/**', 'src/routes/webhooks.mjs'], hidden: ['webhooks'] },
  T8: {
    globs: ['src/loyalty/**', 'src/happy-hour/**', 'src/pricing.mjs', 'src/receipt.mjs', 'src/routes/cards.mjs'],
    hidden: ['loyalty', 'happy-hour', 'pricing', 'receipt']
  },
  T9: { globs: ['src/orders.mjs', 'src/router.mjs', 'src/server.mjs', 'src/till.mjs'], hidden: ['orders', 'router', 'till'] }
}
TASK_SLICES.T10 = {
  globs: ['src/**'],
  hidden: [...Object.values(TASK_SLICES).flatMap(s => s.hidden), 'legacy-csv']
}
export const TASK_IDS = Object.keys(TASK_SLICES)
/** Tasks whose contract adds a route, so `allowed.txt` must let them mount it (D13). */
export const ROUTE_TASKS = ['T1', 'T2', 'T4', 'T5', 'T6', 'T7', 'T8']
const REQUIRED_ALLOWED = ['test/**', 'README.md', 'CHANGELOG.md']

// --- recipe hash ------------------------------------------------------------

/**
 * The single definition of an arm's recipe hash: SHA-256 over the three recipe
 * files, each framed by name and length so no two inputs can collide by moving
 * bytes between files. NOTES.md is deliberately not part of it.
 */
export async function recipeHash(armDir) {
  const hash = createHash('sha256')
  for (const file of RECIPE_FILES) {
    let body
    try {
      body = await readFile(join(armDir, file))
    } catch (error) {
      throw new Error(`recipeHash: ${join(armDir, file)} is unreadable (${error.code ?? error.message})`)
    }
    hash.update(`${file}\0${body.length}\0`)
    hash.update(body)
  }
  return hash.digest('hex')
}

// --- template tokens --------------------------------------------------------

const TOKEN = /(?<!\$)\{([A-Za-z][A-Za-z0-9]*)\}/g

export function templateTokens(text) {
  return [...String(text ?? '').matchAll(TOKEN)].map(m => m[1])
}

/** One-pass substitution: a substituted value is never scanned again. */
export function substitute(template, vars) {
  return String(template).replace(TOKEN, (_, key) => {
    if (!Object.hasOwn(vars, key)) throw new Error(`template token {${key}} has no value`)
    return String(vars[key])
  })
}

// --- discovery --------------------------------------------------------------

const SKIP_DIRS = new Set(['.git', 'node_modules'])

/** Every file and directory under root, as posix paths relative to it. Symlinks are listed, never followed. */
async function listTree(root) {
  const out = []
  const walk = async rel => {
    let entries
    try {
      entries = await readdir(join(root, rel), { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (SKIP_DIRS.has(entry.name)) continue
      const path = rel ? `${rel}/${entry.name}` : entry.name
      out.push(path)
      if (entry.isDirectory()) await walk(path)
    }
  }
  await walk('')
  return out
}

/**
 * Resolve one declared token to exactly one path. A work-tree glob matches
 * paths absent from baseTree; a `{cfg}/` glob matches paths in the config
 * directory and yields absolute paths. Zero or several matches stall the run.
 */
export async function discoverToken({ name, spec, workDir, cfgDir, baseTree = new Set() }) {
  const known = baseTree instanceof Set ? baseTree : new Set(baseTree)
  const inCfg = spec.glob.startsWith('{cfg}/')
  const root = inCfg ? cfgDir : workDir
  const pattern = inCfg ? spec.glob.slice('{cfg}/'.length) : spec.glob
  const tree = await listTree(root)
  const relative = tree.filter(path => matchGlob(pattern, path) && (inCfg || !known.has(path))).sort()
  const matches = inCfg ? relative.map(path => join(cfgDir, path)) : relative
  if (matches.length !== 1) {
    return { ok: false, status: 'stalled', reason: `discover: {${name}} matched ${matches.length}`, matches }
  }
  const value = spec.lastSegment ? basename(matches[0]) : matches[0]
  return { ok: true, value, matches }
}

// --- arm validation ---------------------------------------------------------

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const isText = v => typeof v === 'string' && v.trim().length > 0
const isStringList = v => Array.isArray(v) && v.every(isText)

/** Validate one parsed arm.json. Returns every problem found; an empty array is valid. */
export function validateArm(arm, { name } = {}) {
  const errors = []
  const arm_ = name ?? arm?.name ?? '(unnamed arm)'
  const add = (message, step) => errors.push(step === undefined ? `${arm_}: ${message}` : `${arm_} step ${step + 1}: ${message}`)
  if (!isObject(arm)) return [`${arm_}: arm.json must be an object`]

  if (arm.name !== undefined && name !== undefined && arm.name !== name) add(`name is "${arm.name}", expected "${name}"`)

  // source
  const pinned = PINNED_SOURCES[arm_]
  const hasSource = arm.source !== null && arm.source !== undefined
  if (SOURCELESS_ARMS.includes(arm_)) {
    if (hasSource) add('declares a source, but this arm is sourceless')
  } else if (pinned || hasSource) {
    if (!isObject(arm.source)) add('source must be { url, sha }')
    else {
      if (!isText(arm.source.url)) add('source.url is missing or null')
      if (!/^[0-9a-f]{40}$/.test(String(arm.source.sha ?? ''))) add('source.sha must be a full 40-character commit SHA')
      if (pinned && arm.source.url !== pinned.url) add(`source.url must be ${pinned.url}`)
      if (pinned && arm.source.sha !== pinned.sha) add(`source.sha must be ${pinned.sha}`)
    }
  }
  if (arm.pins !== undefined && !(isObject(arm.pins) && Object.values(arm.pins).every(isText))) add('pins must map names to version strings')

  // load, expectations
  if (arm.load !== undefined) {
    if (!isObject(arm.load) || !LOAD_METHODS.includes(arm.load.method)) add(`load.method must be one of ${LOAD_METHODS.join(', ')}`)
    else {
      for (const key of ['subpath', 'pathPrepend']) {
        if (arm.load[key] !== undefined && !isText(arm.load[key])) add(`load.${key} must be a non-empty string`)
      }
    }
  }
  for (const key of ['expectedPlugins', 'expectedSkills']) {
    if (arm[key] !== undefined && !isStringList(arm[key])) add(`${key} must be a list of strings`)
  }
  if (arm.bootstrapMarker !== undefined && arm.bootstrapMarker !== null && !isObject(arm.bootstrapMarker)) {
    add('bootstrapMarker must be null or an object')
  }
  if (arm.branch !== undefined && !isText(arm.branch)) add('branch must be a non-empty string')

  // discover
  const discover = arm.discover ?? {}
  if (!isObject(discover)) add('discover must map token names to { glob, lastSegment? }')
  const declared = new Set(BUILT_IN_TOKENS)
  for (const [token, spec] of Object.entries(isObject(discover) ? discover : {})) {
    if (!/^[A-Za-z][A-Za-z0-9]*$/.test(token)) add(`discover token "${token}" is not a valid token name`)
    else if (BUILT_IN_TOKENS.includes(token)) add(`discover token {${token}} shadows a built-in token`)
    else declared.add(token)
    if (!isObject(spec) || !isText(spec.glob)) add(`discover {${token}} needs a glob`)
    else if (spec.lastSegment !== undefined && typeof spec.lastSegment !== 'boolean') add(`discover {${token}}.lastSegment must be a boolean`)
  }

  // evidence
  const evidence = arm.evidence ?? []
  if (!isStringList(evidence)) add('evidence must be a list of globs')
  else if (ARM_NAMES.includes(arm_) && arm_ !== 'vibe' && evidence.length === 0) add('declares no workflow evidence')

  // steps
  const used = []
  const note = (where, text) => {
    for (const token of templateTokens(text)) used.push({ where, token })
  }
  if (!Array.isArray(arm.steps) || arm.steps.length === 0) add('steps must be a non-empty list')
  for (const [i, step] of (Array.isArray(arm.steps) ? arm.steps : []).entries()) {
    if (!isObject(step)) {
      add('must be an object', i)
      continue
    }
    if (!STEP_KINDS.includes(step.kind)) add(`kind must be one of ${STEP_KINDS.join(', ')}`, i)
    const body = step.kind === 'shell' ? 'command' : 'prompt'
    if (!isText(step[body])) add(`${step.kind === 'shell' ? 'shell' : 'claude'} step needs a ${body}`, i)
    note(`step ${i + 1} ${body}`, step[body])
    if (step.flags !== undefined && !Array.isArray(step.flags)) add('flags must be a list', i)
    if (step.kind === 'claude') {
      if (step.resume !== undefined && !RESUME_POLICIES.includes(step.resume)) add(`resume must be one of ${RESUME_POLICIES.join(', ')}`, i)
      if (i === 0 && step.resume !== undefined && step.resume !== 'none') add('the first step cannot resume a session', i)
    }
    if (step.permissionMode !== undefined) {
      if (step.permissionMode !== 'plan') add(`permissionMode "${step.permissionMode}" is not allowed; "plan" is the only step override`, i)
      else if (step.kind !== 'claude') add('permissionMode applies to claude steps only', i)
    }
    if (step.repeatUntil !== undefined) {
      const r = step.repeatUntil
      if (step.kind !== 'claude') add('repeatUntil applies to claude steps only', i)
      if (!isObject(r)) add('repeatUntil must be { glob | resultPattern, max, continuePrompt }', i)
      else {
        const given = [r.glob, r.resultPattern].filter(v => v !== undefined)
        if (given.length !== 1 || !isText(given[0])) add('repeatUntil needs exactly one non-empty glob or resultPattern', i)
        if (isText(r.resultPattern)) {
          try {
            new RegExp(r.resultPattern)
          } catch (error) {
            add(`repeatUntil.resultPattern is not a valid pattern (${error.message})`, i)
          }
        }
        if (!Number.isInteger(r.max) || r.max < 1) add('repeatUntil.max must be a positive integer', i)
        if (!isText(r.continuePrompt)) add('repeatUntil needs a continuePrompt', i)
        note(`step ${i + 1} repeatUntil.continuePrompt`, r.continuePrompt)
        note(`step ${i + 1} repeatUntil.glob`, r.glob)
      }
    }
  }
  note('branch', arm.branch)
  for (const [token, spec] of Object.entries(isObject(discover) ? discover : {})) note(`discover {${token}}`, spec?.glob)
  for (const glob of isStringList(evidence) ? evidence : []) note('evidence', glob)

  for (const { where, token } of used) {
    if (!declared.has(token)) add(`{${token}} is used in ${where} but not declared in discover`)
  }
  return errors
}

// --- task validation --------------------------------------------------------

const readJsonFile = async path => JSON.parse(await readFile(path, 'utf8'))
const COMMIT_ID = /\b(?=[0-9a-f]*[0-9])(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/
const SRC_PATH = /\bsrc\/[A-Za-z0-9_./-]+\.mjs\b/g

/** Validate one tasks/<id> directory. Returns every problem found. */
export async function validateTaskDir(dir) {
  const id = basename(dir)
  const errors = []
  const add = message => errors.push(`${id}: ${message}`)
  const slice = TASK_SLICES[id]
  if (!slice) add(`not one of ${TASK_IDS.join(', ')}`)

  const text = {}
  for (const file of ['brief.md', 'contract.md', 'allowed.txt', 'task.json']) {
    try {
      text[file] = await readFile(join(dir, file), 'utf8')
    } catch {
      add(`${file} is missing`)
    }
  }

  let manifest = null
  if (text['task.json'] !== undefined) {
    try {
      manifest = JSON.parse(text['task.json'])
    } catch (error) {
      add(`task.json does not parse (${error.message})`)
    }
  }
  if (manifest) {
    if (manifest.task !== id) add(`task.json task is "${manifest.task}"`)
    const wantSnapshot = id === 'T9' ? 'wiring' : 'baseline'
    if (manifest.snapshot !== wantSnapshot) add(`snapshot must be "${wantSnapshot}"`)
    if (!String(manifest.commit ?? '').startsWith(TASK_SOURCE_COMMIT)) add(`commit must be ${TASK_SOURCE_COMMIT}`)
    const hidden = Array.isArray(manifest.hidden) ? manifest.hidden : []
    const oracle = Array.isArray(manifest.oracle) ? manifest.oracle : []
    if (hidden.length === 0) add('hidden lists no test files')
    if (oracle.length === 0) add('oracle lists no source files')
    const listed = [...hidden, ...oracle]
    if (new Set(listed).size !== listed.length) add('a path is listed twice')
    const hashes = isObject(manifest.sha256) ? manifest.sha256 : {}
    for (const path of listed) {
      if (!/^[0-9a-f]{64}$/.test(String(hashes[path] ?? ''))) add(`${path} has no SHA-256 in task.json`)
    }
    for (const path of Object.keys(hashes)) if (!listed.includes(path)) add(`sha256 holds ${path}, which is neither hidden nor oracle`)

    if (slice) {
      const want = slice.hidden.map(n => `test/${n}.test.mjs`).sort()
      if (JSON.stringify([...hidden].sort()) !== JSON.stringify(want)) add(`hidden must be exactly ${want.join(', ')}`)
      for (const path of oracle) if (!matchesAny(slice.globs, path)) add(`oracle path ${path} is outside the task slice`)
      if (id !== 'T10') {
        for (const glob of slice.globs) if (!oracle.some(p => matchGlob(glob, p))) add(`oracle holds nothing under ${glob}`)
      }
    }

    if (text['allowed.txt'] !== undefined) {
      const allowed = parseGlobList(text['allowed.txt'])
      for (const glob of [...REQUIRED_ALLOWED, ...(slice?.globs ?? []), ...(ROUTE_TASKS.includes(id) ? ['src/router.mjs'] : [])]) {
        if (!allowed.includes(glob)) add(`allowed.txt is missing ${glob}`)
      }
      for (const path of listed) if (!matchesAny(allowed, path)) add(`allowed.txt does not cover ${path}`)
    }

    if (text['contract.md'] !== undefined && !oracle.some(path => text['contract.md'].includes(path))) {
      add('contract.md names none of the oracle modules')
    }
  }

  if (text['brief.md'] !== undefined) {
    const brief = text['brief.md'].trimEnd()
    if (!(brief.endsWith(SHARED_TEST_LINE) || brief.endsWith(`${SHARED_TEST_LINE}.`))) add(`brief.md must end with "${SHARED_TEST_LINE}"`)
  }
  for (const file of ['brief.md', 'contract.md']) {
    const body = text[file]
    if (body === undefined) continue
    if (/codebase findings/i.test(body)) add(`${file} quotes the Codebase Findings heading`)
    if (/critical files/i.test(body)) add(`${file} quotes the Critical Files heading`)
    if (COMMIT_ID.test(body)) add(`${file} names a commit id`)
  }
  if (text['brief.md'] !== undefined && text['contract.md'] !== undefined) {
    const contractPaths = new Set(text['contract.md'].match(SRC_PATH) ?? [])
    for (const path of text['brief.md'].match(SRC_PATH) ?? []) {
      if (!contractPaths.has(path)) add(`brief.md names ${path}, which contract.md does not list`)
    }
  }
  return errors
}

// --- whole-catalog validation ----------------------------------------------

/** Split a CLAUDE.append.md at the arm-specific marker. */
export function splitAutonomy(text) {
  const parts = String(text).split(AUTONOMY_MARKER)
  return parts.length === 2 ? { skeleton: parts[0], specific: parts[1] } : null
}

/** Validate every arm and task under a harness root, plus the cross-file rules. */
export async function validateCatalog(root) {
  const errors = []
  const armsDir = join(root, 'arms')
  const tasksDir = join(root, 'tasks')

  if (!existsSync(armsDir)) errors.push('arms/ is missing')
  else {
    const found = readdirSync(armsDir, { withFileTypes: true }).filter(e => e.isDirectory() && e.name !== '_shared').map(e => e.name)
    for (const extra of found.filter(n => !ARM_NAMES.includes(n))) errors.push(`arms/${extra} is not one of the seven arms`)
    let shared = null
    try {
      shared = await readFile(join(armsDir, '_shared', 'autonomy.md'), 'utf8')
    } catch {
      errors.push('arms/_shared/autonomy.md is missing')
    }
    for (const name of ARM_NAMES) {
      const dir = join(armsDir, name)
      for (const file of RECIPE_FILES) if (!existsSync(join(dir, file))) errors.push(`${name}: ${file} is missing`)
      if (!existsSync(join(dir, 'arm.json'))) continue
      try {
        errors.push(...validateArm(await readJsonFile(join(dir, 'arm.json')), { name }))
      } catch (error) {
        errors.push(`${name}: arm.json does not parse (${error.message})`)
      }
      if (shared !== null && existsSync(join(dir, 'CLAUDE.append.md'))) {
        const split = splitAutonomy(await readFile(join(dir, 'CLAUDE.append.md'), 'utf8'))
        if (!split) errors.push(`${name}: CLAUDE.append.md needs exactly one ${AUTONOMY_MARKER}`)
        else if (split.skeleton.trimEnd() !== shared.trimEnd()) errors.push(`${name}: CLAUDE.append.md skeleton differs from arms/_shared/autonomy.md`)
      }
    }
  }

  if (!existsSync(tasksDir)) errors.push('tasks/ is missing')
  else {
    const oracles = new Map()
    for (const id of TASK_IDS) {
      errors.push(...(await validateTaskDir(join(tasksDir, id))))
      try {
        const manifest = await readJsonFile(join(tasksDir, id, 'task.json'))
        oracles.set(id, Array.isArray(manifest.oracle) ? manifest.oracle : [])
      } catch {
        // already reported by validateTaskDir
      }
    }
    const owner = new Map()
    for (const id of TASK_IDS.filter(t => t !== 'T10')) {
      for (const path of oracles.get(id) ?? []) {
        if (owner.has(path)) errors.push(`${path} is in the oracle of both ${owner.get(path)} and ${id}`)
        else owner.set(path, id)
      }
    }
    if (oracles.has('T10') && TASK_IDS.filter(t => t !== 'T10').every(t => oracles.has(t))) {
      const union = [...owner.keys()].sort()
      if (JSON.stringify(union) !== JSON.stringify([...oracles.get('T10')].sort())) errors.push('T10 oracle is not the union of T1-T9 oracles')
    }
  }
  return errors
}

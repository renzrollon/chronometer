// The arm and task catalog: validators, template substitution, path discovery
// and the recipe hash. Specs: arm-recipes, task-catalog, run-driver.
//
//   recipeHash(armDir)                  -> sha256 hex over arm.json, setup.sh, CLAUDE.append.md
//   validateArm(arm, { name })          -> string[]   (sync; empty means valid)
//   listTaskIds(root)                   -> string[]  (the directories under <root>/tasks, the catalog)
//   validateTaskDir(dir, { root?, targets? }) -> Promise<string[]>
//   specBackedProblems(manifest, target) -> string[]  (the `specBacked` key of a task.json, without the task id)
//   validateCatalog(root)               -> Promise<string[]>  (all arms, declarations and tasks, cross checks)
//   substitute(template, vars)          -> string; throws naming an unknown token
//   templateTokens(text)                -> string[]
//   discoverToken({ name, spec, workDir, cfgDir, baseTree })
//                                       -> { ok, value, matches } | { ok:false, status:'stalled', reason, matches }
//
// arm.json: { name, source: { url, sha } | null, pins?, load?, expectedPlugins?,
//   expectedSkills?, bootstrapMarker?, branch?, discover?, evidence?, taskList?, probes?, commits?, steps }.
//   commits: boolean, whether the arm's workflow commits its own work.
//   probes: readiness probe ids the arm depends on. taskList: one glob whose files hold the
//   arm's task checklist; it needs evidence, or it would never be read.
//   load: { method: 'plugin-dir' | 'path-prepend' | 'none', subpath?, pathPrepend? }.
//   discover: { <token>: { glob, lastSegment?, exclude? } }; a glob starting with `{cfg}/`
//   is rooted at the run's config directory, any other at the work tree. `exclude` lists globs,
//   in the same root, whose matches are never a candidate (OpenSpec's openspec/changes/archive).
//   A step is { kind: 'claude' | 'shell', stage?, prompt | command, flags?, resume?,
//   permissionMode?: 'plan', repeatUntil?: { glob | resultPattern | tasksChecked, max, continuePrompt } }.
//   tasksChecked is a glob, rooted as a discover glob is, met when every task list it matches is
//   fully checked.
//
// Single definitions kept here: the recipe hash, the template token grammar and
// the pinned arm sources of the arm-recipes spec. The task catalog is open: every
// directory under tasks/ is a task, checked against the target its task.json names.
// Facts about one target live in targets/<name>/rules.mjs, loaded from the code
// repository only; kettle's slice table is re-exported below.

import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { existsSync, readdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { matchGlob, matchesAny, parseGlobList } from './globs.mjs'
import { READINESS_PROBE_IDS } from './probe-ids.mjs'
import { CODE_ROOT, RESERVED_TASK_IDS, declaredNames, readTargetDeclarations } from './targets.mjs'

// Kettle's task facts live in its rules module. The catalog's ids are `listTaskIds(root)`.
export { ROUTE_TASKS, TASK_SLICES, TASK_SOURCE_COMMIT } from '../targets/kettle/rules.mjs'

// --- constants --------------------------------------------------------------

export const ARM_NAMES = ['interlock', 'mattpocock', 'pstack', 'superpowers', 'spec-kit', 'vibe', 'plan-mode', 'openspec']
export const SOURCELESS_ARMS = ['vibe', 'plan-mode', 'openspec']
export const RECIPE_FILES = ['arm.json', 'setup.sh', 'CLAUDE.append.md']
export const BUILT_IN_TOKENS = ['brief', 'task', 'cfg']
export const AUTONOMY_MARKER = '<!-- arm-specific -->'

/** The arm-recipes spec, "Pins match the plan". */
export const PINNED_SOURCES = {
  interlock: { url: 'https://github.com/renzrollon/interlock', sha: '65381688fe34130fd996839c5d6f2116e91b9cb9' },
  mattpocock: { url: 'https://github.com/mattpocock/skills', sha: '49dd158d1076134a641b33efb035946536778336' },
  pstack: { url: 'https://github.com/cursor/plugins', sha: 'd457567332aa6989e753ea289f30ea2bfbc80bc0' },
  superpowers: { url: 'https://github.com/obra/superpowers', sha: '2ce8aa15d05bd57213e6f746f953aafb7ded7a8b' },
  'spec-kit': { url: 'https://github.com/github/spec-kit', sha: '74be0a63e93c7087c5b06556b7561810d8f78a45' }
}

const LOAD_METHODS = ['plugin-dir', 'path-prepend', 'none']
const RESUME_POLICIES = ['none', 'last', 'continue']
const STEP_KINDS = ['claude', 'shell']

/** A task id starts with a letter or digit and holds letters, digits, `_` and `-`. */
export const TASK_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/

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
  const excluded = (spec.exclude ?? []).map(glob => (inCfg && glob.startsWith('{cfg}/') ? glob.slice('{cfg}/'.length) : glob))
  const relative = tree
    .filter(path => matchGlob(pattern, path) && (inCfg || !known.has(path)) && !excluded.some(glob => matchGlob(glob, path)))
    .sort()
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
  if (!isObject(discover)) add('discover must map token names to { glob, lastSegment?, exclude? }')
  const declared = new Set(BUILT_IN_TOKENS)
  for (const [token, spec] of Object.entries(isObject(discover) ? discover : {})) {
    if (!/^[A-Za-z][A-Za-z0-9]*$/.test(token)) add(`discover token "${token}" is not a valid token name`)
    else if (BUILT_IN_TOKENS.includes(token)) add(`discover token {${token}} shadows a built-in token`)
    else declared.add(token)
    if (!isObject(spec) || !isText(spec.glob)) add(`discover {${token}} needs a glob`)
    else if (spec.lastSegment !== undefined && typeof spec.lastSegment !== 'boolean') add(`discover {${token}}.lastSegment must be a boolean`)
    if (isObject(spec) && spec.exclude !== undefined && !isStringList(spec.exclude)) add(`discover {${token}}.exclude must be a list of globs`)
  }

  // evidence
  const evidence = arm.evidence ?? []
  if (!isStringList(evidence)) add('evidence must be a list of globs')
  else if (ARM_NAMES.includes(arm_) && arm_ !== 'vibe' && evidence.length === 0) add('declares no workflow evidence')

  // probes: only a readiness probe, whose verdict records a pass, may be declared
  if (arm.probes !== undefined) {
    if (!Array.isArray(arm.probes)) add('probes must be a list of readiness probe ids')
    else {
      for (const probe of arm.probes) {
        if (!READINESS_PROBE_IDS.includes(probe)) {
          add(`probes lists ${JSON.stringify(probe)}, which is not a readiness probe (${READINESS_PROBE_IDS.join(', ')})`)
        }
      }
    }
  }

  // commits: a boolean only; absent means the arm does not declare it
  if (arm.commits !== undefined && typeof arm.commits !== 'boolean') add('commits must be a boolean')

  // taskList: one glob, read only through the evidence check
  const hasTaskList = arm.taskList !== undefined
  if (hasTaskList) {
    if (!isText(arm.taskList)) add('taskList must be one non-empty glob')
    else if (isStringList(evidence) && evidence.length === 0) add('declares a taskList and no workflow evidence, so the list would never be read')
  }

  // steps
  const used = []
  const stages = []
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
    if (step.stage !== undefined) {
      if (!isText(step.stage)) add('stage must be a non-empty string', i)
      else if (stages.includes(step.stage)) add(`stage ${JSON.stringify(step.stage)} repeats an earlier step's stage`, i)
      else stages.push(step.stage)
    }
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
      if (!isObject(r)) add('repeatUntil must be { glob | resultPattern | tasksChecked, max, continuePrompt }', i)
      else {
        const given = [r.glob, r.resultPattern, r.tasksChecked].filter(v => v !== undefined)
        if (given.length !== 1 || !isText(given[0])) add('repeatUntil needs exactly one non-empty glob, resultPattern or tasksChecked', i)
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
        note(`step ${i + 1} repeatUntil.tasksChecked`, r.tasksChecked)
      }
    }
  }
  if (Array.isArray(arm.steps) && arm.steps.some(isObject)) {
    const named = arm.steps.filter(step => isObject(step) && step.stage !== undefined).length
    if (named > 0 && named < arm.steps.length) add('names a stage on some steps and not all; name every step or none')
  }
  note('branch', arm.branch)
  for (const [token, spec] of Object.entries(isObject(discover) ? discover : {})) note(`discover {${token}}`, spec?.glob)
  for (const glob of isStringList(evidence) ? evidence : []) note('evidence', glob)
  if (hasTaskList && isText(arm.taskList)) note('taskList', arm.taskList)

  for (const { where, token } of used) {
    if (!declared.has(token)) add(`{${token}} is used in ${where} but not declared in discover`)
  }
  return errors
}

// --- task validation --------------------------------------------------------

const readJsonFile = async path => JSON.parse(await readFile(path, 'utf8'))
const COMMIT_ID = /\b(?=[0-9a-f]*[0-9])(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/
const FULL_COMMIT = /^[0-9a-f]{40}$/
const SOURCE_COMMIT = /^[0-9a-f]{7,40}$/
// A path-looking token with a file extension: segments of word characters, `.`, `@`, `~` and `-`.
const PATH_TOKEN = /[A-Za-z0-9_@~-][A-Za-z0-9_@~.-]*(?:\/[A-Za-z0-9_@~-][A-Za-z0-9_@~.-]*)+/g

/** The source paths of the target a text names: path-looking tokens with an extension that match `sourcePaths`. */
function sourcePathsIn(text, target) {
  const found = []
  for (const token of String(text).match(PATH_TOKEN) ?? []) {
    const path = token.replace(/\.+$/, '')
    if (/\.[A-Za-z0-9]+$/.test(path) && matchesAny(target.sourcePaths, path)) found.push(path)
  }
  return found
}

// --- name-only contracts and open tasks ---------------------------------------
// Spec: task-catalog (Name-only contracts; Open tasks; Open briefs; Interface notes; Behaviours
// are declared; Spec-backed tasks). The name-only rule moved here from targets/griddle/rules.mjs so
// that griddle's detailed tasks and every open task answer to one function.

export const MAX_WORDS_OUTSIDE_CODE = 12
export const MAX_BRIEF_WORDS = 250
export const MAX_NOTE_ITEMS = 8
// A code span of an interface note holds a name: an address is a method and a path, two words.
export const MAX_NOTE_SPAN_WORDS = 3
export const MIN_BEHAVIOURS = 6
export const MAX_BEHAVIOURS = 12
// A spec-backed task may declare more, and the kind `established` beside stated and implied: a rule
// that rests on what the tree without its living specs establishes, not on the brief.
export const MAX_SPEC_BACKED_BEHAVIOURS = 20
export const ESTABLISHED = 'established'
export const KIND_PAIRS = Object.freeze([Object.freeze(['stated', 'implied']), Object.freeze(['reported', 'unreported'])])

const HEADING = /^#{1,6}\s/
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/
const CODE_SPAN = /`[^`\n]+`/g
const SIGNATURE_SPAN = /`[^`\n]*[A-Za-z_$][\w$]*\s*\([^`\n]*`/
const CODE_PATH = /[A-Za-z0-9_@~-][A-Za-z0-9_@~.-]*(?:\/[A-Za-z0-9_@~-][A-Za-z0-9_@~.-]*)*\.(?:mjs|cjs|js|jsx|ts|tsx|json|css|html|sh|sql|ya?ml)\b/g

/** Why a contract line is not a name-only line, or null when it is one. */
function nameOnlyLineProblem(line) {
  if (line.trim() === '' || HEADING.test(line)) return null
  const item = LIST_ITEM.exec(line)
  if (!item) return 'is not blank, a heading or a list item'
  const body = item[1]
  const hasCode = CODE_SPAN.test(body)
  CODE_SPAN.lastIndex = 0
  if (!hasCode) return 'is a list item with no code span'
  const words = wordsIn(body.replace(CODE_SPAN, ' '))
  if (words > MAX_WORDS_OUTSIDE_CODE) {
    return `has ${words} words outside code spans, more than ${MAX_WORDS_OUTSIDE_CODE}`
  }
  return null
}

/** The words of a text: tokens that hold a letter or a digit. */
function wordsIn(text) {
  return text.split(/\s+/).filter(token => /[\p{L}\p{N}]/u.test(token)).length
}

/**
 * The name-only rule over a contract text: every line is blank, a heading, or a list item with a
 * code span and at most twelve words outside code spans. Returns one message per bad line, each
 * starting `contract.md line <n> `, without a task id.
 */
export function nameOnlyProblems(contract) {
  const problems = []
  String(contract).split('\n').forEach((line, index) => {
    const problem = nameOnlyLineProblem(line)
    if (problem) problems.push(`contract.md line ${index + 1} ${problem}: ${JSON.stringify(line.trim().slice(0, 120))}`)
  })
  return problems
}

/** The kind pair a kind belongs to, or null. `established` stands beside stated and implied. */
function kindPairOf(kind) {
  if (kind === ESTABLISHED) return KIND_PAIRS[0]
  return KIND_PAIRS.find(pair => pair.includes(kind)) ?? null
}

// One folder name: it is joined into a path under a living-spec directory, so it may not leave it.
const CAPABILITY_NAME = /^(?!\.{1,2}$)[A-Za-z0-9._-]+$/

/**
 * What is wrong with a task's `specBacked` key, one message each, without a task id; none when the
 * task does not declare it. Asked of detailed tasks too, which may not declare it, and by the
 * precheck, which joins the names into paths without a catalog validation before it.
 */
export function specBackedProblems(manifest, target) {
  const { specBacked } = manifest
  if (specBacked === undefined) return []
  const problems = []
  const add = message => problems.push(message)
  if (manifest.style !== 'open') add('specBacked is allowed only on an open task ("style": "open")')
  if (!target.livingSpecDirs?.length) add(`specBacked names living specs, but the target ${target.name} declares no living-spec directory (livingSpecDirs)`)
  if (!isObject(specBacked)) {
    add(`specBacked must be an object with a list "capabilities", not ${JSON.stringify(specBacked)}`)
    return problems
  }
  const { capabilities } = specBacked
  if (!Array.isArray(capabilities)) add('specBacked.capabilities must be a list of the living-spec capabilities the behaviours fall under')
  else if (capabilities.length === 0) add('specBacked.capabilities is empty; name at least one capability')
  else {
    const seen = new Set()
    for (const name of capabilities) {
      if (typeof name !== 'string' || !CAPABILITY_NAME.test(name)) add(`specBacked.capabilities entry ${JSON.stringify(name)} is not a folder name; use letters, digits, -, _ and .`)
      else if (seen.has(name)) add(`specBacked.capabilities entry ${JSON.stringify(name)} is listed twice`)
      seen.add(name)
    }
  }
  return problems
}

/** The checks that only an open task answers to, on its parsed task.json and the four file bodies. */
async function openTaskProblems({ id, manifest, text, target, root, allowed }) {
  const errors = []
  const add = message => errors.push(`${id}: ${message}`)

  if (typeof text.brief === 'string') {
    const words = text.brief.replace(/^\s{0,3}#{1,6}\s+/gm, '').split(/\s+/).filter(Boolean).length
    if (words > MAX_BRIEF_WORDS) add(`brief.md has ${words} words, more than the ${MAX_BRIEF_WORDS} an open brief may hold`)
    if (text.brief.includes('`')) add('brief.md holds a backtick, so a code span or a code fence; an open brief names no code')
    for (const path of new Set(text.brief.match(CODE_PATH) ?? [])) add(`brief.md names the path ${path}; an open brief names no file`)
  }

  if (typeof text.contract === 'string') {
    const items = text.contract.split('\n').filter(line => LIST_ITEM.test(line))
    if (items.length < 1 || items.length > MAX_NOTE_ITEMS) {
      add(`contract.md holds ${items.length} list items; an interface note holds from 1 to ${MAX_NOTE_ITEMS}`)
    }
    for (const problem of nameOnlyProblems(text.contract)) add(problem)
    for (const path of new Set(sourcePathsIn(text.contract, target))) add(`contract.md names the source path ${path}; an interface note names no module`)
    text.contract.split('\n').forEach((line, index) => {
      if (SIGNATURE_SPAN.test(line)) add(`contract.md line ${index + 1} holds a code span with a signature: ${JSON.stringify(line.trim().slice(0, 120))}`)
      else {
        // The name-only rule counts no word inside a code span, so a note caps each span itself.
        const longest = Math.max(0, ...(line.match(CODE_SPAN) ?? []).map(span => wordsIn(span.slice(1, -1))))
        if (longest > MAX_NOTE_SPAN_WORDS) add(`contract.md line ${index + 1} holds a code span of ${longest} words; a span of an interface note holds a name, at most ${MAX_NOTE_SPAN_WORDS} words: ${JSON.stringify(line.trim().slice(0, 120))}`)
      }
    })
  }

  const behaviours = manifest.behaviours
  if (!isObject(behaviours)) add('behaviours must list the behaviours the hidden tests check, from an id to its kind')
  else {
    const ids = Object.keys(behaviours)
    const specBacked = manifest.specBacked !== undefined
    const max = specBacked ? MAX_SPEC_BACKED_BEHAVIOURS : MAX_BEHAVIOURS
    if (ids.length < MIN_BEHAVIOURS || ids.length > max) {
      const more = !specBacked && ids.length > max ? `, and only a spec-backed one (specBacked) up to ${MAX_SPEC_BACKED_BEHAVIOURS}` : ''
      add(`behaviours holds ${ids.length} ids; ${specBacked ? 'a spec-backed' : 'an open'} task declares from ${MIN_BEHAVIOURS} to ${max}${more}`)
    }
    for (const key of ids) if (!/^B[1-9]\d*$/.test(key)) add(`behaviour id ${JSON.stringify(key)} is not B<number>`)
    const kinds = new Set()
    for (const [key, kind] of Object.entries(behaviours)) {
      if (kind === ESTABLISHED && !specBacked) add(`behaviour ${key} has the kind "${ESTABLISHED}", which only a spec-backed task (specBacked) may give`)
      else if (kindPairOf(kind) === null) add(`behaviour ${key} has the kind ${JSON.stringify(kind)}; the kinds are ${KIND_PAIRS.map(pair => pair.join(' and ')).join(', or ')}`)
      else kinds.add(kind)
    }
    const pairs = new Set([...kinds].map(kind => kindPairOf(kind).join('/')))
    if (pairs.size > 1) add(`behaviours mix the kind pairs ${[...pairs].join(' and ')}; a task uses one pair`)
    else if (pairs.size === 1) {
      const pair = kindPairOf([...kinds][0])
      for (const kind of pair) if (!kinds.has(kind)) add(`behaviours hold no ${kind} behaviour; a task uses both kinds of its pair (${pair.join(', ')})`)
    }
  }

  if (manifest.entry !== undefined) {
    if (!isStringList(manifest.entry)) add('entry must be a list of paths')
    else if (allowed) for (const path of manifest.entry) if (!matchesAny(allowed, path)) add(`allowed.txt does not cover the entry file ${path}`)
  }

  if (manifest.alternate !== undefined) {
    if (!isText(manifest.alternate) || !TASK_ID_PATTERN.test(manifest.alternate)) add(`alternate must be a task id, not ${JSON.stringify(manifest.alternate)}`)
    else if (manifest.alternate === id) add('alternate names the task itself')
    else {
      let other = null
      try {
        other = await readJsonFile(join(root, 'tasks', manifest.alternate, 'task.json'))
      } catch {
        add(`alternate ${manifest.alternate} is not a task of the catalog`)
      }
      if (other && other.target !== manifest.target) add(`alternate ${manifest.alternate} belongs to the target ${other.target}, not ${manifest.target}`)
    }
  }
  return errors
}

const rulesCache = new Map()

/**
 * A target's rules module, or null when it has none. It is read from the code repository only,
 * never from a data root: a declaration in a fixture root cannot bring code with it.
 */
export async function loadRules(name) {
  if (rulesCache.has(name)) return rulesCache.get(name)
  const file = join(CODE_ROOT, 'targets', name, 'rules.mjs')
  const rules = existsSync(file) ? await import(pathToFileURL(file).href) : null
  rulesCache.set(name, rules)
  return rules
}

/** The catalog: every directory under `<root>/tasks`, in natural order (T2 before T10). Sorted, never validated here. */
export function listTaskIds(root) {
  let entries
  try {
    entries = readdirSync(join(root, 'tasks'), { withFileTypes: true })
  } catch {
    return []
  }
  return entries
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
}

/**
 * Validate one tasks/<id> directory. Returns every problem found. `root` is the harness root
 * (default: two levels above `dir`), whose declarations name the task's target; `targets` is the
 * already loaded declaration set, passed by the catalog so it is read once.
 */
export async function validateTaskDir(dir, { root = dirname(dirname(dir)), targets } = {}) {
  const id = basename(dir)
  const errors = []
  const add = message => errors.push(`${id}: ${message}`)
  const declared = targets ?? readTargetDeclarations(root).targets

  if (!TASK_ID_PATTERN.test(id)) add('is not a task id; use letters, digits, _ and -, starting with a letter or digit')
  if (RESERVED_TASK_IDS.includes(id)) add(`the name ${id} is reserved for the target's cache; rename the task directory`)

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
    if (manifest !== null && !isObject(manifest)) {
      add('task.json must be an object')
      manifest = null
    }
  }

  let target = null
  if (manifest) {
    if (manifest.task !== id) add(`task.json task is "${manifest.task}"`)

    const hasStyle = manifest.style !== undefined
    if (hasStyle && manifest.style !== 'open') add(`style is ${JSON.stringify(manifest.style)}; the one value it accepts is "open", or leave it out for a detailed task`)

    if (typeof manifest.target !== 'string' || manifest.target === '') add(`task.json names no target; "target" is required. Declared targets: ${declaredNames(declared)}`)
    else if (!Object.hasOwn(declared, manifest.target)) add(`task.json names the target "${manifest.target}", which is not declared. Declared targets: ${declaredNames(declared)}`)
    else target = declared[manifest.target]

    const hasSnapshot = manifest.snapshot !== undefined
    const hasBase = manifest.base !== undefined
    if (hasSnapshot === hasBase) add('task.json must name exactly one of "snapshot" and "base"')
    if (hasSnapshot) {
      if (!isText(manifest.snapshot)) add('snapshot must be a snapshot id')
      else if (target && !Object.hasOwn(target.snapshots ?? {}, manifest.snapshot)) {
        const defined = Object.keys(target.snapshots ?? {})
        add(`snapshot "${manifest.snapshot}" is not defined by target ${target.name}; it defines ${defined.length ? defined.join(', ') : 'none'}`)
      }
      if (manifest.strip !== undefined) add('strip is allowed only beside "base"')
    }
    if (hasBase && !FULL_COMMIT.test(String(manifest.base))) add('base must be a full 40-digit commit id')
    if (manifest.strip !== undefined && hasBase) {
      if (!isStringList(manifest.strip)) add('strip must be a list of globs')
    }
    if (!SOURCE_COMMIT.test(String(manifest.commit ?? ''))) add('commit must be the source commit that holds the oracle, a hex commit id')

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

    if (target) {
      for (const path of hidden) {
        if (!matchesAny(target.testPaths, path)) add(`hidden test ${path} is outside the test paths of target ${target.name} (${target.testPaths.join(', ')})`)
      }
      if (text['allowed.txt'] !== undefined) {
        const allowed = parseGlobList(text['allowed.txt'])
        for (const glob of target.requiredAllowed) {
          if (!allowed.includes(glob)) add(`allowed.txt is missing ${glob}`)
        }
        for (const path of listed) if (!matchesAny(allowed, path)) add(`allowed.txt does not cover ${path}`)
      }
      const open = manifest.style === 'open'
      if (open) {
        errors.push(...(await openTaskProblems({
          id,
          manifest,
          text: { brief: text['brief.md'], contract: text['contract.md'] },
          target,
          root,
          allowed: text['allowed.txt'] !== undefined ? parseGlobList(text['allowed.txt']) : null
        })))
      } else {
        for (const key of ['behaviours', 'entry', 'alternate']) {
          if (manifest[key] !== undefined) add(`${key} is allowed only on an open task ("style": "open")`)
        }
      }
      for (const problem of specBackedProblems(manifest, target)) add(problem)
      const rules = await loadRules(target.name)
      if (rules?.validateTask) {
        errors.push(...(await rules.validateTask({ id, manifest, text: { brief: text['brief.md'], contract: text['contract.md'], allowed: text['allowed.txt'] }, target })))
      }
    }
  }

  if (text['brief.md'] !== undefined && target) {
    const brief = text['brief.md'].trimEnd()
    if (!(brief.endsWith(target.briefLine) || brief.endsWith(`${target.briefLine}.`))) add(`brief.md must end with "${target.briefLine}"`)
  }
  for (const file of ['brief.md', 'contract.md']) {
    const body = text[file]
    if (body === undefined) continue
    if (/codebase findings/i.test(body)) add(`${file} quotes the Codebase Findings heading`)
    if (/critical files/i.test(body)) add(`${file} quotes the Critical Files heading`)
    if (COMMIT_ID.test(body)) add(`${file} names a commit id`)
  }
  if (text['brief.md'] !== undefined && text['contract.md'] !== undefined && target) {
    const contractPaths = new Set(sourcePathsIn(text['contract.md'], target))
    for (const path of sourcePathsIn(text['brief.md'], target)) {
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
    for (const extra of found.filter(n => !ARM_NAMES.includes(n))) errors.push(`arms/${extra} is not a registered arm`)
    let shared = null
    try {
      shared = await readFile(join(armsDir, '_shared', 'autonomy.md'), 'utf8')
    } catch {
      errors.push('arms/_shared/autonomy.md is missing')
    }
    const armPins = []
    for (const name of ARM_NAMES) {
      const dir = join(armsDir, name)
      for (const file of RECIPE_FILES) if (!existsSync(join(dir, file))) errors.push(`${name}: ${file} is missing`)
      if (!existsSync(join(dir, 'arm.json'))) continue
      try {
        const arm = await readJsonFile(join(dir, 'arm.json'))
        errors.push(...validateArm(arm, { name }))
        if (isObject(arm.pins)) armPins.push({ name, pins: arm.pins })
      } catch (error) {
        errors.push(`${name}: arm.json does not parse (${error.message})`)
      }
      if (shared !== null && existsSync(join(dir, 'CLAUDE.append.md'))) {
        const split = splitAutonomy(await readFile(join(dir, 'CLAUDE.append.md'), 'utf8'))
        if (!split) errors.push(`${name}: CLAUDE.append.md needs exactly one ${AUTONOMY_MARKER}`)
        else if (split.skeleton.trimEnd() !== shared.trimEnd()) errors.push(`${name}: CLAUDE.append.md skeleton differs from arms/_shared/autonomy.md`)
      }
    }
    // One binary on the runner serves every arm, so two arms may not pin one tool to two versions.
    const byTool = new Map()
    for (const { name, pins } of armPins) {
      for (const [tool, version] of Object.entries(pins)) {
        if (!byTool.has(tool)) byTool.set(tool, [])
        byTool.get(tool).push({ name, version })
      }
    }
    for (const [tool, holders] of byTool) {
      if (new Set(holders.map(h => h.version)).size > 1) {
        errors.push(`arms pin different ${tool} versions: ${holders.map(h => `${h.name} ${h.version}`).join(', ')}`)
      }
    }
  }

  const { targets, problems } = readTargetDeclarations(root)
  errors.push(...problems)
  for (const target of Object.values(targets)) {
    const snapshots = Object.keys(target.snapshots ?? {})
    if (snapshots.length === 0) continue
    const rules = await loadRules(target.name)
    if (typeof rules?.buildSnapshot !== 'function') {
      errors.push(`target ${target.name}: declares the snapshots ${snapshots.join(', ')} but targets/${target.name}/rules.mjs exports no buildSnapshot`)
    }
  }

  if (!existsSync(tasksDir)) errors.push('tasks/ is missing')
  else {
    const byTarget = new Map()
    for (const id of listTaskIds(root)) {
      errors.push(...(await validateTaskDir(join(tasksDir, id), { root, targets })))
      let manifest
      try {
        manifest = await readJsonFile(join(tasksDir, id, 'task.json'))
      } catch {
        continue // already reported by validateTaskDir
      }
      const name = manifest?.target
      if (typeof name !== 'string' || !Object.hasOwn(targets, name)) continue
      if (!byTarget.has(name)) byTarget.set(name, [])
      byTarget.get(name).push({ id, manifest })
    }
    for (const [name, tasks] of byTarget) {
      const rules = await loadRules(name)
      if (rules?.validateTasks) errors.push(...(await rules.validateTasks({ tasks, target: targets[name] })))
    }
  }
  return errors
}

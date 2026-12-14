// Static deltas (outcome-grading spec; design D11, D29): duplication (jscpd), unused exports (knip)
// and per-file maximum cyclomatic complexity (eslint `complexity`, graders/eslint.config.mjs), each
// measured on the grading-base tree and on HEAD, at the versions pinned in
// graders/static-tools.json (the single definition of the pins).
//
// A tool that is not on PATH is `unobserved`; so is a tool whose `--version` differs from its pin,
// with both versions in the reason, so a drifted tool never produces a number. A measured criterion
// is `pass` (observed): it records the base value, the head value, the delta, and the tool's name
// and the version string it printed. Only `knip` executes run code (it loads tool configs), so only
// it needs a disposable runner (D29).
//
// Every `shell()` call here reads a non-null `error` (a timeout, a spawn failure, output past the
// buffer) as a tool that did not finish: the criterion is `unobserved` with that error in the
// reason, never a measurement and never "not found on PATH". `timeoutMs` is passed to `shell()`
// (lib/shell.mjs SHELL_TIMEOUT_MS when absent).

import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, isAbsolute } from 'node:path'

import { ARTIFACT_GLOBS } from '../lib/artifact-paths.mjs'
import { STATUS, criterion } from '../lib/criterion.mjs'
import { gradingEnv } from '../lib/env.mjs'
import { shell } from '../lib/shell.mjs'
import { argvCommand, executionGate } from './common.mjs'

const HERE = new URL('.', import.meta.url).pathname
export const ESLINT_CONFIG = join(HERE, 'eslint.config.mjs')
export const STATIC_TOOLS = JSON.parse(readFileSync(join(HERE, 'static-tools.json'), 'utf8'))

const MAX_STDERR_CHARS = 300

/** A measurement that could not be taken; the tool's own words, bounded. */
class Unmeasured extends Error {}

const semver = (text) => (text.match(/\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/) ?? [null])[0]
const firstLine = (text) => (text.split('\n').find((l) => l.trim() !== '') ?? '').trim()
const clipText = (text) => text.trim().replace(/\s+/g, ' ').slice(0, MAX_STDERR_CHARS)

/** Whether `command -v` finds the tool, or the error that kept it from answering. */
function onPath(tool, env, timeoutMs) {
  const run = shell(`command -v ${tool}`, { cwd: tmpdir(), env, timeoutMs })
  return { found: !run.error && run.exitCode === 0, error: run.error }
}

/** The version a tool prints, run from a neutral directory so a tree under test cannot answer. */
function printedVersion(tool, env, timeoutMs) {
  const run = shell(`${tool} --version`, { cwd: tmpdir(), env, timeoutMs })
  return { printed: firstLine(run.stdout) || firstLine(run.stderr), parsed: semver(run.stdout) ?? semver(run.stderr), ok: run.exitCode === 0, error: run.error }
}

// --- measurements: each takes a tree and returns a number, or throws Unmeasured ----------------

const JSCPD_IGNORE = ['**/node_modules/**', '**/.git/**', '**/test/**', '**/tests/**', '**/*.test.*', '**/*.spec.*', ...ARTIFACT_GLOBS.map((g) => `**/${g}`)]

/** Duplicated lines in the JavaScript of a tree: `statistics.total.duplicatedLines` of the JSON report. */
function measureDuplication(dir, env, timeoutMs) {
  const out = mkdtempSync(join(tmpdir(), 'chrono-jscpd-'))
  try {
    // an empty config keeps a .jscpd.json inside the tree under test from changing the measurement
    const config = join(out, 'jscpd.config.json')
    writeFileSync(config, '{}\n')
    const report = join(out, 'report')
    const argv = ['jscpd', '--config', config, '--format', 'javascript', '--reporters', 'json', '--output', report, '--silent', '--ignore', JSCPD_IGNORE.join(','), '.']
    const run = shell(argvCommand(argv), { cwd: dir, env, timeoutMs })
    // a report jscpd wrote before it hung is not read: the run did not finish
    if (run.error) throw new Unmeasured(`jscpd did not finish: ${clipText(run.error)}`)
    let total
    try {
      total = JSON.parse(readFileSync(join(report, 'jscpd-report.json'), 'utf8')).statistics.total
    } catch {
      throw new Unmeasured(`jscpd wrote no readable report (exit ${run.exitCode}): ${clipText(run.stderr || run.stdout)}`)
    }
    if (!Number.isFinite(total.duplicatedLines)) throw new Unmeasured('jscpd report has no statistics.total.duplicatedLines')
    return { value: total.duplicatedLines, percent: total.percentage ?? null, command: argvCommand(argv), exitCode: run.exitCode }
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
}

const KNIP_EXPORT_KEYS = ['exports', 'types', 'nsExports', 'nsTypes']

/** Unused exports (values and types) from knip's JSON reporter. */
function countKnipExports(json) {
  if (!json || typeof json !== 'object' || !Array.isArray(json.issues)) {
    throw new Unmeasured('knip printed JSON without an issues list')
  }
  let count = 0
  for (const record of json.issues) {
    for (const key of KNIP_EXPORT_KEYS) {
      const entries = record?.[key]
      if (Array.isArray(entries)) count += entries.length
      else if (entries && typeof entries === 'object') count += Object.keys(entries).length
    }
  }
  return count
}

function parseJsonLoose(text) {
  const body = text.trim()
  try {
    return JSON.parse(body)
  } catch {
    const at = body.indexOf('{')
    if (at === -1) throw new Unmeasured(`knip printed no JSON: ${clipText(body)}`)
    try {
      return JSON.parse(body.slice(at))
    } catch {
      throw new Unmeasured(`knip printed unreadable JSON: ${clipText(body.slice(at))}`)
    }
  }
}

function measureUnusedExports(dir, env, timeoutMs) {
  const argv = ['knip', '--reporter', 'json', '--no-progress', '--no-exit-code']
  const run = shell(argvCommand(argv), { cwd: dir, env, timeoutMs })
  if (run.error || run.exitCode === null || run.exitCode > 1) {
    throw new Unmeasured(`knip exited ${run.exitCode}: ${clipText(run.error || run.stderr || run.stdout)}`)
  }
  return { value: countKnipExports(parseJsonLoose(run.stdout)), command: argvCommand(argv), exitCode: run.exitCode }
}

/** Per-file maximum complexity, reduced to the tree's maximum; `file` is where it sits. */
export function maxComplexity(report, dir) {
  if (!Array.isArray(report)) throw new Unmeasured('eslint printed JSON that is not a list of file results')
  let max = 0
  let file = null
  // eslint reports real paths; a checkout under a symlinked temp root must still read as relative
  let root = dir
  try {
    root = realpathSync(dir)
  } catch {
    // the path as given
  }
  for (const result of report) {
    for (const message of result.messages ?? []) {
      if (message.ruleId !== 'complexity') continue
      const found = String(message.message).match(/complexity of (\d+)/)
      if (!found) continue
      const value = Number(found[1])
      if (value > max) {
        max = value
        file = isAbsolute(result.filePath) ? relative(root, result.filePath) : result.filePath
      }
    }
  }
  return { max, file }
}

function measureComplexity(dir, env, timeoutMs) {
  const argv = ['eslint', '--no-config-lookup', '-c', ESLINT_CONFIG, '--format', 'json', '--no-error-on-unmatched-pattern', '.']
  const run = shell(argvCommand(argv), { cwd: dir, env, timeoutMs })
  if (run.error || run.exitCode === null || run.exitCode > 1) {
    throw new Unmeasured(`eslint exited ${run.exitCode}: ${clipText(run.error || run.stderr || run.stdout)}`)
  }
  let report
  try {
    report = JSON.parse(run.stdout)
  } catch {
    throw new Unmeasured(`eslint printed unreadable JSON: ${clipText(run.stdout || run.stderr)}`)
  }
  const { max, file } = maxComplexity(report, dir)
  return { value: max, file, command: argvCommand(argv), exitCode: run.exitCode }
}

// --- the delta ----------------------------------------------------------------------------------

const TOOLS = {
  duplication: { id: 'duplication', tool: 'jscpd', unit: 'duplicated lines', measure: measureDuplication, executes: false },
  unusedExports: { id: 'unused-exports', tool: 'knip', unit: 'unused exports', measure: measureUnusedExports, executes: true },
  complexity: { id: 'complexity', tool: 'eslint', unit: 'max cyclomatic complexity', measure: measureComplexity, executes: false }
}

function gradeDelta(spec, { baseDir, headDir, target, oracle, parentEnv, pins, timeoutMs }) {
  const { id, tool, unit, measure, executes } = spec
  const unobserved = (detail, extra = {}) => criterion(id, { status: STATUS.UNOBSERVED, detail, tool, ...extra })

  if (target && !target.staticTools.includes(tool)) return unobserved(`not configured for target ${target.name}`)
  if (executes) {
    const gate = executionGate({ oracle, parentEnv })
    if (!gate.allowed) return unobserved(gate.reason)
  }
  const pin = pins[tool]
  if (typeof pin !== 'string') return unobserved(`graders/static-tools.json pins no version for ${tool}`)
  const env = gradingEnv({ parentEnv })
  const where = onPath(tool, env, timeoutMs)
  if (where.error) return unobserved(`${tool}: \`command -v ${tool}\` did not finish: ${clipText(where.error)}`, { pin })
  if (!where.found) return unobserved(`${tool} not found on PATH`, { pin })
  const seen = printedVersion(tool, env, timeoutMs)
  if (seen.error) return unobserved(`${tool} --version did not finish: ${clipText(seen.error)}`, { pin })
  if (seen.parsed !== pin) {
    return unobserved(`${tool} reports version ${seen.parsed ?? `unreadable (${JSON.stringify(seen.printed)})`} but graders/static-tools.json pins ${pin}`, { pin, version: seen.printed })
  }

  let base
  let head
  try {
    base = measure(baseDir, env, timeoutMs)
    head = measure(headDir, env, timeoutMs)
  } catch (error) {
    if (!(error instanceof Unmeasured)) throw error
    return unobserved(error.message, { pin, version: seen.printed })
  }
  const delta = head.value - base.value
  const named = seen.printed.startsWith(tool) ? seen.printed : `${tool} ${seen.printed}`
  const fields = { tool, version: seen.printed, pin, unit, base: base.value, head: head.value, delta }
  if (base.percent !== undefined) Object.assign(fields, { basePercent: base.percent, headPercent: head.percent })
  if (head.file !== undefined) Object.assign(fields, { baseFile: base.file, headFile: head.file })
  return criterion(id, {
    status: STATUS.PASS,
    command: head.command,
    exitCode: head.exitCode,
    detail: `${named}: ${unit} base ${base.value}, head ${head.value}, delta ${delta >= 0 ? '+' : ''}${delta}`,
    ...fields
  })
}

/**
 * The three static criteria, in report order.
 *
 * @param {{ baseDir: string, headDir: string, target?: object, oracle?: boolean, parentEnv?: object, pins?: object, timeoutMs?: number }} o
 *   `baseDir` and `headDir` are checkouts of the grading base and of HEAD. `timeoutMs` bounds each
 *   tool command (lib/shell.mjs SHELL_TIMEOUT_MS when absent).
 */
export function gradeStatic({ baseDir, headDir, target, oracle = false, parentEnv = process.env, pins = STATIC_TOOLS, timeoutMs }) {
  const options = { baseDir, headDir, target, oracle, parentEnv, pins, timeoutMs }
  return [
    gradeDelta(TOOLS.duplication, options),
    gradeDelta(TOOLS.unusedExports, options),
    gradeDelta(TOOLS.complexity, options)
  ]
}

export const gradeDuplication = (options) => gradeDelta(TOOLS.duplication, { oracle: false, parentEnv: process.env, pins: STATIC_TOOLS, ...options })
export const gradeUnusedExports = (options) => gradeDelta(TOOLS.unusedExports, { oracle: false, parentEnv: process.env, pins: STATIC_TOOLS, ...options })
export const gradeComplexity = (options) => gradeDelta(TOOLS.complexity, { oracle: false, parentEnv: process.env, pins: STATIC_TOOLS, ...options })

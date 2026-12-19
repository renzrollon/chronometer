// Static deltas (outcome-grading spec; design D11, D29): duplication (jscpd), unused exports (knip)
// and per-file maximum cyclomatic complexity (eslint `complexity`, graders/eslint.config.mjs), each
// measured on the grading-base tree and on HEAD, at the versions pinned in
// graders/static-tools.json (the single definition of the pins).
//
// The eslint config loads three lint packages through the running eslint (measure-code-quality
// design 4): `eslint-plugin-sonarjs`, `@typescript-eslint/parser` and the `typescript` that both
// load. `lintPackageVersions` finds their versions beside an eslint program, and `complexity` is
// `unobserved` when one is missing or off its pin, with the package, the version found and the pin.
// The eslint output of both trees and the jscpd report of HEAD are kept and handed to the caller
// (`measureStatic`), so that the per-change measures run no tool again. A tree whose measurement
// failed does not stop the other tree's: HEAD is measured also when the base tree's run failed.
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

import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, isAbsolute } from 'node:path'

import { ARTIFACT_GLOBS } from '../lib/artifact-paths.mjs'
import { STATUS, criterion } from '../lib/criterion.mjs'
import { gradingEnv } from '../lib/env.mjs'
import { shell } from '../lib/shell.mjs'
import { argvCommand, executionGate } from './common.mjs'

const HERE = new URL('.', import.meta.url).pathname
export const ESLINT_CONFIG = join(HERE, 'eslint.config.mjs')
export const STATIC_TOOLS = JSON.parse(readFileSync(join(HERE, 'static-tools.json'), 'utf8'))

/** The jscpd formats of a tree: every production file type of the per-change measures can hold a clone. */
export const JSCPD_FORMATS = 'javascript,jsx,typescript,tsx'

/** The lint packages that `graders/eslint.config.mjs` loads. Their pins are keys of `static-tools.json`. */
export const LINT_PACKAGES = Object.freeze(['eslint-plugin-sonarjs', '@typescript-eslint/parser', 'typescript'])

/** The `ruleId` of the inline rule of `graders/eslint.config.mjs`, which reports the functions of a file with their spans. */
export const SPANS_RULE_ID = 'chronometer/spans'
const CYCLOMATIC_RULE_ID = 'complexity'
const COGNITIVE_RULE_ID = 'sonarjs/cognitive-complexity'

const MAX_STDERR_CHARS = 300

/** A measurement that could not be taken; the tool's own words, bounded. */
class Unmeasured extends Error {}

const semver = (text) => (text.match(/\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/) ?? [null])[0]
const firstLine = (text) => (text.split('\n').find((l) => l.trim() !== '') ?? '').trim()
const clipText = (text) => text.trim().replace(/\s+/g, ' ').slice(0, MAX_STDERR_CHARS)

/** Whether `command -v` finds the tool, where, or the error that kept it from answering. */
function onPath(tool, env, timeoutMs) {
  const run = shell(`command -v ${tool}`, { cwd: tmpdir(), env, timeoutMs })
  return { found: !run.error && run.exitCode === 0, error: run.error, path: firstLine(run.stdout) }
}

// --- the lint packages ----------------------------------------------------------------------------

/** The version in the `package.json` that sits in a package folder, or null when it cannot be read. */
function packageVersion(folder) {
  try {
    const version = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')).version
    return typeof version === 'string' ? version : null
  } catch {
    return null
  }
}

/**
 * The folder of a package as `require` finds it from a folder: the `node_modules` of the folder and
 * of each folder above it, the folders called `node_modules` themselves left out. It looks at
 * `package.json` and not at `exports`, which a package may close.
 */
function findPackage(from, name) {
  let dir = from
  for (;;) {
    if (basename(dir) !== 'node_modules') {
      const folder = join(dir, 'node_modules', name)
      if (existsSync(join(folder, 'package.json'))) return realpathSync(folder)
    }
    const parent = dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

/**
 * The version found of each lint package, looked up from the real path of an eslint program, as the
 * config loads them (`createRequire` on that path). `typescript` is looked up twice, from the
 * folder of each package that loads it, so a private copy beside one of them shows. A package that
 * is not there is null.
 *
 * @returns {{ 'eslint-plugin-sonarjs': string|null, '@typescript-eslint/parser': string|null, typescript: { parser: string|null, plugin: string|null } }}
 */
export function lintPackageVersions(eslintPath) {
  let start
  try {
    start = dirname(realpathSync(eslintPath))
  } catch {
    start = null
  }
  const plugin = start && findPackage(start, 'eslint-plugin-sonarjs')
  const parser = start && findPackage(start, '@typescript-eslint/parser')
  const typescriptOf = (folder) => {
    const found = folder && findPackage(folder, 'typescript')
    return found ? packageVersion(found) : null
  }
  return {
    'eslint-plugin-sonarjs': plugin ? packageVersion(plugin) : null,
    '@typescript-eslint/parser': parser ? packageVersion(parser) : null,
    typescript: { parser: typescriptOf(parser), plugin: typescriptOf(plugin) }
  }
}

/**
 * What is wrong with the lint packages found, one sentence for each, each naming the package, the
 * version found and the pin. An empty list means every package is at its pin.
 */
export function lintPackageProblems(found, pins = STATIC_TOOLS) {
  const problems = []
  const check = (label, version, pin) => {
    if (typeof pin !== 'string') problems.push(`graders/static-tools.json pins no version for ${label}`)
    else if (version === null) problems.push(`${label} not found beside eslint (pin ${pin})`)
    else if (version !== pin) problems.push(`${label} ${version} is not its pin ${pin}`)
  }
  check('eslint-plugin-sonarjs', found['eslint-plugin-sonarjs'], pins['eslint-plugin-sonarjs'])
  check('@typescript-eslint/parser', found['@typescript-eslint/parser'], pins['@typescript-eslint/parser'])
  check('typescript as @typescript-eslint/parser loads it', found.typescript.parser, pins.typescript)
  check('typescript as eslint-plugin-sonarjs loads it', found.typescript.plugin, pins.typescript)
  return problems
}

/** The version a tool prints, run from a neutral directory so a tree under test cannot answer. */
function printedVersion(tool, env, timeoutMs) {
  const run = shell(`${tool} --version`, { cwd: tmpdir(), env, timeoutMs })
  return { printed: firstLine(run.stdout) || firstLine(run.stderr), parsed: semver(run.stdout) ?? semver(run.stderr), ok: run.exitCode === 0, error: run.error }
}

// --- measurements: each takes a tree and returns a number, or throws Unmeasured ----------------

const JSCPD_IGNORE = ['**/node_modules/**', '**/.git/**', '**/test/**', '**/tests/**', '**/*.test.*', '**/*.spec.*', ...ARTIFACT_GLOBS.map((g) => `**/${g}`)]

/**
 * Duplicated lines in the JavaScript and TypeScript of a tree: `statistics.total.duplicatedLines` of
 * the JSON report. The whole report is returned as `report`; one without a list of clones still
 * gives the number.
 */
function measureDuplication(dir, env, timeoutMs) {
  const out = mkdtempSync(join(tmpdir(), 'chrono-jscpd-'))
  try {
    // an empty config keeps a .jscpd.json inside the tree under test from changing the measurement
    const config = join(out, 'jscpd.config.json')
    writeFileSync(config, '{}\n')
    const report = join(out, 'report')
    const argv = ['jscpd', '--config', config, '--format', JSCPD_FORMATS, '--reporters', 'json', '--output', report, '--silent', '--ignore', JSCPD_IGNORE.join(','), '.']
    const run = shell(argvCommand(argv), { cwd: dir, env, timeoutMs })
    // a report jscpd wrote before it hung is not read: the run did not finish
    if (run.error) throw new Unmeasured(`jscpd did not finish: ${clipText(run.error)}`)
    let parsed
    let total
    try {
      parsed = JSON.parse(readFileSync(join(report, 'jscpd-report.json'), 'utf8'))
      total = parsed.statistics.total
    } catch {
      throw new Unmeasured(`jscpd wrote no readable report (exit ${run.exitCode}): ${clipText(run.stderr || run.stdout)}`)
    }
    if (!Number.isFinite(total.duplicatedLines)) throw new Unmeasured('jscpd report has no statistics.total.duplicatedLines')
    return { value: total.duplicatedLines, percent: total.percentage ?? null, command: argvCommand(argv), exitCode: run.exitCode, report: parsed }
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

/** The path of an eslint result relative to the tree. eslint reports real paths; a checkout under a symlinked temp root must still read as relative. */
function relativeTo(dir) {
  let root = dir
  try {
    root = realpathSync(dir)
  } catch {
    // the path as given
  }
  return (filePath) => (isAbsolute(filePath) ? relative(root, filePath) : filePath)
}

/** Per-file maximum complexity, reduced to the tree's maximum; `file` is where it sits. */
export function maxComplexity(report, dir) {
  if (!Array.isArray(report)) throw new Unmeasured('eslint printed JSON that is not a list of file results')
  let max = 0
  let file = null
  const pathOf = relativeTo(dir)
  for (const result of report) {
    for (const message of result.messages ?? []) {
      if (message.ruleId !== CYCLOMATIC_RULE_ID) continue
      const found = String(message.message).match(/complexity of (\d+)/)
      if (!found) continue
      const value = Number(found[1])
      if (value > max) {
        max = value
        file = pathOf(result.filePath)
      }
    }
  }
  return { max, file }
}

/**
 * The lint files of an eslint report, as `lib/change-quality.mjs` takes them: per file, the
 * functions with their spans and, per code line, the innermost function of each token (what the
 * inline rule of the config reports), and the messages of the two complexity rules. A file with no
 * span report, because it could not be parsed, is `{ path, error }` with eslint's own words, and so
 * is a file whose span report is JSON of another shape.
 *
 * @returns {Array<{ path: string, functions: object[], tokens: object, messages: object[] } | { path: string, error: string }>}
 */
export function parseLintFiles(report, dir) {
  if (!Array.isArray(report)) throw new Unmeasured('eslint printed JSON that is not a list of file results')
  const pathOf = relativeTo(dir)
  return report.map((result) => {
    const path = pathOf(result.filePath)
    const messages = []
    let spans = null
    let fatal = null
    for (const message of result.messages ?? []) {
      if (message.ruleId === SPANS_RULE_ID) {
        try {
          spans = JSON.parse(message.message)
        } catch {
          fatal = 'the span report is not JSON'
        }
      } else if (message.ruleId === CYCLOMATIC_RULE_ID || message.ruleId === COGNITIVE_RULE_ID) {
        messages.push({ ruleId: message.ruleId, line: message.line, column: message.column, message: message.message })
      } else if (message.fatal) {
        fatal = clipText(String(message.message))
      }
    }
    if (spans === null) return { path, error: fatal ?? 'eslint reported no functions for this file' }
    // JSON of another shape (a foreign or broken config) is an error of this file, never a crash later on
    if (!Array.isArray(spans.functions) || spans.tokens === null || typeof spans.tokens !== 'object') {
      return { path, error: 'the span report lacks its function list or its token map' }
    }
    return { path, functions: spans.functions, tokens: spans.tokens, messages }
  })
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
  return { value: max, file, command: argvCommand(argv), exitCode: run.exitCode, report }
}

// --- the delta ----------------------------------------------------------------------------------

const TOOLS = {
  duplication: { id: 'duplication', tool: 'jscpd', unit: 'duplicated lines', measure: measureDuplication, executes: false, lintPackages: false, keep: true },
  unusedExports: { id: 'unused-exports', tool: 'knip', unit: 'unused exports', measure: measureUnusedExports, executes: true, lintPackages: false, keep: false },
  complexity: { id: 'complexity', tool: 'eslint', unit: 'max cyclomatic complexity', measure: measureComplexity, executes: false, lintPackages: true, keep: true }
}

/** One measurement of one tree, or why it could not be taken. */
function attempt(measure, dir, env, timeoutMs) {
  try {
    return { ok: true, ...measure(dir, env, timeoutMs) }
  } catch (error) {
    if (!(error instanceof Unmeasured)) throw error
    return { ok: false, reason: error.message }
  }
}

/**
 * One criterion and, when the tool was run, its raw output for the caller: `output` is
 * `{ tool, status: 'ok' | 'unobserved', reason?, version?, pin?, lintPackages?, base?, head? }`, and
 * `base` and `head` are each `{ ok: true, report, ... }` or `{ ok: false, reason }`. The report is
 * eslint's parsed JSON, or jscpd's. Both trees are measured, so a failed base run leaves HEAD's.
 */
function gradeDelta(spec, { baseDir, headDir, target, oracle, parentEnv, pins, timeoutMs }) {
  const { id, tool, unit, measure, executes } = spec
  const stopped = (detail, extra = {}) => ({
    criterion: criterion(id, { status: STATUS.UNOBSERVED, detail, tool, ...extra }),
    output: spec.keep ? { tool, status: 'unobserved', reason: detail, ...extra } : null
  })

  if (target && !target.staticTools.includes(tool)) return stopped(`not configured for target ${target.name}`)
  if (executes) {
    const gate = executionGate({ oracle, parentEnv })
    if (!gate.allowed) return stopped(gate.reason)
  }
  const pin = pins[tool]
  if (typeof pin !== 'string') return stopped(`graders/static-tools.json pins no version for ${tool}`)
  const env = gradingEnv({ parentEnv })
  const where = onPath(tool, env, timeoutMs)
  if (where.error) return stopped(`${tool}: \`command -v ${tool}\` did not finish: ${clipText(where.error)}`, { pin })
  if (!where.found) return stopped(`${tool} not found on PATH`, { pin })
  const seen = printedVersion(tool, env, timeoutMs)
  if (seen.error) return stopped(`${tool} --version did not finish: ${clipText(seen.error)}`, { pin })
  if (seen.parsed !== pin) {
    return stopped(`${tool} reports version ${seen.parsed ?? `unreadable (${JSON.stringify(seen.printed)})`} but graders/static-tools.json pins ${pin}`, { pin, version: seen.printed })
  }
  let lintPackages
  if (spec.lintPackages) {
    lintPackages = lintPackageVersions(where.path)
    const problems = lintPackageProblems(lintPackages, pins)
    if (problems.length > 0) return stopped(problems.join('; '), { pin, version: seen.printed, lintPackages })
  }

  const base = attempt(measure, baseDir, env, timeoutMs)
  const head = attempt(measure, headDir, env, timeoutMs)
  const output = spec.keep ? { tool, status: 'ok', version: seen.printed, pin, ...(lintPackages ? { lintPackages } : {}), base, head } : null
  const failed = [base, head].find((run) => !run.ok)
  if (failed) return { ...stopped(failed.reason, { pin, version: seen.printed }), output: output && { ...output, status: 'unobserved', reason: failed.reason } }

  const delta = head.value - base.value
  const named = seen.printed.startsWith(tool) ? seen.printed : `${tool} ${seen.printed}`
  const fields = { tool, version: seen.printed, pin, unit, base: base.value, head: head.value, delta }
  if (base.percent !== undefined) Object.assign(fields, { basePercent: base.percent, headPercent: head.percent })
  if (head.file !== undefined) Object.assign(fields, { baseFile: base.file, headFile: head.file })
  if (lintPackages) fields.lintPackages = lintPackages
  return {
    criterion: criterion(id, {
      status: STATUS.PASS,
      command: head.command,
      exitCode: head.exitCode,
      detail: `${named}: ${unit} base ${base.value}, head ${head.value}, delta ${delta >= 0 ? '+' : ''}${delta}`,
      ...fields
    }),
    output
  }
}

/**
 * The three static criteria, in report order, and the raw tool output they were read from.
 *
 * @param {{ baseDir: string, headDir: string, target?: object, oracle?: boolean, parentEnv?: object, pins?: object, timeoutMs?: number }} o
 *   `baseDir` and `headDir` are checkouts of the grading base and of HEAD. `timeoutMs` bounds each
 *   tool command (lib/shell.mjs SHELL_TIMEOUT_MS when absent).
 * @returns {{ criteria: object[], outputs: { jscpd: object, eslint: object } }} `outputs.eslint` holds
 *   the eslint report of each tree (`base.report`, `head.report`) and `outputs.jscpd` the jscpd report
 *   of each (`head.report` is the one the per-change measures read), see `gradeDelta`.
 */
export function measureStatic({ baseDir, headDir, target, oracle = false, parentEnv = process.env, pins = STATIC_TOOLS, timeoutMs }) {
  const options = { baseDir, headDir, target, oracle, parentEnv, pins, timeoutMs }
  const duplication = gradeDelta(TOOLS.duplication, options)
  const unusedExports = gradeDelta(TOOLS.unusedExports, options)
  const complexity = gradeDelta(TOOLS.complexity, options)
  return {
    criteria: [duplication.criterion, unusedExports.criterion, complexity.criterion],
    outputs: { jscpd: duplication.output, eslint: complexity.output }
  }
}

/** The three static criteria, in report order. */
export function gradeStatic(options) {
  return measureStatic(options).criteria
}

const single = (spec) => (options) => gradeDelta(spec, { oracle: false, parentEnv: process.env, pins: STATIC_TOOLS, ...options }).criterion
export const gradeDuplication = single(TOOLS.duplication)
export const gradeUnusedExports = single(TOOLS.unusedExports)
export const gradeComplexity = single(TOOLS.complexity)

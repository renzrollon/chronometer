// Runner adapter: vitest (eval-targets spec: Test runner adapters, Test names do not depend on
// the checkout; design 7).
//
// Report shape observed with vitest 5.0.5 (`vitest run --reporter=json --outputFile=<file>`,
// captured from throwaway tests under $TMPDIR). Fields the parser relies on:
//   testResults[]                     one entry per test file that was run
//   testResults[].name                the file path, ABSOLUTE (the checkout's real path)
//   testResults[].status              'passed' | 'failed'; a file that throws on import is 'failed'
//                                     with assertionResults [] and the error in `message`
//   testResults[].assertionResults[]  one entry per test
//     .status                         'passed' | 'failed' | 'skipped' | 'pending' | 'todo'
//     .fullName                       ancestor titles and title, space-joined
//     .ancestorTitles, .title         the same, apart
// `depsDir` is the dependency directory itself (the one holding `vitest/package.json`).
// vitest pins no version here (D19); the runner is whatever the dependency copy holds.

import { readFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

/**
 * `node <entry> run --reporter=json --outputFile=<reportFile> [--maxWorkers=<workers>] <files>`,
 * entry from the dependency copy. `workers` is the target's declared cap, if any.
 */
export function argv({ files, depsDir, reportFile, workers } = {}) {
  if (!Array.isArray(files) || files.length === 0) throw new Error('vitest needs at least one test file')
  if (!depsDir) throw new Error('vitest needs the dependency copy directory')
  if (!reportFile) throw new Error('vitest needs a report file')
  const pkg = JSON.parse(readFileSync(join(depsDir, 'vitest', 'package.json'), 'utf8'))
  const bin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.vitest
  if (typeof bin !== 'string' || bin === '') throw new Error('vitest/package.json has no bin entry')
  const cap = workers === undefined ? [] : [`--maxWorkers=${workerCount(workers)}`]
  return ['node', join(depsDir, 'vitest', bin), 'run', '--reporter=json', `--outputFile=${reportFile}`, ...cap, ...files]
}

/**
 * The environment that caps a command the adapter did not build, such as the arm's own
 * `scripts.test`. vitest 5.0.3 reads VITEST_MAX_WORKERS after the config and the command line, so it
 * wins over both (dist/chunks/index.*.js, resolveConfig). Empty when no cap is declared.
 */
export function workerEnv(workers) {
  return workers === undefined ? {} : { VITEST_MAX_WORKERS: String(workerCount(workers)) }
}

function workerCount(workers) {
  if (!Number.isInteger(workers) || workers <= 0) throw new Error(`vitest workers must be a positive whole number, not ${JSON.stringify(workers)}`)
  return workers
}

function relativeName(path, projectDir) {
  const abs = isAbsolute(path) ? path : resolve(projectDir, path)
  return relative(projectDir, abs).split(sep).join('/')
}

const NOT_RUN = new Set(['skipped', 'pending', 'todo'])

/**
 * Outcomes of the requested files only, named `<file relative to projectDir> > <full title>`.
 * `tests` holds those that ran; `leaves` holds every test, those that did not run too, with its own
 * title and its describe titles apart, for the count of behaviours (lib/behaviours.mjs).
 */
export function parse({ reportFile, files, projectDir } = {}) {
  const empty = { tests: [], leaves: [], skipped: 0, todo: 0 }
  let report
  try {
    report = JSON.parse(readFileSync(reportFile, 'utf8'))
  } catch {
    return empty
  }
  if (!report || !Array.isArray(report.testResults)) return empty
  const wanted = new Set((files ?? []).map((f) => relativeName(f, projectDir)))
  const tests = []
  const leaves = []
  let skipped = 0
  let todo = 0
  for (const file of report.testResults) {
    if (!file || typeof file.name !== 'string') continue
    const rel = relativeName(file.name, projectDir)
    if (!wanted.has(rel)) continue
    const results = Array.isArray(file.assertionResults) ? file.assertionResults : []
    if (results.length === 0) {
      if (file.status === 'failed') {
        tests.push({ name: rel, passed: false })
        leaves.push({ name: rel, title: '', ancestors: [], passed: false, ran: true })
      }
      continue
    }
    for (const result of results) {
      const ancestors = Array.isArray(result.ancestorTitles) ? result.ancestorTitles.map(String) : []
      const fullTitle = result.fullName ?? [...ancestors, result.title].join(' ')
      const name = `${rel} > ${fullTitle}`
      const ran = !NOT_RUN.has(result.status)
      if (result.status === 'skipped' || result.status === 'pending') skipped += 1
      else if (result.status === 'todo') todo += 1
      else tests.push({ name, passed: result.status === 'passed' })
      leaves.push({ name, title: typeof result.title === 'string' ? result.title : fullTitle, ancestors, passed: ran && result.status === 'passed', ran })
    }
  }
  return { tests, leaves, skipped, todo }
}

const ANSI = /\u001b\[[0-9;]*m/g
const MAX_REASON_CHARS = 300

/** The first non-empty line of a failure message, without colour codes, cut to MAX_REASON_CHARS. */
function firstLine(message) {
  const line = String(message ?? '').replace(ANSI, '').split('\n').map(text => text.trim()).find(Boolean) ?? ''
  return line.length > MAX_REASON_CHARS ? `${line.slice(0, MAX_REASON_CHARS)}...` : line
}

/**
 * Why each failing test of the requested files failed, as `parse` names it: the first line of its
 * first `failureMessages` entry, or of the file's `message` for a file that could not load. The
 * JSON reporter writes nothing else, and the report is deleted with its scratch folder, so this
 * is the only place the reason survives (an oracle check that timed out showed only the name).
 *
 * @returns {Map<string, string>}
 */
export function failureReasons({ reportFile, files, projectDir } = {}) {
  const reasons = new Map()
  let report
  try {
    report = JSON.parse(readFileSync(reportFile, 'utf8'))
  } catch {
    return reasons
  }
  if (!report || !Array.isArray(report.testResults)) return reasons
  const wanted = new Set((files ?? []).map((f) => relativeName(f, projectDir)))
  for (const file of report.testResults) {
    if (!file || typeof file.name !== 'string') continue
    const rel = relativeName(file.name, projectDir)
    if (!wanted.has(rel)) continue
    const results = Array.isArray(file.assertionResults) ? file.assertionResults : []
    if (results.length === 0) {
      const reason = file.status === 'failed' ? firstLine(file.message) : ''
      if (reason) reasons.set(rel, reason)
      continue
    }
    for (const result of results) {
      if (result.status !== 'failed') continue
      const ancestors = Array.isArray(result.ancestorTitles) ? result.ancestorTitles.map(String) : []
      const name = `${rel} > ${result.fullName ?? [...ancestors, result.title].join(' ')}`
      const reason = firstLine(Array.isArray(result.failureMessages) ? result.failureMessages[0] : '')
      if (reason) reasons.set(name, reason)
    }
  }
  return reasons
}

/** vitest's own-suite counts are not read. */
export function counts() {
  return null
}

/** The vitest version in the dependency copy, or null. */
export function version({ depsDir } = {}) {
  try {
    return JSON.parse(readFileSync(join(depsDir, 'vitest', 'package.json'), 'utf8')).version ?? null
  } catch {
    return null
  }
}

// Hidden fail-to-pass (outcome-grading spec; design D26, D29), and `testArgv`, the single
// `node --test <files>` command that hidden fail-to-pass, pass-to-pass and the oracle check share.
//
// The arm controls the run tree's package.json, so its `scripts.test` never decides a result here:
// the command is built from this file alone, and integrity fails a changed `scripts.test`.

import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { STATUS, criterion } from '../lib/criterion.mjs'
import { gradingEnv } from '../lib/env.mjs'
import { shell } from '../lib/shell.mjs'
import { argvCommand, assertRelativeInside, brief, executionGate } from './common.mjs'

/**
 * The one test command: `node --test --test-reporter=tap <files>`. The reporter is pinned so the
 * outcome of every test can be read back by `parseTapTests` whatever the Node version's default
 * is; the files are always last. `files` are paths relative to the checkout.
 */
export function testArgv(files) {
  if (!Array.isArray(files) || files.length === 0) throw new Error('testArgv needs at least one test file')
  return ['node', '--test', '--test-reporter=tap', ...files]
}

const ANSI = /\u001b\[[0-9;]*m/g
const MAX_NAME_CHARS = 200

/**
 * The outcome of every leaf test in TAP output. A test with subtests (a `describe`, or a test using
 * `t.test`) is reported after its children, one indent level deeper, so an entry directly preceded
 * by a deeper one is a parent. A parent that failed with no failing child (a failed hook, say) is
 * kept as a failure of its own, so a red suite never reads green. A file that cannot load is
 * reported as one failing top-level test named after the file. `# SKIP` entries and `# TODO`
 * failures are counted apart and are neither passes nor failures.
 *
 * @returns {{ tests: {name: string, passed: boolean}[], skipped: number, todo: number }}
 */
export function parseTapTests(output) {
  const text = (typeof output === 'string' ? output : '').replace(ANSI, '')
  const entries = []
  for (const line of text.split('\n')) {
    const match = line.match(/^(\s*)(not ok|ok) \d+(?: - (.*))?$/)
    if (!match) continue
    let name = (match[3] ?? '').trim()
    let skip = false
    let todo = false
    const directive = name.match(/ # (SKIP|TODO)\b.*$/i)
    if (directive) {
      skip = directive[1].toUpperCase() === 'SKIP'
      todo = !skip
      name = name.slice(0, directive.index)
    }
    name = name.replace(/\\#/g, '#').slice(0, MAX_NAME_CHARS)
    entries.push({ indent: match[1].length, name, ok: match[2] === 'ok', skip, todo })
  }

  // children[i]: the entries directly beneath entry i, found by walking back over deeper entries.
  const isParent = new Array(entries.length).fill(false)
  const childFailed = new Array(entries.length).fill(false)
  for (let i = 0; i < entries.length; i += 1) {
    for (let j = i - 1; j >= 0 && entries[j].indent > entries[i].indent; j -= 1) {
      isParent[i] = true
      if (!entries[j].ok && !entries[j].todo && !entries[j].skip) childFailed[i] = true
    }
  }
  const tests = []
  let skipped = 0
  let todo = 0
  entries.forEach((entry, i) => {
    if (isParent[i] && !(entry.ok === false && !childFailed[i] && !entry.todo)) return
    if (entry.skip) skipped += 1
    else if (entry.todo) todo += 1
    else tests.push({ name: entry.name, passed: entry.ok })
  })
  return { tests, skipped, todo }
}

/**
 * Run `testArgv(files)` in `dir` under the grading environment (no authentication variable,
 * NODE_TEST_CONTEXT stripped by `shell`) and read the outcomes back.
 */
export function runNodeTests({ dir, files, parentEnv = process.env }) {
  const argv = testArgv(files)
  const run = shell(argvCommand(argv), { cwd: dir, env: gradingEnv({ parentEnv }) })
  const parsed = parseTapTests(run.stdout)
  return { ...run, ...parsed }
}

/** The shape hidden fail-to-pass and pass-to-pass both record. */
export function outcomeFields(run) {
  const passed = run.tests.filter((t) => t.passed).length
  const failures = run.tests.filter((t) => !t.passed).map((t) => t.name)
  return { passed, total: run.tests.length, fraction: `${passed}/${run.tests.length}`, failures, tests: run.tests }
}

/** pass, or fail with the reason, from a test run whose outcomes have been read. */
export function verdict(run, fields) {
  if (run.error) return { status: STATUS.FAIL, why: `the test command did not complete: ${run.error}` }
  if (fields.total === 0) {
    return { status: STATUS.FAIL, why: `no test outcome was reported (exit ${run.exitCode})` }
  }
  if (fields.failures.length > 0 || run.exitCode !== 0) {
    const names = fields.failures.length > 0 ? `: ${brief(fields.failures)}` : ` (exit ${run.exitCode})`
    return { status: STATUS.FAIL, why: `${fields.passed}/${fields.total} passed${names}` }
  }
  return { status: STATUS.PASS, why: `${fields.passed}/${fields.total} passed` }
}

/**
 * Copy the task's hidden test files over `test/` in `dir` (the arm's versions are overwritten) and
 * run them directly. `dir` must be this grader's own checkout of HEAD: the copy destroys the arm's
 * version of any file it replaces (design D26).
 *
 * @param {{ dir: string, hiddenDir: string, hiddenPaths: string[], oracle?: boolean, parentEnv?: object }} o
 */
export function gradeHiddenFailToPass({ dir, hiddenDir, hiddenPaths, oracle = false, parentEnv = process.env }) {
  const id = 'hidden-fail-to-pass'
  const gate = executionGate({ oracle, parentEnv })
  if (!gate.allowed) return criterion(id, { status: STATUS.UNOBSERVED, detail: gate.reason })

  const files = hiddenPaths.map(assertRelativeInside)
  if (files.length === 0) return criterion(id, { status: STATUS.UNOBSERVED, detail: 'the task lists no hidden test files' })
  const missing = files.filter((file) => !existsSync(join(hiddenDir, file)))
  if (missing.length > 0) {
    return criterion(id, { status: STATUS.UNOBSERVED, detail: `hidden test files not materialized: ${brief(missing)}` })
  }
  for (const file of files) {
    mkdirSync(dirname(join(dir, file)), { recursive: true })
    copyFileSync(join(hiddenDir, file), join(dir, file))
  }

  const run = runNodeTests({ dir, files, parentEnv })
  const fields = outcomeFields(run)
  const { status, why } = verdict(run, fields)
  return criterion(id, {
    status,
    command: run.command,
    exitCode: run.exitCode,
    detail: why,
    ...fields,
    // all-or-nothing is the criterion's own status; the fraction is the partial credit
    allOrNothing: status === STATUS.PASS ? 'pass' : 'fail',
    skipped: run.skipped
  })
}

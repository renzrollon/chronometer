// Hidden fail-to-pass (outcome-grading spec; design D26, D29, D17), and `runTargetTests`, the one
// way hidden fail-to-pass and pass-to-pass run a target's tests: the target's runner adapter, in
// the target's project directory, under the grading environment.
//
// The arm controls the run tree's package.json, so its `scripts.test` never decides a result here:
// the command is built by the adapter alone, and integrity fails a changed `scripts.test`.

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { tallyBehaviours } from '../lib/behaviours.mjs'
import { STATUS, criterion } from '../lib/criterion.mjs'
import { gradingEnv } from '../lib/env.mjs'
import { adapterOf } from '../lib/runners/index.mjs'
import { shell } from '../lib/shell.mjs'
import { argvCommand, assertRelativeInside, brief, executionGate, projectDirIn, relativeToProject, restoreFrozen } from './common.mjs'

/**
 * Run a target's tests in its project directory, through its runner adapter, under the grading
 * environment (no authentication variable, NODE_TEST_CONTEXT stripped by `shell`), and read the
 * outcomes back. `files` are paths relative to the checkout; the adapter gets them relative to the
 * project directory. A runner that writes a report writes it outside the checkout.
 *
 * @param {{ target: object, dir: string, files: string[], parentEnv?: object }} o
 */
export function runTargetTests({ target, dir, files, parentEnv = process.env }) {
  const adapter = adapterOf(target)
  const projectDir = projectDirIn(dir, target)
  const relative = files.map((file) => relativeToProject(target, file))
  const reportDir = mkdtempSync(join(tmpdir(), 'chrono-report-'))
  try {
    const reportFile = join(reportDir, 'report.json')
    const depsDir = target.install ? join(dir, target.install.dir) : null
    const argv = adapter.argv({ files: relative, depsDir, reportFile, workers: target.workers })
    const run = shell(argvCommand(argv), { cwd: projectDir, env: gradingEnv({ parentEnv }) })
    const parsed = adapter.parse({ stdout: run.stdout, reportFile, files: relative, projectDir })
    return { ...run, ...parsed }
  } finally {
    rmSync(reportDir, { recursive: true, force: true })
  }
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
 * Restore the target's frozen files from the snapshot, copy the task's hidden test files to their
 * listed paths in `dir` (the arm's versions are overwritten) and run them directly through the
 * target's runner. `dir` must be this grader's own checkout of HEAD: the copy destroys the arm's
 * version of any file it replaces (design D26).
 *
 * `behaviours` is the task's declared behaviours ({ B1: 'stated', ... }); when it holds any, the
 * criterion also carries `behaviours`, the tally of those a run met (lib/behaviours.mjs). `exempt`
 * is the hidden paths, relative to the checkout, that the snapshot also holds: their tests still
 * count for the status and the test counts, and the tally ignores them. A task that declares none
 * gets a criterion exactly as before.
 *
 * @param {{ dir: string, hiddenDir: string, hiddenPaths: string[], snapshotDir: string, target: object, behaviours?: object|null, exempt?: string[], oracle?: boolean, parentEnv?: object }} o
 */
export function gradeHiddenFailToPass({ dir, hiddenDir, hiddenPaths, snapshotDir, target, behaviours = null, exempt = [], oracle = false, parentEnv = process.env }) {
  const id = 'hidden-fail-to-pass'
  const gate = executionGate({ oracle, parentEnv })
  if (!gate.allowed) return criterion(id, { status: STATUS.UNOBSERVED, detail: gate.reason })

  const files = hiddenPaths.map(assertRelativeInside)
  if (files.length === 0) return criterion(id, { status: STATUS.UNOBSERVED, detail: 'the task lists no hidden test files' })
  const missing = files.filter((file) => !existsSync(join(hiddenDir, file)))
  if (missing.length > 0) {
    return criterion(id, { status: STATUS.UNOBSERVED, detail: `hidden test files not materialized: ${brief(missing)}` })
  }
  restoreFrozen({ dir, snapshotDir, target })
  for (const file of files) {
    mkdirSync(dirname(join(dir, file)), { recursive: true })
    copyFileSync(join(hiddenDir, file), join(dir, file))
  }

  const run = runTargetTests({ target, dir, files, parentEnv })
  const fields = outcomeFields(run)
  const { status, why } = verdict(run, fields)
  let behaviourFields = {}
  if (behaviours && typeof behaviours === 'object' && Object.keys(behaviours).length > 0) {
    // `leaves` also holds the tests that did not run, so a skipped test leaves its behaviour unmet.
    const { met, total, kinds, unmet } = tallyBehaviours({
      declared: behaviours,
      tests: run.leaves ?? run.tests,
      exempt: exempt.map((path) => relativeToProject(target, path))
    })
    behaviourFields = { behaviours: { met, total, kinds, unmet } }
  }
  return criterion(id, {
    status,
    command: run.command,
    exitCode: run.exitCode,
    detail: why,
    ...fields,
    // all-or-nothing is the criterion's own status; the fraction is the partial credit
    allOrNothing: status === STATUS.PASS ? 'pass' : 'fail',
    skipped: run.skipped,
    ...behaviourFields
  })
}

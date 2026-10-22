// Pass-to-pass (outcome-grading spec): every baseline test file the task does not replace, with the
// snapshot's content, run against the run tree. Shares `testArgv` with hidden fail-to-pass.

import { copyFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { STATUS, criterion } from '../lib/criterion.mjs'
import { baselineRunnableTests, executionGate } from './common.mjs'
import { outcomeFields, runNodeTests, verdict } from './hidden.mjs'

/**
 * `dir` must be this grader's own checkout of HEAD: the snapshot's version of each test file is
 * copied over the arm's (an arm that "fixed" a test to match its break is not trusted).
 *
 * @param {{ dir: string, snapshotDir: string, hiddenPaths: string[], oracle?: boolean, parentEnv?: object }} o
 */
export function gradePassToPass({ dir, snapshotDir, hiddenPaths, oracle = false, parentEnv = process.env }) {
  const id = 'pass-to-pass'
  const gate = executionGate({ oracle, parentEnv })
  if (!gate.allowed) return criterion(id, { status: STATUS.UNOBSERVED, detail: gate.reason })

  const replaced = new Set(hiddenPaths)
  const files = baselineRunnableTests(snapshotDir).filter((file) => !replaced.has(file))
  if (files.length === 0) {
    return criterion(id, { status: STATUS.NOT_APPLICABLE, detail: 'no baseline test file remains after the hidden tests replace theirs' })
  }
  for (const file of files) {
    mkdirSync(dirname(join(dir, file)), { recursive: true })
    copyFileSync(join(snapshotDir, file), join(dir, file))
  }

  const run = runNodeTests({ dir, files, parentEnv })
  const fields = outcomeFields(run)
  const { status, why } = verdict(run, fields)
  return criterion(id, { status, command: run.command, exitCode: run.exitCode, detail: why, files, ...fields })
}

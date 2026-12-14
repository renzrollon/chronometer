// Pass-to-pass (outcome-grading spec): every baseline test file the target's runnable-test globs
// match and the task does not replace, with the snapshot's content, run against the run tree.
// Shares `runTargetTests` with hidden fail-to-pass.

import { copyFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { STATUS, criterion } from '../lib/criterion.mjs'
import { testFilesIn } from '../lib/targets.mjs'
import { executionGate, restoreFrozen } from './common.mjs'
import { outcomeFields, runTargetTests, verdict } from './hidden.mjs'

/**
 * `dir` must be this grader's own checkout of HEAD: the snapshot's version of each test file is
 * copied over the arm's (an arm that "fixed" a test to match its break is not trusted), and the
 * target's frozen files are restored.
 *
 * @param {{ dir: string, snapshotDir: string, hiddenPaths: string[], target: object, oracle?: boolean, parentEnv?: object }} o
 */
export function gradePassToPass({ dir, snapshotDir, hiddenPaths, target, oracle = false, parentEnv = process.env }) {
  const id = 'pass-to-pass'
  const gate = executionGate({ oracle, parentEnv })
  if (!gate.allowed) return criterion(id, { status: STATUS.UNOBSERVED, detail: gate.reason })

  const replaced = new Set(hiddenPaths)
  const files = testFilesIn({ target, snapshotDir }).filter((file) => !replaced.has(file))
  if (files.length === 0) {
    return criterion(id, { status: STATUS.NOT_APPLICABLE, detail: 'no baseline test file remains after the hidden tests replace theirs' })
  }
  restoreFrozen({ dir, snapshotDir, target })
  for (const file of files) {
    mkdirSync(dirname(join(dir, file)), { recursive: true })
    copyFileSync(join(snapshotDir, file), join(dir, file))
  }

  const run = runTargetTests({ target, dir, files, parentEnv })
  const fields = outcomeFields(run)
  const { status, why } = verdict(run, fields)
  return criterion(id, { status, command: run.command, exitCode: run.exitCode, detail: why, files, ...fields })
}

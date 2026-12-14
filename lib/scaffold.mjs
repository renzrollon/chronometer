// The scaffold commit, shared by the driver (bin/run.mjs prepareRun) and the chain probe (bin/probe.mjs).
//
// Moved unchanged from bin/run.mjs prepareRun (task 1.6): append the arm's CLAUDE.append.md to the
// work tree's CLAUDE.md, commit it as `scaffold: <arm>` without the target's dependency copy, and
// read back the grading base and the base tree that token discovery excludes.

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { commitTree, git } from './workdir.mjs'

/**
 * @param {{ workDir: string, armDir: string, armName: string, target: object }} o
 * @returns {{ gradingBase: string, baseTree: Set<string> }}
 */
export function writeScaffold({ workDir, armDir, armName, target }) {
  const claudeMd = join(workDir, 'CLAUDE.md')
  const existing = existsSync(claudeMd) ? readFileSync(claudeMd, 'utf8') : ''
  const separator = existing === '' ? '' : existing.endsWith('\n') ? '\n' : '\n\n'
  writeFileSync(claudeMd, existing + separator + readFileSync(join(armDir, 'CLAUDE.append.md'), 'utf8'))
  commitTree({ dir: workDir, target, subject: `scaffold: ${armName}` })
  const gradingBase = git(workDir, ['rev-parse', 'HEAD'])
  const baseTree = new Set(git(workDir, ['ls-tree', '-r', '-t', '--name-only', '-z', gradingBase], { trim: false }).split('\0').filter(Boolean))
  return { gradingBase, baseTree }
}

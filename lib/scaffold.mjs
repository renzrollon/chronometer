// The scaffold commit, shared by the driver (bin/run.mjs prepareRun) and the chain probe (bin/probe.mjs).
//
// Moved from bin/run.mjs prepareRun (task 1.6): append the target's session note, when it has one
// (`target.sessionNote`, lib/targets.mjs), then for a run without the living specs the target's second
// note (`target.withheldNote`), and then the arm's CLAUDE.append.md to the work tree's
// CLAUDE.md, one blank line between the parts, commit it as `scaffold: <arm>` without the target's dependency copy, and
// read back the grading base and the base tree that token discovery excludes.

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { commitTree, git } from './workdir.mjs'

/**
 * @param {{ workDir: string, armDir: string, armName: string, target: object, withheld?: boolean }} o
 * @returns {{ gradingBase: string, baseTree: Set<string> }}
 */
export function writeScaffold({ workDir, armDir, armName, target, withheld = false }) {
  const claudeMd = join(workDir, 'CLAUDE.md')
  const existing = existsSync(claudeMd) ? readFileSync(claudeMd, 'utf8') : ''
  const parts = [existing]
  if (typeof target.sessionNote === 'string' && target.sessionNote !== '') parts.push(target.sessionNote)
  if (withheld && typeof target.withheldNote === 'string' && target.withheldNote !== '') parts.push(target.withheldNote)
  parts.push(readFileSync(join(armDir, 'CLAUDE.append.md'), 'utf8'))
  let text = ''
  for (const part of parts) {
    // one blank line between parts: a part with no final newline gets two newlines, one with it gets one
    const separator = text === '' ? '' : text.endsWith('\n') ? '\n' : '\n\n'
    text += separator + part
  }
  writeFileSync(claudeMd, text)
  commitTree({ dir: workDir, target, subject: `scaffold: ${armName}` })
  const gradingBase = git(workDir, ['rev-parse', 'HEAD'])
  const baseTree = new Set(git(workDir, ['ls-tree', '-r', '-t', '--name-only', '-z', gradingBase], { trim: false }).split('\0').filter(Boolean))
  return { gradingBase, baseTree }
}

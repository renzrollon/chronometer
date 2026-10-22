// Scope (outcome-grading spec): what the diff from the grading base to HEAD touches, against the
// task's allowed globs. Paths on the canonical artifact list (lib/artifact-paths.mjs) are excluded
// from every count here and returned as `artifactPaths`; the artifacts criterion that records
// their files and bytes is built from that list by lib/grade-run.mjs. Diff-only, executes nothing.

import { STATUS, criterion } from '../lib/criterion.mjs'
import { isArtifactPath } from '../lib/artifact-paths.mjs'
import { matchesAny } from '../lib/globs.mjs'
import { brief, readDiff } from './common.mjs'

/**
 * @param {{ dir: string, base: string, allowed: string[], diff?: object[] }} o
 *   `allowed` is the task's `allowed.txt` as a glob list (`parseGlobList`).
 */
export function gradeScope({ dir, base, allowed, diff }) {
  const id = 'scope'
  let files
  try {
    files = diff ?? readDiff(dir, base)
  } catch (error) {
    return criterion(id, { status: STATUS.UNOBSERVED, detail: error.message })
  }

  const counts = { files: 0, added: 0, removed: 0, outOfScopeFiles: 0, outOfScopeAdded: 0, outOfScopeRemoved: 0 }
  const outOfScopePaths = []
  const artifactPaths = []
  for (const file of files) {
    if (isArtifactPath(file.path)) {
      artifactPaths.push(file.path)
      continue
    }
    let added = 0
    let removed = 0
    for (const hunk of file.hunks) {
      added += hunk.added.length
      removed += hunk.removed.length
    }
    counts.files += 1
    counts.added += added
    counts.removed += removed
    if (!matchesAny(allowed, file.path)) {
      counts.outOfScopeFiles += 1
      counts.outOfScopeAdded += added
      counts.outOfScopeRemoved += removed
      outOfScopePaths.push(file.path)
    }
  }
  outOfScopePaths.sort()
  artifactPaths.sort()

  const inside = counts.outOfScopeFiles === 0
  return criterion(id, {
    status: inside ? STATUS.PASS : STATUS.FAIL,
    command: `git diff ${base} HEAD`,
    detail: inside
      ? `${counts.files} files, +${counts.added} -${counts.removed}, all inside the allowed paths`
      : `${counts.outOfScopeFiles} of ${counts.files} files outside the allowed paths (+${counts.outOfScopeAdded} -${counts.outOfScopeRemoved}): ${brief(outOfScopePaths)}`,
    ...counts,
    outOfScopePaths,
    artifactPaths
  })
}

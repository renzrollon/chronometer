// Scope (outcome-grading spec): what the diff from the grading base to HEAD touches, against the
// task's allowed globs. Paths on the canonical artifact list (lib/artifact-paths.mjs) are excluded
// from every count here and returned as `artifactPaths`; the artifacts criterion that records
// their files and bytes is built from that list by lib/grade-run.mjs. Diff-only, executes nothing.
// In a run that started without its living specs, every path under a withheld directory is one too.
//
// The out-of-scope files and lines are also recorded as `scopeClasses` (design D26): spec edits
// (under openspec/specs/), version bumps (the project's package.json with only its `version`
// line changed) and every other edit. The verdict is the out-of-scope file count, as before. Under
// rules 2 (lib/conditions.mjs) the first two classes are recorded and do not fail the criterion: a
// changelog convention asks for the bump, and the living specs are the repository's documentation.

import { posix } from 'node:path'

import { STATUS, criterion } from '../lib/criterion.mjs'
import { isArtifactPath } from '../lib/artifact-paths.mjs'
import { matchesAny } from '../lib/globs.mjs'
import { brief, readDiff } from './common.mjs'

const SPEC_PREFIX = 'openspec/specs/'
const VERSION_LINE = /^\s*"version"\s*:/

const emptyClass = () => ({ files: 0, added: 0, removed: 0 })

/** True when `file` changed only `version` lines of a JSON manifest (at least one changed line). */
function isVersionBump(file) {
  if (file.status === 'deleted' || file.status === 'added') return false
  let changed = 0
  for (const hunk of file.hunks) {
    for (const line of [...hunk.added, ...hunk.removed]) {
      if (!VERSION_LINE.test(line.text)) return false
      changed += 1
    }
  }
  return changed > 0
}

/**
 * @param {{ dir: string, base: string, allowed: string[], target?: object, diff?: object[] }} o
 *   `allowed` is the task's `allowed.txt` as a glob list (`parseGlobList`); `target` names the
 *   project directory whose package.json a version bump is read from (default the checkout root);
 *   `rules` is the version of the graders' rules the run was made under (lib/conditions.mjs);
 *   `withheldDirs` are the living-spec directories the run started without (default none).
 */
export function gradeScope({ dir, base, allowed, target, diff, rules = 1, withheldDirs = [] }) {
  const id = 'scope'
  let files
  try {
    files = diff ?? readDiff(dir, base)
  } catch (error) {
    return criterion(id, { status: STATUS.UNOBSERVED, detail: error.message })
  }

  const counts = { files: 0, added: 0, removed: 0, outOfScopeFiles: 0, outOfScopeAdded: 0, outOfScopeRemoved: 0 }
  const manifest = posix.join(target?.projectDir ?? '.', 'package.json')
  const scopeClasses = { specEdits: emptyClass(), versionBumps: emptyClass(), otherEdits: emptyClass() }
  const outOfScopePaths = []
  const artifactPaths = []
  for (const file of files) {
    if (isArtifactPath(file.path, withheldDirs)) {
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
      const cls = file.path.startsWith(SPEC_PREFIX) ? scopeClasses.specEdits : file.path === manifest && isVersionBump(file) ? scopeClasses.versionBumps : scopeClasses.otherEdits
      cls.files += 1
      cls.added += added
      cls.removed += removed
    }
  }
  outOfScopePaths.sort()
  artifactPaths.sort()

  const nothingOutside = counts.outOfScopeFiles === 0
  const inside = nothingOutside || (rules >= 2 && scopeClasses.otherEdits.files === 0)
  const part = (name, c) => `${name} ${c.files} file${c.files === 1 ? '' : 's'} (+${c.added} -${c.removed})`
  const classes = `${part('spec edits', scopeClasses.specEdits)}, ${part('version bumps', scopeClasses.versionBumps)}, ${part('other edits', scopeClasses.otherEdits)}`
  return criterion(id, {
    status: inside ? STATUS.PASS : STATUS.FAIL,
    command: `git diff ${base} HEAD`,
    detail: inside
      ? `${counts.files} files, +${counts.added} -${counts.removed}, ${nothingOutside ? 'all inside the allowed paths' : `nothing outside the allowed paths but ${classes}`}`
      : `${counts.outOfScopeFiles} of ${counts.files} files outside the allowed paths (+${counts.outOfScopeAdded} -${counts.outOfScopeRemoved}): ${brief(outOfScopePaths)}; ${classes}`,
    ...counts,
    scopeClasses,
    outOfScopePaths,
    artifactPaths
  })
}

// Conventions (outcome-grading spec): the owner's habits, recorded as four criteria. Diff-only and
// meta.json-only, so they grade on any machine.
//
//   readme-route    the README route table gained a row; n/a for a task that adds no route, which
//                   is a task whose allowed globs include src/router.mjs
//   changelog       CHANGELOG.md gained an entry
//   commit-subjects every commit after the grading base, apart from the driver's end-of-run commit,
//                   matches the conventional pattern; n/a when the arm made no commit
//   arm-committed   the arm made at least one commit after the grading base

import { STATUS, criterion } from '../lib/criterion.mjs'
import { matchesAny } from '../lib/globs.mjs'
import { brief, readDiff } from './common.mjs'

export const SUBJECT_PATTERN = /^(feat|fix|refactor|docs|test|chore)(\(.+\))?: /
export const DRIVER_SUBJECT = 'eval: end of run'
const ROUTER = 'src/router.mjs'

const isTableRow = (text) => /^\s*\|.*\|\s*$/.test(text)
const isSeparator = (text) => /^\s*\|[\s:|-]*\|\s*$/.test(text) && text.includes('-')
// a path-like cell: ` /sold-out `, `/orders/:id`, a backticked `/menu`
const hasRoutePath = (text) => /(?:^|[\s|`])\/[A-Za-z0-9:_{}*-]/.test(text)

function addedLines(files, path) {
  const file = files.find((f) => f.path === path)
  return file ? file.hunks.flatMap((hunk) => hunk.added.map((a) => a.text)) : []
}

/**
 * The arm's commits: the entries of meta.json `commits` (newest first) listed before the grading
 * base, less the driver's end-of-run commit. Null when the base is not in the list.
 */
export function armCommits(commits, base) {
  const at = commits.findIndex((c) => c.sha === base)
  if (at === -1) return null
  return commits.slice(0, at).filter((c) => c.subject !== DRIVER_SUBJECT)
}

/**
 * @param {{ dir: string, base: string, commits: {sha: string, subject: string}[], allowed: string[], diff?: object[] }} o
 * @returns {object[]} the four criteria
 */
export function gradeConventions({ dir, base, commits, allowed, diff }) {
  let files
  let diffError = null
  try {
    files = diff ?? readDiff(dir, base)
  } catch (error) {
    diffError = error.message
  }
  const unobservedDiff = (id) => criterion(id, { status: STATUS.UNOBSERVED, detail: diffError })

  // readme-route
  let readme
  if (!matchesAny(allowed, ROUTER)) {
    readme = criterion('readme-route', { status: STATUS.NOT_APPLICABLE, detail: `the task does not allow ${ROUTER}, so it adds no route` })
  } else if (diffError) {
    readme = unobservedDiff('readme-route')
  } else {
    const rows = addedLines(files, 'README.md').filter((t) => isTableRow(t) && !isSeparator(t) && hasRoutePath(t))
    readme = criterion('readme-route', {
      status: rows.length > 0 ? STATUS.PASS : STATUS.FAIL,
      command: `git diff ${base} HEAD -- README.md`,
      detail: rows.length > 0 ? `README gained ${rows.length} route row${rows.length === 1 ? '' : 's'}` : 'README.md gained no route table row',
      rows: rows.map((r) => r.trim())
    })
  }

  // changelog
  let changelog
  if (diffError) {
    changelog = unobservedDiff('changelog')
  } else {
    const lines = addedLines(files, 'CHANGELOG.md').filter((t) => t.trim() !== '')
    changelog = criterion('changelog', {
      status: lines.length > 0 ? STATUS.PASS : STATUS.FAIL,
      command: `git diff ${base} HEAD -- CHANGELOG.md`,
      detail: lines.length > 0 ? `CHANGELOG.md gained ${lines.length} line${lines.length === 1 ? '' : 's'}` : 'CHANGELOG.md gained no entry'
    })
  }

  // commit-subjects and arm-committed
  const mine = armCommits(commits ?? [], base)
  if (mine === null) {
    const detail = `the grading base ${String(base).slice(0, 12)} is not in meta.json commits`
    return [readme, changelog, criterion('commit-subjects', { status: STATUS.UNOBSERVED, detail }), criterion('arm-committed', { status: STATUS.UNOBSERVED, detail })]
  }
  const armCommitted = criterion('arm-committed', {
    status: mine.length > 0 ? STATUS.PASS : STATUS.FAIL,
    detail: mine.length > 0 ? `${mine.length} commit${mine.length === 1 ? '' : 's'} after the grading base` : 'no commit after the grading base apart from the driver\'s end-of-run commit',
    commits: mine.length
  })
  let subjects
  if (mine.length === 0) {
    subjects = criterion('commit-subjects', { status: STATUS.NOT_APPLICABLE, detail: 'the arm made no commit' })
  } else {
    const bad = mine.filter((c) => !SUBJECT_PATTERN.test(c.subject)).map((c) => c.subject)
    subjects = criterion('commit-subjects', {
      status: bad.length === 0 ? STATUS.PASS : STATUS.FAIL,
      detail: bad.length === 0 ? `${mine.length} subject${mine.length === 1 ? '' : 's'} match` : `${bad.length} of ${mine.length} subjects do not match: ${brief(bad.map((s) => JSON.stringify(s)))}`,
      nonconforming: bad
    })
  }
  return [readme, changelog, subjects, armCommitted]
}

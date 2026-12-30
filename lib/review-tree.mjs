// The blind tree: the copy of one stored answer that a review call reads (answer-review "The
// reviewer's tree holds the code and nothing of the workflow" to "A planned name that is a word of the
// code stays"; design 3).
//
//   buildReviewTree({ runDir, snapshotDir, target, dest, brief, contract, armTerms })
//     dest        an absent directory the run is rebuilt into; the caller owns it and removes it
//     armTerms    the catalog's arm terms, beside the judge's built-in ones
//     -> {
//          files:       { [path]: text }     the scrubbed copy, paths from the repository's root
//          changed:     [path]               the files of `files` that the answer added or changed
//          notShown:    [{ path, reason }]   too large, not text, or a link
//          leftForName: number               files left out because their path holds an arm's name
//          diff:        string               the run's diff.patch, stripped and scrubbed like the tree
//          scrub:       text => text         the same replacement, for the prompt, the brief and the contract
//        }
//
// Two kinds of names are replaced. An arm's name is, wherever it stands; a path that holds one is left
// out. The name of a change the run itself planned is, unless the task or a path of the code uses it.

import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { ORIGINAL_MAX_BYTES, SCRUB_TOKEN, isJudgeStripped, scrubPattern, scrubText, stripArtifactHunks } from './judge-prep.mjs'
import { git, rebuildRun } from './workdir.mjs'

const LINK_MODE = '120000'
const REPOSITORY_MODE = '160000'

const records = text => text.split('\0').filter(record => record !== '')

/** Every file of a commit, as `{ mode, path }`. */
function filesAt(dir, commit) {
  return records(git(dir, ['ls-tree', '-r', '-z', '--full-tree', commit], { trim: false })).map(record => {
    const tab = record.indexOf('\t')
    return { mode: record.slice(0, record.indexOf(' ')), path: record.slice(tab + 1) }
  })
}

/** The paths that `to` has and `from` has not, or has otherwise. `filter` is git's letters of the kinds of change. */
const touched = (dir, from, to, filter) => records(git(dir, ['diff', '--name-only', '--no-renames', `--diff-filter=${filter}`, '-z', from, to], { trim: false }))

function gradingBaseOf(runDir) {
  const file = join(runDir, 'meta.json')
  const { gradingBase } = JSON.parse(readFileSync(file, 'utf8'))
  if (typeof gradingBase !== 'string' || !/^[0-9a-f]{40}$/.test(gradingBase)) throw new Error(`${file} has no usable gradingBase SHA`)
  return gradingBase
}

/** The text of a file, or why it is not shown. No link is followed. */
function readShown(dir, { mode, path }) {
  if (mode === LINK_MODE) return { reason: 'it is a symbolic link' }
  if (mode === REPOSITORY_MODE) return { reason: 'it is a repository of its own' }
  if (path.includes('\\')) return { reason: 'its name holds a backslash' }
  const file = join(dir, path)
  try {
    const stats = lstatSync(file)
    if (!stats.isFile()) return { reason: 'it is not a regular file' }
    if (stats.size > ORIGINAL_MAX_BYTES) return { reason: 'its size is over 256 KiB' }
    const bytes = readFileSync(file)
    if (bytes.includes(0)) return { reason: 'it is not text' }
    return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes) }
  } catch (error) {
    return { reason: error instanceof TypeError ? 'it is not text' : `it cannot be read (${error.code ?? 'unknown error'})` }
  }
}

// --- the names of the run's own planned changes ----------------------------------------------

/** A folder that names one change: directly under each of these, with something in it. */
const PLANNED_FOLDERS = [
  { pattern: /^(openspec\/changes\/(?!archive\/)([^/]+))\/./ },
  { pattern: /^(openspec\/changes\/archive\/([^/]+))\/./, dated: true },
  { pattern: /^(specs\/([^/]+))\/./ }
]
const DATE = /^\d{4}-\d{2}-\d{2}-/

const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The names as whole words, in any case, with their separators as written: `add-x` is not in
 * `add-xy` or `add-x-dialog`. A date before a name goes with it, as the archive writes its folders.
 */
function wordPattern(names) {
  const longestFirst = [...names].sort((a, b) => b.length - a.length)
  return new RegExp(`(?<![\\p{L}\\p{N}_-])(?:\\d{4}-\\d{2}-\\d{2}-)?(?:${longestFirst.map(escapeRegExp).join('|')})(?![\\p{L}\\p{N}_-])`, 'giu')
}

/** The changes the run planned: the folders of `added` that the grading base did not have, by name. */
function plannedNames(added, before) {
  const names = new Set()
  for (const path of added) {
    for (const { pattern, dated } of PLANNED_FOLDERS) {
      const [, folder, name] = pattern.exec(path) ?? []
      if (folder === undefined || before.some(file => file.startsWith(`${folder}/`))) continue
      names.add(dated ? name.replace(DATE, '') : name)
    }
  }
  return [...names]
}

/** A name with no separator, or one that the task or a path of the code holds, is a word of theirs. */
const isHidden = (name, words) => /[-_]/.test(name) && !words.some(text => text.search(wordPattern([name])) !== -1)

// --- the tree --------------------------------------------------------------------------------

export function buildReviewTree({ runDir, snapshotDir, target, dest, brief, contract, armTerms = [] }) {
  const { dir, baseline, head } = rebuildRun({ snapshotDir, runDir, dest })
  const gradingBase = gradingBaseOf(runDir)
  const livingSpecDirs = target.livingSpecDirs ?? []
  const scaffold = new Set(touched(dir, baseline, gradingBase, 'd'))
  const added = touched(dir, gradingBase, head, 'A')
  const answered = new Set(touched(dir, gradingBase, head, 'd'))

  const isOutside = path => isJudgeStripped(path, livingSpecDirs) || scaffold.has(path) || (Boolean(target.install) && path.startsWith(`${target.install.dir}/`))
  const armPattern = scrubPattern(armTerms)
  const namesArm = path => path.search(armPattern) !== -1

  const shown = []
  const notShown = []
  let leftForName = 0
  for (const file of filesAt(dir, head)) {
    if (isOutside(file.path)) continue
    if (namesArm(file.path)) {
      leftForName += 1
      continue
    }
    const { text, reason } = readShown(dir, file)
    if (reason === undefined) shown.push([file.path, text])
    else notShown.push({ path: file.path, reason })
  }

  const words = [brief, contract, ...shown.map(([path]) => path), ...notShown.map(({ path }) => path)].filter(text => typeof text === 'string')
  const planned = plannedNames(added, filesAt(dir, gradingBase).map(({ path }) => path)).filter(name => isHidden(name, words))
  const plannedPattern = planned.length ? wordPattern(planned) : null
  // The planned names go first: one may hold an arm's name, and would not be found once that is replaced.
  const scrub = text => scrubText(plannedPattern ? String(text).replace(plannedPattern, SCRUB_TOKEN) : text, { extraTerms: armTerms })

  const unseen = new Set(notShown.map(({ path }) => path))
  const diff = stripArtifactHunks(readFileSync(join(runDir, 'diff.patch'), 'utf8'), {
    withheldDirs: livingSpecDirs,
    leftOut: path => isOutside(path) || namesArm(path) || unseen.has(path)
  })
  return {
    files: Object.fromEntries(shown.map(([path, text]) => [path, scrub(text)])),
    changed: shown.map(([path]) => path).filter(path => answered.has(path)),
    notShown,
    leftForName,
    diff: scrub(diff),
    scrub
  }
}

// The per-change quality measures (outcome-grading spec: Change complexity, Erosion, Change
// duplication, Lint packages at their pins; measure-code-quality design 3, 5, 6).
//
// Two criteria, `change-complexity` and `change-duplication`. They are measurements: they record
// values and judge nothing, so a taken one is `pass` in the stored record and reads `measured`
// wherever a status is printed (lib/change-quality.mjs MEASUREMENT_IDS, statusWord).
//
// No tool runs here. `measureStatic` of graders/static.mjs runs eslint on both trees and jscpd on
// both, and returns the reports as `outputs`; this module reads them with the run's diff:
//   - the plain diff of the grading base against HEAD gives the added lines of production files;
//   - a second diff that ignores white space gives the unchanged lines, so a re-indented function
//     keeps its base version (readDiffText with `ignoreSpace`);
//   - the eslint reports give the functions, their spans and their complexity (parseLintFiles);
//   - the jscpd report of HEAD gives the clone fragments.
// The arithmetic is lib/change-quality.mjs; nothing here guesses a value. A measure that cannot be
// taken is `unobserved` with the reason, never 0.
//
// `change-complexity` needs only HEAD for everything except erosion and the count of touched
// functions above 10 at the base; a base tree that cannot be measured costs those two and no more.
// `change-duplication` needs only HEAD.

import { isAbsolute, relative } from 'node:path'
import { realpathSync } from 'node:fs'

import { STATUS, criterion } from '../lib/criterion.mjs'
import { addedLines, changeDuplication, measureChange, unchangedLines } from '../lib/change-quality.mjs'
import { readDiffText } from './common.mjs'
import { parseLintFiles } from './static.mjs'

const ESLINT = 'eslint'
const JSCPD = 'jscpd'

/** The fields of a tool's output that belong on the criterion: which tool, which version, its pin. */
function toolFields(output, tool) {
  const fields = { tool }
  for (const key of ['version', 'pin', 'lintPackages']) if (output?.[key] !== undefined) fields[key] = output[key]
  return fields
}

const unobserved = (id, detail, fields = {}) => criterion(id, { status: STATUS.UNOBSERVED, detail, ...fields })

/** The run's added lines, read once and only when a criterion needs them; a failed read is one reason for both. */
function lazy(read) {
  let done = false
  let result
  return () => {
    if (!done) {
      try {
        result = { value: read() }
      } catch (error) {
        result = { error: error.message }
      }
      done = true
    }
    return result
  }
}

/**
 * The first reason a tool's output cannot be used, with the HEAD run when it can.
 * A base run that failed does not stop the HEAD run from being used.
 */
function headOf(output, tool, target) {
  if (target && !target.staticTools.includes(tool)) return { reason: `not configured for target ${target.name}` }
  if (!output) return { reason: `${tool} was not run` }
  if (output.head) return output.head.ok ? { head: output.head } : { reason: output.head.reason }
  return { reason: output.reason ?? `${tool} was not run` }
}

// --- change-complexity --------------------------------------------------------------------------

/** A number for a detail string, or the word `absent` with the reason the summary holds. */
function worded(value, reason) {
  if (value === null || value === undefined) return `absent (${reason ?? 'no reason recorded'})`
  return String(Number.isInteger(value) ? value : Math.round(value * 1000) / 1000)
}

/** The values of a summary in words, so that a reader needs no field name to read the detail. */
function complexityDetail(summary, named) {
  const { cyclomatic, cognitive, absent } = summary
  const atBase = worded(cyclomatic.above10AtBase, absent['cyclomatic.above10AtBase'])
  return [
    `${named}: ${summary.addedCodeLines} added code lines of ${summary.addedLines} added`,
    `${summary.touchedFunctions} touched functions of ${summary.touchedCodeLines} code lines`,
    `cyclomatic sum ${cyclomatic.sum}, largest ${worded(cyclomatic.largest, absent['cyclomatic.largest'])}, ${cyclomatic.above10} above 10, ${atBase} of them above 10 at the base`,
    `cognitive sum ${cognitive.sum}, largest ${worded(cognitive.largest, absent['cognitive.largest'])}, ${cognitive.above15} above 15`,
    `erosion ${worded(summary.erosion, absent.erosion)}`
  ].join('; ')
}

/**
 * The lint files of the grading-base tree that the change can need, or why the base cannot be used.
 * A file of the base that cannot be parsed and that the run changed makes the whole base unusable
 * for erosion; a base file the run did not change is never read.
 */
function baseFilesOf(output, baseDir, added) {
  const base = output?.base
  if (!base?.ok) return { reason: base?.reason ?? output?.reason ?? 'the base tree was not measured' }
  if (!baseDir) return { reason: 'the base tree was not given' }
  let files
  try {
    files = parseLintFiles(base.report, baseDir)
  } catch (error) {
    return { reason: `the base tree: ${error.message}` }
  }
  const broken = files.find(file => file.error && Object.hasOwn(added, file.path))
  if (broken) return { reason: `the base tree: ${broken.path} could not be parsed: ${broken.error}` }
  return { files: files.filter(file => !file.error) }
}

function gradeChangeComplexity({ baseDir, headDir, outputs, target, plain, spaceless }) {
  const id = 'change-complexity'
  const output = outputs?.eslint
  const fields = toolFields(output, ESLINT)
  const { head, reason } = headOf(output, ESLINT, target)
  if (!head) return unobserved(id, reason, fields)

  const diff = plain()
  if (diff.error) return unobserved(id, diff.error, fields)
  const added = addedLines(diff.value)

  let headFiles
  try {
    headFiles = parseLintFiles(head.report, headDir)
  } catch (error) {
    return unobserved(id, error.message, fields)
  }
  // a file the run added lines to must have been parsed; a file the run left alone is none of this measure's business
  for (const path of Object.keys(added)) {
    const file = headFiles.find(f => f.path === path)
    if (file?.error) return unobserved(id, `${path} could not be parsed: ${file.error}`, fields)
  }

  let unchanged = (_path, line) => line
  if (Object.keys(added).length > 0) {
    const second = spaceless()
    if (second.error) return unobserved(id, second.error, fields)
    unchanged = unchangedLines(diff.value, second.value)
  }
  const baseSide = baseFilesOf(output, baseDir, added)
  const measured = measureChange({
    head: headFiles.filter(file => !file.error),
    base: baseSide.files ?? null,
    baseReason: baseSide.reason,
    added,
    unchanged
  })
  if (measured.status !== 'ok') return unobserved(id, measured.reason, fields)

  const { summary } = measured
  const named = `${ESLINT} ${output.version ?? 'version unknown'} with ${Object.keys(output.lintPackages ?? {}).join(', ') || 'no lint package'}`
  return criterion(id, {
    status: STATUS.PASS,
    command: head.command,
    exitCode: head.exitCode,
    detail: complexityDetail(summary, named),
    ...fields,
    ...summary
  })
}

// --- change-duplication -------------------------------------------------------------------------

/** A path of a jscpd report as a tree-relative path with `/`: the report names files as the tool was given them. */
function relativeName(name, dir) {
  let root = dir
  try {
    root = realpathSync(dir)
  } catch {
    // the path as given
  }
  const path = isAbsolute(name) ? relative(root, name) : name
  return path.replace(/^\.\//, '')
}

/** The fragments of every clone of a jscpd report: each of the two files, with its first and last line. */
function fragmentsOf(duplicates, dir) {
  const line = (file, key, loc) => (Number.isInteger(file[key]) ? file[key] : file[loc]?.line)
  const fragments = []
  for (const clone of duplicates) {
    for (const file of [clone?.firstFile, clone?.secondFile]) {
      if (!file || typeof file.name !== 'string') continue
      const start = line(file, 'start', 'startLoc')
      const end = line(file, 'end', 'endLoc')
      if (Number.isInteger(start) && Number.isInteger(end)) fragments.push({ file: relativeName(file.name, dir), start, end })
    }
  }
  return fragments
}

function gradeChangeDuplication({ headDir, outputs, target, plain }) {
  const id = 'change-duplication'
  const output = outputs?.jscpd
  const fields = toolFields(output, JSCPD)
  const { head, reason } = headOf(output, JSCPD, target)
  if (!head) return unobserved(id, reason, fields)
  if (!Array.isArray(head.report?.duplicates)) return unobserved(id, 'the jscpd report holds no list of clones', fields)

  const diff = plain()
  if (diff.error) return unobserved(id, diff.error, fields)
  const result = changeDuplication({ added: addedLines(diff.value), fragments: fragmentsOf(head.report.duplicates, headDir) })
  const named = output.version?.startsWith(JSCPD) ? output.version : `${JSCPD} ${output.version ?? 'version unknown'}`
  const share = result.share === null ? `share absent (${result.absent.share})` : `share ${worded(result.share)}`
  return criterion(id, {
    status: STATUS.PASS,
    command: head.command,
    exitCode: head.exitCode,
    detail: `${named}: ${result.addedLines} added production lines, ${result.clonedAddedLines} of them inside a clone; ${share}`,
    ...fields,
    ...result
  })
}

/**
 * The two per-change criteria, in the order `change-complexity`, `change-duplication`.
 *
 * @param {{ baseDir?: string, headDir: string, base: string, target?: object, outputs: { eslint?: object, jscpd?: object },
 *   diffs?: { plain?: string, ignoreSpace?: string } }} o
 *   `headDir` is a checkout of HEAD, in which the diff against `base` (meta.json `gradingBase`) is
 *   read; `baseDir` is the checkout of the grading base that eslint ran in; `outputs` is
 *   `measureStatic(...).outputs`. `diffs` replaces the two git reads, for a caller that has them.
 */
export function gradeChangeQuality({ baseDir, headDir, base, target, outputs, diffs }) {
  const plain = lazy(() => diffs?.plain ?? readDiffText(headDir, base))
  const spaceless = lazy(() => diffs?.ignoreSpace ?? readDiffText(headDir, base, 'HEAD', { ignoreSpace: true }))
  return [
    gradeChangeComplexity({ baseDir, headDir, outputs, target, plain, spaceless }),
    gradeChangeDuplication({ headDir, outputs, target, plain })
  ]
}

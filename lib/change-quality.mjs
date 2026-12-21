// The pure cores of the per-change quality measures (measure-code-quality design 3, 5, 6, 7).
// No tool runs here: the lint reports, the diffs and the clone fragments come in as data.
//
// A lint file is what the inline lint rule and the two complexity rules report for one file:
//   { path, functions: [{ id, start: { line, column }, end: { line, column } }],
//     tokens: { [codeLine]: [innermost function id of each token, in order; null outside any function] },
//     messages: [{ ruleId, line, column, message }] }
// Lines and columns count from 1, as eslint's do. Every key of `tokens` is a code line.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isArtifactPath } from './artifact-paths.mjs'
import { parseUnifiedDiff } from './diff.mjs'

const CODE_EXTENSION = /\.(?:js|mjs|cjs|jsx|ts|mts|cts|tsx)$/
const TEST_FILE = /\.(?:test|spec)\./
const CYCLOMATIC_LIMIT = 10
const COGNITIVE_LIMIT = 15

/** A production file: a code extension, outside node_modules, artifact paths and test code. */
export function isProductionPath(path) {
  if (typeof path !== 'string' || !CODE_EXTENSION.test(path)) return false
  const segments = path.split('/')
  const name = segments[segments.length - 1]
  if (segments.slice(0, -1).some(s => s === 'node_modules' || s === 'test' || s === 'tests')) return false
  if (TEST_FILE.test(name)) return false
  return !isArtifactPath(path)
}

/** The added lines of production files in a unified diff, by path, in ascending order. */
export function addedLines(diffText) {
  const out = {}
  for (const file of parseUnifiedDiff(diffText)) {
    if (file.status === 'deleted' || !isProductionPath(file.path)) continue
    const lines = file.hunks.flatMap(h => h.added.map(a => a.line)).sort((a, b) => a - b)
    if (lines.length) out[file.path] = lines
  }
  return out
}

/** Head line to base line over the hunks of one file, written for `git diff -U0`. */
function mapperOf(file) {
  const hunks = [...file.hunks].sort((a, b) => a.newStart - b.newStart)
  return line => {
    let delta = 0
    for (const h of hunks) {
      if (h.newLines > 0) {
        if (line < h.newStart) break
        if (line < h.newStart + h.newLines) return null
      } else if (line <= h.newStart) break
      delta += h.oldLines - h.newLines
    }
    return line + delta
  }
}

/**
 * The map from an unchanged HEAD line to its base line. The second diff ignores white space; a file
 * of the plain diff that it leaves out changed in white space only, so each of its lines maps to itself.
 */
export function unchangedLines(plainDiff, ignoreSpaceDiff) {
  const maps = new Map()
  for (const file of parseUnifiedDiff(ignoreSpaceDiff)) maps.set(file.path, mapperOf(file))
  return (path, line) => (maps.has(path) ? maps.get(path)(line) : line)
}

const before = (a, b) => a.line < b.line || (a.line === b.line && a.column <= b.column)

/** The functions of one lint file with their measures, or `{ error }` with the place of the fault. */
function functionsOfFile(file) {
  const spans = file.functions.map(f => ({ ...f, cyclomatic: null, cognitive: 0 }))
  const innermost = (line, column) => {
    let best = null
    for (const s of spans) {
      const here = { line, column }
      if (!before(s.start, here) || !before(here, s.end)) continue
      if (!best || before(best.start, s.start)) best = s
    }
    return best
  }
  const seen = new Set()
  for (const m of file.messages ?? []) {
    const cyclomatic = m.ruleId === 'complexity'
    const cognitive = m.ruleId === 'sonarjs/cognitive-complexity'
    if (!cyclomatic && !cognitive) continue
    if (/^Class (?:field initializer|static block)/.test(m.message)) continue
    const place = `${file.path}:${m.line}:${m.column}`
    const span = innermost(m.line, m.column)
    if (!span) return { error: `a ${m.ruleId} message at ${place} fits no function` }
    const key = `${m.ruleId}#${span.id}`
    if (seen.has(key)) return { error: `two ${m.ruleId} messages on one function, the second at ${place}` }
    seen.add(key)
    const number = Number((cyclomatic ? /complexity of (\d+)/i : /from (\d+) to/i).exec(m.message)?.[1])
    if (!Number.isFinite(number)) return { error: `the ${m.ruleId} message at ${place} holds no number` }
    if (cyclomatic) span.cyclomatic = number
    else span.cognitive = number
  }
  const codeLines = Object.keys(file.tokens ?? {}).map(Number)
  const out = []
  for (const s of spans) {
    if (s.cyclomatic === null) return { error: `no complexity message for the function at ${file.path}:${s.start.line}:${s.start.column}` }
    out.push({
      path: file.path,
      id: s.id,
      start: s.start,
      end: s.end,
      codeLines: codeLines.filter(l => l >= s.start.line && l <= s.end.line).length,
      cyclomatic: s.cyclomatic,
      cognitive: s.cognitive
    })
  }
  return { functions: out }
}

/** The functions that the added lines touch: each holds a token on an added code line as its innermost. */
export function touchedFunctions({ files, added }) {
  const functions = []
  for (const path of Object.keys(added ?? {})) {
    const lines = added[path]
    if (!lines?.length) continue
    const file = files.find(f => f.path === path)
    if (!file) return { status: 'unobserved', reason: `${path} has no lint report` }
    const parsed = functionsOfFile(file)
    if (parsed.error) return { status: 'unobserved', reason: parsed.error }
    const ids = new Set()
    for (const line of lines) for (const owner of file.tokens?.[line] ?? []) if (owner !== null && owner !== undefined) ids.add(owner)
    for (const f of parsed.functions) if (ids.has(f.id)) functions.push(f)
  }
  return { status: 'ok', functions }
}

/**
 * The base function that each HEAD function came from, by tokens on unchanged lines. `unchanged`
 * maps a HEAD line to its base line or null. The pairs with most shared tokens are matched first,
 * each function once; an equal count goes to the earlier function.
 */
export function baseVersions({ head, base, unchanged }) {
  const counts = new Map()
  for (const key of Object.keys(head.tokens ?? {})) {
    const line = Number(key)
    const baseLine = unchanged(line)
    if (baseLine === null || baseLine === undefined) continue
    const mine = head.tokens[line]
    const theirs = base.tokens?.[baseLine]
    if (!theirs || theirs.length !== mine.length) continue
    mine.forEach((h, i) => {
      const b = theirs[i]
      if (h === null || h === undefined || b === null || b === undefined) return
      const k = `${h}:${b}`
      counts.set(k, (counts.get(k) ?? 0) + 1)
    })
  }
  const pairs = [...counts].map(([k, n]) => ({ h: Number(k.split(':')[0]), b: Number(k.split(':')[1]), n }))
  pairs.sort((x, y) => y.n - x.n || x.h - y.h || x.b - y.b)
  const usedHead = new Set()
  const usedBase = new Set()
  const out = {}
  for (const p of pairs) {
    if (usedHead.has(p.h) || usedBase.has(p.b)) continue
    usedHead.add(p.h)
    usedBase.add(p.b)
    out[p.h] = p.b
  }
  return out
}

const massOf = f => f.cyclomatic * Math.sqrt(f.codeLines)

/** The complexity summary of a change, or `unobserved` with the reason. */
export function measureChange({ head, base, baseReason, added, unchanged }) {
  const touched = touchedFunctions({ files: head, added })
  if (touched.status !== 'ok') return touched
  const functions = touched.functions
  let addedTotal = 0
  let addedCode = 0
  for (const [path, lines] of Object.entries(added ?? {})) {
    const file = head.find(f => f.path === path)
    addedTotal += lines.length
    addedCode += lines.filter(l => file && l.toString() in (file.tokens ?? {})).length
  }
  const absent = {}
  const largest = key => (functions.length ? Math.max(...functions.map(f => f[key])) : null)
  const sum = key => functions.reduce((n, f) => n + f[key], 0)
  const summary = {
    addedLines: addedTotal,
    addedCodeLines: addedCode,
    touchedFunctions: functions.length,
    touchedCodeLines: sum('codeLines'),
    cyclomatic: { sum: sum('cyclomatic'), largest: largest('cyclomatic'), above10: functions.filter(f => f.cyclomatic > CYCLOMATIC_LIMIT).length, above10AtBase: 0 },
    cognitive: { sum: sum('cognitive'), largest: largest('cognitive'), above15: functions.filter(f => f.cognitive > COGNITIVE_LIMIT).length },
    erosion: null,
    absent
  }
  if (!functions.length) {
    for (const key of ['erosion', 'cyclomatic.largest', 'cognitive.largest']) absent[key] = 'no touched function'
    return { status: 'ok', summary }
  }

  // base versions of the touched functions
  let baseOf = null
  if (base === null || base === undefined) {
    const reason = baseReason || 'the base tree was not measured'
    summary.cyclomatic.above10AtBase = null
    absent['cyclomatic.above10AtBase'] = reason
    absent.erosion = reason
  } else {
    baseOf = new Map()
    let fault = null
    for (const path of new Set(functions.map(f => f.path))) {
      const headFile = head.find(f => f.path === path)
      const baseFile = base.find(f => f.path === path)
      if (!baseFile) continue
      const parsed = functionsOfFile(baseFile)
      if (parsed.error) {
        fault ??= `the base tree: ${parsed.error}`
        continue
      }
      const versions = baseVersions({ head: headFile, base: baseFile, unchanged: line => unchanged(path, line) })
      for (const [h, b] of Object.entries(versions)) {
        const found = parsed.functions.find(f => f.id === b)
        if (found) baseOf.set(`${path}#${h}`, found)
      }
    }
    if (fault) {
      summary.cyclomatic.above10AtBase = null
      absent['cyclomatic.above10AtBase'] = fault
      absent.erosion = fault
      baseOf = null
    }
  }
  if (!baseOf) return { status: 'ok', summary }

  summary.cyclomatic.above10AtBase = functions.filter(f => f.cyclomatic > CYCLOMATIC_LIMIT && (baseOf.get(`${f.path}#${f.id}`)?.cyclomatic ?? 0) > CYCLOMATIC_LIMIT).length
  let total = 0
  let over = 0
  for (const f of functions) {
    const old = baseOf.get(`${f.path}#${f.id}`)
    const mass = Math.max(0, massOf(f) - (old ? massOf(old) : 0))
    total += mass
    if (f.cyclomatic > CYCLOMATIC_LIMIT) over += mass
  }
  if (total > 0) summary.erosion = over / total
  else absent.erosion = 'no added complexity'
  return { status: 'ok', summary }
}

/** The added lines inside a clone fragment of their file; one line counts once. */
export function changeDuplication({ added, fragments }) {
  let addedTotal = 0
  let cloned = 0
  for (const [path, lines] of Object.entries(added ?? {})) {
    const mine = (fragments ?? []).filter(f => f.file === path)
    for (const line of new Set(lines)) {
      addedTotal++
      if (mine.some(f => line >= f.start && line <= f.end)) cloned++
    }
  }
  const absent = {}
  if (!addedTotal) absent.share = 'no added production line'
  return { addedLines: addedTotal, clonedAddedLines: cloned, share: addedTotal ? cloned / addedTotal : null, absent }
}

/** The criteria that record a measurement; their stored status stays `pass`. */
export const MEASUREMENT_IDS = Object.freeze(['duplication', 'unused-exports', 'complexity', 'artifacts', 'change-complexity', 'change-duplication'])

/** The word to print for a criterion: `measured` for a taken measurement, else the status as it is. */
export function statusWord(id, status) {
  return MEASUREMENT_IDS.includes(id) && status === 'pass' ? 'measured' : status
}

const QUALITY_IDS = ['change-complexity', 'change-duplication']
const withoutKeys = (object, keys) => Object.fromEntries(Object.entries(object).filter(([k]) => !keys.includes(k)))

/** True for a row written before the quality field existed. */
export function rowLacksQuality(row) {
  return !(row?.quality && typeof row.quality === 'object')
}

/**
 * The quality measures of a run and where each came from: the row, the run's grades.json
 * (a regrade; only these two criteria are read from it), or none, with the reason.
 */
export function qualityMeasuresOf(row, runDir) {
  let criteria = []
  try {
    const parsed = JSON.parse(readFileSync(join(runDir, 'grades.json'), 'utf8'))
    if (Array.isArray(parsed?.criteria)) criteria = parsed.criteria
  } catch {
    // no readable grades.json: nothing to regrade from
  }
  const out = {}
  for (const id of QUALITY_IDS) {
    const entry = rowLacksQuality(row) ? null : row.quality[id]
    if (entry && typeof entry === 'object' && entry.status !== 'unobserved') {
      out[id] = { source: 'row', values: withoutKeys(entry, ['status']) }
      continue
    }
    const regrade = criteria.find(c => c?.id === id)
    if (regrade && regrade.status !== 'unobserved') {
      out[id] = { source: 'regrade', values: withoutKeys(regrade, ['id', 'status', 'detail']) }
    } else if (regrade) {
      out[id] = { source: 'none', reason: regrade.detail || entry?.reason || 'unobserved in the regrade' }
    } else if (entry) {
      out[id] = { source: 'none', reason: entry.reason || 'unobserved' }
    } else {
      out[id] = { source: 'none', reason: 'the row holds no quality field and grades.json holds no regrade of this measure' }
    }
  }
  return out
}

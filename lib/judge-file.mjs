// The judge file of a run directory (spec: judged-grading "Judge file schema 2"; design 11).
//
//   JUDGE_SCHEMA            'chronometer.judge/2', what the judge writes
//   JUDGE_SCHEMA_1          the earlier schema, 'chronometer.judge/1', which every reader still accepts
//   readJudgeFile(dir)      the parsed file of `<dir>/judge.json` in either schema, or null
//   judgeFileProblem(dir)   null when the file is usable or absent; otherwise a short reason it cannot be used
//
// A schema 1 file holds no `design` score; a reader treats a dimension the file lacks as not judged.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const JUDGE_SCHEMA = 'chronometer.judge/2'
export const JUDGE_SCHEMA_1 = 'chronometer.judge/1'
export const JUDGE_SCHEMAS = Object.freeze([JUDGE_SCHEMA_1, JUDGE_SCHEMA])

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const short = message => {
  const line = String(message).replace(/\s+/g, ' ').trim()
  return line.length > 100 ? `${line.slice(0, 99)}…` : line
}

/** `{ parsed }`, `{ absent: true }` or `{ problem }`: one read of the file, shared by both functions. */
function look(dir) {
  if (typeof dir !== 'string' || !dir) return { absent: true }
  let text
  try {
    text = readFileSync(join(dir, 'judge.json'), 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return { absent: true }
    return { problem: `judge.json unreadable: ${error.code ?? short(error.message)}` }
  }
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    return { problem: `judge.json unreadable: not JSON, ${short(error.message)}` }
  }
  if (!isObject(parsed)) return { problem: 'judge.json unreadable: not a JSON object' }
  if (!JUDGE_SCHEMAS.includes(parsed.schema)) {
    const found = typeof parsed.schema === 'string' && parsed.schema !== '' ? parsed.schema : 'missing'
    return { problem: `judge.json unreadable: schema ${found}, expected ${JUDGE_SCHEMA_1} or ${JUDGE_SCHEMA}` }
  }
  return { parsed }
}

/** The stored judge file of a run in either schema, or null when there is none or it cannot be used. */
export function readJudgeFile(dir) {
  return look(dir).parsed ?? null
}

/** Why a judge file cannot be used, for the summary; null when it can, and null when there is no file. */
export function judgeFileProblem(dir) {
  return look(dir).problem ?? null
}

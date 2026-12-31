// review.json, the record of a review beside a run's judge.json (answer-review: Each reply is stored
// when its call returns; A write replaces only its own pass; design 1, 6, 8). This is the one place
// that names its schema and the statuses of a problem.

import { randomBytes } from 'node:crypto'
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const REVIEW_SCHEMA = 'chronometer.review/1'

/** The status of a problem (design 6). */
export const REVIEW_STATUSES = Object.freeze(['dropped', 'refuted', 'shown', 'not-shown', 'read-only', 'undecided'])

const FILE = 'review.json'

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)

/** `{ data }` of a usable file, `{ data: null }` of none, `{ why }` of one that cannot be used. */
function load(dir) {
  let text
  try {
    text = readFileSync(join(dir, FILE), 'utf8')
  } catch (err) {
    return err.code === 'ENOENT' ? { data: null } : { why: err.message }
  }
  let data
  try {
    data = JSON.parse(text)
  } catch (err) {
    return { why: `not JSON (${err.message})` }
  }
  if (!isObject(data)) return { why: 'it does not hold a JSON object' }
  if (data.schema !== REVIEW_SCHEMA) return { why: `its schema is ${JSON.stringify(data.schema)}, not ${REVIEW_SCHEMA}` }
  if (!isObject(data.passes)) return { why: 'its passes are not an object' }
  return { data }
}

const unreadable = why => `${FILE} unreadable: ${why}`

/** The parsed `<dir>/review.json`, or null when it is absent or cannot be used. */
export function readReviewFile(dir) {
  return load(dir).data ?? null
}

/** Why `<dir>/review.json` cannot be used, or null when it can, or is absent. */
export function reviewFileProblem(dir) {
  const { why } = load(dir)
  return why === undefined ? null : unreadable(why)
}

/**
 * Put `record` at `passes[String(pass)]`, leaving every other pass as the file holds it now. The file
 * is read again on each call, and the new one takes its place by a rename. Throws, writing nothing,
 * on a file that cannot be used. Returns what was written.
 */
export function writeReviewPass(dir, pass, record) {
  const { data, why } = load(dir)
  if (why !== undefined) throw new Error(unreadable(why))
  const next = { schema: REVIEW_SCHEMA, passes: { ...data?.passes, [String(pass)]: record } }
  const temporary = join(dir, `${FILE}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`)
  try {
    writeFileSync(temporary, `${JSON.stringify(next, null, 2)}\n`, { flag: 'wx' })
    renameSync(temporary, join(dir, FILE))
  } finally {
    rmSync(temporary, { force: true })
  }
  return next
}

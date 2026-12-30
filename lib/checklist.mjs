// The checklist of a task: what every answer of it is reviewed against (answer-review "A fixed
// checklist per task", "No checklist item rests on the living specs alone"; design 4).
//
//   readChecklist({ dir, task, brief, contract, snapshotDir, livingSpecDirs, behaviours })
//     -> { items, sha256, copy }              throws, naming the task and every problem, when `<dir>/<task>.json`
//        cannot be used. `behaviours` holds the ids the task declares. `copy` is the JSON text a call
//        gets: id, text and basis of each item, and no behaviour id.
//   basisProblem(basis, { brief, contract, snapshotDir, livingSpecDirs, scrub }) -> why it does not hold, or null
//
// A checklist says what a task's rules are, so it is a private file and never tracked. A quote proves
// that the words are there. That they say what the item says is the author's to answer for.

import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join, posix } from 'node:path'

import { isJudgeStripped, isQuoted } from './judge-prep.mjs'

export const CHECKLIST_SCHEMA = 'chronometer.checklist/1'
export const MAX_ITEMS = 40

const ITEM_ID = /^C[1-9]\d*$/

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const isText = value => typeof value === 'string' && value.trim() !== ''

/**
 * The text of a snapshot's file, or null when the snapshot holds no such file. The name must be the one
 * the snapshot has, letter for letter, also on a file system that ignores case, and no link is followed:
 * either would lead past the path rule.
 */
function snapshotText(snapshotDir, path) {
  let current = snapshotDir
  try {
    for (const part of path.split('/')) {
      if (!readdirSync(current).includes(part)) return null
      current = join(current, part)
      if (lstatSync(current).isSymbolicLink()) return null
    }
    return lstatSync(current).isFile() ? readFileSync(current, 'utf8') : null
  } catch {
    return null
  }
}

const isPlainPath = path => !path.startsWith('/') && !path.includes('\\') && posix.normalize(path) === path && path !== '.' && path.split('/')[0] !== '..'

/**
 * Why a basis does not hold, or null: a `request` quotes the brief or the contract, a `code` quotes a
 * file of the snapshot that the path rule keeps, and nothing else is a basis. `scrub` gives the texts
 * as the reader of the quote saw them; without it they are compared as they are.
 */
export function basisProblem(basis, { brief, contract, snapshotDir, livingSpecDirs = [], scrub = text => text }) {
  if (!isObject(basis)) return 'it has no basis'
  if (basis.kind === 'request') {
    if (!isText(basis.quote)) return 'its request basis has no quote'
    const texts = [brief, contract].filter(text => typeof text === 'string').map(scrub)
    return isQuoted(basis.quote, texts) ? null : 'its quote is in neither the brief nor the contract'
  }
  if (basis.kind !== 'code') return `its basis is of the kind ${JSON.stringify(basis.kind ?? null)}, not request or code`
  const { path, quote } = basis
  if (!isText(path)) return 'its code basis names no path'
  if (!isPlainPath(path)) return `its basis names ${path}, which is not a plain path inside the repository`
  if (isJudgeStripped(path, livingSpecDirs)) return `its basis names ${path}, which the reviewer is never shown`
  if (!isText(quote)) return `its basis names ${path} and quotes nothing of it`
  const text = snapshotText(snapshotDir, path)
  if (text === null) return `its basis names ${path}, which the snapshot does not hold: the task did not start with that rule`
  return isQuoted(quote, [scrub(text)]) ? null : `its quote is not in ${path} of the snapshot: the task did not start with that rule`
}

/** A basis with the keys it may have and no other, so that nothing beside it reaches a call. */
const plainBasis = ({ kind, path, quote }) => (kind === 'code' ? { kind, path, quote } : { kind, quote })

function itemProblems(item, index, seen, context) {
  if (!isObject(item)) return [`item ${index + 1} is not an object`]
  const { id, text, basis, behaviours } = item
  if (typeof id !== 'string' || !ITEM_ID.test(id)) return [`item ${index + 1} has the id ${JSON.stringify(id ?? null)}; an id is C1, C2, ...`]
  const problems = []
  if (seen.has(id)) problems.push(`item ${id}: another item has the same id`)
  seen.add(id)
  if (!isText(text)) problems.push(`item ${id}: it has no text`)
  if (behaviours !== undefined) {
    if (!Array.isArray(behaviours)) problems.push(`item ${id}: its behaviours are not a list`)
    else {
      const unknown = behaviours.filter(name => !context.behaviours.includes(name))
      if (unknown.length) problems.push(`item ${id}: the task does not declare the behaviour ${unknown.join(', ')}`)
    }
  }
  const problem = basisProblem(basis, context)
  if (problem !== null) problems.push(`item ${id}: ${problem}`)
  return problems
}

export function readChecklist({ dir, task, brief, contract, snapshotDir, livingSpecDirs = [], behaviours = [] }) {
  const file = join(dir, `${task}.json`)
  const refuse = problems => new Error(`task ${task}: ${problems.length === 1 ? problems[0] : `\n    ${problems.join('\n    ')}`} (${file})`)
  let bytes
  try {
    bytes = readFileSync(file)
  } catch (error) {
    throw refuse([error.code === 'ENOENT' ? 'it has no checklist' : `its checklist cannot be read: ${error.message}`])
  }
  let list
  try {
    list = JSON.parse(bytes.toString('utf8'))
  } catch (error) {
    throw refuse([`its checklist is not JSON: ${error.message}`])
  }
  if (!isObject(list) || list.schema !== CHECKLIST_SCHEMA) throw refuse([`its checklist has the schema ${JSON.stringify(list?.schema ?? null)}, not ${CHECKLIST_SCHEMA}`])
  if (list.task !== task) throw refuse([`its checklist is written for ${JSON.stringify(list.task ?? null)}`])
  const { items } = list
  if (!Array.isArray(items) || items.length < 1 || items.length > MAX_ITEMS) {
    throw refuse([`its checklist holds ${Array.isArray(items) ? items.length : 'no list of'} items; it takes 1 to ${MAX_ITEMS}`])
  }
  const seen = new Set()
  const problems = items.flatMap((item, index) => itemProblems(item, index, seen, { brief, contract, snapshotDir, livingSpecDirs, behaviours }))
  if (problems.length) throw refuse(problems)
  return {
    items,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    copy: `${JSON.stringify({ schema: CHECKLIST_SCHEMA, task, items: items.map(({ id, text, basis }) => ({ id, text, basis: plainBasis(basis) })) }, null, 2)}\n`
  }
}

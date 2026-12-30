// A list of answers that are no ledger runs (problem-count: Answers from a list; answer-review: An
// answer from a list is reviewed like a run; design 7). Each answer's directory is in the stored shape
// of a run directory.
//
//   readAnswersList(file, { tasks }) -> [{ id, task, dir, role, parent?, models }]
//     `tasks` holds the phase's task ids. A relative `dir` is read from the folder of the list. Throws
//     one Error that names every problem.

import { readFileSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

export const ANSWERS_SCHEMA = 'chronometer.answers/1'

const ROLES = Object.freeze(['reference', 'good', 'planted', 'trial'])

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const isText = value => typeof value === 'string' && value.trim() !== ''

function isDirectory(path) {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

export function readAnswersList(file, { tasks }) {
  const refuse = problems => new Error(`the list of answers ${file} is refused:\n  ${problems.join('\n  ')}`)
  let list
  try {
    list = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    throw refuse([`it cannot be read: ${error.message}`])
  }
  if (!isObject(list) || list.schema !== ANSWERS_SCHEMA) throw refuse([`its schema is ${JSON.stringify(list?.schema ?? null)}, not ${ANSWERS_SCHEMA}`])
  if (!Array.isArray(list.answers) || list.answers.length === 0) throw refuse(['it holds no list of answers'])

  const problems = []
  const read = []
  const byId = new Map()
  const references = new Map()
  for (const [index, entry] of list.answers.entries()) {
    if (!isObject(entry) || !isText(entry.id)) {
      problems.push(`answer ${index + 1} has no id`)
      continue
    }
    const { id, task, dir, role, parent, models = [] } = entry
    const bad = message => problems.push(`answer ${id}: ${message}`)
    if (byId.has(id)) bad('another answer has the same id')
    else byId.set(id, entry)
    if (!tasks.includes(task)) bad(`the phase holds no task ${task ?? '(none given)'}`)
    if (!ROLES.includes(role)) bad(`its role is ${JSON.stringify(role ?? null)}, not one of ${ROLES.join(', ')}`)
    const path = isText(dir) ? resolve(dirname(file), dir) : null
    if (path === null) bad('it names no directory')
    else if (!isDirectory(path)) bad(`its directory ${dir} is not there`)
    if (!Array.isArray(models) || !models.every(isText)) bad('its models are not a list of model ids')
    if (role === 'reference') {
      if (references.has(task)) bad(`task ${task} already has the reference answer ${references.get(task)}; a task takes one`)
      else references.set(task, id)
    }
    read.push({ id, task, dir: path, role, ...(parent === undefined ? {} : { parent }), models })
  }
  // A parent may stand anywhere in the list, so it is looked up when every id is known.
  for (const { id, task, role, parent } of read) {
    if (role !== 'planted') continue
    if (!isText(parent)) problems.push(`answer ${id}: a planted answer names its parent`)
    else if (parent === id || byId.get(parent)?.task !== task) problems.push(`answer ${id}: the list holds no other answer ${parent} of task ${task} to be its parent`)
  }
  if (problems.length) throw refuse(problems)
  return read
}

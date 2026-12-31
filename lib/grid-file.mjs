// The grid of a task, results/<phase>/grid/<task>.json (problem-count: The grid is stored and a cell is
// not run twice; design 8). This is the one place that names its schema.
//
//   readGridFile(file)          the parsed file, or null when it is absent or cannot be used
//   gridFileProblem(file)       null when the file is usable or absent, else why it cannot be used
//   writeGridFile(file, data)   `{ schema, ...data }` as a new file that takes the old one's place

import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname } from 'node:path'

export const GRID_SCHEMA = 'chronometer.grid/1'

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)

/** `{ parsed }`, `{ absent: true }` or `{ problem }`: one read of the file, shared by both functions. */
function look(file) {
  const unreadable = why => ({ problem: `${basename(file)} unreadable: ${why}` })
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    return error.code === 'ENOENT' ? { absent: true } : unreadable(error.code ?? error.message)
  }
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    return unreadable(`not JSON, ${error.message.replace(/\s+/g, ' ')}`)
  }
  if (!isObject(parsed)) return unreadable('not a JSON object')
  if (parsed.schema !== GRID_SCHEMA) return unreadable(`schema ${parsed.schema ?? 'missing'}, expected ${GRID_SCHEMA}`)
  return { parsed }
}

export function readGridFile(file) {
  return look(file).parsed ?? null
}

export function gridFileProblem(file) {
  return look(file).problem ?? null
}

export function writeGridFile(file, data) {
  mkdirSync(dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  try {
    writeFileSync(temporary, `${JSON.stringify({ schema: GRID_SCHEMA, ...data }, null, 2)}\n`, { flag: 'wx' })
    renameSync(temporary, file)
  } finally {
    rmSync(temporary, { force: true })
  }
}

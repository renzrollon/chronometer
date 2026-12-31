// The frozen list of faults found in review (eval-report: Faults found in review come from a frozen
// list; decide-on-quality design D7). The review is made outside the harness; this reads its counts.
//
//   readReviewFaults(dir, runs)   null without the folder, else
//                                 { sha256: { list, key }, planted: { bugs, found }, counts: { [phase id]: { [run id]: n } } }
//
// `runs` is `{ [phase id]: [run ids with a row] }` of the two phases that the key may name.
//
// `<dir>/faults.json`     { schema, answers: { [blind id]: whole number }, planted: { bugs, found } }, other keys
//                         ignored; `planted` counts the bugs planted in the control answers and those found
// `<dir>/key.json`        { [blind id]: { phase, runId } }, or { planted: true } for a control answer, which is no run
// `<dir>/faults.sha256`   the hashes of both, as `shasum -a 256 faults.json key.json` writes them, made when
//                         the list is frozen
//
// Both hashes are checked before anything is read from the key. A phase and its control hold the same run
// ids, so a count is found by its phase and its run id. Whatever does not fit refuses the list, naming the file.

import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const REVIEW_FAULTS_SCHEMA = 'chronometer.review-faults/1'

const LIST = 'faults.json'
const KEY = 'key.json'
const HASHES = 'faults.sha256'

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const isName = value => typeof value === 'string' && value !== ''
const isCount = value => Number.isSafeInteger(value) && value >= 0
const quoted = names => names.map(name => JSON.stringify(name)).join(', ')
const hashOf = bytes => createHash('sha256').update(bytes).digest('hex')

const refuse = (file, why) => {
  throw new Error(`the list of faults found in review is refused: ${file} ${why}`)
}

function bytesOf(file) {
  try {
    return readFileSync(file)
  } catch (error) {
    return refuse(file, error.code === 'ENOENT' ? 'is missing' : `cannot be read (${error.code ?? error.message})`)
  }
}

/** The names that stand twice in one object of a JSON text that parses. JSON.parse keeps the last one and says nothing. */
function repeatedNames(text) {
  const repeated = []
  const open = []
  let last = null
  for (const [token] of text.matchAll(/"(?:[^"\\]|\\.)*"|[{}[\]:]/g)) {
    if (token === '{') open.push(new Set())
    else if (token === '[') open.push(null)
    else if (token === '}' || token === ']') open.pop()
    else if (token !== ':') last = JSON.parse(token)
    else {
      const names = open.at(-1)
      if (names.has(last)) repeated.push(last)
      names.add(last)
    }
  }
  return repeated
}

function objectOf(file, bytes) {
  const text = bytes.toString('utf8')
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    refuse(file, `is not JSON: ${error.message.replace(/\s+/g, ' ')}`)
  }
  if (!isObject(parsed)) refuse(file, 'is not a JSON object')
  const repeated = repeatedNames(text)
  return repeated.length ? refuse(file, `holds ${quoted(repeated)} twice, so one of the two would be lost`) : parsed
}

/** The hash that `shasum` wrote for each of the two files. */
function frozenHashes(file) {
  const lines = bytesOf(file).toString('utf8').split('\n').filter(line => line.trim() !== '')
  const hashes = new Map(lines.map(line => {
    const [, hash, name] = /^([0-9a-f]{64})\s+\*?(\S+)\s*$/i.exec(line) ?? refuse(file, `holds the line ${JSON.stringify(line)}, which is no line of shasum -a 256`)
    return [name, hash.toLowerCase()]
  }))
  if (lines.length !== 2 || ![LIST, KEY].every(name => hashes.has(name))) refuse(file, `must hold one hash of ${LIST} and one of ${KEY}, as shasum -a 256 ${LIST} ${KEY} writes them`)
  return hashes
}

/** The bugs planted in the control answers and how many of them the reviewers found. */
function plantedOf(file, planted) {
  if (!isObject(planted)) refuse(file, 'does not say under "planted" how many planted bugs there were and how many were found')
  const { bugs, found } = planted
  if (!isCount(bugs) || bugs < 1 || !isCount(found) || found > bugs) refuse(file, `holds "planted" with ${JSON.stringify(bugs ?? null)} bugs and ${JSON.stringify(found ?? null)} found; bugs must be a whole number of at least 1, and found one from 0 to bugs`)
  return { bugs, found }
}

/** The run that an entry of the key names, or null for a control answer with planted bugs. */
function runOfEntry(file, id, entry, runs) {
  const says = `gives ${JSON.stringify(id)}`
  if (isObject(entry) && Object.hasOwn(entry, 'planted')) {
    if (entry.planted !== true || Object.hasOwn(entry, 'phase') || Object.hasOwn(entry, 'runId')) refuse(file, `${says} "planted" beside a phase or a run, or not as true; a control answer is no run`)
    return null
  }
  if (!isName(entry?.phase) || !isName(entry?.runId)) refuse(file, `${says} neither a phase and a runId nor "planted": true`)
  if (!Object.hasOwn(runs, entry.phase)) refuse(file, `${says} the phase ${JSON.stringify(entry.phase)}, which is not one of ${quoted(Object.keys(runs))}`)
  if (!runs[entry.phase].includes(entry.runId)) refuse(file, `${says} the run ${JSON.stringify(entry.runId)} of ${entry.phase}, which has no row there`)
  return { phase: entry.phase, runId: entry.runId }
}

export function readReviewFaults(dir, runs) {
  if (!existsSync(dir)) return null
  const files = { list: join(dir, LIST), key: join(dir, KEY) }
  const bytes = { list: bytesOf(files.list), key: bytesOf(files.key) }
  const sha256 = { list: hashOf(bytes.list), key: hashOf(bytes.key) }
  const frozen = frozenHashes(join(dir, HASHES))
  for (const [file, name] of [['list', LIST], ['key', KEY]]) {
    if (sha256[file] !== frozen.get(name)) refuse(files[file], `was changed after it was frozen: its SHA-256 is ${sha256[file]}, and ${HASHES} holds ${frozen.get(name)}`)
  }

  const { schema, answers, planted } = objectOf(files.list, bytes.list)
  if (schema !== REVIEW_FAULTS_SCHEMA) refuse(files.list, `has the schema ${JSON.stringify(schema ?? null)}, expected ${JSON.stringify(REVIEW_FAULTS_SCHEMA)}`)
  if (!isObject(answers)) refuse(files.list, 'holds no answers')
  for (const [id, count] of Object.entries(answers)) {
    if (!isCount(count)) refuse(files.list, `gives ${JSON.stringify(id)} the count ${JSON.stringify(count)}, which is not a whole number of at least 0`)
  }
  const found = plantedOf(files.list, planted)

  const key = objectOf(files.key, bytes.key)
  const without = (from, other) => Object.keys(from).filter(id => !Object.hasOwn(other, id))
  const noKey = without(answers, key)
  if (noKey.length) refuse(files.key, `has no entry for ${quoted(noKey)}, which ${LIST} counts`)
  const noCount = without(key, answers)
  if (noCount.length) refuse(files.key, `names ${quoted(noCount)}, which ${LIST} does not count`)

  // Without one, nobody looked for the planted bugs that the list says were found.
  if (!Object.values(key).some(entry => entry?.planted === true)) refuse(files.key, 'marks no answer as "planted": true, although the list counts planted bugs')

  const counts = {}
  const blindIds = new Map()
  for (const [id, entry] of Object.entries(key)) {
    const named = runOfEntry(files.key, id, entry, runs)
    if (named === null) continue
    const run = JSON.stringify([named.phase, named.runId])
    if (blindIds.has(run)) refuse(files.key, `names the run ${named.runId} of ${named.phase} twice, for ${quoted([blindIds.get(run), id])}`)
    blindIds.set(run, id)
    counts[named.phase] ??= {}
    counts[named.phase][named.runId] = answers[id]
  }
  return { sha256, planted: found, counts }
}

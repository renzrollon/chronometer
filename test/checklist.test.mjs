// The checklist of a task (answer-review: A fixed checklist per task; No checklist item rests on the
// living specs alone). The names this file fixes for lib/checklist.mjs:
//
//   readChecklist({ dir, task, brief, contract, snapshotDir, livingSpecDirs, behaviours })
//     -> { items, sha256, copy }; throws an Error that names the task when the review must be refused.
//        `behaviours` holds the ids the task declares; `copy` is the JSON text a call is given.
//   basisProblem(basis, { brief, contract, snapshotDir, livingSpecDirs }) -> why it does not hold, or null

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'

import { basisProblem, readChecklist } from '../lib/checklist.mjs'

const root = mkdtempSync(join(tmpdir(), 'checklist-'))
after(() => rmSync(root, { recursive: true, force: true }))

const put = (path, text) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

const snapshotDir = join(root, 'snapshot')
const SPEC = 'openspec/specs/menu/spec.md'
put(join(snapshotDir, 'src/inventory.mjs'), 'export function restock(n) {\n  if (n <= 0) throw new RangeError("count must be positive")\n}\n')
put(join(snapshotDir, SPEC), 'A sold out dish SHALL be hidden from the menu.\n')
put(join(snapshotDir, 'CLAUDE.md'), 'Every route checks the session first.\n')
put(join(root, 'outside.mjs'), 'export const outside = true\n')

const brief = 'Add a bulk restock.\nA count of zero is refused\nwith a message.\n'
const contract = 'The route answers 422 for a refused count.\n'
const behaviours = Array.from({ length: 12 }, (_, i) => `B${i + 1}`)

const request = (quote = 'A count of zero is refused with a message.') => ({ kind: 'request', quote })
const code = (path, quote) => ({ kind: 'code', path, ...(quote === undefined ? {} : { quote }) })
const item = (id, extra = {}) => ({ id, text: `rule ${id}`, basis: request(), ...extra })

let counter = 0
function checklistDir(items, { raw, task = 'T5' } = {}) {
  counter += 1
  const dir = join(root, `lists-${counter}`)
  const text = raw ?? JSON.stringify({ schema: 'chronometer.checklist/1', task, items }, null, 2) + '\n'
  put(join(dir, 'T5.json'), text)
  return { dir, text }
}
const read = (dir, extra = {}) => readChecklist({ dir, task: 'T5', brief, contract, snapshotDir, livingSpecDirs: [], behaviours, ...extra })
const refuses = (items, pattern, extra) => {
  const { dir } = checklistDir(items)
  assert.throws(() => read(dir, extra), error => {
    assert.match(error.message, /\bT5\b/)
    for (const part of [pattern].flat()) assert.match(error.message, part)
    return true
  })
}

test('a valid checklist is read, with a quote of the brief, of the contract and of a snapshot file', () => {
  const { dir } = checklistDir([
    item('C1'),
    item('C2', { basis: request('answers 422 for a refused count') }),
    item('C3', { basis: code('src/inventory.mjs', 'if (n <= 0) throw new RangeError("count must be positive")'), behaviours: ['B5'] })
  ])
  assert.deepEqual(read(dir).items.map(entry => entry.id), ['C1', 'C2', 'C3'])
})

test('a task with no contract still takes a quote of its brief', () => {
  const { dir } = checklistDir([item('C1')])
  assert.equal(read(dir, { contract: null }).items.length, 1)
})

test('a missing file refuses, naming the task and the path', () => {
  const dir = join(root, 'no-lists')
  assert.throws(() => read(dir), error => error.message.includes('T5') && error.message.includes(join(dir, 'T5.json')))
})

test('a file that is not JSON, of another schema or of another task is refused', () => {
  for (const options of [{ raw: '{"items":' }, { raw: JSON.stringify({ schema: 'chronometer.checklist/2', task: 'T5', items: [item('C1')] }) }, { task: 'T6' }]) {
    const { dir } = checklistDir([item('C1')], options)
    assert.throws(() => read(dir), /\bT5\b/, JSON.stringify(options))
  }
})

test('a checklist holds 1 to 40 items', () => {
  const many = n => Array.from({ length: n }, (_, i) => item(`C${i + 1}`))
  for (const n of [1, 40]) assert.equal(read(checklistDir(many(n)).dir).items.length, n)
  for (const n of [0, 41]) refuses(many(n), /item/)
})

test('a bad or repeated id and a missing text are refused', () => {
  for (const id of ['c1', 'C0', 'X1', 'C', 'C1a', undefined]) refuses([item(id)], /\bid\b/)
  refuses([item('C1'), item('C1')], /C1/)
  for (const text of [undefined, '', '   ', 7]) refuses([item('C1', { text })], [/C1/, /text/])
})

// answer-review: The behaviour ids stay with the harness; The hash follows the file
test('the copy for a call holds no behaviours, and the SHA-256 is that of the file', () => {
  const { dir, text } = checklistDir([item('C1', { behaviours: ['B5', 'B6'] })])
  const found = read(dir)
  assert.deepEqual(JSON.parse(found.copy).items, [{ id: 'C1', text: 'rule C1', basis: request() }])
  assert.doesNotMatch(found.copy, /behaviours|B5|B6/)
  assert.equal(found.sha256, createHash('sha256').update(text).digest('hex'))
  const changed = checklistDir([item('C1', { behaviours: ['B5'] })])
  assert.notEqual(read(changed.dir).sha256, found.sha256)
})

// answer-review: A behaviour the task does not declare
test('a behaviour the task does not declare is refused, naming the item and the id', () => {
  refuses([item('C1'), item('C2', { behaviours: ['B14'] })], [/C2/, /B14/])
})

test('a basis of any other kind, or none, is refused', () => {
  for (const basis of [undefined, { kind: 'spec', path: SPEC, quote: 'hidden from the menu' }, { kind: 'request' }, request('   ')]) {
    refuses([item('C1', { basis })], /C1/)
  }
})

// answer-review: A code basis without its quote
test('a code basis without a quote that its file holds is refused, naming the item and the path', () => {
  for (const quote of [undefined, '', 'count must be negative']) {
    refuses([item('C1', { basis: code('src/inventory.mjs', quote) })], [/C1/, /src\/inventory\.mjs/])
  }
})

// answer-review: A basis under a living-spec directory is refused; A spec file of a target that declares no directory is refused too
test('a code basis on a file that the blind tree leaves out is refused, declared directory or not', () => {
  const spec = code(SPEC, 'A sold out dish SHALL be hidden')
  refuses([item('C1', { basis: spec })], /C1/, { livingSpecDirs: ['openspec'] })
  refuses([item('C1', { basis: spec })], /C1/, { livingSpecDirs: [] })
  refuses([item('C1', { basis: code('CLAUDE.md', 'checks the session first') })], /C1/)
})

// answer-review: A quote that only a spec holds is refused
test('a request quote that only a living spec holds is refused', () => {
  refuses([item('C1', { basis: request('A sold out dish SHALL be hidden') })], /C1/)
})

// answer-review: A path the snapshot does not hold is refused
test('a code path the snapshot does not hold is refused, a file outside it included', () => {
  for (const [path, quote] of [['src/absent.mjs', 'anything'], ['../outside.mjs', 'export const outside']]) {
    refuses([item('C1', { basis: code(path, quote) })], [/C1/, /\.mjs/])
  }
})

test('basisProblem answers null for a basis that holds and a reason for one that does not', () => {
  const context = { brief, contract, snapshotDir, livingSpecDirs: [] }
  assert.equal(basisProblem(request(), context), null)
  assert.equal(basisProblem(code('src/inventory.mjs', 'export function restock'), context), null)
  for (const basis of [request('not in either'), code(SPEC, 'hidden from the menu'), code('src/inventory.mjs', 'absent words')]) {
    const problem = basisProblem(basis, context)
    assert.ok(typeof problem === 'string' && problem !== '', JSON.stringify(basis))
  }
})

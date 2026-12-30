// lib/answers-list.mjs (change prepare-spec-backed-3; spec problem-count "Answers from a list";
// design 7): the answers that are no ledger runs.
//
//   ANSWERS_SCHEMA                  'chronometer.answers/1'
//   readAnswersList(file, { tasks }) -> [{ id, task, dir, role, parent?, models }]
//     tasks    the phase's task ids
//     dir      absolute; a relative one is read from the folder of the list file
//     role     'reference' | 'good' | 'planted' | 'trial'
//     models   [] when the file leaves them out
//   It throws one Error that names every problem, each with the id of its answer.

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

const load = () => import('../lib/answers-list.mjs')

const root = mkdtempSync(join(tmpdir(), 'answers-list-'))
after(() => rmSync(root, { recursive: true, force: true }))

const TASKS = ['T5', 'T6']
const answer = (id, role, extra = {}) => ({ id, task: 'T5', dir: id, role, ...extra })

let counter = 0
/** A list file in a folder of its own, with a directory for every answer whose `dir` is its id. */
function listFile(answers, { schema = 'chronometer.answers/1', body } = {}) {
  counter += 1
  const dir = join(root, `list-${counter}`)
  mkdirSync(dir)
  for (const entry of answers) if (entry.dir === entry.id) mkdirSync(join(dir, entry.id), { recursive: true })
  const file = join(dir, 'answers.json')
  writeFileSync(file, body ?? JSON.stringify({ schema, answers }))
  return { dir, file }
}

async function refusal(answers, ...patterns) {
  const { readAnswersList } = await load()
  const { file } = listFile(answers)
  assert.throws(() => readAnswersList(file, { tasks: TASKS }), error => {
    for (const pattern of patterns) assert.match(error.message, pattern)
    return true
  })
}

test('a list with the four roles is read, with the models of each answer, empty or left out', async () => {
  const { ANSWERS_SCHEMA, readAnswersList } = await load()
  const { dir, file } = listFile([
    answer('ref', 'reference'),
    answer('fine', 'good', { models: [] }),
    answer('lines-out', 'planted', { parent: 'ref', models: ['claude-opus-5-6'] }),
    answer('tried', 'trial', { task: 'T6' })
  ])
  assert.equal(ANSWERS_SCHEMA, 'chronometer.answers/1')
  const read = readAnswersList(file, { tasks: TASKS })
  assert.deepEqual(read.map(a => [a.id, a.task, a.role, a.dir, a.models]), [
    ['ref', 'T5', 'reference', join(dir, 'ref'), []],
    ['fine', 'T5', 'good', join(dir, 'fine'), []],
    ['lines-out', 'T5', 'planted', join(dir, 'lines-out'), ['claude-opus-5-6']],
    ['tried', 'T6', 'trial', join(dir, 'tried'), []]
  ])
  assert.equal(read[2].parent, 'ref')
})

test('a list that names a task the phase lacks is refused, naming the answer and the task', async () => {
  await refusal([answer('stray', 'good', { task: 'T9' })], /stray/, /T9/)
})

test('a planted answer without its parent is refused, naming both ids', async () => {
  await refusal([answer('cut', 'planted', { parent: 'nobody' })], /cut/, /nobody/)
  await refusal([answer('cut', 'planted')], /cut/, /parent/)
})

test('two reference answers of one task are refused, naming them and the task', async () => {
  await refusal([answer('one', 'reference'), answer('two', 'reference')], /two/, /T5/)
  const { readAnswersList } = await load()
  const { file } = listFile([answer('one', 'reference'), answer('two', 'reference', { task: 'T6' })])
  assert.equal(readAnswersList(file, { tasks: TASKS }).length, 2, 'one for each task is allowed')
})

test('an unknown role, a missing directory and a repeated id are refused, each naming the answer', async () => {
  await refusal([answer('odd', 'best')], /odd/, /best/)
  await refusal([answer('gone', 'good', { dir: 'not-there' })], /gone/, /not-there/)
  await refusal([answer('twin', 'good'), answer('twin', 'trial')], /twin/)
})

test('every problem of a list is named at once', async () => {
  await refusal([answer('odd', 'best'), answer('stray', 'good', { task: 'T9' })], /odd/, /stray/)
})

test('a file that is not a list of this schema is refused, naming it', async () => {
  const { readAnswersList } = await load()
  for (const options of [{ schema: 'chronometer.answers/2' }, { body: '{"answers":' }]) {
    const { file } = listFile([answer('ref', 'reference')], options)
    assert.throws(() => readAnswersList(file, { tasks: TASKS }), /answers\.json/)
  }
})

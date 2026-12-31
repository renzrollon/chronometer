// The task of the second spec-backed comparison (task-catalog "The task of the second spec-backed
// comparison"). The comparison was superseded before any run (change prepare-spec-backed-3, design 2):
// its phase files are removed. The third comparison, which took its place, did not run either, and
// test/spec-backed-4.test.mjs pins the phases and the plan of the fourth. `griddle-7-3` stays in the catalog, and the fair-tasks phases run it.
//
// Dropped with the two phase files:
//   "both are valid and run the same one task"
//   "the six arms of the first phase run twice, and only the two spec arms keep the specs"
//   "the control runs those two arms twice, without the specs"
//   "neither differs from spec-backed in anything an arm can feel"
// Dropped with the plan, which is no longer the plan of a run:
//   "it gives the runs of each phase as the driver counts them"
//   "it names one primary measure, the family, how little it can show, and that nothing is dropped or added"
//   "it says who knew what, and that its writer knew the results"
//   "it names every task that was tried, with its scores, and the rule for leaving one out"
//   "nothing in it is left to fill in"

import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { validateTaskDir } from '../lib/catalog.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (...parts) => readFileSync(join(ROOT, ...parts), 'utf8')
const manifestOf = id => JSON.parse(read('tasks', id, 'task.json'))
const TASKS = ['griddle-7-3']
const missing = TASKS.filter(id => !existsSync(join(ROOT, 'tasks', id, 'task.json')))
const skip = missing.length ? `the owner has not adopted ${missing.join(' and ')} yet` : false

describe('the task of the second spec-backed comparison', { skip }, () => {
  test('it passes the validator', async () => {
    for (const id of TASKS) assert.deepEqual(await validateTaskDir(join(ROOT, 'tasks', id), { root: ROOT }), [], id)
  })

  test('griddle-7-3 is the request of griddle-7-2, and its interface note keeps every line and names the seed command', () => {
    assert.equal(read('tasks', 'griddle-7-3', 'brief.md'), read('tasks', 'griddle-7-2', 'brief.md'))
    assert.deepEqual(manifestOf('griddle-7-3').behaviours, manifestOf('griddle-7-2').behaviours)
    const lines = id => read('tasks', id, 'contract.md').split('\n').filter(Boolean)
    for (const line of lines('griddle-7-2')) assert.ok(lines('griddle-7-3').includes(line), line)
    assert.match(lines('griddle-7-3').filter(line => !lines('griddle-7-2').includes(line)).join('\n'), /`npm run seed`/)
  })
})

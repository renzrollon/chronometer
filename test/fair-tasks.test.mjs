// The two fair-tasks phases and their plan (eval-report "The arm a phase asks about"; docs/fair-tasks-plan.md).
// The tasks reach this repository when the owner adopts them; what needs them skips until then.

import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { validateTaskDir } from '../lib/catalog.mjs'
import { RUN_CONDITIONS } from '../lib/conditions.mjs'
import { interleave, validatePhase } from '../lib/phase.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (...parts) => readFileSync(join(ROOT, ...parts), 'utf8')
const phaseOf = id => JSON.parse(read('phases', `${id}.json`))
const NEW_TASKS = ['T11-2', 'T12-2', 'T14', 'T15', 'T16', 'T17', 'T18', 'griddle-7-2']
const adopted = existsSync(join(ROOT, 'tasks', 'T14', 'task.json')) ? false : 'the owner has not adopted the new tasks yet'
const PLAN = read('docs', 'fair-tasks-plan.md')

describe('the fair-tasks phases', () => {
  const main = phaseOf('fair-tasks')
  const pilot = phaseOf('fair-tasks-pilot')

  test('four arms, every condition on, the second version of the graders\' rules, and interlock as the arm asked about', () => {
    for (const phase of [main, pilot]) {
      assert.deepEqual(validatePhase(phase).errors, [], phase.id)
      assert.deepEqual(phase.arms, ['vibe', 'plan-mode', 'openspec', 'interlock'])
      assert.deepEqual(phase.conditions, [...RUN_CONDITIONS])
      assert.equal(phase.graderRules, 2)
    }
    assert.equal(main.focusArm, 'interlock')
    assert.equal(main.repetitions, 3)
    assert.deepEqual([pilot.repetitions, pilot.smoke], [1, true])
  })

  test('the pilot differs from the comparison in nothing an arm can feel', () => {
    for (const key of ['model', 'effort', 'cli', 'permissionMode', 'workRoot', 'stepBudgetUsd', 'stepMaxTurns', 'stepWallClockMinutes', 'gateRepeatLimit']) assert.equal(pilot[key], main[key], key)
    // A task may leave the comparison after the pilot, never join it.
    for (const task of main.tasks) assert.ok(pilot.tasks.includes(task), task)
  })

  test('the plan gives the runs of each phase and the rule for dropping a task', () => {
    const cells = phase => interleave({ tasks: phase.tasks, arms: phase.arms, repetitions: phase.repetitions }).length
    assert.match(PLAN, new RegExp(`\\| \`fair-tasks-pilot\` \\|[^\\n]*\\| 1 \\| ${cells(pilot)} \\|`))
    assert.match(PLAN, new RegExp(`\\| \`fair-tasks\` \\|[^\\n]*\\| 3 \\| ${cells({ ...main, tasks: pilot.tasks })} \\|`))
    assert.match(PLAN, /only when all four arms met every behaviour/)
  })
})

describe('the tasks of the fair-tasks phases', { skip: adopted }, () => {
  test('each is open and passes the validator, and the tasks they replace are still there', async () => {
    for (const id of NEW_TASKS) {
      assert.equal(JSON.parse(read('tasks', id, 'task.json')).style, 'open', id)
      assert.deepEqual(await validateTaskDir(join(ROOT, 'tasks', id), { root: ROOT }), [], id)
    }
    for (const id of ['T11', 'T12', 'griddle-7']) {
      const [old, next] = [id, `${id}-2`].map(name => JSON.parse(read('tasks', name, 'task.json')))
      assert.equal(read('tasks', `${id}-2`, 'brief.md'), read('tasks', id, 'brief.md'), `${id}: the same request`)
      assert.deepEqual([next.snapshot, next.strip], [old.snapshot, old.strip], `${id}: the same start`)
      // griddle-7-2 starts from a commit of its own: griddle-7's start with one test repaired that passed only
      // before 2027-01-01 (task-catalog, "A start that does not turn red with the calendar")
      if (id === 'griddle-7') assert.match(next.base, /^[0-9a-f]{40}$/, `${id}: a starting commit`)
      else assert.equal(next.base, old.base, `${id}: the same start`)
      assert.notDeepEqual(next.hidden.map(path => next.sha256[path]), old.hidden.map(path => old.sha256[path]), `${id}: other tests`)
    }
  })
})

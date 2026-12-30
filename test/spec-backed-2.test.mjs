// The second spec-backed comparison and its plan (task-catalog "The task of the second spec-backed
// comparison"; docs/spec-backed-2-plan.md). The task reaches this repository when the owner adopts it;
// what needs it skips until then.

import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { validateTaskDir } from '../lib/catalog.mjs'
import { interleave, validatePhase } from '../lib/phase.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (...parts) => readFileSync(join(ROOT, ...parts), 'utf8')
const phaseOf = id => JSON.parse(read('phases', `${id}.json`))
const manifestOf = id => JSON.parse(read('tasks', id, 'task.json'))
const TASKS = ['griddle-7-3']
const missing = TASKS.filter(id => !existsSync(join(ROOT, 'tasks', id, 'task.json')))
const skip = missing.length ? `the owner has not adopted ${missing.join(' and ')} yet` : false
const PLAN = read('docs', 'spec-backed-2-plan.md')
const control = phaseOf('spec-backed-2-control')
const main = phaseOf('spec-backed-2')
const cells = phase => interleave({ tasks: phase.tasks, arms: phase.arms, repetitions: phase.repetitions }).length

describe('the phases of the second spec-backed comparison', () => {
  test('both are valid and run the same one task', () => {
    for (const phase of [control, main]) {
      assert.deepEqual(validatePhase(phase).errors, [], phase.id)
      assert.deepEqual(phase.tasks, TASKS, phase.id)
    }
  })

  test('the six arms of the first phase run twice, and only the two spec arms keep the specs', () => {
    assert.deepEqual(main.arms, phaseOf('spec-backed').arms)
    assert.deepEqual([main.repetitions, main.smoke], [2, undefined])
    assert.deepEqual(main.livingSpecsFor, ['openspec', 'interlock'])
    assert.deepEqual([main.focusArm, main.focusAgainst], ['interlock', ['vibe', 'plan-mode', 'openspec']])
  })

  test('the control runs those two arms twice, without the specs', () => {
    assert.deepEqual(control.arms, main.livingSpecsFor)
    assert.deepEqual(control.livingSpecsFor, [])
    assert.deepEqual([control.repetitions, control.smoke], [2, true])
  })

  test('neither differs from spec-backed in anything an arm can feel', () => {
    const first = phaseOf('spec-backed')
    for (const phase of [control, main]) {
      for (const key of ['model', 'effort', 'cli', 'permissionMode', 'authVar', 'workRoot', 'conditions', 'graderRules', 'stepBudgetUsd', 'stepMaxTurns', 'stepWallClockMinutes', 'gateRepeatLimit']) {
        assert.deepEqual(phase[key], first[key], `${phase.id} ${key}`)
      }
    }
  })
})

describe('the plan of the second spec-backed comparison', () => {
  test('it gives the runs of each phase as the driver counts them', () => {
    assert.match(PLAN, new RegExp(`\\| \`spec-backed-2-control\` \\|[^\\n]*\| 2 \\| ${cells(control)} \\|`))
    assert.match(PLAN, new RegExp(`\\| \`spec-backed-2\` \\|[^\\n]*\\| 2 \\| ${cells(main)} \\|`))
  })

  test('it names one primary measure, the family, how little it can show, and that nothing is dropped or added', () => {
    assert.match(PLAN, /\*\*The primary measure is correctness: the share of behaviours met\.\*\*/)
    assert.match(PLAN, /six comparisons in one Holm family/)
    assert.match(PLAN, /smallest corrected p is 1\. Every one of the six comparisons will read "not shown"/)
    assert.match(PLAN, /\*\*No arm is dropped, and no round is added\.\*\*/)
    assert.match(PLAN, /No row of `spec-backed` counts in it/)
    assert.match(PLAN, /\*\*No claim about other tasks\*\*/)
  })

  test('it says who knew what, and that its writer knew the results', () => {
    assert.match(PLAN, /\| Whoever wrote this plan, the phases and the harness changes \| every result of the first phase, /)
    assert.match(PLAN, /\*\*The task was chosen because the arms differed on it\.\*\*/)
  })

  test('it names every task that was tried, with its scores, and the rule for leaving one out', () => {
    for (const name of ['`T17`', '`T18`', 'a new griddle task, first draft', 'the same task, revised', '`griddle-7-3`']) assert.match(PLAN, new RegExp(`^\\| ${name} \\|[^\\n]* of 1[12]`, 'm'), name)
    assert.match(PLAN, /a new task leaves when all three answers meet everything, not when one style does/)
  })

  test('nothing in it is left to fill in', () => {
    assert.doesNotMatch(PLAN, /@@/)
  })
})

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

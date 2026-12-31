// The three spec-backed phases and their plan (task-catalog "The spec-backed task"; eval-report "The arms a
// phase's main comparison is made against"; docs/spec-backed-plan.md). The task reaches this repository
// when the owner adopts it; what needs it skips until then.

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
const FOUR = ['vibe', 'plan-mode', 'openspec', 'interlock']
const PACKS = ['spec-kit', 'superpowers']
const SPEC_ARMS = ['openspec', 'interlock']
const TASKS = ['griddle-7-2', 'griddle-8']
const adopted = existsSync(join(ROOT, 'tasks', 'griddle-8', 'task.json')) ? false : 'the owner has not adopted griddle-8 yet'
const PLAN = read('docs', 'spec-backed-plan.md')
const cells = phase => interleave({ tasks: phase.tasks, arms: phase.arms, repetitions: phase.repetitions }).length

describe('the spec-backed phases', () => {
  const pilot = phaseOf('spec-backed-pilot')
  const control = phaseOf('spec-backed-control')
  const main = phaseOf('spec-backed')

  test('each is valid, with every condition on and the second version of the graders\' rules', () => {
    for (const phase of [pilot, control, main]) {
      assert.deepEqual(validatePhase(phase).errors, [], phase.id)
      assert.deepEqual(phase.conditions, [...RUN_CONDITIONS], phase.id)
      assert.equal(phase.graderRules, 2, phase.id)
      assert.deepEqual(phase.tasks, TASKS, phase.id)
    }
  })

  test('the pilot and the comparison run the four arms and two packs, and keep the specs for the two arms built on them', () => {
    for (const phase of [pilot, main]) {
      assert.deepEqual(phase.arms, [...FOUR, ...PACKS], phase.id)
      assert.deepEqual(phase.livingSpecsFor, SPEC_ARMS, phase.id)
    }
    assert.deepEqual([pilot.repetitions, pilot.smoke], [1, true])
    // It went from 3 to 1 for griddle-8, after one round of griddle-7-2 (docs/spec-backed-plan.md).
    assert.deepEqual([main.repetitions, main.smoke], [1, undefined])
  })

  test('the control runs those two arms alone, and no arm keeps the specs', () => {
    assert.deepEqual(control.arms, SPEC_ARMS)
    assert.deepEqual(control.livingSpecsFor, [])
    assert.deepEqual([control.repetitions, control.smoke], [1, true])
  })

  test('the main comparison is interlock against the three other arms of the primary comparison, and no pack', () => {
    assert.equal(main.focusArm, 'interlock')
    assert.deepEqual(main.focusAgainst, ['vibe', 'plan-mode', 'openspec'])
    for (const phase of [pilot, control]) assert.equal(phase.focusArm, undefined, `${phase.id} is a smoke phase and compares nothing`)
  })

  test('the three differ in nothing an arm can feel', () => {
    for (const key of ['model', 'effort', 'cli', 'permissionMode', 'workRoot', 'stepBudgetUsd', 'stepMaxTurns', 'stepWallClockMinutes', 'gateRepeatLimit']) {
      assert.equal(pilot[key], main[key], key)
      assert.equal(control[key], main[key], key)
    }
    // The same caps and conditions as the fair tasks, so a run of one can be set beside a run of the other.
    const fair = phaseOf('fair-tasks')
    for (const key of ['model', 'effort', 'cli', 'stepBudgetUsd', 'stepMaxTurns', 'stepWallClockMinutes', 'gateRepeatLimit']) assert.equal(main[key], fair[key], key)
    // A task may leave the comparison after the pilot, never join it.
    for (const task of main.tasks) assert.ok(pilot.tasks.includes(task), task)
  })
})

describe('the plan of the spec-backed phases', () => {
  const pilot = phaseOf('spec-backed-pilot')
  const control = phaseOf('spec-backed-control')
  const main = phaseOf('spec-backed')

  test('it gives the runs of each phase as the driver counts them', () => {
    assert.match(PLAN, new RegExp(`\\| \`spec-backed-pilot\` \\|[^\\n]*\\| 1 \\| ${cells(pilot)} \\|`))
    assert.match(PLAN, new RegExp(`\\| \`spec-backed-control\` \\|[^\\n]*\\| 1 \\| ${cells(control)} \\|`))
    assert.match(PLAN, new RegExp(`\\| \`spec-backed\` \\|[^\\n]*\\| 3 \\| ${cells({ ...main, tasks: pilot.tasks, repetitions: 3 })} \\|`))
  })

  test('it names the family of the main comparison, the rule for dropping a task and what the phases cannot show', () => {
    assert.match(PLAN, /`interlock` \(`focusArm`\) against `vibe`, `plan-mode` and `openspec` \(`focusAgainst`\)/)
    assert.match(PLAN, /six comparisons in one Holm family/)
    assert.match(PLAN, /only when every arm of the pilot met every behaviour/)
    assert.match(PLAN, /smallest corrected p is 0\.03/)
    assert.match(PLAN, /`griddle-8` runs once per arm, not three times/)
    assert.match(PLAN, /\*\*The main comparison cannot be tested at all\.\*\* Its test needs two runs of both arms on a task/)
    assert.match(PLAN, /One had, and a second run of `plan-mode`/)
    assert.match(PLAN, /No claim about tasks in general/)
    assert.match(PLAN, /It counts for no group/)
  })

  test('it says that the inputs are unequal, and how the report says so', () => {
    assert.match(PLAN, /`Inputs: unequal\.`/)
    assert.match(PLAN, /`unequal inputs`/)
    assert.match(PLAN, /the workflow and the specs together/)
  })

  test('nothing in it is left to fill in', () => {
    assert.doesNotMatch(PLAN, /@@/, 'the plan still holds a place to fill in')
  })

  test('it leaves the fair tasks as they are', () => {
    for (const id of ['fair-tasks', 'fair-tasks-pilot']) {
      const phase = phaseOf(id)
      assert.deepEqual(phase.arms, FOUR, id)
      assert.equal(Object.hasOwn(phase, 'livingSpecsFor'), false, id)
      assert.equal(Object.hasOwn(phase, 'focusAgainst'), false, id)
    }
  })
})

describe('the spec-backed task', { skip: adopted }, () => {
  test('griddle-8 is open and spec-backed, passes the validator and is larger than every griddle task before it', async () => {
    const manifest = JSON.parse(read('tasks', 'griddle-8', 'task.json'))
    assert.equal(manifest.style, 'open')
    assert.equal(manifest.target, 'griddle')
    assert.deepEqual(await validateTaskDir(join(ROOT, 'tasks', 'griddle-8'), { root: ROOT }), [])
    const before = Math.max(...['griddle-5', 'griddle-7', 'griddle-7-2'].map(id => JSON.parse(read('tasks', id, 'task.json')).oracle.length))
    assert.ok(manifest.oracle.length > before, `${manifest.oracle.length} oracle files, and a task before it has ${before}`)
    assert.ok(manifest.specBacked.capabilities.length >= 4, `${manifest.specBacked.capabilities.length} capabilities`)
    assert.ok(manifest.strip.some(glob => glob.startsWith('openspec/changes/')), 'the OpenSpec change of the answer is stripped')
  })

  test('the plan states its two numbers as the manifest has them', () => {
    const manifest = JSON.parse(read('tasks', 'griddle-8', 'task.json'))
    assert.match(PLAN, new RegExp(`Its answer lists ${manifest.oracle.length} source files`))
    assert.match(PLAN, new RegExp(`fall under ${manifest.specBacked.capabilities.length} capabilities`))
  })
})
